import { apiFetch } from "@/src/services/api/api-client";
import type { WhatsAppTemplate } from "../types/templates.types";

export interface CreateTemplatePayload {
  name: string;
  category: "MARKETING" | "UTILITY" | "AUTHENTICATION";
  language: string;
  components: {
    type: "HEADER" | "BODY" | "FOOTER" | "BUTTONS";
    format?: "TEXT";
    text?: string;
    add_security_recommendation?: boolean;
    code_expiration_minutes?: number;
    buttons?: {
      type: "OTP";
      otp_type: "COPY_CODE" | "ONE_TAP";
      text?: string;
    }[];
  }[];
}

export const templatesApi = {
  getTemplates: (userId?: string | null) =>
    apiFetch<{ success: boolean; data: WhatsAppTemplate[] }>("/api/templates", {
      userId,
    }),

  createTemplate: (payload: CreateTemplatePayload, userId?: string | null) =>
    apiFetch<{ success: boolean; data?: WhatsAppTemplate; error?: string }>(
      "/api/templates",
      {
        method: "POST",
        userId,
        body: JSON.stringify(payload),
      }
    ),

  deleteTemplate: (name: string, userId?: string | null) =>
    apiFetch<{ success: boolean; error?: string }>(
      `/api/templates?name=${encodeURIComponent(name)}`,
      {
        method: "DELETE",
        userId,
      }
    ),
};
