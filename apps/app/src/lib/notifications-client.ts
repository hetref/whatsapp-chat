import {
  AndroidImportance,
  addNotificationReceivedListener,
  addNotificationResponseReceivedListener,
  addPushTokenListener,
  getExpoPushTokenAsync,
  getLastNotificationResponseAsync,
  getPermissionsAsync,
  requestPermissionsAsync,
  setNotificationChannelAsync,
  setNotificationHandler,
  type EventSubscription,
  type Notification,
  type NotificationResponse,
} from "expo-notifications";
import * as Device from "expo-device";
import Constants from "expo-constants";
import { isRunningInExpoGo } from "expo";
import { Platform } from "react-native";

setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

export function isRemotePushSupportedInCurrentRuntime(): boolean {
  if (Platform.OS === "web" || !Device.isDevice) return false;
  if (Platform.OS === "android" && isRunningInExpoGo()) return false;
  return true;
}

export async function ensureAndroidNotificationChannels(): Promise<void> {
  if (Platform.OS !== "android") return;

  await setNotificationChannelAsync("messages", {
    name: "Messages & Reactions",
    importance: AndroidImportance.MAX,
    vibrationPattern: [0, 220, 120, 220],
    lightColor: "#2D583F",
  });

  await setNotificationChannelAsync("default", {
    name: "General",
    importance: AndroidImportance.DEFAULT,
  });
}

export function getExpoEasProjectId(): string | undefined {
  return (
    Constants.easConfig?.projectId ??
    Constants.expoConfig?.extra?.eas?.projectId
  );
}

export function getDeviceMetadata(): {
  platform: "android" | "ios" | null;
  deviceName?: string;
  appVersion?: string;
} {
  const platform =
    Platform.OS === "ios"
      ? "ios"
      : Platform.OS === "android"
      ? "android"
      : null;

  return {
    platform,
    deviceName: Device.modelName || Device.deviceName || undefined,
    appVersion: Constants.expoConfig?.version || undefined,
  };
}

export {
  addNotificationReceivedListener,
  addNotificationResponseReceivedListener,
  addPushTokenListener,
  getExpoPushTokenAsync,
  getLastNotificationResponseAsync,
  getPermissionsAsync,
  requestPermissionsAsync,
  type EventSubscription,
  type Notification,
  type NotificationResponse,
};
