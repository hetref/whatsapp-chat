import crypto from 'node:crypto';
import { prisma } from '@repo/db';
import { env } from '../config/env.js';

const SESSION_COOKIE_NAMES = [
    '__Secure-better-auth.session_token',
    'better-auth.session_token',
];

function parseCookieHeader(cookieHeader) {
    const cookies = {};
    if (!cookieHeader || typeof cookieHeader !== 'string') return cookies;
    for (const part of cookieHeader.split(';')) {
        const eqIdx = part.indexOf('=');
        if (eqIdx === -1) continue;
        const name = part.slice(0, eqIdx).trim();
        const rawVal = part.slice(eqIdx + 1).trim();
        if (!name) continue;
        try {
            cookies[name] = decodeURIComponent(rawVal);
        } catch {
            cookies[name] = rawVal;
        }
    }
    return cookies;
}

/**
 * Verifies a Better Auth signed cookie (`<token>.<base64_hmac_sha256>`) using BETTER_AUTH_SECRET.
 * Returns the raw session token if valid, or null if signature check fails.
 */
function extractVerifiedToken(rawToken, secret) {
    if (!rawToken || typeof rawToken !== 'string') return null;
    const lastDot = rawToken.lastIndexOf('.');
    if (lastDot === -1) {
        return rawToken.trim() || null;
    }

    const token = rawToken.slice(0, lastDot);
    const providedSig = rawToken.slice(lastDot + 1);
    if (!token || !providedSig) return null;

    if (!secret) {
        return null;
    }

    const expectedSig = crypto
        .createHmac('sha256', secret)
        .update(token)
        .digest('base64');

    const providedBuf = Buffer.from(providedSig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (
        providedBuf.length === expectedBuf.length &&
        crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
        return token;
    }

    return null;
}

/**
 * Extracts raw or signed session token from Authorization Bearer header or Better Auth cookie.
 */
export function extractBetterAuthToken(req) {
    const authHeader = req.headers.authorization;
    if (authHeader && typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
        const bearerVal = authHeader.slice(7).trim();
        if (bearerVal) {
            return extractVerifiedToken(bearerVal, env.betterAuthSecret) || bearerVal;
        }
    }

    const cookies = parseCookieHeader(req.headers.cookie);
    for (const name of SESSION_COOKIE_NAMES) {
        if (cookies[name]) {
            const verified = extractVerifiedToken(cookies[name], env.betterAuthSecret);
            if (verified) return verified;
        }
    }

    return null;
}

/**
 * Resolves an authenticated Better Auth session against PostgreSQL (`sessions` table).
 */
export async function resolveBetterAuthSession(req) {
    const token = extractBetterAuthToken(req);
    if (!token) return null;

    const session = await prisma.session.findUnique({
        where: { token },
        include: {
            user: {
                select: {
                    id: true,
                    email: true,
                    name: true,
                    image: true,
                    isActive: true,
                },
            },
        },
    });

    if (!session || session.expiresAt <= new Date() || !session.user?.isActive) {
        return null;
    }

    return session;
}

/**
 * Express middleware that connects Better Auth sessions directly with Express routes.
 * Preserves existing `x-user-id` forwarded from Next.js proxy while enabling direct
 * cookie or Bearer-authenticated calls from Expo / API clients.
 */
export async function attachBetterAuthSession(req, _res, next) {
    try {
        if (req.headers['x-user-id'] && typeof req.headers['x-user-id'] === 'string') {
            return next();
        }

        const session = await resolveBetterAuthSession(req);
        if (session) {
            req.betterAuthSession = session;
            req.user = session.user;
            req.headers['x-user-id'] = session.userId;
        }
    } catch (err) {
        console.warn('[BetterAuth Express] Session verification warning:', err.message);
    }

    return next();
}
