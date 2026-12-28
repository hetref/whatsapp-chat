import Constants from "expo-constants";
import { Platform } from "react-native";
import { STORAGE_KEYS } from "@/src/constants/storage-keys";
import { getStoredItem, setStoredItem } from "@/src/services/storage/secure-storage";

let cachedOverrideUrl: string | null = null;

function sanitizeUrl(url?: string | null): string | null {
  const trimmed = String(url || "").trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  if (!/^https?:\/\//i.test(trimmed)) return `http://${trimmed}`;
  return trimmed;
}

/**
 * Infers the developer machine LAN URL pointing directly to the Express API backend (port 4000)
 * so Android runs standalone without requiring the Next.js web frontend.
 */
export function inferServerUrl(): string | null {
  if (Platform.OS === "web" && typeof window !== "undefined") {
    const protocol = window.location.protocol || "http:";
    const host = window.location.hostname;
    if (host) {
      return `${protocol}//${host}:4000`;
    }
  }

  const hostUri =
    Constants.expoConfig?.hostUri ||
    (Constants as unknown as { manifest2?: { extra?: { expoGo?: { debuggerHost?: string } } } })
      ?.manifest2?.extra?.expoGo?.debuggerHost ||
    null;

  if (!hostUri) return null;
  const host = hostUri.split(":")[0];
  if (
    !host ||
    host === "localhost" ||
    host === "127.0.0.1" ||
    host.endsWith(".exp.direct")
  ) {
    return null;
  }
  return `http://${host}:4000`;
}

export async function loadServerUrlOverride(): Promise<string | null> {
  const stored = await getStoredItem(STORAGE_KEYS.SERVER_URL_OVERRIDE);
  cachedOverrideUrl = sanitizeUrl(stored);
  return cachedOverrideUrl;
}

export async function saveServerUrlOverride(url: string | null): Promise<string | null> {
  const clean = sanitizeUrl(url);
  cachedOverrideUrl = clean;
  await setStoredItem(STORAGE_KEYS.SERVER_URL_OVERRIDE, clean);
  return clean;
}

/**
 * Resolves the active WaChat backend API URL (Express on port 4000).
 * Precedence: runtime override -> EXPO_PUBLIC_API_URL -> Metro LAN IP:4000 -> EXPO_PUBLIC_BETTER_AUTH_URL.
 */
export function getApiBaseUrl(): string {
  return getApiUrlStatus().baseUrl;
}

export function getApiUrlStatus(): {
  baseUrl: string;
  source: "override" | "env" | "better_auth_env" | "inferred" | "missing";
} {
  if (cachedOverrideUrl) return { baseUrl: cachedOverrideUrl, source: "override" };

  const envUrl = sanitizeUrl(process.env.EXPO_PUBLIC_API_URL);
  if (envUrl) return { baseUrl: envUrl, source: "env" };

  const inferred = inferServerUrl();
  if (inferred) return { baseUrl: inferred, source: "inferred" };

  const betterAuthEnvUrl = sanitizeUrl(process.env.EXPO_PUBLIC_BETTER_AUTH_URL);
  if (betterAuthEnvUrl) return { baseUrl: betterAuthEnvUrl, source: "better_auth_env" };

  return { baseUrl: "", source: "missing" };
}
