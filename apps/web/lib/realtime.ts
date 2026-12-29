import { Redis } from "@upstash/redis";
import { Realtime } from "@upstash/realtime";
import { z } from "zod";
import type {
  ChatRealtimeMessageEvent,
  ChatRealtimeReactionEvent,
  ChatRealtimeStatusEvent,
} from "@/lib/realtime-shared";

const chatMessagePayloadSchema = z.object({
  id: z.string().min(1),
  conversationId: z.string().min(1),
  senderId: z.string().min(1),
  receiverId: z.string().optional().default(""),
  content: z.string(),
  createdAt: z.string().min(1),
  isSentByMe: z.boolean().optional(),
  messageType: z.string().optional().default("text"),
  mediaData: z.union([z.string(), z.record(z.string(), z.unknown()), z.null()]).optional(),
  status: z.string().optional().nullable(),
});

const chatStatusPayloadSchema = z.object({
  messageId: z.string().min(1),
  conversationId: z.string().min(1),
  status: z.string().min(1),
  deliveredAt: z.string().nullable().optional(),
  readAt: z.string().nullable().optional(),
  errorMessage: z.string().nullable().optional(),
  timestamp: z.string().min(1),
});

const reactionEntrySchema = z.object({
  emoji: z.string(),
  from: z.string(),
  timestamp: z.string(),
});

const chatReactionPayloadSchema = z.object({
  messageId: z.string().min(1),
  conversationId: z.string().min(1),
  reactions: z.array(reactionEntrySchema),
  timestamp: z.string().min(1),
});

const campaignUpdatedPayloadSchema = z.object({
  campaignId: z.string().min(1),
  eventType: z.string().min(1),
  recipientId: z.string().nullable().optional(),
  outcome: z.string().nullable().optional(),
  deliveryStatus: z.string().nullable().optional(),
  timestamp: z.string().min(1),
});

export const realtimeSchema = {
  chat: {
    message: chatMessagePayloadSchema,
    status: chatStatusPayloadSchema,
    reaction: chatReactionPayloadSchema,
  },
  campaign: {
    updated: campaignUpdatedPayloadSchema,
  },
};

export function isUpstashRedisConfigured(): boolean {
  return Boolean(
    process.env.UPSTASH_REDIS_REST_URL?.trim() &&
      process.env.UPSTASH_REDIS_REST_TOKEN?.trim()
  );
}

function createRedisClient(): Redis | undefined {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) return undefined;
  return new Redis({ url, token });
}

export const redis = createRedisClient();

export const realtime = new Realtime({
  schema: realtimeSchema as unknown as Record<string, Record<string, never>>,
  redis,
  history: {
    maxLength: 100,
    expireAfterSecs: 3600,
  },
});

export type ChatRealtimeMessagePayload = z.infer<typeof chatMessagePayloadSchema>;
export type ChatRealtimeStatusPayload = z.infer<typeof chatStatusPayloadSchema>;
export type ChatRealtimeReactionPayload = z.infer<typeof chatReactionPayloadSchema>;
export type RealtimeEvents = {
  chat: {
    message: ChatRealtimeMessageEvent;
    status: ChatRealtimeStatusEvent;
    reaction: ChatRealtimeReactionEvent;
  };
};

export function getConversationChannelName(conversationId: string): string {
  return `conversation-${conversationId}`;
}

export function getCampaignChannelName(campaignId: string): string {
  return `campaign-${campaignId}`;
}

export function extractConversationIdFromChannel(channel: string): string | null {
  if (!channel.startsWith("conversation-")) return null;
  const id = channel.slice("conversation-".length).trim();
  return id || null;
}

export function extractCampaignIdFromChannel(channel: string): string | null {
  if (!channel.startsWith("campaign-")) return null;
  const id = channel.slice("campaign-".length).trim();
  return id || null;
}

async function emitWithRetry<T>(
  channelName: string,
  emitFn: () => Promise<T>,
  retries = 1
): Promise<boolean> {
  if (!isUpstashRedisConfigured()) {
    return false;
  }

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      await emitFn();
      return true;
    } catch (error) {
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)));
        continue;
      }
      console.error(
        `[Upstash Realtime] Failed emitting to channel ${channelName} (database persistence unaffected):`,
        error instanceof Error ? error.message : error
      );
      return false;
    }
  }
  return false;
}

/**
 * Publishes a persisted database message onto `conversation-{conversationId}`.
 * Never throws so temporary Redis outages cannot interrupt DB persistence or HTTP responses.
 */
export async function publishChatMessageEvent(
  payload: ChatRealtimeMessagePayload
): Promise<boolean> {
  const validated = chatMessagePayloadSchema.parse(payload);
  const channelName = getConversationChannelName(validated.conversationId);
  const channel = realtime.channel(channelName) as unknown as {
    emit: (event: "chat.message", data: ChatRealtimeMessagePayload) => Promise<void>;
  };
  return emitWithRetry(channelName, () =>
    channel.emit("chat.message", validated)
  );
}

export async function publishChatStatusEvent(
  payload: ChatRealtimeStatusPayload
): Promise<boolean> {
  const validated = chatStatusPayloadSchema.parse(payload);
  const channelName = getConversationChannelName(validated.conversationId);
  const channel = realtime.channel(channelName) as unknown as {
    emit: (event: "chat.status", data: ChatRealtimeStatusPayload) => Promise<void>;
  };
  return emitWithRetry(channelName, () =>
    channel.emit("chat.status", validated)
  );
}

export async function publishChatReactionEvent(
  payload: ChatRealtimeReactionPayload
): Promise<boolean> {
  const validated = chatReactionPayloadSchema.parse(payload);
  const channelName = getConversationChannelName(validated.conversationId);
  const channel = realtime.channel(channelName) as unknown as {
    emit: (event: "chat.reaction", data: ChatRealtimeReactionPayload) => Promise<void>;
  };
  return emitWithRetry(channelName, () =>
    channel.emit("chat.reaction", validated)
  );
}
