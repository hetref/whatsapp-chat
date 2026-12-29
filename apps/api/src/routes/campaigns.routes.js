import { Router } from 'express';
import { prisma } from '@repo/db';
import {
    cleanPhoneNumber,
    extractTemplateVariables,
} from '../services/whatsapp-sender.service.js';
import {
    handleCampaignFlowSubmission,
    handleCampaignInboundEvent,
    handleCampaignStatusEvent,
} from '../services/campaign-engine.service.js';
import {
    processCampaignQueue,
    triggerCampaignDispatch,
} from '../services/campaign-dispatcher.service.js';
import {
    exportCampaignCsv,
    getCampaignAnalytics,
    getCampaignSummaryStats,
} from '../services/campaign-analytics.service.js';
import { publishRealtimeCampaignUpdate } from '../services/realtime.service.js';

const router = Router();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getUserId(req, res) {
    const userId = req.headers['x-user-id'] || req.query.userId || req.body?.userId;
    if (!userId || typeof userId !== 'string') {
        res.status(401).json({ error: 'Unauthorized: missing user identity' });
        return null;
    }
    return userId;
}

function isLoopbackRequest(req) {
    const ip = String(req.ip || req.socket?.remoteAddress || '');
    return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function authorizeInternalEvent(req, res) {
    const secret = process.env.CAMPAIGN_INTERNAL_SECRET || process.env.CRON_SECRET || '';
    const provided = req.headers['x-internal-secret'];
    if (secret) {
        if (provided !== secret) {
            res.status(403).json({ error: 'Forbidden' });
            return false;
        }
        return true;
    }
    // Allow internal localhost calls in dev when no explicit secret is configured
    if (isLoopbackRequest(req) || process.env.NODE_ENV !== 'production') {
        return true;
    }
    res.status(403).json({ error: 'Forbidden: CAMPAIGN_INTERNAL_SECRET not configured' });
    return false;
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
        const sectionFallback = fallbacks[sectionName] && typeof fallbacks[sectionName] === 'object' ? fallbacks[sectionName] : {};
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
    const validOutcomes = new Set(['NO_REPLY', 'REPLIED_OTHER', 'NOT_INTERESTED', 'INTERESTED', 'FLOW_SENT', 'FORM_SUBMITTED']);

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
                triggerValue: r.triggerValue !== undefined && r.triggerValue !== null ? String(r.triggerValue).trim() : null,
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

        const customFields = raw?.customFields && typeof raw.customFields === 'object'
            ? raw.customFields
            : {};
        const contactName = (
            raw?.contactName ||
            raw?.name ||
            customFields.parent_name ||
            customFields.student_name ||
            customFields.name ||
            null
        );
        const variables = resolveRecipientVariables(
            {
                phoneNumber,
                contactName: contactName ? String(contactName).trim() : null,
                customFields,
                variables: raw?.variables,
            },
            templateSnapshot,
            variableMapping
        );

        valid.push({
            phoneNumber,
            contactName: contactName ? String(contactName).trim().slice(0, 160) : null,
            variables,
            customFields,
        });
    }

    return { valid, invalid };
}

/**
 * Internal bridge endpoint called by Next.js webhook routes so all 3 webhook URLs
 * feed into the single canonical Campaign Engine.
 */
router.post('/internal/event', async (req, res) => {
    if (!authorizeInternalEvent(req, res)) return;
    try {
        const { type, payload } = req.body || {};
        if (!type || !payload || typeof payload !== 'object') {
            return res.status(400).json({ error: 'Missing type or payload' });
        }

        let result = null;
        if (type === 'status') {
            result = await handleCampaignStatusEvent(payload);
        } else if (type === 'inbound') {
            result = await handleCampaignInboundEvent(payload);
        } else if (type === 'flow_submission') {
            result = await handleCampaignFlowSubmission(payload);
        } else {
            return res.status(400).json({ error: `Unknown campaign event type: ${type}` });
        }

        return res.json({ success: true, result });
    } catch (error) {
        console.error('[Campaign Internal Event] Error:', error);
        return res.status(500).json({ error: error?.message || 'Internal error' });
    }
});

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
router.post('/', async (req, res, next) => {
    try {
        const userId = getUserId(req, res);
        if (!userId) return;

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
            batchSize = 10,
            batchDelaySec = 3,
            perMessageDelayMs = 350,
            followUpDelayHours = 24,
            webhookUrl = null,
            webhookSecret = null,
            pushAlertsEnabled = true,
            emailAlertsEnabled = true,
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
        const { valid: validRecipients, invalid: invalidRecipients } = normalizeRecipientsInput(
            recipients,
            templateSnapshot,
            variableMapping
        );

        if (launchNow && validRecipients.length === 0) {
            return res.status(400).json({ error: 'Add at least one valid recipient before launching.' });
        }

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

        const campaign = await prisma.campaign.create({
            data: {
                userId,
                name: String(name).trim().slice(0, 120),
                description: description ? String(description).trim().slice(0, 1000) : null,
                status: initialStatus,
                templateName: String(templateName).trim(),
                templateLanguage: String(templateLanguage || 'en_US').slice(0, 32),
                templateCategory: templateCategory ? String(templateCategory).slice(0, 32) : null,
                templateSnapshot,
                variableMapping: variableMapping && typeof variableMapping === 'object' ? variableMapping : {},
                mediaUrl: mediaUrl ? String(mediaUrl).trim() : null,
                mediaId: mediaId ? String(mediaId).trim() : null,
                batchSize: Math.max(1, Math.min(100, Number(batchSize) || 10)),
                batchDelaySec: Math.max(0, Math.min(300, Number(batchDelaySec) || 3)),
                perMessageDelayMs: Math.max(100, Math.min(10000, Number(perMessageDelayMs) || 350)),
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

        if (validRecipients.length > 0) {
            await prisma.campaignRecipient.createMany({
                data: validRecipients.map((r) => ({
                    campaignId: campaign.id,
                    phoneNumber: r.phoneNumber,
                    contactName: r.contactName,
                    variables: r.variables,
                    customFields: r.customFields,
                    deliveryStatus: 'PENDING',
                    outcome: 'NO_REPLY',
                })),
                skipDuplicates: true,
            });
        }

        if (initialStatus === 'SENDING') {
            if (process.env.VERCEL) {
                await processCampaignQueue(campaign.id);
            } else {
                triggerCampaignDispatch(campaign.id);
            }
        }

        const statsMap = await getCampaignSummaryStats([campaign.id]);
        res.status(201).json({
            success: true,
            data: {
                ...campaign,
                stats: statsMap.get(campaign.id),
                recipientsSummary: {
                    imported: validRecipients.length,
                    skippedInvalid: invalidRecipients.length,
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
        const pageSize = Math.min(100, Math.max(10, Number.parseInt(String(req.query.pageSize || '25'), 10) || 25));

        const where = { campaignId: id };
        const dropoffCutoff = new Date(Date.now() - Math.max(1, campaign.followUpDelayHours || 24) * 60 * 60 * 1000);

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
router.post('/:id/launch', async (req, res, next) => {
    try {
        const userId = getUserId(req, res);
        if (!userId) return;
        const { id } = req.params;
        if (!UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid campaign ID' });

        const campaign = await prisma.campaign.findFirst({
            where: { id, userId },
            select: { id: true, status: true, startedAt: true },
        });
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

        const pendingCount = await prisma.campaignRecipient.count({
            where: { campaignId: id, deliveryStatus: 'PENDING' },
        });
        if (pendingCount === 0) {
            return res.status(400).json({ error: 'No pending recipients left to send.' });
        }

        const now = new Date();
        const updated = await prisma.campaign.update({
            where: { id },
            data: {
                status: 'SENDING',
                startedAt: campaign.startedAt || now,
                pausedAt: null,
            },
        });

        await publishRealtimeCampaignUpdate({
            campaignId: id,
            eventType: 'CAMPAIGN_STARTED',
            timestamp: now.toISOString(),
        }).catch(() => {});

        if (process.env.VERCEL) {
            await processCampaignQueue(id);
        } else {
            triggerCampaignDispatch(id);
        }
        res.json({ success: true, data: updated, pendingCount });
    } catch (error) {
        next(error);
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
        const updated = await prisma.campaign.update({
            where: { id },
            data: { status: 'PAUSED', pausedAt: now },
        });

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

// POST /api/campaigns/:id/retry-failed — Re-queue all FAILED recipients and resume
router.post('/:id/retry-failed', async (req, res, next) => {
    try {
        const userId = getUserId(req, res);
        if (!userId) return;
        const { id } = req.params;
        if (!UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid campaign ID' });

        const campaign = await prisma.campaign.findFirst({ where: { id, userId }, select: { id: true } });
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

        const reset = await prisma.campaignRecipient.updateMany({
            where: { campaignId: id, deliveryStatus: 'FAILED' },
            data: {
                deliveryStatus: 'PENDING',
                errorMessage: null,
                failedAt: null,
            },
        });
        if (reset.count === 0) {
            return res.status(400).json({ error: 'No failed recipients to retry.' });
        }

        await prisma.campaign.update({
            where: { id },
            data: { status: 'SENDING', pausedAt: null, completedAt: null },
        });

        if (process.env.VERCEL) {
            await processCampaignQueue(id);
        } else {
            void processCampaignQueue(id);
        }
        res.json({ success: true, requeued: reset.count });
    } catch (error) {
        next(error);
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

        await prisma.campaign.delete({ where: { id } });
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

export default router;
