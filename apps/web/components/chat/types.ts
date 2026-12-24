/**
 * Shared TypeScript interfaces for the chat module.
 * Centralises types used across chat-window, template-selector, user-list, and related components.
 */

// Re-export broadcast types defined in broadcast-info-dialog so consumers can import from one place
export type { BroadcastRecipient, BroadcastStats } from "./broadcast-info-dialog";

// ─── WhatsApp template types ──────────────────────────────────────────────────

export interface TemplateComponent {
  type: string;
  format?: string;
  text?: string;
  buttons?: ButtonComponent[];
}

export interface ButtonComponent {
  type: string;
  text: string;
  url?: string;
  phone_number?: string;
}

export interface WhatsAppTemplate {
  id: string;
  name: string;
  language: string;
  components: TemplateComponent[];
}

// ─── Chat user ────────────────────────────────────────────────────────────────

export interface ChatUser {
  id: string;
  phone_number: string;
  name: string;
  custom_name?: string;
  whatsapp_name?: string;
  last_active: string;
}

// ─── Message ──────────────────────────────────────────────────────────────────

export interface ReactionEntry {
  emoji: string;
  from: string;
  timestamp: string;
}

export interface MediaData {
  type: string;
  id?: string;
  mime_type?: string;
  sha256?: string;
  filename?: string;
  caption?: string;
  voice?: boolean;
  media_url?: string;
  s3_uploaded?: boolean;
  s3_owner_id?: string;
  upload_timestamp?: string;
  url_refreshed_at?: string;
  template_name?: string;
  language?: string;
  header?: {
    format: string;
    media_url?: string;
    text?: string;
    filename?: string;
  };
  body?: { text?: string };
  footer?: { text?: string };
  buttons?: Array<{
    type: string;
    text: string;
    url?: string;
    phone_number?: string;
  }>;
  flow_submission?: boolean;
  flow_name?: string;
  flow_id?: string;
  flow_token?: string;
  response_data?: Record<string, unknown> | null;
}

export interface Message {
  id: string;
  sender_id: string;
  receiver_id: string;
  content: string;
  timestamp: string;
  is_sent_by_me: boolean;
  message_type?: string;
  media_data?: string | null;
  reactions?: ReactionEntry[] | null;
  isOptimistic?: boolean;
  is_read?: boolean;
  status?: string | null;
  delivered_at?: string | null;
  read_at?: string | null;
  error_message?: string | null;
  broadcast_stats?: import("./broadcast-info-dialog").BroadcastStats | null;
  recipients?: import("./broadcast-info-dialog").BroadcastRecipient[] | null;
}

// ─── Media upload ─────────────────────────────────────────────────────────────

export interface MediaFile {
  id: string;
  file: File;
  type: "image" | "document" | "audio" | "video";
  preview?: string;
  caption?: string;
  s3Key?: string;
  s3MimeType?: string;
  s3FileSize?: number;
}
