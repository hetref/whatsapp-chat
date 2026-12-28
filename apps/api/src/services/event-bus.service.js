import { EventEmitter } from 'node:events';
import {
    publishRealtimeMessage,
    publishRealtimeReaction,
    publishRealtimeStatus,
} from './realtime.service.js';

class ChatEventBus extends EventEmitter {
    constructor() {
        super();
        this.setMaxListeners(200);
    }

    /**
     * Broadcast a message status update to subscribers and Upstash Realtime.
     * @param {Object} event
     * @param {string} event.userId
     * @param {string} [event.contactId]
     * @param {string} [event.groupId]
     * @param {string} event.messageId
     * @param {'PENDING'|'SENT'|'DELIVERED'|'READ'|'FAILED'} event.status
     * @param {string} [event.timestamp]
     * @param {string} [event.deliveredAt]
     * @param {string} [event.readAt]
     * @param {string} [event.errorMessage]
     * @param {string} [event.recipientId]
     */
    publishStatusUpdate(event) {
        const payload = {
            type: 'status_update',
            messageId: event.messageId,
            status: event.status.toLowerCase(),
            statusUpper: event.status,
            deliveredAt: event.deliveredAt || null,
            readAt: event.readAt || null,
            errorMessage: event.errorMessage || null,
            timestamp: event.timestamp || new Date().toISOString(),
            contactId: event.contactId || null,
            recipientId: event.recipientId || null,
        };

        if (event.userId) {
            this.emit(`user:${event.userId}`, payload);
        }

        if (event.contactId) {
            this.emit(`conversation:${event.contactId}`, payload);
            void publishRealtimeStatus({
                messageId: event.messageId,
                conversationId: event.contactId,
                status: payload.status,
                deliveredAt: payload.deliveredAt,
                readAt: payload.readAt,
                errorMessage: payload.errorMessage,
                timestamp: payload.timestamp,
            });
        }

        if (event.groupId) {
            this.emit(`conversation:${event.groupId}`, payload);
            void publishRealtimeStatus({
                messageId: event.messageId,
                conversationId: event.groupId,
                status: payload.status,
                deliveredAt: payload.deliveredAt,
                readAt: payload.readAt,
                errorMessage: payload.errorMessage,
                timestamp: payload.timestamp,
            });
        }

        this.emit('status_update', { ...payload, userId: event.userId });
    }

    /**
     * Broadcast a newly persisted message to subscribers and Upstash Realtime.
     * @param {Object} event
     * @param {string} event.userId
     * @param {string} [event.contactId]
     * @param {string} [event.groupId]
     * @param {Object} event.message
     */
    publishNewMessage(event) {
        const payload = {
            type: 'new_message',
            message: event.message,
            contactId: event.contactId || event.message?.contactId,
            groupId: event.groupId || null,
        };

        if (event.userId) {
            this.emit(`user:${event.userId}`, payload);
        }

        const msg = event.message || {};
        if (event.contactId) {
            this.emit(`conversation:${event.contactId}`, payload);
            void publishRealtimeMessage({
                id: msg.id,
                conversationId: event.contactId,
                senderId: msg.sender_id || event.userId,
                receiverId: msg.receiver_id || event.contactId,
                content: msg.content || '',
                createdAt: msg.timestamp || new Date().toISOString(),
                isSentByMe: msg.is_sent_by_me,
                messageType: msg.message_type || 'text',
                mediaData: msg.media_data ?? null,
                status: msg.status || 'sent',
            });
        }

        if (event.groupId) {
            this.emit(`conversation:${event.groupId}`, payload);
            void publishRealtimeMessage({
                id: msg.id,
                conversationId: event.groupId,
                senderId: msg.sender_id || event.userId,
                receiverId: msg.receiver_id || event.groupId,
                content: msg.content || '',
                createdAt: msg.timestamp || new Date().toISOString(),
                isSentByMe: msg.is_sent_by_me,
                messageType: msg.message_type || 'text',
                mediaData: msg.media_data ?? null,
                status: msg.status || 'sent',
            });
        }

        this.emit('new_message', { ...payload, userId: event.userId });
    }

    /**
     * Broadcast a reaction update to subscribers and Upstash Realtime.
     * @param {Object} event
     * @param {string} event.userId
     * @param {string} [event.contactId]
     * @param {string} event.messageId
     * @param {Array} event.reactions
     * @param {string} [event.timestamp]
     */
    publishReactionUpdate(event) {
        const payload = {
            type: 'reaction_update',
            messageId: event.messageId,
            reactions: event.reactions || [],
            contactId: event.contactId || null,
            timestamp: event.timestamp || new Date().toISOString(),
        };

        if (event.userId) {
            this.emit(`user:${event.userId}`, payload);
        }

        if (event.contactId) {
            this.emit(`conversation:${event.contactId}`, payload);
            void publishRealtimeReaction({
                messageId: event.messageId,
                conversationId: event.contactId,
                reactions: payload.reactions,
                timestamp: payload.timestamp,
            });
        }

        this.emit('reaction_update', { ...payload, userId: event.userId });
    }
}

export const chatEventBus = new ChatEventBus();
