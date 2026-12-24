import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { isRunningInExpoGo } from "expo";
import { ServerSettingsModal } from "@/src/components/common";
import { useAuth } from "@/src/features/auth";
import { syncPushNotificationsForUser } from "@/src/features/notifications";
import { getPermissionsAsync } from "@/src/lib/notifications-client";
import { useWaChatTheme } from "@/src/theme/palette";
import { getInitials } from "@/src/utils/format";
import { profileApi } from "../services/profile.service";
import type {
  BusinessProfileResponse,
  SubscriptionStatusResponse,
} from "../types/profile.types";

export function ProfileScreen() {
  const { colors } = useWaChatTheme();
  const { user, serverUrl, setServerUrl, signOut } = useAuth();
  const router = useRouter();

  const [profile, setProfile] = useState<BusinessProfileResponse | null>(null);
  const [subscription, setSubscription] =
    useState<SubscriptionStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [serverModalOpen, setServerModalOpen] = useState(false);
  const [pushStatus, setPushStatus] = useState<string>("Checking...");

  const refreshPushStatus = useCallback(async () => {
    if (Platform.OS === "web") {
      setPushStatus("Web (unsupported)");
      return;
    }
    if (Platform.OS === "android" && isRunningInExpoGo()) {
      setPushStatus("Requires Dev Build (Expo Go)");
      return;
    }
    try {
      const { status } = await getPermissionsAsync();
      setPushStatus(
        status === "granted"
          ? "Enabled"
          : status === "denied"
          ? "Permission denied"
          : "Not requested"
      );
    } catch {
      setPushStatus("Unavailable");
    }
  }, []);

  const fetchAccountDetails = useCallback(async () => {
    try {
      const [bp, sub] = await Promise.all([
        profileApi.getBusinessProfile().catch(() => null),
        profileApi.getSubscriptionStatus().catch(() => null),
      ]);
      setProfile(bp);
      setSubscription(sub);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!active) return;
      await Promise.all([fetchAccountDetails(), refreshPushStatus()]);
    })();
    return () => {
      active = false;
    };
  }, [fetchAccountDetails, refreshPushStatus]);

  const handleEnablePush = async () => {
    if (!user?.id) return;
    const result = await syncPushNotificationsForUser(user.id, { force: true });
    await refreshPushStatus();
    if (result.status === "denied") {
      Alert.alert(
        "Notifications Disabled",
        "Enable notification permissions for WaChat in your device settings.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Open Settings", onPress: () => void Linking.openSettings() },
        ]
      );
    } else if (result.status === "unsupported") {
      Alert.alert(
        "Push Notifications Unavailable",
        result.error ||
          "Remote push requires a physical device and Development Build."
      );
    } else if (result.status === "error") {
      Alert.alert(
        "Push Setup Error",
        result.error || "Could not register device token."
      );
    } else {
      Alert.alert(
        "Notifications Ready",
        "This device is registered for WaChat alerts."
      );
    }
  };

  const handleSignOut = () => {
    Alert.alert("Sign Out", "Sign out of your WaChat account?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Sign Out",
        style: "destructive",
        onPress: () => void signOut(),
      },
    ]);
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.canvas }]}>
      <View
        style={[
          styles.topBar,
          {
            backgroundColor: colors.subtle,
            borderBottomColor: colors.borderHairline,
          },
        ]}
      >
        <Pressable onPress={() => router.back()} hitSlop={10}>
          <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
        </Pressable>
        <Text style={[styles.pageTitle, { color: colors.textPrimary }]}>
          Profile & Workspace
        </Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void fetchAccountDetails();
            }}
            tintColor={colors.sage}
          />
        }
      >
        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.borderHairline },
          ]}
        >
          <View style={styles.userRow}>
            <View
              style={[
                styles.avatar,
                { backgroundColor: colors.tint, borderColor: colors.borderAccent },
              ]}
            >
              <Text style={[styles.avatarText, { color: colors.deep }]}>
                {getInitials(user?.name || user?.email)}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.userName, { color: colors.textPrimary }]}>
                {user?.name || "WaChat User"}
              </Text>
              <Text style={[styles.userEmail, { color: colors.textMuted }]}>
                {user?.email}
              </Text>
            </View>
            {subscription?.planTier ? (
              <View style={[styles.planBadge, { backgroundColor: colors.tint }]}>
                <Text style={{ color: colors.deep, fontSize: 11, fontWeight: "700" }}>
                  {subscription.planTier}
                </Text>
              </View>
            ) : null}
          </View>
        </View>

        {loading ? (
          <ActivityIndicator color={colors.sage} style={{ marginVertical: 20 }} />
        ) : (
          <>
            <View
              style={[
                styles.card,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.borderHairline,
                },
              ]}
            >
              <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
                WhatsApp Business Account
              </Text>
              {profile?.connected && profile.data ? (
                <View style={{ gap: 6 }}>
                  <Text style={[styles.infoLine, { color: colors.textSecondary }]}>
                    Verified Name: {profile.data.verified_name || "—"}
                  </Text>
                  <Text style={[styles.infoLine, { color: colors.textSecondary }]}>
                    Phone: {profile.data.display_phone_number || "—"}
                  </Text>
                  <Text style={[styles.infoLine, { color: colors.textSecondary }]}>
                    Quality: {profile.data.quality_rating || "—"} • Status:{" "}
                    {profile.data.status || "CONNECTED"}
                  </Text>
                </View>
              ) : (
                <Text style={{ color: colors.textMuted, fontSize: 13 }}>
                  {profile?.message ||
                    "WhatsApp credentials are not connected yet."}
                </Text>
              )}
            </View>

            {subscription?.usage ? (
              <View
                style={[
                  styles.card,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.borderHairline,
                  },
                ]}
              >
                <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
                  Workspace Quotas
                </Text>
                <View style={{ gap: 8 }}>
                  <Text style={[styles.infoLine, { color: colors.textSecondary }]}>
                    Contacts: {subscription.usage.contactsUsed} /{" "}
                    {subscription.usage.contactsLimit}
                  </Text>
                  <Text style={[styles.infoLine, { color: colors.textSecondary }]}>
                    Broadcast Groups: {subscription.usage.groupsUsed} /{" "}
                    {subscription.usage.groupsLimit}
                  </Text>
                  <Text style={[styles.infoLine, { color: colors.textSecondary }]}>
                    Storage: {subscription.usage.storageUsedFormatted} /{" "}
                    {subscription.usage.storageLimitFormatted}
                  </Text>
                </View>
              </View>
            ) : null}
          </>
        )}

        <Pressable
          onPress={() => void handleEnablePush()}
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.borderHairline },
          ]}
        >
          <View style={styles.serverRow}>
            <Ionicons name="notifications-outline" size={20} color={colors.sage} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
                Push Notifications
              </Text>
              <Text
                numberOfLines={1}
                style={{ color: colors.textMuted, fontSize: 12.5, marginTop: 2 }}
              >
                {pushStatus} • Tap to sync device
              </Text>
            </View>
            <Ionicons
              name="chevron-forward"
              size={18}
              color={colors.textMuted}
            />
          </View>
        </Pressable>

        <Pressable
          onPress={() => setServerModalOpen(true)}
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.borderHairline },
          ]}
        >
          <View style={styles.serverRow}>
            <Ionicons name="server-outline" size={20} color={colors.sage} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
                Backend API Server URL
              </Text>
              <Text
                numberOfLines={1}
                style={{ color: colors.textMuted, fontSize: 12.5, marginTop: 2 }}
              >
                {serverUrl || "Not configured"}
              </Text>
            </View>
            <Ionicons
              name="chevron-forward"
              size={18}
              color={colors.textMuted}
            />
          </View>
        </Pressable>

        <Pressable
          onPress={handleSignOut}
          style={({ pressed }) => [
            styles.signOutBtn,
            {
              backgroundColor: pressed ? colors.errorBg : colors.card,
              borderColor: colors.error,
            },
          ]}
        >
          <Ionicons name="log-out-outline" size={18} color={colors.error} />
          <Text style={{ color: colors.error, fontSize: 15, fontWeight: "600" }}>
            Sign Out
          </Text>
        </Pressable>
      </ScrollView>

      <ServerSettingsModal
        visible={serverModalOpen}
        currentUrl={serverUrl}
        onSave={setServerUrl}
        onClose={() => setServerModalOpen(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderBottomWidth: 1,
    gap: 12,
  },
  pageTitle: { fontSize: 18, fontWeight: "700", letterSpacing: -0.3 },
  scroll: { padding: 16, gap: 12 },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    gap: 10,
  },
  userRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  avatar: {
    width: 50,
    height: 50,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { fontSize: 17, fontWeight: "700" },
  userName: { fontSize: 16.5, fontWeight: "700" },
  userEmail: { fontSize: 13, marginTop: 2 },
  planBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  sectionTitle: { fontSize: 15, fontWeight: "700" },
  infoLine: { fontSize: 13.5 },
  serverRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  signOutBtn: {
    height: 48,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 4,
  },
});
