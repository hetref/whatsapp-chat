import { prisma } from '@repo/db';
import { env } from '../config/env.js';

export const EXPO_PUSH_SEND_URL = 'https://exp.host/--/api/v2/push/send';
export const EXPO_PUSH_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';

const EXPO_SEND_BATCH_SIZE = 100;
const EXPO_RECEIPTS_BATCH_SIZE = 1000;
const EXPO_REQUEST_TIMEOUT_MS = 10_000;
const RECEIPT_INITIAL_DELAY_MS = 15 * 60 * 1000;
const RECEIPT_MAX_AGE_HOURS = 24;

/**
 * Validates whether a token matches Expo's push token format.
 * Supports both ExponentPushToken[...] and ExpoPushToken[...].
 */
export function isValidExpoPushToken(token) {
    if (typeof token !== 'string') return false;
    const trimmed = token.trim();
    if (trimmed.length < 18 || trimmed.length > 255) return false;
    return /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9+/_=-]+\]$/.test(trimmed);
}

export function normalizePushPlatform(platform) {
    const val = String(platform || '').trim().toLowerCase();
    if (val === 'android' || val === 'ios') return val;
    return null;
}

export function chunkArray(items, size) {
    if (!Array.isArray(items) || size <= 0) return [];
    const chunks = [];
    for (let i = 0; i < items.length; i += size) {
        chunks.push(items.slice(i, i + size));
    }
    return chunks;
}

export function buildEventKey({ type, messageId, dedupeSalt = '' }) {
    const normalizedType = type === 'reaction' ? 'reaction' : 'message';
    const base = `${normalizedType}:${String(messageId || '').trim()}`;
    return dedupeSalt ? `${base}:${String(dedupeSalt).trim()}` : base;
}

function sanitizeSenderName(senderName) {
    if (typeof senderName !== 'string') return '';
    return senderName.replace(/\s+/g, ' ').trim().slice(0, 60);
}

function sanitizeMessagePreview(messagePreview) {
    if (typeof messagePreview !== 'string') return '';
    const cleaned = messagePreview.replace(/\s+/g, ' ').trim();
    if (!cleaned) return '';
    return cleaned.length > 160 ? `${cleaned.slice(0, 157)}...` : cleaned;
}

/**
 * Constructs notification payloads showing sender name and message preview
 * along with deep-link conversation metadata.
 */
export function buildNotificationPayload({
    type,
    conversationId,
    messageId,
    senderName = '',
    messagePreview = '',
    emoji = '',
}) {
    const convId = String(conversationId);
    const msgId = String(messageId);
    const cleanSender = sanitizeSenderName(senderName);
    const cleanPreview = sanitizeMessagePreview(messagePreview);

    if (type === 'reaction') {
        const cleanEmoji = typeof emoji === 'string' ? emoji.trim() : '';
        return {
            title: cleanSender || 'New reaction',
            body: cleanEmoji
                ? `Reacted ${cleanEmoji} to your message`
                : 'Someone reacted to your message.',
            data: {
                type: 'reaction',
                conversationId: convId,
                messageId: msgId,
            },
            sound: 'default',
            priority: 'high',
            channelId: 'messages',
        };
    }

    return {
        title: cleanSender || 'New message',
        body: cleanPreview || 'You received a new message.',
        data: {
            type: 'message',
            conversationId: convId,
            messageId: msgId,
        },
        sound: 'default',
        priority: 'high',
        channelId: 'messages',
    };
}

function buildExpoHeaders() {
    const headers = {
        Accept: 'application/json',
        'Accept-Encoding': 'gzip, deflate',
        'Content-Type': 'application/json',
    };
    if (env.expoAccessToken) {
        headers.Authorization = `Bearer ${env.expoAccessToken}`;
    }
    return headers;
}

async function postExpoJson(url, body, fetchImpl = fetch) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), EXPO_REQUEST_TIMEOUT_MS);
    try {
        const response = await fetchImpl(url, {
            method: 'POST',
            headers: buildExpoHeaders(),
            body: JSON.stringify(body),
            signal: controller.signal,
        });
        const text = await response.text();
        let json = null;
        try {
            json = text ? JSON.parse(text) : null;
        } catch {
            json = null;
        }
        return { ok: response.ok, status: response.status, json, rawText: text };
    } finally {
        clearTimeout(timeoutId);
    }
}

/**
 * Deactivates Expo push tokens when unregistered by user or flagged DeviceNotRegistered.
 */
export async function deactivatePushTokens(tokens, reason = 'DeviceNotRegistered', db = prisma) {
    const list = Array.from(new Set((tokens || []).filter(Boolean)));
    if (list.length === 0) return 0;

    const result = await db.pushDeviceToken.updateMany({
        where: { token: { in: list }, isActive: true },
        data: {
            isActive: false,
            disabledAt: new Date(),
            disabledReason: String(reason || 'deactivated').slice(0, 120),
        },
    });
    return result.count || 0;
}

/**
 * Sends a batch of push notifications via Expo Push API (`https://exp.host/--/api/v2/push/send`)
 * and persists push tickets into `push_notification_receipts` for durable receipt tracking.
 */
export async function notifyUserOnEvent(
    {
        recipientUserId,
        senderId = null,
        senderName = '',
        messagePreview = '',
        emoji = '',
        type,
        conversationId,
        messageId,
        dedupeSalt = '',
    },
    deps = {}
) {
    const db = deps.prisma || prisma;
    const fetchImpl = deps.fetch || fetch;

    if (!recipientUserId || !conversationId || !messageId) {
        return { sent: 0, skipped: 'missing_fields' };
    }

    // Never send a notification back to the sender.
    if (senderId && String(senderId) === String(recipientUserId)) {
        return { sent: 0, skipped: 'sender_is_recipient' };
    }

    const user = await db.user.findUnique({
        where: { id: String(recipientUserId) },
        select: { id: true, isActive: true },
    });
    if (!user || !user.isActive) {
        return { sent: 0, skipped: 'inactive_or_missing_user' };
    }

    const devices = await db.pushDeviceToken.findMany({
        where: { userId: String(recipientUserId), isActive: true },
        select: { id: true, token: true },
    });

    if (!devices.length) {
        return { sent: 0, skipped: 'no_active_devices' };
    }

    const eventType = type === 'reaction' ? 'reaction' : 'message';
    const eventKey = buildEventKey({ type: eventType, messageId, dedupeSalt });
    const nextCheckAt = new Date(Date.now() + RECEIPT_INITIAL_DELAY_MS);

    // Reserve per-device receipt rows up front using (deviceTokenId, eventKey) unique constraint
    // so webhook retries or parallel workers never emit duplicate notifications.
    const claimedDevices = [];
    for (const device of devices) {
        try {
            const receiptRow = await db.pushNotificationReceipt.create({
                data: {
                    deviceTokenId: device.id,
                    eventKey,
                    eventType,
                    conversationId: String(conversationId),
                    messageId: String(messageId),
                    status: 'PENDING',
                    nextCheckAt,
                },
                select: { id: true },
            });
            claimedDevices.push({ ...device, receiptRowId: receiptRow.id });
        } catch (err) {
            if (err?.code === 'P2002') {
                continue;
            }
            console.warn('[Push Service] Could not claim dedupe record:', err?.message || err);
        }
    }

    if (claimedDevices.length === 0) {
        return { sent: 0, skipped: 'duplicate_event' };
    }

    const basePayload = buildNotificationPayload({
        type: eventType,
        conversationId,
        messageId,
        senderName,
        messagePreview,
        emoji,
    });

    const batches = chunkArray(claimedDevices, EXPO_SEND_BATCH_SIZE);
    let sentCount = 0;
    const unregisteredTokens = [];

    for (const batch of batches) {
        const messages = batch.map((device) => ({
            to: device.token,
            ...basePayload,
        }));

        try {
            const res = await postExpoJson(EXPO_PUSH_SEND_URL, messages, fetchImpl);
            const tickets = Array.isArray(res.json?.data) ? res.json.data : null;

            if (!res.ok || !tickets) {
                console.warn(
                    '[Push Service] Expo push send returned unexpected response:',
                    res.status,
                    res.json?.errors || res.rawText?.slice(0, 200)
                );
                await db.pushNotificationReceipt.updateMany({
                    where: { id: { in: batch.map((d) => d.receiptRowId) } },
                    data: {
                        status: 'ERROR',
                        errorCode: `HTTP_${res.status}`,
                        errorMessage: 'Expo push API request failed',
                        checkedAt: new Date(),
                    },
                });
                continue;
            }

            for (let idx = 0; idx < batch.length; idx += 1) {
                const device = batch[idx];
                const ticket = tickets[idx];
                if (!ticket) continue;

                if (ticket.status === 'ok' && ticket.id) {
                    sentCount += 1;
                    await db.pushNotificationReceipt.update({
                        where: { id: device.receiptRowId },
                        data: {
                            ticketId: String(ticket.id),
                            status: 'PENDING',
                            nextCheckAt,
                        },
                    });
                } else {
                    const errorCode = ticket.details?.error ? String(ticket.details.error) : 'TicketError';
                    await db.pushNotificationReceipt.update({
                        where: { id: device.receiptRowId },
                        data: {
                            status: 'ERROR',
                            errorCode,
                            errorMessage: ticket.message ? String(ticket.message) : null,
                            checkedAt: new Date(),
                        },
                    });

                    if (errorCode === 'DeviceNotRegistered') {
                        unregisteredTokens.push(device.token);
                    }
                }
            }
        } catch (err) {
            console.warn('[Push Service] Network failure sending Expo push batch:', err?.message || err);
            await db.pushNotificationReceipt.updateMany({
                where: { id: { in: batch.map((d) => d.receiptRowId) } },
                data: {
                    status: 'ERROR',
                    errorCode: 'NETWORK_ERROR',
                    errorMessage: err instanceof Error ? err.message : 'Network error',
                    checkedAt: new Date(),
                },
            }).catch(() => {});
        }
    }

    if (unregisteredTokens.length > 0) {
        await deactivatePushTokens(unregisteredTokens, 'DeviceNotRegistered', db);
    }

    return {
        sent: sentCount,
        claimed: claimedDevices.length,
        deactivated: unregisteredTokens.length,
    };
}

/**
 * Convenience helper when an incoming WhatsApp/Flow message is saved for the recipient user.
 */
export async function notifyNewIncomingMessage(
    { recipientUserId, senderId = null, senderName = '', messagePreview = '', conversationId, messageId },
    deps = {}
) {
    return notifyUserOnEvent(
        {
            recipientUserId,
            senderId,
            senderName,
            messagePreview,
            type: 'message',
            conversationId,
            messageId,
        },
        deps
    );
}

/**
 * Convenience helper when an incoming non-empty reaction is added/updated for the recipient user.
 */
export async function notifyNewIncomingReaction(
    {
        recipientUserId,
        senderId = null,
        senderName = '',
        conversationId,
        messageId,
        emoji,
        reactionTimestamp = '',
    },
    deps = {}
) {
    if (!emoji) {
        return { sent: 0, skipped: 'reaction_removed' };
    }
    const dedupeSalt = `${String(senderId || 'contact')}:${String(emoji)}:${String(reactionTimestamp || '')}`;
    return notifyUserOnEvent(
        {
            recipientUserId,
            senderId,
            senderName,
            emoji,
            type: 'reaction',
            conversationId,
            messageId,
            dedupeSalt,
        },
        deps
    );
}

/**
 * Reconciles persisted Expo push receipts against `https://exp.host/--/api/v2/push/getReceipts`.
 * Intended to be called by a scheduled job / cron worker (`npm run push:receipts` or POST /api/notifications/receipts/process).
 */
export async function processPendingPushReceipts(
    { limit = 500, maxAgeHours = RECEIPT_MAX_AGE_HOURS } = {},
    deps = {}
) {
    const db = deps.prisma || prisma;
    const fetchImpl = deps.fetch || fetch;
    const now = new Date();
    const expiryCutoff = new Date(now.getTime() - maxAgeHours * 60 * 60 * 1000);

    // Expire unconfirmed tickets older than Expo's 24h retention window.
    const expired = await db.pushNotificationReceipt.updateMany({
        where: {
            status: 'PENDING',
            createdAt: { lt: expiryCutoff },
        },
        data: {
            status: 'EXPIRED',
            checkedAt: now,
        },
    });

    const pending = await db.pushNotificationReceipt.findMany({
        where: {
            status: 'PENDING',
            ticketId: { not: null },
            nextCheckAt: { lte: now },
        },
        orderBy: { nextCheckAt: 'asc' },
        take: Math.min(Math.max(Number(limit) || 100, 1), 2000),
        include: {
            deviceToken: {
                select: { id: true, token: true },
            },
        },
    });

    if (pending.length === 0) {
        return {
            checked: 0,
            delivered: 0,
            errors: 0,
            deactivated: 0,
            expired: expired.count || 0,
        };
    }

    let delivered = 0;
    let errors = 0;
    const unregisteredTokens = [];
    const chunks = chunkArray(pending, EXPO_RECEIPTS_BATCH_SIZE);

    for (const chunk of chunks) {
        const ids = chunk.map((item) => item.ticketId).filter(Boolean);
        if (ids.length === 0) continue;

        try {
            const res = await postExpoJson(EXPO_PUSH_RECEIPTS_URL, { ids }, fetchImpl);
            const receiptMap = res.json?.data && typeof res.json.data === 'object' ? res.json.data : null;

            if (!res.ok || !receiptMap) {
                console.warn('[Push Receipts] Unexpected Expo getReceipts response:', res.status);
                continue;
            }

            for (const row of chunk) {
                const receipt = receiptMap[row.ticketId];
                if (!receipt) {
                    await db.pushNotificationReceipt.update({
                        where: { id: row.id },
                        data: {
                            attempts: { increment: 1 },
                            nextCheckAt: new Date(Date.now() + RECEIPT_INITIAL_DELAY_MS),
                            checkedAt: now,
                        },
                    });
                    continue;
                }

                if (receipt.status === 'ok') {
                    delivered += 1;
                    await db.pushNotificationReceipt.update({
                        where: { id: row.id },
                        data: {
                            status: 'DELIVERED',
                            attempts: { increment: 1 },
                            checkedAt: now,
                        },
                    });
                } else {
                    errors += 1;
                    const errorCode = receipt.details?.error ? String(receipt.details.error) : 'ReceiptError';
                    await db.pushNotificationReceipt.update({
                        where: { id: row.id },
                        data: {
                            status: 'ERROR',
                            errorCode,
                            errorMessage: receipt.message ? String(receipt.message) : null,
                            attempts: { increment: 1 },
                            checkedAt: now,
                        },
                    });

                    if (errorCode === 'DeviceNotRegistered' && row.deviceToken?.token) {
                        unregisteredTokens.push(row.deviceToken.token);
                    }
                }
            }
        } catch (err) {
            console.warn('[Push Receipts] Failed polling Expo receipts:', err?.message || err);
        }
    }

    const deactivated = await deactivatePushTokens(unregisteredTokens, 'DeviceNotRegistered', db);

    return {
        checked: pending.length,
        delivered,
        errors,
        deactivated,
        expired: expired.count || 0,
    };
}
