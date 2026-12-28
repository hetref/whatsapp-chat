import nodemailer from 'nodemailer';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PRIORITY_EMAIL_KEYS = [
    'email',
    'e_mail',
    'user_email',
    'customer_email',
    'contact_email',
    'email_address',
    'recipient_email',
];
const SENSITIVE_KEY_PATTERN = /password|passcode|pin|otp|secret|cvv/i;
const PLACEHOLDER_VALUES = new Set([
    'your_email',
    'your-email@gmail.com',
    'your_password',
    'your_app_password',
    'changeme',
]);

function cleanEnvValue(value) {
    return String(value || '').trim().replace(/^["']|["']$/g, '');
}

function isPlaceholder(value) {
    const cleaned = cleanEnvValue(value).toLowerCase();
    return !cleaned || PLACEHOLDER_VALUES.has(cleaned);
}

function escapeHtml(value) {
    return String(value)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}

function formatFieldLabel(key) {
    return String(key)
        .replace(/[_-]+/g, ' ')
        .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatFieldValue(value) {
    if (value === null || value === undefined || value === '') return '—';
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
}

/**
 * Extracts a valid submitter email address from Flow submission fields if present.
 */
export function extractSubmitterEmail(responseData) {
    if (!responseData || typeof responseData !== 'object') return null;

    const entries = Object.entries(responseData);
    for (const targetKey of PRIORITY_EMAIL_KEYS) {
        const match = entries.find(([k]) => k.toLowerCase() === targetKey);
        if (match && typeof match[1] === 'string') {
            const candidate = match[1].trim();
            if (EMAIL_REGEX.test(candidate)) return candidate;
        }
    }

    for (const [k, v] of entries) {
        if (k.toLowerCase().includes('email') && typeof v === 'string') {
            const candidate = v.trim();
            if (EMAIL_REGEX.test(candidate)) return candidate;
        }
    }

    return null;
}

/**
 * Inspects current SMTP environment configuration status without exposing secrets.
 */
export function getSmtpStatus() {
    const host = cleanEnvValue(process.env.SMTP_HOST || 'smtp.gmail.com');
    const port = Number.parseInt(process.env.SMTP_PORT || '465', 10);
    const user = cleanEnvValue(process.env.SMTP_USER);
    let pass = cleanEnvValue(process.env.SMTP_PASS);
    if (pass.includes('#')) {
        pass = pass.split('#')[0].trim();
    }
    pass = pass.replace(/\s+/g, '');

    if (isPlaceholder(user) || isPlaceholder(pass)) {
        return {
            configured: false,
            host,
            port,
            user: null,
            reason: 'SMTP_USER and SMTP_PASS must be configured with real credentials in apps/api/.env.',
        };
    }

    return {
        configured: true,
        host,
        port,
        user,
        pass,
    };
}

function getTransport() {
    const status = getSmtpStatus();
    if (!status.configured) {
        throw new Error(status.reason);
    }

    const secure = process.env.SMTP_SECURE
        ? process.env.SMTP_SECURE.toLowerCase() === 'true'
        : status.port === 465;

    return {
        user: status.user,
        transport: nodemailer.createTransport({
            host: status.host,
            port: status.port,
            secure,
            auth: { user: status.user, pass: status.pass },
            connectionTimeout: 10000,
            greetingTimeout: 10000,
            socketTimeout: 10000,
        }),
    };
}

function buildFieldsTableHtml(entries) {
    if (!entries.length) return '';
    const rows = entries
        .map(
            ([k, v]) => `
            <tr>
                <td style="padding: 10px 12px; border-bottom: 1px solid #e7e5e4; font-weight: 600; color: #57534e; width: 38%; vertical-align: top;">${escapeHtml(formatFieldLabel(k))}</td>
                <td style="padding: 10px 12px; border-bottom: 1px solid #e7e5e4; color: #1c1917; word-break: break-word;">${escapeHtml(formatFieldValue(v))}</td>
            </tr>`
        )
        .join('');

    return `
        <table style="width: 100%; border-collapse: collapse; margin: 16px 0; border: 1px solid #e7e5e4; border-radius: 8px; overflow: hidden;">
            <tbody>${rows}</tbody>
        </table>
    `;
}

/**
 * Sends Flow completion notification to the Flow owner and optional confirmation to the respondent.
 */
export async function sendFlowSubmissionEmails({
    flowName,
    ownerEmail,
    ownerName,
    contactName,
    contactPhone,
    responseData,
    submittedAt,
}) {
    const smtpStatus = getSmtpStatus();
    if (!smtpStatus.configured) {
        console.warn('[EmailService] Skipping Flow submission email:', smtpStatus.reason);
        return { ownerSent: false, submitterSent: false, skipped: true, reason: smtpStatus.reason };
    }

    const { user, transport } = getTransport();
    const fromEnv = cleanEnvValue(process.env.SMTP_FROM);
    const from = fromEnv && !fromEnv.toLowerCase().includes('your_email')
        ? fromEnv
        : `"WaChat" <${user}>`;
    const submittedDate = new Date(submittedAt || Date.now()).toLocaleString();
    const rawData = responseData && typeof responseData === 'object' ? responseData : {};
    const displayEntries = Object.entries(rawData).filter(
        ([k]) => k !== 'flow_token' && k !== 'flowToken'
    );
    const submitterEmail = extractSubmitterEmail(rawData);
    const contact = [contactName, contactPhone].filter(Boolean).join(' | ') || 'Unknown contact';

    let ownerSent = false;
    let submitterSent = false;
    const errors = [];

    // 1. Notify Flow owner
    if (ownerEmail) {
        try {
            const greeting = ownerName ? `Hi ${ownerName},` : 'Hello,';
            const responseJson = JSON.stringify(rawData, null, 2);
            const textFields = displayEntries
                .map(([k, v]) => `- ${formatFieldLabel(k)}: ${formatFieldValue(v)}`)
                .join('\n');

            await transport.sendMail({
                from,
                to: ownerEmail,
                replyTo: submitterEmail || undefined,
                subject: `New Flow submission: ${flowName}`,
                text: `${greeting}\n\nA user completed your WhatsApp Flow "${flowName}".\n\nSubmitted by: ${contact}\nSubmitted at: ${submittedDate}\n\nResponses:\n${textFields || responseJson}`,
                html: `
                    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #faf8f5; padding: 28px 16px; color: #1c1917;">
                        <div style="max-width: 580px; margin: 0 auto; background: #ffffff; border: 1px solid #e7e5e4; border-radius: 14px; padding: 28px;">
                            <div style="font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #5F7C65; margin-bottom: 6px;">WhatsApp Flow Submission</div>
                            <h2 style="margin: 0 0 12px; font-size: 20px; color: #1c1917;">${escapeHtml(flowName)}</h2>
                            <p style="margin: 0 0 14px; color: #44403c;">${escapeHtml(greeting)}</p>
                            <p style="margin: 0 0 16px; color: #44403c;">A customer completed your WhatsApp Flow. Here are the submitted details:</p>
                            <div style="background: #f5f5f4; padding: 12px 14px; border-radius: 10px; font-size: 13px; margin-bottom: 16px;">
                                <strong>Submitted by:</strong> ${escapeHtml(contact)}<br/>
                                <strong>Submitted at:</strong> ${escapeHtml(submittedDate)}
                            </div>
                            ${buildFieldsTableHtml(displayEntries)}
                            <details style="margin-top: 12px;">
                                <summary style="cursor: pointer; font-size: 12px; color: #78716c;">Raw JSON payload</summary>
                                <pre style="white-space: pre-wrap; overflow-wrap: anywhere; background: #f5f5f4; padding: 12px; border-radius: 8px; font-size: 12px; margin-top: 8px;">${escapeHtml(responseJson)}</pre>
                            </details>
                        </div>
                    </div>
                `,
            });
            ownerSent = true;
            console.log(`[EmailService] Sent Flow submission email to owner ${ownerEmail} for "${flowName}"`);
        } catch (err) {
            errors.push(`Owner email failed: ${err.message}`);
            console.error('[EmailService] Failed sending owner email:', err.message);
        }
    }

    // 2. Send confirmation to respondent if Flow collected an email (excluding sensitive fields & duplicate owner address)
    const submitterEnabled = process.env.FLOW_SUBMITTER_EMAIL_ENABLED !== 'false';
    if (
        submitterEnabled &&
        submitterEmail &&
        submitterEmail.toLowerCase() !== String(ownerEmail || '').trim().toLowerCase()
    ) {
        try {
            const safeEntries = displayEntries.filter(([k]) => !SENSITIVE_KEY_PATTERN.test(k));
            const submitterGreeting = contactName && contactName !== submitterEmail
                ? `Hi ${contactName},`
                : 'Hello,';
            const textSummary = safeEntries
                .map(([k, v]) => `- ${formatFieldLabel(k)}: ${formatFieldValue(v)}`)
                .join('\n');

            await transport.sendMail({
                from,
                to: submitterEmail,
                replyTo: ownerEmail || undefined,
                subject: `Confirmation: We received your "${flowName}" submission`,
                text: `${submitterGreeting}\n\nThank you for completing "${flowName}" via WhatsApp.\nSubmitted at: ${submittedDate}\n${textSummary ? `\nSummary:\n${textSummary}` : ''}`,
                html: `
                    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #faf8f5; padding: 28px 16px; color: #1c1917;">
                        <div style="max-width: 560px; margin: 0 auto; background: #ffffff; border: 1px solid #e7e5e4; border-radius: 14px; padding: 28px;">
                            <div style="font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #5F7C65; margin-bottom: 6px;">Submission Confirmed</div>
                            <h2 style="margin: 0 0 12px; font-size: 20px; color: #1c1917;">Thank you for completing ${escapeHtml(flowName)}</h2>
                            <p style="margin: 0 0 12px; color: #44403c;">${escapeHtml(submitterGreeting)}</p>
                            <p style="margin: 0 0 16px; color: #44403c;">Your WhatsApp Flow response was received on <strong>${escapeHtml(submittedDate)}</strong>.</p>
                            ${buildFieldsTableHtml(safeEntries)}
                            <p style="font-size: 12px; color: #78716c; margin-top: 20px;">Sent via ${escapeHtml(ownerName || 'WaChat')}</p>
                        </div>
                    </div>
                `,
            });
            submitterSent = true;
            console.log(`[EmailService] Sent Flow confirmation email to respondent ${submitterEmail} for "${flowName}"`);
        } catch (err) {
            errors.push(`Submitter email failed: ${err.message}`);
            console.error('[EmailService] Failed sending respondent email:', err.message);
        }
    }

    return { ownerSent, submitterSent, errors };
}

/**
 * Backwards-compatible wrapper for Flow submission emails.
 */
export async function sendFlowSubmissionEmail(params) {
    return sendFlowSubmissionEmails(params);
}
