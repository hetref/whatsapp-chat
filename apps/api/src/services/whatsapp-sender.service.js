import { prisma } from '@repo/db';
import { chatEventBus } from './event-bus.service.js';
import { publishRealtimeMessage } from './realtime.service.js';

export function cleanPhoneNumber(input) {
    let cleaned = String(input || '').replace(/\s+/g, '').replace(/[^\d]/g, '');
    if (cleaned.length === 10 && /^[6-9]/.test(cleaned)) {
        cleaned = '91' + cleaned;
    }
    return cleaned;
}

export function extractTemplateVariables(text) {
    const regex = /\{\{(\d+)\}\}/g;
    const vars = [];
    let match;
    while ((match = regex.exec(String(text || ''))) !== null) {
        const num = Number.parseInt(match[1], 10);
        if (!vars.includes(num)) vars.push(num);
    }
    return vars.sort((a, b) => a - b);
}

export function buildFormattedTemplateComponents({ templateData, variables, mediaUrl, templateName }) {
    const components = Array.isArray(templateData?.components) ? templateData.components : [];
    const bodyComp = components.find((c) => String(c.type || '').toUpperCase() === 'BODY')
        || templateData?.formatted_components?.body;
    const headerComp = components.find((c) => String(c.type || '').toUpperCase() === 'HEADER')
        || templateData?.formatted_components?.header;
    const footerComp = components.find((c) => String(c.type || '').toUpperCase() === 'FOOTER')
        || templateData?.formatted_components?.footer;

    const applyVars = (text, dict) => {
        let result = String(text || '');
        if (dict && typeof dict === 'object') {
            for (const [k, v] of Object.entries(dict)) {
                result = result.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), String(v ?? ''));
            }
        }
        return result;
    };

    const displayContent = bodyComp?.text
        ? applyVars(bodyComp.text, variables?.body)
        : `Template: ${templateName}`;

    const formattedHeader = headerComp
        ? {
            format: headerComp.format || 'TEXT',
            text: headerComp.text ? applyVars(headerComp.text, variables?.header) : null,
            media_url: mediaUrl || headerComp.media_url || null,
            filename: headerComp.format === 'DOCUMENT'
                ? ((mediaUrl || headerComp.media_url || '').split('/').pop() || 'Document')
                : null,
        }
        : null;

    const formattedFooter = footerComp?.text
        ? { text: applyVars(footerComp.text, variables?.footer) }
        : null;

    const formattedButtons = (() => {
        if (Array.isArray(templateData?.formatted_components?.buttons) && templateData.formatted_components.buttons.length > 0) {
            return templateData.formatted_components.buttons;
        }
        const btnComp = components.find((c) => String(c.type || '').toUpperCase() === 'BUTTONS');
        return Array.isArray(btnComp?.buttons) ? btnComp.buttons : [];
    })();

    return {
        displayContent,
        originalContent: bodyComp?.text || templateName || '',
        formattedHeader,
        formattedBody: { text: displayContent },
        formattedFooter,
        formattedButtons,
    };
}

export async function getUserWhatsAppSettings(userId) {
    const settings = await prisma.userSettings.findUnique({
        where: { id: userId },
        select: {
            accessToken: true,
            phoneNumberId: true,
            apiVersion: true,
            businessAccountId: true,
            accessTokenAdded: true,
        },
    });
    if (!settings) return null;

    const apiVersion = settings.apiVersion || 'v23.0';
    const isPhoneIdInvalidOrMissing =
        !settings.phoneNumberId ||
        !String(settings.phoneNumberId).trim() ||
        (settings.businessAccountId && settings.phoneNumberId === settings.businessAccountId);

    if (settings.accessToken && settings.businessAccountId && isPhoneIdInvalidOrMissing) {
        try {
            const phoneRes = await fetch(
                `https://graph.facebook.com/${apiVersion}/${settings.businessAccountId}/phone_numbers?fields=id,display_phone_number,verified_name`,
                { headers: { Authorization: `Bearer ${settings.accessToken}` } }
            );
            const phoneData = await phoneRes.json();
            if (Array.isArray(phoneData.data) && phoneData.data.length > 0) {
                const firstPhone = phoneData.data[0];
                await prisma.userSettings.update({
                    where: { id: userId },
                    data: {
                        phoneNumberId: firstPhone.id,
                        phoneNumber: firstPhone.display_phone_number || null,
                        fullName: firstPhone.verified_name || null,
                        updatedAt: new Date(),
                    },
                });
                settings.phoneNumberId = firstPhone.id;
            }
        } catch (err) {
            console.warn('[WhatsAppSender] Failed to auto-discover phoneNumberId:', err?.message || err);
        }
    }

    return settings;
}

export async function getOrCreateContact(userId, to, contactName = null) {
    const phoneNumber = cleanPhoneNumber(to);
    if (!/^\d{7,15}$/.test(phoneNumber)) {
        throw new Error(`Invalid phone number format: ${to}`);
    }

    let contact = await prisma.contact.findUnique({
        where: {
            contacts_user_id_phone_number_key: { userId, phoneNumber },
        },
    });

    if (!contact) {
        try {
            contact = await prisma.contact.create({
                data: {
                    userId,
                    phoneNumber,
                    customName: contactName || null,
                    lastActive: new Date(),
                },
            });
        } catch {
            contact = await prisma.contact.findUnique({
                where: {
                    contacts_user_id_phone_number_key: { userId, phoneNumber },
                },
            });
        }
    }

    return contact;
}

const templateLocaleCache = new Map();

function getCandidateLocales(failedLocale) {
    const lower = String(failedLocale || '').toLowerCase();
    const candidates = [];
    if (lower === 'en' || lower === 'en_us' || lower === 'en_gb') {
        candidates.push('en_US', 'en_GB', 'en');
    } else if (lower.startsWith('hi')) {
        candidates.push('hi', 'hi_IN');
    } else if (lower.startsWith('es')) {
        candidates.push('es_ES', 'es_LA', 'es_MX', 'es');
    } else if (lower.startsWith('pt')) {
        candidates.push('pt_BR', 'pt_PT', 'pt');
    } else if (lower.startsWith('ar')) {
        candidates.push('ar', 'ar_SA');
    }
    return candidates.filter((c) => c !== failedLocale);
}

async function resolveTemplateLocale({ templateName, preferredLang, accessToken, businessAccountId, apiVersion }) {
    const cacheKey = `${businessAccountId || 'default'}:${templateName}`;
    if (templateLocaleCache.has(cacheKey)) {
        return templateLocaleCache.get(cacheKey);
    }

    if (businessAccountId && accessToken) {
        try {
            const url = `https://graph.facebook.com/${apiVersion}/${businessAccountId}/message_templates?name=${encodeURIComponent(templateName)}`;
            const res = await fetch(url, {
                headers: { Authorization: `Bearer ${accessToken}` },
            });
            if (res.ok) {
                const data = await res.json();
                const templates = Array.isArray(data?.data) ? data.data : [];
                const approved = templates.filter((t) => t.name === templateName && t.status === 'APPROVED');
                const matches = approved.length > 0 ? approved : templates.filter((t) => t.name === templateName);
                if (matches.length > 0) {
                    const exact = matches.find((t) => t.language === preferredLang);
                    const enVariant = (!preferredLang || preferredLang === 'en')
                        ? matches.find((t) => t.language?.startsWith('en'))
                        : null;
                    const chosen = exact?.language || enVariant?.language || matches[0].language;
                    if (chosen) {
                        templateLocaleCache.set(cacheKey, chosen);
                        return chosen;
                    }
                }
            }
        } catch {
            // Fall through to default normalization
        }
    }

    return preferredLang === 'en' ? 'en_US' : (preferredLang || 'en_US');
}

function extractMetaErrorMessage(rawText, to) {
    let parsed = null;
    try {
        parsed = JSON.parse(rawText);
    } catch {
        parsed = null;
    }
    const metaError = parsed?.error || null;
    const metaCode = metaError?.code;
    const metaSubcode = metaError?.error_subcode;
    const metaDetails = metaError?.error_data?.details;
    const metaUserMsg = metaError?.error_user_msg;
    let errorMsg = metaDetails || metaUserMsg || metaError?.message || rawText;

    if (metaCode === 133010 || String(errorMsg).includes('Account not registered')) {
        errorMsg = '(#133010) Account not registered: Phone number must be registered with WhatsApp Cloud API.';
    } else if (metaCode === 100 && (metaDetails?.toLowerCase().includes('allowed list') || metaSubcode === 2494010)) {
        errorMsg = `(#100) Recipient (+${to}) is not in your Meta allowed test recipients list.`;
    }
    return { errorMsg, metaError };
}

async function emitSavedOutboundMessage({ userId, contact, message }) {
    chatEventBus.publishNewMessage({
        userId,
        contactId: contact.id,
        message: {
            id: message.id,
            sender_id: userId,
            receiver_id: contact.phoneNumber,
            content: message.content,
            timestamp: message.timestamp.toISOString(),
            is_sent_by_me: true,
            is_read: false,
            status: 'sent',
            message_type: message.messageType,
            media_data: message.mediaData,
        },
    });

    await publishRealtimeMessage({
        id: message.id,
        conversationId: contact.id,
        senderId: userId,
        receiverId: contact.phoneNumber,
        content: message.content,
        createdAt: message.timestamp.toISOString(),
        isSentByMe: true,
        messageType: message.messageType,
        mediaData: message.mediaData,
        status: 'sent',
    }).catch(() => {});
}

export async function sendTemplateAndPersist({
    userId,
    to,
    contactName = null,
    templateName,
    language = 'en_US',
    templateData,
    variables = { header: {}, body: {}, footer: {} },
    mediaUrl = null,
    mediaId = null,
    extraMediaData = {},
    onAccepted = null,
    campaignAttemptId = null,
    settings: providedSettings = null,
}) {
    const settings = providedSettings || await getUserWhatsAppSettings(userId);
    if (!settings?.accessToken || !settings?.phoneNumberId) {
        throw new Error('WhatsApp credentials not configured. Please complete Setup.');
    }

    const cleanTo = cleanPhoneNumber(to);
    const contact = await getOrCreateContact(userId, cleanTo, contactName);
    const apiVersion = settings.apiVersion || 'v23.0';

    const components = Array.isArray(templateData?.components) ? templateData.components : [];
    const headerComponent = components.find((c) => String(c.type || '').toUpperCase() === 'HEADER');
    const hasMediaHeader = headerComponent?.format && ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(headerComponent.format.toUpperCase());

    const templateComponents = [];
    if (hasMediaHeader && (mediaUrl || mediaId)) {
        const mediaType = headerComponent.format.toLowerCase();
        const mediaParameter = { type: mediaType };
        mediaParameter[mediaType] = mediaId ? { id: mediaId } : { link: mediaUrl };
        templateComponents.push({ type: 'header', parameters: [mediaParameter] });
    } else if (variables?.header && Object.keys(variables.header).length > 0) {
        const headerParams = Object.keys(variables.header)
            .sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10))
            .map((key) => ({ type: 'text', text: String(variables.header[key] ?? '') }));
        templateComponents.push({ type: 'header', parameters: headerParams });
    }

    if (variables?.body && Object.keys(variables.body).length > 0) {
        const bodyParams = Object.keys(variables.body)
            .sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10))
            .map((key) => ({ type: 'text', text: String(variables.body[key] ?? '') }));
        templateComponents.push({ type: 'body', parameters: bodyParams });
    }

    const buttonsComponent = components.find((c) => String(c.type || '').toUpperCase() === 'BUTTONS');
    if (buttonsComponent && Array.isArray(buttonsComponent.buttons)) {
        buttonsComponent.buttons.forEach((btn, index) => {
            const btnType = String(btn.type || '').toUpperCase();
            if (btnType === 'URL' && btn.url && btn.url.includes('{{1}}')) {
                const paramText = variables?.button?.[index] || variables?.buttons?.[index] || variables?.button?.['1'] || variables?.body?.['1'];
                if (paramText) {
                    templateComponents.push({
                        type: 'button',
                        sub_type: 'url',
                        index: String(index),
                        parameters: [{ type: 'text', text: String(paramText) }],
                    });
                }
            } else if (btnType === 'FLOW' && btn.flow_id) {
                templateComponents.push({
                    type: 'button',
                    sub_type: 'flow',
                    index: String(index),
                    parameters: [{
                        type: 'action',
                        action: { flow_token: String(extraMediaData?.flow_token || btn.flow_id) },
                    }],
                });
            }
        });
    }

    const rawLang = typeof language === 'object' && language !== null ? language.code : language;
    const initialLang = onAccepted ? rawLang : await resolveTemplateLocale({
        templateName,
        preferredLang: rawLang,
        accessToken: settings.accessToken,
        businessAccountId: settings.businessAccountId,
        apiVersion,
    });
    const uniqueLocales = onAccepted ? [initialLang] : Array.from(new Set([initialLang, ...getCandidateLocales(initialLang)]));

    let metaResult = null;
    let usedLocale = initialLang;
    let lastError = null;

    for (const testLocale of uniqueLocales) {
        const payload = {
            messaging_product: 'whatsapp',
            to: cleanTo,
            type: 'template',
            ...(campaignAttemptId?{biz_opaque_callback_data:campaignAttemptId}:{}),
            template: {
                name: templateName,
                language: { code: testLocale },
                ...(templateComponents.length > 0 ? { components: templateComponents } : {}),
            },
        };

        const response = await fetch(`https://graph.facebook.com/${apiVersion}/${settings.phoneNumberId}/messages`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${settings.accessToken}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload), signal: AbortSignal.timeout(20000),
        });

        if (response.ok) {
            metaResult = await response.json();
            usedLocale = testLocale;
            const cacheKey = `${settings.businessAccountId || 'default'}:${templateName}`;
            templateLocaleCache.set(cacheKey, testLocale);
            break;
        }

        const rawText = await response.text();
        const { errorMsg, metaError } = extractMetaErrorMessage(rawText, cleanTo);
        const err = new Error(errorMsg);
        err.statusCode = response.status;
        err.details = metaError || rawText;
        lastError = err;

        const isLangMismatch =
            String(metaError?.message || rawText).includes('does not exist in') ||
            (String(metaError?.message || '').includes('Template name') && String(metaError?.message || '').includes('translation'));
        if (!isLangMismatch) throw err;
    }

    if (!metaResult) {
        throw lastError || new Error(`Failed to send template "${templateName}"`);
    }

    const messageId = metaResult.messages?.[0]?.id;
    if (!messageId) {
        throw new Error('No message ID returned from WhatsApp API');
    }

    if (onAccepted) await onAccepted({messageId, contact, held:metaResult.messages[0].message_status==='held_for_quality_assessment'});
    const formatted = buildFormattedTemplateComponents({
        templateData,
        variables,
        mediaUrl,
        templateName,
    });

    const mediaData = {
        type: 'template',
        template_name: templateName,
        template_id: templateData?.id || null,
        language: usedLocale,
        variables,
        header: formatted.formattedHeader,
        body: formatted.formattedBody,
        footer: formatted.formattedFooter,
        buttons: formatted.formattedButtons,
        original_content: formatted.originalContent,
        ...extraMediaData,
    };

    const timestamp = new Date();
    const createdMessage = await prisma.message.upsert({
        where: { id: messageId },
        update: {
            content: formatted.displayContent,
            status: 'SENT',
            messageType: 'template',
            mediaData,
        },
        create: {
            id: messageId,
            userId,
            contactId: contact.id,
            content: formatted.displayContent,
            timestamp,
            isSentByMe: true,
            isRead: false,
            status: 'SENT',
            messageType: 'template',
            mediaData,
        },
    });

    await emitSavedOutboundMessage({ userId, contact, message: createdMessage });

    return {
        messageId,
        contact,
        timestamp,
        displayContent: formatted.displayContent,
    };
}

export async function sendFlowAndPersist({
    userId,
    to,
    contactName = null,
    flowId,
    flowName = null,
    flowCta = 'Open Form',
    headerText = null,
    bodyText = 'Please complete the form below:',
    footerText = null,
    screen = null,
    flowToken = null,
    extraMediaData = {},
    onAccepted = null,
    campaignAttemptId = null,
    settings: providedSettings = null,
}) {
    const settings = providedSettings || await getUserWhatsAppSettings(userId);
    if (!settings?.accessToken || !settings?.phoneNumberId) {
        throw new Error('WhatsApp credentials not configured. Please complete Setup.');
    }

    const cleanTo = cleanPhoneNumber(to);
    const contact = await getOrCreateContact(userId, cleanTo, contactName);
    const apiVersion = settings.apiVersion || 'v23.0';
    const effectiveToken = flowToken || `flow_${flowId}_${Date.now()}`;

    const actionParameters = {
        flow_message_version: '3',
        flow_token: String(effectiveToken),
        flow_id: String(flowId),
        flow_cta: String(flowCta || 'Open Form').slice(0, 20),
        flow_action: 'navigate',
    };
    if (screen) {
        actionParameters.flow_action_payload = { screen };
    }

    const payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: cleanTo,
        type: 'interactive',
        ...(campaignAttemptId?{biz_opaque_callback_data:campaignAttemptId}:{}),
        interactive: {
            type: 'flow',
            ...(headerText ? { header: { type: 'text', text: String(headerText).slice(0, 60) } } : {}),
            body: { text: String(bodyText || 'Please complete the form below:').slice(0, 1024) },
            ...(footerText ? { footer: { text: String(footerText).slice(0, 60) } } : {}),
            action: {
                name: 'flow',
                parameters: actionParameters,
            },
        },
    };

    const response = await fetch(`https://graph.facebook.com/${apiVersion}/${settings.phoneNumberId}/messages`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${settings.accessToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(20000),
    });

    if (!response.ok) {
        const rawText = await response.text();
        const { errorMsg, metaError } = extractMetaErrorMessage(rawText, cleanTo);
        const err = new Error(errorMsg);
        err.statusCode = response.status;
        err.details = metaError || rawText;
        throw err;
    }

    const metaResult = await response.json();
    const messageId = metaResult.messages?.[0]?.id;
    if (!messageId) {
        throw new Error('No message ID returned from WhatsApp API for Flow');
    }

    if (onAccepted) await onAccepted({messageId, contact});
    const timestamp = new Date();
    const mediaData = {
        type: 'flow',
        flowId: String(flowId),
        flow_token: effectiveToken,
        flowName: flowName || `Flow ${flowId}`,
        flowCta,
        header: headerText ? { format: 'TEXT', text: headerText } : null,
        body: { text: bodyText },
        footer: footerText ? { text: footerText } : null,
        buttons: [
            {
                type: 'FLOW',
                text: flowCta,
                flow_id: String(flowId),
            },
        ],
        ...extraMediaData,
    };

    const createdMessage = await prisma.message.upsert({
        where: { id: messageId },
        update: {
            content: bodyText,
            status: 'SENT',
            messageType: 'flow',
            mediaData,
        },
        create: {
            id: messageId,
            userId,
            contactId: contact.id,
            content: bodyText,
            timestamp,
            isSentByMe: true,
            isRead: false,
            status: 'SENT',
            messageType: 'flow',
            mediaData,
        },
    });

    await emitSavedOutboundMessage({ userId, contact, message: createdMessage });

    return {
        messageId,
        flowToken: effectiveToken,
        contact,
        timestamp,
    };
}

export async function sendTextAndPersist({
    userId,
    to,
    contactName = null,
    text,
    extraMediaData = null,
    settings: providedSettings = null,
}) {
    const settings = providedSettings || await getUserWhatsAppSettings(userId);
    if (!settings?.accessToken || !settings?.phoneNumberId) {
        throw new Error('WhatsApp credentials not configured. Please complete Setup.');
    }

    const cleanTo = cleanPhoneNumber(to);
    const contact = await getOrCreateContact(userId, cleanTo, contactName);
    const apiVersion = settings.apiVersion || 'v23.0';

    const response = await fetch(`https://graph.facebook.com/${apiVersion}/${settings.phoneNumberId}/messages`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${settings.accessToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: cleanTo,
            type: 'text',
            text: { body: String(text || '') },
        }),
    });

    if (!response.ok) {
        const rawText = await response.text();
        const { errorMsg, metaError } = extractMetaErrorMessage(rawText, cleanTo);
        const err = new Error(errorMsg);
        err.statusCode = response.status;
        err.details = metaError || rawText;
        throw err;
    }

    const metaResult = await response.json();
    const messageId = metaResult.messages?.[0]?.id;
    if (!messageId) {
        throw new Error('No message ID returned from WhatsApp API for text message');
    }

    const timestamp = new Date();
    const createdMessage = await prisma.message.upsert({
        where: { id: messageId },
        update: {
            content: String(text || ''),
            status: 'SENT',
            messageType: 'text',
            ...(extraMediaData ? { mediaData: extraMediaData } : {}),
        },
        create: {
            id: messageId,
            userId,
            contactId: contact.id,
            content: String(text || ''),
            timestamp,
            isSentByMe: true,
            isRead: false,
            status: 'SENT',
            messageType: 'text',
            ...(extraMediaData ? { mediaData: extraMediaData } : {}),
        },
    });

    await emitSavedOutboundMessage({ userId, contact, message: createdMessage });

    return {
        messageId,
        contact,
        timestamp,
    };
}
