import { useCallback, useEffect, useState } from "react";
import { profileApi } from "@/src/features/profile";
import { chatApi } from "../services/chat.service";
import type { ChatUser } from "../types/chat.types";

export function useConversations(userId?: string | null) {
  const [conversations, setConversations] = useState<ChatUser[]>([]);
  const [setupComplete, setSetupComplete] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchLatest = useCallback(async () => {
    if (!userId) {
      setConversations([]);
      setLoading(false);
      return;
    }

    try {
      const [convRes, statusRes] = await Promise.all([
        chatApi.getConversations(userId),
        profileApi.getSettingsStatus().catch(() => null),
      ]);
      setConversations(convRes.conversations || []);
      if (statusRes) {
        setSetupComplete(statusRes.setupComplete);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load conversations");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [userId]);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!active) return;
      await fetchLatest();
    })();
    return () => {
      active = false;
    };
  }, [userId, fetchLatest]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    void fetchLatest();
  }, [fetchLatest]);

  return {
    conversations,
    setupComplete,
    loading,
    refreshing,
    error,
    refresh,
    reload: fetchLatest,
  };
}
