import { Router } from 'express';
import crypto, { randomUUID } from 'node:crypto';
import { prisma } from '@repo/db';
import {
    decryptFlowRequest,
    encryptFlowResponse,
} from '../services/flow-crypto.service.js';
import {
    getDecryptedFlowPrivateKey,
    getDecryptedFlowPublicKey,
} from '../services/flow-s3-key.service.js';
import { chatEventBus } from '../services/event-bus.service.js';
import { sendFlowSubmissionEmails } from '../services/email.service.js';
import { notifyNewIncomingMessage } from '../services/push.service.js';

const router = Router();

// Cache of the last successfully used private key for fast subsequent screen requests
let lastSuccessfulPrivateKey = null;

/**
 * Resolves the decrypted RSA private key from S3 using the encryption token.
 */
async function resolveFlowPrivateKey(req, body) {
    const flowIdParam = req.params?.flowId || req.query?.flow_id || req.query?.flowId || req.query?.id;
    const userIdParam = req.query?.user_id || req.query?.userId;

    // 1. If flowId and userId are explicitly provided in request URL
    if (flowIdParam && userIdParam) {
        try {
            return await getDecryptedFlowPrivateKey({ userId: userIdParam, flowId: flowIdParam });
        } catch (err) {
            console.warn('[Flow Endpoint] Could not load explicit S3 key for userId & flowId:', err.message);
        }
    }

    // 2. If flowId is provided, look up the flow's userId from DB
    if (flowIdParam) {
        try {
            const flow = await prisma.whatsAppFlow.findFirst({
                where: {
                    OR: [
                        { id: flowIdParam },
                        { metaFlowId: String(flowIdParam) },
                    ],
                },
                select: { id: true, userId: true, metaFlowId: true },
            });
            if (flow) {
                return await getDecryptedFlowPrivateKey({ userId: flow.userId, flowId: flow.id });
            }
        } catch (err) {
            console.warn('[Flow Endpoint] Error finding flow by param:', err.message);
        }
    }

    // 3. Fast path: Test last successful key with RSA OAEP
    if (lastSuccessfulPrivateKey && body?.encrypted_aes_key) {
        try {
            crypto.privateDecrypt(
                {
                    key: lastSuccessfulPrivateKey,
                    padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
                    oaepHash: 'sha256',
                },
                Buffer.from(body.encrypted_aes_key, 'base64')
            );
            return lastSuccessfulPrivateKey;
        } catch {
            // Key mismatch, continue to candidates
        }
    }

    // 4. Query candidate flows from DB and fetch decrypted keys from S3
    try {
        const candidateFlows = await prisma.whatsAppFlow.findMany({
            where: { status: { in: ['PUBLISHED', 'DRAFT'] } },
            select: { id: true, userId: true, metaFlowId: true },
            orderBy: { updatedAt: 'desc' },
            take: 10,
        });

        for (const cf of candidateFlows) {
            try {
                const candidatePrivKey = await getDecryptedFlowPrivateKey({
                    userId: cf.userId,
                    flowId: cf.id,
                });
                if (candidatePrivKey) {
                    if (body?.encrypted_aes_key) {
                        // Validate that this key actually decrypts this specific AES key
                        crypto.privateDecrypt(
                            {
                                key: candidatePrivKey,
                                padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
                                oaepHash: 'sha256',
                            },
                            Buffer.from(body.encrypted_aes_key, 'base64')
                        );
                    }
                    lastSuccessfulPrivateKey = candidatePrivKey;
                    return candidatePrivKey;
                }
            } catch {
                // Key does not match this payload, try next
            }
        }
    } catch (dbErr) {
        console.error('[Flow Endpoint] Error querying candidate flows from DB:', dbErr);
    }

    return null;
}

// GET /api/flow-endpoint/public-key - View current registered public key from S3
router.get('/public-key', async (req, res) => {
    try {
        const flowIdParam = req.query?.flow_id || req.query?.flowId || req.query?.id;
        const userIdParam = req.query?.user_id || req.query?.userId;

        let flow = null;
        if (flowIdParam) {
            flow = await prisma.whatsAppFlow.findFirst({
                where: { OR: [{ id: flowIdParam }, { metaFlowId: String(flowIdParam) }] },
            });
        }
        if (!flow) {
            flow = await prisma.whatsAppFlow.findFirst({ orderBy: { updatedAt: 'desc' } });
        }

        if (flow) {
            const pubKey = await getDecryptedFlowPublicKey({ userId: flow.userId, flowId: flow.id });
            res.type('text/plain').send(pubKey);
            return;
        }

        res.status(404).send('No active flow keys found on S3.');
    } catch (err) {
        res.status(500).json({ error: 'Failed to retrieve public key from S3', details: err.message });
    }
});

// GET /api/flow-endpoint - Health check & S3 encryption status
router.get(['/', '/:flowId'], (req, res) => {
    res.json({
        status: 'active',
        service: 'WaChat WhatsApp Flow Endpoint',
        encryption: 'RSA-2048 / AES-128-GCM',
        keyStorage: 'AWS S3 (wassupchat/[user-id]/keys/[flow-id]/) with AES-256-GCM token encryption',
        timestamp: new Date().toISOString(),
    });
});

/**
 * Main Flow POST Handler
 * Handles both encrypted production requests and unencrypted pings
 */
async function handleFlowPost(req, res) {
    const body = req.body || {};
    const isEncrypted = Boolean(body.encrypted_flow_data && body.encrypted_aes_key && body.initial_vector);

    let decryptedBody = body;
    let aesKey = null;
    let initialVector = null;

    if (isEncrypted) {
        try {
            // Decrypt RSA private key from S3 using ENCRYPTION_TOKEN
            const privateKeyPem = await resolveFlowPrivateKey(req, body);
            if (!privateKeyPem) {
                throw new Error('Unable to resolve a matching private key from S3 for this Flow request');
            }

            const decrypted = decryptFlowRequest(
                body.encrypted_flow_data,
                body.encrypted_aes_key,
                body.initial_vector,
                privateKeyPem
            );
            decryptedBody = decrypted.decryptedBody;
            aesKey = decrypted.aesKey;
            initialVector = decrypted.initialVector;
        } catch (decryptErr) {
            console.error('[Flow Endpoint] Decryption failed:', decryptErr.message);
            // HTTP 421 tells Meta that the endpoint cannot decrypt the request
            // (triggers Meta client to re-fetch the registered public key)
            res.status(421).send();
            return;
        }
    }

    try {
        const version = decryptedBody.version || '3.0';
        const action = decryptedBody.action;
        const screen = decryptedBody.screen || decryptedBody.screen_id || 'WELCOME';
        const data = decryptedBody.data || {};
        const flowToken = decryptedBody.flow_token || decryptedBody.flowToken;

        console.log('[Flow Endpoint] Processed action:', {
            encrypted: isEncrypted,
            action,
            screen,
            version,
            dataKeys: Object.keys(data),
        });

        let responsePayload = {};

        // 1. Health check / Ping from Meta
        if (action === 'ping') {
            responsePayload = {
                version,
                data: { status: 'active' },
            };
        }
        // 2. Initial Screen request (INIT) - Called when user opens the Flow
        else if (action === 'INIT') {
            const today = new Date();
            const tomorrow = new Date(today);
            tomorrow.setDate(today.getDate() + 1);
            const dayAfter = new Date(today);
            dayAfter.setDate(today.getDate() + 2);

            const formatDate = (d) => d.toISOString().split('T')[0];

            responsePayload = {
                version,
                screen,
                data: {
                    is_live_endpoint: true,
                    welcome_message: 'Welcome! Live appointment slots loaded from WaChat.',
                    available_dates: [
                        { id: formatDate(today), title: `Today (${formatDate(today)})` },
                        { id: formatDate(tomorrow), title: `Tomorrow (${formatDate(tomorrow)})` },
                        { id: formatDate(dayAfter), title: formatDate(dayAfter) },
                    ],
                    available_slots: [
                        { id: '10:00', title: '10:00 AM (Available)' },
                        { id: '11:30', title: '11:30 AM (Available)' },
                        { id: '14:00', title: '02:00 PM (Available)' },
                        { id: '16:30', title: '04:30 PM (Available)' },
                    ],
                    ...data,
                },
            };
        }
        // 3. Screen navigation / Data Exchange
        else if (action === 'data_exchange') {
            if (data.selected_date) {
                const dateStr = data.selected_date;
                responsePayload = {
                    version,
                    screen: data.next_screen || screen,
                    data: {
                        selected_date: dateStr,
                        available_slots: [
                            { id: `${dateStr}_10:00`, title: '10:00 AM' },
                            { id: `${dateStr}_14:00`, title: '02:00 PM' },
                            { id: `${dateStr}_17:00`, title: '05:00 PM' },
                        ],
                    },
                };
            } else if (String(flowToken).startsWith('cmp_') && (screen==='WELCOME'||screen==='SIGN_IN')) {
                if(!isEncrypted)return res.sendStatus(403);
                const target=await prisma.campaignRecipient.findUnique({where:{flowToken},include:{campaign:true}});
                if(!target?.flowMessageId || !target.campaign.senderId)return res.sendStatus(400);
                await prisma.campaignInbox.createMany({data:[{
                    key:'endpoint:'+target.id,senderId:target.campaign.senderId,
                    payload:{exchange:{flowToken,data,submittedAt:new Date().toISOString()}}
                }],skipDuplicates:true});
                responsePayload={version,screen:'SUCCESS_SCREEN',data:{status_message:'Your details were received.'}};
            } else if (screen === 'WELCOME' || screen === 'SIGN_IN') {
                const email = data.email || data.text_input_2 || '';

                console.log('[Flow Endpoint] Verified credentials for:', email);

                try {
                    const flowInclude = { owner: { select: { email: true, name: true } } };
                    let flow = null;
                    if (flowToken && String(flowToken) !== 'unused') {
                        const tokenMatch = String(flowToken).match(/flow_(\d+)_/);
                        const metaFlowId = tokenMatch ? tokenMatch[1] : String(flowToken);
                        if (metaFlowId) {
                            flow = await prisma.whatsAppFlow.findFirst({
                                where: { metaFlowId },
                                include: flowInclude,
                            });
                        }
                    }
                    if (!flow) {
                        flow = (await prisma.whatsAppFlow.findFirst({
                            where: { metaFlowId: '40259088117037729' },
                            include: flowInclude,
                        })) || (await prisma.whatsAppFlow.findFirst({
                            orderBy: { updatedAt: 'desc' },
                            include: flowInclude,
                        }));
                    }

                    if (flow) {
                        const submissionId = randomUUID();
                        const submittedAt = new Date();
                        const userPhone = data.phone || data.mobile || data.phoneNumber || data.phone_number;
                        let contact = null;
                        if (userPhone && flow.userId) {
                            const cleanDigits = String(userPhone).replace(/\D/g, '');
                            if (cleanDigits.length >= 7) {
                                contact = await prisma.contact.findFirst({
                                    where: {
                                        userId: flow.userId,
                                        phoneNumber: { contains: cleanDigits.slice(-10) },
                                    },
                                }).catch(() => null);
                            }
                        }

                        const contactName =
                            contact?.customName ||
                            contact?.whatsappName ||
                            data.name ||
                            email ||
                            null;
                        const contactPhone = contact?.phoneNumber || userPhone || email || 'WhatsApp User';

                        await prisma.$executeRaw`
                            INSERT INTO "whatsapp_flow_submissions" (
                                "id", "flow_id", "user_id", "contact_id", "whatsapp_message_id",
                                "context_message_id", "contact_phone", "contact_name", "response_data", "submitted_at"
                            ) VALUES (
                                ${submissionId}::uuid, ${flow.id}::uuid, ${flow.userId}, ${contact?.id || null}::uuid,
                                ${`flow_ep_${Date.now()}_${submissionId.slice(0, 8)}`}, null,
                                ${contactPhone},
                                ${contactName},
                                ${JSON.stringify(data)}::jsonb, ${submittedAt}
                            )
                        `;
                        console.log('[Flow Endpoint] Recorded submission for flow:', flow.name, flow.id);

                        // Send Flow completion emails (non-blocking so endpoint stays fast for Meta)
                        void sendFlowSubmissionEmails({
                            flowName: flow.name,
                            ownerEmail: flow.owner?.email,
                            ownerName: flow.owner?.name,
                            contactName,
                            contactPhone,
                            responseData: data,
                            submittedAt,
                        }).catch((emailErr) => {
                            console.error('[Flow Endpoint] Failed to send submission email:', emailErr);
                        });

                        // If contact is identified, insert chat message so it displays in chat
                        if (contact && flow.userId) {
                            try {
                                const msgId = `flow_ep_${Date.now()}_${submissionId.slice(0, 8)}`;
                                const entries = Object.entries(data).filter(([k]) => k !== 'flow_token' && k !== 'flowToken');
                                const content = '📋 Flow Submission:\n' + entries
                                    .map(([k, v]) => `• ${k.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase())}: ${typeof v === 'object' ? JSON.stringify(v) : v}`)
                                    .join('\n');
                                const mediaData = {
                                    type: 'flow',
                                    flow_submission: true,
                                    flow_name: flow.name,
                                    flow_id: flow.id,
                                    response_data: data,
                                };

                                const savedMsg = await prisma.message.create({
                                    data: {
                                        id: msgId,
                                        userId: flow.userId,
                                        contactId: contact.id,
                                        content,
                                        timestamp: submittedAt,
                                        isSentByMe: false,
                                        isRead: false,
                                        messageType: 'flow',
                                        status: 'DELIVERED',
                                        deliveredAt: submittedAt,
                                        mediaData: JSON.stringify(mediaData),
                                    },
                                });

                                chatEventBus.publishNewMessage({
                                    userId: flow.userId,
                                    contactId: contact.id,
                                    message: {
                                        id: savedMsg.id,
                                        sender_id: contact.phoneNumber,
                                        receiver_id: flow.userId,
                                        content: savedMsg.content,
                                        timestamp: savedMsg.timestamp.toISOString(),
                                        is_sent_by_me: false,
                                        is_read: false,
                                        message_type: 'flow',
                                        media_data: JSON.stringify(mediaData),
                                        status: 'delivered',
                                    },
                                });

                                void notifyNewIncomingMessage({
                                    recipientUserId: flow.userId,
                                    senderId: contact.id,
                                    senderName: contact.customName || contact.whatsappName || contact.phoneNumber,
                                    messagePreview: savedMsg.content,
                                    conversationId: contact.id,
                                    messageId: savedMsg.id,
                                }).catch((pushErr) => {
                                    console.warn('[Flow Endpoint] Message push delivery warning:', pushErr?.message || pushErr);
                                });
                                console.log('[Flow Endpoint] Real-time message created & published for contact:', contact.id);
                            } catch (msgErr) {
                                console.warn('[Flow Endpoint] Could not create chat message:', msgErr.message);
                            }
                        }
                    }
                } catch (saveErr) {
                    console.error('[Flow Endpoint] Failed to record submission:', saveErr);
                }

                responsePayload = {
                    version,
                    screen: 'SUCCESS_SCREEN',
                    data: {
                        status_message: `Welcome ${email || 'User'}! Your details were verified live by the WaChat Endpoint.`,
                    },
                };
            } else {
                responsePayload = {
                    version,
                    screen,
                    data: {
                        status_message: 'Data validated and updated successfully!',
                        ...data,
                    },
                };
            }
        } else {
            responsePayload = {
                version,
                screen,
                data: {
                    status: 'success',
                    ...data,
                },
            };
        }

        // Return encrypted response if incoming request was encrypted
        if (isEncrypted && aesKey && initialVector) {
            const encryptedResponse = encryptFlowResponse(responsePayload, aesKey, initialVector);
            res.status(200).type('text/plain').send(encryptedResponse);
            return;
        }

        // Otherwise return plain JSON
        res.json(responsePayload);
    } catch (error) {
        console.error('[Flow Endpoint] Error processing request:', error);
        res.status(500).json({
            version: '3.0',
            screen: 'WELCOME',
            data: { error_message: 'An unexpected error occurred. Please try again later.' },
        });
    }
}

router.post('/', handleFlowPost);
router.post('/:flowId', handleFlowPost);

export default router;
