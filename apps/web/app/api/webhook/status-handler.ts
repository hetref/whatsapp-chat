/**
 * Handles WhatsApp message status updates (sent / delivered / read / failed).
 * Extracted from route.ts to separate status logic from the main POST handler.
 */

import { prisma } from "@/lib/prisma";
import { publishChatStatusEvent } from "@/lib/realtime";
import { forwardCampaignStatusEvent } from "@/lib/campaigns/webhook-bridge";

const STATUS_RANK: Record<string, number> = {
  PENDING: 1,
  SENT: 2,
  DELIVERED: 3,
  READ: 4,
  FAILED: 5,
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function processStatusUpdate(statusItem: any): Promise<void> {
  const messageId = statusItem?.id;
  const rawStatus = statusItem?.status;
  const timestampSec = statusItem?.timestamp ? parseInt(statusItem.timestamp, 10) : null;
  const statusDate = timestampSec ? new Date(timestampSec * 1000) : new Date();

  if (!messageId || !rawStatus) return;

  const targetStatus = String(rawStatus).toUpperCase();
  if (!["SENT", "DELIVERED", "READ", "FAILED"].includes(targetStatus)) return;

  const existing = await prisma.message.findUnique({
    where: { id: messageId },
    select: { id: true, status: true, deliveredAt: true, contactId: true },
  });

  if (!existing) {
    const firstErr = Array.isArray(statusItem.errors) ? statusItem.errors[0] : null;
    void forwardCampaignStatusEvent({
      messageId: String(messageId),
      status: targetStatus,
      timestamp: statusDate.toISOString(),
      errorMessage: firstErr
        ? firstErr.error_data?.details || firstErr.message || firstErr.title || `Error ${firstErr.code}`
        : null,
    });
    return;
  }

  const currentRank = STATUS_RANK[existing.status] || 0;
  const newRank = STATUS_RANK[targetStatus] || 0;

  if (newRank < currentRank && currentRank !== STATUS_RANK.FAILED) return;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const updateData: any = {};

  if (targetStatus === "FAILED") {
    updateData.status = "FAILED";
    if (Array.isArray(statusItem.errors) && statusItem.errors.length > 0) {
      const err = statusItem.errors[0];
      updateData.errorMessage =
        err.error_data?.details || err.message || err.title || `Error ${err.code}`;
    } else {
      updateData.errorMessage = "Message delivery failed";
    }
  } else if (targetStatus === "READ") {
    updateData.status = "READ";
    updateData.isRead = true;
    updateData.readAt = statusDate;
    if (!existing.deliveredAt) updateData.deliveredAt = statusDate;
  } else if (targetStatus === "DELIVERED") {
    updateData.status = "DELIVERED";
    updateData.deliveredAt = statusDate;
  } else if (targetStatus === "SENT") {
    updateData.status = "SENT";
  }

  try {
    const updated = await prisma.message.update({
      where: { id: messageId },
      data: updateData,
    });

    if (existing.contactId) {
      await publishChatStatusEvent({
        messageId: updated.id,
        conversationId: existing.contactId,
        status: updated.status,
        deliveredAt: updated.deliveredAt ? updated.deliveredAt.toISOString() : null,
        readAt: updated.readAt ? updated.readAt.toISOString() : null,
        errorMessage: updated.errorMessage ?? null,
        timestamp: statusDate.toISOString(),
      });
    }

    void forwardCampaignStatusEvent({
      messageId: updated.id,
      status: updated.status,
      timestamp: statusDate.toISOString(),
      errorMessage: updated.errorMessage ?? null,
    });
  } catch (e) {
    console.error(`[Webhook Status] Error updating ${messageId}:`, e);
  }
}
