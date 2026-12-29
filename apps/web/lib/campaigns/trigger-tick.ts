import { createHmac } from "node:crypto";

/**
 * Triggers the API campaign inbox drainer + queue tick after Meta webhook events
 * are persisted into `campaign_inbox`. Needed on serverless deployments (Vercel)
 * where no persistent background worker loop is running.
 */
export async function triggerCampaignTick(): Promise<void> {
  const apiBase = (
    process.env.API_BASE_URL ||
    process.env.NEXT_PUBLIC_API_BASE_URL ||
    ""
  ).replace(/\/+$/, "");
  const secret =
    process.env.META_APP_SECRET ||
    process.env.WHATSAPP_APP_SECRET ||
    process.env.CAMPAIGN_INTERNAL_SECRET ||
    "";

  if (!apiBase || !secret) return;

  const payload = JSON.stringify({ ts: Date.now() });
  const signature =
    "sha256=" + createHmac("sha256", secret).update(payload).digest("hex");

  try {
    const res = await fetch(`${apiBase}/api/webhook/campaign-tick`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-campaign-tick-signature": signature,
      },
      body: payload,
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      console.warn(`[CampaignTick] API responded ${res.status}`);
    }
  } catch (err) {
    console.warn(
      "[CampaignTick] Trigger failed:",
      err instanceof Error ? err.message : err,
    );
  }
}
