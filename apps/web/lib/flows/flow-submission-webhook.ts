import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { sendFlowSubmissionEmails } from "@/lib/email";
import {
  forwardCampaignFlowSubmission,
  parseCampaignRecipientIdFromToken,
} from "@/lib/campaigns/webhook-bridge";

interface NfmReplyPayload {
  name?: string;
  body?: string;
  response_json: string;
}

/**
 * Formats an incoming WhatsApp Flow interactive `nfm_reply` payload for chat display.
 */
export function formatFlowReplyForChat(nfm: NfmReplyPayload) {
  let parsedData: Record<string, unknown> | null = null;
  try {
    parsedData = JSON.parse(nfm.response_json);
  } catch {
    parsedData = null;
  }

  let content = nfm.body || "Flow Completed";
  if (parsedData && typeof parsedData === "object") {
    const entries = Object.entries(parsedData).filter(
      ([k]) => k !== "flow_token" && k !== "flowToken"
    );
    if (entries.length > 0) {
      const formattedFields = entries
        .map(
          ([k, v]) =>
            `• ${k.replace(/_/g, " ")}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`
        )
        .join("\n");
      content = `📋 Flow Submission:\n${formattedFields}`;
    }
  }

  return {
    content,
    messageType: "flow" as const,
    mediaData: {
      type: "flow",
      flow_submission: true,
      flow_token: parsedData && typeof parsedData === "object" ? parsedData.flow_token : undefined,
      response_data: parsedData,
      raw_response: nfm.response_json,
    },
  };
}

/**
 * Stores a WhatsApp Flow completion webhook in `whatsapp_flow_submissions` and emails owner/submitter.
 */
export async function recordFlowSubmissionAndNotify(params: {
  messageId: string;
  contextId?: string | null;
  responseJson: string;
  businessOwnerId: string;
  contactId: string;
  cleanPhone: string;
  contactName: string | null;
  messageTimestamp: string;
}) {
  const {
    messageId,
    contextId,
    responseJson,
    businessOwnerId,
    contactId,
    cleanPhone,
    contactName,
    messageTimestamp,
  } = params;

  let parsedData: Record<string, unknown> | null = null;
  try {
    parsedData = JSON.parse(responseJson);
  } catch {
    parsedData = null;
  }

  if (!parsedData || typeof parsedData !== "object") return;

  const flowInclude = { owner: { select: { email: true, name: true } } } as const;
  const flowToken = typeof parsedData.flow_token === "string" ? parsedData.flow_token : null;
  const cmpRecipientId = parseCampaignRecipientIdFromToken(flowToken);
  const isCampaignFlowToken = Boolean(cmpRecipientId);

  let matchedFlow = null;
  if (flowToken && flowToken !== "unused" && !isCampaignFlowToken) {
    const tokenMatch = flowToken.match(/flow_(\d+)_/);
    const metaFlowId = tokenMatch ? tokenMatch[1] : flowToken;
    matchedFlow = await prisma.whatsAppFlow.findFirst({
      where: { userId: businessOwnerId, metaFlowId },
      include: flowInclude,
    });
  }

  if (!matchedFlow && contextId) {
    const originatingMsg = await prisma.message.findFirst({
      where: { id: String(contextId), userId: businessOwnerId },
      select: { mediaData: true },
    });
    if (originatingMsg?.mediaData) {
      try {
        const parsedMedia =
          typeof originatingMsg.mediaData === "string"
            ? JSON.parse(originatingMsg.mediaData)
            : (originatingMsg.mediaData as Record<string, unknown>);
        const buttons = Array.isArray(parsedMedia?.buttons) ? parsedMedia.buttons : [];
        const flowButtons = buttons.filter(
          (b: any) => String(b?.type || "").toUpperCase() === "FLOW" && b.flow_id
        );
        if (flowButtons.length > 0) {
          matchedFlow = await prisma.whatsAppFlow.findFirst({
            where: { userId: businessOwnerId, metaFlowId: String(flowButtons[0].flow_id) },
            include: flowInclude,
          });
        } else if (parsedMedia?.flowId) {
          matchedFlow = await prisma.whatsAppFlow.findFirst({
            where: { userId: businessOwnerId, metaFlowId: String(parsedMedia.flowId) },
            include: flowInclude,
          });
        }
      } catch {
        // ignore invalid mediaData JSON
      }
    }
  }

  if (!matchedFlow && isCampaignFlowToken && cmpRecipientId) {
    const cmpRecipient = await prisma.campaignRecipient.findFirst({
      where: {
        OR: [{ flowToken: flowToken || undefined }, { id: cmpRecipientId }],
        campaign: { userId: businessOwnerId },
      },
      select: { matchedRuleId: true },
    });
    if (cmpRecipient?.matchedRuleId) {
      const rule = await prisma.campaignRule.findUnique({
        where: { id: cmpRecipient.matchedRuleId },
        select: { actionConfig: true },
      });
      const cfg = rule?.actionConfig as Record<string, unknown> | null;
      const metaId = cfg?.metaFlowId ? String(cfg.metaFlowId) : (cfg?.flowId ? String(cfg.flowId) : null);
      if (metaId) {
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(metaId);
        matchedFlow = await prisma.whatsAppFlow.findFirst({
          where: {
            userId: businessOwnerId,
            OR: [{ metaFlowId: metaId }, ...(isUuid ? [{ id: metaId }] : [])],
          },
          include: flowInclude,
        });
      }
    }
  }

  if (!matchedFlow && !isCampaignFlowToken) {
    matchedFlow = await prisma.whatsAppFlow.findFirst({
      where: { userId: businessOwnerId },
      orderBy: { updatedAt: "desc" },
      include: flowInclude,
    });
  }

  if (!matchedFlow) return;

  // Deduplicate empty terminal nfm_reply when flow-endpoint data_exchange already handled submission
  const hasFormFields = Object.keys(parsedData).some(
    (key) => key !== "flow_token" && key !== "flowToken"
  );
  if (!hasFormFields) {
    const recentEndpointSub = await prisma.whatsAppFlowSubmission.findFirst({
      where: {
        flowId: matchedFlow.id,
        userId: businessOwnerId,
        whatsappMessageId: { startsWith: "flow_ep_" },
        submittedAt: { gte: new Date(Date.now() - 2 * 60 * 1000) },
      },
      orderBy: { submittedAt: "desc" },
      select: { id: true, contactId: true },
    });
    if (recentEndpointSub) {
      if (!recentEndpointSub.contactId) {
        await prisma.whatsAppFlowSubmission
          .update({
            where: { id: recentEndpointSub.id },
            data: {
              contactId,
              contactPhone: cleanPhone,
              contactName: contactName || undefined,
              contextMessageId: contextId || null,
            },
          })
          .catch(() => {});
      }
      return;
    }
  }

  const submittedAt = new Date(messageTimestamp);
  const submissionId = randomUUID();
  const insertedCount = await prisma.$executeRaw`
    INSERT INTO "whatsapp_flow_submissions" (
      "id", "flow_id", "user_id", "contact_id", "whatsapp_message_id",
      "context_message_id", "contact_phone", "contact_name", "response_data", "submitted_at"
    ) VALUES (
      ${submissionId}::uuid, ${matchedFlow.id}::uuid, ${businessOwnerId}, ${contactId}::uuid,
      ${String(messageId)}, ${contextId ? String(contextId) : null},
      ${cleanPhone}, ${contactName},
      ${JSON.stringify(parsedData)}::jsonb, ${submittedAt}
    )
    ON CONFLICT ("whatsapp_message_id") DO NOTHING
  `;

  if (insertedCount > 0) {
    void forwardCampaignFlowSubmission({
      flowSubmissionId: submissionId,
      userId: businessOwnerId,
      contactId,
      contactName,
      messageId: String(messageId),
      contextMessageId: contextId ? String(contextId) : null,
      flowToken,
      responseData: parsedData,
      submittedAt: submittedAt.toISOString(),
    });

    await sendFlowSubmissionEmails({
      flowName: matchedFlow.name,
      ownerEmail: matchedFlow.owner?.email,
      ownerName: matchedFlow.owner?.name,
      contactName,
      contactPhone: cleanPhone,
      responseData: parsedData,
      submittedAt,
    }).catch((err) => {
      console.error("[Webhook Flow] Failed sending Flow submission email:", err);
    });
  }
}

