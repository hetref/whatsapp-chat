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

function cleanEnv(val?: string | null): string {
  return String(val || '').trim().replace(/^["']|["']$/g, '');
}

function isPlaceholder(val?: string | null): boolean {
  const cleaned = cleanEnv(val).toLowerCase();
  return !cleaned || PLACEHOLDER_VALUES.has(cleaned);
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatFieldLabel(key: string): string {
  return key.replace(/[_-]+/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatFieldValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function getSmtpConfigStatus() {
  const host = cleanEnv(process.env.SMTP_HOST || 'smtp.gmail.com');
  const port = parseInt(process.env.SMTP_PORT || '465', 10);
  const user = cleanEnv(process.env.SMTP_USER);
  let pass = cleanEnv(process.env.SMTP_PASS);
  if (pass.includes('#')) {
    pass = pass.split('#')[0].trim();
  }
  pass = pass.replace(/\s+/g, '');

  if (isPlaceholder(user) || isPlaceholder(pass)) {
    return {
      configured: false as const,
      host,
      port,
      user: null,
      reason: 'SMTP_USER and SMTP_PASS must be configured with real credentials in .env.',
    };
  }

  return {
    configured: true as const,
    host,
    port,
    user,
    pass,
  };
}

export function extractSubmitterEmail(responseData: Record<string, unknown> | null | undefined): string | null {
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

function buildFieldsTableHtml(entries: Array<[string, unknown]>): string {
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

export function getMailer() {
  const host = (process.env.SMTP_HOST || 'smtp.gmail.com').trim().replace(/^["']|["']$/g, '');
  const port = parseInt(process.env.SMTP_PORT || '465', 10);
  const user = (process.env.SMTP_USER || '').trim().replace(/^["']|["']$/g, '');
  let pass = (process.env.SMTP_PASS || '').trim();
  
  if (pass.includes('#')) {
    pass = pass.split('#')[0].trim();
  }
  pass = pass.replace(/^["']|["']$/g, '').trim().replace(/\s+/g, '');

  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: user && pass ? { user, pass } : undefined,
  });
}

export async function sendPasswordResetEmail(email: string, resetUrl: string, name?: string | null) {
  const user = (process.env.SMTP_USER || '').trim().replace(/^["']|["']$/g, '');
  const from = (process.env.SMTP_FROM || `"WaChat" <${user}>`).replace(/^["']|["']$/g, '');
  const userName = name || 'there';

  const html = `
<!DOCTYPE html>
<html>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background-color: #FAF8F5; padding: 40px 20px; color: #1c1917;">
  <div style="max-width: 520px; margin: 0 auto; background-color: #ffffff; border-radius: 16px; border: 1px solid #e7e5e4; padding: 36px; box-shadow: 0 4px 12px rgba(0,0,0,0.05);">
    <h2 style="color: #5F7C65; margin-top: 0;">Reset Your WaChat Password</h2>
    <p>Hi ${userName},</p>
    <p>We received a request to reset the password for your WaChat account. Click the button below to set a new password:</p>
    <div style="text-align: center; margin: 28px 0;">
      <a href="${resetUrl}" style="background-color: #5F7C65; color: white; padding: 12px 28px; border-radius: 8px; text-decoration: none; font-weight: 600; display: inline-block;">
        Reset Password
      </a>
    </div>
    <p style="font-size: 13px; color: #78716c; line-height: 1.5;">
      If you did not request this, you can safely ignore this email. The link will expire in 1 hour.
    </p>
    <hr style="border: none; border-top: 1px solid #f5f5f4; margin: 24px 0;" />
    <p style="font-size: 12px; color: #a8a29e; text-align: center;">
      WaChat &bull; Enterprise WhatsApp Business Platform
    </p>
  </div>
</body>
</html>
`;

  const transport = getMailer();
  return await transport.sendMail({
    from,
    to: email,
    subject: 'Reset your WaChat password',
    html,
  });
}

export interface FlowSubmissionEmailParams {
  flowName: string;
  ownerEmail?: string | null;
  ownerName?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  responseData: Record<string, unknown>;
  submittedAt: Date | string;
}

/**
 * Sends Flow completion emails to the Flow owner and optionally confirms receipt to the respondent.
 */
export async function sendFlowSubmissionEmails({
  flowName,
  ownerEmail,
  ownerName,
  contactName,
  contactPhone,
  responseData,
  submittedAt,
}: FlowSubmissionEmailParams) {
  const status = getSmtpConfigStatus();
  if (!status.configured) {
    console.warn('[Email] Skipping Flow submission email:', status.reason);
    return { ownerSent: false, submitterSent: false, skipped: true, reason: status.reason };
  }

  const fromEnv = cleanEnv(process.env.SMTP_FROM);
  const from =
    fromEnv && !fromEnv.toLowerCase().includes('your_email')
      ? fromEnv
      : `"WaChat" <${status.user}>`;

  const transport = getMailer();
  const submittedDate = new Date(submittedAt || Date.now()).toLocaleString();
  const rawData = responseData && typeof responseData === 'object' ? responseData : {};
  const displayEntries = Object.entries(rawData).filter(
    ([k]) => k !== 'flow_token' && k !== 'flowToken'
  );
  const submitterEmail = extractSubmitterEmail(rawData);
  const contact = [contactName, contactPhone].filter(Boolean).join(' | ') || 'Unknown contact';

  let ownerSent = false;
  let submitterSent = false;
  const errors: string[] = [];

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
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Failed sending owner email');
    }
  }

  const submitterEnabled = process.env.FLOW_SUBMITTER_EMAIL_ENABLED !== 'false';
  if (
    submitterEnabled &&
    submitterEmail &&
    submitterEmail.toLowerCase() !== String(ownerEmail || '').trim().toLowerCase()
  ) {
    try {
      const safeEntries = displayEntries.filter(([k]) => !SENSITIVE_KEY_PATTERN.test(k));
      const submitterGreeting =
        contactName && contactName !== submitterEmail ? `Hi ${contactName},` : 'Hello,';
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
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Failed sending respondent email');
    }
  }

  return { ownerSent, submitterSent, errors };
}
