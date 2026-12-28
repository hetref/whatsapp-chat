export interface ChatRealtimeReactionEntry {
  emoji: string;
  from: string;
  timestamp: string;
}

export interface ChatRealtimeMessageEvent {
  id: string;
  conversationId: string;
  senderId: string;
  receiverId?: string;
  content: string;
  createdAt: string;
  isSentByMe?: boolean;
  messageType?: string;
  mediaData?: string | Record<string, unknown> | null;
  status?: string | null;
}

export interface ChatRealtimeStatusEvent {
  messageId: string;
  conversationId: string;
  status: string;
  deliveredAt?: string | null;
  readAt?: string | null;
  errorMessage?: string | null;
  timestamp: string;
}

export interface ChatRealtimeReactionEvent {
  messageId: string;
  conversationId: string;
  reactions: ChatRealtimeReactionEntry[];
  timestamp: string;
}

export interface ChatUiMessage {
  id: string;
  sender_id: string;
  receiver_id: string;
  content: string;
  timestamp: string;
  is_sent_by_me: boolean;
  message_type?: string;
  media_data?: string | null;
  reactions?: ChatRealtimeReactionEntry[] | null;
  isOptimistic?: boolean;
  is_read?: boolean;
  status?: string | null;
  delivered_at?: string | null;
  read_at?: string | null;
  error_message?: string | null;
}

export function getConversationChannelName(conversationId: string): string {
  return `conversation-${conversationId}`;
}

export function serializeMediaData(mediaData: unknown): string | null {
  if (mediaData == null) return null;
  if (typeof mediaData === "string") return mediaData;
  try {
    return JSON.stringify(mediaData);
  } catch {
    return null;
  }
}

export function mapRealtimeMessageToUi(
  payload: ChatRealtimeMessageEvent,
  currentUserId: string
): ChatUiMessage | null {
  if (payload.messageType === "reaction" || payload.content === "[reaction]") {
    return null;
  }

  const isSentByMe =
    typeof payload.isSentByMe === "boolean"
      ? payload.isSentByMe
      : payload.senderId === currentUserId;

  return {
    id: payload.id,
    sender_id: payload.senderId,
    receiver_id: payload.receiverId || "",
    content: payload.content,
    timestamp: payload.createdAt,
    is_sent_by_me: isSentByMe,
    message_type: payload.messageType || "text",
    media_data: serializeMediaData(payload.mediaData),
    status: payload.status ?? undefined,
  };
}

/**
 * Merges an incoming realtime message into the current chat list,
 * preventing duplicates by message ID and reconciling matching optimistic messages.
 */
export function mergeRealtimeMessage<T extends ChatUiMessage>(
  prev: T[],
  incoming: T
): T[] {
  if (!incoming.id) return prev;
  if (prev.some((m) => m.id === incoming.id)) {
    return prev;
  }

  let list = prev;
  if (incoming.is_sent_by_me) {
    const optIndex = list.findIndex(
      (m) =>
        Boolean(m.isOptimistic) &&
        (m.content === incoming.content || m.id.startsWith("optimistic_"))
    );
    if (optIndex !== -1) {
      list = list.filter((_, i) => i !== optIndex);
    }
  }

  const nextList = [...list, incoming];
  const seen = new Set<string>();
  return nextList.filter((m) => {
    if (!m.id) return true;
    if (seen.has(m.id)) return false;
    seen.add(m.id);
    return true;
  });
}

export function applyRealtimeStatus<T extends ChatUiMessage>(
  prev: T[],
  event: ChatRealtimeStatusEvent
): T[] {
  const normalizedStatus = String(event.status || "").toLowerCase();
  return prev.map((msg) =>
    msg.id === event.messageId
      ? {
          ...msg,
          status: event.status,
          delivered_at: event.deliveredAt ?? msg.delivered_at,
          read_at: event.readAt ?? msg.read_at,
          error_message: event.errorMessage ?? msg.error_message,
          is_read: normalizedStatus === "read" ? true : msg.is_read,
        }
      : msg
  );
}

export function applyRealtimeReaction<T extends ChatUiMessage>(
  prev: T[],
  event: ChatRealtimeReactionEvent
): T[] {
  return prev.map((msg) =>
    msg.id === event.messageId
      ? {
          ...msg,
          reactions: event.reactions,
        }
      : msg
  );
}
