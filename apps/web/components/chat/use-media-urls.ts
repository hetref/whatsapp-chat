"use client";

import { useState, useCallback, useRef } from "react";
import type { Message } from "./types";

const MEDIA_CACHE_PREFIX = "media_url_";
const PRESIGNED_URL_DURATION_MS = 30 * 60 * 1000; // 30 minutes

export interface MediaUrlControls {
  mediaUrls: Record<string, string>;
  setMediaUrls: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  processingMedia: Set<string>;
  getCachedMediaUrl: (messageId: string) => string | null;
  setCachedMediaUrl: (messageId: string, url: string) => void;
  isCachedUrlExpired: (messageId: string) => boolean;
  processMediaUrl: (messageId: string) => Promise<void>;
  loadCachedUrlsForMessages: (messages: Message[]) => void;
}

export function useMediaUrls(): MediaUrlControls {
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  const [processingMedia, setProcessingMedia] = useState<Set<string>>(new Set());
  // Track which message IDs we've already auto-fetched so we don't repeat
  const autoFetchedRef = useRef<Set<string>>(new Set());

  const getCachedMediaUrl = useCallback((messageId: string): string | null => {
    try {
      const cached = sessionStorage.getItem(`${MEDIA_CACHE_PREFIX}${messageId}`);
      if (!cached) return null;
      const parsed: { url: string; expiresAt: number } = JSON.parse(cached);
      if (Date.now() < parsed.expiresAt) return parsed.url;
      sessionStorage.removeItem(`${MEDIA_CACHE_PREFIX}${messageId}`);
      return null;
    } catch {
      return null;
    }
  }, []);

  const setCachedMediaUrl = useCallback((messageId: string, url: string) => {
    try {
      sessionStorage.setItem(
        `${MEDIA_CACHE_PREFIX}${messageId}`,
        JSON.stringify({ url, expiresAt: Date.now() + PRESIGNED_URL_DURATION_MS })
      );
    } catch (err) {
      console.error("Error caching media URL:", err);
    }
  }, []);

  const isCachedUrlExpired = useCallback((messageId: string): boolean => {
    try {
      const cached = sessionStorage.getItem(`${MEDIA_CACHE_PREFIX}${messageId}`);
      if (!cached) return false;
      const parsed: { url: string; expiresAt: number } = JSON.parse(cached);
      return Date.now() >= parsed.expiresAt;
    } catch {
      return false;
    }
  }, []);

  const processMediaUrl = useCallback(
    async (messageId: string) => {
      if (processingMedia.has(messageId)) return;
      setProcessingMedia((prev) => new Set(prev).add(messageId));

      try {
        const response = await fetch("/api/media/refresh-url", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messageId }),
        });
        const result = await response.json();
        if (response.ok && result.success && result.mediaUrl) {
          setMediaUrls((prev) => ({ ...prev, [messageId]: result.mediaUrl }));
          setCachedMediaUrl(messageId, result.mediaUrl);
        } else {
          console.error("Failed to generate media URL:", result?.error || `HTTP ${response.status}`);
        }
      } catch (err) {
        console.error("Error processing media URL:", err);
      } finally {
        setProcessingMedia((prev) => {
          const next = new Set(prev);
          next.delete(messageId);
          return next;
        });
      }
    },
    [processingMedia, setCachedMediaUrl]
  );

  /**
   * Called when the messages list changes.
   * Loads cached URLs from sessionStorage and auto-fetches the most recent uncached ones.
   */
  const loadCachedUrlsForMessages = useCallback(
    (messages: Message[]) => {
      if (messages.length === 0) return;

      const cachedUrls: Record<string, string> = {};
      const toLoad: string[] = [];

      for (const msg of messages) {
        if (!msg.message_type || !["image", "video", "audio", "document"].includes(msg.message_type)) continue;
        const cached = getCachedMediaUrl(msg.id);
        if (cached) {
          cachedUrls[msg.id] = cached;
        } else if (!mediaUrls[msg.id] && !autoFetchedRef.current.has(msg.id)) {
          toLoad.push(msg.id);
        }
      }

      if (Object.keys(cachedUrls).length > 0) {
        setMediaUrls((prev) => ({ ...prev, ...cachedUrls }));
      }

      // Auto-fetch up to 8 recent uncached media files
      const recent = toLoad.slice(-8);
      for (const id of recent) {
        autoFetchedRef.current.add(id);
        void processMediaUrl(id);
      }
    },
    [getCachedMediaUrl, mediaUrls, processMediaUrl]
  );

  return {
    mediaUrls,
    setMediaUrls,
    processingMedia,
    getCachedMediaUrl,
    setCachedMediaUrl,
    isCachedUrlExpired,
    processMediaUrl,
    loadCachedUrlsForMessages,
  };
}
