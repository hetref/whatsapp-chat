import { useCallback, useEffect } from "react";
import { Platform } from "react-native";
import { useRouter } from "expo-router";
import {
  addNotificationReceivedListener,
  addNotificationResponseReceivedListener,
  addPushTokenListener,
  getLastNotificationResponseAsync,
  isRemotePushSupportedInCurrentRuntime,
  type EventSubscription,
  type NotificationResponse,
} from "@/src/lib/notifications-client";
import {
  extractNotificationData,
  markNotificationResponseHandled,
  syncPushNotificationsForUser,
} from "../services/notifications.service";

export function usePushNotifications({
  userId,
  isReady,
}: {
  userId?: string | null;
  isReady: boolean;
}) {
  const router = useRouter();

  const navigateFromNotification = useCallback(
    (response: NotificationResponse | null | undefined) => {
      if (!response || !userId) return;
      const data = extractNotificationData(response.notification);
      if (!data) return;
      if (!markNotificationResponseHandled(response)) return;

      router.push({
        pathname: "/chat/[id]",
        params: {
          id: data.conversationId,
          ...(data.messageId ? { messageId: data.messageId } : {}),
        },
      });
    },
    [router, userId]
  );

  useEffect(() => {
    if (!isReady || !userId || !isRemotePushSupportedInCurrentRuntime()) return;

    void syncPushNotificationsForUser(userId);

    let tokenSub: EventSubscription | null = null;
    try {
      tokenSub = addPushTokenListener(() => {
        void syncPushNotificationsForUser(userId, { force: true });
      });
    } catch {
      // Expo Go on Android throws for remote push listeners; safe to skip outside Dev Builds.
    }

    return () => {
      tokenSub?.remove();
    };
  }, [isReady, userId]);

  useEffect(() => {
    if (Platform.OS === "web") return;

    const receivedSub = addNotificationReceivedListener((notification) => {
      void extractNotificationData(notification);
    });

    const responseSub = addNotificationResponseReceivedListener((response) => {
      navigateFromNotification(response);
    });

    if (isReady && userId) {
      void getLastNotificationResponseAsync()
        .then((lastResponse) => {
          navigateFromNotification(lastResponse);
        })
        .catch(() => {});
    }

    return () => {
      receivedSub.remove();
      responseSub.remove();
    };
  }, [isReady, userId, navigateFromNotification]);
}
