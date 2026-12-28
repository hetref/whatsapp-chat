/**
 * TypeScript interfaces for the WhatsApp webhook payload.
 * Extracted from route.ts to keep the route handler lean.
 */

export interface WhatsAppContact {
  wa_id: string;
  profile?: {
    name: string;
  };
}

export interface MediaInfo {
  id: string;
  mime_type: string;
  sha256: string;
  filename?: string;
  caption?: string;
  voice?: boolean;
}

export interface WhatsAppReaction {
  message_id: string;
  emoji?: string;
}

export interface WhatsAppMessage {
  id: string;
  from: string;
  timestamp: string;
  type:
    | "text"
    | "image"
    | "document"
    | "audio"
    | "video"
    | "sticker"
    | "reaction"
    | "button"
    | "interactive";
  text?: { body: string };
  image?: MediaInfo;
  document?: MediaInfo;
  audio?: MediaInfo;
  video?: MediaInfo;
  sticker?: MediaInfo;
  reaction?: WhatsAppReaction;
  button?: { text: string; payload?: string };
  interactive?: {
    type: string;
    button_reply?: { id: string; title: string };
    list_reply?: { id: string; title: string; description?: string };
    nfm_reply?: { name: string; body: string; response_json: string };
  };
  context?: { id: string };
}
