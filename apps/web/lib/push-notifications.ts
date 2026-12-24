import { prisma } from "@/lib/prisma";

const EXPO_PUSH_SEND_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_SEND_BATCH_SIZE = 100;
const EXPO_REQUEST_TIMEOUT_MS = 10_000;
const RECEIPT_INITIAL_DELAY_MS = 15 * 60 * 1000;

interface PushEventParams {
  recipientUserId: string;
  senderId?: string | null;
  senderName?: string | null;
  messagePreview?: string | null;
  emoji?: string | null;
  type: "message" | "reaction";
  conversationId: string;
  messageId: string;
  dedupeSalt?: string;
}

function sanitizeSenderName(senderName?: string | null): string {
  if (typeof senderName !== "string") return "";
  return senderName.replace(/\s+/g, " ").trim().slice(0, 60);
}

function sanitizeMessagePreview(messagePreview?: string | null): string {
  if (typeof messagePreview !== "string") return "";
  const cleaned = messagePreview.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  return cleaned.length > 160 ? `${cleaned.slice(0, 157)}...` : cleaned;
}

function buildEventKey(type: "message" | "reaction", messageId: string, dedupeSalt = "") {
  const base = `${type}:${String(messageId || "").trim()}`;
  return dedupeSalt ? `${base}:${String(dedupeSalt).trim()}` : base;
}

function buildHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Accept-Encoding": "gzip, deflate",
    "Content-Type": "application/json",
  };
  const expoAccessToken = process.env.EXPO_ACCESS_TOKEN?.trim();
  if (expoAccessToken) {
    headers.Authorization = `Bearer ${expoAccessToken}`;
  }
  return headers;
}

async function notifyUserOnEvent({
  recipientUserId,
  senderId = null,
  senderName = "",
  messagePreview = "",
  emoji = "",
  type,
  conversationId,
  messageId,
  dedupeSalt = "",
}: PushEventParams): Promise<{ sent: number; skipped?: string }> {
  if (!recipientUserId || !conversationId || !messageId) {
    return { sent: 0, skipped: "missing_fields" };
  }

  if (senderId && String(senderId) === String(recipientUserId)) {
    return { sent: 0, skipped: "sender_is_recipient" };
  }

  const user = await prisma.user.findUnique({
    where: { id: String(recipientUserId) },
    select: { id: true, isActive: true },
  });
  if (!user || !user.isActive) {
    return { sent: 0, skipped: "inactive_or_missing_user" };
  }

  const devices = await prisma.pushDeviceToken.findMany({
    where: { userId: String(recipientUserId), isActive: true },
    select: { id: true, token: true },
  });
  if (!devices.length) {
    return { sent: 0, skipped: "no_active_devices" };
  }

  const eventKey = buildEventKey(type, messageId, dedupeSalt);
  const nextCheckAt = new Date(Date.now() + RECEIPT_INITIAL_DELAY_MS);
  const claimedDevices: Array<{ id: string; token: string; receiptRowId: string }> = [];

  for (const device of devices) {
    try {
      const row = await prisma.pushNotificationReceipt.create({
        data: {
          deviceTokenId: device.id,
          eventKey,
          eventType: type,
          conversationId: String(conversationId),
          messageId: String(messageId),
          status: "PENDING",
          nextCheckAt,
        },
        select: { id: true },
      });
      claimedDevices.push({ ...device, receiptRowId: row.id });
    } catch (err: unknown) {
      const code = (err as { code?: string } | null)?.code;
      if (code === "P2002") continue;
      console.warn("[Web Push] Could not claim dedupe record:", err);
    }
  }

  if (claimedDevices.length === 0) {
    return { sent: 0, skipped: "duplicate_event" };
  }

  const cleanSender = sanitizeSenderName(senderName);
  const cleanPreview = sanitizeMessagePreview(messagePreview);
  const cleanEmoji = typeof emoji === "string" ? emoji.trim() : "";

  const basePayload =
    type === "reaction"
      ? {
          title: cleanSender || "New reaction",
          body: cleanEmoji
            ? `Reacted ${cleanEmoji} to your message`
            : "Someone reacted to your message.",
          data: {
            type: "reaction",
            conversationId: String(conversationId),
            messageId: String(messageId),
          },
          sound: "default",
          priority: "high",
          channelId: "messages",
        }
      : {
          title: cleanSender || "New message",
          body: cleanPreview || "You received a new message.",
          data: {
            type: "message",
            conversationId: String(conversationId),
            messageId: String(messageId),
          },
          sound: "default",
          priority: "high",
          channelId: "messages",
        };

  let sentCount = 0;
  const unregisteredTokens: string[] = [];

  for (let i = 0; i < claimedDevices.length; i += EXPO_SEND_BATCH_SIZE) {
    const batch = claimedDevices.slice(i, i + EXPO_SEND_BATCH_SIZE);
    const messages = batch.map((device) => ({
      to: device.token,
      ...basePayload,
    }));

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), EXPO_REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(EXPO_PUSH_SEND_URL, {
        method: "POST",
        headers: buildHeaders(),
        body: JSON.stringify(messages),
        signal: controller.signal,
      });

      const json = (await response.json().catch(() => null)) as {
        data?: Array<{ status?: string; id?: string; message?: string; details?: { error?: string } }>;
      } | null;
      const tickets = Array.isArray(json?.data) ? json.data : null;

      if (!response.ok || !tickets) {
        await prisma.pushNotificationReceipt.updateMany({
          where: { id: { in: batch.map((d) => d.receiptRowId) } },
          data: {
            status: "ERROR",
            errorCode: `HTTP_${response.status}`,
            errorMessage: "Expo push API request failed",
            checkedAt: new Date(),
          },
        });
        continue;
      }

      for (let idx = 0; idx < batch.length; idx += 1) {
        const device = batch[idx];
        const ticket = tickets[idx];
        if (!ticket) continue;

        if (ticket.status === "ok" && ticket.id) {
          sentCount += 1;
          await prisma.pushNotificationReceipt.update({
            where: { id: device.receiptRowId },
            data: {
              ticketId: String(ticket.id),
              status: "PENDING",
              nextCheckAt,
            },
          });
        } else {
          const errorCode = ticket.details?.error ? String(ticket.details.error) : "TicketError";
          await prisma.pushNotificationReceipt.update({
            where: { id: device.receiptRowId },
            data: {
              status: "ERROR",
              errorCode,
              errorMessage: ticket.message ? String(ticket.message) : null,
              checkedAt: new Date(),
            },
          });
          if (errorCode === "DeviceNotRegistered") {
            unregisteredTokens.push(device.token);
          }
        }
      }
    } catch (err) {
      console.warn("[Web Push] Network failure sending Expo push batch:", err);
      await prisma.pushNotificationReceipt
        .updateMany({
          where: { id: { in: batch.map((d) => d.receiptRowId) } },
          data: {
            status: "ERROR",
            errorCode: "NETWORK_ERROR",
            errorMessage: err instanceof Error ? err.message : "Network error",
            checkedAt: new Date(),
          },
        })
        .catch(() => {});
    } finally {
      clearTimeout(timeoutId);
    }
  }

  if (unregisteredTokens.length > 0) {
    await prisma.pushDeviceToken
      .updateMany({
        where: { token: { in: Array.from(new Set(unregisteredTokens)) }, isActive: true },
        data: {
          isActive: false,
          disabledAt: new Date(),
          disabledReason: "DeviceNotRegistered",
        },
      })
      .catch(() => {});
  }

  return { sent: sentCount };
}

export async function notifyNewIncomingMessage(params: {
  recipientUserId: string;
  senderId?: string | null;
  senderName?: string | null;
  messagePreview?: string | null;
  conversationId: string;
  messageId: string;
}) {
  return notifyUserOnEvent({
    recipientUserId: params.recipientUserId,
    senderId: params.senderId ?? null,
    senderName: params.senderName ?? "",
    messagePreview: params.messagePreview ?? "",
    type: "message",
    conversationId: params.conversationId,
    messageId: params.messageId,
  });
}

export async function notifyNewIncomingReaction(params: {
  recipientUserId: string;
  senderId?: string | null;
  senderName?: string | null;
  conversationId: string;
  messageId: string;
  emoji: string;
  reactionTimestamp?: string;
}) {
  if (!params.emoji) {
    return { sent: 0, skipped: "reaction_removed" };
  }
  const dedupeSalt = `${String(params.senderId || "contact")}:${String(params.emoji)}:${String(params.reactionTimestamp || "")}`;
  return notifyUserOnEvent({
    recipientUserId: params.recipientUserId,
    senderId: params.senderId ?? null,
    senderName: params.senderName ?? "",
    emoji: params.emoji,
    type: "reaction",
    conversationId: params.conversationId,
    messageId: params.messageId,
    dedupeSalt,
  });
}
