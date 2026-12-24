import { Platform } from "react-native";
import { getApiBaseUrl } from "@/src/config/app-config";
import {
  getBearerTokenHeader,
  getSessionCookieHeader,
} from "@/src/features/auth/services/auth-client";

export class ApiRequestError extends Error {
  status: number;
  details?: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.details = details;
  }
}

interface RequestOptions extends Omit<RequestInit, "headers"> {
  headers?: Record<string, string>;
  userId?: string | null;
}

/**
 * Authenticated HTTP client calling the existing WaChat Express backend.
 * Attaches awaited Better Auth SecureStore cookies + Bearer token for native and web compatibility.
 */
export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    throw new ApiRequestError(
      "WaChat Server URL is not configured. Configure it in Server Settings.",
      0
    );
  }

  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${baseUrl}${normalizedPath}`;
  const isWeb = Platform.OS === "web";
  const [cookie, bearer] = await Promise.all([
    getSessionCookieHeader(),
    getBearerTokenHeader(),
  ]);

  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(options.body && !(options.body instanceof FormData)
      ? { "Content-Type": "application/json" }
      : {}),
    ...(!isWeb && cookie ? { Cookie: cookie } : {}),
    ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
    ...(!isWeb ? { "expo-origin": "wachat://" } : {}),
    ...(options.userId ? { "x-user-id": options.userId } : {}),
    ...options.headers,
  };

  const response = await fetch(url, {
    ...options,
    headers,
    ...(isWeb ? { credentials: "include" as const } : {}),
  });

  const text = await response.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { message: text };
  }

  if (!response.ok) {
    const errMsg =
      json?.error?.message ||
      (typeof json?.error === "string" ? json.error : null) ||
      json?.message ||
      `Request failed (${response.status})`;
    throw new ApiRequestError(errMsg, response.status, json);
  }

  return json as T;
}
