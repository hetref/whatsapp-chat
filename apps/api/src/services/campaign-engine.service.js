import crypto from 'node:crypto';
import { prisma } from '@repo/db';
import {
    sendFlowAndPersist,
    sendTemplateAndPersist,
    sendTextAndPersist,
} from './whatsapp-sender.service.js';
import { publishRealtimeCampaignUpdate } from './realtime.service.js';
import { notifyUserOnEvent } from './push.service.js';

export const DELIVERY_RANK = {
    SKIPPED: 0,
    PENDING: 0,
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
    const nonce = crypto.randomBytes(4).toString('hex');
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

    const bodyVars = variables && typeof variables === 'object'
        ? (variables.body && typeof variables.body === 'object' ? variables.body : variables)
        : {};
    const fields = customFields && typeof customFields === 'object' ? customFields : {};

    return input.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (match, rawKey) => {
        const key = String(rawKey).trim();
        if (bodyVars[key] !== undefined && bodyVars[key] !== null && String(bodyVars[key]).trim() !== '') {
            return String(bodyVars[key]);
        }
        const lowerKey = key.toLowerCase();
        const foundFieldKey = Object.keys(fields).find((k) => k.toLowerCase() === lowerKey);
        if (foundFieldKey && fields[foundFieldKey] !== undefined && fields[foundFieldKey] !== null && String(fields[foundFieldKey]).trim() !== '') {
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
    const buttonText = String(inbound.buttonText || '').trim().toLowerCase();
    const buttonPayload = String(inbound.buttonPayload || '').trim().toLowerCase();
    const buttonId = String(inbound.buttonId || '').trim().toLowerCase();
    const messageText = String(inbound.text || '').trim().toLowerCase();

    for (const rule of sorted) {
        const type = String(rule.triggerType || '').toUpperCase();
        const values = splitTriggerValues(rule.triggerValue);

        if (type === 'BUTTON_CLICK' && isButton) {
            if (values.length === 0) return rule;
            const hit = values.some(
                (val) =>
                    val === buttonText ||
                    val === buttonPayload ||
                    val === buttonId ||
                    (buttonText && buttonText.includes(val))
            );
            if (hit) return rule;
        } else if (type === 'KEYWORD') {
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
            data: [{
                campaignId,
                recipientId,
                eventType,
                dedupeKey,
                payload,
                occurredAt,
            }],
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
        const signature = crypto
            .createHmac('sha256', campaign.webhookSecret)
            .update(rawBody)
            .digest('hex');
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
    timestamp = null,
    errorMessage = null,
}) {
    if (!messageId || !status) return null;
    const normalized = String(status).toUpperCase();
    const statusDate = timestamp ? new Date(timestamp) : new Date();

    const recipient = await prisma.campaignRecipient.findFirst({
        where: {
            OR: [
                { outboundMessageId: String(messageId) },
                { flowMessageId: String(messageId) },
            ],
        },
        select: {
            id: true,
            campaignId: true,
            outboundMessageId: true,
            flowMessageId: true,
            deliveryStatus: true,
            deliveredAt: true,
            readAt: true,
            sentAt: true,
        },
    });

    if (!recipient) return null;

    const isFlowMessage = recipient.flowMessageId === String(messageId);
    const dedupeKey = `status:${messageId}:${normalized}`;
    const eventType = isFlowMessage ? `FLOW_${normalized}` : normalized;

    await recordCampaignEvent({
        campaignId: recipient.campaignId,
        recipientId: recipient.id,
        eventType,
        dedupeKey,
        payload: {
            messageId: String(messageId),
            status: normalized,
            isFlowMessage,
            ...(errorMessage ? { errorMessage } : {}),
        },
        occurredAt: statusDate,
    });

    if (!isFlowMessage && shouldAdvanceDeliveryStatus(recipient.deliveryStatus, normalized)) {
        const data = { deliveryStatus: normalized };
        if (normalized === 'SENT' && !recipient.sentAt) data.sentAt = statusDate;
        if (normalized === 'DELIVERED') {
            if (!recipient.deliveredAt) data.deliveredAt = statusDate;
            if (!recipient.sentAt) data.sentAt = statusDate;
        }
        if (normalized === 'READ') {
            if (!recipient.readAt) data.readAt = statusDate;
            if (!recipient.deliveredAt) data.deliveredAt = statusDate;
            if (!recipient.sentAt) data.sentAt = statusDate;
        }
        if (normalized === 'FAILED') {
            data.failedAt = statusDate;
            data.errorMessage = errorMessage || 'Message delivery failed';
        }

        await prisma.campaignRecipient.update({
            where: { id: recipient.id },
            data,
        });
    }

    await publishRealtimeCampaignUpdate({
        campaignId: recipient.campaignId,
        eventType,
        recipientId: recipient.id,
        deliveryStatus: isFlowMessage ? null : normalized,
        timestamp: statusDate.toISOString(),
    }).catch(() => {});

    return { campaignId: recipient.campaignId, recipientId: recipient.id, status: normalized };
}

/**
 * Matches an incoming message to its CampaignRecipient using exact `context.id` first,
 * then falling back to the most recent active campaign recipient for this contact.
 */
async function findRecipientForInbound({ userId, contactId, contextMessageId }) {
    const campaignInclude = {
        campaign: {
            include: {
                rules: {
                    where: { isActive: true },
                    orderBy: { priority: 'asc' },
                },
            },
        },
    };

    if (contextMessageId) {
        const exact = await prisma.campaignRecipient.findFirst({
            where: {
                OR: [
                    { outboundMessageId: String(contextMessageId) },
                    { flowMessageId: String(contextMessageId) },
                ],
                campaign: { userId },
            },
            include: campaignInclude,
        });
        if (exact) return exact;
    }

    if (!contactId) return null;

    const cutoff = new Date(Date.now() - MATCH_WINDOW_MS);
    return prisma.campaignRecipient.findFirst({
        where: {
            contactId,
            sentAt: { gte: cutoff },
            deliveryStatus: { in: ['SENT', 'DELIVERED', 'READ'] },
            campaign: { userId },
        },
        orderBy: { sentAt: 'desc' },
        include: campaignInclude,
    });
}

async function executeCampaignRuleAction({ campaign, recipient, rule, contactName }) {
    const actionType = String(rule.actionType || 'NO_ACTION').toUpperCase();
    const config = rule.actionConfig && typeof rule.actionConfig === 'object' ? rule.actionConfig : {};
    const actionDedupeKey = `action:${recipient.id}:${rule.id}`;

    // Idempotency guard: if this rule action already ran for this recipient, skip re-sending
    const existingAction = await prisma.campaignEvent.findUnique({
        where: { dedupeKey: actionDedupeKey },
        select: { id: true },
    });
    if (existingAction) {
        return { skipped: true, reason: 'already_executed' };
    }

    if (actionType === 'NO_ACTION') {
        return { skipped: false, actionType };
    }

    if (actionType === 'SEND_FLOW') {
        const rawFlowId = config.metaFlowId || config.flowId;
        if (!rawFlowId) {
            await recordCampaignEvent({
                campaignId: campaign.id,
                recipientId: recipient.id,
                eventType: 'FLOW_FAILED',
                payload: { ruleId: rule.id, error: 'Missing flowId in rule actionConfig' },
            });
            return { skipped: false, actionType, error: 'Missing flowId' };
        }

        // Resolve Meta Flow ID if internal UUID was stored
        let metaFlowId = String(rawFlowId);
        let flowName = config.flowName || null;
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(metaFlowId)) {
            const dbFlow = await prisma.whatsAppFlow.findFirst({
                where: { id: metaFlowId, userId: campaign.userId },
                select: { metaFlowId: true, name: true },
            });
            if (dbFlow?.metaFlowId) {
                metaFlowId = dbFlow.metaFlowId;
                flowName = flowName || dbFlow.name;
            } else {
                await recordCampaignEvent({
                    campaignId: campaign.id,
                    recipientId: recipient.id,
                    eventType: 'FLOW_FAILED',
                    payload: { ruleId: rule.id, error: 'Flow is not published on Meta yet' },
                });
                return { skipped: false, actionType, error: 'Flow not published on Meta' };
            }
        }

        const flowToken = recipient.flowToken || generateCampaignFlowToken(recipient.id);
        const bodyText = interpolateCampaignText(
            config.bodyText || 'Please complete the quick enquiry form below:',
            recipient.variables,
            recipient.customFields
        );
        const headerText = config.headerText
            ? interpolateCampaignText(config.headerText, recipient.variables, recipient.customFields)
            : null;
        const footerText = config.footerText
            ? interpolateCampaignText(config.footerText, recipient.variables, recipient.customFields)
            : null;

        try {
            const sent = await sendFlowAndPersist({
                userId: campaign.userId,
                to: recipient.phoneNumber,
                contactName: contactName || recipient.contactName,
                flowId: metaFlowId,
                flowName: flowName || `Campaign Flow`,
                flowCta: config.flowCta || 'Open Form',
                headerText,
                bodyText,
                footerText,
                screen: config.screen || null,
                flowToken,
                extraMediaData: {
                    campaign_id: campaign.id,
                    campaign_recipient_id: recipient.id,
                },
            });

            const nextOutcome = shouldAdvanceOutcome(recipient.outcome, 'FLOW_SENT')
                ? 'FLOW_SENT'
                : recipient.outcome;

            await prisma.campaignRecipient.update({
                where: { id: recipient.id },
                data: {
                    flowMessageId: sent.messageId,
                    flowToken,
                    flowSentAt: sent.timestamp,
                    outcome: nextOutcome,
                },
            });

            await recordCampaignEvent({
                campaignId: campaign.id,
                recipientId: recipient.id,
                eventType: 'FLOW_SENT',
                dedupeKey: actionDedupeKey,
                payload: {
                    ruleId: rule.id,
                    metaFlowId,
                    flowToken,
                    messageId: sent.messageId,
                },
                occurredAt: sent.timestamp,
            });

            await publishRealtimeCampaignUpdate({
                campaignId: campaign.id,
                eventType: 'FLOW_SENT',
                recipientId: recipient.id,
                outcome: nextOutcome,
                timestamp: sent.timestamp.toISOString(),
            }).catch(() => {});

            return { skipped: false, actionType, messageId: sent.messageId, flowToken };
        } catch (err) {
            await recordCampaignEvent({
                campaignId: campaign.id,
                recipientId: recipient.id,
                eventType: 'FLOW_FAILED',
                payload: { ruleId: rule.id, metaFlowId, error: err?.message || String(err) },
            });
            return { skipped: false, actionType, error: err?.message || String(err) };
        }
    }

    if (actionType === 'SEND_TEXT') {
        const text = interpolateCampaignText(config.text || '', recipient.variables, recipient.customFields);
        if (!text.trim()) return { skipped: true, reason: 'empty_text' };
        try {
            const sent = await sendTextAndPersist({
                userId: campaign.userId,
                to: recipient.phoneNumber,
                contactName: contactName || recipient.contactName,
                text,
                extraMediaData: {
                    campaign_id: campaign.id,
                    campaign_recipient_id: recipient.id,
                },
            });
            await recordCampaignEvent({
                campaignId: campaign.id,
                recipientId: recipient.id,
                eventType: 'ACTION_SENT',
                dedupeKey: actionDedupeKey,
                payload: { ruleId: rule.id, actionType: 'SEND_TEXT', messageId: sent.messageId, text },
                occurredAt: sent.timestamp,
            });
            return { skipped: false, actionType, messageId: sent.messageId };
        } catch (err) {
            await recordCampaignEvent({
                campaignId: campaign.id,
                recipientId: recipient.id,
                eventType: 'ACTION_FAILED',
                payload: { ruleId: rule.id, actionType: 'SEND_TEXT', error: err?.message || String(err) },
            });
            return { skipped: false, actionType, error: err?.message || String(err) };
        }
    }

    if (actionType === 'SEND_TEMPLATE' && config.templateName && config.templateData) {
        try {
            const sent = await sendTemplateAndPersist({
                userId: campaign.userId,
                to: recipient.phoneNumber,
                contactName: contactName || recipient.contactName,
                templateName: config.templateName,
                language: config.templateLanguage || config.templateData?.language || 'en_US',
                templateData: config.templateData,
                variables: config.variables || recipient.variables || { header: {}, body: {}, footer: {} },
                mediaUrl: config.mediaUrl || null,
                mediaId: config.mediaId || null,
                extraMediaData: {
                    campaign_id: campaign.id,
                    campaign_recipient_id: recipient.id,
                },
            });
            await recordCampaignEvent({
                campaignId: campaign.id,
                recipientId: recipient.id,
                eventType: 'ACTION_SENT',
                dedupeKey: actionDedupeKey,
                payload: { ruleId: rule.id, actionType: 'SEND_TEMPLATE', messageId: sent.messageId, templateName: config.templateName },
                occurredAt: sent.timestamp,
            });
            return { skipped: false, actionType, messageId: sent.messageId };
        } catch (err) {
            await recordCampaignEvent({
                campaignId: campaign.id,
                recipientId: recipient.id,
                eventType: 'ACTION_FAILED',
                payload: { ruleId: rule.id, actionType: 'SEND_TEMPLATE', error: err?.message || String(err) },
            });
            return { skipped: false, actionType, error: err?.message || String(err) };
        }
    }

    return { skipped: true, reason: 'unsupported_action' };
}

/**
 * Processes an inbound WhatsApp message (button click, interactive reply, or free text)
 * for campaign tracking and automated rule execution.
 */
export async function handleCampaignInboundEvent({
    userId,
    contactId,
    contactName = null,
    messageId,
    contextMessageId = null,
    messageType,
    buttonText = null,
    buttonPayload = null,
    buttonId = null,
    text = null,
    timestamp = null,
}) {
    if (!userId || !messageId) return null;

    const isButton = messageType === 'button' || Boolean(buttonText || buttonPayload || buttonId);
    const occurredAt = timestamp ? new Date(timestamp) : new Date();

    const recipient = await findRecipientForInbound({
        userId,
        contactId,
        contextMessageId,
    });
    if (!recipient) return null;

    const { campaign } = recipient;
    const inbound = {
        kind: isButton ? 'button' : 'text',
        buttonText,
        buttonPayload,
        buttonId,
        text,
    };

    const rawEventType = isButton ? 'BUTTON_CLICKED' : 'TEXT_REPLIED';
    const inserted = await recordCampaignEvent({
        campaignId: campaign.id,
        recipientId: recipient.id,
        eventType: rawEventType,
        dedupeKey: `inbound:${messageId}`,
        payload: {
            messageId,
            contextMessageId,
            ...(isButton ? { buttonText, buttonPayload, buttonId } : { text }),
        },
        occurredAt,
    });
    if (!inserted) {
        return { campaignId: campaign.id, recipientId: recipient.id, duplicate: true };
    }

    const matchedRule = matchCampaignRule(campaign.rules, inbound);

    const updateData = {};
    if (!recipient.firstReplyAt) updateData.firstReplyAt = occurredAt;

    if (isButton) {
        const displayBtn = buttonText || buttonPayload || buttonId || 'Button';
        updateData.clickedButton = displayBtn;
        updateData.buttonClickedAt = occurredAt;
    } else if (text) {
        updateData.lastReplyText = String(text).slice(0, 1000);
    }

    // Determine outcome progression (never downgrade!)
    const candidateOutcome = matchedRule?.outcomeLabel || (isButton ? 'INTERESTED' : 'REPLIED_OTHER');
    if (shouldAdvanceOutcome(recipient.outcome, candidateOutcome)) {
        updateData.outcome = candidateOutcome;
    }
    if (matchedRule) {
        updateData.matchedRuleId = matchedRule.id;
    }

    const updatedRecipient = await prisma.campaignRecipient.update({
        where: { id: recipient.id },
        data: updateData,
    });

    await publishRealtimeCampaignUpdate({
        campaignId: campaign.id,
        eventType: rawEventType,
        recipientId: recipient.id,
        outcome: updatedRecipient.outcome,
        timestamp: occurredAt.toISOString(),
    }).catch(() => {});

    // Notify on high-intent interest button click
    if (isButton && matchedRule?.outcomeLabel === 'INTERESTED') {
        void sendCampaignPushAlert({
            campaign,
            recipient: updatedRecipient,
            title: `Interested lead · ${campaign.name}`,
            body: `${contactName || recipient.contactName || recipient.phoneNumber} tapped "${buttonText || buttonPayload}"`,
            eventType: 'INTERESTED',
        });
    }

    let actionResult = null;
    if (matchedRule) {
        await recordCampaignEvent({
            campaignId: campaign.id,
            recipientId: recipient.id,
            eventType: 'RULE_MATCHED',
            dedupeKey: `rule:${messageId}:${matchedRule.id}`,
            payload: {
                ruleId: matchedRule.id,
                ruleName: matchedRule.name,
                triggerType: matchedRule.triggerType,
                actionType: matchedRule.actionType,
                outcomeLabel: matchedRule.outcomeLabel,
            },
            occurredAt,
        });

        actionResult = await executeCampaignRuleAction({
            campaign,
            recipient: updatedRecipient,
            rule: matchedRule,
            contactName,
        });
    }

    void dispatchCampaignWebhook({
        campaign,
        recipient: updatedRecipient,
        eventType: isButton ? 'campaign.button_clicked' : 'campaign.text_replied',
        data: {
            buttonText,
            buttonPayload,
            buttonId,
            text,
            matchedRule: matchedRule
                ? {
                    id: matchedRule.id,
                    name: matchedRule.name,
                    outcomeLabel: matchedRule.outcomeLabel,
                    actionType: matchedRule.actionType,
                }
                : null,
            actionResult,
        },
    });

    return {
        campaignId: campaign.id,
        recipientId: recipient.id,
        matchedRuleId: matchedRule?.id || null,
        outcome: updatedRecipient.outcome,
        actionResult,
    };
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

    // 1. Exact match by flowToken
    if (flowToken) {
        recipient = await prisma.campaignRecipient.findFirst({
            where: { flowToken: String(flowToken), campaign: { userId } },
            include: { campaign: true },
        });
    }

    // 2. Match by embedded recipient ID inside cmp_<uuid>_<nonce>
    if (!recipient && flowToken) {
        const parsed = parseCampaignFlowToken(flowToken);
        if (parsed?.recipientId) {
            recipient = await prisma.campaignRecipient.findFirst({
                where: { id: parsed.recipientId, campaign: { userId } },
                include: { campaign: true },
            });
        }
    }

    // 3. Exact match by context.id -> flowMessageId
    if (!recipient && contextMessageId) {
        recipient = await prisma.campaignRecipient.findFirst({
            where: { flowMessageId: String(contextMessageId), campaign: { userId } },
            include: { campaign: true },
        });
    }

    // 4. Fallback: latest FLOW_SENT / INTERESTED recipient for this contact within 30 days
    if (!recipient && contactId) {
        const cutoff = new Date(Date.now() - MATCH_WINDOW_MS);
        recipient = await prisma.campaignRecipient.findFirst({
            where: {
                contactId,
                outcome: { in: ['FLOW_SENT', 'INTERESTED'] },
                updatedAt: { gte: cutoff },
                campaign: { userId },
            },
            orderBy: { updatedAt: 'desc' },
            include: { campaign: true },
        });
    }

    if (!recipient) return null;

    const updatedRecipient = await prisma.campaignRecipient.update({
        where: { id: recipient.id },
        data: {
            flowSubmissionId,
            flowSubmittedAt: occurredAt,
            outcome: 'FORM_SUBMITTED',
        },
    });

    await recordCampaignEvent({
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
    });

    await publishRealtimeCampaignUpdate({
        campaignId: recipient.campaignId,
        eventType: 'FLOW_SUBMITTED',
        recipientId: recipient.id,
        outcome: 'FORM_SUBMITTED',
        timestamp: occurredAt.toISOString(),
    }).catch(() => {});

    void sendCampaignPushAlert({
        campaign: recipient.campaign,
        recipient: updatedRecipient,
        title: `New enquiry · ${recipient.campaign.name}`,
        body: `${contactName || recipient.contactName || recipient.phoneNumber} completed the enquiry form!`,
        eventType: 'FORM_SUBMITTED',
    });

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
