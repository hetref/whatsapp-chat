import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { EmptyState, PickerModal } from "@/src/components/ui";
import { useAuth } from "@/src/features/auth";
import { flowsApi, type WhatsAppFlowSummary } from "@/src/features/flows";
import { templatesApi, type WhatsAppTemplate } from "@/src/features/templates";
import { useWaChatTheme } from "@/src/theme/palette";
import { MessageBubble } from "../components/MessageBubble";
import { TemplateSendModal } from "../components/TemplateSendModal";
import { useMessages } from "../hooks/useMessages";
import { chatApi } from "../services/chat.service";
import type { ChatMessage } from "../types/chat.types";
import { formatPhoneDisplay } from "../utils/chat.utils";

const QUICK_EMOJIS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

export function ChatDetailScreen({
  conversationId,
  initialName,
  initialPhone,
}: {
  conversationId: string;
  initialName?: string;
  initialPhone?: string;
}) {
  const { colors } = useWaChatTheme();
  const { user } = useAuth();
  const router = useRouter();

  const [contactPhone, setContactPhone] = useState(initialPhone || "");
  const [contactName, setContactName] = useState(
    initialName || initialPhone || ""
  );
  const [statusTarget, setStatusTarget] = useState<ChatMessage | null>(null);

  // Hydrate phone/name when opened via a push notification tap with only conversationId
  useEffect(() => {
    if (!conversationId || (contactPhone && contactName)) return;
    let active = true;
    (async () => {
      try {
        const res = await chatApi.getConversations(user?.id);
        if (!active) return;
        const match = (res.conversations || []).find(
          (c) => c.id === conversationId
        );
        if (match) {
          if (!contactPhone && match.phone_number) {
            setContactPhone(match.phone_number);
          }
          if (!contactName) {
            setContactName(
              match.custom_name ||
                match.name ||
                match.whatsapp_name ||
                match.phone_number
            );
          }
        }
      } catch {
        // Ignore fallback lookup errors
      }
    })();
    return () => {
      active = false;
    };
  }, [conversationId, contactPhone, contactName, user?.id]);

  const { messages, loading, sending, error, refresh, sendText, toggleReaction } =
    useMessages(conversationId, user?.id);

  const [draft, setDraft] = useState("");
  const [reactTarget, setReactTarget] = useState<ChatMessage | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameInput, setRenameInput] = useState(contactName);

  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState(false);

  const [flowPickerOpen, setFlowPickerOpen] = useState(false);
  const [flows, setFlows] = useState<WhatsAppFlowSummary[]>([]);
  const [loadingFlows, setLoadingFlows] = useState(false);

  const listRef = useRef<FlatList<ChatMessage>>(null);

  const isWindowOpen = React.useMemo(() => {
    const lastIncoming = [...messages]
      .reverse()
      .find((m) => !m.is_sent_by_me && m.timestamp);
    if (!lastIncoming?.timestamp) return false;
    const elapsedMs = Date.now() - new Date(lastIncoming.timestamp).getTime();
    return elapsedMs >= 0 && elapsedMs < 24 * 60 * 60 * 1000;
  }, [messages]);

  const handleSend = async () => {
    if (!isWindowOpen || !draft.trim() || !contactPhone) return;
    const text = draft;
    setDraft("");
    try {
      await sendText(contactPhone, text);
      if (Platform.OS !== "web") {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
    } catch (err) {
      Alert.alert(
        "Send Failed",
        err instanceof Error ? err.message : "Could not send message"
      );
    }
  };

  const openTemplates = async () => {
    setTemplatePickerOpen(true);
    setLoadingTemplates(true);
    try {
      const res = await templatesApi.getTemplates(user?.id);
      setTemplates(
        (res.data || []).filter(
          (t) => String(t.status || "").toUpperCase() === "APPROVED"
        )
      );
    } catch (err) {
      Alert.alert(
        "Templates Error",
        err instanceof Error ? err.message : "Could not load templates"
      );
    } finally {
      setLoadingTemplates(false);
    }
  };

  const openFlows = async () => {
    setFlowPickerOpen(true);
    setLoadingFlows(true);
    try {
      const res = await flowsApi.getFlows();
      setFlows(
        (res.data || []).filter((f) => f.status === "PUBLISHED" && f.metaFlowId)
      );
    } catch (err) {
      Alert.alert(
        "Flows Error",
        err instanceof Error ? err.message : "Could not load flows"
      );
    } finally {
      setLoadingFlows(false);
    }
  };

  const handleSaveName = async () => {
    if (!conversationId) return;
    try {
      await chatApi.updateContactName({
        contactId: conversationId,
        customName: renameInput.trim(),
      });
      setContactName(renameInput.trim() || contactPhone);
      setRenameOpen(false);
    } catch (err) {
      Alert.alert(
        "Update Failed",
        err instanceof Error ? err.message : "Could not update contact name"
      );
    }
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.canvas }]}>
      <View
        style={[
          styles.header,
          { backgroundColor: colors.card, borderBottomColor: colors.borderHairline },
        ]}
      >
        <Pressable onPress={() => router.back()} hitSlop={10}>
          <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
        </Pressable>

        <Pressable
          onPress={() => {
            setRenameInput(contactName);
            setRenameOpen(true);
          }}
          style={{ flex: 1 }}
        >
          <Text
            numberOfLines={1}
            style={[styles.contactName, { color: colors.textPrimary }]}
          >
            {contactName}
          </Text>
          <Text style={[styles.contactPhone, { color: colors.textMuted }]}>
            {formatPhoneDisplay(contactPhone)} • tap to rename
          </Text>
        </Pressable>

        <Pressable onPress={openTemplates} hitSlop={8} style={styles.headerAction}>
          <Ionicons name="document-text-outline" size={20} color={colors.sage} />
        </Pressable>
        <Pressable onPress={openFlows} hitSlop={8} style={styles.headerAction}>
          <Ionicons name="git-branch-outline" size={20} color={colors.sage} />
        </Pressable>
      </View>

      {error ? (
        <View style={[styles.errBar, { backgroundColor: colors.errorBg }]}>
          <Text style={{ color: colors.error, fontSize: 12 }}>{error}</Text>
        </View>
      ) : null}

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={Platform.OS === "ios" ? 10 : 0}
      >
        {loading ? (
          <View style={styles.loader}>
            <ActivityIndicator size="large" color={colors.sage} />
          </View>
        ) : (
          <FlatList
            ref={listRef}
            data={messages}
            keyExtractor={(item) => item.id}
            contentContainerStyle={
              messages.length === 0 ? { flexGrow: 1 } : styles.messagesList
            }
            onContentSizeChange={() =>
              listRef.current?.scrollToEnd({ animated: false })
            }
            ListEmptyComponent={
              <EmptyState
                icon="chatbubble-outline"
                title="No messages yet"
                subtitle="Send a message, approved template, or published WhatsApp Flow below."
              />
            }
            renderItem={({ item }) => (
              <MessageBubble
                message={item}
                onLongPress={(msg) =>
                  setReactTarget((prev) => (prev?.id === msg.id ? null : msg))
                }
                onStatusPress={(msg) => setStatusTarget(msg)}
                isReacting={reactTarget?.id === item.id}
                onSelectReaction={async (msg, emoji) => {
                  setReactTarget(null);
                  await toggleReaction(msg.id, emoji).catch((err) =>
                    Alert.alert(
                      "Reaction Failed",
                      err instanceof Error ? err.message : "Could not react"
                    )
                  );
                }}
              />
            )}
          />
        )}

        {!isWindowOpen ? (
          <View
            style={[
              styles.windowBanner,
              { backgroundColor: colors.warningBg, borderTopColor: colors.borderHairline },
            ]}
          >
            <Ionicons name="time-outline" size={14} color={colors.warning} />
            <Text style={{ color: colors.warning, fontSize: 12, fontWeight: "600", flex: 1 }}>
              24h window closed — only approved templates can be sent
            </Text>
          </View>
        ) : null}

        <View
          style={[
            styles.composer,
            { backgroundColor: colors.card, borderTopColor: colors.borderHairline },
          ]}
        >
          <Pressable
            onPress={openTemplates}
            accessibilityLabel="Send template message"
            style={[
              styles.composerToolBtn,
              {
                backgroundColor: colors.tint,
                borderColor: colors.borderAccent,
              },
            ]}
          >
            <Ionicons name="document-text-outline" size={18} color={colors.deep} />
          </Pressable>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            editable={isWindowOpen}
            placeholder={
              isWindowOpen
                ? "Type a WhatsApp message..."
                : "24h window closed — send a template"
            }
            placeholderTextColor={colors.textMuted}
            multiline
            style={[
              styles.input,
              {
                color: colors.textPrimary,
                backgroundColor: colors.subtle,
                borderColor: colors.borderHairline,
                opacity: isWindowOpen ? 1 : 0.6,
              },
            ]}
          />
          <Pressable
            onPress={handleSend}
            disabled={!isWindowOpen || !draft.trim() || sending}
            style={[
              styles.sendBtn,
              {
                backgroundColor:
                  isWindowOpen && draft.trim() && !sending ? colors.sage : colors.subtle,
              },
            ]}
          >
            {sending ? (
              <ActivityIndicator size="small" color="#FAF8F5" />
            ) : (
              <Ionicons
                name="send"
                size={18}
                color={isWindowOpen && draft.trim() ? "#FAF8F5" : colors.textMuted}
              />
            )}
          </Pressable>
        </View>
      </KeyboardAvoidingView>

      <Modal
        visible={renameOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setRenameOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.renameCard,
              { backgroundColor: colors.card, borderColor: colors.borderHairline },
            ]}
          >
            <Text style={[styles.renameTitle, { color: colors.textPrimary }]}>
              Edit Contact Name
            </Text>
            <TextInput
              value={renameInput}
              onChangeText={setRenameInput}
              placeholder="Contact name"
              placeholderTextColor={colors.textMuted}
              style={[
                styles.renameInput,
                {
                  color: colors.textPrimary,
                  backgroundColor: colors.subtle,
                  borderColor: colors.borderHairline,
                },
              ]}
            />
            <View style={styles.renameActions}>
              <Pressable
                onPress={() => setRenameOpen(false)}
                style={[
                  styles.renameBtn,
                  { borderColor: colors.borderHairline, borderWidth: 1 },
                ]}
              >
                <Text style={{ color: colors.textSecondary, fontWeight: "600" }}>
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                onPress={handleSaveName}
                style={[styles.renameBtn, { backgroundColor: colors.sage }]}
              >
                <Text style={{ color: "#FAF8F5", fontWeight: "600" }}>Save</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <TemplateSendModal
        visible={templatePickerOpen}
        templates={templates}
        loading={loadingTemplates}
        onSend={async ({ templateData, variables, mediaUrl }) => {
          await chatApi.sendTemplate(
            {
              to: contactPhone,
              contactId: conversationId,
              contactName,
              templateName: templateData.name,
              templateData,
              variables,
              mediaUrl,
            },
            user?.id
          );
          if (Platform.OS !== "web") {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          }
          await refresh();
        }}
        onClose={() => setTemplatePickerOpen(false)}
      />

      <PickerModal<WhatsAppFlowSummary>
        visible={flowPickerOpen}
        title="Send Published Flow"
        items={flows}
        loading={loadingFlows}
        emptyText="No published WhatsApp Flows with a Meta Flow ID."
        renderItemContent={(flow) => ({
          heading: flow.name,
          meta: `${flow.category} • ID ${flow.metaFlowId}`,
          badge: "FLOW",
        })}
        onSelect={async (flow) => {
          if (!flow.metaFlowId) return;
          await chatApi.sendFlow(
            {
              to: contactPhone,
              contactId: conversationId,
              contactName,
              flowId: flow.metaFlowId,
              flowName: flow.name,
            },
            user?.id
          );
          await refresh();
        }}
        onClose={() => setFlowPickerOpen(false)}
      />
      <Modal
        visible={Boolean(statusTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setStatusTarget(null)}
      >
        <Pressable
          style={styles.statusBackdrop}
          onPress={() => setStatusTarget(null)}
        >
          <Pressable
            style={[
              styles.statusCard,
              { backgroundColor: colors.card, borderColor: colors.borderHairline },
            ]}
            onPress={() => {}}
          >
            <View style={styles.statusHeader}>
              <Text style={[styles.statusTitle, { color: colors.textMuted }]}>
                MESSAGE STATUS
              </Text>
              <View
                style={[
                  styles.statusPill,
                  {
                    backgroundColor:
                      statusTarget?.status === "read" ? colors.tint : colors.subtle,
                    borderColor: colors.borderAccent,
                  },
                ]}
              >
                <Ionicons
                  name={
                    statusTarget?.status === "read" || statusTarget?.status === "delivered"
                      ? "checkmark-done"
                      : "checkmark"
                  }
                  size={13}
                  color={statusTarget?.status === "read" ? "#38BDF8" : colors.sage}
                />
                <Text
                  style={{
                    color: statusTarget?.status === "read" ? "#38BDF8" : colors.textPrimary,
                    fontSize: 11.5,
                    fontWeight: "700",
                    textTransform: "capitalize",
                  }}
                >
                  {statusTarget?.status || "sent"}
                </Text>
              </View>
            </View>

            <View style={styles.statusTimeline}>
              <View style={styles.statusRow}>
                <View style={[styles.statusCircle, { borderColor: colors.sage, backgroundColor: colors.tint }]}>
                  <Ionicons name="checkmark" size={12} color={colors.sage} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.statusStepTitle, { color: colors.textPrimary }]}>
                    Sent
                  </Text>
                  <Text style={{ color: colors.textMuted, fontSize: 11.5 }}>
                    Via Cloud API
                  </Text>
                </View>
                <Text style={[styles.statusTime, { color: colors.textSecondary }]}>
                  {statusTarget?.timestamp
                    ? new Date(statusTarget.timestamp).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                        second: "2-digit",
                      })
                    : "—"}
                </Text>
              </View>

              <View style={styles.statusRow}>
                <View
                  style={[
                    styles.statusCircle,
                    {
                      borderColor: statusTarget?.delivered_at ? colors.sage : colors.borderHairline,
                      backgroundColor: statusTarget?.delivered_at ? colors.tint : colors.subtle,
                    },
                  ]}
                >
                  <Ionicons
                    name="checkmark-done"
                    size={12}
                    color={statusTarget?.delivered_at ? colors.sage : colors.textMuted}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.statusStepTitle, { color: colors.textPrimary }]}>
                    Delivered
                  </Text>
                  <Text style={{ color: colors.textMuted, fontSize: 11.5 }}>
                    To recipient device
                  </Text>
                </View>
                <Text style={[styles.statusTime, { color: colors.textSecondary }]}>
                  {statusTarget?.delivered_at
                    ? new Date(statusTarget.delivered_at).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                        second: "2-digit",
                      })
                    : "Pending"}
                </Text>
              </View>

              <View style={styles.statusRow}>
                <View
                  style={[
                    styles.statusCircle,
                    {
                      borderColor: statusTarget?.read_at ? "#38BDF8" : colors.borderHairline,
                      backgroundColor: statusTarget?.read_at ? "rgba(56,189,248,0.12)" : colors.subtle,
                    },
                  ]}
                >
                  <Ionicons
                    name="checkmark-done"
                    size={12}
                    color={statusTarget?.read_at ? "#38BDF8" : colors.textMuted}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text
                    style={[
                      styles.statusStepTitle,
                      { color: statusTarget?.read_at ? "#38BDF8" : colors.textPrimary },
                    ]}
                  >
                    Read
                  </Text>
                  <Text style={{ color: colors.textMuted, fontSize: 11.5 }}>
                    {statusTarget?.read_at ? "Seen by recipient" : "Not read yet"}
                  </Text>
                </View>
                <Text style={[styles.statusTime, { color: colors.textSecondary }]}>
                  {statusTarget?.read_at
                    ? new Date(statusTarget.read_at).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                        second: "2-digit",
                      })
                    : "Pending"}
                </Text>
              </View>
            </View>

            <View style={[styles.statusFooter, { borderTopColor: colors.borderHairline }]}>
              <Text style={{ color: colors.textMuted, fontSize: 11 }}>
                WhatsApp Cloud
              </Text>
              <Text style={{ color: colors.textMuted, fontSize: 11 }}>
                Meta Webhook Synced
              </Text>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: 1,
    gap: 12,
  },
  contactName: { fontSize: 16.5, fontWeight: "700" },
  contactPhone: { fontSize: 11.5, marginTop: 1 },
  headerAction: {
    padding: 6,
  },
  errBar: {
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  loader: { flex: 1, alignItems: "center", justifyContent: "center" },
  messagesList: { paddingVertical: 12 },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
    gap: 8,
  },
  composerToolBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  input: {
    flex: 1,
    minHeight: 42,
    maxHeight: 110,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14.5,
  },
  sendBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
  },
  reactBackdrop: {
    flex: 1,
    backgroundColor: "rgba(12, 15, 13, 0.45)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  reactBar: {
    flexDirection: "row",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
    gap: 10,
  },
  emojiBtn: {
    padding: 4,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(12, 15, 13, 0.55)",
    justifyContent: "center",
    padding: 20,
  },
  renameCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 20,
    gap: 12,
  },
  renameTitle: { fontSize: 17, fontWeight: "700" },
  renameInput: {
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 15,
  },
  renameActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
  },
  renameBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
  },
  windowBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderTopWidth: 1,
  },
  statusBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.55)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  statusCard: {
    width: "100%",
    maxWidth: 360,
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 14,
  },
  statusHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  statusTitle: { fontSize: 11.5, fontWeight: "700", letterSpacing: 0.6 },
  statusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusTimeline: { gap: 14 },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  statusCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  statusStepTitle: { fontSize: 13.5, fontWeight: "700" },
  statusTime: { fontSize: 11.5, fontFamily: "monospace" },
  statusFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingTop: 10,
    borderTopWidth: 1,
  },
});
