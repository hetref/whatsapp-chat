import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { bearer } from 'better-auth/plugins';
import { expo } from '@better-auth/expo';
import { prisma } from '@repo/db';
import { env } from '../config/env.js';

/**
 * Shared Better Auth instance mounted directly on Express (:4000)
 * so the Android app runs independently without requiring the Next.js frontend.
 */
export const auth = betterAuth({
    database: prismaAdapter(prisma, {
        provider: 'postgresql',
    }),
    baseURL: env.betterAuthUrl || `http://localhost:${env.apiPort}`,
    secret: env.betterAuthSecret,
    plugins: [expo(), bearer()],
    trustedOrigins: (request) => {
        const origins = new Set([
            'wachat://',
            'wachat://*',
            'exp://*',
            'exp://**',
            'http://localhost:3000',
            `http://localhost:${env.apiPort}`,
            'http://localhost:8081',
        ]);
        if (env.betterAuthUrl) {
            origins.add(env.betterAuthUrl);
        }
        if (env.nodeEnv !== 'production' && request) {
            const origin = request.headers.get('origin');
            if (
                origin &&
                (origin.startsWith('http://192.168.') ||
                    origin.startsWith('http://10.') ||
                    origin.startsWith('http://172.') ||
                    origin.startsWith('http://localhost:') ||
                    origin.startsWith('exp://') ||
                    origin.startsWith('wachat://'))
            ) {
                origins.add(origin);
            }
        }
        return Array.from(origins);
    },
    emailAndPassword: {
        enabled: true,
        requireEmailVerification: false,
    },
    session: {
        expiresIn: 60 * 60 * 24 * 7,
        updateAge: 60 * 60 * 24,
        cookieCache: {
            enabled: true,
            maxAge: 5 * 60,
        },
    },
});
