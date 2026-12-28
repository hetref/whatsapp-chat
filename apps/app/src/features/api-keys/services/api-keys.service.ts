import { apiFetch } from "@/src/services/api/api-client";
import type { ApiKeyItem } from "../types/api-keys.types";

export const apiKeysApi = {
  getApiKeys: (userId?: string | null) =>
    apiFetch<{ success: boolean; data: ApiKeyItem[] }>("/api/api-keys", {
      userId,
    }),

  createApiKey: (name: string, userId?: string | null) =>
    apiFetch<{
      success: boolean;
      data: {
        id: string;
        name: string;
        key: string;
        prefix: string;
        created_at: string;
      };
    }>("/api/api-keys", {
      method: "POST",
      userId,
      body: JSON.stringify({ name }),
    }),

  revealApiKey: (id: string, userId?: string | null) =>
    apiFetch<{ success: boolean; data: { key: string } }>(
      `/api/api-keys?reveal=${encodeURIComponent(id)}`,
      { userId }
    ),

  revokeApiKey: (id: string, userId?: string | null) =>
    apiFetch<{ success: boolean }>(`/api/api-keys?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
      userId,
    }),
};
