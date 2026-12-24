/**
 * Handles incoming WhatsApp reaction events.
 * Extracted from route.ts to separate reaction logic from the main POST handler.
 */

import { prisma } from "@/lib/prisma";

function normalizeReactions(
  raw: unknown
): Array<{ emoji: string; from: string; timestamp: string }> {
  if (!raw) return [];
  let list: unknown = raw;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      return [];
    }
  }
  if (Array.isArray(list)) {
    return (list as Array<Record<string, unknown>>)
      .map((entry) => ({
        emoji: String(entry?.emoji || ""),
        from: String(entry?.from || ""),
        timestamp: String(entry?.timestamp || ""),
      }))
      .filter((entry) => entry.emoji && entry.from);
  }
  return [];
}

export async function upsertMessageReaction(params: {
  userId: string;
  messageId: string;
  emoji: string;
  from: string;
  timestamp: string;
}): Promise<
  | { updated: false; reason: "not_found" }
  | {
      updated: true;
      messageId: string;
      contactId: string | null;
      reactions: Array<{ emoji: string; from: string; timestamp: string }>;
    }
> {
  let message = await prisma.message.findUnique({
    where: { id: params.messageId },
    select: { id: true, userId: true, contactId: true, reactions: true },
  });

  if (!message) {
    message = await prisma.message.findFirst({
      where: { id: params.messageId, userId: params.userId },
      select: { id: true, userId: true, contactId: true, reactions: true },
    });
  }

  if (!message) return { updated: false, reason: "not_found" };

  const current = normalizeReactions(message.reactions);
  const cleanSenderPhone = params.from.replace(/\D/g, "");

  const filtered = current.filter((reaction) => {
    const rFromClean = String(reaction.from || "").replace(/\D/g, "");
    if (cleanSenderPhone && rFromClean === cleanSenderPhone) return false;
    if (reaction.from === params.from) return false;
    return true;
  });

  if (params.emoji) {
    filtered.push({ emoji: params.emoji, from: params.from, timestamp: params.timestamp });
  }

  await prisma.message.update({
    where: { id: message.id },
    data: { reactions: filtered },
  });

  return {
    updated: true,
    messageId: message.id,
    contactId: message.contactId,
    reactions: filtered,
  };
}
