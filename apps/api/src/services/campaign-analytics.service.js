import { prisma } from '@repo/db';

function roundPct(numerator, denominator) {
    if (!denominator || denominator <= 0) return 0;
    return Math.round((numerator / denominator) * 1000) / 10;
}

function median(values) {
    if (!Array.isArray(values) || values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 0) {
        return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
    }
    return Math.round(sorted[mid]);
}

function csvEscape(value) {
    const str =
        value === null || value === undefined
            ? ''
            : typeof value === 'object'
              ? JSON.stringify(value)
              : String(value);
    const safe = /^[=+@\-\t\r]/.test(str) ? "'" + str : str;
    return `"${safe.replace(/"/g, '""')}"`;
}

export async function getCampaignSummaryStats(campaignIds) {
    if (!Array.isArray(campaignIds) || campaignIds.length === 0) {
        return new Map();
    }

    const [deliveryGroups, outcomeGroups] = await Promise.all([
        prisma.campaignRecipient.groupBy({
            by: ['campaignId', 'deliveryStatus'],
            where: { campaignId: { in: campaignIds } },
            _count: { _all: true },
        }),
        prisma.campaignRecipient.groupBy({
            by: ['campaignId', 'outcome'],
            where: { campaignId: { in: campaignIds } },
            _count: { _all: true },
        }),
    ]);

    const map = new Map();
    for (const id of campaignIds) {
        map.set(id, {
            total: 0,
            pending: 0,
            sending: 0,
            sent: 0,
            delivered: 0,
            read: 0,
            failed: 0,
            skipped: 0,
            noReply: 0,
            repliedOther: 0,
            notInterested: 0,
            interestedPending: 0,
            flowSent: 0,
            formSubmitted: 0,
            deliveryRate: 0,
            interestRate: 0,
            conversionRate: 0,
        });
    }

    for (const row of deliveryGroups) {
        const entry = map.get(row.campaignId);
        if (!entry) continue;
        const count = row._count._all;
        entry.total += count;
        if (row.deliveryStatus === 'PENDING') entry.pending += count;
        if (row.deliveryStatus === 'SENDING') entry.sending += count;
        if (row.deliveryStatus === 'SENT') entry.sent += count;
        if (row.deliveryStatus === 'DELIVERED') entry.delivered += count;
        if (row.deliveryStatus === 'READ') entry.read += count;
        if (row.deliveryStatus === 'FAILED') entry.failed += count;
        if (row.deliveryStatus === 'SKIPPED') entry.skipped += count;
    }

    for (const row of outcomeGroups) {
        const entry = map.get(row.campaignId);
        if (!entry) continue;
        const count = row._count._all;
        if (row.outcome === 'NO_REPLY') entry.noReply += count;
        if (row.outcome === 'REPLIED_OTHER') entry.repliedOther += count;
        if (row.outcome === 'NOT_INTERESTED') entry.notInterested += count;
        if (row.outcome === 'INTERESTED') entry.interestedPending += count;
        if (row.outcome === 'FLOW_SENT') {
            entry.flowSent += count;
            entry.interestedPending += count;
        }
        if (row.outcome === 'FORM_SUBMITTED') entry.formSubmitted += count;
    }

    for (const entry of map.values()) {
        const totalSent = entry.sent + entry.delivered + entry.read;
        const totalDelivered = entry.delivered + entry.read;
        const totalInterested = entry.interestedPending + entry.formSubmitted;
        const denominator = totalDelivered > 0 ? totalDelivered : totalSent;
        entry.sentCumulative = totalSent;
        entry.deliveredCumulative = totalDelivered;
        entry.readCumulative = entry.read;
        entry.deliveryRate = roundPct(totalDelivered, entry.total - entry.skipped);
        entry.interestRate = roundPct(totalInterested, denominator);
        entry.conversionRate = roundPct(entry.formSubmitted, denominator);
    }

    return map;
}

export async function getCampaignAnalytics(userId, campaignId) {
    const campaign = await prisma.campaign.findFirst({
        where: { id: campaignId, userId },
        include: {
            rules: { orderBy: { priority: 'asc' } },
        },
    });
    if (!campaign) return null;

    const recipients = await prisma.campaignRecipient.findMany({
        where: { campaignId },
        select: {
            id: true,
            links: true,
            flowStatus: true,
            wave: true,
            batch: true,
            decision: true,
            deliveryStatus: true,
            outcome: true,
            clickedButton: true,
            matchedRuleId: true,
            sentAt: true,
            deliveredAt: true,
            readAt: true,
            buttonClickedAt: true,
            flowSentAt: true,
            flowSubmittedAt: true,
            failedAt: true,
        },
    });

    const nowMs = Date.now();
    const dropoffMs = Math.max(1, Number(campaign.followUpDelayHours || 24)) * 60 * 60 * 1000;

    let total = 0;
    let pending = 0;
    let sending = 0;
    let sentOnly = 0;
    let deliveredOnly = 0;
    let readOnly = 0;
    let failed = 0;
    let skipped = 0;

    // Mutually exclusive outcome buckets (over all reached / non-failed recipients)
    let formSubmitted = 0;
    let interestedWarm = 0;
    let interestedDropped = 0;
    let notInterested = 0;
    let repliedOther = 0;
    let noReply = 0;

    // Cumulative funnel counters
    let flowSentTotal = 0;
    let interestedTotal = 0;

    const clickDurationsSec = [];
    const submitDurationsSec = [];
    const buttonCounts = new Map();
    const ruleCounts = new Map();
    const timelineBuckets = new Map();

    const addTimelinePoint = (date, field) => {
        if (!date) return;
        const d = new Date(date);
        // Bucket by hour ISO string (UTC hour)
        const key = `${d.toISOString().slice(0, 13)}:00:00.000Z`;
        if (!timelineBuckets.has(key)) {
            timelineBuckets.set(key, { bucket: key, sent: 0, clicked: 0, flowSent: 0, submitted: 0 });
        }
        timelineBuckets.get(key)[field] += 1;
    };

    for (const r of recipients) {
        total += 1;
        switch (r.deliveryStatus) {
            case 'PENDING':
                pending += 1;
                break;
            case 'SENDING':
                sending += 1;
                break;
            case 'SENT':
                sentOnly += 1;
                break;
            case 'DELIVERED':
                deliveredOnly += 1;
                break;
            case 'READ':
                readOnly += 1;
                break;
            case 'FAILED':
                failed += 1;
                break;
            case 'SKIPPED':
                skipped += 1;
                break;
            default:
                break;
        }

        const wasDispatched = ['SENT', 'DELIVERED', 'READ'].includes(r.deliveryStatus) || r.outcome !== 'NO_REPLY';
        if (wasDispatched) {
            switch (r.outcome) {
                case 'FORM_SUBMITTED':
                    formSubmitted += 1;
                    interestedTotal += 1;
                    flowSentTotal += 1;
                    break;
                case 'FLOW_SENT': {
                    flowSentTotal += 1;
                    interestedTotal += 1;
                    const refTime = r.flowSentAt || r.buttonClickedAt || r.sentAt;
                    if (refTime && nowMs - new Date(refTime).getTime() >= dropoffMs) {
                        interestedDropped += 1;
                    } else {
                        interestedWarm += 1;
                    }
                    break;
                }
                case 'INTERESTED': {
                    interestedTotal += 1;
                    const refTime = r.buttonClickedAt || r.sentAt;
                    if (refTime && nowMs - new Date(refTime).getTime() >= dropoffMs) {
                        interestedDropped += 1;
                    } else {
                        interestedWarm += 1;
                    }
                    break;
                }
                case 'NOT_INTERESTED':
                    notInterested += 1;
                    break;
                case 'REPLIED_OTHER':
                    repliedOther += 1;
                    break;
                case 'NO_REPLY':
                default:
                    noReply += 1;
                    break;
            }
        }

        if (r.clickedButton) {
            buttonCounts.set(r.clickedButton, (buttonCounts.get(r.clickedButton) || 0) + 1);
        }
        if (r.matchedRuleId) {
            ruleCounts.set(r.matchedRuleId, (ruleCounts.get(r.matchedRuleId) || 0) + 1);
        }

        if (r.sentAt && r.buttonClickedAt) {
            const diffSec = (new Date(r.buttonClickedAt).getTime() - new Date(r.sentAt).getTime()) / 1000;
            if (diffSec >= 0) clickDurationsSec.push(diffSec);
        }
        if (r.flowSentAt && r.flowSubmittedAt) {
            const diffSec = (new Date(r.flowSubmittedAt).getTime() - new Date(r.flowSentAt).getTime()) / 1000;
            if (diffSec >= 0) submitDurationsSec.push(diffSec);
        }

        addTimelinePoint(r.sentAt, 'sent');
        addTimelinePoint(r.buttonClickedAt, 'clicked');
        addTimelinePoint(r.flowSentAt, 'flowSent');
        addTimelinePoint(r.flowSubmittedAt, 'submitted');
    }

    const sentCumulative = sentOnly + deliveredOnly + readOnly;
    const deliveredCumulative = deliveredOnly + readOnly;
    const readCumulative = readOnly;
    const outcomeDenom = deliveredCumulative > 0 ? deliveredCumulative : sentCumulative;
    const totalReplied = formSubmitted + interestedWarm + interestedDropped + notInterested + repliedOther;

    const buttonBreakdown = Array.from(buttonCounts.entries())
        .map(([label, count]) => ({ label, count, percentage: roundPct(count, outcomeDenom) }))
        .sort((a, b) => b.count - a.count);

    const ruleBreakdown = campaign.rules.map((rule) => ({
        id: rule.id,
        name: rule.name || rule.triggerValue || rule.triggerType,
        triggerType: rule.triggerType,
        triggerValue: rule.triggerValue,
        outcomeLabel: rule.outcomeLabel,
        actionType: rule.actionType,
        triggeredCount: ruleCounts.get(rule.id) || 0,
    }));

    const timeline = Array.from(timelineBuckets.values()).sort((a, b) => a.bucket.localeCompare(b.bucket));

    const coverage = studentCoverage(recipients);
    const counts = Object.fromEntries(
        ['ACCEPTED', 'HELD', 'UNCONFIRMED'].map((k) => [
            k,
            recipients.filter((r) => r.deliveryStatus === k).length,
        ]),
    );
    return {
        coverage: {
            students: coverage.length,
            all: coverage.filter((s) => s.coverage === 'All').length,
            partial: coverage.filter((s) => s.coverage === 'Partial').length,
            none: coverage.filter((s) => s.coverage === 'None').length,
        },
        campaign: {
            wave: campaign.wave,
            pauseReason: campaign.pauseReason,
            health: campaign.health,
            wavePending: recipients.filter((r) => r.wave === campaign.wave && r.deliveryStatus === 'PENDING')
                .length,
            id: campaign.id,
            name: campaign.name,
            description: campaign.description,
            status: campaign.status,
            templateName: campaign.templateName,
            templateLanguage: campaign.templateLanguage,
            followUpDelayHours: campaign.followUpDelayHours,
            webhookUrl: campaign.webhookUrl,
            pushAlertsEnabled: campaign.pushAlertsEnabled,
            emailAlertsEnabled: campaign.emailAlertsEnabled,
            scheduledAt: campaign.scheduledAt,
            startedAt: campaign.startedAt,
            pausedAt: campaign.pausedAt,
            completedAt: campaign.completedAt,
            createdAt: campaign.createdAt,
            updatedAt: campaign.updatedAt,
        },
        funnel: {
            accepted: counts.ACCEPTED,
            held: counts.HELD,
            unconfirmed: counts.UNCONFIRMED,
            outstanding: total - deliveredCumulative - failed - skipped,
            flowFailed: recipients.filter((r) => ['FAILED', 'UNCONFIRMED'].includes(r.flowStatus)).length,
            flowQueued: recipients.filter((r) => r.flowStatus === 'QUEUED').length,
            total,
            pending,
            sending,
            skipped,
            sent: sentCumulative,
            delivered: deliveredCumulative,
            read: readCumulative,
            failed,
            replied: totalReplied,
            interested: interestedTotal,
            flowSent: flowSentTotal,
            formSubmitted,
        },
        outcomes: {
            formSubmitted,
            interestedWarm,
            interestedDropped,
            interestedPending: interestedWarm + interestedDropped,
            notInterested,
            repliedOther,
            noReply,
            failed,
            pendingOrSending: pending + sending,
        },
        rates: {
            deliveryRate: roundPct(deliveredCumulative, total - skipped),
            readRate: roundPct(readCumulative, deliveredCumulative),
            replyRate: roundPct(totalReplied, outcomeDenom),
            interestRate: roundPct(interestedTotal, outcomeDenom),
            notInterestedRate: roundPct(notInterested, outcomeDenom),
            noReplyRate: roundPct(noReply, outcomeDenom),
            flowCompletionRate: roundPct(formSubmitted, flowSentTotal),
            overallConversionRate: roundPct(formSubmitted, outcomeDenom),
            dropOffRate: roundPct(interestedWarm + interestedDropped, interestedTotal),
        },
        timing: {
            medianTimeToClickSec: median(clickDurationsSec),
            medianTimeToSubmitSec: median(submitDurationsSec),
        },
        buttonBreakdown,
        ruleBreakdown,
        timeline,
    };
}

export function studentCoverage(recipients) {
    const map = new Map();
    for (const r of recipients)
        for (const l of r.links) {
            const row = map.get(l.studentId) || { student: l.studentId, school: l.school, phones: [] };
            row.phones.push({ role: l.role, status: r.deliveryStatus, phone: r.phoneNumber });
            map.set(l.studentId, row);
        }
    return [...map.values()].map((row) => {
        const count = row.phones.filter((p) => ['DELIVERED', 'READ'].includes(p.status)).length;
        return { ...row, coverage: count === row.phones.length ? 'All' : count ? 'Partial' : 'None' };
    });
}
export async function exportCampaignCsv(
    userId,
    campaignId,
    { outcome = null, deliveryStatus = null, students = false } = {},
) {
    const campaign = await prisma.campaign.findFirst({
        where: { id: campaignId, userId },
        select: { id: true, name: true },
    });
    if (!campaign) return null;

    const where = { campaignId };
    if (outcome && outcome !== 'ALL') {
        if (['INTERESTED_WARM', 'INTERESTED_DROPPED'].includes(outcome)) {
            const details = await prisma.campaign.findUnique({ where: { id: campaignId } });
            const compare = {
                [outcome === 'INTERESTED_WARM' ? 'gte' : 'lt']: new Date(
                    Date.now() - details.followUpDelayHours * 3600000,
                ),
            };
            where.outcome = { in: ['INTERESTED', 'FLOW_SENT'] };
            where.OR = [{ flowSentAt: compare }, { flowSentAt: null, buttonClickedAt: compare }];
        } else if (outcome === 'PENDING') where.deliveryStatus = { in: ['PENDING', 'SENDING'] };
        else if (outcome === 'NO_REPLY') {
            where.deliveryStatus = { in: ['SENT', 'DELIVERED', 'READ'] };
            where.outcome = 'NO_REPLY';
        } else if (outcome === 'SUBMITTED') where.outcome = 'FORM_SUBMITTED';
        else if (outcome === 'INTERESTED_PENDING') {
            where.outcome = { in: ['INTERESTED', 'FLOW_SENT'] };
        } else {
            where.outcome = outcome;
        }
    }
    if (deliveryStatus && deliveryStatus !== 'ALL') {
        where.deliveryStatus = deliveryStatus;
    }

    const recipients = await prisma.campaignRecipient.findMany({
        where,
        include: {
            links: true,
            history: { orderBy: { createdAt: 'asc' } },
            flowSubmission: {
                select: { responseData: true, submittedAt: true },
            },
        },
        orderBy: [{ flowSubmittedAt: 'desc' }, { createdAt: 'asc' }],
    });

    if (students) {
        const lines = studentCoverage(recipients).map((row) =>
            [
                row.student,
                row.school,
                ...['Main', 'Alternate'].flatMap((role) => {
                    const selected = row.phones.filter((p) => p.role === role);
                    return [
                        selected.map((p) => p.phone).join(', '),
                        selected.map((p) => p.status).join(', ') || 'Not supplied',
                    ];
                }),
                row.coverage,
            ]
                .map(csvEscape)
                .join(','),
        );
        return {
            filename: 'student-coverage.csv',
            csv: ['Student ID,School,Main,Main status,Alternate,Alternate status,Coverage', ...lines].join('\n'),
        };
    }
    const customKeys = new Set();
    const flowKeys = new Set();

    for (const r of recipients) {
        if (r.customFields && typeof r.customFields === 'object') {
            for (const k of Object.keys(r.customFields)) customKeys.add(k);
        }
        const rd = r.flowSubmission?.responseData;
        if (rd && typeof rd === 'object' && !Array.isArray(rd)) {
            for (const k of Object.keys(rd)) {
                if (k !== 'flow_token' && k !== 'flowToken') flowKeys.add(k);
            }
        }
    }

    const customKeyList = Array.from(customKeys);
    const flowKeyList = Array.from(flowKeys);

    const headers = [
        'Campaign ID',
        'Recipient ID',
        'Wave',
        'Batch',
        'Student links',
        'Attempts',
        'Accepted at',
        'Message ID',
        'Error code',
        'Last attempt failed at',
        'Next action',
        'Decision',
        'Flow status',
        'Flow message ID',
        'Attempt history',
        'Phone Number',
        'Contact Name',
        'Delivery Status',
        'Outcome',
        'Clicked Button',
        'Last Reply',
        'Sent At',
        'Delivered At',
        'Read At',
        'Clicked At',
        'Flow Sent At',
        'Form Submitted At',
        'Error',
        ...customKeyList.map((k) => `Field: ${k}`),
        ...flowKeyList.map((k) => `Enquiry: ${k}`),
    ];

    const rows = recipients.map((r) => {
        const cf = r.customFields && typeof r.customFields === 'object' ? r.customFields : {};
        const rd =
            r.flowSubmission?.responseData && typeof r.flowSubmission.responseData === 'object'
                ? r.flowSubmission.responseData
                : {};

        return [
            campaignId,
            r.id,
            r.wave,
            r.batch,
            r.links,
            r.attempts,
            r.acceptedAt?.toISOString(),
            r.outboundMessageId,
            r.errorCode,
            r.failedAt?.toISOString(),
            r.deliveryStatus === 'SKIPPED'
                ? r.errorMessage
                : r.deliveryStatus === 'UNCONFIRMED'
                  ? 'Reconcile before retry'
                  : r.deliveryStatus === 'FAILED'
                    ? 'Review provider error'
                    : ['SENDING', 'ACCEPTED', 'HELD', 'SENT'].includes(r.deliveryStatus)
                      ? 'Await receipt'
                      : r.deliveryStatus === 'PENDING'
                        ? 'Await dispatch'
                        : '',
            r.decision,
            r.flowStatus,
            r.flowMessageId,
            r.history,
            r.phoneNumber,
            r.contactName || '',
            r.deliveryStatus,
            r.outcome,
            r.clickedButton || '',
            r.lastReplyText || '',
            r.sentAt ? r.sentAt.toISOString() : '',
            r.deliveredAt ? r.deliveredAt.toISOString() : '',
            r.readAt ? r.readAt.toISOString() : '',
            r.buttonClickedAt ? r.buttonClickedAt.toISOString() : '',
            r.flowSentAt ? r.flowSentAt.toISOString() : '',
            r.flowSubmittedAt ? r.flowSubmittedAt.toISOString() : '',
            r.errorMessage || '',
            ...customKeyList.map((k) => cf[k] ?? ''),
            ...flowKeyList.map((k) => rd[k] ?? ''),
        ]
            .map(csvEscape)
            .join(',');
    });

    const slug =
        campaign.name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') || 'campaign';
    return {
        filename: `${slug}-report-${new Date().toISOString().slice(0, 10)}.csv`,
        csv: [headers.map(csvEscape).join(','), ...rows].join('\n'),
    };
}
