"use client";

import { useEffect, useRef } from "react";
import { useRealtime } from "@upstash/realtime/client";
import { useRealtimeEnabled } from "@/components/providers/realtime-provider";
import {
  getConversationChannelName,
  type ChatRealtimeMessageEvent,
  type ChatRealtimeReactionEvent,
  type ChatRealtimeStatusEvent,
} from "@/lib/realtime-shared";

type ConversationRealtimeEvent =
  | { event: "chat.message"; data: ChatRealtimeMessageEvent; channel: string }
  | { event: "chat.status"; data: ChatRealtimeStatusEvent; channel: string }
  | { event: "chat.reaction"; data: ChatRealtimeReactionEvent; channel: string };

type TypedUseRealtimeHook = (opts: {
  enabled?: boolean;
  channels?: readonly (string | undefined)[];
  events?: readonly ConversationRealtimeEvent["event"][];
  onData?: (arg: ConversationRealtimeEvent) => void;
}) => {
  status: "connected" | "disconnected" | "error" | "connecting";
};

const useTypedRealtime = useRealtime as unknown as TypedUseRealtimeHook;

export type RealtimeUiStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "disconnected"
  | "error";

interface UseConversationRealtimeOptions {
  conversationId: string | null;
  enabled?: boolean;
  onMessage?: (payload: ChatRealtimeMessageEvent) => void;
  onStatus?: (payload: ChatRealtimeStatusEvent) => void;
  onReaction?: (payload: ChatRealtimeReactionEvent) => void;
  onReconnected?: () => void;
}

/**
 * Subscribes to a single authorized `conversation-{conversationId}` Upstash Realtime channel.
 * Automatically unsubscribes on conversation switch or unmount and triggers recovery on reconnect.
 */
export function useConversationRealtime({
  conversationId,
  enabled = true,
  onMessage,
  onStatus,
  onReaction,
  onReconnected,
}: UseConversationRealtimeOptions): { status: RealtimeUiStatus } {
  const realtimeEnabled = useRealtimeEnabled();
  const isActive = Boolean(enabled && conversationId && realtimeEnabled);
  const channelName = conversationId
    ? getConversationChannelName(conversationId)
    : undefined;

  const onMessageRef = useRef(onMessage);
  const onStatusRef = useRef(onStatus);
  const onReactionRef = useRef(onReaction);
  const onReconnectedRef = useRef(onReconnected);
  const activeChannelRef = useRef<string | undefined>(channelName);
  const prevStatusRef = useRef<RealtimeUiStatus>("idle");
  const hadConnectionDropRef = useRef(false);

  onMessageRef.current = onMessage;
  onStatusRef.current = onStatus;
  onReactionRef.current = onReaction;
  onReconnectedRef.current = onReconnected;
  activeChannelRef.current = channelName;

  useEffect(() => {
    hadConnectionDropRef.current = false;
    prevStatusRef.current = isActive ? "connecting" : "idle";
  }, [channelName, isActive]);

  const { status } = useTypedRealtime({
    enabled: isActive,
    channels: channelName ? [channelName] : [],
    events: ["chat.message", "chat.status", "chat.reaction"],
    onData({ event, data, channel }) {
      if (!activeChannelRef.current || channel !== activeChannelRef.current) {
        return;
      }

      if (event === "chat.message") {
        onMessageRef.current?.(data);
      } else if (event === "chat.status") {
        onStatusRef.current?.(data);
      } else if (event === "chat.reaction") {
        onReactionRef.current?.(data);
      }
    },
  });

  useEffect(() => {
    if (!isActive) {
      prevStatusRef.current = "idle";
      return;
    }

    const previous = prevStatusRef.current;
    if (status === "error") {
      hadConnectionDropRef.current = true;
      console.warn(
        `[Realtime] Connection error for channel ${channelName}; will sync history on recovery`
      );
    } else if (
      status === "connected" &&
      hadConnectionDropRef.current &&
      (previous === "disconnected" ||
        previous === "error" ||
        previous === "connecting")
    ) {
      hadConnectionDropRef.current = false;
      onReconnectedRef.current?.();
    }

    prevStatusRef.current = status;
  }, [status, isActive, channelName]);

  useEffect(() => {
    if (!isActive) return;

    const handleOnline = () => {
      onReconnectedRef.current?.();
    };
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("online", handleOnline);
    };
  }, [isActive]);

  return {
    status: isActive ? status : "idle",
  };
}
