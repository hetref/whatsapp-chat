import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { StatusTick } from "@/src/components/common";
import { useWaChatTheme } from "@/src/theme/palette";
import { formatMessageTime } from "@/src/utils/format";
import type { ChatMessage } from "../types/chat.types";
import { normalizeReactions } from "../utils/chat.utils";

interface ParsedMediaData {
  type?: string;
  template_name?: string;
  flow_submission?: boolean;
  flow_name?: string;
  flowName?: string;
  response_data?: Record<string, unknown>;
  responseData?: Record<string, unknown>;
  header?: { format?: string; text?: string };
  body?: { text?: string };
  footer?: { text?: string };
  buttons?: { type: string; text: string }[];
  filename?: string;
  caption?: string;
}

function parseMediaData(raw?: ChatMessage["media_data"]): ParsedMediaData | null {
  if (!raw) return null;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as ParsedMediaData;
    } catch {
      return null;
    }
  }
  return raw as ParsedMediaData;
}

const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

interface MessageBubbleProps {
  message: ChatMessage;
  onLongPress?: (message: ChatMessage) => void;
  onStatusPress?: (message: ChatMessage) => void;
  isReacting?: boolean;
  onSelectReaction?: (message: ChatMessage, emoji: string) => void;
}

export function MessageBubble({
  message,
  onLongPress,
  onStatusPress,
  isReacting,
  onSelectReaction,
}: MessageBubbleProps) {
  const { colors } = useWaChatTheme();
  const isMe = Boolean(message.is_sent_by_me);
  const reactions = normalizeReactions(message.reactions);
  const mediaData = parseMediaData(message.media_data);

  const groupedReactions = reactions.reduce<Record<string, number>>((acc, r) => {
    acc[r.emoji] = (acc[r.emoji] || 0) + 1;
    return acc;
  }, {});

  const isFlow =
    message.message_type === "flow" || Boolean(mediaData?.flow_submission);
  const isTemplate = message.message_type === "template";

  const flowFields: { label: string; value: string }[] = [];
  if (isFlow) {
    const rawResp = mediaData?.response_data || mediaData?.responseData;
    if (rawResp && typeof rawResp === "object" && !Array.isArray(rawResp)) {
      for (const [k, v] of Object.entries(rawResp)) {
        if (["flow_token", "flowToken", "version", "action"].includes(k)) continue;
        flowFields.push({
          label: k.replace(/_/g, " ").replace(/\b\w/g, (l) => l.toUpperCase()),
          value: typeof v === "object" && v !== null ? JSON.stringify(v) : String(v ?? ""),
        });
      }
    }
    if (flowFields.length === 0 && message.content) {
      for (const line of message.content.split("\n")) {
        const match = line.match(/^[•\-*]?\s*([^:]+):\s*(.+)$/);
        if (match && !match[1].toLowerCase().includes("flow submission")) {
          flowFields.push({ label: match[1].trim(), value: match[2].trim() });
        }
      }
    }
  }

  if (isFlow) {
    const flowTitle =
      mediaData?.flow_name || mediaData?.flowName || "WhatsApp Flow";
    return (
      <View style={[styles.wrapper, isMe ? styles.alignEnd : styles.alignStart]}>
        <Pressable
          onLongPress={() => onLongPress?.(message)}
          style={[
            styles.flowCard,
            {
              backgroundColor: isMe ? "#1E3E2B" : colors.card,
              borderColor: colors.borderAccent,
            },
          ]}
        >
          <View
            style={[
              styles.flowHeader,
              {
                backgroundColor: isMe ? "rgba(0,0,0,0.22)" : colors.tint,
                borderBottomColor: colors.borderAccent,
              },
            ]}
          >
            <View style={styles.flowTitleRow}>
              <Ionicons
                name="clipboard-outline"
                size={16}
                color={isMe ? "#8EAE95" : colors.deep}
              />
              <View style={{ flex: 1 }}>
                <Text
                  style={[
                    styles.flowEyebrow,
                    { color: isMe ? "#8EAE95" : colors.deep },
                  ]}
                >
                  FLOW COMPLETED
                </Text>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.flowName,
                    { color: isMe ? "#FAF8F5" : colors.textPrimary },
                  ]}
                >
                  {flowTitle}
                </Text>
              </View>
            </View>
            <View
              style={[
                styles.submittedPill,
                { backgroundColor: "rgba(95, 124, 101, 0.22)" },
              ]}
            >
              <Text
                style={{
                  color: isMe ? "#A7F3D0" : colors.deep,
                  fontSize: 10,
                  fontWeight: "700",
                }}
              >
                Submitted
              </Text>
            </View>
          </View>

          <View style={styles.flowBody}>
            {flowFields.length > 0 ? (
              <View
                style={[
                  styles.fieldsBox,
                  {
                    backgroundColor: isMe
                      ? "rgba(0,0,0,0.22)"
                      : colors.subtle,
                    borderColor: colors.borderHairline,
                  },
                ]}
              >
                {flowFields.map((f, idx) => (
                  <View
                    key={`${f.label}-${idx}`}
                    style={[
                      styles.fieldItem,
                      idx < flowFields.length - 1 && {
                        borderBottomWidth: 1,
                        borderBottomColor: isMe
                          ? "rgba(255,255,255,0.08)"
                          : colors.borderHairline,
                        paddingBottom: 6,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.fieldLabel,
                        {
                          color: isMe
                            ? "rgba(250,248,245,0.65)"
                            : colors.textMuted,
                        },
                      ]}
                    >
                      {f.label}
                    </Text>
                    <Text
                      style={[
                        styles.fieldValue,
                        { color: isMe ? "#FAF8F5" : colors.textPrimary },
                      ]}
                    >
                      {f.value}
                    </Text>
                  </View>
                ))}
              </View>
            ) : (
              <Text
                style={[
                  styles.content,
                  { color: isMe ? "#FAF8F5" : colors.textPrimary },
                ]}
              >
                {message.content}
              </Text>
            )}

            <View style={styles.metaRow}>
              <Text
                style={[
                  styles.time,
                  {
                    color: isMe ? "rgba(250, 248, 245, 0.72)" : colors.textMuted,
                  },
                ]}
              >
                {formatMessageTime(message.timestamp)}
              </Text>
              <Pressable
                onPress={() => isMe && onStatusPress?.(message)}
                hitSlop={8}
                disabled={!isMe}
              >
                <StatusTick
                  status={message.status}
                  isSentByMe={isMe}
                  tintColor="rgba(250, 248, 245, 0.78)"
                />
              </Pressable>
            </View>
          </View>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={[styles.wrapper, isMe ? styles.alignEnd : styles.alignStart]}>
      {isReacting ? (
        <View
          style={[
            styles.inlineReactBar,
            {
              backgroundColor: colors.elevated,
              borderColor: colors.borderHairline,
            },
          ]}
        >
          {QUICK_REACTIONS.map((emoji) => (
            <Pressable
              key={emoji}
              onPress={() => onSelectReaction?.(message, emoji)}
              style={styles.inlineReactBtn}
              hitSlop={4}
            >
              <Text style={styles.inlineReactEmoji}>{emoji}</Text>
            </Pressable>
          ))}
          {isMe && onStatusPress ? (
            <>
              <View
                style={[
                  styles.inlineReactDivider,
                  { backgroundColor: colors.borderHairline },
                ]}
              />
              <Pressable
                onPress={() => {
                  onLongPress?.(message);
                  onStatusPress(message);
                }}
                style={styles.inlineReactBtn}
                hitSlop={4}
              >
                <Ionicons
                  name="information-circle-outline"
                  size={20}
                  color={colors.textPrimary}
                />
              </Pressable>
            </>
          ) : null}
        </View>
      ) : null}
      <View style={[styles.bubbleRow, isMe ? styles.bubbleRowEnd : styles.bubbleRowStart]}>
        {isMe && onLongPress ? (
          <Pressable
            onPress={() => onLongPress(message)}
            hitSlop={8}
            style={[
              styles.reactTriggerBtn,
              { backgroundColor: colors.card, borderColor: colors.borderHairline },
            ]}
          >
            <Ionicons name="happy-outline" size={15} color={colors.textMuted} />
          </Pressable>
        ) : null}
        <Pressable
          onLongPress={() => onLongPress?.(message)}
        style={({ pressed }) => [
          styles.bubble,
          {
            backgroundColor: isMe ? colors.bubbleOutgoing : colors.bubbleIncoming,
            borderColor: isMe ? "transparent" : colors.borderHairline,
            borderWidth: isMe ? 0 : 1,
            opacity: pressed ? 0.92 : message.isOptimistic ? 0.78 : 1,
          },
          isMe ? styles.outgoingRadius : styles.incomingRadius,
        ]}
      >
        {isTemplate ? (
          <View
            style={[
              styles.typeTag,
              {
                backgroundColor: isMe ? "rgba(255,255,255,0.14)" : colors.tint,
              },
            ]}
          >
            <Text
              style={[
                styles.typeTagText,
                { color: isMe ? "#FAF8F5" : colors.deep },
              ]}
            >
              TEMPLATE {mediaData?.template_name ? `• ${mediaData.template_name}` : ""}
            </Text>
          </View>
        ) : null}

        {mediaData?.header?.text ? (
          <Text
            style={[
              styles.tplHeader,
              { color: isMe ? "#FAF8F5" : colors.textPrimary },
            ]}
          >
            {mediaData.header.text}
          </Text>
        ) : null}

        <Text
          style={[
            styles.content,
            {
              color: isMe ? colors.bubbleOutgoingText : colors.bubbleIncomingText,
            },
          ]}
        >
          {mediaData?.body?.text || message.content}
        </Text>

        {mediaData?.footer?.text ? (
          <Text
            style={[
              styles.tplFooter,
              {
                color: isMe ? "rgba(250,248,245,0.68)" : colors.textMuted,
              },
            ]}
          >
            {mediaData.footer.text}
          </Text>
        ) : null}

        {Array.isArray(mediaData?.buttons) && mediaData.buttons.length > 0 ? (
          <View style={styles.tplButtonsWrap}>
            {mediaData.buttons.map((b, i) => (
              <View
                key={`${b.text}-${i}`}
                style={[
                  styles.tplBtn,
                  {
                    borderColor: isMe
                      ? "rgba(255,255,255,0.22)"
                      : colors.borderAccent,
                    backgroundColor: isMe
                      ? "rgba(255,255,255,0.10)"
                      : colors.tint,
                  },
                ]}
              >
                <Text
                  style={{
                    color: isMe ? "#FAF8F5" : colors.deep,
                    fontSize: 12,
                    fontWeight: "600",
                  }}
                >
                  {b.text}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        <View style={styles.metaRow}>
          <Text
            style={[
              styles.time,
              {
                color: isMe ? "rgba(250, 248, 245, 0.72)" : colors.textMuted,
              },
            ]}
          >
            {formatMessageTime(message.timestamp)}
          </Text>
          <Pressable
            onPress={() => isMe && onStatusPress?.(message)}
            hitSlop={8}
            disabled={!isMe}
          >
            <StatusTick
              status={message.status}
              isSentByMe={isMe}
              tintColor="rgba(250, 248, 245, 0.78)"
            />
          </Pressable>
        </View>

        {message.error_message ? (
          <Text style={styles.errorText}>{message.error_message}</Text>
        ) : null}
        </Pressable>
        {!isMe && onLongPress ? (
          <Pressable
            onPress={() => onLongPress(message)}
            hitSlop={8}
            style={[
              styles.reactTriggerBtn,
              { backgroundColor: colors.card, borderColor: colors.borderHairline },
            ]}
          >
            <Ionicons name="happy-outline" size={15} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>

      {Object.keys(groupedReactions).length > 0 ? (
        <View
          style={[
            styles.reactionsRow,
            {
              backgroundColor: colors.elevated,
              borderColor: colors.borderHairline,
            },
          ]}
        >
          {Object.entries(groupedReactions).map(([emoji, count]) => (
            <Text
              key={emoji}
              style={[styles.reactionText, { color: colors.textPrimary }]}
            >
              {count > 1 ? `${emoji} ${count}` : emoji}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    marginVertical: 4,
    paddingHorizontal: 14,
  },
  alignEnd: { alignItems: "flex-end" },
  alignStart: { alignItems: "flex-start" },
  bubbleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    maxWidth: "100%",
  },
  bubbleRowEnd: { justifyContent: "flex-end" },
  bubbleRowStart: { justifyContent: "flex-start" },
  reactTriggerBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  inlineReactBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    marginBottom: 6,
  },
  inlineReactBtn: {
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  inlineReactEmoji: {
    fontSize: 20,
  },
  inlineReactDivider: {
    width: 1,
    height: 18,
    marginHorizontal: 4,
  },
  bubble: {
    maxWidth: "82%",
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: 18,
  },
  outgoingRadius: { borderBottomRightRadius: 5 },
  incomingRadius: { borderBottomLeftRadius: 5 },
  typeTag: {
    alignSelf: "flex-start",
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    marginBottom: 6,
  },
  typeTagText: {
    fontSize: 9.5,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  tplHeader: { fontSize: 14.5, fontWeight: "700", marginBottom: 4 },
  content: { fontSize: 15, lineHeight: 21 },
  tplFooter: { fontSize: 11.5, marginTop: 6 },
  tplButtonsWrap: { marginTop: 8, gap: 5 },
  tplBtn: {
    borderWidth: 1,
    borderRadius: 9,
    paddingVertical: 6,
    paddingHorizontal: 10,
    alignItems: "center",
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 4,
    marginTop: 5,
  },
  time: { fontSize: 10.5 },
  errorText: { fontSize: 11, color: "#FCA5A5", marginTop: 4 },
  reactionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    marginTop: 4,
  },
  reactionText: { fontSize: 12 },
  flowCard: {
    width: "86%",
    borderRadius: 18,
    borderWidth: 1,
    overflow: "hidden",
  },
  flowHeader: {
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderBottomWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  flowTitleRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  flowEyebrow: {
    fontSize: 9.5,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  flowName: {
    fontSize: 13.5,
    fontWeight: "600",
  },
  submittedPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  flowBody: {
    padding: 12,
    gap: 8,
  },
  fieldsBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 10,
    gap: 6,
  },
  fieldItem: { gap: 2 },
  fieldLabel: {
    fontSize: 10,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  fieldValue: {
    fontSize: 13.5,
    fontWeight: "500",
  },
});
