import { Platform } from "react-native";
import { createAuthClient } from "better-auth/react";
import { expoClient } from "@better-auth/expo/client";
import * as SecureStore from "expo-secure-store";
import { getApiBaseUrl } from "@/src/config/app-config";
import { STORAGE_KEYS, STORAGE_PREFIX } from "@/src/constants/storage-keys";
import { getStoredItem, setStoredItem } from "@/src/services/storage/secure-storage";

const isWeb = Platform.OS === "web";

async function setBearerToken(token: string | null): Promise<void> {
  await setStoredItem(STORAGE_KEYS.BEARER_TOKEN, token);
}

export async function getBearerTokenHeader(): Promise<string> {
  return (await getStoredItem(STORAGE_KEYS.BEARER_TOKEN)) || "";
}

/**
 * Better Auth client configured for both:
 * - Native (Android / iOS) via @better-auth/expo + SecureStore cookies & Bearer token
 * - Expo Web via browser credentials + Bearer token fallback
 */
export const authClient = createAuthClient({
  baseURL: getApiBaseUrl() || "https://unconfigured.wachat.invalid",
  plugins: isWeb
    ? []
    : [
        expoClient({
          scheme: "wachat",
          storagePrefix: STORAGE_PREFIX,
          storage: SecureStore,
        }),
      ],
  fetchOptions: {
    ...(isWeb ? { credentials: "include" as const } : {}),
    customFetchImpl: async (input, init) => {
      const base = getApiBaseUrl();
      if (!base) {
        throw new Error(
          "Server URL is not configured. Tap Server Settings to enter your WaChat URL."
        );
      }

      const rawUrl =
        typeof input === "string"
          ? input
          : input instanceof URL
          ? input.toString()
          : input.url;
      const rewrittenUrl = rawUrl.replace(
        /^https?:\/\/unconfigured\.wachat\.invalid/i,
        base
      );

      const headers = new Headers(init?.headers || {});
      const bearer = await getBearerTokenHeader();
      if (bearer && !headers.has("authorization")) {
        headers.set("Authorization", `Bearer ${bearer}`);
      }

      const response = await fetch(rewrittenUrl, {
        ...init,
        headers,
        ...(isWeb ? { credentials: "include" } : {}),
      });

      const authTokenHeader = response.headers.get("set-auth-token");
      if (authTokenHeader) {
        await setBearerToken(authTokenHeader);
      }
      if (rewrittenUrl.includes("/sign-out") && response.ok) {
        await setBearerToken(null);
      }

      return response;
    },
  },
});

export async function getSessionCookieHeader(): Promise<string> {
  if (isWeb) return "";
  try {
    const cookieFn = (
      authClient as unknown as { getCookie?: () => Promise<string> | string | null }
    ).getCookie;
    const result = await cookieFn?.();
    return typeof result === "string" ? result : "";
  } catch {
    return "";
  }
}

export async function requestPasswordReset(email: string) {
  const base = getApiBaseUrl();
  if (!base) {
    return {
      data: null,
      error: { message: "Server URL is not configured." },
    };
  }

  try {
    const res = await fetch(`${base}/api/auth/request-password-reset`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(!isWeb ? { "expo-origin": "wachat://" } : {}),
      },
      ...(isWeb ? { credentials: "include" as const } : {}),
      body: JSON.stringify({
        email: email.trim(),
        redirectTo: `${base}/reset-password`,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        data: null,
        error: { message: json?.message || json?.error || "Failed to send reset link" },
      };
    }
    return { data: json, error: null };
  } catch (err) {
    return {
      data: null,
      error: { message: err instanceof Error ? err.message : "Network error" },
    };
  }
}
