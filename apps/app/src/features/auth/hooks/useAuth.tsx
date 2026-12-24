import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import {
  getApiBaseUrl,
  loadServerUrlOverride,
  saveServerUrlOverride,
} from "@/src/config/app-config";
import { unregisterPushNotificationsOnLogout } from "@/src/features/notifications";
import { authClient } from "../services/auth-client";
import type { AuthContextValue, AuthUser } from "../types/auth.types";

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { data: session, isPending, refetch } = authClient.useSession();
  const [configLoaded, setConfigLoaded] = useState(false);
  const [serverUrl, setServerUrlState] = useState<string>(() => getApiBaseUrl());

  useEffect(() => {
    let active = true;
    loadServerUrlOverride().then(() => {
      if (!active) return;
      setServerUrlState(getApiBaseUrl());
      setConfigLoaded(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const setServerUrl = useCallback(
    async (url: string | null) => {
      await saveServerUrlOverride(url);
      setServerUrlState(getApiBaseUrl());
      await refetch();
    },
    [refetch]
  );

  const refreshSession = useCallback(async () => {
    await refetch();
  }, [refetch]);

  const signOut = useCallback(async () => {
    await unregisterPushNotificationsOnLogout();
    try {
      await authClient.signOut();
    } finally {
      await refetch();
    }
  }, [refetch]);

  const user = (session?.user as AuthUser | undefined) ?? null;

  return (
    <AuthContext.Provider
      value={{
        user,
        isReady: configLoaded && !isPending,
        isPending,
        serverUrl,
        setServerUrl,
        refreshSession,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
