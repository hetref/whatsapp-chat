import 'dotenv/config';
import express from 'express';
import morgan from 'morgan';
import { toNodeHandler } from 'better-auth/node';
import { prisma } from '@repo/db';
import { env } from './config/env.js';
import { auth } from './services/auth.service.js';
import { createSecurityMiddleware } from './middleware/security.js';
import { attachBetterAuthSession, resolveBetterAuthSession } from './middleware/better-auth.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import campaignsRouter from './routes/campaigns.routes.js';
import flowEndpointRouter from './routes/flow-endpoint.routes.js';
import mobileRouter from './routes/mobile.routes.js';
import pushRouter from './routes/push.routes.js';
import razorpayWebhookRouter from './routes/razorpay-webhook.routes.js';
import razorpayRouter from './routes/razorpay.routes.js';
import subscriptionRouter from './routes/subscription.routes.js';
import wachatRouter from './routes/wachat.routes.js';
import webhookRouter from './routes/webhook.routes.js';
import { startCampaignDispatcher, stopCampaignDispatcher } from './services/campaign-dispatcher.service.js';
import { syncFlowEndpointsOnMeta } from './services/flow-s3-key.service.js';
import { ensureFlowTunnel } from './services/flow-tunnel.service.js';

const app = express();
const { corsMiddleware, limiter, securityHeaders } = createSecurityMiddleware();
const port = env.apiPort;

// Trust reverse proxy (Next.js / Nginx / Cloudflare / Ingress)
app.set('trust proxy', 1);

// Always return fresh payloads for API routes (no ETag/304 behavior).
app.set('etag', false);

app.disable('x-powered-by');
app.use(morgan(env.nodeEnv === 'production' ? 'combined' : 'dev'));
app.use(securityHeaders);
app.use(corsMiddleware);
app.use(limiter);
app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
});

// Convenience session summary endpoint (checked before Better Auth catch-all)
app.get('/api/auth/session', async (req, res) => {
    try {
        const session = await resolveBetterAuthSession(req);
        if (!session) {
            return res.status(401).json({ authenticated: false, user: null });
        }
        return res.json({
            authenticated: true,
            user: session.user,
            expiresAt: session.expiresAt,
        });
    } catch (error) {
        return res.status(500).json({
            authenticated: false,
            error: error instanceof Error ? error.message : 'Session check failed',
        });
    }
});

// Better Auth endpoint (mounted BEFORE express.json so Better Auth reads the raw request body)
app.all('/api/auth/*', toNodeHandler(auth));

// Razorpay signature verification requires the untouched raw body.
app.use('/api/razorpay/webhook', express.raw({ type: 'application/json' }), razorpayWebhookRouter);
app.use(express.json({ limit: '2mb', verify(req, _res, raw) {
    if (req.originalUrl.startsWith('/api/webhook')) req.webhookBytes = raw;
} }));

app.use('/api/webhook', webhookRouter);
app.use('/api/flow-endpoint', flowEndpointRouter);
app.use('/api', attachBetterAuthSession);
app.use('/api/campaigns', campaignsRouter);
app.use('/api', pushRouter);
app.use('/api', mobileRouter);
app.use('/api', razorpayRouter);
app.use('/api', subscriptionRouter);
app.use('/api', wachatRouter);

app.get('/health', (_req, res) => {
    res.json({
        ok: true,
        service: 'api',
        betterAuthConfigured: Boolean(env.betterAuthSecret),
        betterAuthUrl: env.betterAuthUrl,
        uptime: process.uptime(),
        timestamp: new Date().toISOString(),
    });
});

app.get('/db/health', async (_req, res) => {
    try {
        await prisma.$queryRaw`SELECT 1`;
        res.json({ ok: true, db: 'connected' });
    } catch (error) {
        res.status(500).json({
            ok: false,
            db: 'disconnected',
            error: error instanceof Error ? error.message : 'Unknown error',
        });
    }
});

app.use(notFoundHandler);
app.use(errorHandler);

const isVercel = Boolean(process.env.VERCEL);

if (!isVercel) {
    app.listen(port, async () => {
        console.log(`API running on http://localhost:${port}`);
        // Only auto-start dev tunnel / endpoint sync when explicitly enabled in non-production
        if (process.env.NODE_ENV !== 'production' && process.env.AUTO_FLOW_TUNNEL === 'true') {
            await ensureFlowTunnel(process.env.NGROK_DOMAIN, port).catch(() => {});
            syncFlowEndpointsOnMeta().catch(() => {});
        }
        startCampaignDispatcher();
    });

    process.on('SIGTERM', () => stopCampaignDispatcher());
    process.on('SIGINT', () => stopCampaignDispatcher());
}

export default app;

