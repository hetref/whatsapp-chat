/**
 * Processes raw WhatsApp message payloads into normalized content + media data.
 * Extracted from route.ts to keep message-content parsing separate from DB/event logic.
 */

import { formatFlowReplyForChat } from "@/lib/flows/flow-submission-webhook";
import type { WhatsAppMessage } from "./types";

export interface ProcessedContent {
  content: string;
  messageType: string;
  mediaData: Record<string, unknown> | null;
}

export function processMessageContent(message: WhatsAppMessage): ProcessedContent {
  let content = "";
  let messageType: string = message.type;
  let mediaData: Record<string, unknown> | null = null;

  switch (message.type) {
    case "text":
      content = message.text?.body || "";
      break;

    case "button":
      content = message.button?.text || message.button?.payload || "[Button Response]";
      mediaData = {
        type: "button",
        text: message.button?.text || null,
        payload: message.button?.payload || null,
        context_id: message.context?.id ? String(message.context.id) : null,
      };
      break;

    case "interactive":
      if (message.interactive?.button_reply?.title) {
        content = message.interactive.button_reply.title;
        mediaData = {
          type: "button_reply",
          id: message.interactive.button_reply.id || null,
          title: message.interactive.button_reply.title,
          context_id: message.context?.id ? String(message.context.id) : null,
        };
      } else if (message.interactive?.list_reply?.title) {
        content = message.interactive.list_reply.title;
        mediaData = {
          type: "list_reply",
          id: message.interactive.list_reply.id || null,
          title: message.interactive.list_reply.title,
          context_id: message.context?.id ? String(message.context.id) : null,
        };
      } else if (message.interactive?.nfm_reply) {
        const flowReply = formatFlowReplyForChat(message.interactive.nfm_reply);
        content = flowReply.content;
        messageType = flowReply.messageType;
        mediaData = flowReply.mediaData;
      } else {
        content = "[Interactive Response]";
      }
      break;

    case "image":
      content = message.image?.caption || "[Image]";
      mediaData = {
        type: "image",
        id: message.image?.id,
        mime_type: message.image?.mime_type,
        sha256: message.image?.sha256,
        caption: message.image?.caption,
      };
      break;

    case "document":
      content = `[Document: ${message.document?.filename || "Unknown"}]`;
      mediaData = {
        type: "document",
        id: message.document?.id,
        mime_type: message.document?.mime_type,
        sha256: message.document?.sha256,
        filename: message.document?.filename,
      };
      break;

    case "audio":
      content = message.audio?.voice ? "[Voice Message]" : "[Audio]";
      mediaData = {
        type: "audio",
        id: message.audio?.id,
        mime_type: message.audio?.mime_type,
        sha256: message.audio?.sha256,
        voice: message.audio?.voice,
      };
      break;

    case "video":
      content = message.video?.caption || "[Video]";
      mediaData = {
        type: "video",
        id: message.video?.id,
        mime_type: message.video?.mime_type,
        sha256: message.video?.sha256,
        caption: message.video?.caption,
      };
      break;

    case "sticker":
      content = "[Sticker]";
      mediaData = {
        type: "sticker",
        id: message.sticker?.id,
        mime_type: message.sticker?.mime_type,
        sha256: message.sticker?.sha256,
      };
      break;

    default:
      content = `[Message: ${message.type}]`;
      console.warn("[Webhook] Non-standard message type:", message.type);
  }

  return { content, messageType, mediaData };
}
