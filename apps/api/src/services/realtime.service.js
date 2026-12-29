import { Redis } from '@upstash/redis';
import { Realtime } from '@upstash/realtime';
import { z } from 'zod';

const chatMessagePayloadSchema = z.object({
    id: z.string().min(1),
    conversationId: z.string().min(1),
    senderId: z.string().min(1),
    receiverId: z.string().optional().default(''),
    content: z.string(),
    createdAt: z.string().min(1),
    isSentByMe: z.boolean().optional(),
    messageType: z.string().optional().default('text'),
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

const chatReactionPayloadSchema = z.object({
    messageId: z.string().min(1),
    conversationId: z.string().min(1),
    reactions: z.array(
        z.object({
            emoji: z.string(),
            from: z.string(),
            timestamp: z.string(),
        })
    ),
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

const schema = {
    chat: {
        message: chatMessagePayloadSchema,
        status: chatStatusPayloadSchema,
        reaction: chatReactionPayloadSchema,
    },
    campaign: {
        updated: campaignUpdatedPayloadSchema,
    },
};

export function isUpstashRedisConfigured() {
    return Boolean(
        process.env.UPSTASH_REDIS_REST_URL?.trim() &&
            process.env.UPSTASH_REDIS_REST_TOKEN?.trim()
    );
}

let cachedRealtime = null;

export function getRealtimeClient() {
    if (!isUpstashRedisConfigured()) {
        return null;
    }
    if (!cachedRealtime) {
        const redis = new Redis({
            url: process.env.UPSTASH_REDIS_REST_URL.trim(),
            token: process.env.UPSTASH_REDIS_REST_TOKEN.trim(),
        });
        cachedRealtime = new Realtime({
            schema,
            redis,
            history: {
                maxLength: 100,
                expireAfterSecs: 3600,
            },
        });
    }
    return cachedRealtime;
}

export function getConversationChannelName(conversationId) {
    return `conversation-${conversationId}`;
}

export function getCampaignChannelName(campaignId) {
    return `campaign-${campaignId}`;
}

async function emitWithRetry(channelName, emitFn, retries = 1) {
    const client = getRealtimeClient();
    if (!client) {
        return false;
    }

    for (let attempt = 0; attempt <= retries; attempt += 1) {
        try {
            await emitFn(client.channel(channelName));
            return true;
        } catch (error) {
            if (attempt < retries) {
                await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)));
                continue;
            }
            console.error(
                `[Upstash Realtime API] Failed publishing to ${channelName} (database persistence unaffected):`,
                error instanceof Error ? error.message : error
            );
            return false;
        }
    }
    return false;
}

/**
 * Publishes `chat.message` to `conversation-{conversationId}` after DB persistence.
 */
export async function publishRealtimeMessage({
    id,
    conversationId,
    senderId,
    receiverId = '',
    content,
    createdAt,
    isSentByMe,
    messageType = 'text',
    mediaData = null,
    status = 'sent',
}) {
    if (!id || !conversationId || !senderId) {
        return false;
    }
    const channelName = getConversationChannelName(conversationId);
    return emitWithRetry(channelName, (channel) =>
        channel.emit('chat.message', {
            id: String(id),
            conversationId: String(conversationId),
            senderId: String(senderId),
            receiverId: String(receiverId || ''),
            content: String(content ?? ''),
            createdAt: createdAt || new Date().toISOString(),
            isSentByMe: typeof isSentByMe === 'boolean' ? isSentByMe : undefined,
            messageType: String(messageType || 'text'),
            mediaData: mediaData ?? null,
            status: status ? String(status).toLowerCase() : null,
        })
    );
}

export async function publishRealtimeStatus({
    messageId,
    conversationId,
    status,
    deliveredAt = null,
    readAt = null,
    errorMessage = null,
    timestamp,
}) {
    if (!messageId || !conversationId || !status) {
        return false;
    }
    const channelName = getConversationChannelName(conversationId);
    return emitWithRetry(channelName, (channel) =>
        channel.emit('chat.status', {
            messageId: String(messageId),
            conversationId: String(conversationId),
            status: String(status).toLowerCase(),
            deliveredAt: deliveredAt || null,
            readAt: readAt || null,
            errorMessage: errorMessage || null,
            timestamp: timestamp || new Date().toISOString(),
        })
    );
}

export async function publishRealtimeReaction({
    messageId,
    conversationId,
    reactions,
    timestamp,
}) {
    if (!messageId || !conversationId) {
        return false;
    }
    const channelName = getConversationChannelName(conversationId);
    return emitWithRetry(channelName, (channel) =>
        channel.emit('chat.reaction', {
            messageId: String(messageId),
            conversationId: String(conversationId),
            reactions: Array.isArray(reactions) ? reactions : [],
            timestamp: timestamp || new Date().toISOString(),
        })
    );
}

/**
 * Publishes `campaign.updated` to `campaign-{campaignId}` for live funnel analytics.
 */
export async function publishRealtimeCampaignUpdate({
    campaignId,
    eventType = 'UPDATED',
    recipientId = null,
    outcome = null,
    deliveryStatus = null,
    timestamp,
}) {
    if (!campaignId) {
        return false;
    }
    const channelName = getCampaignChannelName(campaignId);
    return emitWithRetry(channelName, (channel) =>
        channel.emit('campaign.updated', {
            campaignId: String(campaignId),
            eventType: String(eventType || 'UPDATED'),
            recipientId: recipientId ? String(recipientId) : null,
            outcome: outcome ? String(outcome) : null,
            deliveryStatus: deliveryStatus ? String(deliveryStatus) : null,
            timestamp: timestamp || new Date().toISOString(),
        })
    );
}
