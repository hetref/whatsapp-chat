import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useWaChatTheme } from "@/src/theme/palette";
import { formatRelativeTime, getInitials } from "@/src/utils/format";
import type { ChatUser } from "../types/chat.types";
import { formatPhoneDisplay, getDisplayName } from "../utils/chat.utils";

/**
 * Editorial Botanical avatar palettes matching apps/web/components/chat/user-list.tsx
 */
const AVATAR_PALETTES_LIGHT = [
  { bg: "rgba(95, 124, 101, 0.14)", text: "#2D583F", border: "rgba(95, 124, 101, 0.28)" },
  { bg: "rgba(217, 119, 6, 0.13)", text: "#92400E", border: "rgba(217, 119, 6, 0.28)" },
  { bg: "rgba(14, 165, 233, 0.13)", text: "#075985", border: "rgba(14, 165, 233, 0.28)" },
  { bg: "rgba(5, 150, 105, 0.13)", text: "#065F46", border: "rgba(5, 150, 105, 0.28)" },
  { bg: "rgba(120, 113, 108, 0.13)", text: "#44403C", border: "rgba(120, 113, 108, 0.28)" },
  { bg: "rgba(99, 102, 241, 0.13)", text: "#3730A3", border: "rgba(99, 102, 241, 0.28)" },
  { bg: "rgba(13, 148, 136, 0.13)", text: "#115E59", border: "rgba(13, 148, 136, 0.28)" },
];

const AVATAR_PALETTES_DARK = [
  { bg: "rgba(95, 124, 101, 0.24)", text: "#8EAE95", border: "rgba(95, 124, 101, 0.35)" },
  { bg: "rgba(245, 158, 11, 0.22)", text: "#FCD34D", border: "rgba(245, 158, 11, 0.35)" },
  { bg: "rgba(14, 165, 233, 0.22)", text: "#7DD3FC", border: "rgba(14, 165, 233, 0.35)" },
  { bg: "rgba(16, 185, 129, 0.22)", text: "#6EE7B7", border: "rgba(16, 185, 129, 0.35)" },
  { bg: "rgba(168, 162, 158, 0.22)", text: "#D6D3D1", border: "rgba(168, 162, 158, 0.35)" },
  { bg: "rgba(99, 102, 241, 0.22)", text: "#A5B4FC", border: "rgba(99, 102, 241, 0.35)" },
  { bg: "rgba(20, 184, 166, 0.22)", text: "#5EEAD4", border: "rgba(20, 184, 166, 0.35)" },
];

function getAvatarPalette(seed: string, isDark: boolean) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash << 5) - hash + seed.charCodeAt(i);
    hash |= 0;
  }
  const palettes = isDark ? AVATAR_PALETTES_DARK : AVATAR_PALETTES_LIGHT;
  return palettes[Math.abs(hash) % palettes.length];
}

interface ConversationRowProps {
  conversation: ChatUser;
  onPress: () => void;
  onLongPress?: () => void;
}

export function ConversationRow({
  conversation,
  onPress,
  onLongPress,
}: ConversationRowProps) {
  const { colors, isDark } = useWaChatTheme();
  const displayName = getDisplayName(conversation);
  const initials = getInitials(displayName);
  const palette = getAvatarPalette(conversation.id || displayName, isDark);
  const unread = conversation.unread_count || 0;

  let preview =
    conversation.last_message || formatPhoneDisplay(conversation.phone_number);
  const isTemplate = conversation.last_message_type === "template";
  const isFlow = conversation.last_message_type === "flow";
  if (isTemplate && conversation.last_message_template_name) {
    preview = `Template: ${conversation.last_message_template_name}`;
  } else if (isFlow) {
    preview = preview || "WhatsApp Flow";
  }

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [
        styles.row,
        {
          backgroundColor: pressed ? colors.subtle : colors.card,
          borderColor: unread > 0 ? colors.borderAccent : colors.borderHairline,
        },
      ]}
    >
      <View
        style={[
          styles.avatar,
          { backgroundColor: palette.bg, borderColor: palette.border },
        ]}
      >
        <Text style={[styles.avatarText, { color: palette.text }]}>
          {initials}
        </Text>
      </View>

      <View style={styles.body}>
        <View style={styles.topRow}>
          <Text
            numberOfLines={1}
            style={[styles.name, { color: colors.textPrimary }]}
          >
            {displayName}
          </Text>
          <Text
            style={[
              styles.time,
              { color: unread > 0 ? colors.sage : colors.textMuted },
            ]}
          >
            {formatRelativeTime(
              conversation.last_message_time || conversation.last_active
            )}
          </Text>
        </View>

        <Text
          numberOfLines={1}
          style={[styles.phoneSub, { color: colors.textMuted }]}
        >
          {formatPhoneDisplay(conversation.phone_number)}
        </Text>

        <View style={styles.bottomRow}>
          <View style={styles.previewRow}>
            {(isTemplate || isFlow) && (
              <Ionicons
                name={isFlow ? "git-branch-outline" : "document-text-outline"}
                size={13}
                color={colors.sage}
              />
            )}
            <Text
              numberOfLines={1}
              style={[
                styles.preview,
                {
                  color: unread > 0 ? colors.textPrimary : colors.textSecondary,
                  fontWeight: unread > 0 ? "600" : "400",
                },
              ]}
            >
              {preview}
            </Text>
          </View>
          {unread > 0 ? (
            <View style={[styles.unreadBadge, { backgroundColor: colors.sage }]}>
              <Text style={styles.unreadText}>
                {unread > 99 ? "99+" : unread}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 8,
    gap: 12,
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    fontSize: 15,
    fontWeight: "700",
  },
  body: {
    flex: 1,
    gap: 2,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  name: {
    flex: 1,
    fontSize: 15.5,
    fontWeight: "600",
  },
  time: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  phoneSub: {
    fontSize: 11.5,
    marginBottom: 2,
  },
  bottomRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  previewRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  preview: {
    flex: 1,
    fontSize: 13.5,
  },
  unreadBadge: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  unreadText: {
    color: "#FAF8F5",
    fontSize: 11,
    fontWeight: "700",
  },
});
