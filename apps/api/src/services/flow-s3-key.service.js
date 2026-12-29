import crypto from 'node:crypto';
import {
    S3Client,
    PutObjectCommand,
    GetObjectCommand,
    HeadObjectCommand,
} from '@aws-sdk/client-s3';

const clean = (val) => String(val || '').replace(/^["']|["']$/g, '').trim();

const AWS_REGION = clean(process.env.AWS_REGION) || 'ap-south-1';
const AWS_BUCKET_NAME = clean(process.env.AWS_BUCKET_NAME) || 'wassupchat';
const AWS_ACCESS_KEY_ID = clean(process.env.AWS_ACCESS_KEY_ID);
const AWS_SECRET_ACCESS_KEY = clean(process.env.AWS_SECRET_ACCESS_KEY);

function getS3Client() {
    return new S3Client({
        region: AWS_REGION,
        credentials:
            AWS_ACCESS_KEY_ID && AWS_SECRET_ACCESS_KEY
                ? {
                      accessKeyId: AWS_ACCESS_KEY_ID,
                      secretAccessKey: AWS_SECRET_ACCESS_KEY,
                  }
                : undefined,
    });
}

/**
 * In-memory decrypted key cache with TTL to ensure sub-millisecond retrieval
 * for high-volume WhatsApp Flow screen interactions without repeated S3 latency.
 */
const keyCache = new Map();
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

function getEncryptionKey() {
    const rawToken =
        clean(process.env.ENCRYPTION_TOKEN) ||
        clean(process.env.API_KEY_ENCRYPTION_SECRET) ||
        'lkoiweeroisdoierjhdfiuerkjsdfg54';
    return crypto.createHash('sha256').update(rawToken).digest();
}

/**
 * Encrypts a PEM key using AES-256-GCM with the environment encryption token.
 * Output format: `ivHex:tagHex:cipherHex`
 */
export function encryptKey(pemText, customToken = null) {
    if (!pemText || typeof pemText !== 'string') {
        throw new Error('[FlowS3Key] Cannot encrypt empty or non-string key');
    }
    const key = customToken
        ? crypto.createHash('sha256').update(clean(customToken)).digest()
        : getEncryptionKey();

    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(pemText.trim(), 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypts an AES-256-GCM encrypted PEM key using the environment encryption token.
 */
export function decryptKey(encryptedPayload, customToken = null) {
    if (!encryptedPayload || typeof encryptedPayload !== 'string') {
        throw new Error('[FlowS3Key] Cannot decrypt empty or non-string payload');
    }

    const trimmed = encryptedPayload.trim();
    // Support fallback if key was stored unencrypted
    if (trimmed.startsWith('-----BEGIN ')) {
        return trimmed;
    }

    const parts = trimmed.split(':');
    if (parts.length !== 3) {
        throw new Error('[FlowS3Key] Invalid encrypted key format; expected iv:tag:ciphertext');
    }

    const [ivHex, tagHex, dataHex] = parts;
    const key = customToken
        ? crypto.createHash('sha256').update(clean(customToken)).digest()
        : getEncryptionKey();

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));

    const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
    return decrypted.toString('utf8');
}

/**
 * Generates a new 2048-bit RSA key pair for WhatsApp Flows.
 * Returns: { privateKeyPem, publicKeyPem }
 */
export function generateFlowKeyPair() {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
        modulusLength: 2048,
        publicKeyEncoding: {
            type: 'spki',
            format: 'pem',
        },
        privateKeyEncoding: {
            type: 'pkcs8',
            format: 'pem',
        },
    });

    return {
        privateKeyPem: privateKey.trim(),
        publicKeyPem: publicKey.trim(),
    };
}

/**
 * Streams S3 Body to UTF-8 String
 */
async function streamToString(stream) {
    if (typeof stream === 'string') return stream;
    if (Buffer.isBuffer(stream)) return stream.toString('utf8');
    const chunks = [];
    for await (const chunk of stream) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
}

/**
 * Stores encrypted flow keys on AWS S3 under:
 * wassupchat/[user-id]/keys/[flow-id]/privay-key.pem  - Encrypted
 * wassupchat/[user-id]/keys/[flow-id]/public-key.pem  - Encrypted
 * (Also creates `private-key.pem` alias)
 */
export async function uploadEncryptedFlowKeysToS3({
    userId,
    flowId,
    privateKeyPem,
    publicKeyPem,
    metaFlowId = null,
}) {
    if (!userId || !flowId) {
        throw new Error('[FlowS3Key] userId and flowId are required to upload keys');
    }
    if (!privateKeyPem || !publicKeyPem) {
        throw new Error('[FlowS3Key] privateKeyPem and publicKeyPem are required');
    }

    const s3 = getS3Client();
    const encryptedPrivateKey = encryptKey(privateKeyPem);
    const encryptedPublicKey = encryptKey(publicKeyPem);

    const uploadFile = async (s3Key, content) => {
        const cmd = new PutObjectCommand({
            Bucket: AWS_BUCKET_NAME,
            Key: s3Key,
            Body: content,
            ContentType: 'text/plain',
            Metadata: {
                'user-id': String(userId),
                'flow-id': String(flowId),
                'encryption': 'aes-256-gcm',
                'created-at': new Date().toISOString(),
            },
        });
        await s3.send(cmd);
    };

    // 1. Primary path under flowId:
    // wassupchat/[user-id]/keys/[flow-id]/privay-key.pem
    // wassupchat/[user-id]/keys/[flow-id]/private-key.pem
    // wassupchat/[user-id]/keys/[flow-id]/public-key.pem
    const primaryPrefix = `${userId}/keys/${flowId}`;
    await Promise.all([
        uploadFile(`${primaryPrefix}/privay-key.pem`, encryptedPrivateKey),
        uploadFile(`${primaryPrefix}/private-key.pem`, encryptedPrivateKey),
        uploadFile(`${primaryPrefix}/public-key.pem`, encryptedPublicKey),
    ]);

    // 2. Also mirror to metaFlowId prefix if provided and different
    if (metaFlowId && String(metaFlowId) !== String(flowId)) {
        const metaPrefix = `${userId}/keys/${metaFlowId}`;
        await Promise.all([
            uploadFile(`${metaPrefix}/privay-key.pem`, encryptedPrivateKey),
            uploadFile(`${metaPrefix}/private-key.pem`, encryptedPrivateKey),
            uploadFile(`${metaPrefix}/public-key.pem`, encryptedPublicKey),
        ]);
    }

    // Cache the decrypted keys in memory
    const cacheVal = {
        privateKeyPem: privateKeyPem.trim(),
        publicKeyPem: publicKeyPem.trim(),
        expiresAt: Date.now() + CACHE_TTL_MS,
    };
    keyCache.set(`${userId}:${flowId}`, cacheVal);
    if (metaFlowId) {
        keyCache.set(`${userId}:${metaFlowId}`, cacheVal);
    }

    console.log(`[FlowS3Key] Successfully uploaded encrypted keys to S3 for user=${userId}, flow=${flowId} (bucket=${AWS_BUCKET_NAME})`);
    return {
        bucket: AWS_BUCKET_NAME,
        privateKeyPath: `${primaryPrefix}/privay-key.pem`,
        publicKeyPath: `${primaryPrefix}/public-key.pem`,
    };
}

/**
 * Downloads and decrypts the private key for a flow from S3.
 */
export async function getDecryptedFlowPrivateKey({ userId, flowId }) {
    if (!userId || !flowId) {
        throw new Error('[FlowS3Key] userId and flowId are required to retrieve private key');
    }

    // Check memory cache
    const cacheKey = `${userId}:${flowId}`;
    const cached = keyCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() && cached.privateKeyPem) {
        return cached.privateKeyPem;
    }

    const s3 = getS3Client();

    // Try `privay-key.pem` first, then fall back to `private-key.pem`
    let encryptedText = null;
    const pathsToTry = [
        `${userId}/keys/${flowId}/privay-key.pem`,
        `${userId}/keys/${flowId}/private-key.pem`,
    ];

    for (const s3Path of pathsToTry) {
        try {
            const res = await s3.send(
                new GetObjectCommand({
                    Bucket: AWS_BUCKET_NAME,
                    Key: s3Path,
                })
            );
            encryptedText = await streamToString(res.Body);
            if (encryptedText) break;
        } catch (err) {
            // NoSuchKey -> try next path
        }
    }

    if (!encryptedText) {
        throw new Error(`[FlowS3Key] Private key not found on S3 for user ${userId}, flow ${flowId}`);
    }

    const privateKeyPem = decryptKey(encryptedText);

    // Update memory cache
    const existing = keyCache.get(cacheKey) || {};
    keyCache.set(cacheKey, {
        ...existing,
        privateKeyPem,
        expiresAt: Date.now() + CACHE_TTL_MS,
    });

    return privateKeyPem;
}

/**
 * Downloads and decrypts the public key for a flow from S3.
 */
export async function getDecryptedFlowPublicKey({ userId, flowId }) {
    if (!userId || !flowId) {
        throw new Error('[FlowS3Key] userId and flowId are required to retrieve public key');
    }

    // Check memory cache
    const cacheKey = `${userId}:${flowId}`;
    const cached = keyCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() && cached.publicKeyPem) {
        return cached.publicKeyPem;
    }

    const s3 = getS3Client();
    const s3Path = `${userId}/keys/${flowId}/public-key.pem`;

    const res = await s3.send(
        new GetObjectCommand({
            Bucket: AWS_BUCKET_NAME,
            Key: s3Path,
        })
    );
    const encryptedText = await streamToString(res.Body);
    const publicKeyPem = decryptKey(encryptedText);

    // Update memory cache
    const existing = keyCache.get(cacheKey) || {};
    keyCache.set(cacheKey, {
        ...existing,
        publicKeyPem,
        expiresAt: Date.now() + CACHE_TTL_MS,
    });

    return publicKeyPem;
}

/**
 * Registers an original unencrypted 2048-bit RSA public key on Meta Cloud API
 * via POST https://graph.facebook.com/<apiVersion>/<phoneNumberId>/whatsapp_business_encryption
 */
export async function registerMetaPublicKey({
    accessToken,
    phoneNumberId,
    apiVersion = 'v23.0',
    publicKeyPem,
}) {
    if (!accessToken || !phoneNumberId || !publicKeyPem) {
        throw new Error('[FlowS3Key] accessToken, phoneNumberId, and publicKeyPem are required to register key with Meta');
    }

    const url = `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/whatsapp_business_encryption`;
    const params = new URLSearchParams();
    params.append('business_public_key', publicKeyPem.trim());

    const response = await fetch(url, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
    });

    const body = await response.json();
    if (!response.ok || body.error) {
        const errorMsg = body?.error?.message || 'Meta rejected the business public key';
        console.error('[FlowS3Key] Meta public key registration failed:', body);
        throw new Error(`[FlowS3Key] Meta public key registration failed: ${errorMsg}`);
    }

    console.log('[FlowS3Key] Successfully registered public key with Meta on phone number:', phoneNumberId, body);
    return body;
}


/**
 * Retrieves the currently registered public key and signature status from Meta.
 */
export async function getMetaPublicKeyStatus({
    accessToken,
    phoneNumberId,
    apiVersion = 'v23.0',
}) {
    const url = `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/whatsapp_business_encryption`;
    const response = await fetch(url, {
        method: 'GET',
        headers: {
            Authorization: `Bearer ${accessToken}`,
        },
    });

    const body = await response.json();
    if (!response.ok || body.error) {
        throw new Error(body?.error?.message || 'Failed to fetch Meta public key status');
    }

    return body;
}

/**
 * Automatically syncs the public endpoint URL to all user's flows on Meta Graph API.
 */
export async function syncFlowEndpointsOnMeta(endpointUrl = null) {
    // Safety guard: never silently overwrite the Meta App webhook URL in production or serverless
    if (process.env.VERCEL || (process.env.NODE_ENV === 'production' && process.env.SYNC_FLOW_ENDPOINTS !== 'true')) {
        console.log('[FlowS3Key] Skipping automatic Meta webhook/endpoint sync in production/serverless.');
        return { skipped: true };
    }
    const targetUrl =
        clean(endpointUrl) ||
        clean(process.env.FLOW_ENDPOINT_URL) ||
        (process.env.NGROK_DOMAIN ? `https://${process.env.NGROK_DOMAIN}/api/flow-endpoint` : null);
    if (!targetUrl) {
        return { skipped: true, reason: 'missing_endpoint_url' };
    }

    try {
        const { prisma } = await import('@repo/db');
        const settingsList = await prisma.userSettings.findMany({
            where: { accessToken: { not: null } },
            select: { id: true, accessToken: true, phoneNumberId: true, apiVersion: true, verifyToken: true, webhookToken: true },
        });

        // Ensure Meta App webhook subscription points to active tunnel domain for incoming chat messages & flow submissions
        const appId = process.env.META_APP_ID || process.env.NEXT_PUBLIC_META_APP_ID || '1825841578150241';
        const appSecret = process.env.META_APP_SECRET || '868c1282a7b58aa378ec899bf2f9f5b3';
        if (appId && appSecret) {
            try {
                const tunnelDomain = process.env.NGROK_DOMAIN || 'exponent-leotard-oat.ngrok-free.dev';
                const webhookCallbackUrl = `https://${tunnelDomain}/api/webhook`;
                const firstSettings = settingsList.find((s) => s.verifyToken || s.webhookToken);
                const verifyToken = firstSettings?.verifyToken || firstSettings?.webhookToken || '6cf374';

                const appSubParams = new URLSearchParams();
                appSubParams.set('object', 'whatsapp_business_account');
                appSubParams.set('callback_url', webhookCallbackUrl);
                appSubParams.set('fields', 'messages,message_template_status_update');
                appSubParams.set('verify_token', verifyToken);
                appSubParams.set('access_token', `${appId}|${appSecret}`);

                const subRes = await fetch(`https://graph.facebook.com/v23.0/${appId}/subscriptions`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body: appSubParams,
                });
                const subJson = await subRes.json();
                if (subJson?.success) {
                    console.log(`[FlowS3Key] Auto-synced Meta App Webhook -> ${webhookCallbackUrl}`);
                }
            } catch (appErr) {
                console.warn('[FlowS3Key] Could not auto-sync Meta App webhook:', appErr.message);
            }
        }

        for (const settings of settingsList) {
            // Ensure Meta public key is registered and valid on the phone number
            if (settings.phoneNumberId) {
                try {
                    const keyStatus = await getMetaPublicKeyStatus({
                        accessToken: settings.accessToken,
                        phoneNumberId: settings.phoneNumberId,
                        apiVersion: settings.apiVersion || 'v23.0',
                    });
                    const firstKey = keyStatus?.data?.[0];
                    if (!firstKey || firstKey.business_public_key_signature_status !== 'VALID' || !firstKey.business_public_key?.trim()) {
                        const flow = await prisma.whatsAppFlow.findFirst({
                            where: { userId: settings.id },
                            orderBy: { updatedAt: 'desc' },
                        });
                        if (flow) {
                            const pubKey = await getDecryptedFlowPublicKey({ userId: settings.id, flowId: flow.id });
                            if (pubKey) {
                                await registerMetaPublicKey({
                                    accessToken: settings.accessToken,
                                    phoneNumberId: settings.phoneNumberId,
                                    publicKeyPem: pubKey,
                                    apiVersion: settings.apiVersion || 'v23.0',
                                });
                                console.log('[FlowS3Key] Auto-registered missing/invalid public key on Meta');
                            }
                        }
                    }
                } catch (metaKeyErr) {
                    console.warn('[FlowS3Key] Meta public key check warning:', metaKeyErr.message);
                }
            }
            const flows = await prisma.whatsAppFlow.findMany({
                where: { userId: settings.id, metaFlowId: { not: null } },
                select: { id: true, name: true, metaFlowId: true },
            });

            for (const flow of flows) {
                try {
                    const res = await fetch(
                        `https://graph.facebook.com/${settings.apiVersion || 'v23.0'}/${flow.metaFlowId}`,
                        {
                            method: 'POST',
                            headers: {
                                Authorization: `Bearer ${settings.accessToken}`,
                                'Content-Type': 'application/json',
                            },
                            body: JSON.stringify({ endpoint_uri: targetUrl }),
                        }
                    );
                    const json = await res.json();
                    if (json?.success) {
                        console.log(`[FlowS3Key] Auto-synced Meta endpoint for flow "${flow.name}" (${flow.metaFlowId}) -> ${targetUrl}`);
                    }
                } catch {
                    // ignore
                }
            }
        }
    } catch (err) {
        console.warn('[FlowS3Key] Could not auto-sync flow endpoints:', err.message);
    }
}



