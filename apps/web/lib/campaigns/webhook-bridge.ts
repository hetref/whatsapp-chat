/**
 * Bridges Next.js WhatsApp webhook routes (`/api/webhook` and `/api/webhook/[token]`)
 * into the canonical Express Campaign Engine (`/api/campaigns/internal/event`)
 * so all 3 webhook entry points trigger identical tracking and automation.
 */

function getApiBaseUrl(): string {
  return (
    process.env.API_BASE_URL ||
    process.env.NEXT_PUBLIC_API_BASE_URL ||
    "http://localhost:4000"
  ).replace(/\/+$/, "");
}

async function postInternalEvent(
  type: "status" | "inbound" | "flow_submission",
  payload: Record<string, unknown>
): Promise<void> {
  const secret =
    process.env.CAMPAIGN_INTERNAL_SECRET || process.env.CRON_SECRET || "";
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (secret) {
    headers["x-internal-secret"] = secret;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    await fetch(`${getApiBaseUrl()}/api/campaigns/internal/event`, {
      method: "POST",
      headers,
      body: JSON.stringify({ type, payload }),
      signal: controller.signal,
      cache: "no-store",
    });
  } catch (err) {
    console.warn(
      `[Campaign Bridge] Failed forwarding ${type} event:`,
      err instanceof Error ? err.message : err
    );
  } finally {
    clearTimeout(timeout);
  }
}

export function forwardCampaignStatusEvent(payload: {
  messageId: string;
  status: string;
  timestamp?: string | null;
  errorMessage?: string | null;
}) {
  return postInternalEvent("status", payload);
}

export function forwardCampaignInboundEvent(payload: {
  userId: string;
  contactId: string;
  contactName?: string | null;
  messageId: string;
  contextMessageId?: string | null;
  messageType: "button" | "text";
  buttonText?: string | null;
  buttonPayload?: string | null;
  buttonId?: string | null;
  text?: string | null;
  timestamp?: string | null;
}) {
  return postInternalEvent("inbound", payload);
}

export function forwardCampaignFlowSubmission(payload: {
  flowSubmissionId: string;
  userId: string;
  contactId: string;
  contactName?: string | null;
  messageId: string;
  contextMessageId?: string | null;
  flowToken?: string | null;
  responseData: Record<string, unknown>;
  submittedAt: string;
}) {
  return postInternalEvent("flow_submission", payload);
}

export function parseCampaignRecipientIdFromToken(
  flowToken: string | null | undefined
): string | null {
  if (!flowToken || typeof flowToken !== "string") return null;
  const match = flowToken.match(
    /^cmp_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_/i
  );
  return match ? match[1] : null;
}
