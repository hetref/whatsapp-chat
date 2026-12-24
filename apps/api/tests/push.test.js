import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {
    EXPO_PUSH_RECEIPTS_URL,
    EXPO_PUSH_SEND_URL,
    buildNotificationPayload,
    isValidExpoPushToken,
    normalizePushPlatform,
    notifyNewIncomingMessage,
    notifyNewIncomingReaction,
    processPendingPushReceipts,
} from '../src/services/push.service.js';
import pushRouter from '../src/routes/push.routes.js';
import { env } from '../src/config/env.js';

function createMockPrisma(initialDevices = [], initialUsers = []) {
    const users = new Map(initialUsers.map((u) => [u.id, { ...u }]));
    const devices = initialDevices.map((d) => ({ ...d }));
    const receipts = [];
    let seq = 1;

    return {
        _devices: devices,
        _receipts: receipts,
        user: {
            async findUnique({ where }) {
                return users.get(where.id) || null;
            },
        },
        pushDeviceToken: {
            async findMany({ where }) {
                return devices.filter(
                    (d) =>
                        (!where.userId || d.userId === where.userId) &&
                        (where.isActive === undefined || d.isActive === where.isActive)
                );
            },
            async updateMany({ where, data }) {
                let count = 0;
                for (const d of devices) {
                    const tokenMatch =
                        !where.token?.in || where.token.in.includes(d.token);
                    const activeMatch =
                        where.isActive === undefined || d.isActive === where.isActive;
                    if (tokenMatch && activeMatch) {
                        Object.assign(d, data);
                        count += 1;
                    }
                }
                return { count };
            },
        },
        pushNotificationReceipt: {
            async create({ data }) {
                const dup = receipts.find(
                    (r) =>
                        r.deviceTokenId === data.deviceTokenId &&
                        r.eventKey === data.eventKey
                );
                if (dup) {
                    const err = new Error('Unique constraint failed');
                    err.code = 'P2002';
                    throw err;
                }
                const row = {
                    id: `rec_${seq++}`,
                    ticketId: null,
                    attempts: 0,
                    createdAt: new Date(),
                    ...data,
                };
                receipts.push(row);
                return { ...row };
            },
            async update({ where, data }) {
                const row = receipts.find((r) => r.id === where.id);
                if (!row) throw new Error('Receipt not found');
                for (const [key, val] of Object.entries(data)) {
                    if (val && typeof val === 'object' && 'increment' in val) {
                        row[key] = (row[key] || 0) + val.increment;
                    } else {
                        row[key] = val;
                    }
                }
                return { ...row };
            },
            async updateMany({ where, data }) {
                let count = 0;
                for (const r of receipts) {
                    const matchId = !where.id?.in || where.id.in.includes(r.id);
                    const matchStatus = !where.status || r.status === where.status;
                    const matchCreated =
                        !where.createdAt?.lt || r.createdAt < where.createdAt.lt;
                    if (matchId && matchStatus && matchCreated) {
                        Object.assign(r, data);
                        count += 1;
                    }
                }
                return { count };
            },
            async findMany({ where, take }) {
                const matched = receipts
                    .filter((r) => {
                        if (where.status && r.status !== where.status) return false;
                        if (where.ticketId?.not === null && !r.ticketId) return false;
                        if (where.nextCheckAt?.lte && r.nextCheckAt > where.nextCheckAt.lte)
                            return false;
                        return true;
                    })
                    .slice(0, take || 100)
                    .map((r) => ({
                        ...r,
                        deviceToken: devices.find((d) => d.id === r.deviceTokenId) || null,
                    }));
                return matched;
            },
        },
    };
}

test('validates Expo push tokens and platforms strictly', () => {
    assert.equal(isValidExpoPushToken('ExponentPushToken[abc123_XYZ-99]'), true);
    assert.equal(isValidExpoPushToken('ExpoPushToken[abc123_XYZ-99]'), true);
    assert.equal(isValidExpoPushToken('fcm-raw-token'), false);
    assert.equal(isValidExpoPushToken('ExponentPushToken[]'), false);
    assert.equal(isValidExpoPushToken(''), false);

    assert.equal(normalizePushPlatform('Android'), 'android');
    assert.equal(normalizePushPlatform('IOS'), 'ios');
    assert.equal(normalizePushPlatform('web'), null);
});

test('builds minimal privacy-preserving payloads for messages and reactions', () => {
    const msgPayload = buildNotificationPayload({
        type: 'message',
        conversationId: 'conv-1',
        messageId: 'wamid.1',
    });
    assert.equal(msgPayload.title, 'New message');
    assert.equal(msgPayload.body, 'You received a new message.');
    assert.deepEqual(msgPayload.data, {
        type: 'message',
        conversationId: 'conv-1',
        messageId: 'wamid.1',
    });
    assert.equal(msgPayload.channelId, 'messages');

    const reactPayload = buildNotificationPayload({
        type: 'reaction',
        conversationId: 'conv-1',
        messageId: 'wamid.1',
    });
    assert.equal(reactPayload.title, 'New reaction');
    assert.equal(reactPayload.body, 'Someone reacted to your message.');
    assert.deepEqual(reactPayload.data, {
        type: 'reaction',
        conversationId: 'conv-1',
        messageId: 'wamid.1',
    });

    const richMsgPayload = buildNotificationPayload({
        type: 'message',
        conversationId: 'conv-1',
        messageId: 'wamid.2',
        senderName: 'Mayur',
        messagePreview: 'Hello, order confirmed!',
    });
    assert.equal(richMsgPayload.title, 'Mayur');
    assert.equal(richMsgPayload.body, 'Hello, order confirmed!');

    const richReactPayload = buildNotificationPayload({
        type: 'reaction',
        conversationId: 'conv-1',
        messageId: 'wamid.2',
        senderName: 'Mayur',
        emoji: '❤️',
    });
    assert.equal(richReactPayload.title, 'Mayur');
    assert.equal(richReactPayload.body, 'Reacted ❤️ to your message');
});

test('never notifies sender or inactive users or empty reactions', async () => {
    const mockDb = createMockPrisma(
        [{ id: 'dev-1', userId: 'user-1', token: 'ExponentPushToken[valid_1111111111]', isActive: true }],
        [
            { id: 'user-1', isActive: true },
            { id: 'user-inactive', isActive: false },
        ]
    );
    let fetchCalled = false;
    const mockFetch = async () => {
        fetchCalled = true;
        throw new Error('Should not call Expo');
    };

    const selfRes = await notifyNewIncomingMessage(
        { recipientUserId: 'user-1', senderId: 'user-1', conversationId: 'c1', messageId: 'm1' },
        { prisma: mockDb, fetch: mockFetch }
    );
    assert.equal(selfRes.skipped, 'sender_is_recipient');

    const inactiveRes = await notifyNewIncomingMessage(
        { recipientUserId: 'user-inactive', senderId: 'c1', conversationId: 'c1', messageId: 'm1' },
        { prisma: mockDb, fetch: mockFetch }
    );
    assert.equal(inactiveRes.skipped, 'inactive_or_missing_user');

    const removedReaction = await notifyNewIncomingReaction(
        { recipientUserId: 'user-1', senderId: 'c1', conversationId: 'c1', messageId: 'm1', emoji: '' },
        { prisma: mockDb, fetch: mockFetch }
    );
    assert.equal(removedReaction.skipped, 'reaction_removed');
    assert.equal(fetchCalled, false);
});

test('sends to multiple devices via exp.host, deduplicates retries, and deactivates DeviceNotRegistered', async () => {
    const mockDb = createMockPrisma(
        [
            { id: 'dev-1', userId: 'user-1', token: 'ExponentPushToken[valid_device_1111]', isActive: true },
            { id: 'dev-2', userId: 'user-1', token: 'ExponentPushToken[stale_device_2222]', isActive: true },
        ],
        [{ id: 'user-1', isActive: true }]
    );

    const calls = [];
    const mockFetch = async (url, init) => {
        calls.push({ url, body: JSON.parse(init.body) });
        return {
            ok: true,
            status: 200,
            async text() {
                return JSON.stringify({
                    data: [
                        { status: 'ok', id: 'ticket-ok-1' },
                        {
                            status: 'error',
                            message: 'Token unregistered',
                            details: { error: 'DeviceNotRegistered' },
                        },
                    ],
                });
            },
        };
    };

    const res1 = await notifyNewIncomingMessage(
        { recipientUserId: 'user-1', senderId: 'contact-1', conversationId: 'contact-1', messageId: 'wamid-100' },
        { prisma: mockDb, fetch: mockFetch }
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, EXPO_PUSH_SEND_URL);
    assert.equal(calls[0].body.length, 2);
    assert.equal(res1.sent, 1);
    assert.equal(res1.deactivated, 1);
    assert.equal(mockDb._devices[0].isActive, true);
    assert.equal(mockDb._devices[1].isActive, false);
    assert.equal(mockDb._devices[1].disabledReason, 'DeviceNotRegistered');

    // Repeat webhook retry for the same message must be deduplicated cleanly
    const res2 = await notifyNewIncomingMessage(
        { recipientUserId: 'user-1', senderId: 'contact-1', conversationId: 'contact-1', messageId: 'wamid-100' },
        { prisma: mockDb, fetch: mockFetch }
    );
    assert.equal(res2.skipped, 'duplicate_event');
    assert.equal(calls.length, 1);
});

test('processes persisted push receipts and deactivates stale devices', async () => {
    const mockDb = createMockPrisma(
        [
            { id: 'dev-1', userId: 'user-1', token: 'ExponentPushToken[active_device_111]', isActive: true },
            { id: 'dev-2', userId: 'user-1', token: 'ExponentPushToken[gone_device_22222]', isActive: true },
        ],
        [{ id: 'user-1', isActive: true }]
    );

    // Seed two pending receipts due now + one expired receipt
    mockDb._receipts.push(
        {
            id: 'r-ok',
            deviceTokenId: 'dev-1',
            ticketId: 'ticket-1',
            eventKey: 'message:m1',
            eventType: 'message',
            conversationId: 'c1',
            messageId: 'm1',
            status: 'PENDING',
            attempts: 0,
            nextCheckAt: new Date(Date.now() - 1000),
            createdAt: new Date(),
        },
        {
            id: 'r-unreg',
            deviceTokenId: 'dev-2',
            ticketId: 'ticket-2',
            eventKey: 'reaction:m2',
            eventType: 'reaction',
            conversationId: 'c1',
            messageId: 'm2',
            status: 'PENDING',
            attempts: 0,
            nextCheckAt: new Date(Date.now() - 1000),
            createdAt: new Date(),
        },
        {
            id: 'r-old',
            deviceTokenId: 'dev-1',
            ticketId: 'ticket-old',
            eventKey: 'message:m-old',
            eventType: 'message',
            conversationId: 'c1',
            messageId: 'm-old',
            status: 'PENDING',
            attempts: 0,
            nextCheckAt: new Date(Date.now() - 1000),
            createdAt: new Date(Date.now() - 30 * 60 * 60 * 1000),
        }
    );

    let receiptUrl = null;
    const mockFetch = async (url, init) => {
        receiptUrl = url;
        const parsed = JSON.parse(init.body);
        assert.deepEqual(parsed.ids, ['ticket-1', 'ticket-2']);
        return {
            ok: true,
            status: 200,
            async text() {
                return JSON.stringify({
                    data: {
                        'ticket-1': { status: 'ok' },
                        'ticket-2': {
                            status: 'error',
                            message: 'Device unregistered',
                            details: { error: 'DeviceNotRegistered' },
                        },
                    },
                });
            },
        };
    };

    const summary = await processPendingPushReceipts({}, { prisma: mockDb, fetch: mockFetch });
    assert.equal(receiptUrl, EXPO_PUSH_RECEIPTS_URL);
    assert.equal(summary.expired, 1);
    assert.equal(summary.checked, 2);
    assert.equal(summary.delivered, 1);
    assert.equal(summary.errors, 1);
    assert.equal(summary.deactivated, 1);
    assert.equal(mockDb._devices[0].isActive, true);
    assert.equal(mockDb._devices[1].isActive, false);
});

test('push routes reject unauthenticated or spoofed userId requests with 401', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', pushRouter);

    const server = await new Promise((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
        const { port } = server.address();
        const base = `http://127.0.0.1:${port}`;

        // Forged x-user-id header without Better Auth session must still be rejected
        const r1 = await fetch(`${base}/api/notifications/register`, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'x-user-id': 'spoofed-user-id',
            },
            body: JSON.stringify({
                token: 'ExponentPushToken[abc1234567890]',
                platform: 'android',
                userId: 'spoofed-user-id',
            }),
        });
        assert.equal(r1.status, 401);

        const r2 = await fetch(`${base}/api/notifications/unregister`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ token: 'ExponentPushToken[abc1234567890]' }),
        });
        assert.equal(r2.status, 401);

        // Cron endpoint without valid cron secret or session returns 401
        const prevSecret = env.pushCronSecret;
        env.pushCronSecret = 'test-cron-secret';
        try {
            const r3 = await fetch(`${base}/api/notifications/receipts/process`, {
                method: 'POST',
                headers: { 'x-cron-secret': 'wrong' },
            });
            assert.equal(r3.status, 401);
        } finally {
            env.pushCronSecret = prevSecret;
        }
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});
