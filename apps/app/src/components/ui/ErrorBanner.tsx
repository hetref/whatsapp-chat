import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useWaChatTheme } from "@/src/theme/palette";

export function ErrorBanner({
  message,
  tone = "error",
  compact = false,
}: {
  message: string;
  tone?: "error" | "warning";
  compact?: boolean;
}) {
  const { colors } = useWaChatTheme();
  const isWarning = tone === "warning";

  return (
    <View
      style={[
        styles.banner,
        compact ? styles.compactMargin : styles.defaultMargin,
        {
          backgroundColor: isWarning ? colors.warningBg : colors.errorBg,
          borderColor: isWarning ? colors.warning : colors.error,
        },
      ]}
    >
      <Ionicons
        name={isWarning ? "warning-outline" : "alert-circle-outline"}
        size={18}
        color={isWarning ? colors.warning : colors.error}
      />
      <Text
        style={[
          styles.text,
          { color: isWarning ? colors.textPrimary : colors.error },
        ]}
      >
        {message}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 12,
    borderRadius: 13,
    borderWidth: 1,
  },
  defaultMargin: {
    marginHorizontal: 16,
    marginBottom: 10,
  },
  compactMargin: {
    margin: 16,
    marginBottom: 4,
  },
  text: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
  },
});
