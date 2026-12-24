import test from 'node:test';
import assert from 'node:assert/strict';
import {
    getConversationChannelName,
    isUpstashRedisConfigured,
    publishRealtimeMessage,
    publishRealtimeReaction,
    publishRealtimeStatus,
} from '../src/services/realtime.service.js';
import { chatEventBus } from '../src/services/event-bus.service.js';

test('getConversationChannelName builds conversation-scoped channel names', () => {
    assert.equal(
        getConversationChannelName('abc-123'),
        'conversation-abc-123'
    );
});

test('realtime publishers degrade gracefully without throwing when Redis env vars are missing', async () => {
    const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
    const prevToken = process.env.UPSTASH_REDIS_REST_TOKEN;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;

    try {
        assert.equal(isUpstashRedisConfigured(), false);

        const msgResult = await publishRealtimeMessage({
            id: 'msg-1',
            conversationId: 'conv-1',
            senderId: 'user-1',
            receiverId: 'conv-1',
            content: 'hello',
            createdAt: new Date().toISOString(),
            isSentByMe: true,
            messageType: 'text',
        });
        assert.equal(msgResult, false);

        const statusResult = await publishRealtimeStatus({
            messageId: 'msg-1',
            conversationId: 'conv-1',
            status: 'delivered',
            timestamp: new Date().toISOString(),
        });
        assert.equal(statusResult, false);

        const reactionResult = await publishRealtimeReaction({
            messageId: 'msg-1',
            conversationId: 'conv-1',
            reactions: [],
            timestamp: new Date().toISOString(),
        });
        assert.equal(reactionResult, false);
    } finally {
        if (prevUrl !== undefined) process.env.UPSTASH_REDIS_REST_URL = prevUrl;
        if (prevToken !== undefined) process.env.UPSTASH_REDIS_REST_TOKEN = prevToken;
    }
});

test('chatEventBus emits conversation events without throwing when Upstash Redis is unavailable', () => {
    const received = [];
    const listener = (evt) => received.push(evt);
    chatEventBus.on('conversation:conv-test', listener);

    try {
        chatEventBus.publishNewMessage({
            userId: 'user-test',
            contactId: 'conv-test',
            message: {
                id: 'wamid.test.1',
                sender_id: 'user-test',
                receiver_id: 'conv-test',
                content: 'Test event bus message',
                timestamp: '2026-01-01T00:00:00.000Z',
                is_sent_by_me: true,
                message_type: 'text',
                status: 'sent',
            },
        });

        chatEventBus.publishStatusUpdate({
            userId: 'user-test',
            contactId: 'conv-test',
            messageId: 'wamid.test.1',
            status: 'READ',
        });

        chatEventBus.publishReactionUpdate({
            userId: 'user-test',
            contactId: 'conv-test',
            messageId: 'wamid.test.1',
            reactions: [{ emoji: '🔥', from: '910000000000', timestamp: '2026-01-01T00:00:01.000Z' }],
        });

        assert.equal(received.length, 3);
        assert.equal(received[0].type, 'new_message');
        assert.equal(received[1].type, 'status_update');
        assert.equal(received[2].type, 'reaction_update');
    } finally {
        chatEventBus.off('conversation:conv-test', listener);
    }
});
