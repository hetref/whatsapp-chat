"use client";

import type { ReactNode } from "react";
import { RealtimeProvider } from "@upstash/realtime/client";

/**
 * Client-side Upstash Realtime provider scoped to authenticated workspace views.
 * Communicates strictly with Next.js `/api/realtime` via HTTP-only cookies so Redis tokens remain server-side.
 */
export function ChatRealtimeProvider({ children }: { children: ReactNode }) {
  return (
    <RealtimeProvider
      api={{
        url: "/api/realtime",
        withCredentials: true,
      }}
      maxReconnectAttempts={10}
    >
      {children}
    </RealtimeProvider>
  );
}
