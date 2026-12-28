import { apiFetch } from "@/src/services/api/api-client";
import type { MediaListResponse } from "../types/media.types";

export const mediaApi = {
  getMedia: (
    params?: { type?: string; search?: string; page?: number },
    userId?: string | null
  ) => {
    const sp = new URLSearchParams();
    if (params?.type && params.type !== "all") sp.set("type", params.type);
    if (params?.search) sp.set("search", params.search);
    if (params?.page) sp.set("page", String(params.page));
    const qs = sp.toString();
    return apiFetch<MediaListResponse>(`/api/media${qs ? `?${qs}` : ""}`, {
      userId,
    });
  },

  getPresignedMediaUrls: (ids: string[], userId?: string | null) =>
    apiFetch<{ urls: Record<string, string> }>("/api/media/presigned-urls", {
      method: "POST",
      userId,
      body: JSON.stringify({ ids }),
    }),
};
