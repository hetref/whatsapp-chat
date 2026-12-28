import { Router } from 'express';
import { prisma } from '@repo/db';
import { env } from '../config/env.js';
import { resolveBetterAuthSession } from '../middleware/better-auth.js';
import {
    isValidExpoPushToken,
    normalizePushPlatform,
    processPendingPushReceipts,
} from '../services/push.service.js';

const router = Router();

/**
 * Derives user identity strictly from a verified Better Auth session.
 * Never trusts client-supplied userId in headers, query params, or request bodies.
 */
async function requireAuthenticatedUserId(req, res) {
    const session = req.betterAuthSession || (await resolveBetterAuthSession(req));
    if (!session?.userId) {
        res.status(401).json({ error: 'Unauthorized: Valid session required' });
        return null;
    }
    return session.userId;
}

function maskToken(token) {
    if (!token || token.length <= 16) return token;
    return `${token.slice(0, 22)}...${token.slice(-6)}`;
}

function sanitizeOptionalString(value, maxLen) {
    if (value === undefined || value === null) return null;
    const str = String(value).trim();
    return str ? str.slice(0, maxLen) : null;
}

/**
 * GET /api/notifications/devices
 * Lists registered push notification devices for the authenticated user.
 */
router.get('/notifications/devices', async (req, res, next) => {
    try {
        const userId = await requireAuthenticatedUserId(req, res);
        if (!userId) return;

        const devices = await prisma.pushDeviceToken.findMany({
            where: { userId },
            orderBy: { lastSeenAt: 'desc' },
            select: {
                id: true,
                token: true,
                platform: true,
                deviceName: true,
                appVersion: true,
                isActive: true,
                lastSeenAt: true,
                disabledAt: true,
                disabledReason: true,
                createdAt: true,
            },
        });

        res.json({
            devices: devices.map((d) => ({
                ...d,
                tokenPreview: maskToken(d.token),
                token: undefined,
            })),
        });
    } catch (error) {
        next(error);
    }
});

/**
 * POST /api/notifications/register
 * Registers or reactivates an Expo Push Token for the authenticated user.
 */
router.post('/notifications/register', async (req, res, next) => {
    try {
        const userId = await requireAuthenticatedUserId(req, res);
        if (!userId) return;

        const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
        if (!isValidExpoPushToken(token)) {
            return res.status(400).json({ error: 'Invalid Expo push token format' });
        }

        const platform = normalizePushPlatform(req.body?.platform);
        if (!platform) {
            return res.status(400).json({ error: 'Invalid platform; expected android or ios' });
        }

        const deviceName = sanitizeOptionalString(req.body?.deviceName, 120);
        const appVersion = sanitizeOptionalString(req.body?.appVersion, 32);
        const now = new Date();

        const record = await prisma.pushDeviceToken.upsert({
            where: { token },
            update: {
                userId,
                platform,
                deviceName,
                appVersion,
                isActive: true,
                lastSeenAt: now,
                disabledAt: null,
                disabledReason: null,
            },
            create: {
                userId,
                token,
                platform,
                deviceName,
                appVersion,
                isActive: true,
                lastSeenAt: now,
            },
            select: {
                id: true,
                platform: true,
                deviceName: true,
                appVersion: true,
                isActive: true,
                lastSeenAt: true,
            },
        });

        res.status(200).json({
            success: true,
            device: record,
        });
    } catch (error) {
        next(error);
    }
});

/**
 * PATCH /api/notifications/token
 * Updates metadata or active state for an existing token owned by the authenticated user.
 */
router.patch('/notifications/token', async (req, res, next) => {
    try {
        const userId = await requireAuthenticatedUserId(req, res);
        if (!userId) return;

        const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
        if (!isValidExpoPushToken(token)) {
            return res.status(400).json({ error: 'Invalid Expo push token format' });
        }

        const existing = await prisma.pushDeviceToken.findFirst({
            where: { token, userId },
            select: { id: true },
        });
        if (!existing) {
            return res.status(404).json({ error: 'Registered device token not found' });
        }

        const data = { lastSeenAt: new Date() };
        if (req.body?.deviceName !== undefined) {
            data.deviceName = sanitizeOptionalString(req.body.deviceName, 120);
        }
        if (req.body?.appVersion !== undefined) {
            data.appVersion = sanitizeOptionalString(req.body.appVersion, 32);
        }
        if (typeof req.body?.isActive === 'boolean') {
            data.isActive = req.body.isActive;
            data.disabledAt = req.body.isActive ? null : new Date();
            data.disabledReason = req.body.isActive ? null : 'user_disabled';
        }

        const updated = await prisma.pushDeviceToken.update({
            where: { id: existing.id },
            data,
            select: {
                id: true,
                platform: true,
                deviceName: true,
                appVersion: true,
                isActive: true,
                lastSeenAt: true,
            },
        });

        res.json({ success: true, device: updated });
    } catch (error) {
        next(error);
    }
});

async function handleUnregister(req, res, next) {
    try {
        const userId = await requireAuthenticatedUserId(req, res);
        if (!userId) return;

        const rawToken = req.body?.token ?? req.query?.token;
        const token = typeof rawToken === 'string' ? rawToken.trim() : '';
        if (!isValidExpoPushToken(token)) {
            return res.status(400).json({ error: 'Valid Expo push token is required' });
        }

        const result = await prisma.pushDeviceToken.updateMany({
            where: { token, userId, isActive: true },
            data: {
                isActive: false,
                disabledAt: new Date(),
                disabledReason: 'user_logout',
            },
        });

        res.json({
            success: true,
            deactivated: result.count || 0,
        });
    } catch (error) {
        next(error);
    }
}

router.post('/notifications/unregister', handleUnregister);
router.delete('/notifications/token', handleUnregister);

/**
 * POST /api/notifications/receipts/process
 * Reconciles pending Expo push receipts in PostgreSQL via a scheduled job or authenticated operator.
 */
router.post('/notifications/receipts/process', async (req, res, next) => {
    try {
        const providedSecret = req.headers['x-cron-secret'];
        const hasValidCronSecret = Boolean(
            env.pushCronSecret &&
            typeof providedSecret === 'string' &&
            providedSecret === env.pushCronSecret
        );

        if (!hasValidCronSecret) {
            const userId = await requireAuthenticatedUserId(req, res);
            if (!userId) return;
        }

        const limit = req.body?.limit ?? req.query?.limit;
        const summary = await processPendingPushReceipts({ limit });
        res.json({ success: true, ...summary });
    } catch (error) {
        next(error);
    }
});

export default router;
