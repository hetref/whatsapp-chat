export type CampaignStatus = "DRAFT" | "SCHEDULED" | "SENDING" | "PAUSED" | "COMPLETED" | "CANCELLED" | "FAILED";

export type CampaignRuleTriggerType = "BUTTON_CLICK" | "KEYWORD" | "ANY_REPLY";
export type CampaignRuleActionType = "SEND_FLOW" | "SEND_TEXT" | "SEND_TEMPLATE" | "NO_ACTION";
export type CampaignDeliveryStatus =
  "ACCEPTED" | "HELD" | "UNCONFIRMED" | "PENDING" | "SENDING" | "SENT" | "DELIVERED" | "READ" | "FAILED" | "SKIPPED";
export type CampaignOutcome =
  "NO_REPLY" | "REPLIED_OTHER" | "NOT_INTERESTED" | "INTERESTED" | "FLOW_SENT" | "FORM_SUBMITTED";

export interface CampaignStats {
  total: number;
  pending: number;
  sending: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  skipped: number;
  noReply: number;
  repliedOther: number;
  notInterested: number;
  interestedPending: number;
  flowSent: number;
  formSubmitted: number;
  sentCumulative?: number;
  deliveredCumulative?: number;
  readCumulative?: number;
  deliveryRate: number;
  interestRate: number;
  conversionRate: number;
}

export interface CampaignRuleItem {
  id?: string;
  priority: number;
  name?: string | null;
  triggerType: CampaignRuleTriggerType;
  triggerValue?: string | null;
  outcomeLabel: CampaignOutcome;
  actionType: CampaignRuleActionType;
  actionConfig: Record<string, unknown>;
  isActive?: boolean;
}

export interface CampaignListItem {
  id: string;
  name: string;
  description: string | null;
  status: CampaignStatus;
  templateName: string;
  templateLanguage: string;
  templateCategory: string | null;
  scheduledAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  rules: CampaignRuleItem[];
  stats: CampaignStats;
}

export interface CampaignAnalyticsData {
  coverage: { students: number; all: number; partial: number; none: number };
  campaign: {
    live: boolean;
    wave: number;
    wavePending: number;
    pauseReason: string | null;
    health?: { checkedAt?: string; phone?: string; remaining?: number; reason?: string };
    id: string;
    name: string;
    description: string | null;
    status: CampaignStatus;
    templateName: string;
    templateLanguage: string;
    followUpDelayHours: number;
    webhookUrl: string | null;
    pushAlertsEnabled: boolean;
    emailAlertsEnabled: boolean;
    scheduledAt: string | null;
    startedAt: string | null;
    pausedAt: string | null;
    completedAt: string | null;
    createdAt: string;
    updatedAt: string;
  };
  funnel: {
    outstanding: number;
    accepted: number;
    held: number;
    unconfirmed: number;
    flowFailed: number;
    flowQueued: number;
    total: number;
    pending: number;
    sending: number;
    skipped: number;
    sent: number;
    delivered: number;
    read: number;
    failed: number;
    replied: number;
    interested: number;
    flowSent: number;
    formSubmitted: number;
  };
  outcomes: {
    formSubmitted: number;
    interestedWarm: number;
    interestedDropped: number;
    interestedPending: number;
    notInterested: number;
    repliedOther: number;
    noReply: number;
    failed: number;
    pendingOrSending: number;
  };
  rates: {
    deliveryRate: number;
    readRate: number;
    replyRate: number;
    interestRate: number;
    notInterestedRate: number;
    noReplyRate: number;
    flowCompletionRate: number;
    overallConversionRate: number;
    dropOffRate: number;
  };
  timing: {
    medianTimeToClickSec: number | null;
    medianTimeToSubmitSec: number | null;
  };
  buttonBreakdown: Array<{ label: string; count: number; percentage: number }>;
  ruleBreakdown: Array<{
    id: string;
    name: string;
    triggerType: string;
    triggerValue: string | null;
    outcomeLabel: string;
    actionType: string;
    triggeredCount: number;
  }>;
  timeline: Array<{
    bucket: string;
    sent: number;
    clicked: number;
    flowSent: number;
    submitted: number;
  }>;
}

export interface CampaignRecipientItem {
  links?: Array<{ studentId: string; role: string; school: string }>;
  flowStatus: string | null;
  decision: string | null;
  wave: number;
  batch: number;
  attempts: number;
  outboundMessageId: string | null;
  flowMessageId: string | null;
  id: string;
  campaignId: string;
  contactId: string | null;
  phoneNumber: string;
  contactName: string | null;
  variables: {
    header?: Record<string, string>;
    body?: Record<string, string>;
    footer?: Record<string, string>;
  };
  customFields: Record<string, string>;
  deliveryStatus: CampaignDeliveryStatus;
  outcome: CampaignOutcome;
  clickedButton: string | null;
  lastReplyText: string | null;
  errorMessage: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  readAt: string | null;
  buttonClickedAt: string | null;
  flowSentAt: string | null;
  flowSubmittedAt: string | null;
  failedAt: string | null;
  flowSubmission: {
    id: string;
    responseData: Record<string, unknown>;
    submittedAt: string;
  } | null;
  events?: Array<{
    id: string;
    eventType: string;
    payload: Record<string, unknown>;
    occurredAt: string;
  }>;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || Number.isNaN(seconds)) return "—";
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) {
    const m = Math.floor(seconds / 60);
    const s = Math.round(seconds % 60);
    return s > 0 ? `${m}m ${s}s` : `${m}m`;
  }
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("en-IN", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  } catch {
    return iso;
  }
}

export function formatFieldLabel(key: string): string {
  return key.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * RFC-4180 aware CSV parser handling quoted values, commas inside quotes, and CRLF.
 */
export function parseCsvText(raw: string): { headers: string[]; rows: Record<string, string>[] } {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  const text = raw.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (char === '"' && next === '"') {
        currentField += '"';
        i += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        currentField += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      currentRow.push(currentField.trim());
      currentField = "";
    } else if (char === "\r" && next === "\n") {
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell !== "")) rows.push(currentRow);
      currentRow = [];
      currentField = "";
      i += 1;
    } else if (char === "\n" || char === "\r") {
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell !== "")) rows.push(currentRow);
      currentRow = [];
      currentField = "";
    } else {
      currentField += char;
    }
  }
  currentRow.push(currentField.trim());
  if (currentRow.some((cell) => cell !== "")) rows.push(currentRow);

  if (rows.length === 0) return { headers: [], rows: [] };
  const headers = rows[0].map((h, idx) => h.trim() || `column_${idx + 1}`);
  const dataRows = rows.slice(1).map((cells) => {
    const record: Record<string, string> = {};
    headers.forEach((header, idx) => {
      record[header] = (cells[idx] ?? "").trim();
    });
    return record;
  });

  return { headers, rows: dataRows };
}

export function cleanClientPhone(input: string): string {
  let clean = String(input || "").replace(/[^\d]/g, "");
  if (clean.length === 10 && /^[6-9]/.test(clean)) {
    clean = `91${clean}`;
  }
  return clean;
}

export function isValidClientPhone(phone: string): boolean {
  const clean = cleanClientPhone(phone);
  return /^\d{7,15}$/.test(clean);
}
