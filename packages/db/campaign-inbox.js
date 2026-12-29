import { phoneDigits } from './campaign.js';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { prisma } from './index.js';

// Persist before the chat handlers acknowledge. Never trust an unsigned button click.
export async function captureCampaignEvents(raw, signature) {
    const secret = process.env.META_APP_SECRET || process.env.WHATSAPP_APP_SECRET;
    if (!secret) return true; // ordinary chat only, campaign launch is disabled
    const expected = Buffer.from('sha256=' + createHmac('sha256', secret).update(raw).digest('hex'));
    const actual = Buffer.from(signature || '');
    if (actual.length !== expected.length || !timingSafeEqual(expected, actual)) return false;
    const rows = [];
    for (const entry of JSON.parse(raw.toString()).entry || []) {
        for (const { value } of entry.changes || []) {
            const senderId = value?.metadata?.phone_number_id;
            if (!senderId) continue;
            for (const status of value.statuses || []) {
                if (status.id && ['sent', 'delivered', 'read', 'failed'].includes(status.status)) {
                    rows.push({
                        key: senderId + ':status:' + status.id + ':' + status.status,
                        senderId,
                        payload: { status },
                    });
                }
            }
            for (const message of value.messages || []) {
                if (message.id && ['text', 'button', 'interactive'].includes(message.type)) {
                    rows.push({ key: senderId + ':in:' + message.id, senderId, payload: { message } });
                }
            }
        }
    }
    if (rows.length) await prisma.campaignInbox.createMany({ data: rows, skipDuplicates: true });
    return true;
}

// Bulk, group and direct template senders share the campaign sender gate.
export async function reserveTemplateSlot(userId, senderId, phone) {
    const blocked = await prisma.campaignSuppression.findUnique({
        where: { userId_phone: { userId, phone: phoneDigits(phone) || phone } },
    });
    if (blocked) return 'This phone opted out.';
    const active = await prisma.campaign.findFirst({
        where: { senderId, status: 'SENDING' },
        orderBy: { perMessageDelayMs: 'desc' },
    });
    if (!active) return null;
    const now = new Date();
    await prisma.campaignGate.createMany({ data: [{ senderId, availableAt: now }], skipDuplicates: true });
    const slot = await prisma.campaignGate.updateMany({
        where: { senderId, availableAt: { lte: now } },
        data: { availableAt: new Date(+now + active.perMessageDelayMs) },
    });
    return slot.count ? null : 'Campaign sender is busy. Retry later.';
}
