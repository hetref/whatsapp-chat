/**
 * Types for the Profile page — WhatsApp Business Profile, Insights, and security.
 */

export interface WhatsAppBusinessProfileData {
  phone_number_id: string;
  business_account_id: string | null;
  display_phone_number: string;
  verified_name: string;
  quality_rating: string;
  code_verification_status: string;
  status: string;
  name_status?: string;
  new_display_name?: string | null;
  new_name_status?: string | null;
  has_pending_name_change?: boolean;
  pending_display_name?: string | null;
  decision_reasons?: string[] | string | null;
  account_mode?: string;
  is_official_business_account: boolean;
  about: string;
  address: string;
  description: string;
  email: string;
  profile_picture_url: string | null;
  websites: string[];
  vertical: string;
  waba_name?: string | null;
  timezone?: string | null;
  currency?: string | null;
  webhook_verified?: boolean;
  user?: {
    id: string;
    name: string | null;
    email: string | null;
    image: string | null;
  } | null;
}

export interface InsightsData {
  range: string;
  dateRange: { start: string; end: string; label: string; days: number };
  quality: { rating: string; status: string; throughput: string; historyText: string };
  allMessages: {
    sent: number;
    delivered: number;
    received: number;
    read: number;
    deliveryRate: number;
    readRate: number;
  };
  messagesDelivered: {
    total: number;
    marketing: number;
    marketingLite: number;
    utility: number;
    authentication: number;
    authenticationInternational: number;
    aiProvider: number;
    service: number;
  };
  freeMessagesDelivered: {
    total: number;
    freeCustomerService: number;
    freeEntryPoint: number;
  };
  paidMessagesDelivered: {
    total: number;
    marketing: number;
    marketingLite: number;
    utility?: number;
    authentication?: number;
    authenticationInternational?: number;
    aiProvider?: number;
    service?: number;
  };
  approximateTotalCharges: {
    currency: string;
    totalFormatted: string;
    marketing: string;
    marketingLite: string;
    utility?: string;
    authentication?: string;
    authenticationInternational?: string;
    aiProvider?: string;
    service?: string;
  };
  timelineCount?: number;
}

export const META_VERTICALS = [
  { value: "UNDEFINED", label: "Select a Category" },
  { value: "PROF_SERVICES", label: "Professional Services" },
  { value: "AUTO", label: "Automotive" },
  { value: "BEAUTY", label: "Beauty, Spa and Salon" },
  { value: "APPAREL", label: "Clothing and Apparel" },
  { value: "EDU", label: "Education" },
  { value: "ENTERTAIN", label: "Entertainment" },
  { value: "EVENT_PLAN", label: "Event Planning and Service" },
  { value: "FINANCE", label: "Finance and Banking" },
  { value: "GROCERY", label: "Food and Grocery" },
  { value: "GOVT", label: "Public Service" },
  { value: "HOTEL", label: "Hotel and Lodging" },
  { value: "HEALTH", label: "Medical and Health" },
  { value: "NONPROFIT", label: "Non-profit" },
  { value: "RESTAURANT", label: "Restaurant" },
  { value: "RETAIL", label: "Shopping and Retail" },
  { value: "TRAVEL", label: "Travel and Transportation" },
  { value: "OTHER", label: "Other" },
] as const;

export function getQualityBadgeColor(rating?: string): string {
  switch (rating?.toUpperCase()) {
    case "GREEN":
      return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/25";
    case "YELLOW":
      return "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/25";
    case "RED":
      return "bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/25";
    default:
      return "bg-stone-500/10 text-stone-700 dark:text-stone-400 border-stone-500/25";
  }
}
