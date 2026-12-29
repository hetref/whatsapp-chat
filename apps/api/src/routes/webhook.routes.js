import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { prisma } from '@repo/db';
import { chatEventBus } from '../services/event-bus.service.js';
import { sendFlowSubmissionEmail } from '../services/email.service.js';
import { notifyNewIncomingMessage, notifyNewIncomingReaction } from '../services/push.service.js';
import {
    handleCampaignFlowSubmission,
    handleCampaignInboundEvent,
    handleCampaignStatusEvent,
    parseCampaignFlowToken,
} from '../services/campaign-engine.service.js';

const router = Router();

const STATUS_RANK = {
    PENDING: 1,
    SENT: 2,
    DELIVERED: 3,
    READ: 4,
    FAILED: 5,
};

function normalizeStatus(status) {
    const s = String(status || '').toUpperCase();
    if (s === 'SENT' || s === 'DELIVERED' || s === 'READ' || s === 'FAILED' || s === 'PENDING') {
        return s;
    }
    return null;
}

function normalizeReactions(raw) {
    if (!raw) return [];
    let list = raw;
    if (typeof list === 'string') {
        try {
            list = JSON.parse(list);
        } catch {
            return [];
        }
    }
    if (Array.isArray(list)) {
        return list
            .map((entry) => ({
                emoji: String(entry?.emoji || ''),
                from: String(entry?.from || ''),
                timestamp: String(entry?.timestamp || ''),
            }))
            .filter((entry) => entry.emoji && entry.from);
    }
    return [];
}

function parseJsonObject(value) {
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value);
        } catch {
            return null;
        }
    }
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

async function storeFlowSubmission({ message, userId, contact, submittedAt }) {
    const nfmReply = message?.interactive?.nfm_reply;
    if (message?.interactive?.type !== 'nfm_reply' || !nfmReply?.response_json) return null;

    const responseData = parseJsonObject(nfmReply.response_json);
    if (!responseData) {
        console.warn('[API Webhook Flow] Ignoring malformed Flow response JSON:', message.id);
        return null;
    }

    let flowMetaId = null;
    const contextMessageId = message.context?.id ? String(message.context.id) : null;
    const rawFlowToken = typeof responseData.flow_token === 'string' ? responseData.flow_token : null;
    const isCampaignFlowToken = Boolean(parseCampaignFlowToken(rawFlowToken));

    if (contextMessageId) {
        const originatingMessage = await prisma.message.findFirst({
            where: { id: contextMessageId, userId, isSentByMe: true },
            select: { mediaData: true },
        });
        const mediaData = parseJsonObject(originatingMessage?.mediaData);
        const flowButtons = Array.isArray(mediaData?.buttons)
            ? mediaData.buttons.filter((button) => String(button?.type || '').toUpperCase() === 'FLOW' && button.flow_id)
            : [];
        if (rawFlowToken && flowButtons.some((button) => String(button.flow_id) === rawFlowToken)) {
            flowMetaId = rawFlowToken;
        } else if (flowButtons.length === 1) {
            flowMetaId = String(flowButtons[0].flow_id);
        } else if (mediaData?.flowId) {
            flowMetaId = String(mediaData.flowId);
        }
    }

    if (!flowMetaId && isCampaignFlowToken) {
        const cmpRecipient = await prisma.campaignRecipient.findFirst({
            where: {
                OR: [
                    { flowToken: rawFlowToken },
                    { id: parseCampaignFlowToken(rawFlowToken).recipientId },
                ],
                campaign: { userId },
            },
            select: { flowMessageId: true, matchedRuleId: true },
        });
        if (cmpRecipient?.matchedRuleId) {
            const rule = await prisma.campaignRule.findUnique({
                where: { id: cmpRecipient.matchedRuleId },
                select: { actionConfig: true },
            });
            const cfg = parseJsonObject(rule?.actionConfig);
            if (cfg?.metaFlowId) flowMetaId = String(cfg.metaFlowId);
            else if (cfg?.flowId) flowMetaId = String(cfg.flowId);
        }
    }

    if (!flowMetaId && rawFlowToken && rawFlowToken !== 'unused' && !isCampaignFlowToken) {
        const tokenMatch = rawFlowToken.match(/flow_(\d+)_/);
        flowMetaId = tokenMatch ? tokenMatch[1] : rawFlowToken;
    }
    if (!message.id || !contact?.id) return null;

    let flow = null;
    if (flowMetaId) {
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(flowMetaId);
        flow = await prisma.whatsAppFlow.findFirst({
            where: {
                userId,
                OR: [
                    { metaFlowId: flowMetaId },
                    ...(isUuid ? [{ id: flowMetaId }] : []),
                ],
            },
            select: {
                id: true,
                name: true,
                owner: { select: { email: true, name: true } },
            },
        });
    }
    if (!flow && !isCampaignFlowToken) {
        flow = await prisma.whatsAppFlow.findFirst({
            where: { userId },
            orderBy: { updatedAt: 'desc' },
            select: {
                id: true,
                name: true,
                owner: { select: { email: true, name: true } },
            },
        });
    }
    if (!flow) return null;

    // If an Endpoint Flow already stored the rich data_exchange submission moments ago
    // and Meta's terminal nfm_reply only carries flow_token, link contact details without duplicate email.
    const hasFormFields = Object.keys(responseData).some(
        (key) => key !== 'flow_token' && key !== 'flowToken'
    );
    if (!hasFormFields) {
        const recentEndpointSubmission = await prisma.whatsAppFlowSubmission.findFirst({
            where: {
                flowId: flow.id,
                userId,
                whatsappMessageId: { startsWith: 'flow_ep_' },
                submittedAt: { gte: new Date(Date.now() - 2 * 60 * 1000) },
            },
            orderBy: { submittedAt: 'desc' },
            select: { id: true, contactId: true },
        });
        if (recentEndpointSubmission) {
            if (!recentEndpointSubmission.contactId) {
                await prisma.whatsAppFlowSubmission.update({
                    where: { id: recentEndpointSubmission.id },
                    data: {
                        contactId: contact.id,
                        contactPhone: contact.phoneNumber,
                        contactName: contact.customName || contact.whatsappName || undefined,
                        contextMessageId,
                    },
                }).catch(() => {});
            }
            return null;
        }
    }

    const submissionId = randomUUID();
    const insertedCount = await prisma.$executeRaw`
        INSERT INTO "whatsapp_flow_submissions" (
            "id", "flow_id", "user_id", "contact_id", "whatsapp_message_id",
            "context_message_id", "contact_phone", "contact_name", "response_data", "submitted_at"
        ) VALUES (
            ${submissionId}::uuid, ${flow.id}::uuid, ${userId}, ${contact.id}::uuid,
            ${String(message.id)}, ${contextMessageId}, ${contact.phoneNumber},
            ${contact.customName || contact.whatsappName || null},
            ${JSON.stringify(responseData)}::jsonb, ${submittedAt}
        )
        ON CONFLICT ("whatsapp_message_id") DO NOTHING
    `;
    if (insertedCount === 0) return null;

    return {
        id: submissionId,
        flowId: flow.id,
        flowToken: rawFlowToken,
        contextMessageId,
        flowName: flow.name,
        ownerEmail: flow.owner.email,
        ownerName: flow.owner.name,
        contactName: contact.customName || contact.whatsappName || null,
        contactPhone: contact.phoneNumber,
        responseData,
        submittedAt,
    };
}

/**
 * Common GET verification logic for Meta webhooks
 */
async function handleVerification(req, res, pathToken = null) {
    try {
        const mode = req.query['hub.mode'];
        const token = req.query['hub.verify_token'];
        const challenge = req.query['hub.challenge'];

        if (mode !== 'subscribe') {
            return res.status(403).send('Forbidden');
        }

        const effectiveToken = token || pathToken;
        if (!effectiveToken) {
            return res.status(403).send('Forbidden: No token provided');
        }

        const envVerifyToken =
            process.env.META_WEBHOOK_VERIFY_TOKEN ||
            process.env.WHATSAPP_VERIFY_TOKEN ||
            process.env.VERIFY_TOKEN ||
            process.env.WEBHOOK_VERIFY_TOKEN;
        const isEnvMatch = envVerifyToken && (token === envVerifyToken || pathToken === envVerifyToken);

        const settings = await prisma.userSettings.findFirst({
            where: {
                OR: [
                    { verifyToken: effectiveToken },
                    { webhookToken: effectiveToken },
                    ...(pathToken ? [{ webhookToken: pathToken }] : []),
                ],
            },
            select: { id: true, verifyToken: true, webhookToken: true },
        });

        if (!settings && !isEnvMatch) {
            console.warn('[API Webhook GET] Verification failed: token mismatch');
            return res.status(403).send('Forbidden');
        }

        if (settings) {
            await prisma.userSettings.update({
                where: { id: settings.id },
                data: { webhookVerified: true, updatedAt: new Date() },
            });
        }

        return res.status(200).send(challenge);
    } catch (error) {
        console.error('[API Webhook GET] Error:', error);
        return res.status(500).send('Internal Server Error');
    }
}

/**
 * Handle incoming statuses (sent, delivered, read, failed)
 */
async function processStatusUpdate(statusItem, metadata = null) {
    const messageId = statusItem?.id;
    const rawStatus = statusItem?.status;
    const timestampSec = statusItem?.timestamp ? Number.parseInt(statusItem.timestamp, 10) : null;
    const statusDate = timestampSec ? new Date(timestampSec * 1000) : new Date();
    const recipientId = statusItem?.recipient_id;

    if (!messageId || !rawStatus) {
        return;
    }

    const targetStatus = normalizeStatus(rawStatus);
    if (!targetStatus) {
        return;
    }

    // Look up existing message
    const existingMessage = await prisma.message.findUnique({
        where: { id: messageId },
        select: {
            id: true,
            userId: true,
            contactId: true,
            status: true,
            isRead: true,
            readAt: true,
            deliveredAt: true,
            errorMessage: true,
        },
    });

    if (!existingMessage) {
        // Still forward to campaign engine in case a status webhook arrives just before message write
        void handleCampaignStatusEvent({
            messageId,
            status: targetStatus,
            timestamp: statusDate.toISOString(),
            errorMessage: Array.isArray(statusItem.errors) && statusItem.errors[0]
                ? (statusItem.errors[0].error_data?.details || statusItem.errors[0].message || statusItem.errors[0].title || `Error code ${statusItem.errors[0].code}`)
                : null,
        }).catch(() => {});
        return;
    }

    const currentRank = STATUS_RANK[existingMessage.status] || 0;
    const newRank = STATUS_RANK[targetStatus] || 0;

    // Do not downgrade status (e.g. READ should not downgrade to DELIVERED or SENT)
    if (newRank < currentRank && currentRank !== STATUS_RANK.FAILED) {
        return;
    }

    const updateData = {};
    let errorDetails = null;

    if (targetStatus === 'FAILED') {
        updateData.status = 'FAILED';
        if (Array.isArray(statusItem.errors) && statusItem.errors.length > 0) {
            const err = statusItem.errors[0];
            errorDetails = err.error_data?.details || err.message || err.title || `Error code ${err.code}`;
            updateData.errorMessage = errorDetails;
        } else {
            updateData.errorMessage = 'Message delivery failed';
        }
    } else if (targetStatus === 'READ') {
        updateData.status = 'READ';
        updateData.isRead = true;
        updateData.readAt = statusDate;
        if (!existingMessage.deliveredAt) {
            updateData.deliveredAt = statusDate;
        }
    } else if (targetStatus === 'DELIVERED') {
        updateData.status = 'DELIVERED';
        updateData.deliveredAt = statusDate;
    } else if (targetStatus === 'SENT') {
        updateData.status = 'SENT';
    }

    try {
        const updated = await prisma.message.update({
            where: { id: messageId },
            data: updateData,
            select: {
                id: true,
                userId: true,
                contactId: true,
                status: true,
                isRead: true,
                readAt: true,
                deliveredAt: true,
                errorMessage: true,
            },
        });

        // Broadcast real-time status update to SSE clients
        chatEventBus.publishStatusUpdate({
            userId: updated.userId,
            contactId: updated.contactId,
            messageId: updated.id,
            status: targetStatus,
            deliveredAt: updated.deliveredAt?.toISOString() || null,
            readAt: updated.readAt?.toISOString() || null,
            errorMessage: updated.errorMessage || null,
            recipientId: recipientId || null,
            timestamp: statusDate.toISOString(),
        });

        void handleCampaignStatusEvent({
            messageId: updated.id,
            status: targetStatus,
            timestamp: statusDate.toISOString(),
            errorMessage: updated.errorMessage || null,
        }).catch((err) => {
            console.warn('[API Webhook Campaign Status] Error:', err?.message || err);
        });
    } catch (err) {
        console.error(`[API Webhook Status] Error updating message status ${messageId}:`, err);
    }
}

/**
 * Common POST processor for incoming WhatsApp webhooks
 */
async function handleWebhookPost(req, res, pathToken = null) {
    try {
        const body = req.body;

        const entries = Array.isArray(body?.entry) ? body.entry : [];
        if (entries.length === 0) {
            return res.status(200).send('OK');
        }

        for (const entry of entries) {
            const wabaId = entry?.id ? String(entry.id) : null;
            const changes = Array.isArray(entry?.changes) ? entry.changes : [];

            for (const change of changes) {
                const value = change?.value;
                if (!value) continue;

                const rawPhoneId = value.metadata?.phone_number_id;
                const phoneNumberIdStr = rawPhoneId ? String(rawPhoneId) : null;
                const displayPhoneNumber = value.metadata?.display_phone_number
                    ? String(value.metadata.display_phone_number).replace(/\D/g, '')
                    : null;

                // 1. Process Status Updates (delivery and read receipts)
                const statuses = Array.isArray(value.statuses) ? value.statuses : [];
                if (statuses.length > 0) {
                    for (const statusItem of statuses) {
                        await processStatusUpdate(statusItem, value.metadata);
                    }
                }

                // 2. Process Incoming Messages
                const messages = Array.isArray(value.messages) ? value.messages : [];
                if (messages.length === 0) {
                    continue;
                }

                // Resolve business owner for inbound messages:
                // Prioritize phoneNumberIdStr and wabaId (latest updatedAt) so reconnected accounts always route to current profile!
                let userSettings = null;
                if (phoneNumberIdStr) {
                    userSettings = await prisma.userSettings.findFirst({
                        where: { phoneNumberId: phoneNumberIdStr, accessToken: { not: null } },
                        orderBy: { updatedAt: 'desc' },
                        select: { id: true, accessToken: true, apiVersion: true, phoneNumberId: true, businessAccountId: true },
                    });
                }

                if (!userSettings && wabaId) {
                    userSettings = await prisma.userSettings.findFirst({
                        where: { businessAccountId: wabaId, accessToken: { not: null } },
                        orderBy: { updatedAt: 'desc' },
                        select: { id: true, accessToken: true, apiVersion: true, phoneNumberId: true, businessAccountId: true },
                    });
                }

                if (!userSettings && pathToken) {
                    userSettings = await prisma.userSettings.findFirst({
                        where: { webhookToken: pathToken },
                        select: { id: true, accessToken: true, apiVersion: true, phoneNumberId: true, businessAccountId: true },
                    });
                }

                if (!userSettings && displayPhoneNumber) {
                    userSettings = await prisma.userSettings.findFirst({
                        where: { phoneNumber: { contains: displayPhoneNumber } },
                        orderBy: { updatedAt: 'desc' },
                        select: { id: true, accessToken: true, apiVersion: true, phoneNumberId: true, businessAccountId: true },
                    });
                }

                if (!userSettings) {
                    console.warn('[API Webhook POST] No userSettings matched for incoming messages:', {
                        phoneNumberId: phoneNumberIdStr,
                        wabaId,
                        pathToken: pathToken ? '***' : null,
                    });
                    continue;
                }

                const businessOwnerId = userSettings.id;
                const contacts = Array.isArray(value.contacts) ? value.contacts : [];

                for (const message of messages) {
                    const rawSender = message.from;
                    const cleanPhone = String(rawSender).replace(/\s+/g, '').replace(/[^\d]/g, '');
                    const messageTimestamp = new Date(parseInt(message.timestamp, 10) * 1000);

                    const contactInfo = contacts.find((c) => c.wa_id === rawSender || c.wa_id?.replace(/\D/g, '') === cleanPhone);
                    const contactName = contactInfo?.profile?.name || rawSender;

                    let existingContact = await prisma.contact.findFirst({
                        where: {
                            userId: businessOwnerId,
                            OR: [
                                { phoneNumber: cleanPhone },
                                { phoneNumber: `+${cleanPhone}` },
                                { phoneNumber: rawSender },
                            ],
                        },
                    });

                    if (!existingContact) {
                        try {
                            existingContact = await prisma.contact.create({
                                data: {
                                    userId: businessOwnerId,
                                    phoneNumber: cleanPhone,
                                    whatsappName: contactName !== rawSender && contactName !== cleanPhone ? contactName : null,
                                    lastActive: messageTimestamp,
                                },
                            });
                        } catch {
                            existingContact = await prisma.contact.findFirst({
                                where: {
                                    userId: businessOwnerId,
                                    OR: [{ phoneNumber: cleanPhone }, { phoneNumber: rawSender }],
                                },
                            });
                        }
                    }

                    if (!existingContact) continue;

                    // Update contact lastActive timestamp
                    prisma.contact.update({
                        where: { id: existingContact.id },
                        data: { lastActive: messageTimestamp },
                    }).catch(() => {});

                    // Process WhatsApp reaction events
                    if (message.type === 'reaction') {
                        const reactionTargetId = message.reaction?.message_id;
                        const emoji = message.reaction?.emoji || '';

                        if (!reactionTargetId) {
                            console.warn('[API Webhook POST] Reaction missing target message_id', message.id);
                            continue;
                        }

                        try {
                            // Purge any dummy message previously created with this reaction message ID
                            await prisma.message.deleteMany({
                                where: {
                                    id: message.id,
                                    OR: [
                                        { content: '[reaction]' },
                                        { messageType: 'reaction' },
                                    ],
                                },
                            }).catch(() => {});

                            // Find target message (by primary ID or falling back to businessOwnerId)
                            let targetMessage = await prisma.message.findUnique({
                                where: { id: reactionTargetId },
                                select: { id: true, userId: true, contactId: true, reactions: true },
                            });

                            if (!targetMessage) {
                                targetMessage = await prisma.message.findFirst({
                                    where: {
                                        id: reactionTargetId,
                                        userId: businessOwnerId,
                                    },
                                    select: { id: true, userId: true, contactId: true, reactions: true },
                                });
                            }

                            if (!targetMessage) {
                                console.warn(`[API Webhook POST] Target message not found in DB: ${reactionTargetId}`);
                                continue;
                            }

                            const currentReactions = normalizeReactions(targetMessage.reactions);
                            const cleanSenderPhone = cleanPhone.replace(/\D/g, '');

                            // Remove existing reaction by this sender
                            const filtered = currentReactions.filter((r) => {
                                const rFromClean = String(r.from || '').replace(/\D/g, '');
                                if (cleanSenderPhone && rFromClean === cleanSenderPhone) return false;
                                if (r.from === cleanPhone || r.from === rawSender) return false;
                                return true;
                            });

                            // If emoji is provided, append the new reaction (empty emoji indicates reaction removal)
                            if (emoji) {
                                filtered.push({
                                    emoji,
                                    from: cleanPhone,
                                    timestamp: messageTimestamp.toISOString(),
                                });
                            }

                            await prisma.message.update({
                                where: { id: targetMessage.id },
                                data: { reactions: filtered },
                            });

                            // Broadcast real-time reaction update to SSE clients
                            chatEventBus.publishReactionUpdate({
                                userId: targetMessage.userId || businessOwnerId,
                                contactId: targetMessage.contactId || existingContact.id,
                                messageId: targetMessage.id,
                                reactions: filtered,
                                timestamp: messageTimestamp.toISOString(),
                            });

                            if (emoji) {
                                void notifyNewIncomingReaction({
                                    recipientUserId: targetMessage.userId || businessOwnerId,
                                    senderId: existingContact.id,
                                    senderName: existingContact.customName || existingContact.whatsappName || cleanPhone,
                                    conversationId: targetMessage.contactId || existingContact.id,
                                    messageId: targetMessage.id,
                                    emoji,
                                    reactionTimestamp: messageTimestamp.toISOString(),
                                }).catch((pushErr) => {
                                    console.warn('[API Webhook POST] Reaction push delivery warning:', pushErr?.message || pushErr);
                                });
                            }
                        } catch (reactionErr) {
                            console.error('[API Webhook POST] Error updating message reaction:', reactionErr);
                        }

                        // MUST continue so reaction message does NOT get created as a chat bubble!
                        continue;
                    }

                    let content = '';
                    let messageType = message.type || 'text';
                    let mediaData = null;

                    switch (message.type) {
                        case 'text':
                            content = message.text?.body || '';
                            break;
                        case 'image':
                            content = message.image?.caption || '[Image]';
                            mediaData = { type: 'image', id: message.image?.id, mime_type: message.image?.mime_type, caption: message.image?.caption };
                            break;
                        case 'video':
                            content = message.video?.caption || '[Video]';
                            mediaData = { type: 'video', id: message.video?.id, mime_type: message.video?.mime_type, caption: message.video?.caption };
                            break;
                        case 'audio':
                            content = message.audio?.voice ? '[Voice Message]' : '[Audio]';
                            mediaData = { type: 'audio', id: message.audio?.id, mime_type: message.audio?.mime_type, voice: message.audio?.voice };
                            break;
                        case 'document':
                            content = `[Document: ${message.document?.filename || 'File'}]`;
                            mediaData = { type: 'document', id: message.document?.id, filename: message.document?.filename, mime_type: message.document?.mime_type };
                            break;
                        case 'button':
                            content = message.button?.text || message.button?.payload || '[Button Reply]';
                            messageType = 'button';
                            mediaData = {
                                type: 'button',
                                text: message.button?.text || null,
                                payload: message.button?.payload || null,
                                context_id: message.context?.id ? String(message.context.id) : null,
                            };
                            break;
                        case 'interactive':
                            if (message.interactive?.type === 'nfm_reply') {
                                const nfmReply = message.interactive.nfm_reply;
                                let parsedResponse = null;
                                try {
                                    parsedResponse = typeof nfmReply.response_json === 'string'
                                        ? JSON.parse(nfmReply.response_json)
                                        : nfmReply.response_json;
                                } catch {}

                                if (parsedResponse && typeof parsedResponse === 'object') {
                                    const entries = Object.entries(parsedResponse).filter(([k]) => k !== 'flow_token');
                                    if (entries.length > 0) {
                                        content = '📋 Flow Submission:\n' + entries
                                            .map(([k, v]) => `• ${k.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase())}: ${typeof v === 'object' ? JSON.stringify(v) : v}`)
                                            .join('\n');
                                    } else {
                                        content = '📋 Flow Submission Received';
                                    }
                                } else {
                                    content = '📋 Flow Submission Received';
                                }

                                let submission = null;
                                try {
                                    submission = await storeFlowSubmission({
                                        message,
                                        userId: businessOwnerId,
                                        contact: existingContact,
                                        submittedAt: messageTimestamp,
                                    });
                                    if (submission) {
                                        void handleCampaignFlowSubmission({
                                            flowSubmissionId: submission.id,
                                            userId: businessOwnerId,
                                            contactId: existingContact.id,
                                            contactName: submission.contactName,
                                            messageId: message.id,
                                            contextMessageId: submission.contextMessageId,
                                            flowToken: submission.flowToken,
                                            responseData: parsedResponse || {},
                                            submittedAt: messageTimestamp.toISOString(),
                                        }).catch((cmpErr) => {
                                            console.error('[API Webhook Campaign Flow] Failed to link submission:', cmpErr);
                                        });
                                        try {
                                            await sendFlowSubmissionEmail(submission);
                                        } catch (emailError) {
                                            console.error('[API Webhook Flow] Failed to send submission email:', emailError);
                                        }
                                    }
                                } catch (flowError) {
                                    console.error('[API Webhook Flow] Failed to store Flow submission:', flowError);
                                }

                                messageType = 'flow';
                                mediaData = {
                                    type: 'flow',
                                    flow_submission: true,
                                    flow_token: typeof parsedResponse?.flow_token === 'string' ? parsedResponse.flow_token : null,
                                    response_data: parsedResponse,
                                    flow_name: submission?.flowName || null,
                                    flow_id: submission?.flowId || null,
                                };
                            } else if (message.interactive?.button_reply?.title) {
                                content = message.interactive.button_reply.title;
                                messageType = 'interactive';
                                mediaData = {
                                    type: 'button_reply',
                                    id: message.interactive.button_reply.id || null,
                                    title: message.interactive.button_reply.title,
                                    context_id: message.context?.id ? String(message.context.id) : null,
                                };
                            } else if (message.interactive?.list_reply?.title) {
                                content = message.interactive.list_reply.title;
                                messageType = 'interactive';
                                mediaData = {
                                    type: 'list_reply',
                                    id: message.interactive.list_reply.id || null,
                                    title: message.interactive.list_reply.title,
                                    context_id: message.context?.id ? String(message.context.id) : null,
                                };
                            } else {
                                content = '[Interactive Response]';
                                messageType = 'interactive';
                            }
                            break;
                        default:
                            content = `[${message.type || 'Message'}]`;
                    }

                    try {
                        const savedMessage = await prisma.message.upsert({
                            where: { id: message.id },
                            update: {
                                content,
                                isRead: false,
                                mediaData: mediaData ? JSON.stringify(mediaData) : undefined,
                            },
                            create: {
                                id: message.id,
                                userId: businessOwnerId,
                                contactId: existingContact.id,
                                content,
                                timestamp: messageTimestamp,
                                isSentByMe: false,
                                isRead: false,
                                messageType,
                                status: 'DELIVERED',
                                deliveredAt: messageTimestamp,
                                mediaData: mediaData ? JSON.stringify(mediaData) : undefined,
                            },
                        });

                        // Publish new message event
                        chatEventBus.publishNewMessage({
                            userId: businessOwnerId,
                            contactId: existingContact.id,
                            message: {
                                id: savedMessage.id,
                                sender_id: cleanPhone,
                                receiver_id: businessOwnerId,
                                content: savedMessage.content,
                                timestamp: savedMessage.timestamp.toISOString(),
                                is_sent_by_me: false,
                                is_read: false,
                                message_type: savedMessage.messageType,
                                media_data: savedMessage.mediaData,
                                reactions: savedMessage.reactions,
                                status: 'delivered',
                            },
                        });

                        void notifyNewIncomingMessage({
                            recipientUserId: businessOwnerId,
                            senderId: existingContact.id,
                            senderName: existingContact.customName || existingContact.whatsappName || cleanPhone,
                            messagePreview: savedMessage.content,
                            conversationId: existingContact.id,
                            messageId: savedMessage.id,
                        }).catch((pushErr) => {
                            console.warn('[API Webhook POST] Message push delivery warning:', pushErr?.message || pushErr);
                        });

                        if (message.type === 'button' || (message.type === 'interactive' && message.interactive?.type !== 'nfm_reply') || message.type === 'text') {
                            void handleCampaignInboundEvent({
                                userId: businessOwnerId,
                                contactId: existingContact.id,
                                contactName: existingContact.customName || existingContact.whatsappName || null,
                                messageId: message.id,
                                contextMessageId: message.context?.id ? String(message.context.id) : null,
                                messageType: message.type === 'button' || message.interactive?.button_reply || message.interactive?.list_reply ? 'button' : 'text',
                                buttonText: message.button?.text || message.interactive?.button_reply?.title || message.interactive?.list_reply?.title || null,
                                buttonPayload: message.button?.payload || null,
                                buttonId: message.interactive?.button_reply?.id || message.interactive?.list_reply?.id || null,
                                text: message.type === 'text' ? (message.text?.body || '') : null,
                                timestamp: messageTimestamp.toISOString(),
                            }).catch((cmpErr) => {
                                console.error('[API Webhook Campaign Inbound] Error:', cmpErr);
                            });
                        }
                    } catch (err) {
                        console.error('[API Webhook POST] Error upserting message:', err);
                    }
                }
            }
        }

        return res.status(200).send('OK');
    } catch (error) {
        console.error('[API Webhook POST] Error processing webhook:', error);
        return res.status(500).send('Internal Server Error');
    }
}

// Verification Handshake
router.get('/', (req, res) => handleVerification(req, res));
router.get('/:token', (req, res) => handleVerification(req, res, req.params.token));

// Incoming Event Processing
router.post('/', (req, res) => handleWebhookPost(req, res));
router.post('/:token', (req, res) => handleWebhookPost(req, res, req.params.token));

export default router;
