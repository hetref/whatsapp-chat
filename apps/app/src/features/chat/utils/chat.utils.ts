import type { ChatUser, ReactionEntry } from "../types/chat.types";

export function getDisplayName(user: Partial<ChatUser> | null | undefined): string {
  if (!user) return "Unknown Contact";
  return (
    user.custom_name ||
    user.whatsapp_name ||
    user.name ||
    user.phone_number ||
    "Unknown Contact"
  );
}

export function formatPhoneDisplay(phone?: string | null): string {
  if (!phone) return "";
  const digits = phone.replace(/[^\d+]/g, "");
  if (!digits) return phone;
  return digits.startsWith("+") ? digits : `+${digits}`;
}

export function normalizeReactions(
  raw?: ReactionEntry[] | string | null
): ReactionEntry[] {
  if (!raw) return [];
  let list: unknown = raw;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  return (list as ReactionEntry[]).filter(
    (entry) =>
      Boolean(entry && typeof entry.emoji === "string" && entry.emoji && entry.from)
  );
}
