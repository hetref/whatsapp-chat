import { apiFetch } from "@/src/services/api/api-client";
import type {
  BusinessProfileResponse,
  SubscriptionStatusResponse,
} from "../types/profile.types";

export const profileApi = {
  getSettingsStatus: () =>
    apiFetch<{ setupComplete: boolean }>("/api/settings/status"),

  getSubscriptionStatus: () =>
    apiFetch<SubscriptionStatusResponse>("/api/subscription/status"),

  getBusinessProfile: () =>
    apiFetch<BusinessProfileResponse>("/api/whatsapp/business-profile"),
};
