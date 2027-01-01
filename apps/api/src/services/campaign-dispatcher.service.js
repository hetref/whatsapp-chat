import { prisma } from '@repo/db';
import { sendFlowSubmissionEmails } from './email.service.js';
import { sendTemplateAndPersist, sendFlowAndPersist } from './whatsapp-sender.service.js';
import {
    handleCampaignStatusEvent,
    handleCampaignInboundEvent,
    handleCampaignFlowSubmission,
    interpolateCampaignText,
    recordCampaignEvent,
} from './campaign-engine.service.js';
import { publishRealtimeCampaignUpdate } from './realtime.service.js';

const day = 86400000;
const transient = ['429', '130429', '131056', '80007'];
export const retryable = {
    deliveryStatus: 'FAILED',
    attempts: { lt: 3 },
    errorCode: { in: transient },
    outboundMessageId: null,
    evidence: { not: null },
};
export const liveEnabled = () =>
    process.env.CAMPAIGN_LIVE_SEND === 'true' &&
    Boolean(process.env.META_APP_SECRET || process.env.WHATSAPP_APP_SECRET);
const fail = (reason) => ({ ok: false, reason, checkedAt: new Date().toISOString() });

function templateShape(components) {
    return JSON.stringify(
        components.map((part) => [
            part.type,
            part.format,
            part.text,
            part.buttons?.map((b) => [b.type, b.text, b.url, b.phone_number]),
        ]),
    );
}

export async function inspectHealth(c, s, responding = false) {
    if (!s?.phoneNumberId || !s.businessAccountId || !s.accessToken || !s.webhookVerified)
        return fail('Verify sender settings and webhook first.');
    if (c.senderId && c.senderId !== s.phoneNumberId)
        return fail('The sender changed. Review this campaign.');
    const read = async (path) => {
        const response = await fetch('https://graph.facebook.com/' + s.apiVersion + '/' + path, {
            headers: { Authorization: 'Bearer ' + s.accessToken },
            signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) throw Error('Meta health check failed');
        return response.json();
    };
    try {
        const rule = await prisma.campaignRule.findFirst({
            where: { campaignId: c.id, actionType: 'SEND_FLOW', isActive: true },
        });
        const config = rule?.actionConfig;
        if (!config?.flowId || !config.metaFlowId) return fail('Verify the selected Flow.');
        const local = await prisma.whatsAppFlow.findFirst({
            where: {
                id: config.flowId,
                userId: c.userId,
                metaFlowId: config.metaFlowId,
                status: 'PUBLISHED',
            },
            select: { businessAccountId: true },
        });
        if (!local || (local.businessAccountId && local.businessAccountId !== s.businessAccountId))
            return fail('The published Flow must belong to the sending account.');
        const [phone, remoteFlow, waba, templates] = await Promise.all([
            read(s.phoneNumberId + '?fields=status,quality_rating'),
            read(encodeURIComponent(config.metaFlowId) + '?fields=id,status'),
            responding
                ? null
                : read(s.businessAccountId + '?fields=whatsapp_business_manager_messaging_limit'),
            responding
                ? null
                : read(
                      s.businessAccountId +
                          '/message_templates?fields=id,status,name,category,language,quality_score,components&name=' +
                          encodeURIComponent(c.templateName),
                  ),
        ]);
        if (phone.status !== 'CONNECTED' || phone.quality_rating !== 'GREEN')
            return fail('Phone quality or connection needs review.');
        if (remoteFlow?.status !== 'PUBLISHED' || String(remoteFlow.id) !== String(config.metaFlowId))
            return fail('Meta has not confirmed this Flow is published.');
        // A requested reply is in the customer service window. No new template is being sent.
        if (responding) return { ok: true, checkedAt: new Date().toISOString() };
        const tpl = templates.data.find(
            (t) =>
                t.name === c.templateName &&
                t.language === c.templateLanguage &&
                String(t.id) === String(c.templateSnapshot.id),
        );
        if (
            !tpl?.components ||
            templateShape(tpl.components) !== templateShape(c.templateSnapshot.components)
        )
            return fail('The approved template changed. Review the message and buttons before sending.');
        const templateQuality = String(
            tpl?.quality_score?.score || tpl?.quality_score || 'UNKNOWN',
        ).toUpperCase();
        if (
            !tpl ||
            tpl.status !== 'APPROVED' ||
            tpl.category !== c.templateCategory ||
            !['GREEN', 'HIGH', 'UNKNOWN'].includes(templateQuality)
        )
            return fail('Template approval, language, category or quality needs review.');
        const tier = waba.whatsapp_business_manager_messaging_limit;
        const limit = {
            TIER_50: 50,
            TIER_250: 250,
            TIER_2K: 2000,
            TIER_10K: 10000,
            TIER_100K: 100000,
            TIER_UNLIMITED: Number.MAX_SAFE_INTEGER,
        }[tier];
        if (!limit) return fail('Messaging capacity is unknown.');
        const peers = await prisma.userSettings.findMany({
            where: { businessAccountId: s.businessAccountId },
            select: { id: true, phoneNumberId: true },
        });
        const since = new Date(Date.now() - day);
        const messages = await prisma.message.findMany({
            where: { userId: { in: peers.map((p) => p.id) }, isSentByMe: true, timestamp: { gte: since } },
            distinct: ['contactId'],
            select: { contact: { select: { phoneNumber: true } } },
        });
        const attempts = await prisma.campaignAttempt.findMany({
            where: {
                senderId: { in: peers.map((p) => p.phoneNumberId).filter(Boolean) },
                createdAt: { gte: since },
            },
            select: { recipient: { select: { phoneNumber: true } } },
        });
        const used = new Set([
            ...messages.map((m) => m.contact.phoneNumber),
            ...attempts.map((a) => a.recipient.phoneNumber),
        ]).size;
        const remaining = Math.min(limit - used, Number(process.env.CAMPAIGN_CAPACITY_24H || limit) - used);
        if (!(remaining > 0)) return fail('Rolling capacity exhausted or unavailable.');
        const stalled = await prisma.campaignInbox.count({
            where: {
                senderId: s.phoneNumberId,
                done: false,
                createdAt: { lt: new Date(Date.now() - 120000) },
                OR: [{ error: null }, { error: { not: 'Unmatched' } }],
            },
        });
        if (stalled) return fail('Webhook processing is behind. Check the worker.');
        const missing = await prisma.campaignAttempt.count({
            where: {
                senderId: s.phoneNumberId,
                kind: 'TEMPLATE',
                state: 'ACCEPTED',
                createdAt: { gte: since, lt: new Date(Date.now() - 300000) },
            },
        });
        if (missing >= 5)
            return fail(
                'Five or more accepted messages have no sent receipt after five minutes. Check webhook delivery.',
            );
        return {
            ok: true,
            phone: phone.quality_rating,
            template: tpl.status,
            templateQuality,
            tier,
            remaining,
            checkedAt: new Date().toISOString(),
        };
    } catch {
        return fail('Could not verify current Meta health.');
    }
}

async function pause(c, reason, health) {
    await prisma.campaign.updateMany({
        where: { id: c.id, status: { in: ['SENDING', 'SCHEDULED'] } },
        data: { status: 'PAUSED', pausedAt: new Date(), pauseReason: reason, health },
    });
}
async function linkSubmission(senderId, token, data, submittedAt, message) {
    const r = await prisma.campaignRecipient.findUnique({
        where: { flowToken: token },
        include: { campaign: true, contact: true },
    });
    if (!r?.contact || !r.flowMessageId || r.campaign.senderId !== senderId) return null;
    if (
        message &&
        (message.from !== r.phoneNumber || (message.context?.id && message.context.id !== r.flowMessageId))
    )
        return null;
    const rule = await prisma.campaignRule.findFirst({
        where: { campaignId: r.campaignId, actionType: 'SEND_FLOW', isActive: true },
    });
    if (!rule?.actionConfig?.flowId) return null;
    const userId = r.campaign.userId;
    const flow = await prisma.whatsAppFlow.findFirst({
        where: { id: rule.actionConfig.flowId, userId },
        include: { owner: { select: { email: true, name: true } } },
    });
    if (!flow) return null;
    const whatsappMessageId = 'campaign_' + r.id;
    const answers = Object.fromEntries(
        Object.entries(data).filter(([k]) => !['flow_token', 'flowToken'].includes(k)),
    );
    // An empty completion can arrive before the encrypted endpoint data. Never count it alone.
    if (!Object.values(answers).some((value) => value != null && String(value).trim())) {
        if (r.flowSubmissionId) return { duplicate: true };
        return null;
    }
    const contactName = r.contact.customName || r.contact.whatsappName;
    const submission = await prisma.$transaction(async (db) => {
        await db.$queryRaw`SELECT id FROM campaign_recipients WHERE id = ${r.id}::uuid FOR UPDATE`;
        const prior = await db.whatsAppFlowSubmission.findUnique({
            where: { whatsappMessageId },
            select: { responseData: true },
        });
        const merged = { ...answers, ...prior?.responseData };
        return db.whatsAppFlowSubmission.upsert({
            where: { whatsappMessageId },
            create: {
                flowId: flow.id,
                userId,
                contactId: r.contactId,
                contactPhone: r.phoneNumber,
                contactName,
                whatsappMessageId,
                contextMessageId: r.flowMessageId,
                responseData: answers,
                submittedAt,
            },
            update: { responseData: merged },
        });
    });
    const result = await handleCampaignFlowSubmission({
        userId,
        contactId: r.contactId,
        contactName,
        contextMessageId: r.flowMessageId,
        messageId: message?.id,
        flowToken: token,
        flowSubmissionId: submission.id,
        responseData: submission.responseData,
        submittedAt,
    });
    if (result && !result.duplicate && liveEnabled() && r.campaign.emailAlertsEnabled) {
        await sendFlowSubmissionEmails({
            flowName: flow.name,
            ownerEmail: flow.owner.email,
            ownerName: flow.owner.name,
            contactName,
            contactPhone: r.phoneNumber,
            responseData: submission.responseData,
            submittedAt,
        }).catch(() => {});
    }
    return result;
}

async function processEvent({ payload: { message: m, status, exchange }, senderId }) {
    if (exchange)
        return linkSubmission(senderId, exchange.flowToken, exchange.data, new Date(exchange.submittedAt));
    if (m?.interactive?.nfm_reply) {
        const answers = JSON.parse(m.interactive.nfm_reply.response_json);
        const token = answers.flow_token || answers.flowToken;
        if (String(token).startsWith('cmp_'))
            return linkSubmission(
                senderId,
                token,
                answers,
                new Date(Number(m.timestamp) * 1000 || Date.now()),
                m,
            );
    }
    if (status)
        return handleCampaignStatusEvent({
            senderId,
            attemptId: status.biz_opaque_callback_data,
            messageId: status.id,
            status: status.status,
            errorMessage: status.errors?.[0]?.message,
            errorCode: status.errors?.[0]?.code?.toString(),
            timestamp: Number(status.timestamp) * 1000,
        });
    const settings = await prisma.userSettings.findFirst({
        where: { phoneNumberId: senderId },
        orderBy: { updatedAt: 'desc' },
    });
    if (!settings) return null;
    const userId = settings.id;
    const contact = await prisma.contact.findUnique({
        where: { contacts_user_id_phone_number_key: { userId, phoneNumber: m.from } },
    });
    if (!contact) return null;
    const common = { userId, contactId: contact.id, messageId: m.id, contextMessageId: m.context?.id };
    if (m.interactive?.nfm_reply) {
        const submission = await prisma.whatsAppFlowSubmission.findUnique({
            where: { whatsappMessageId: m.id },
        });
        if (!submission || submission.userId !== userId) return null;
        return handleCampaignFlowSubmission({
            ...common,
            flowSubmissionId: submission.id,
            submittedAt: submission.submittedAt,
            responseData: submission.responseData,
            flowToken: JSON.parse(m.interactive.nfm_reply.response_json).flow_token,
        });
    }
    const b = m.interactive?.button_reply;
    return handleCampaignInboundEvent({
        ...common,
        buttonText: m.button?.text || b?.title,
        buttonPayload: m.button?.payload,
        buttonId: b?.id,
        text: m.text?.body,
        messageType: b || m.button ? 'button' : 'text',
        timestamp: Number(m.timestamp) * 1000,
    });
}

export async function drainInbox() {
    const now = new Date();
    const items = await prisma.campaignInbox.findMany({
        where: { done: false, due: { lte: now } },
        orderBy: [{ createdAt: 'asc' }, { key: 'asc' }],
        take: 100,
    });
    for (const item of items) {
        const where = { key: item.key, done: false, due: { lte: now } };
        if (
            !(
                await prisma.campaignInbox.updateMany({
                    where,
                    data: { due: new Date(Date.now() + 60000), tries: { increment: 1 } },
                })
            ).count
        )
            continue;
        let error = null;
        try {
            if (!(await processEvent(item))) error = 'Unmatched';
        } catch (e) {
            error = String(e.message).slice(0, 250);
        }
        const staleUnmatched = error === 'Unmatched' && Date.now() - item.createdAt.getTime() > 120000;
        const done = !error || staleUnmatched || (error === 'Unmatched' ? item.tries >= 4 : item.tries >= 12);
        await prisma.campaignInbox.update({
            where: { key: item.key },
            data: {
                done,
                error,
                due: new Date(Date.now() + Math.min(60000, 2000 * 2 ** item.tries)),
                ...(done && !error ? { payload: {} } : {}),
            },
        });
    }
}

const realTransport = { inspect: inspectHealth, template: sendTemplateAndPersist, flow: sendFlowAndPersist };
async function claim(c, r, flow, s, health) {
    return prisma.$transaction(async (db) => {
        const now = new Date();
        const delay = c.perMessageDelayMs;
        await db.campaignGate.createMany({
            data: [{ senderId: s.phoneNumberId, availableAt: now }],
            skipDuplicates: true,
        });
        // Atomic sender gate across worker instances and concurrent campaigns.
        const gate = await db.campaignGate.updateMany({
            where: { senderId: s.phoneNumberId, availableAt: { lte: now } },
            data: { availableAt: new Date(+now + delay) },
        });
        if (!gate.count) return;
        await db.$queryRaw`SELECT id FROM campaigns WHERE id = ${c.id}::uuid FOR UPDATE`;
        const current = await db.campaign.findUnique({ where: { id: c.id } });
        if (
            !current ||
            (flow
                ? !canFollow(current)
                : current.status !== 'SENDING' || current.wave !== r.wave || current.nextRunAt > now)
        )
            return;
        const blocked = await db.campaignSuppression.findUnique({
            where: { userId_phone: { userId: c.userId, phone: r.phoneNumber } },
        });
        const where = {
            id: r.id,
            ...(flow
                ? { decision: 'INTERESTED', flowStatus: 'QUEUED', flowMessageId: null }
                : { deliveryStatus: 'PENDING', outboundMessageId: null }),
        };
        if (
            blocked ||
            !r.evidence ||
            !r.consentAt ||
            (flow && (!r.decisionAt || +now - Number(r.decisionAt) >= day))
        ) {
            const reason = blocked
                ? 'Opted out'
                : flow
                  ? 'Expired reply window or missing consent'
                  : 'Missing consent';
            await db.campaignRecipient.updateMany({
                where,
                data: flow
                    ? { flowStatus: 'SKIPPED', flowDueAt: null }
                    : { deliveryStatus: 'SKIPPED', errorMessage: reason },
            });
            await db.campaignEvent.create({
                data: {
                    campaignId: c.id,
                    recipientId: r.id,
                    eventType: flow ? 'FLOW_SKIPPED' : 'SKIPPED',
                    payload: { reason },
                },
            });
            return;
        }
        const changed = await db.campaignRecipient.updateMany({
            where,
            data: flow
                ? { flowStatus: 'SENDING', flowDueAt: null }
                : { deliveryStatus: 'SENDING', attempts: { increment: 1 }, nextAttemptAt: null },
        });
        if (!changed.count) return;
        if (!flow) {
            const more = await db.campaignRecipient.count({
                where: { campaignId: c.id, wave: r.wave, batch: r.batch, deliveryStatus: 'PENDING' },
            });
            const wait = more ? delay : Math.max(delay, c.batchDelaySec * 1000);
            await db.campaign.update({
                where: { id: c.id },
                data: {
                    senderId: s.phoneNumberId,
                    health: { ...health, batch: r.batch, wave: r.wave, remaining: health.remaining - 1 },
                    nextRunAt: new Date(+now + wait),
                },
            });
        }
        const attempt = await db.campaignAttempt.create({
            data: {
                recipientId: r.id,
                kind: flow ? 'FLOW' : 'TEMPLATE',
                senderId: s.phoneNumberId,
                number: flow ? 1 : r.attempts + 1,
                state: 'SENDING',
            },
        });
        await db.campaignEvent.create({
            data: {
                campaignId: c.id,
                recipientId: r.id,
                eventType: flow ? 'FLOW_SENDING' : 'SENDING',
                payload: { attemptId: attempt.id, wave: r.wave, batch: r.batch },
            },
        });
        return attempt;
    });
}

const canFollow = (c) =>
    c.status === 'COMPLETED' ||
    c.status === 'SENDING' ||
    (c.status === 'PAUSED' && c.pauseReason === 'Review next wave');

async function dispatch(c, r, flow, transport) {
    const settings = await prisma.userSettings.findUnique({ where: { id: c.userId } });
    if (!settings?.phoneNumberId || (c.senderId && settings.phoneNumberId !== c.senderId))
        return pause(c, 'Verify sender settings.');
    if (flow && (!r.decisionAt || Date.now() - r.decisionAt.getTime() >= day)) {
        await prisma.campaignRecipient.updateMany({
            where: { id: r.id, flowStatus: 'QUEUED' },
            data: { flowStatus: 'SKIPPED', flowDueAt: null },
        });
        return recordCampaignEvent({
            campaignId: c.id,
            recipientId: r.id,
            eventType: 'FLOW_SKIPPED',
            payload: { reason: 'Reply window expired' },
        });
    }
    const cached = c.health;
    const health =
        !flow &&
        cached?.ok &&
        cached.batch === r.batch &&
        cached.wave === r.wave &&
        cached.remaining > 0 &&
        Date.now() - Date.parse(cached.checkedAt) < 30000
            ? cached
            : await transport.inspect(c, settings, flow);
    if (!health.ok) {
        if (flow) {
            await prisma.campaignRecipient.updateMany({
                where: { id: r.id, flowStatus: 'QUEUED' },
                data: { flowDueAt: new Date(Date.now() + 60000) },
            });
            await recordCampaignEvent({
                campaignId: c.id,
                recipientId: r.id,
                eventType: 'FLOW_HELD',
                dedupeKey: 'flow-held:' + r.id,
                payload: { reason: health.reason },
            });
        }
        return pause(c, health.reason, health);
    }
    if (transport === realTransport && !liveEnabled()) return;
    let config, published;
    if (flow) {
        const rule = await prisma.campaignRule.findFirst({
            where: {
                campaignId: c.id,
                id: r.matchedRuleId || '',
                isActive: true,
                actionType: 'SEND_FLOW',
                outcomeLabel: 'INTERESTED',
            },
        });
        config = rule?.actionConfig;
        if (config?.flowId)
            published = await prisma.whatsAppFlow.findFirst({
                where: {
                    id: config.flowId,
                    userId: c.userId,
                    status: 'PUBLISHED',
                    metaFlowId: config.metaFlowId,
                },
            });
        if (
            !published?.metaFlowId ||
            (published.businessAccountId && published.businessAccountId !== settings.businessAccountId)
        ) {
            await prisma.campaignRecipient.updateMany({
                where: { id: r.id, flowStatus: 'QUEUED' },
                data: { flowStatus: 'FAILED', flowDueAt: null },
            });
            return recordCampaignEvent({
                campaignId: c.id,
                recipientId: r.id,
                eventType: 'FLOW_FAILED',
                payload: { error: 'Published Flow unavailable' },
            });
        }
    }
    const attempt = await claim(c, r, flow, settings, health);
    if (!attempt) return;
    const ids = { campaignId: c.id, recipientId: r.id };
    let accepted = false;
    const onAccepted = async ({ messageId, contact, held = false }) => {
        const at = new Date(),
            state = held ? 'HELD' : 'ACCEPTED';
        await prisma.$transaction(async (db) => {
            const saved = await db.campaignAttempt.updateMany({
                where: { id: attempt.id, state: 'SENDING', providerId: null },
                data: { state, providerId: messageId },
            });
            if (!saved.count) return;
            await db.campaignRecipient.update({
                where: { id: r.id },
                data: flow
                    ? { flowMessageId: messageId, flowStatus: state }
                    : {
                          outboundMessageId: messageId,
                          contactId: contact.id,
                          acceptedAt: at,
                          deliveryStatus: state,
                      },
            });
            await db.campaignEvent.create({
                data: {
                    ...ids,
                    eventType: (flow ? 'FLOW_' : '') + state,
                    payload: { messageId, attemptId: attempt.id },
                },
            });
        });
        accepted = true;
        if (held) await pause(c, 'Meta held a message for quality review.');
    };
    const common = {
        campaignAttemptId: attempt.id,
        userId: c.userId,
        to: r.phoneNumber,
        contactName: r.contactName,
        settings,
        onAccepted,
        extraMediaData: { campaign_id: c.id, campaign_recipient_id: r.id },
    };
    try {
        if (flow) {
            const render = (value) =>
                value ? interpolateCampaignText(value, r.variables, r.customFields) : undefined;
            await transport.flow({
                ...common,
                flowId: published.metaFlowId,
                flowName: published.name,
                flowToken: r.flowToken,
                flowCta: config.flowCta,
                screen: config.screen || published.flowJson?.screens?.[0]?.id,
                headerText: render(config.headerText),
                bodyText: render(config.bodyText),
                footerText: render(config.footerText),
            });
        } else {
            await transport.template({
                ...common,
                templateName: c.templateName,
                language: c.templateLanguage,
                templateData: c.templateSnapshot,
                variables: r.variables,
                mediaUrl: c.mediaUrl,
                mediaId: c.mediaId,
            });
        }
        if (!accepted) throw Error('Missing provider confirmation');
    } catch (e) {
        const detail = String(e.message).slice(0, 500);
        const code = String(e.details?.code || e.statusCode || 'UNKNOWN');
        const state = e.statusCode >= 400 && e.statusCode < 500 ? 'FAILED' : 'UNCONFIRMED';
        if (!accepted) {
            await prisma.$transaction(async (db) => {
                await db.campaignAttempt.updateMany({
                    where: { id: attempt.id, state: 'SENDING', providerId: null },
                    data: { state, code, detail },
                });
                await db.campaignRecipient.updateMany({
                    where: {
                        id: r.id,
                        ...(flow ? { flowStatus: 'SENDING' } : { deliveryStatus: 'SENDING' }),
                    },
                    data: flow
                        ? { flowStatus: state }
                        : {
                              deliveryStatus: state,
                              errorCode: code,
                              errorMessage: detail,
                              failedAt: state === 'FAILED' ? new Date() : null,
                              nextAttemptAt: transient.includes(code)
                                  ? new Date(Date.now() + 60000 * 2 ** r.attempts)
                                  : null,
                          },
                });
            });
        }
        await recordCampaignEvent({
            ...ids,
            eventType: accepted ? 'CHAT_SYNC_ERROR' : (flow ? 'FLOW_' : '') + state,
            payload: { code, detail, attemptId: attempt.id },
        });
        await pause(
            c,
            accepted
                ? 'Provider accepted. Check chat persistence before continuing.'
                : 'Review ' + code + ' before continuing.',
        );
    }
    await publishRealtimeCampaignUpdate({
        ...ids,
        eventType: 'ATTEMPT_UPDATED',
        timestamp: new Date().toISOString(),
    }).catch(() => {});
}

export async function processCampaignQueue(id, transport = realTransport) {
    if (transport === realTransport && !liveEnabled()) return;
    const c = await prisma.campaign.findUnique({ where: { id } });
    const now = new Date();
    if (!c) return;
    if (!c.interestOnly) return pause(c, 'Legacy campaign. Recreate with consent and both quick replies.');
    if (c.status === 'SCHEDULED' && c.scheduledAt && c.scheduledAt <= now) {
        await prisma.campaign.updateMany({
            where: { id, status: 'SCHEDULED' },
            data: { status: 'SENDING', startedAt: now },
        });
        return;
    }
    if (canFollow(c)) {
        const reply = await prisma.campaignRecipient.findFirst({
            where: { campaignId: id, flowStatus: 'QUEUED', flowDueAt: { lte: now } },
            orderBy: { flowDueAt: 'asc' },
        });
        if (reply) return dispatch(c, reply, true, transport);
    }
    if (c.status !== 'SENDING' || c.nextRunAt > now) return;
    const r = await prisma.campaignRecipient.findFirst({
        where: { campaignId: id, deliveryStatus: 'PENDING' },
        orderBy: [{ wave: 'asc' }, { sequence: 'asc' }],
    });
    if (r && r.wave === c.wave) {
        if (r.nextAttemptAt && r.nextAttemptAt > now) return;
        return dispatch(c, r, false, transport);
    }
    if (await prisma.campaignRecipient.count({ where: { campaignId: id, deliveryStatus: 'SENDING' } }))
        return;
    await prisma.campaign.updateMany({
        where: { id, status: 'SENDING', wave: c.wave },
        data: r
            ? { status: 'PAUSED', wave: r.wave, pauseReason: 'Review next wave', pausedAt: now }
            : { status: 'COMPLETED', completedAt: now },
    });
    await publishRealtimeCampaignUpdate({
        campaignId: id,
        eventType: r ? 'WAVE_REVIEW' : 'DISPATCH_FINISHED',
        timestamp: now.toISOString(),
    }).catch(() => {});
}

export async function reconcileStale() {
    const stale = await prisma.campaignAttempt.findMany({
        where: { state: 'SENDING', createdAt: { lt: new Date(Date.now() - 300000) } },
        include: { recipient: true },
        take: 100,
    });
    for (const a of stale)
        await prisma.$transaction(async (db) => {
            if (
                !(
                    await db.campaignAttempt.updateMany({
                        where: { id: a.id, state: 'SENDING' },
                        data: { state: 'UNCONFIRMED' },
                    })
                ).count
            )
                return;
            const campaignId = a.recipient.campaignId,
                recipientId = a.recipientId;
            await db.campaignRecipient.update({
                where: { id: recipientId },
                data: a.kind === 'FLOW' ? { flowStatus: 'UNCONFIRMED' } : { deliveryStatus: 'UNCONFIRMED' },
            });
            await db.campaignEvent.create({
                data: { campaignId, recipientId, eventType: 'UNCONFIRMED', payload: { attemptId: a.id } },
            });
            await db.campaign.updateMany({
                where: { id: campaignId, status: 'SENDING' },
                data: { status: 'PAUSED', pauseReason: 'Unconfirmed attempt. Reconcile before continuing.' },
            });
        });
}
let timer,
    busy = false,
    lastCleanup = 0;
export async function campaignTick() {
    if (busy) return;
    busy = true;
    try {
        await drainInbox();
        if (Date.now() - lastCleanup > 60000) {
            await reconcileStale();
            await prisma.campaignInbox.deleteMany({
                where: { done: true, createdAt: { lt: new Date(Date.now() - 7 * day) } },
            });
            lastCleanup = Date.now();
        }
        if (!liveEnabled()) return;
        const now = new Date();
        const due = await prisma.campaign.findMany({
            where: {
                OR: [
                    { status: 'SCHEDULED', scheduledAt: { lte: now } },
                    { status: 'SENDING', nextRunAt: { lte: now } },
                    {
                        OR: [
                            { status: 'COMPLETED' },
                            { status: 'SENDING' },
                            { status: 'PAUSED', pauseReason: 'Review next wave' },
                        ],
                        recipients: { some: { flowStatus: 'QUEUED', flowDueAt: { lte: now } } },
                    },
                ],
            },
            select: { id: true },
            take: 30,
            orderBy: { nextRunAt: 'asc' },
        });
        for (const c of due)
            await processCampaignQueue(c.id).catch((e) =>
                console.error('Campaign tick failed', c.id, e.message),
            );
    } finally {
        busy = false;
    }
}
export async function runCampaignBurst(id, { maxMs = 9000, maxSteps = 20, transport = realTransport } = {}) {
    if (transport === realTransport && !liveEnabled()) {
        return prisma.campaign.findUnique({ where: { id } });
    }
    const deadline = Date.now() + Math.max(1000, maxMs);
    await drainInbox().catch((e) => console.error('Campaign drainInbox failed:', e.message));

    for (let step = 0; step < maxSteps; step++) {
        await processCampaignQueue(id, transport);
        const current = await prisma.campaign.findUnique({
            where: { id },
            select: { status: true, nextRunAt: true, pauseReason: true },
        });
        if (!current) break;

        const now = Date.now();
        const dueFlow = canFollow(current)
            ? await prisma.campaignRecipient.findFirst({
                  where: { campaignId: id, flowStatus: 'QUEUED' },
                  orderBy: { flowDueAt: 'asc' },
                  select: { flowDueAt: true },
              })
            : null;

        let nextWake = null;
        if (dueFlow?.flowDueAt) nextWake = dueFlow.flowDueAt.getTime();
        if (current.status === 'SENDING') {
            const hasPending = await prisma.campaignRecipient.count({
                where: { campaignId: id, deliveryStatus: 'PENDING' },
            });
            if (hasPending) {
                const runAt = current.nextRunAt ? current.nextRunAt.getTime() : now;
                nextWake = nextWake === null ? runAt : Math.min(nextWake, runAt);
            } else if (nextWake === null) {
                // One more pass lets processCampaignQueue transition SENDING -> PAUSED (next wave) or COMPLETED
                nextWake = now;
            }
        }

        if (nextWake === null) break;
        const waitMs = nextWake - now;
        if (waitMs > 0) {
            if (now + waitMs + 500 >= deadline) break;
            await new Promise((resolve) => setTimeout(resolve, waitMs));
        } else if (Date.now() + 500 >= deadline) {
            break;
        }
    }

    return prisma.campaign.findUnique({ where: { id } });
}

export function startCampaignDispatcher() {
    if (!timer)
        timer = setInterval(
            () => campaignTick().catch((e) => console.error('Campaign worker:', e.message)),
            1000,
        );
    timer.unref();
}
export function stopCampaignDispatcher() {
    clearInterval(timer);
    timer = null;
}
