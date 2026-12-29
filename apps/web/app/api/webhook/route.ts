import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { checkSubscriptionActive } from "@/lib/plan-limits";
import { getOrCreateUser } from "@/lib/user-sync";
import { recordFlowSubmissionAndNotify } from "@/lib/flows/flow-submission-webhook";
import { forwardCampaignInboundEvent } from "@/lib/campaigns/webhook-bridge";
import { publishChatMessageEvent, publishChatReactionEvent } from "@/lib/realtime";
import {
  notifyNewIncomingMessage,
  notifyNewIncomingReaction,
} from "@/lib/push-notifications";
import { serializeMediaData } from "@/lib/realtime-shared";

import type { WhatsAppContact, WhatsAppMessage } from "./types";
import { upsertMessageReaction } from "./reaction-handler";
import { processStatusUpdate } from "./status-handler";
import { processMessageContent } from "./message-content";
import { uploadMediaToS3 } from "./media-handler";

export const runtime = "nodejs";

// ─── GET: webhook verification ────────────────────────────────────────────────

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = request.nextUrl;
    const mode = searchParams.get("hub.mode");
    const token = searchParams.get("hub.verify_token");
    const challenge = searchParams.get("hub.challenge");

    if (mode !== "subscribe") return new NextResponse("Forbidden", { status: 403 });
    if (!token) return new NextResponse("Forbidden", { status: 403 });

    const cleanToken = token.trim().replace(/^["']|["']$/g, "");
    const defaultToken = "VAsDSKmdFNSDMvsdDOpk";
    const envToken = (
      process.env.META_WEBHOOK_VERIFY_TOKEN ||
      process.env.WHATSAPP_VERIFY_TOKEN ||
      process.env.VERIFY_TOKEN ||
      process.env.WEBHOOK_VERIFY_TOKEN ||
      defaultToken
    )
      .trim()
      .replace(/^["']|["']$/g, "");

    const isEnvMatch = cleanToken === envToken || cleanToken === defaultToken;

    const settings = await prisma.userSettings.findFirst({
      where: {
        OR: [
          { verifyToken: cleanToken },
          { webhookToken: cleanToken },
          { verifyToken: token },
          { webhookToken: token },
        ],
      },
      select: { id: true, verifyToken: true, webhookToken: true },
    });

    if (!settings && !isEnvMatch) {
      console.warn("[Webhook GET] Verification failed for token:", cleanToken);
      return new NextResponse("Forbidden", { status: 403 });
    }

    if (settings) {
      await prisma.userSettings.update({
        where: { id: settings.id },
        data: { webhookVerified: true, updatedAt: new Date() },
      });
    }

    return new NextResponse(challenge, { status: 200 });
  } catch (error) {
    console.error("[Webhook GET] Error:", error);
    return new NextResponse("Internal Server Error", { status: 500 });
  }
}

// ─── POST: incoming messages ──────────────────────────────────────────────────

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const entries = Array.isArray(body?.entry) ? body.entry : [];
    if (entries.length === 0) return new NextResponse("OK", { status: 200 });

    for (const entry of entries) {
      const wabaId = entry?.id ? String(entry.id) : null;
      const changes = Array.isArray(entry?.changes) ? entry.changes : [];

      for (const change of changes) {
        const value = change?.value;
        if (!value) continue;

        const messages: WhatsAppMessage[] = value.messages || [];
        const contacts: WhatsAppContact[] = value.contacts || [];

        // Handle status updates
        const statuses = Array.isArray(value.statuses) ? value.statuses : [];
        for (const s of statuses) {
          await processStatusUpdate(s);
        }

        if (messages.length === 0) continue;

        const rawPhoneId = value.metadata?.phone_number_id;
        const phoneNumberIdStr = rawPhoneId ? String(rawPhoneId) : null;
        const displayPhoneNumber = value.metadata?.display_phone_number
          ? String(value.metadata.display_phone_number).replace(/\D/g, "")
          : null;

        // Resolve the business owner from phone ID, WABA ID, or display phone
        let userSettings = null;

        if (phoneNumberIdStr) {
          userSettings = await prisma.userSettings.findFirst({
            where: { phoneNumberId: phoneNumberIdStr },
            orderBy: { updatedAt: "desc" },
            select: { id: true, accessToken: true, apiVersion: true, phoneNumberId: true, businessAccountId: true },
          });
        }

        if (!userSettings && wabaId) {
          userSettings = await prisma.userSettings.findFirst({
            where: { businessAccountId: wabaId },
            orderBy: { updatedAt: "desc" },
            select: { id: true, accessToken: true, apiVersion: true, phoneNumberId: true, businessAccountId: true },
          });
          if (userSettings && phoneNumberIdStr && userSettings.phoneNumberId !== phoneNumberIdStr) {
            await prisma.userSettings.update({
              where: { id: userSettings.id },
              data: { phoneNumberId: phoneNumberIdStr, updatedAt: new Date() },
            });
            userSettings.phoneNumberId = phoneNumberIdStr;
          }
        }

        if (!userSettings && displayPhoneNumber) {
          userSettings = await prisma.userSettings.findFirst({
            where: { phoneNumber: { contains: displayPhoneNumber } },
            orderBy: { updatedAt: "desc" },
            select: { id: true, accessToken: true, apiVersion: true, phoneNumberId: true, businessAccountId: true },
          });
        }

        // Single-user fallback
        if (!userSettings) {
          const activeUsers = await prisma.userSettings.findMany({
            where: { accessToken: { not: null } },
            select: { id: true, accessToken: true, apiVersion: true, phoneNumberId: true, businessAccountId: true },
            take: 2,
          });
          if (activeUsers.length === 1) {
            userSettings = activeUsers[0];
            if (phoneNumberIdStr && userSettings.phoneNumberId !== phoneNumberIdStr) {
              await prisma.userSettings.update({
                where: { id: userSettings.id },
                data: {
                  phoneNumberId: phoneNumberIdStr,
                  ...(wabaId && !userSettings.businessAccountId ? { businessAccountId: wabaId } : {}),
                  updatedAt: new Date(),
                },
              });
              userSettings.phoneNumberId = phoneNumberIdStr;
            }
          }
        }

        if (!userSettings) {
          console.error("[Webhook POST] No user found for phone_number_id:", phoneNumberIdStr, "WABA:", wabaId);
          continue;
        }

        const businessOwnerId = userSettings.id;
        const accessToken = userSettings.accessToken;
        const apiVersion = userSettings.apiVersion || "v23.0";

        await getOrCreateUser(businessOwnerId);

        try {
          const subCheck = await checkSubscriptionActive(businessOwnerId);
          if (!subCheck.active) {
            console.warn(`[Webhook POST] User ${businessOwnerId} subscription: ${subCheck.status}. Processing anyway.`);
          }
        } catch (subErr) {
          console.warn("[Webhook POST] Subscription check warning:", subErr);
        }

        for (const message of messages) {
          const rawSender = message.from;
          const cleanPhone = String(rawSender).replace(/\s+/g, "").replace(/[^\d]/g, "");
          const messageTimestamp = new Date(parseInt(message.timestamp) * 1000).toISOString();

          const contactInfo = contacts.find(
            (c) => c.wa_id === rawSender || c.wa_id.replace(/\D/g, "") === cleanPhone
          );
          const contactName = contactInfo?.profile?.name || rawSender;

          // Upsert contact
          let existingContact = await prisma.contact.findFirst({
            where: {
              userId: businessOwnerId,
              OR: [
                { phoneNumber: cleanPhone },
                { phoneNumber: `+${cleanPhone}` },
                { phoneNumber: rawSender },
              ],
            },
          });

          if (!existingContact) {
            try {
              existingContact = await prisma.contact.create({
                data: {
                  userId: businessOwnerId,
                  phoneNumber: cleanPhone,
                  whatsappName:
                    contactName !== rawSender && contactName !== cleanPhone ? contactName : null,
                  lastActive: new Date(messageTimestamp),
                },
              });
            } catch (contactError) {
              console.warn("[Webhook POST] Contact creation race, re-querying:", contactError);
              existingContact = await prisma.contact.findFirst({
                where: {
                  userId: businessOwnerId,
                  OR: [{ phoneNumber: cleanPhone }, { phoneNumber: rawSender }],
                },
              });
              if (!existingContact) {
                console.error("[Webhook POST] Failed to obtain contact record");
                continue;
              }
            }
          } else {
            try {
              await prisma.contact.update({
                where: { id: existingContact.id },
                data: {
                  lastActive: new Date(messageTimestamp),
                  whatsappName:
                    contactName && contactName !== rawSender && contactName !== cleanPhone
                      ? contactName
                      : existingContact.whatsappName,
                },
              });
            } catch (updateError) {
              console.error("[Webhook POST] Error updating contact:", updateError);
            }
          }

          // Handle reactions separately
          if (message.type === "reaction") {
            const reactionTargetId = message.reaction?.message_id;
            const emoji = message.reaction?.emoji || "";
            if (!reactionTargetId) continue;

            await prisma.message
              .deleteMany({
                where: {
                  id: message.id,
                  OR: [{ content: "[reaction]" }, { messageType: "reaction" }],
                },
              })
              .catch(() => {});

            const result = await upsertMessageReaction({
              userId: businessOwnerId,
              messageId: reactionTargetId,
              emoji,
              from: cleanPhone,
              timestamp: messageTimestamp,
            });

            if (!result.updated) {
              console.warn(`[Webhook POST] Reaction target not found: ${reactionTargetId}`);
            } else if (result.contactId) {
              await publishChatReactionEvent({
                messageId: result.messageId,
                conversationId: result.contactId,
                reactions: result.reactions,
                timestamp: messageTimestamp,
              });
              await notifyNewIncomingReaction({
                recipientUserId: businessOwnerId,
                senderId: existingContact.id,
                senderName:
                  existingContact.customName || existingContact.whatsappName || cleanPhone,
                conversationId: result.contactId,
                messageId: result.messageId,
                emoji,
                reactionTimestamp: messageTimestamp,
              }).catch((err) => console.warn("[Webhook POST] Reaction push warning:", err));
            }
            continue;
          }

          // Process message content
          const { content, messageType, mediaData } = processMessageContent(message);

          // Upload media to S3 if applicable
          let s3UploadSuccess = false;
          if (mediaData && mediaData.id && accessToken) {
            s3UploadSuccess = await uploadMediaToS3({
              mediaData,
              cleanPhone,
              accessToken,
              apiVersion,
              businessOwnerId,
            });
          }

          const mediaDataJson = mediaData
            ? JSON.stringify({
                ...mediaData,
                s3_uploaded: s3UploadSuccess,
                s3_owner_id: cleanPhone,
                upload_timestamp: s3UploadSuccess ? new Date().toISOString() : null,
                upload_error: !s3UploadSuccess && mediaData.id ? "Failed to upload to S3" : null,
              })
            : null;

          try {
            const savedMessage = await prisma.message.upsert({
              where: { id: message.id },
              update: {
                content,
                isRead: false,
                mediaData: mediaDataJson || undefined,
              },
              create: {
                id: message.id,
                userId: businessOwnerId,
                contactId: existingContact.id,
                content,
                timestamp: new Date(messageTimestamp),
                isSentByMe: false,
                isRead: false,
                messageType,
                mediaData: mediaDataJson || undefined,
              },
            });

            await publishChatMessageEvent({
              id: savedMessage.id,
              conversationId: savedMessage.contactId || existingContact.id,
              senderId: savedMessage.contactId || existingContact.id,
              receiverId: savedMessage.userId,
              content: savedMessage.content,
              createdAt: savedMessage.timestamp.toISOString(),
              isSentByMe: savedMessage.isSentByMe,
              messageType: savedMessage.messageType,
              mediaData: serializeMediaData(savedMessage.mediaData),
              status: savedMessage.status ?? null,
            });

            await notifyNewIncomingMessage({
              recipientUserId: businessOwnerId,
              senderId: existingContact.id,
              senderName:
                existingContact.customName || existingContact.whatsappName || cleanPhone,
              messagePreview: savedMessage.content,
              conversationId: savedMessage.contactId || existingContact.id,
              messageId: savedMessage.id,
            }).catch((err) => console.warn("[Webhook POST] Message push warning:", err));

            if (
              message.type === "button" ||
              (message.type === "interactive" && !message.interactive?.nfm_reply) ||
              message.type === "text"
            ) {
              const isButtonReply =
                message.type === "button" ||
                Boolean(message.interactive?.button_reply || message.interactive?.list_reply);
              void forwardCampaignInboundEvent({
                userId: businessOwnerId,
                contactId: existingContact.id,
                contactName: existingContact.customName || existingContact.whatsappName || null,
                messageId: message.id,
                contextMessageId: message.context?.id ? String(message.context.id) : null,
                messageType: isButtonReply ? "button" : "text",
                buttonText:
                  message.button?.text ||
                  message.interactive?.button_reply?.title ||
                  message.interactive?.list_reply?.title ||
                  null,
                buttonPayload: message.button?.payload || null,
                buttonId:
                  message.interactive?.button_reply?.id ||
                  message.interactive?.list_reply?.id ||
                  null,
                text: message.type === "text" ? message.text?.body || "" : null,
                timestamp: messageTimestamp,
              });
            }
          } catch (messageError) {
            console.error("[Webhook POST] Error storing message:", messageError);
          }

          if (message.interactive?.nfm_reply?.response_json) {
            await recordFlowSubmissionAndNotify({
              messageId: message.id,
              contextId: message.context?.id ? String(message.context.id) : null,
              responseJson: message.interactive.nfm_reply.response_json,
              businessOwnerId,
              contactId: existingContact.id,
              cleanPhone,
              contactName:
                existingContact.whatsappName ||
                (existingContact as unknown as { customName?: string }).customName ||
                null,
              messageTimestamp,
            }).catch((err) => console.error("[Webhook POST] Flow submission error:", err));
          }
        }
      }
    }

    return new NextResponse("OK", { status: 200 });
  } catch (error) {
    console.error("[Webhook POST] Error processing webhook:", error);
    return new NextResponse("Internal Server Error", { status: 500 });
  }
}
