import { apiFetch } from "@/src/services/api/api-client";
import type { WhatsAppTemplate } from "@/src/features/templates";
import type {
  ChatGroupSummary,
  ChatMessage,
  ChatUser,
} from "../types/chat.types";

export const chatApi = {
  getConversations: (userId?: string | null) =>
    apiFetch<{ conversations: ChatUser[] }>("/api/conversations", { userId }),

  getGroups: (userId?: string | null) =>
    apiFetch<{ success: boolean; groups: ChatGroupSummary[] }>("/api/groups", {
      userId,
    }),

  createGroup: (
    payload: { name: string; description?: string },
    userId?: string | null
  ) =>
    apiFetch<{ success: boolean; group?: ChatGroupSummary }>("/api/groups", {
      method: "POST",
      userId,
      body: JSON.stringify(payload),
    }),

  deleteGroup: (groupId: string, userId?: string | null) =>
    apiFetch<{ success: boolean }>(
      `/api/groups/${encodeURIComponent(groupId)}`,
      {
        method: "DELETE",
        userId,
      }
    ),

  createChat: (payload: { phoneNumber: string; customName?: string }) =>
    apiFetch<{ success: boolean; user?: ChatUser }>("/api/users/create-chat", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateContactName: (payload: { contactId: string; customName: string }) =>
    apiFetch<{ success: boolean }>("/api/users/update-name", {
      method: "POST",
      body: JSON.stringify({
        userId: payload.contactId,
        customName: payload.customName,
      }),
    }),

  deleteConversation: (contactId: string, userId?: string | null) =>
    apiFetch<{ success: boolean }>(
      `/api/conversations/${encodeURIComponent(contactId)}`,
      {
        method: "DELETE",
        userId,
      }
    ),

  getMessages: (conversationId: string, userId?: string | null, limit = 60) =>
    apiFetch<{ messages: ChatMessage[] }>(
      `/api/messages?conversationId=${encodeURIComponent(conversationId)}&limit=${limit}`,
      { userId }
    ),

  sendMessage: (
    payload: { to: string; contactId: string; message: string },
    userId?: string | null
  ) =>
    apiFetch<{ success: boolean; messageId: string; timestamp: string }>(
      "/api/send-message",
      {
        method: "POST",
        userId,
        body: JSON.stringify(payload),
      }
    ),

  markRead: (otherUserId: string, userId?: string | null) =>
    apiFetch<{ success: boolean; markedCount: number }>(
      "/api/messages/mark-read",
      {
        method: "POST",
        userId,
        body: JSON.stringify({ otherUserId }),
      }
    ),

  reactToMessage: (
    payload: { messageId: string; emoji: string },
    userId?: string | null
  ) =>
    apiFetch<{ success: boolean }>("/api/messages/react", {
      method: "POST",
      userId,
      body: JSON.stringify(payload),
    }),

  sendTemplate: (
    payload: {
      to: string;
      contactId: string;
      contactName?: string;
      templateName: string;
      templateData: WhatsAppTemplate;
      variables?: {
        header?: Record<string, string>;
        body?: Record<string, string>;
        footer?: Record<string, string>;
      };
      mediaUrl?: string;
    },
    userId?: string | null
  ) =>
    apiFetch<{ success: boolean; messageId: string }>("/api/send-template", {
      method: "POST",
      userId,
      body: JSON.stringify(payload),
    }),

  sendFlow: (
    payload: {
      to: string;
      contactId: string;
      contactName?: string;
      flowId: string;
      flowName?: string;
      flowCta?: string;
      headerText?: string;
      bodyText?: string;
    },
    userId?: string | null
  ) =>
    apiFetch<{ success: boolean; messageId?: string }>("/api/send-flow", {
      method: "POST",
      userId,
      body: JSON.stringify(payload),
    }),
};
