import { Router } from 'express';
import { prisma } from '@repo/db';
import { cleanPhoneNumber, extractTemplateVariables } from '../services/whatsapp-sender.service.js';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { normalizeButton, prepareAudience, placement } from '@repo/db/campaign';
import { resolveBetterAuthSession } from '../middleware/better-auth.js';
import { suppressPhone } from '../services/campaign-engine.service.js';
import {
    liveEnabled,
    inspectHealth,
    retryable,
    drainInbox,
    runCampaignBurst,
} from '../services/campaign-dispatcher.service.js';
import {
    getCampaignAnalytics,
    getCampaignSummaryStats,
    exportCampaignCsv,
} from '../services/campaign-analytics.service.js';
import { publishRealtimeCampaignUpdate } from '../services/realtime.service.js';

const router = Router();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const reportHash = (token) => createHash('sha256').update(token).digest('hex');

// A bearer link grants read-only counts. Never serialize campaign, recipient or event objects here.
router.post('/client-report', async (req, res, next) => {
    try {
        res.set('Cache-Control', 'private, no-store');
        const token = req.body?.token;
        if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return res.sendStatus(404);
        const link = await prisma.campaignReportLink.findUnique({
            where: { tokenHash: reportHash(token) },
            select: { campaignId: true, expiresAt: true },
        });
        if (!link || link.expiresAt <= new Date()) return res.sendStatus(404);
        const campaign = await prisma.campaign.findUnique({
            where: { id: link.campaignId },
            select: {
                status: true,
                wave: true,
                recipients: {
                    select: {
                        deliveryStatus: true,
                        flowStatus: true,
                        flowSubmittedAt: true,
                        firstReplyAt: true,
                    },
                },
                events: {
                    where: { eventType: 'BUTTON_CLICKED' },
                    select: { recipientId: true, payload: true },
                },
            },
        });
        if (!campaign) return res.sendStatus(404);
        const yes = new Set(),
            no = new Set();
        for (const { recipientId, payload } of campaign.events) {
            if (payload.attribution !== 'exact' || payload.templateContext === false) continue;
            const labels = [payload.buttonText, payload.buttonPayload, payload.buttonId]
                .map(normalizeButton)
                .filter(Boolean);
            if (labels.some((label) => NEGATIVE_BUTTON_LABELS.has(label))) no.add(recipientId);
            else if (labels[0] === 'interested') yes.add(recipientId);
        }
        const count = (field, ...states) =>
            campaign.recipients.filter((r) => states.includes(r[field])).length;
        const template = (...states) => count('deliveryStatus', ...states);
        const flow = (...states) => count('flowStatus', ...states);
        return res.json({
            status: campaign.status,
            wave: campaign.wave,
            updated: new Date().toISOString(),
            phones: campaign.recipients.length,
            skipped: template('SKIPPED'),
            queued: template('PENDING', 'SENDING'),
            awaiting: template('ACCEPTED', 'HELD', 'UNCONFIRMED'),
            sent: template('SENT', 'DELIVERED', 'READ'),
            delivered: template('DELIVERED', 'READ'),
            read: template('READ'),
            failed: template('FAILED'),
            replies: campaign.recipients.filter((r) => r.firstReplyAt).length,
            interested: yes.size,
            declined: no.size,
            flowsQueued: flow('QUEUED', 'SENDING'),
            flowsAwaiting: flow('ACCEPTED', 'HELD', 'UNCONFIRMED'),
            flowsSent: flow('SENT', 'DELIVERED', 'READ'),
            flowsDelivered: flow('DELIVERED', 'READ'),
            flowsRead: flow('READ'),
            flowsStopped: flow('FAILED', 'CANCELLED', 'SKIPPED'),
            submitted: campaign.recipients.filter((r) => r.flowSubmittedAt).length,
        });
    } catch (err) {
        next(err);
    }
});

router.use(async (req, res, next) => {
    try {
        const session = req.betterAuthSession || (await resolveBetterAuthSession(req));
        if (!session) return res.status(401).json({ error: 'Unauthorized' });
        req.campaignOwner = session.userId;
        next();
    } catch (err) {
        next(err);
    }
});
router.post('/:id/report-link', async (req, res, next) => {
    try {
        res.set('Cache-Control', 'private, no-store');
        const campaignId = req.params.id;
        if (
            !UUID_RE.test(campaignId) ||
            !(await prisma.campaign.findFirst({
                where: { id: campaignId, userId: req.campaignOwner },
                select: { id: true },
            }))
        )
            return res.sendStatus(404);
        if (req.body?.action === 'revoke') {
            await prisma.campaignReportLink.deleteMany({ where: { campaignId } });
            return res.json({ revoked: true });
        }
        if (req.body?.action !== 'create') return res.sendStatus(400);
        const token = randomBytes(32).toString('hex');
        const data = { tokenHash: reportHash(token), expiresAt: new Date(Date.now() + 7 * 86400000) };
        await prisma.campaignReportLink.upsert({
            where: { campaignId },
            create: { campaignId, ...data },
            update: data,
        });
        return res.json({ token, expiresAt: data.expiresAt });
    } catch (err) {
        next(err);
    }
});

function getUserId(req) {
    return req.campaignOwner;
}

function resolveRecipientVariables(row, templateData, variableMapping) {
    const components = Array.isArray(templateData?.components) ? templateData.components : [];
    const headerComp = components.find((c) => String(c.type || '').toUpperCase() === 'HEADER');
    const bodyComp = components.find((c) => String(c.type || '').toUpperCase() === 'BODY');
    const footerComp = components.find((c) => String(c.type || '').toUpperCase() === 'FOOTER');

    const map = variableMapping && typeof variableMapping === 'object' ? variableMapping : {};
    const fallbacks = map.fallbacks && typeof map.fallbacks === 'object' ? map.fallbacks : {};
    const fields = row.customFields && typeof row.customFields === 'object' ? row.customFields : {};

    const getFieldVal = (colName) => {
        if (!colName) return '';
        if (colName === '__contact_name__') return row.contactName || '';
        if (colName === '__phone_number__') return row.phoneNumber || '';
        if (colName.startsWith('__static__:')) return colName.slice('__static__:'.length);
        const direct = fields[colName];
        if (direct !== undefined && direct !== null && String(direct).trim() !== '') {
            return String(direct).trim();
        }
        const matchKey = Object.keys(fields).find((k) => k.toLowerCase() === String(colName).toLowerCase());
        if (matchKey && fields[matchKey] !== undefined && fields[matchKey] !== null) {
            return String(fields[matchKey]).trim();
        }
        return '';
    };

    const resolveSection = (sectionName, text) => {
        const nums = extractTemplateVariables(text);
        const sectionMap = map[sectionName] && typeof map[sectionName] === 'object' ? map[sectionName] : {};
        const sectionFallback =
            fallbacks[sectionName] && typeof fallbacks[sectionName] === 'object'
                ? fallbacks[sectionName]
                : {};
        const out = {};

        for (const n of nums) {
            const key = String(n);
            const prefilled = row.variables?.[sectionName]?.[key];
            if (prefilled !== undefined && prefilled !== null && String(prefilled).trim() !== '') {
                out[key] = String(prefilled).trim();
                continue;
            }
            const source = sectionMap[key];
            const val = getFieldVal(source);
            const fb = sectionFallback[key] ?? (sectionName === 'body' ? fallbacks[key] : '') ?? '';
            out[key] = val || String(fb || '').trim();
        }
        return out;
    };

    return {
        header: headerComp?.format?.toUpperCase() === 'TEXT' ? resolveSection('header', headerComp.text) : {},
        body: bodyComp?.text ? resolveSection('body', bodyComp.text) : {},
        footer: footerComp?.text ? resolveSection('footer', footerComp.text) : {},
    };
}

function normalizeRulesInput(rules) {
    if (!Array.isArray(rules)) return [];
    const validTriggers = new Set(['BUTTON_CLICK', 'KEYWORD', 'ANY_REPLY']);
    const validActions = new Set(['SEND_FLOW', 'SEND_TEXT', 'SEND_TEMPLATE', 'NO_ACTION']);
    const validOutcomes = new Set([
        'NO_REPLY',
        'REPLIED_OTHER',
        'NOT_INTERESTED',
        'INTERESTED',
        'FLOW_SENT',
        'FORM_SUBMITTED',
    ]);

    return rules
        .filter((r) => r && typeof r === 'object')
        .map((r, idx) => {
            const triggerType = validTriggers.has(String(r.triggerType || '').toUpperCase())
                ? String(r.triggerType).toUpperCase()
                : 'BUTTON_CLICK';
            const actionType = validActions.has(String(r.actionType || '').toUpperCase())
                ? String(r.actionType).toUpperCase()
                : 'NO_ACTION';
            const outcomeLabel = validOutcomes.has(String(r.outcomeLabel || '').toUpperCase())
                ? String(r.outcomeLabel).toUpperCase()
                : 'REPLIED_OTHER';
            return {
                priority: Number.isInteger(r.priority) ? r.priority : idx,
                name: r.name ? String(r.name).trim().slice(0, 120) : null,
                triggerType,
                triggerValue:
                    r.triggerValue !== undefined && r.triggerValue !== null
                        ? String(r.triggerValue).trim()
                        : null,
                outcomeLabel,
                actionType,
                actionConfig: r.actionConfig && typeof r.actionConfig === 'object' ? r.actionConfig : {},
                isActive: r.isActive !== false,
            };
        });
}

function normalizeRecipientsInput(recipients, templateSnapshot, variableMapping) {
    if (!Array.isArray(recipients)) return { valid: [], invalid: [] };
    const seen = new Set();
    const valid = [];
    const invalid = [];

    for (const raw of recipients) {
        const phoneRaw = raw?.phoneNumber || raw?.phone_number || raw?.phone || '';
        const phoneNumber = cleanPhoneNumber(phoneRaw);
        if (!/^\d{7,15}$/.test(phoneNumber)) {
            invalid.push({ phone: phoneRaw, reason: 'Invalid phone number' });
            continue;
        }
        if (seen.has(phoneNumber)) {
            continue;
        }
        seen.add(phoneNumber);

        const customFields =
            raw?.customFields && typeof raw.customFields === 'object' ? raw.customFields : {};
        const contactName =
            raw?.contactName ||
            raw?.name ||
            customFields.parent_name ||
            customFields.student_name ||
            customFields.name ||
            null;
        const variables = resolveRecipientVariables(
            {
                phoneNumber,
                contactName: contactName ? String(contactName).trim() : null,
                customFields,
                variables: raw?.variables,
            },
            templateSnapshot,
            variableMapping,
        );

        valid.push({
            phoneNumber,
            links: raw.links,
            shared: raw.shared,
            excluded: raw.excluded,
            evidence: String(raw.evidence || '')
                .trim()
                .slice(0, 300),
            confirmed: raw.confirmed === true,
            contactName: contactName ? String(contactName).trim().slice(0, 160) : null,
            variables,
            customFields,
        });
    }

    return { valid, invalid };
}

const NEGATIVE_BUTTON_LABELS = new Set(['not interested', 'not now', 'no', 'stop', 'unsubscribe']);

async function validateFlow(userId, rules, strict, template) {
    if (!strict) return null;
    const active = rules.filter((r) => r.isActive);
    const buttons = template.components?.find((c) => c.type === 'BUTTONS')?.buttons || [];
    const hasInterestedBtn = buttons.some(
        (b) => b.type === 'QUICK_REPLY' && normalizeButton(b.text) === 'interested',
    );
    const hasNegativeBtn = buttons.some(
        (b) => b.type === 'QUICK_REPLY' && NEGATIVE_BUTTON_LABELS.has(normalizeButton(b.text)),
    );
    if (!hasInterestedBtn || !hasNegativeBtn) {
        return 'Choose a template with Interested and a decline quick reply (e.g. Not Interested or Not Now).';
    }
    const positive = active.find(
        (r) =>
            r.triggerType === 'BUTTON_CLICK' &&
            normalizeButton(r.triggerValue) === 'interested' &&
            r.outcomeLabel === 'INTERESTED' &&
            r.actionType === 'SEND_FLOW',
    );
    const negative = active.find(
        (r) =>
            r.triggerType === 'BUTTON_CLICK' &&
            NEGATIVE_BUTTON_LABELS.has(normalizeButton(r.triggerValue)) &&
            r.outcomeLabel === 'NOT_INTERESTED' &&
            r.actionType === 'NO_ACTION',
    );
    if (active.length !== 2 || !positive || !negative || !UUID_RE.test(positive.actionConfig?.flowId))
        return 'Select a published Flow for Interested. The decline button must be tracking only.';
    const flow = await prisma.whatsAppFlow.findFirst({
        where: { id: positive.actionConfig.flowId, userId, status: 'PUBLISHED', metaFlowId: { not: null } },
    });
    if (!flow) return 'Choose a published Flow belonging to this account.';
    positive.actionConfig = { ...positive.actionConfig, metaFlowId: flow.metaFlowId, flowName: flow.name };
    return null;
}

// GET /api/campaigns — List user's campaigns with summary funnel stats
router.get('/', async (req, res, next) => {
    try {
        const userId = getUserId(req, res);
        if (!userId) return;

        const statusFilter = req.query.status ? String(req.query.status).toUpperCase() : null;
        const search = req.query.search ? String(req.query.search).trim() : null;

        const where = { userId };
        if (statusFilter && statusFilter !== 'ALL') {
            where.status = statusFilter;
        }
        if (search) {
            where.OR = [
                { name: { contains: search, mode: 'insensitive' } },
                { templateName: { contains: search, mode: 'insensitive' } },
            ];
        }

        const campaigns = await prisma.campaign.findMany({
            where,
            include: {
                rules: { orderBy: { priority: 'asc' } },
            },
            orderBy: { createdAt: 'desc' },
        });

        const statsMap = await getCampaignSummaryStats(campaigns.map((c) => c.id));
        const data = campaigns.map((c) => ({
            ...c,
            stats: statsMap.get(c.id),
        }));

        res.json({ success: true, data });
    } catch (error) {
        next(error);
    }
});

// POST /api/campaigns — Create a campaign (DRAFT or launch immediately)
router.post('/preflight', async (req, res, next) => {
    try {
        if (!Array.isArray(req.body?.phones)) return res.sendStatus(400);
        const rows = await prisma.campaignSuppression.findMany({
            where: { userId: req.campaignOwner, phone: { in: req.body.phones } },
            select: { phone: true },
        });
        res.json({ blocked: rows.map((r) => r.phone), live: liveEnabled() });
    } catch (e) {
        next(e);
    }
});
router.post('/', async (req, res, next) => {
    try {
        const userId = getUserId(req, res);
        if (!userId) return;

        if (req.body?.requestId && !UUID_RE.test(req.body.requestId)) return res.sendStatus(400);
        const requestKey = req.body?.requestId ? userId + ':' + req.body.requestId : null;
        const existing = () =>
            prisma.campaign.findUnique({ where: { requestKey }, select: { id: true, status: true } });
        if (requestKey) {
            const data = await existing();
            if (data) return res.json({ existing: true, success: true, data });
        }
        const {
            name,
            description = null,
            templateName,
            templateLanguage = 'en_US',
            templateCategory = null,
            templateSnapshot,
            variableMapping = {},
            mediaUrl = null,
            mediaId = null,
            batchSize = 5,
            batchDelaySec = 60,
            perMessageDelayMs = 2000,
            followUpDelayHours = 24,
            webhookUrl = null,
            webhookSecret = null,
            pushAlertsEnabled = false,
            emailAlertsEnabled = false,
            scheduledAt = null,
            launchNow = false,
            rules = [],
            recipients = [],
        } = req.body || {};

        if (!name || !String(name).trim()) {
            return res.status(400).json({ error: 'Campaign name is required.' });
        }
        if (!templateName || !templateSnapshot || typeof templateSnapshot !== 'object') {
            return res.status(400).json({ error: 'A valid approved WhatsApp template is required.' });
        }

        if (webhookUrl && !/^https?:\/\//i.test(String(webhookUrl).trim())) {
            return res.status(400).json({ error: 'Webhook URL must start with http:// or https://.' });
        }

        const normalizedRules = normalizeRulesInput(rules);
        const interestOnly = true;
        if (templateSnapshot.name !== templateName || !Array.isArray(templateSnapshot.components))
            return res.status(400).json({ error: 'Template mismatch.' });
        const issue = await validateFlow(userId, normalizedRules, interestOnly, templateSnapshot);
        if (issue) return res.status(400).json({ error: issue });
        const audience = prepareAudience(Array.isArray(recipients) ? recipients : []);
        const { valid: validRecipients, invalid: invalidRecipients } = normalizeRecipientsInput(
            audience.people,
            templateSnapshot,
            variableMapping,
        );

        if (audience.invalid || invalidRecipients.length)
            return res.status(400).json({ error: 'Resolve invalid numbers before saving.' });

        if (validRecipients.length === 0) {
            return res.status(400).json({ error: 'Add at least one valid recipient before launching.' });
        }

        if (scheduledAt && new Date(scheduledAt) <= new Date())
            return res.status(400).json({ error: 'Schedule must be in the future.' });
        const parsedSchedule = scheduledAt ? new Date(scheduledAt) : null;
        if (parsedSchedule && Number.isNaN(parsedSchedule.getTime())) {
            return res.status(400).json({ error: 'Invalid scheduledAt date.' });
        }

        let initialStatus = 'DRAFT';
        if (parsedSchedule && parsedSchedule > new Date()) {
            initialStatus = 'SCHEDULED';
        } else if (launchNow) {
            initialStatus = 'SENDING';
        }

        if (initialStatus !== 'DRAFT' && (!liveEnabled() || req.body.confirmWave !== 1))
            return res
                .status(409)
                .json({ error: 'Live dispatch disabled or wave not confirmed. Save a draft.' });
        const blocked = new Set(
            (await prisma.campaignSuppression.findMany({ where: { userId } })).map((x) => x.phone),
        );
        const size = Math.max(1, Math.min(100, Math.floor(Number(batchSize) || 5)));
        const rows = [],
            links = [];
        let eligible = 0;
        for (const r of validRecipients) {
            const id = randomUUID();
            const reason = r.excluded
                ? 'Excluded by source'
                : blocked.has(r.phoneNumber)
                  ? 'Opted out'
                  : !r.evidence
                    ? 'Missing consent evidence'
                    : r.shared && !r.confirmed
                      ? 'Shared number needs review'
                      : null;
            if (
                !reason &&
                r.shared &&
                normalizedRules.some((rule) =>
                    ['bodyText', 'headerText', 'footerText'].some((k) =>
                        /\{\{\s*(?:student|parent|contact|name)/i.test(rule.actionConfig[k] || ''),
                    ),
                )
            )
                return res.status(400).json({ error: 'Use a generic Flow for shared phones.' });
            if (
                !reason &&
                Object.values(r.variables).some((group) => Object.values(group).some((value) => !value))
            )
                return res
                    .status(400)
                    .json({ error: 'Missing template values. Supply neutral fallbacks for shared numbers.' });
            rows.push({
                id,
                phoneNumber: r.phoneNumber,
                contactName: r.contactName,
                variables: r.variables,
                customFields: r.customFields,
                evidence: r.evidence || null,
                consentAt: r.evidence ? new Date() : null,
                deliveryStatus: reason ? 'SKIPPED' : 'PENDING',
                errorMessage: reason,
                ...(reason ? { wave: 0, batch: 0, sequence: 0 } : placement(eligible++, size)),
            });
            for (const link of r.links) links.push({ ...link, recipientId: id });
        }
        if (initialStatus !== 'DRAFT' && !eligible)
            return res.status(400).json({ error: 'No eligible recipients.' });
        const liveSettings =
            initialStatus === 'DRAFT'
                ? null
                : await prisma.userSettings.findUnique({ where: { id: userId } });
        if (initialStatus !== 'DRAFT' && !liveSettings?.phoneNumberId)
            return res.status(409).json({ error: 'Configure the sender first.' });
        const campaign = await prisma
            .$transaction(
                async (db) => {
                    const created = await db.campaign.create({
                        data: {
                            userId,
                            name: String(name).trim().slice(0, 120),
                            description: description ? String(description).trim().slice(0, 1000) : null,
                            status: initialStatus,
                            requestKey,
                            senderId: liveSettings?.phoneNumberId,
                            interestOnly,
                            purpose: String(templateCategory || 'marketing'),
                            templateName: String(templateName).trim(),
                            templateLanguage: String(templateLanguage || 'en_US').slice(0, 32),
                            templateCategory: templateCategory ? String(templateCategory).slice(0, 32) : null,
                            templateSnapshot,
                            variableMapping:
                                variableMapping && typeof variableMapping === 'object' ? variableMapping : {},
                            mediaUrl: mediaUrl ? String(mediaUrl).trim() : null,
                            mediaId: mediaId ? String(mediaId).trim() : null,
                            batchSize: size,
                            batchDelaySec: Math.max(0, Math.min(300, Number(batchDelaySec) || 3)),
                            perMessageDelayMs: Math.max(
                                100,
                                Math.min(10000, Number(perMessageDelayMs) || 350),
                            ),
                            followUpDelayHours: Math.max(1, Math.min(168, Number(followUpDelayHours) || 24)),
                            webhookUrl: webhookUrl ? String(webhookUrl).trim() : null,
                            webhookSecret: webhookSecret ? String(webhookSecret).trim() : null,
                            pushAlertsEnabled: Boolean(pushAlertsEnabled),
                            emailAlertsEnabled: Boolean(emailAlertsEnabled),
                            scheduledAt: parsedSchedule,
                            startedAt: initialStatus === 'SENDING' ? new Date() : null,
                            rules: {
                                create: normalizedRules,
                            },
                        },
                        include: {
                            rules: { orderBy: { priority: 'asc' } },
                        },
                    });

                    await db.campaignRecipient.createMany({
                        data: rows.map((r) => ({ ...r, campaignId: created.id })),
                    });
                    if (links.length) await db.campaignStudentLink.createMany({ data: links });
                    return created;
                },
                { timeout: 30000 },
            )
            .catch(async (error) => {
                if (requestKey && error.code === 'P2002' && (await existing())) return null;
                throw error;
            });
        if (!campaign) return res.json({ existing: true, success: true, data: await existing() });

        let latestCampaign = campaign;
        if (initialStatus === 'SENDING') {
            try {
                const afterBurst = await runCampaignBurst(campaign.id, { maxMs: 9000 });
                if (afterBurst) {
                    latestCampaign = { ...campaign, ...afterBurst };
                }
            } catch (dispatchErr) {
                console.error(
                    '[Campaign POST] Initial dispatch failed:',
                    dispatchErr?.message || dispatchErr,
                );
            }
        }

        const statsMap = await getCampaignSummaryStats([campaign.id]);
        res.status(201).json({
            success: true,
            data: {
                ...latestCampaign,
                stats: statsMap.get(campaign.id),
                recipientsSummary: {
                    imported: validRecipients.length,
                    skippedInvalid: invalidRecipients.length,
                    eligible,
                    held: rows.length - eligible,
                    shared: audience.shared,
                },
            },
        });
    } catch (error) {
        next(error);
    }
});

// GET /api/campaigns/:id — Campaign details + rules
router.get('/:id', async (req, res, next) => {
    try {
        const userId = getUserId(req, res);
        if (!userId) return;
        const { id } = req.params;
        if (!UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid campaign ID' });

        const campaign = await prisma.campaign.findFirst({
            where: { id, userId },
            include: {
                rules: { orderBy: { priority: 'asc' } },
            },
        });
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

        const statsMap = await getCampaignSummaryStats([id]);
        res.json({ success: true, data: { ...campaign, stats: statsMap.get(id) } });
    } catch (error) {
        next(error);
    }
});

// GET /api/campaigns/:id/analytics — Full funnel, outcome buckets, rates, timing, timeline
router.get('/:id/analytics', async (req, res, next) => {
    try {
        const userId = getUserId(req, res);
        if (!userId) return;
        const { id } = req.params;
        if (!UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid campaign ID' });

        const analytics = await getCampaignAnalytics(userId, id);
        if (analytics) analytics.campaign.live = liveEnabled();
        if (!analytics) return res.status(404).json({ error: 'Campaign not found' });

        res.json({ success: true, data: analytics });
    } catch (error) {
        next(error);
    }
});

// GET /api/campaigns/:id/recipients — Paginated recipients + flow submission answers
router.get('/:id/recipients', async (req, res, next) => {
    try {
        const userId = getUserId(req, res);
        if (!userId) return;
        const { id } = req.params;
        if (!UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid campaign ID' });

        const campaign = await prisma.campaign.findFirst({
            where: { id, userId },
            select: { id: true, followUpDelayHours: true },
        });
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

        const filter = String(req.query.filter || 'ALL').toUpperCase();
        const search = req.query.search ? String(req.query.search).trim() : '';
        const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
        const pageSize = Math.min(
            100,
            Math.max(10, Number.parseInt(String(req.query.pageSize || '25'), 10) || 25),
        );

        const where = { campaignId: id };
        const dropoffCutoff = new Date(
            Date.now() - Math.max(1, campaign.followUpDelayHours || 24) * 60 * 60 * 1000,
        );

        switch (filter) {
            case 'SUBMITTED':
            case 'FORM_SUBMITTED':
                where.outcome = 'FORM_SUBMITTED';
                break;
            case 'INTERESTED_PENDING':
                where.outcome = { in: ['INTERESTED', 'FLOW_SENT'] };
                break;
            case 'INTERESTED_WARM':
                where.outcome = { in: ['INTERESTED', 'FLOW_SENT'] };
                where.OR = [
                    { flowSentAt: { gte: dropoffCutoff } },
                    { flowSentAt: null, buttonClickedAt: { gte: dropoffCutoff } },
                ];
                break;
            case 'INTERESTED_DROPPED':
                where.outcome = { in: ['INTERESTED', 'FLOW_SENT'] };
                where.OR = [
                    { flowSentAt: { lt: dropoffCutoff } },
                    { flowSentAt: null, buttonClickedAt: { lt: dropoffCutoff } },
                ];
                break;
            case 'NOT_INTERESTED':
                where.outcome = 'NOT_INTERESTED';
                break;
            case 'REPLIED_OTHER':
                where.outcome = 'REPLIED_OTHER';
                break;
            case 'NO_REPLY':
                where.outcome = 'NO_REPLY';
                where.deliveryStatus = { in: ['SENT', 'DELIVERED', 'READ'] };
                break;
            case 'ACCEPTED':
            case 'UNCONFIRMED':
            case 'SKIPPED':
            case 'HELD':
                where.deliveryStatus = filter;
                break;
            case 'FAILED':
                where.deliveryStatus = 'FAILED';
                break;
            case 'PENDING':
                where.deliveryStatus = { in: ['PENDING', 'SENDING'] };
                break;
            default:
                break;
        }

        if (search) {
            const searchClause = [
                { links: { some: { studentId: { contains: search, mode: 'insensitive' } } } },
                { phoneNumber: { contains: search, mode: 'insensitive' } },
                { contactName: { contains: search, mode: 'insensitive' } },
                { clickedButton: { contains: search, mode: 'insensitive' } },
                { lastReplyText: { contains: search, mode: 'insensitive' } },
            ];
            if (where.OR) {
                where.AND = [{ OR: where.OR }, { OR: searchClause }];
                delete where.OR;
            } else {
                where.OR = searchClause;
            }
        }

        const [total, recipients] = await Promise.all([
            prisma.campaignRecipient.count({ where }),
            prisma.campaignRecipient.findMany({
                where,
                include: {
                    links: true,
                    history: true,
                    flowSubmission: {
                        select: {
                            id: true,
                            responseData: true,
                            submittedAt: true,
                        },
                    },
                },
                orderBy: [
                    { flowSubmittedAt: { sort: 'desc', nulls: 'last' } },
                    { buttonClickedAt: { sort: 'desc', nulls: 'last' } },
                    { sentAt: { sort: 'desc', nulls: 'last' } },
                    { createdAt: 'asc' },
                    { sequence: 'asc' },
                    { id: 'asc' },
                ],
                skip: (page - 1) * pageSize,
                take: pageSize,
            }),
        ]);

        res.json({
            success: true,
            data: {
                recipients,
                pagination: {
                    page,
                    pageSize,
                    total,
                    totalPages: Math.max(1, Math.ceil(total / pageSize)),
                },
            },
        });
    } catch (error) {
        next(error);
    }
});

// GET /api/campaigns/:id/recipients/:recipientId/events — Per-lead audit timeline
router.get('/:id/recipients/:recipientId/events', async (req, res, next) => {
    try {
        const userId = getUserId(req, res);
        if (!userId) return;
        const { id, recipientId } = req.params;
        if (!UUID_RE.test(id) || !UUID_RE.test(recipientId)) {
            return res.status(400).json({ error: 'Invalid campaign or recipient ID' });
        }

        const recipient = await prisma.campaignRecipient.findFirst({
            where: { id: recipientId, campaignId: id, campaign: { userId } },
            include: {
                flowSubmission: { select: { id: true, responseData: true, submittedAt: true } },
                links: true,
                history: true,
                events: { orderBy: { occurredAt: 'asc' } },
            },
        });
        if (!recipient) return res.status(404).json({ error: 'Recipient not found' });

        res.json({ success: true, data: recipient });
    } catch (error) {
        next(error);
    }
});

// POST /api/campaigns/:id/launch — Start or resume dispatching a campaign
// Only a reviewed wave may transition into the worker queue.
router.post('/:id/launch', async (req, res, next) => {
    try {
        const userId = getUserId(req, res);
        if (!userId) return;
        if (!liveEnabled()) return res.status(409).json({ error: 'Live campaign dispatch is disabled.' });
        const campaign = await prisma.campaign.findFirst({
            where: { id: req.params.id, userId },
            include: { rules: true },
        });
        if (!campaign) return res.sendStatus(404);
        if (!campaign.interestOnly)
            return res
                .status(409)
                .json({ error: 'Recreate this legacy campaign with verified consent and a published Flow.' });
        if (!['DRAFT', 'PAUSED'].includes(campaign.status) || req.body?.confirmWave !== campaign.wave) {
            return res.status(409).json({ error: 'Refresh and confirm the current wave first.' });
        }
        const issue = await validateFlow(
            userId,
            campaign.rules,
            campaign.interestOnly,
            campaign.templateSnapshot,
        );
        if (issue) return res.status(400).json({ error: issue });
        const settings = await prisma.userSettings.findUnique({ where: { id: userId } });
        await drainInbox().catch((e) => console.error('[Campaign Launch] drainInbox failed:', e.message));
        const health = await inspectHealth(campaign, settings);
        if (!health.ok) return res.status(409).json({ error: health.reason });
        const pending = await prisma.campaignRecipient.count({
            where: {
                campaignId: campaign.id,
                wave: campaign.wave,
                deliveryStatus: 'PENDING',
                evidence: { not: null },
            },
        });
        if (!pending && campaign.status === 'DRAFT')
            return res.status(409).json({ error: 'No verified phone in this wave.' });
        const changed = await prisma.campaign.updateMany({
            where: {
                id: campaign.id,
                status: campaign.status,
                wave: campaign.wave,
                updatedAt: campaign.updatedAt,
            },
            data: {
                status: 'SENDING',
                health,
                senderId: settings.phoneNumberId,
                startedAt: campaign.startedAt || new Date(),
                pausedAt: null,
                pauseReason: null,
            },
        });
        if (!changed.count) return res.sendStatus(409);
        const afterBurst = await runCampaignBurst(campaign.id, { maxMs: 9000 }).catch((e) => {
            console.error('[Campaign Launch] dispatch failed:', e.message);
            return null;
        });
        res.json({
            success: true,
            pending,
            status: afterBurst?.status || 'SENDING',
            pauseReason: afterBurst?.pauseReason || null,
            health: afterBurst?.health || health,
        });
    } catch (err) {
        next(err);
    }
});

// POST /api/campaigns/:id/dispatch — Advance pending template/flow queue on serverless deployments
router.post('/:id/dispatch', async (req, res, next) => {
    try {
        const userId = getUserId(req, res);
        if (!userId) return;
        const { id } = req.params;
        if (!UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid campaign ID' });
        if (!liveEnabled()) return res.status(409).json({ error: 'Live campaign dispatch is disabled.' });

        const campaign = await prisma.campaign.findFirst({ where: { id, userId }, select: { id: true } });
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

        const updated = await runCampaignBurst(id, { maxMs: 8000 });
        const [pending, queuedFlows] = await Promise.all([
            prisma.campaignRecipient.count({ where: { campaignId: id, deliveryStatus: 'PENDING' } }),
            prisma.campaignRecipient.count({ where: { campaignId: id, flowStatus: 'QUEUED' } }),
        ]);

        res.json({
            success: true,
            status: updated?.status || null,
            pauseReason: updated?.pauseReason || null,
            health: updated?.health || null,
            nextRunAt: updated?.nextRunAt || null,
            pending,
            queuedFlows,
        });
    } catch (err) {
        next(err);
    }
});

router.post('/:id/recipients/:recipientId/suppress', async (req, res, next) => {
    try {
        const userId = getUserId(req, res);
        if (!userId) return;
        const r = await prisma.campaignRecipient.findFirst({
            where: { id: req.params.recipientId, campaignId: req.params.id, campaign: { userId } },
        });
        if (!r) return res.sendStatus(404);
        await suppressPhone(userId, r.phoneNumber, 'Manual opt-out');
        res.json({ success: true });
    } catch (e) {
        next(e);
    }
});

// POST /api/campaigns/:id/pause — Pause an active campaign
router.post('/:id/pause', async (req, res, next) => {
    try {
        const userId = getUserId(req, res);
        if (!userId) return;
        const { id } = req.params;
        if (!UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid campaign ID' });

        const campaign = await prisma.campaign.findFirst({ where: { id, userId }, select: { id: true } });
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

        const now = new Date();
        const updated = await prisma.campaign.updateMany({
            where: { id, userId, status: { in: ['SENDING', 'SCHEDULED'] } },
            data: { status: 'PAUSED', pausedAt: now, pauseReason: 'Paused by operator' },
        });

        if (!updated.count) return res.status(409).json({ error: 'Campaign is no longer running.' });
        await publishRealtimeCampaignUpdate({
            campaignId: id,
            eventType: 'CAMPAIGN_PAUSED',
            timestamp: now.toISOString(),
        }).catch(() => {});

        res.json({ success: true, data: updated });
    } catch (error) {
        next(error);
    }
});

// Only confirmed transient rejections may be reviewed for retry. Never dispatch from this request.
router.post('/:id/retry-failed', async (req, res, next) => {
    try {
        const userId = getUserId(req, res);
        if (!userId) return;
        const id = req.params.id;
        const count = await prisma.$transaction(async (db) => {
            if (
                !(await db.campaign.findFirst({
                    where: { id, userId, status: { in: ['COMPLETED', 'PAUSED'] } },
                }))
            )
                return 0;
            const first = await db.campaignRecipient.findFirst({
                where: { campaignId: id, ...retryable },
                orderBy: { wave: 'asc' },
            });
            if (!first) return 0;
            const reset = await db.campaignRecipient.updateMany({
                where: { campaignId: id, wave: first.wave, ...retryable },
                data: { deliveryStatus: 'PENDING', failedAt: null, errorMessage: null, errorCode: null },
            });
            await db.campaign.update({
                where: { id },
                data: {
                    status: 'PAUSED',
                    wave: first.wave,
                    completedAt: null,
                    pauseReason: 'Retry ready for review',
                },
            });
            return reset.count;
        });
        if (!count)
            return res.status(409).json({
                error: 'No confirmed temporary rejections available. Pause first or review the failure details.',
            });
        res.json({ success: true, requeued: count });
    } catch (err) {
        next(err);
    }
});

// GET /api/campaigns/:id/export — Download joined CSV report (recipients + enquiry form answers)
router.get('/:id/export', async (req, res, next) => {
    try {
        const userId = getUserId(req, res);
        if (!userId) return;
        const { id } = req.params;
        if (!UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid campaign ID' });

        const exported = await exportCampaignCsv(userId, id, {
            students: req.query.view === 'students',
            outcome: req.query.outcome ? String(req.query.outcome).toUpperCase() : null,
            deliveryStatus: req.query.deliveryStatus ? String(req.query.deliveryStatus).toUpperCase() : null,
        });
        if (!exported) return res.status(404).json({ error: 'Campaign not found' });

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
        res.send(exported.csv);
    } catch (error) {
        next(error);
    }
});

// DELETE /api/campaigns/:id — Delete a campaign and cascade recipients/events
router.delete('/:id', async (req, res, next) => {
    try {
        const userId = getUserId(req, res);
        if (!userId) return;
        const { id } = req.params;
        if (!UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid campaign ID' });

        const existing = await prisma.campaign.findFirst({ where: { id, userId }, select: { id: true } });
        if (!existing) return res.status(404).json({ error: 'Campaign not found' });

        const deleted = await prisma.campaign.deleteMany({
            where: { id, userId, status: { in: ['DRAFT', 'CANCELLED', 'SCHEDULED'] }, startedAt: null },
        });
        if (!deleted.count)
            return res
                .status(409)
                .json({ error: 'Campaigns with dispatch history are retained for tracking.' });
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

export default router;
