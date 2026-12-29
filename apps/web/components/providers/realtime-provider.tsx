"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { RealtimeProvider } from "@upstash/realtime/client";

const RealtimeEnabledContext = createContext(false);

export function useRealtimeEnabled(): boolean {
  return useContext(RealtimeEnabledContext);
}

/**
 * Client-side Upstash Realtime provider scoped to authenticated workspace views.
 * Checks `/api/realtime/status` once on mount so unconfigured environments don't spam 503 retries.
 */
export function ChatRealtimeProvider({ children }: { children: ReactNode }) {
  const [configured, setConfigured] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/realtime/status", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { configured: false }))
      .then((data: { configured?: boolean }) => {
        if (active) setConfigured(Boolean(data?.configured));
      })
      .catch(() => {
        if (active) setConfigured(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <RealtimeEnabledContext.Provider value={configured}>
      <RealtimeProvider
        api={{
          url: "/api/realtime",
          withCredentials: true,
        }}
        maxReconnectAttempts={5}
      >
        {children}
      </RealtimeProvider>
    </RealtimeEnabledContext.Provider>
  );
}
