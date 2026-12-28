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
import { Link } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { WaChatLogo } from "@/src/components/ui";
import { useWaChatTheme } from "@/src/theme/palette";
import { requestPasswordReset } from "../services/auth-client";

export function ForgotPasswordScreen() {
  const { colors } = useWaChatTheme();
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    setError(null);
    if (!email.trim()) {
      setError("Please enter your account email address.");
      return;
    }
    setLoading(true);
    const res = await requestPasswordReset(email.trim());
    setLoading(false);
    if (res.error) {
      setError(res.error.message || "Failed to send reset link.");
      return;
    }
    setSubmitted(true);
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
            <WaChatLogo size={50} />
            <Text style={[styles.heading, { color: colors.textPrimary }]}>
              Reset password
            </Text>
            <Text style={[styles.subheading, { color: colors.textMuted }]}>
              Enter your email to receive password recovery instructions.
            </Text>
          </View>

          <View
            style={[
              styles.card,
              { backgroundColor: colors.card, borderColor: colors.borderHairline },
            ]}
          >
            {submitted ? (
              <View style={[styles.successBox, { backgroundColor: colors.tint }]}>
                <Ionicons name="checkmark-circle" size={20} color={colors.deep} />
                <Text style={[styles.successText, { color: colors.deep }]}>
                  If an account exists for {email.trim()}, a password reset link has been sent.
                </Text>
              </View>
            ) : (
              <>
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

                <Pressable
                  onPress={handleSubmit}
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
                    <Text style={styles.primaryBtnText}>Send reset link</Text>
                  )}
                </Pressable>
              </>
            )}

            <Link href="/(auth)/sign-in" asChild>
              <Pressable style={styles.backLink}>
                <Ionicons name="arrow-back" size={15} color={colors.deep} />
                <Text style={[styles.linkText, { color: colors.deep }]}>
                  Back to Sign in
                </Text>
              </Pressable>
            </Link>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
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
  header: { alignItems: "center", gap: 6 },
  heading: { fontSize: 25, fontWeight: "700", marginTop: 6 },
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
    gap: 14,
  },
  errorBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  errorText: { flex: 1, fontSize: 12.5 },
  successBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 14,
    borderRadius: 12,
  },
  successText: { flex: 1, fontSize: 13, lineHeight: 19, fontWeight: "500" },
  fieldGroup: { gap: 6 },
  label: { fontSize: 12.5, fontWeight: "600" },
  input: {
    height: 46,
    borderRadius: 13,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 15,
  },
  primaryBtn: {
    height: 48,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnText: { color: "#FAF8F5", fontSize: 15, fontWeight: "600" },
  backLink: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginTop: 4,
  },
  linkText: { fontSize: 13, fontWeight: "600" },
});
