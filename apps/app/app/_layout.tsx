import { useEffect } from "react";
import { Stack, useRouter, useSegments, type Href } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider, useAuth } from "@/src/features/auth";
import { usePushNotifications } from "@/src/features/notifications";
import { useWaChatTheme } from "@/src/theme/palette";

function AuthNavigationGate() {
  const { user, isReady } = useAuth();
  const segments = useSegments();
  const router = useRouter();
  const { colors, isDark } = useWaChatTheme();

  usePushNotifications({ userId: user?.id, isReady });

  useEffect(() => {
    if (!isReady) return;
    const segs = segments as string[];
    const inAuthGroup = segs[0] === "(auth)";
    const isRootEntry = segs.length === 0 || segs[0] === "index";

    if (!user && !inAuthGroup) {
      router.replace("/(auth)/sign-in" as Href);
    } else if (user && (inAuthGroup || isRootEntry)) {
      router.replace("/(tabs)" as Href);
    }
  }, [isReady, user, segments, router]);

  return (
    <>
      <StatusBar style={isDark ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.canvas },
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="(auth)" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="chat/[id]" />
        <Stack.Screen name="profile" />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <AuthNavigationGate />
      </AuthProvider>
    </SafeAreaProvider>
  );
}
