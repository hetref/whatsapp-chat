"use client";

import { useEffect, useRef } from "react";
import { useRealtime } from "@upstash/realtime/client";
import { useRealtimeEnabled } from "@/components/providers/realtime-provider";

export interface CampaignRealtimeEvent {
  campaignId: string;
  eventType: string;
  recipientId?: string | null;
  outcome?: string | null;
  deliveryStatus?: string | null;
  timestamp: string;
}

type TypedCampaignRealtimeHook = (opts: {
  enabled?: boolean;
  channels?: readonly (string | undefined)[];
  events?: readonly "campaign.updated"[];
  onData?: (arg: {
    event: "campaign.updated";
    data: CampaignRealtimeEvent;
    channel: string;
  }) => void;
}) => {
  status: "connected" | "disconnected" | "error" | "connecting";
};

const useTypedRealtime = useRealtime as unknown as TypedCampaignRealtimeHook;

/**
 * Subscribes to `campaign-{campaignId}` via Upstash Realtime for live funnel updates.
 * Falls back harmlessly if Upstash Redis is not configured.
 */
export function useCampaignRealtime({
  campaignId,
  enabled = true,
  onUpdate,
}: {
  campaignId: string | null;
  enabled?: boolean;
  onUpdate: (event: CampaignRealtimeEvent) => void;
}) {
  const realtimeEnabled = useRealtimeEnabled();
  const isActive = Boolean(enabled && campaignId && realtimeEnabled);
  const channelName = campaignId ? `campaign-${campaignId}` : undefined;
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;

  const { status } = useTypedRealtime({
    enabled: isActive,
    channels: channelName ? [channelName] : [],
    events: ["campaign.updated"],
    onData({ data, channel }) {
      if (!channelName || channel !== channelName) return;
      onUpdateRef.current(data);
    },
  });

  useEffect(() => {
    if (!isActive) return;
    const handleOnline = () => {
      onUpdateRef.current({
        campaignId: campaignId || "",
        eventType: "RECONNECTED",
        timestamp: new Date().toISOString(),
      });
    };
    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, [isActive, campaignId]);

  return { status: isActive ? status : "idle" };
}
