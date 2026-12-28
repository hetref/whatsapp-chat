import { STORAGE_KEYS } from "@/src/constants/storage-keys";
import { apiFetch } from "@/src/services/api/api-client";
import { getStoredItem, setStoredItem } from "@/src/services/storage/secure-storage";
import {
  ensureAndroidNotificationChannels,
  getDeviceMetadata,
  getExpoEasProjectId,
  getExpoPushTokenAsync,
  getPermissionsAsync,
  isRemotePushSupportedInCurrentRuntime,
  requestPermissionsAsync,
  type Notification,
  type NotificationResponse,
} from "@/src/lib/notifications-client";
import type {
  PushNotificationData,
  PushRegistrationResult,
} from "../types/notifications.types";

interface StoredPushState {
  userId: string;
  token: string;
}

let sessionSyncedState: StoredPushState | null = null;
let lastHandledNotificationId: string | null = null;

async function readStoredPushState(): Promise<StoredPushState | null> {
  try {
    const raw = await getStoredItem(STORAGE_KEYS.PUSH_REGISTRATION_STATE);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredPushState>;
    if (parsed?.userId && parsed?.token) {
      return { userId: String(parsed.userId), token: String(parsed.token) };
    }
    return null;
  } catch {
    return null;
  }
}

async function writeStoredPushState(state: StoredPushState | null): Promise<void> {
  sessionSyncedState = state;
  await setStoredItem(
    STORAGE_KEYS.PUSH_REGISTRATION_STATE,
    state ? JSON.stringify(state) : null
  );
}

export const pushApi = {
  registerPushToken: (payload: {
    token: string;
    platform: "android" | "ios";
    deviceName?: string;
    appVersion?: string;
  }) =>
    apiFetch<{ success: boolean }>("/api/notifications/register", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updatePushToken: (payload: {
    token: string;
    isActive?: boolean;
    deviceName?: string;
    appVersion?: string;
  }) =>
    apiFetch<{ success: boolean }>("/api/notifications/token", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  unregisterPushToken: (token: string) =>
    apiFetch<{ success: boolean; deactivated?: number }>(
      "/api/notifications/unregister",
      {
        method: "POST",
        body: JSON.stringify({ token }),
      }
    ),
};

export async function registerForPushNotificationsDetailed(): Promise<PushRegistrationResult> {
  if (!isRemotePushSupportedInCurrentRuntime()) {
    return {
      status: "unsupported",
      token: null,
      error:
        "Remote push notifications require a physical device and Development Build.",
    };
  }

  try {
    await ensureAndroidNotificationChannels();

    const { status: existingStatus } = await getPermissionsAsync();
    let finalStatus = existingStatus;

    if (existingStatus !== "granted") {
      const { status } = await requestPermissionsAsync();
      finalStatus = status;
    }

    if (finalStatus !== "granted") {
      return {
        status: "denied",
        token: null,
        error: "Notification permission was denied.",
      };
    }

    const projectId = getExpoEasProjectId();
    if (!projectId) {
      return {
        status: "error",
        token: null,
        error: "Expo EAS projectId is missing in app configuration.",
      };
    }

    const tokenResponse = await getExpoPushTokenAsync({ projectId });
    if (!tokenResponse?.data) {
      return {
        status: "error",
        token: null,
        error: "Expo push token response was empty.",
      };
    }

    return {
      status: "granted",
      token: tokenResponse.data,
    };
  } catch (err) {
    return {
      status: "error",
      token: null,
      error:
        err instanceof Error
          ? err.message
          : "Failed to generate Expo push token.",
    };
  }
}

export async function syncPushNotificationsForUser(
  userId: string,
  options: { force?: boolean } = {}
): Promise<PushRegistrationResult> {
  if (!userId) {
    return { status: "error", token: null, error: "Authenticated user required." };
  }

  const registration = await registerForPushNotificationsDetailed();
  if (registration.status !== "granted" || !registration.token) {
    return registration;
  }

  const { platform, deviceName, appVersion } = getDeviceMetadata();
  if (!platform) {
    return { status: "unsupported", token: null };
  }

  const token = registration.token;
  const cached = sessionSyncedState ?? (await readStoredPushState());

  if (
    !options.force &&
    sessionSyncedState &&
    sessionSyncedState.userId === userId &&
    sessionSyncedState.token === token
  ) {
    return registration;
  }

  try {
    await pushApi.registerPushToken({
      token,
      platform,
      deviceName,
      appVersion,
    });
    await writeStoredPushState({ userId, token });
  } catch (err) {
    if (cached && cached.token === token && cached.userId === userId) {
      sessionSyncedState = cached;
    }
    console.warn(
      "[Push Notifications] Backend token registration failed:",
      err instanceof Error ? err.message : err
    );
  }

  return registration;
}

export async function unregisterPushNotificationsOnLogout(): Promise<void> {
  const cached = sessionSyncedState ?? (await readStoredPushState());
  const token = cached?.token;
  await writeStoredPushState(null);

  if (!token) return;

  try {
    await pushApi.unregisterPushToken(token);
  } catch (err) {
    console.warn(
      "[Push Notifications] Failed to deactivate token on logout:",
      err instanceof Error ? err.message : err
    );
  }
}

export function extractNotificationData(
  notification: Notification | null | undefined
): PushNotificationData | null {
  if (!notification) return null;
  const raw = notification.request?.content?.data as
    | Record<string, unknown>
    | undefined;
  if (!raw || typeof raw !== "object") return null;

  const conversationId =
    typeof raw.conversationId === "string" ? raw.conversationId.trim() : "";
  if (!conversationId) return null;

  const type = raw.type === "reaction" ? "reaction" : "message";
  const messageId =
    typeof raw.messageId === "string" && raw.messageId.trim()
      ? raw.messageId.trim()
      : undefined;

  return { type, conversationId, messageId };
}

export function markNotificationResponseHandled(
  response: NotificationResponse | null | undefined
): boolean {
  const id = response?.notification?.request?.identifier;
  if (!id) return false;
  if (lastHandledNotificationId === id) return false;
  lastHandledNotificationId = id;
  return true;
}
