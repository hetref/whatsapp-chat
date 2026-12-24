import React, { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Link, useRouter, type Href } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { ServerSettingsModal } from "@/src/components/common";
import { WaChatLogo } from "@/src/components/ui";
import { useWaChatTheme } from "@/src/theme/palette";
import { useAuth } from "../hooks/useAuth";
import { authClient } from "../services/auth-client";

export function SignInScreen() {
  const { colors } = useWaChatTheme();
  const { serverUrl, setServerUrl, refreshSession } = useAuth();
  const router = useRouter();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serverModalVisible, setServerModalVisible] = useState(false);

  const handleSignIn = async () => {
    setError(null);
    if (!email.trim() || !password) {
      setError("Please enter your email and password.");
      return;
    }

    setLoading(true);
    try {
      const result = await authClient.signIn.email({
        email: email.trim(),
        password,
      });

      if (result.error) {
        setError(result.error.message || "Invalid email or password.");
        setLoading(false);
        return;
      }

      await refreshSession();
      router.replace("/(tabs)" as Href);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to connect to WaChat server."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.canvas }]}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.header}>
            <WaChatLogo size={54} />
            <Text style={[styles.brand, { color: colors.textPrimary }]}>
              WaChat
            </Text>
            <Text style={[styles.heading, { color: colors.textPrimary }]}>
              Welcome back
            </Text>
            <Text style={[styles.subheading, { color: colors.textMuted }]}>
              Sign in with your Better Auth account to manage WhatsApp chats &
              Flows.
            </Text>
          </View>

          <View
            style={[
              styles.card,
              { backgroundColor: colors.card, borderColor: colors.borderHairline },
            ]}
          >
            {error ? (
              <View
                style={[
                  styles.errorBox,
                  { backgroundColor: colors.errorBg, borderColor: colors.error },
                ]}
              >
                <Ionicons name="alert-circle" size={16} color={colors.error} />
                <Text style={[styles.errorText, { color: colors.error }]}>
                  {error}
                </Text>
              </View>
            ) : null}

            <View style={styles.fieldGroup}>
              <Text style={[styles.label, { color: colors.textSecondary }]}>
                Email address
              </Text>
              <TextInput
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                style={[
                  styles.input,
                  {
                    color: colors.textPrimary,
                    backgroundColor: colors.subtle,
                    borderColor: colors.borderHairline,
                  },
                ]}
              />
            </View>

            <View style={styles.fieldGroup}>
              <View style={styles.labelRow}>
                <Text style={[styles.label, { color: colors.textSecondary }]}>
                  Password
                </Text>
                <Link href="/(auth)/forgot-password" asChild>
                  <Pressable>
                    <Text style={[styles.linkText, { color: colors.deep }]}>
                      Forgot password?
                    </Text>
                  </Pressable>
                </Link>
              </View>

              <View
                style={[
                  styles.passwordWrap,
                  {
                    backgroundColor: colors.subtle,
                    borderColor: colors.borderHairline,
                  },
                ]}
              >
                <TextInput
                  value={password}
                  onChangeText={setPassword}
                  placeholder="Enter your password"
                  placeholderTextColor={colors.textMuted}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  style={[styles.passwordInput, { color: colors.textPrimary }]}
                />
                <Pressable
                  onPress={() => setShowPassword((prev) => !prev)}
                  hitSlop={8}
                >
                  <Ionicons
                    name={showPassword ? "eye-off-outline" : "eye-outline"}
                    size={20}
                    color={colors.textMuted}
                  />
                </Pressable>
              </View>
            </View>

            <Pressable
              onPress={handleSignIn}
              disabled={loading}
              style={({ pressed }) => [
                styles.primaryBtn,
                {
                  backgroundColor: pressed ? colors.sageHover : colors.sage,
                  opacity: loading ? 0.75 : 1,
                },
              ]}
            >
              {loading ? (
                <ActivityIndicator color="#FAF8F5" />
              ) : (
                <>
                  <Text style={styles.primaryBtnText}>Sign in</Text>
                  <Ionicons name="arrow-forward" size={17} color="#FAF8F5" />
                </>
              )}
            </Pressable>

            <View style={styles.footerRow}>
              <Text style={[styles.footerText, { color: colors.textMuted }]}>
                Don&apos;t have an account?{" "}
              </Text>
              <Link href="/(auth)/sign-up" asChild>
                <Pressable>
                  <Text style={[styles.linkText, { color: colors.deep }]}>
                    Create account
                  </Text>
                </Pressable>
              </Link>
            </View>
          </View>

          <Pressable
            onPress={() => setServerModalVisible(true)}
            style={[
              styles.serverPill,
              {
                backgroundColor: colors.subtle,
                borderColor: colors.borderHairline,
              },
            ]}
          >
            <Ionicons name="server-outline" size={14} color={colors.sage} />
            <Text
              numberOfLines={1}
              style={[styles.serverPillText, { color: colors.textSecondary }]}
            >
              Server: {serverUrl || "Not configured (tap to set)"}
            </Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>

      <ServerSettingsModal
        visible={serverModalVisible}
        currentUrl={serverUrl}
        onSave={setServerUrl}
        onClose={() => setServerModalVisible(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: {
    flexGrow: 1,
    justifyContent: "center",
    padding: 20,
    gap: 18,
  },
  header: {
    alignItems: "center",
    gap: 6,
  },
  brand: {
    fontSize: 18,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  heading: {
    fontSize: 26,
    fontWeight: "700",
    marginTop: 6,
    letterSpacing: -0.5,
  },
  subheading: {
    fontSize: 13.5,
    textAlign: "center",
    lineHeight: 20,
    maxWidth: 320,
  },
  card: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 20,
    gap: 16,
  },
  errorBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  errorText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
  },
  fieldGroup: {
    gap: 6,
  },
  labelRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  label: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  input: {
    height: 48,
    borderRadius: 13,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 15,
  },
  passwordWrap: {
    height: 48,
    borderRadius: 13,
    borderWidth: 1,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  passwordInput: {
    flex: 1,
    fontSize: 15,
  },
  primaryBtn: {
    height: 48,
    borderRadius: 13,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 4,
  },
  primaryBtnText: {
    color: "#FAF8F5",
    fontSize: 15,
    fontWeight: "600",
  },
  footerRow: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    marginTop: 2,
  },
  footerText: {
    fontSize: 13,
  },
  linkText: {
    fontSize: 13,
    fontWeight: "600",
  },
  serverPill: {
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: "100%",
  },
  serverPillText: {
    fontSize: 12,
  },
});
