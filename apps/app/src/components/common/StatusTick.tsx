import React from "react";
import { Ionicons } from "@expo/vector-icons";
import { useWaChatTheme } from "@/src/theme/palette";

/**
 * Delivery status indicator aligned with design.md section 5.5:
 * - Read: sky-blue (#53bdeb) double-tick
 * - Delivered: botanical sage (#5F7C65) or soft light double-tick
 * - Sent: single check
 */
export function StatusTick({
  status,
  isSentByMe,
  tintColor,
}: {
  status?: string | null;
  isSentByMe?: boolean;
  tintColor?: string;
}) {
  const { colors } = useWaChatTheme();
  if (!isSentByMe) return null;

  const s = String(status || "sent").toLowerCase();
  if (s === "pending") {
    return (
      <Ionicons
        name="time-outline"
        size={13}
        color={tintColor || colors.textMuted}
      />
    );
  }
  if (s === "failed") {
    return <Ionicons name="alert-circle" size={13} color="#FCA5A5" />;
  }
  if (s === "read") {
    return <Ionicons name="checkmark-done" size={14} color="#53BDEB" />;
  }
  if (s === "delivered") {
    return (
      <Ionicons
        name="checkmark-done"
        size={14}
        color={tintColor || colors.sage}
      />
    );
  }
  return (
    <Ionicons name="checkmark" size={14} color={tintColor || colors.textMuted} />
  );
}
