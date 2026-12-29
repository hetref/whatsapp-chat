import { prisma } from '@repo/db';
import { getUserWhatsAppSettings, sendTemplateAndPersist } from './whatsapp-sender.service.js';
import { recordCampaignEvent } from './campaign-engine.service.js';
import { publishRealtimeCampaignUpdate } from './realtime.service.js';

const POLL_INTERVAL_MS = 10000;
const STUCK_SENDING_MS = 5 * 60 * 1000;

let pollTimer = null;
let isShuttingDown = false;
const activeCampaignRuns = new Set();

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Recovers any recipients stuck in `SENDING` after a server crash/restart.
 */
async function recoverStuckRecipients(campaignId = null) {
    const cutoff = new Date(Date.now() - STUCK_SENDING_MS);
    await prisma.campaignRecipient.updateMany({
        where: {
            ...(campaignId ? { campaignId } : {}),
            deliveryStatus: 'SENDING',
            updatedAt: { lt: cutoff },
        },
        data: {
            deliveryStatus: 'PENDING',
        },
    });
}

/**
 * Sends all PENDING recipients for a single campaign in rate-limited batches.
 * Safe to invoke multiple times concurrently — guarded by `activeCampaignRuns`.
 */
export async function processCampaignQueue(campaignId) {
    if (!campaignId || activeCampaignRuns.has(campaignId) || isShuttingDown) {
        return;
    }

    activeCampaignRuns.add(campaignId);
    try {
        await recoverStuckRecipients(campaignId);

        while (!isShuttingDown) {
            const campaign = await prisma.campaign.findUnique({
                where: { id: campaignId },
            });

            if (!campaign || (campaign.status !== 'SENDING' && campaign.status !== 'SCHEDULED')) {
                break;
            }

            if (campaign.status === 'SCHEDULED') {
                if (campaign.scheduledAt && campaign.scheduledAt > new Date()) {
                    break;
                }
                await prisma.campaign.update({
                    where: { id: campaignId },
                    data: {
                        status: 'SENDING',
                        startedAt: campaign.startedAt || new Date(),
                    },
                });
            }

            const batchSize = Math.max(1, Math.min(100, Number(campaign.batchSize || 10)));
            const batchDelayMs = Math.max(0, Math.min(300, Number(campaign.batchDelaySec || 3))) * 1000;
            const perMessageDelayMs = Math.max(100, Math.min(10000, Number(campaign.perMessageDelayMs || 350)));

            const candidates = await prisma.campaignRecipient.findMany({
                where: {
                    campaignId,
                    deliveryStatus: 'PENDING',
                },
                orderBy: { createdAt: 'asc' },
                take: batchSize,
            });

            if (candidates.length === 0) {
                const remaining = await prisma.campaignRecipient.count({
                    where: { campaignId, deliveryStatus: { in: ['PENDING', 'SENDING'] } },
                });
                if (remaining === 0) {
                    const now = new Date();
                    await prisma.campaign.update({
                        where: { id: campaignId },
                        data: { status: 'COMPLETED', completedAt: now },
                    });
                    await publishRealtimeCampaignUpdate({
                        campaignId,
                        eventType: 'CAMPAIGN_COMPLETED',
                        timestamp: now.toISOString(),
                    }).catch(() => {});
                }
                break;
            }

            const settings = await getUserWhatsAppSettings(campaign.userId);
            if (!settings?.accessToken || !settings?.phoneNumberId) {
                await prisma.campaign.update({
                    where: { id: campaignId },
                    data: { status: 'FAILED' },
                });
                await publishRealtimeCampaignUpdate({
                    campaignId,
                    eventType: 'CAMPAIGN_FAILED',
                    timestamp: new Date().toISOString(),
                }).catch(() => {});
                break;
            }

            let sentInBatch = 0;
            for (const recipient of candidates) {
                if (isShuttingDown) break;

                // Check live status before each send so Pause / Cancel reacts immediately
                const live = await prisma.campaign.findUnique({
                    where: { id: campaignId },
                    select: { status: true },
                });
                if (!live || live.status !== 'SENDING') {
                    return;
                }

                // Atomically claim recipient row
                const claim = await prisma.campaignRecipient.updateMany({
                    where: { id: recipient.id, deliveryStatus: 'PENDING' },
                    data: {
                        deliveryStatus: 'SENDING',
                        attempts: { increment: 1 },
                    },
                });
                if (claim.count === 0) continue;

                try {
                    const variables = recipient.variables && typeof recipient.variables === 'object'
                        ? recipient.variables
                        : { header: {}, body: {}, footer: {} };

                    const result = await sendTemplateAndPersist({
                        userId: campaign.userId,
                        to: recipient.phoneNumber,
                        contactName: recipient.contactName,
                        templateName: campaign.templateName,
                        language: campaign.templateLanguage,
                        templateData: campaign.templateSnapshot,
                        variables,
                        mediaUrl: campaign.mediaUrl || null,
                        mediaId: campaign.mediaId || null,
                        settings,
                        extraMediaData: {
                            campaign_id: campaign.id,
                            campaign_recipient_id: recipient.id,
                        },
                    });

                    await prisma.campaignRecipient.update({
                        where: { id: recipient.id },
                        data: {
                            contactId: result.contact?.id || recipient.contactId,
                            outboundMessageId: result.messageId,
                            deliveryStatus: 'SENT',
                            sentAt: result.timestamp,
                            errorMessage: null,
                        },
                    });

                    await recordCampaignEvent({
                        campaignId,
                        recipientId: recipient.id,
                        eventType: 'TEMPLATE_SENT',
                        dedupeKey: `sent:${recipient.id}:${result.messageId}`,
                        payload: {
                            messageId: result.messageId,
                            templateName: campaign.templateName,
                            variables,
                        },
                        occurredAt: result.timestamp,
                    });

                    await publishRealtimeCampaignUpdate({
                        campaignId,
                        eventType: 'TEMPLATE_SENT',
                        recipientId: recipient.id,
                        deliveryStatus: 'SENT',
                        timestamp: result.timestamp.toISOString(),
                    }).catch(() => {});
                } catch (err) {
                    const now = new Date();
                    const errMsg = err instanceof Error ? err.message : String(err);

                    await prisma.campaignRecipient.update({
                        where: { id: recipient.id },
                        data: {
                            deliveryStatus: 'FAILED',
                            failedAt: now,
                            errorMessage: errMsg.slice(0, 1000),
                        },
                    });

                    await recordCampaignEvent({
                        campaignId,
                        recipientId: recipient.id,
                        eventType: 'FAILED',
                        payload: { error: errMsg.slice(0, 1000) },
                        occurredAt: now,
                    }).catch(() => {});

                    await publishRealtimeCampaignUpdate({
                        campaignId,
                        eventType: 'FAILED',
                        recipientId: recipient.id,
                        deliveryStatus: 'FAILED',
                        timestamp: now.toISOString(),
                    }).catch(() => {});
                }

                sentInBatch += 1;
                if (sentInBatch < candidates.length && perMessageDelayMs > 0) {
                    await sleep(perMessageDelayMs);
                }
            }

            if (batchDelayMs > 0) {
                await sleep(batchDelayMs);
            }
        }
    } catch (err) {
        console.error(`[CampaignDispatcher] Error processing campaign ${campaignId}:`, err);
    } finally {
        activeCampaignRuns.delete(campaignId);
    }
}

export function triggerCampaignDispatch(campaignId) {
    setImmediate(() => {
        void processCampaignQueue(campaignId);
    });
}

async function pollScheduledAndActiveCampaigns() {
    if (isShuttingDown) return;
    try {
        const now = new Date();
        const dueCampaigns = await prisma.campaign.findMany({
            where: {
                OR: [
                    { status: 'SENDING' },
                    { status: 'SCHEDULED', scheduledAt: { lte: now } },
                ],
            },
            select: { id: true },
            take: 20,
        });

        for (const c of dueCampaigns) {
            if (!activeCampaignRuns.has(c.id)) {
                void processCampaignQueue(c.id);
            }
        }
    } catch (err) {
        console.warn('[CampaignDispatcher] Poll warning:', err?.message || err);
    }
}

export function startCampaignDispatcher() {
    if (pollTimer) return;
    isShuttingDown = false;
    void pollScheduledAndActiveCampaigns();
    pollTimer = setInterval(() => {
        void pollScheduledAndActiveCampaigns();
    }, POLL_INTERVAL_MS);
    if (pollTimer.unref) pollTimer.unref();
    console.log('[CampaignDispatcher] Background worker started');
}

export function stopCampaignDispatcher() {
    isShuttingDown = true;
    if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
    }
}
