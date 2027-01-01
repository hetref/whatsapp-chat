import crypto from 'node:crypto';
import { prisma } from '@repo/db';
import { normalizeButton } from '@repo/db/campaign';
import { publishRealtimeCampaignUpdate } from './realtime.service.js';
import { notifyUserOnEvent } from './push.service.js';

export const DELIVERY_RANK = {
    SKIPPED: 0,
    PENDING: 0,
    ACCEPTED: 1,
    HELD: 1,
    UNCONFIRMED: 1,
    SENDING: 1,
    SENT: 2,
    DELIVERED: 3,
    READ: 4,
    FAILED: 5,
};

export const OUTCOME_RANK = {
    NO_REPLY: 0,
    REPLIED_OTHER: 1,
    NOT_INTERESTED: 2,
    INTERESTED: 3,
    FLOW_SENT: 4,
    FORM_SUBMITTED: 5,
};

const MATCH_WINDOW_MS = 30 * 24 * 60 * 60 * 1000; // 30 days fallback window

export function shouldAdvanceDeliveryStatus(currentStatus, nextStatus) {
    const curr = String(currentStatus || 'PENDING').toUpperCase();
    const next = String(nextStatus || '').toUpperCase();
    if (!(next in DELIVERY_RANK)) return false;
    // Never downgrade READ/DELIVERED to FAILED or earlier statuses
    if ((curr === 'DELIVERED' || curr === 'READ') && next === 'FAILED') return false;
    if (curr === 'READ' && (next === 'SENT' || next === 'DELIVERED')) return false;
    if (curr === 'DELIVERED' && next === 'SENT') return false;
    if (curr === 'FAILED' && ['DELIVERED', 'READ'].includes(next)) return true;
    if (curr === next) return false;
    return DELIVERY_RANK[next] > (DELIVERY_RANK[curr] ?? 0);
}

export function shouldAdvanceOutcome(currentOutcome, nextOutcome) {
    const curr = String(currentOutcome || 'NO_REPLY').toUpperCase();
    const next = String(nextOutcome || '').toUpperCase();
    if (!(next in OUTCOME_RANK)) return false;
    return OUTCOME_RANK[next] > (OUTCOME_RANK[curr] ?? 0);
}

export function generateCampaignFlowToken(recipientId) {
    const nonce = crypto.randomBytes(16).toString('hex');
    return `cmp_${recipientId}_${nonce}`;
}

export function parseCampaignFlowToken(flowToken) {
    if (!flowToken || typeof flowToken !== 'string') return null;
    const match = flowToken.match(/^cmp_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_/i);
    if (!match) return null;
    return { recipientId: match[1] };
}

/**
 * Replaces {{1}}, {{2}} from recipient variables.body AND {{column_name}} from recipient customFields.
 */
export function interpolateCampaignText(template, variables = {}, customFields = {}) {
    const input = String(template ?? '');
    if (!input) return '';

    const bodyVars =
        variables && typeof variables === 'object'
            ? variables.body && typeof variables.body === 'object'
                ? variables.body
                : variables
            : {};
    const fields = customFields && typeof customFields === 'object' ? customFields : {};

    return input.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (match, rawKey) => {
        const key = String(rawKey).trim();
        if (bodyVars[key] !== undefined && bodyVars[key] !== null && String(bodyVars[key]).trim() !== '') {
            return String(bodyVars[key]);
        }
        const lowerKey = key.toLowerCase();
        const foundFieldKey = Object.keys(fields).find((k) => k.toLowerCase() === lowerKey);
        if (
            foundFieldKey &&
            fields[foundFieldKey] !== undefined &&
            fields[foundFieldKey] !== null &&
            String(fields[foundFieldKey]).trim() !== ''
        ) {
            return String(fields[foundFieldKey]);
        }
        return match;
    });
}

function splitTriggerValues(triggerValue) {
    return String(triggerValue || '')
        .split(',')
        .map((v) => v.trim().toLowerCase())
        .filter(Boolean);
}

/**
 * Evaluates active CampaignRules in priority order against an incoming reply.
 * Returns the first matching rule or null.
 */
export function matchCampaignRule(rules, inbound) {
    if (!Array.isArray(rules) || rules.length === 0) return null;

    const sorted = [...rules]
        .filter((r) => r && r.isActive !== false)
        .sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));

    const isButton = inbound.kind === 'button';
    const buttonText = String(inbound.buttonText || '')
        .trim()
        .toLowerCase();
    const buttonPayload = String(inbound.buttonPayload || '')
        .trim()
        .toLowerCase();
    const buttonId = String(inbound.buttonId || '')
        .trim()
        .toLowerCase();
    const messageText = String(inbound.text || '')
        .trim()
        .toLowerCase();

    for (const rule of sorted) {
        const type = String(rule.triggerType || '').toUpperCase();
        const values = splitTriggerValues(rule.triggerValue);

        if (type === 'BUTTON_CLICK' && isButton) {
            const labels = [buttonText, buttonPayload, buttonId].map(normalizeButton).filter(Boolean);
            const negative = labels.find((v) =>
                ['not interested', 'not now', 'no', 'stop', 'unsubscribe'].includes(v),
            );
            if (values.map(normalizeButton).includes(negative || labels[0])) return rule;
        } else if (type === 'KEYWORD' && !isButton) {
            const haystack = isButton ? `${buttonText} ${buttonPayload}`.trim() : messageText;
            if (haystack && values.length > 0 && values.some((kw) => haystack.includes(kw))) {
                return rule;
            }
        } else if (type === 'ANY_REPLY') {
            return rule;
        }
    }

    return null;
}

/**
 * Records an append-only CampaignEvent idempotently via unique `dedupeKey`.
 * Returns true if newly inserted, false if duplicate.
 */
export async function recordCampaignEvent({
    campaignId,
    recipientId,
    eventType,
    dedupeKey = null,
    payload = {},
    occurredAt = new Date(),
}) {
    if (dedupeKey) {
        const result = await prisma.campaignEvent.createMany({
            data: [
                {
                    campaignId,
                    recipientId,
                    eventType,
                    dedupeKey,
                    payload,
                    occurredAt,
                },
            ],
            skipDuplicates: true,
        });
        return result.count > 0;
    }

    await prisma.campaignEvent.create({
        data: {
            campaignId,
            recipientId,
            eventType,
            dedupeKey: null,
            payload,
            occurredAt,
        },
    });
    return true;
}

/**
 * Dispatches an optional signed JSON webhook (e.g. to n8n / Zapier / Google Sheets / CRM).
 * Never throws so webhook failures never break Meta webhook processing.
 */
export async function dispatchCampaignWebhook({ campaign, recipient, eventType, data = {} }) {
    if (!campaign?.webhookUrl) return { sent: false, reason: 'not_configured' };

    const url = String(campaign.webhookUrl).trim();
    if (!/^https?:\/\//i.test(url)) return { sent: false, reason: 'invalid_url' };

    const bodyObj = {
        event: eventType,
        timestamp: new Date().toISOString(),
        campaign: {
            id: campaign.id,
            name: campaign.name,
            templateName: campaign.templateName,
        },
        recipient: {
            id: recipient.id,
            phoneNumber: recipient.phoneNumber,
            contactName: recipient.contactName,
            variables: recipient.variables,
            customFields: recipient.customFields,
            deliveryStatus: recipient.deliveryStatus,
            outcome: recipient.outcome,
            clickedButton: recipient.clickedButton,
            sentAt: recipient.sentAt,
            deliveredAt: recipient.deliveredAt,
            readAt: recipient.readAt,
            buttonClickedAt: recipient.buttonClickedAt,
            flowSentAt: recipient.flowSentAt,
            flowSubmittedAt: recipient.flowSubmittedAt,
        },
        data,
    };
    const rawBody = JSON.stringify(bodyObj);

    const headers = {
        'Content-Type': 'application/json',
        'X-WaChat-Event': eventType,
    };
    if (campaign.webhookSecret) {
        const signature = crypto.createHmac('sha256', campaign.webhookSecret).update(rawBody).digest('hex');
        headers['X-WaChat-Signature'] = `sha256=${signature}`;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
        const res = await fetch(url, {
            method: 'POST',
            headers,
            body: rawBody,
            signal: controller.signal,
        });
        clearTimeout(timeout);
        await recordCampaignEvent({
            campaignId: campaign.id,
            recipientId: recipient.id,
            eventType: res.ok ? 'WEBHOOK_SENT' : 'WEBHOOK_FAILED',
            payload: { url, trigger: eventType, statusCode: res.status },
        }).catch(() => {});
        return { sent: res.ok, statusCode: res.status };
    } catch (err) {
        clearTimeout(timeout);
        await recordCampaignEvent({
            campaignId: campaign.id,
            recipientId: recipient.id,
            eventType: 'WEBHOOK_FAILED',
            payload: { url, trigger: eventType, error: err?.message || String(err) },
        }).catch(() => {});
        return { sent: false, error: err?.message || String(err) };
    }
}

async function sendCampaignPushAlert({ campaign, recipient, title, body, eventType }) {
    if (!campaign?.pushAlertsEnabled || !campaign?.userId) return;
    try {
        await notifyUserOnEvent({
            recipientUserId: campaign.userId,
            eventType: 'campaign',
            conversationId: recipient.contactId || campaign.id,
            messageId: `${eventType}_${recipient.id}`,
            title,
            body,
            data: {
                campaignId: campaign.id,
                recipientId: recipient.id,
                eventType,
                type: 'campaign',
            },
        });
        await recordCampaignEvent({
            campaignId: campaign.id,
            recipientId: recipient.id,
            eventType: 'PUSH_SENT',
            dedupeKey: `push:${recipient.id}:${eventType}`,
            payload: { title, body },
        }).catch(() => {});
    } catch {
        // Never interrupt webhook flow on push error
    }
}

/**
 * Updates CampaignRecipient delivery status when Meta sends sent/delivered/read/failed webhooks.
 * Works for both the initial campaign template (`outboundMessageId`) and follow-up Flow (`flowMessageId`).
 */
export async function handleCampaignStatusEvent({
    messageId,
    status,
    timestamp,
    errorMessage,
    errorCode,
    senderId,
    attemptId,
}) {
    const next = String(status).toUpperCase();
    if (!messageId || !['SENT', 'DELIVERED', 'READ', 'FAILED'].includes(next)) return null;
    const at = new Date(timestamp || Date.now());
    const result = await prisma.$transaction(
        async (db) => {
            let attempt = await db.campaignAttempt.findUnique({ where: { providerId: messageId } });
            // A signed receipt can resolve a lost HTTP response. Never infer this from the phone alone.
            if (!attempt && senderId && /^[0-9a-f-]{36}$/i.test(attemptId || '')) {
                const pending = await db.campaignAttempt.findFirst({
                    where: {
                        id: attemptId,
                        senderId,
                        providerId: null,
                        state: { in: ['SENDING', 'UNCONFIRMED'] },
                    },
                    include: { recipient: { include: { campaign: true } } },
                });
                if (pending) {
                    const { recipient } = pending;
                    const contact = await db.contact.findUnique({
                        where: {
                            contacts_user_id_phone_number_key: {
                                userId: recipient.campaign.userId,
                                phoneNumber: recipient.phoneNumber,
                            },
                        },
                    });
                    attempt = await db.campaignAttempt.update({
                        where: { id: attemptId },
                        data: { providerId: messageId },
                    });
                    await db.campaignRecipient.update({
                        where: { id: recipient.id },
                        data:
                            pending.kind === 'FLOW'
                                ? { flowMessageId: messageId }
                                : {
                                      outboundMessageId: messageId,
                                      contactId: contact?.id,
                                      acceptedAt: recipient.acceptedAt || at,
                                  },
                    });
                }
            }
            if (attempt && senderId && attempt.senderId !== senderId) return null;
            const target = attempt
                ? { id: attempt.recipientId }
                : { OR: [{ outboundMessageId: messageId }, { flowMessageId: messageId }] };
            const row = await db.campaignRecipient.findFirst({ where: target, include: { campaign: true } });
            if (!row || (senderId && row.campaign.senderId && row.campaign.senderId !== senderId)) return null;
            const flow = attempt?.kind === 'FLOW' || row.flowMessageId === messageId;
            const eventType = (flow ? 'FLOW_' : '') + next;
            const key = { campaignId: row.campaignId, recipientId: row.id, eventType };
            const added = await db.campaignEvent.createMany({
                data: [
                    {
                        ...key,
                        dedupeKey: 'status:' + messageId + ':' + next,
                        payload: { messageId, errorCode: errorCode || null, errorMessage: errorMessage || null },
                        occurredAt: at,
                    },
                ],
                skipDuplicates: true,
            });
            if (!added.count) return { ...key, duplicate: true };
            const current = flow ? row.flowStatus : row.deliveryStatus;
            if (!shouldAdvanceDeliveryStatus(current, next)) return key;
            if (attempt)
                await db.campaignAttempt.update({
                    where: { id: attempt.id },
                    data: { state: next, code: errorCode || null, detail: errorMessage || null },
                });
            if ((flow ? row.flowMessageId : row.outboundMessageId) !== messageId) return key;
            const data = flow ? { flowStatus: next } : { deliveryStatus: next };
            if (flow && next !== 'FAILED') {
                data.flowSentAt = row.flowSentAt || at;
                if (row.outcome === 'INTERESTED') data.outcome = 'FLOW_SENT';
            }
            if (!flow) {
                if (next === 'FAILED')
                    Object.assign(data, {
                        errorMessage: errorMessage || 'Delivery failed',
                        errorCode: errorCode || null,
                        failedAt: at,
                    });
                else {
                    Object.assign(data, {
                        sentAt: row.sentAt || at,
                        errorCode: null,
                        errorMessage: null,
                        failedAt: null,
                    });
                    if (next === 'READ' || next === 'DELIVERED') data.deliveredAt = row.deliveredAt || at;
                    if (next === 'READ') data.readAt = at;
                }
            }
            await db.campaignRecipient.update({ where: { id: row.id }, data });
            if (next === 'FAILED')
                await db.campaign.updateMany({
                    where: { id: row.campaignId, status: 'SENDING' },
                    data: {
                        status: 'PAUSED',
                        pauseReason: 'Delivery failure. Review the affected number and sender health.',
                        pausedAt: new Date(),
                    },
                });
            return { ...key, deliveryStatus: flow ? null : next };
        },
        { isolationLevel: 'Serializable' },
    );
    if (result && !result.duplicate)
        await publishRealtimeCampaignUpdate({ ...result, timestamp: at.toISOString() }).catch(() => {});
    return result;
}

export async function suppressPhone(userId, phone, reason) {
    await prisma.$transaction(async (db) => {
        await db.campaignSuppression.upsert({
            where: { userId_phone: { userId, phone } },
            create: { userId, phone, reason },
            update: { reason },
        });
        const where = { campaign: { userId }, phoneNumber: phone };
        const affected = await db.campaignRecipient.findMany({ where, select: { id: true, campaignId: true } });
        await db.campaignRecipient.updateMany({
            where: { ...where, deliveryStatus: 'PENDING' },
            data: { deliveryStatus: 'SKIPPED', errorMessage: reason },
        });
        await db.campaignRecipient.updateMany({
            where: { ...where, flowStatus: 'QUEUED' },
            data: { flowStatus: 'SKIPPED', flowDueAt: null },
        });
        await db.campaignEvent.createMany({
            data: affected.map((r) => ({
                recipientId: r.id,
                campaignId: r.campaignId,
                eventType: 'OPTED_OUT',
                payload: { reason },
                dedupeKey: 'optout:' + r.id,
            })),
            skipDuplicates: true,
        });
    });
}

export async function handleCampaignInboundEvent({
    userId,
    contactId,
    messageId,
    contextMessageId = null,
    messageType,
    buttonText = null,
    buttonPayload = null,
    buttonId = null,
    text = null,
    timestamp = null,
}) {
    if (!userId || !messageId || !contactId) return null;
    const contact = await prisma.contact.findFirst({ where: { id: contactId, userId } });
    if (!contact) return null;
    const isButton = messageType === 'button';
    const at = new Date(timestamp || Date.now());
    const labels = (isButton ? [buttonText, buttonPayload, buttonId] : [text])
        .map(normalizeButton)
        .filter(Boolean);
    const stop = labels.some((x) =>
        /^(stop|stop all|stop messages|unsubscribe|opt out|remove me|do not contact me)$/.test(x),
    );
    if (stop) await suppressPhone(userId, contact.phoneNumber, 'Recipient opt-out');
    const result = await prisma.$transaction(
        async (db) => {
            const recipient = await db.campaignRecipient.findFirst({
                where: {
                    campaign: { userId },
                    phoneNumber: contact.phoneNumber,
                    ...(contextMessageId
                        ? { OR: [{ outboundMessageId: contextMessageId }, { flowMessageId: contextMessageId }] }
                        : {
                              OR: [
                                  { sentAt: { gte: new Date(at.getTime() - MATCH_WINDOW_MS) } },
                                  { acceptedAt: { gte: new Date(at.getTime() - MATCH_WINDOW_MS) } },
                              ],
                          }),
                },
                include: {
                    campaign: { include: { rules: { where: { isActive: true }, orderBy: { priority: 'asc' } } } },
                },
                orderBy: [{ acceptedAt: { sort: 'desc', nulls: 'last' } }, { sentAt: 'desc' }],
            });
            if (!recipient) return null;
            const { campaign } = recipient;
            const ids = { campaignId: campaign.id, recipientId: recipient.id };
            const eventType = isButton ? 'BUTTON_CLICKED' : 'TEXT_REPLIED';
            const inserted = await db.campaignEvent.createMany({
                data: [
                    {
                        ...ids,
                        eventType,
                        dedupeKey: 'inbound:' + messageId,
                        payload: {
                            messageId,
                            contextMessageId,
                            attribution: contextMessageId ? 'exact' : 'inferred',
                            templateContext: Boolean(contextMessageId && contextMessageId === recipient.outboundMessageId),
                            buttonText,
                            buttonPayload,
                            buttonId,
                            text,
                        },
                        occurredAt: at,
                    },
                ],
                skipDuplicates: true,
            });
            if (!inserted.count) return { ...ids, duplicate: true };
            const negative = stop || labels.some((v) => ['not interested', 'not now', 'no'].includes(v));
            const exact = Boolean(contextMessageId && contextMessageId === recipient.outboundMessageId);
            const positive = isButton && exact && !negative && labels[0] === 'interested';
            const rule = matchCampaignRule(campaign.rules, {
                kind: isButton ? 'button' : 'text',
                buttonText,
                buttonPayload,
                buttonId,
                text,
            });
            const decision = negative ? 'NOT_INTERESTED' : positive ? 'INTERESTED' : null;
            const fresh =
                !recipient.decisionAt || at > recipient.decisionAt || (negative && +at === +recipient.decisionAt);
            const data = { firstReplyAt: recipient.firstReplyAt || at };
            if (isButton && fresh)
                Object.assign(data, {
                    clickedButton: buttonText || buttonPayload || buttonId,
                    buttonClickedAt: at,
                });
            if (text) data.lastReplyText = String(text).slice(0, 1000);
            if (recipient.outcome === 'NO_REPLY') data.outcome = 'REPLIED_OTHER';
            let action = 'TRACK_ONLY';
            if (decision && fresh) {
                Object.assign(data, { decision, decisionAt: at });
                if (!recipient.flowSubmittedAt && !recipient.flowSentAt) data.outcome = decision;
                if (rule && (!recipient.flowMessageId || positive)) data.matchedRuleId = rule.id;
                if (negative && recipient.flowStatus === 'QUEUED')
                    Object.assign(data, { flowStatus: 'CANCELLED', flowDueAt: null });
                if (
                    positive &&
                    rule?.actionType === 'SEND_FLOW' &&
                    rule.outcomeLabel === 'INTERESTED' &&
                    !recipient.flowMessageId &&
                    !recipient.flowSubmittedAt &&
                    (!recipient.flowStatus || recipient.flowStatus === 'CANCELLED') &&
                    recipient.evidence &&
                    !(await db.campaignSuppression.findUnique({
                        where: { userId_phone: { userId, phone: recipient.phoneNumber } },
                    }))
                ) {
                    action = 'FLOW_QUEUED';
                    Object.assign(data, {
                        flowStatus: 'QUEUED',
                        flowDueAt: new Date(),
                        flowToken: generateCampaignFlowToken(recipient.id),
                    });
                }
            }
            const updated = await db.campaignRecipient.update({ where: { id: recipient.id }, data });
            await db.campaignEvent.create({
                data: {
                    ...ids,
                    eventType: action,
                    payload: { messageId, decision, ruleId: rule?.id || null, exact, fresh },
                    occurredAt: at,
                },
            });
            return { ...ids, eventType, outcome: updated.outcome, action };
        },
        { isolationLevel: 'Serializable' },
    );
    if (result && !result.duplicate)
        await publishRealtimeCampaignUpdate({ ...result, timestamp: at.toISOString() }).catch(() => {});
    return result;
}

/**
 * Links a completed WhatsApp Flow submission (`whatsapp_flow_submissions`)
 * back to its exact CampaignRecipient and marks it FORM_SUBMITTED.
 */
export async function handleCampaignFlowSubmission({
    flowSubmissionId,
    userId,
    contactId = null,
    contactName = null,
    messageId = null,
    contextMessageId = null,
    flowToken = null,
    responseData = {},
    submittedAt = null,
}) {
    if (!userId || !flowSubmissionId) return null;
    const occurredAt = submittedAt ? new Date(submittedAt) : new Date();

    let recipient = null;

    if (!contactId || (!flowToken && !contextMessageId)) return null;
    recipient = await prisma.campaignRecipient.findFirst({
        where: {
            campaign: { userId },
            contactId,
            ...(flowToken ? { flowToken } : { flowMessageId: contextMessageId }),
        },
        include: { campaign: true },
    });
    if (!recipient || (contextMessageId && recipient.flowMessageId !== contextMessageId)) return null;
    if (recipient.flowSubmissionId === flowSubmissionId) return { duplicate: true };

    const updatedRecipient = await prisma.$transaction(async (db) => {
        const updated = await db.campaignRecipient.update({
            where: { id: recipient.id },
            data: {
                flowSubmissionId,
                flowSubmittedAt: occurredAt,
                outcome: 'FORM_SUBMITTED',
            },
        });

        await db.campaignEvent.create({
            data: {
                campaignId: recipient.campaignId,
                recipientId: recipient.id,
                eventType: 'FLOW_SUBMITTED',
                dedupeKey: `flow_sub:${recipient.id}:${flowSubmissionId}`,
                payload: {
                    flowSubmissionId,
                    messageId,
                    flowToken,
                    responseData,
                },
                occurredAt,
            },
        });
        return updated;
    });

    await publishRealtimeCampaignUpdate({
        campaignId: recipient.campaignId,
        eventType: 'FLOW_SUBMITTED',
        recipientId: recipient.id,
        outcome: 'FORM_SUBMITTED',
        timestamp: occurredAt.toISOString(),
    }).catch(() => {});

    if (process.env.CAMPAIGN_LIVE_SEND === 'true')
        void sendCampaignPushAlert({
            campaign: recipient.campaign,
            recipient: updatedRecipient,
            title: `New enquiry · ${recipient.campaign.name}`,
            body: `${contactName || recipient.contactName || recipient.phoneNumber} completed the enquiry form!`,
            eventType: 'FORM_SUBMITTED',
        });

    if (process.env.CAMPAIGN_LIVE_SEND === 'true')
        void dispatchCampaignWebhook({
            campaign: recipient.campaign,
            recipient: updatedRecipient,
            eventType: 'campaign.form_submitted',
            data: {
                flowSubmissionId,
                responseData,
            },
        });

    return {
        campaignId: recipient.campaignId,
        recipientId: recipient.id,
        outcome: 'FORM_SUBMITTED',
    };
}
