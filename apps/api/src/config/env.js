export const env = {
    nodeEnv: process.env.NODE_ENV || 'development',
    apiPort: Number(process.env.API_PORT || 4000),
    webOrigin: process.env.WEB_ORIGIN || 'http://localhost:3000',
    apiAllowedOrigins: (process.env.API_ALLOWED_ORIGINS || '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean),
    trustProxy: process.env.API_TRUST_PROXY !== 'false',
    razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || '',
    betterAuthSecret: process.env.BETTER_AUTH_SECRET || '',
    betterAuthUrl: process.env.BETTER_AUTH_URL || 'http://localhost:3000',
    expoAccessToken: process.env.EXPO_ACCESS_TOKEN || '',
    pushCronSecret: process.env.PUSH_CRON_SECRET || process.env.CRON_SECRET || '',
};

export function getAllowedOrigins() {
    const defaults = [
        env.webOrigin,
        env.betterAuthUrl,
        'http://localhost:3000',
        'http://localhost:3001',
        'http://localhost:8081',
        'https://lr1.aryanshinde.in',
    ];
    return Array.from(new Set([...defaults, ...env.apiAllowedOrigins].filter(Boolean)));
}
