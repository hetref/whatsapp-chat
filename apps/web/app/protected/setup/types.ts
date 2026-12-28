/**
 * Shared types for the Setup page.
 */

export interface UserSettings {
  access_token_added: boolean;
  webhook_verified: boolean;
  api_version: string;
  phone_number: string | null;
  full_name: string | null;
  has_access_token: boolean;
  has_phone_number_id: boolean;
  has_business_account_id: boolean;
  has_verify_token: boolean;
  webhook_token: string | null;
  access_token?: string | null;
  phone_number_id?: string | null;
  business_account_id?: string | null;
  verify_token?: string | null;
}

export type ConflictSource = "embedded" | "manual";
export type ConflictType = "INTERNAL_WACHAT_USER" | "EXTERNAL_PROVIDER";

export interface ConflictInfo {
  type: ConflictType;
  maskedEmail?: string;
  maskedPhone?: string;
  phone?: string | null;
  phoneNumberId?: string | null;
  wabaId?: string | null;
  externalAppName?: string | null;
  source: ConflictSource;
  sessionPayload?: {
    code?: string;
    waba_id?: string;
    phone_number_id?: string;
    redirect_uri?: string;
    access_token?: string;
    display_phone_number?: string | null;
    verified_name?: string | null;
  };
  manualPayload?: {
    access_token: string;
    phone_number_id: string;
    business_account_id: string;
    api_version: string;
  };
}

export interface PhoneRegStatus {
  status?: string;
  code_verification_status?: string;
  is_connected?: boolean;
  is_verified?: boolean;
  is_pin_enabled?: boolean;
  registration_needed?: boolean;
  display_phone_number?: string;
  verified_name?: string;
  quality_rating?: string;
}

export interface WebhookTestResult {
  success: boolean;
  message: string;
  stage1_meta: {
    waba_subscribed: boolean;
    waba_subscribed_fields: string[];
    meta_registered_url: string | null;
    meta_registered_fields: string[];
    current_webhook_url: string;
    url_matches_active_domain: boolean;
    meta_error?: string | null;
  };
  stage2_simulation: {
    success: boolean;
    status_code: number;
    latency_ms: number;
    message_saved: boolean;
    contact_created: boolean;
    contact_id?: string | null;
    test_message_id: string;
    test_sender: string;
    delivered_to_user_id: string;
  };
}

export const META_APP_ID = process.env.NEXT_PUBLIC_META_APP_ID || "1825841578150241";
export const META_CONFIG_ID = process.env.NEXT_PUBLIC_META_CONFIG_ID || "2024693201673779";

export const EMBEDDED_SIGNUP_EXTRAS = {
  featureType: "whatsapp_business_app_onboarding",
  sessionInfoVersion: "3",
  version: "v4",
} as const;
