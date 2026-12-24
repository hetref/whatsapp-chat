import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { Router } from 'express';
import { prisma } from '@repo/db';
import { getSmtpStatus, sendFlowSubmissionEmails } from '../services/email.service.js';
import { checkSubscriptionActive, ensureUser, getUserPlanInfo } from '../services/plan-limits.service.js';

const router = Router();
const KEY_ENCRYPTION_SECRET =
    process.env.API_KEY_ENCRYPTION_SECRET ||
    process.env.ENCRYPTION_TOKEN ||
    'default-32-char-secret-key!!!';

function getEncryptionKeyBuffer() {
    return createHash('sha256').update(KEY_ENCRYPTION_SECRET).digest();
}

function encryptApiKey(apiKey) {
    const iv = randomBytes(16);
    const cipher = createCipheriv('aes-256-cbc', getEncryptionKeyBuffer(), iv);
    let encrypted = cipher.update(apiKey, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    return `${iv.toString('hex')}:${encrypted}`;
}

function decryptApiKey(encryptedKey) {
    const [ivHex, encryptedData] = encryptedKey.split(':');
    const decipher = createDecipheriv(
        'aes-256-cbc',
        getEncryptionKeyBuffer(),
        Buffer.from(ivHex, 'hex')
    );
    let decrypted = decipher.update(encryptedData, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
}

function requireUserId(req, res) {
    const userId = req.headers['x-user-id'] || req.query.userId || req.body?.userId;
    if (!userId || typeof userId !== 'string') {
        res.status(401).json({ error: 'Unauthorized' });
        return null;
    }
    return userId;
}

router.get('/settings/status', async (req, res, next) => {
    try {
        const userId = requireUserId(req, res);
        if (!userId) return;

        const settings = await prisma.userSettings.findUnique({
            where: { id: userId },
            select: { accessTokenAdded: true, webhookVerified: true },
        });

        res.json({
            setupComplete: Boolean(settings?.accessTokenAdded || settings?.webhookVerified),
        });
    } catch (error) {
        next(error);
    }
});

router.post('/users/create-chat', async (req, res, next) => {
    try {
        const userId = requireUserId(req, res);
        if (!userId) return;

        const { phoneNumber, customName } = req.body || {};
        if (!phoneNumber) {
            return res.status(400).json({ error: 'Missing phoneNumber parameter' });
        }

        const cleanPhone = String(phoneNumber).replace(/\s+/g, '').replace(/[^\d]/g, '');
        if (!/^\d{10,15}$/.test(cleanPhone)) {
            return res.status(400).json({
                error: 'Invalid phone number format',
                message: 'Phone number must contain 10-15 digits (e.g., 918097296453)',
            });
        }

        if (customName && String(customName).length > 100) {
            return res.status(400).json({ error: 'Custom name must be 100 characters or less' });
        }

        let contact = await prisma.contact.findUnique({
            where: {
                contacts_user_id_phone_number_key: { userId, phoneNumber: cleanPhone },
            },
        });

        if (contact) {
            if (customName && customName !== contact.customName) {
                contact = await prisma.contact.update({
                    where: { id: contact.id },
                    data: { customName: String(customName).trim() },
                });
            }
        } else {
            const owner = await prisma.user.findUnique({
                where: { id: userId },
                select: { contactsLimit: true, _count: { select: { contacts: true } } },
            });
            if (owner && owner._count.contacts >= owner.contactsLimit) {
                return res.status(403).json({
                    error: `Contacts limit (${owner.contactsLimit}) reached for your current plan.`,
                });
            }

            contact = await prisma.contact.create({
                data: {
                    userId,
                    phoneNumber: cleanPhone,
                    customName: customName ? String(customName).trim() : null,
                    lastActive: new Date(),
                },
            });
        }

        res.json({
            success: true,
            user: {
                id: contact.id,
                phone_number: contact.phoneNumber,
                name: contact.customName || contact.whatsappName || contact.phoneNumber,
                custom_name: contact.customName,
                whatsapp_name: contact.whatsappName,
                last_active: contact.lastActive,
            },
        });
    } catch (error) {
        next(error);
    }
});

router.post('/users/update-name', async (req, res, next) => {
    try {
        const userId = requireUserId(req, res);
        if (!userId) return;

        const { userId: contactId, customName } = req.body || {};
        if (!contactId) {
            return res.status(400).json({ error: 'Missing contactId parameter' });
        }
        if (customName && String(customName).length > 100) {
            return res.status(400).json({ error: 'Custom name must be 100 characters or less' });
        }

        const updated = await prisma.contact.updateMany({
            where: { id: contactId, userId },
            data: { customName: customName || null },
        });
        if (updated.count === 0) {
            return res.status(404).json({ error: 'Contact not found or access denied' });
        }

        const contact = await prisma.contact.findUnique({ where: { id: contactId } });
        res.json({
            success: true,
            user: {
                id: contact.id,
                name: contact.customName || contact.whatsappName || contact.phoneNumber,
                custom_name: contact.customName,
                whatsapp_name: contact.whatsappName,
                last_active: contact.lastActive,
            },
        });
    } catch (error) {
        next(error);
    }
});

router.get('/flows', async (req, res, next) => {
    try {
        const userId = requireUserId(req, res);
        if (!userId) return;

        const settings = await prisma.userSettings.findUnique({
            where: { id: userId },
            select: {
                accessToken: true,
                businessAccountId: true,
                apiVersion: true,
                accessTokenAdded: true,
                webhookVerified: true,
            },
        });

        if (!settings?.accessTokenAdded && !settings?.webhookVerified) {
            return res.status(403).json({ error: 'Complete WhatsApp setup to access Flows.' });
        }

        const flows = await prisma.whatsAppFlow.findMany({
            where: { userId },
            orderBy: { updatedAt: 'desc' },
            select: {
                id: true,
                name: true,
                description: true,
                category: true,
                status: true,
                metaFlowId: true,
                createdAt: true,
                updatedAt: true,
            },
        });

        const formatted = flows.map((f) => ({
            ...f,
            createdAt: f.createdAt.toISOString(),
            updatedAt: f.updatedAt.toISOString(),
        }));

        if (settings?.accessToken && settings.businessAccountId) {
            try {
                const apiVer = settings.apiVersion || 'v23.0';
                const metaRes = await fetch(
                    `https://graph.facebook.com/${apiVer}/${settings.businessAccountId}/flows?access_token=${settings.accessToken}`
                );
                if (metaRes.ok) {
                    const metaData = await metaRes.json();
                    const metaList = Array.isArray(metaData.data) ? metaData.data : [];
                    const existingMetaIds = new Set(formatted.map((f) => f.metaFlowId).filter(Boolean));
                    for (const mf of metaList) {
                        const metaStatus = String(mf.status || 'DRAFT').toUpperCase();
                        const match = formatted.find((f) => f.metaFlowId === mf.id);
                        if (match) {
                            if (match.status !== metaStatus) {
                                match.status = metaStatus;
                                await prisma.whatsAppFlow.updateMany({
                                    where: { metaFlowId: mf.id, userId },
                                    data: { status: metaStatus },
                                }).catch(() => {});
                            }
                        } else if (!existingMetaIds.has(mf.id)) {
                            const created = await prisma.whatsAppFlow.create({
                                data: {
                                    userId,
                                    businessAccountId: settings.businessAccountId,
                                    name: mf.name,
                                    description: `Meta Flow (${mf.categories?.[0] || 'OTHER'})`,
                                    category: mf.categories?.[0] || 'OTHER',
                                    status: metaStatus,
                                    metaFlowId: mf.id,
                                    flowJson: {},
                                    screenConfig: { screens: [] },
                                },
                            }).catch(() => null);
                            if (created) {
                                formatted.push({
                                    id: created.id,
                                    name: created.name,
                                    description: created.description,
                                    category: created.category,
                                    status: created.status,
                                    metaFlowId: created.metaFlowId,
                                    createdAt: created.createdAt.toISOString(),
                                    updatedAt: created.updatedAt.toISOString(),
                                });
                            }
                        }
                    }
                }
            } catch {
                // Non-fatal Meta sync failure
            }
        }

        res.json({ success: true, data: formatted });
    } catch (error) {
        next(error);
    }
});

router.get('/submissions', async (req, res, next) => {
    try {
        const userId = requireUserId(req, res);
        if (!userId) return;

        const flowId = req.query.flowId ? String(req.query.flowId) : null;
        const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';
        const type = String(req.query.type || 'all');

        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);

        const flows = await prisma.whatsAppFlow.findMany({
            where: { userId },
            select: { id: true, name: true, metaFlowId: true },
            orderBy: { updatedAt: 'desc' },
        });

        const flowWhere = { userId };
        if (flowId && flowId !== 'all') flowWhere.flowId = flowId;

        const [flowTotalCount, flowSubmissionsRaw, todayFlowCount, templateResponsesRaw, ownerUser] =
            await Promise.all([
                prisma.whatsAppFlowSubmission.count({ where: flowWhere }),
                prisma.whatsAppFlowSubmission.findMany({
                    where: flowWhere,
                    include: {
                        flow: { select: { id: true, name: true, metaFlowId: true } },
                        contact: { select: { id: true, customName: true, whatsappName: true, phoneNumber: true } },
                    },
                    orderBy: { submittedAt: 'desc' },
                    take: type === 'templates' ? 0 : 100,
                }),
                prisma.whatsAppFlowSubmission.count({
                    where: { ...flowWhere, submittedAt: { gte: startOfToday } },
                }),
                type === 'flows'
                    ? Promise.resolve([])
                    : prisma.message.findMany({
                        where: {
                            userId,
                            isSentByMe: false,
                            OR: [
                                { messageType: 'button' },
                                { messageType: 'interactive' },
                                { content: { startsWith: '[Button' } },
                                { content: { startsWith: '[button' } },
                                { content: { startsWith: 'Quick Reply' } },
                            ],
                        },
                        include: {
                            contact: { select: { id: true, customName: true, whatsappName: true, phoneNumber: true } },
                        },
                        orderBy: { timestamp: 'desc' },
                        take: 100,
                    }),
                prisma.user.findUnique({ where: { id: userId }, select: { email: true } }),
            ]);

        let flowSubmissions = flowSubmissionsRaw.map((sub) => ({
            id: sub.id,
            type: 'flow',
            flowId: sub.flowId,
            flowName: sub.flow?.name || 'WhatsApp Flow',
            metaFlowId: sub.flow?.metaFlowId || null,
            contactId: sub.contactId || sub.contact?.id || null,
            contactName: sub.contact?.customName || sub.contact?.whatsappName || sub.contactName || sub.contactPhone,
            contactPhone: sub.contactPhone || sub.contact?.phoneNumber || '—',
            responseData: sub.responseData && typeof sub.responseData === 'object' ? sub.responseData : {},
            submittedAt: sub.submittedAt.toISOString(),
            messageId: sub.whatsappMessageId,
        }));

        let templateSubmissions = templateResponsesRaw.map((msg) => {
            let parsedMedia = null;
            try {
                parsedMedia = typeof msg.mediaData === 'string' ? JSON.parse(msg.mediaData) : msg.mediaData;
            } catch {}
            return {
                id: msg.id,
                type: 'template',
                templateName: parsedMedia?.template_name || 'Template',
                buttonText: msg.content.replace(/^\[button\]\s*/i, '').trim() || msg.content,
                contactId: msg.contactId,
                contactName: msg.contact?.customName || msg.contact?.whatsappName || msg.contact?.phoneNumber || 'Contact',
                contactPhone: msg.contact?.phoneNumber || '—',
                content: msg.content,
                submittedAt: msg.timestamp.toISOString(),
            };
        });

        if (search) {
            flowSubmissions = flowSubmissions.filter(
                (s) =>
                    s.contactName.toLowerCase().includes(search) ||
                    s.contactPhone.toLowerCase().includes(search) ||
                    s.flowName.toLowerCase().includes(search) ||
                    JSON.stringify(s.responseData).toLowerCase().includes(search)
            );
            templateSubmissions = templateSubmissions.filter(
                (t) =>
                    t.contactName.toLowerCase().includes(search) ||
                    t.contactPhone.toLowerCase().includes(search) ||
                    t.buttonText.toLowerCase().includes(search) ||
                    t.templateName.toLowerCase().includes(search)
            );
        }

        const combinedAll = [
            ...flowSubmissions.map((f) => ({ ...f, itemType: 'flow' })),
            ...templateSubmissions.map((t) => ({ ...t, itemType: 'template' })),
        ].sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());

        const smtpStatus = getSmtpStatus();
        res.json({
            success: true,
            emailNotifications: {
                configured: smtpStatus.configured,
                ownerEmail: ownerUser?.email || null,
                submitterEnabled: process.env.FLOW_SUBMITTER_EMAIL_ENABLED !== 'false',
                reason: smtpStatus.configured ? undefined : smtpStatus.reason,
            },
            stats: {
                totalFlowSubmissions: flowTotalCount,
                totalTemplateResponses: templateResponsesRaw.length,
                todayCount: todayFlowCount,
                uniqueFlowsCount: flows.length,
            },
            flows,
            data: {
                all: combinedAll,
                flowSubmissions,
                templateSubmissions,
            },
        });
    } catch (error) {
        next(error);
    }
});

router.post('/submissions/test-email', async (req, res, next) => {
    try {
        const userId = requireUserId(req, res);
        if (!userId) return;

        const smtp = getSmtpStatus();
        if (!smtp.configured) {
            return res.status(400).json({ error: smtp.reason || 'SMTP not configured in apps/api/.env.' });
        }

        const user = await prisma.user.findUnique({
            where: { id: userId },
            select: { email: true, name: true },
        });
        const targetEmail = (typeof req.body?.recipientEmail === 'string' && req.body.recipientEmail.trim()) || user?.email;
        if (!targetEmail) {
            return res.status(400).json({ error: 'Account email address not configured.' });
        }

        const result = await sendFlowSubmissionEmails({
            flowName: 'Test Flow Notification',
            ownerEmail: targetEmail,
            ownerName: user?.name || 'WaChat User',
            contactName: 'Test Contact',
            contactPhone: '+91 9999999999',
            responseData: { name: 'Sample Respondent', email: targetEmail, status: 'Completed' },
            submittedAt: new Date(),
        });

        if (!result.ownerSent) {
            return res.status(500).json({ error: result.errors?.[0] || 'Failed to send test email.' });
        }

        res.json({
            success: true,
            sentTo: targetEmail,
            message: `Test flow completion email sent to ${targetEmail}`,
        });
    } catch (error) {
        next(error);
    }
});

router.get('/whatsapp/business-profile', async (req, res, next) => {
    try {
        const userId = requireUserId(req, res);
        if (!userId) return;

        const [settings, user] = await Promise.all([
            prisma.userSettings.findUnique({
                where: { id: userId },
                select: {
                    accessToken: true,
                    phoneNumberId: true,
                    businessAccountId: true,
                    apiVersion: true,
                    phoneNumber: true,
                    fullName: true,
                },
            }),
            prisma.user.findUnique({
                where: { id: userId },
                select: { id: true, name: true, email: true, image: true },
            }),
        ]);

        if (!settings?.accessToken || !settings.phoneNumberId) {
            return res.json({
                connected: false,
                message: 'No WhatsApp account connected. Please connect your credentials in Setup.',
                user,
            });
        }

        const apiVer = settings.apiVersion || 'v23.0';
        let phoneData = {};
        try {
            const r = await fetch(
                `https://graph.facebook.com/${apiVer}/${settings.phoneNumberId}?fields=id,display_phone_number,verified_name,quality_rating,status,is_official_business_account`,
                { headers: { Authorization: `Bearer ${settings.accessToken}` } }
            );
            if (r.ok) phoneData = await r.json();
        } catch {}

        res.json({
            connected: true,
            user,
            data: {
                verified_name: phoneData.verified_name || settings.fullName,
                display_phone_number: phoneData.display_phone_number || settings.phoneNumber,
                quality_rating: phoneData.quality_rating,
                status: phoneData.status || 'CONNECTED',
                is_official_business_account: phoneData.is_official_business_account,
            },
        });
    } catch (error) {
        next(error);
    }
});

router.get('/api-keys', async (req, res, next) => {
    try {
        const userId = requireUserId(req, res);
        if (!userId) return;

        const planInfo = await getUserPlanInfo(userId);
        if (!planInfo?.apiAccessEnabled) {
            return res.status(403).json({
                success: false,
                error: {
                    code: 'FEATURE_UNAVAILABLE',
                    message: 'API access is available on Silver and Gold plans.',
                },
            });
        }

        const subCheck = await checkSubscriptionActive(userId);
        if (!subCheck.active) {
            return res.status(403).json({
                success: false,
                error: { code: 'SUBSCRIPTION_INACTIVE', message: subCheck.message },
            });
        }

        const revealId = req.query.reveal ? String(req.query.reveal) : null;
        if (revealId) {
            const record = await prisma.apiKey.findFirst({
                where: { id: revealId, userId },
                select: { encryptedKey: true, isActive: true },
            });
            if (!record) return res.status(404).json({ success: false, error: { message: 'API key not found' } });
            if (!record.isActive) return res.status(403).json({ success: false, error: { message: 'This API key has been revoked' } });
            if (!record.encryptedKey) return res.status(400).json({ success: false, error: { message: 'Encrypted key unavailable for this key' } });
            return res.json({ success: true, data: { key: decryptApiKey(record.encryptedKey) } });
        }

        const keys = await prisma.apiKey.findMany({
            where: { userId },
            orderBy: { createdAt: 'desc' },
            select: { id: true, name: true, prefix: true, key: true, lastUsed: true, createdAt: true, updatedAt: true, isActive: true },
        });

        res.json({
            success: true,
            data: keys.map((k) => ({
                id: k.id,
                name: k.name,
                partial_key: `${k.prefix}${k.key.substring(0, 4)}`,
                last_used: k.lastUsed,
                created_at: k.createdAt,
                updated_at: k.updatedAt,
                is_active: k.isActive,
            })),
        });
    } catch (error) {
        next(error);
    }
});

router.post('/api-keys', async (req, res, next) => {
    try {
        const userId = requireUserId(req, res);
        if (!userId) return;

        const name = String(req.body?.name || '').trim();
        if (!name) return res.status(400).json({ success: false, error: { message: 'API key name is required' } });
        if (name.length > 100) return res.status(400).json({ success: false, error: { message: 'API key name must be 100 characters or less' } });

        const planInfo = await getUserPlanInfo(userId);
        if (!planInfo?.apiAccessEnabled) {
            return res.status(403).json({
                success: false,
                error: { code: 'FEATURE_UNAVAILABLE', message: 'API access is available on Silver and Gold plans.' },
            });
        }

        const subCheck = await checkSubscriptionActive(userId);
        if (!subCheck.active) {
            return res.status(403).json({
                success: false,
                error: { code: 'SUBSCRIPTION_INACTIVE', message: subCheck.message },
            });
        }

        await ensureUser(userId);
        const key = `wc_live_${randomBytes(32).toString('hex')}`;
        const prefix = key.substring(0, 8);
        const hashedKey = createHash('sha256').update(key).digest('hex');
        const encryptedKey = encryptApiKey(key);

        const created = await prisma.apiKey.create({
            data: { userId, name, key: hashedKey, encryptedKey, prefix, isActive: true },
            select: { id: true, name: true, prefix: true, createdAt: true, isActive: true },
        });

        res.status(201).json({
            success: true,
            data: {
                id: created.id,
                name: created.name,
                key,
                prefix: created.prefix,
                created_at: created.createdAt,
                is_active: created.isActive,
            },
        });
    } catch (error) {
        next(error);
    }
});

router.delete('/api-keys', async (req, res, next) => {
    try {
        const userId = requireUserId(req, res);
        if (!userId) return;

        const id = req.query.id ? String(req.query.id) : String(req.body?.id || '');
        if (!id) return res.status(400).json({ success: false, error: { message: 'API key ID is required' } });

        const result = await prisma.apiKey.updateMany({
            where: { id, userId },
            data: { isActive: false, updatedAt: new Date() },
        });
        if (result.count === 0) {
            return res.status(404).json({ success: false, error: { message: 'API key not found' } });
        }

        res.json({ success: true, message: 'API key revoked' });
    } catch (error) {
        next(error);
    }
});

export default router;
