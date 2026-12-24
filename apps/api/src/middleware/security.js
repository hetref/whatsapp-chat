import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { env, getAllowedOrigins } from '../config/env.js';

function isDevLanOrExpoOrigin(origin) {
    if (!origin || env.nodeEnv === 'production') return false;
    return (
        origin.startsWith('http://localhost:') ||
        origin.startsWith('http://127.0.0.1:') ||
        /^http:\/\/(192\.168\.|10\.|172\.)[\d.]+(?::\d+)?$/.test(origin) ||
        origin.startsWith('exp://') ||
        origin.startsWith('wachat://')
    );
}

export function createSecurityMiddleware() {
    const allowedOrigins = getAllowedOrigins();

    const corsMiddleware = cors({
        origin(origin, callback) {
            if (!origin || allowedOrigins.includes(origin) || isDevLanOrExpoOrigin(origin)) {
                callback(null, true);
                return;
            }

            callback(new Error('Origin not allowed by CORS'));
        },
        credentials: true,
    });

    const limiter = rateLimit({
        windowMs: 60 * 1000,
        limit: 240,
        standardHeaders: true,
        legacyHeaders: false,
        validate: { xForwardedForHeader: false },
    });

    const securityHeaders = helmet({
        crossOriginResourcePolicy: { policy: 'cross-origin' },
    });

    return {
        corsMiddleware,
        limiter,
        securityHeaders,
    };
}
