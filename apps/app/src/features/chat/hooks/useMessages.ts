import { useCallback, useEffect, useState } from "react";
import { chatApi } from "../services/chat.service";
import type { ChatMessage } from "../types/chat.types";

export function useMessages(conversationId?: string | null, userId?: string | null) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchMessages = useCallback(
    async (silent = false) => {
      if (!conversationId || !userId) {
        setMessages([]);
        setLoading(false);
        return;
      }

      if (!silent) setLoading(true);
      try {
        const result = await chatApi.getMessages(conversationId, userId, 60);
        const mapped = (result.messages || [])
          .filter((m) => m.message_type !== "reaction" && m.content !== "[reaction]")
          .map((m) => ({
            ...m,
            is_sent_by_me: m.sender_id === userId || Boolean(m.is_sent_by_me),
          }));

        setMessages((prev) => {
          const fetchedIds = new Set(mapped.map((m) => m.id));
          const pendingOptimistic = prev.filter((m) => m.isOptimistic && !fetchedIds.has(m.id));
          return [...mapped, ...pendingOptimistic];
        });
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load messages");
      } finally {
        setLoading(false);
      }
    },
    [conversationId, userId]
  );

  useEffect(() => {
    void fetchMessages(false);
    if (!conversationId || !userId) return;

    void chatApi.markRead(conversationId, userId).catch(() => {});
  }, [conversationId, userId, fetchMessages]);

  const sendText = useCallback(
    async (toPhone: string, text: string) => {
      if (!conversationId || !userId || !text.trim()) return;
      const trimmed = text.trim();
      const optimisticId = `optimistic_${Date.now()}`;
      const optimistic: ChatMessage = {
        id: optimisticId,
        sender_id: userId,
        receiver_id: toPhone,
        content: trimmed,
        timestamp: new Date().toISOString(),
        is_sent_by_me: true,
        message_type: "text",
        status: "pending",
        isOptimistic: true,
      };

      setMessages((prev) => [...prev, optimistic]);
      setSending(true);
      try {
        await chatApi.sendMessage(
          { to: toPhone, contactId: conversationId, message: trimmed },
          userId
        );
        setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
        await fetchMessages(true);
      } catch (err) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === optimisticId
              ? {
                  ...m,
                  isOptimistic: false,
                  status: "failed",
                  error_message: err instanceof Error ? err.message : "Send failed",
                }
              : m
          )
        );
        throw err;
      } finally {
        setSending(false);
      }
    },
    [conversationId, userId, fetchMessages]
  );

  const toggleReaction = useCallback(
    async (messageId: string, emoji: string) => {
      if (!userId) return;
      await chatApi.reactToMessage({ messageId, emoji }, userId);
      await fetchMessages(true);
    },
    [userId, fetchMessages]
  );

  return {
    messages,
    loading,
    sending,
    error,
    refresh: () => fetchMessages(true),
    sendText,
    toggleReaction,
  };
}
