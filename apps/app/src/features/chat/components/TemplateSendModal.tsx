import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { WhatsAppTemplate } from "@/src/features/templates";
import { useWaChatTheme } from "@/src/theme/palette";

interface TemplateSendModalProps {
  visible: boolean;
  templates: WhatsAppTemplate[];
  loading: boolean;
  onSend: (params: {
    templateData: WhatsAppTemplate;
    variables: {
      header: Record<string, string>;
      body: Record<string, string>;
      footer: Record<string, string>;
    };
    mediaUrl?: string;
  }) => Promise<void>;
  onClose: () => void;
}

function extractPlaceholders(text?: string): string[] {
  if (!text) return [];
  const matches = text.match(/\{\{([^}]+)\}\}/g) || [];
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const m of matches) {
    const key = m.slice(2, -2).trim();
    if (key && !seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  }
  return keys;
}

function interpolateText(
  text: string | undefined,
  vars: Record<string, string>
): string {
  if (!text) return "";
  let out = text;
  for (const [k, v] of Object.entries(vars)) {
    out = out.replace(new RegExp(`\\{\\{${k}\\}\\}`, "g"), v || `{{${k}}}`);
  }
  return out;
}

export function TemplateSendModal({
  visible,
  templates,
  loading,
  onSend,
  onClose,
}: TemplateSendModalProps) {
  const { colors } = useWaChatTheme();
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<WhatsAppTemplate | null>(null);
  const [headerVars, setHeaderVars] = useState<Record<string, string>>({});
  const [bodyVars, setBodyVars] = useState<Record<string, string>>({});
  const [mediaUrl, setMediaUrl] = useState("");
  const [sending, setSending] = useState(false);

  const resetAndClose = () => {
    setSearch("");
    setSelected(null);
    setHeaderVars({});
    setBodyVars({});
    setMediaUrl("");
    setSending(false);
    onClose();
  };

  const filteredTemplates = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return templates;
    return templates.filter((t) => {
      const bodyText =
        t.components?.find((c) => c.type === "BODY")?.text?.toLowerCase() || "";
      return (
        t.name.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        bodyText.includes(q)
      );
    });
  }, [templates, search]);

  const selectedMeta = useMemo(() => {
    if (!selected) return null;
    const comps = Array.isArray(selected.components) ? selected.components : [];
    const header = comps.find((c) => c.type === "HEADER") || null;
    const body = comps.find((c) => c.type === "BODY") || null;
    const footer = comps.find((c) => c.type === "FOOTER") || null;
    const headerFormat = String(header?.format || "").toUpperCase();
    const needsMedia = ["IMAGE", "VIDEO", "DOCUMENT"].includes(headerFormat);
    const headerKeys =
      !needsMedia && header?.text ? extractPlaceholders(header.text) : [];
    const bodyKeys = body?.text ? extractPlaceholders(body.text) : [];
    return {
      header,
      body,
      footer,
      headerFormat,
      needsMedia,
      headerKeys,
      bodyKeys,
    };
  }, [selected]);

  const handleSelectTemplate = (tpl: WhatsAppTemplate) => {
    setSelected(tpl);
    setHeaderVars({});
    setBodyVars({});
    setMediaUrl("");
  };

  const handleConfirmSend = async () => {
    if (!selected || !selectedMeta || sending) return;

    if (selectedMeta.needsMedia && !mediaUrl.trim()) {
      Alert.alert(
        "Header Media Required",
        `Please enter a valid ${selectedMeta.headerFormat.toLowerCase()} URL for this template.`
      );
      return;
    }

    const missingHeader = selectedMeta.headerKeys.filter(
      (k) => !headerVars[k]?.trim()
    );
    const missingBody = selectedMeta.bodyKeys.filter(
      (k) => !bodyVars[k]?.trim()
    );
    if (missingHeader.length > 0 || missingBody.length > 0) {
      Alert.alert(
        "Fill Template Variables",
        "Please enter values for all {{variables}} before sending."
      );
      return;
    }

    setSending(true);
    try {
      await onSend({
        templateData: selected,
        variables: {
          header: headerVars,
          body: bodyVars,
          footer: {},
        },
        ...(selectedMeta.needsMedia ? { mediaUrl: mediaUrl.trim() } : {}),
      });
      resetAndClose();
    } catch (err) {
      Alert.alert(
        "Send Template Failed",
        err instanceof Error ? err.message : "Could not send template message"
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={resetAndClose}
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View
          style={[
            styles.sheet,
            { backgroundColor: colors.card, borderColor: colors.borderHairline },
          ]}
        >
          <View style={styles.sheetHeader}>
            <View style={styles.titleRow}>
              {selected ? (
                <Pressable
                  onPress={() => setSelected(null)}
                  hitSlop={8}
                  style={{ marginRight: 6 }}
                >
                  <Ionicons
                    name="arrow-back"
                    size={20}
                    color={colors.textPrimary}
                  />
                </Pressable>
              ) : null}
              <Text style={[styles.title, { color: colors.textPrimary }]}>
                {selected ? selected.name : "Send Template Message"}
              </Text>
            </View>
            <Pressable onPress={resetAndClose} hitSlop={8}>
              <Ionicons name="close" size={22} color={colors.textMuted} />
            </Pressable>
          </View>

          {!selected ? (
            <>
              <View
                style={[
                  styles.searchBox,
                  {
                    backgroundColor: colors.subtle,
                    borderColor: colors.borderHairline,
                  },
                ]}
              >
                <Ionicons name="search" size={16} color={colors.textMuted} />
                <TextInput
                  value={search}
                  onChangeText={setSearch}
                  placeholder="Search approved templates..."
                  placeholderTextColor={colors.textMuted}
                  style={[styles.searchInput, { color: colors.textPrimary }]}
                />
              </View>

              {loading ? (
                <ActivityIndicator
                  color={colors.sage}
                  style={{ marginVertical: 32 }}
                />
              ) : filteredTemplates.length === 0 ? (
                <Text style={[styles.emptyMsg, { color: colors.textMuted }]}>
                  {templates.length === 0
                    ? "No approved templates found on Meta."
                    : "No templates match your search."}
                </Text>
              ) : (
                <FlatList
                  data={filteredTemplates}
                  keyExtractor={(item) => item.id}
                  style={{ maxHeight: 380 }}
                  renderItem={({ item }) => {
                    const bodyText =
                      item.components?.find((c) => c.type === "BODY")?.text ||
                      "";
                    return (
                      <Pressable
                        onPress={() => handleSelectTemplate(item)}
                        style={({ pressed }) => [
                          styles.row,
                          {
                            backgroundColor: pressed
                              ? colors.subtle
                              : colors.canvas,
                            borderColor: colors.borderHairline,
                          },
                        ]}
                      >
                        <View style={{ flex: 1 }}>
                          <Text
                            style={[
                              styles.rowTitle,
                              { color: colors.textPrimary },
                            ]}
                          >
                            {item.name}
                          </Text>
                          <Text
                            style={[styles.rowMeta, { color: colors.textMuted }]}
                          >
                            {item.category} • {item.language}
                          </Text>
                          {bodyText ? (
                            <Text
                              numberOfLines={2}
                              style={[
                                styles.rowPreview,
                                { color: colors.textSecondary },
                              ]}
                            >
                              {bodyText}
                            </Text>
                          ) : null}
                        </View>
                        <View
                          style={[
                            styles.badge,
                            { backgroundColor: colors.tint },
                          ]}
                        >
                          <Text
                            style={[styles.badgeText, { color: colors.deep }]}
                          >
                            USE
                          </Text>
                        </View>
                      </Pressable>
                    );
                  }}
                />
              )}
            </>
          ) : (
            <ScrollView
              style={{ maxHeight: 440 }}
              keyboardShouldPersistTaps="handled"
            >
              <View
                style={[
                  styles.previewCard,
                  {
                    backgroundColor: colors.canvas,
                    borderColor: colors.borderHairline,
                  },
                ]}
              >
                <Text
                  style={[styles.previewLabel, { color: colors.textMuted }]}
                >
                  PREVIEW ({selected.language})
                </Text>
                {selectedMeta?.header?.text ? (
                  <Text
                    style={[
                      styles.previewHeader,
                      { color: colors.textPrimary },
                    ]}
                  >
                    {interpolateText(selectedMeta.header.text, headerVars)}
                  </Text>
                ) : selectedMeta?.needsMedia ? (
                  <Text
                    style={[styles.previewMediaTag, { color: colors.sage }]}
                  >
                    [{selectedMeta.headerFormat} HEADER]
                  </Text>
                ) : null}
                <Text
                  style={[styles.previewBody, { color: colors.textPrimary }]}
                >
                  {interpolateText(selectedMeta?.body?.text, bodyVars) ||
                    selected.name}
                </Text>
                {selectedMeta?.footer?.text ? (
                  <Text
                    style={[
                      styles.previewFooter,
                      { color: colors.textMuted },
                    ]}
                  >
                    {selectedMeta.footer.text}
                  </Text>
                ) : null}
              </View>

              {selectedMeta?.needsMedia ? (
                <View style={styles.fieldGroup}>
                  <Text
                    style={[styles.fieldLabel, { color: colors.textSecondary }]}
                  >
                    Header {selectedMeta.headerFormat.toLowerCase()} URL *
                  </Text>
                  <TextInput
                    value={mediaUrl}
                    onChangeText={setMediaUrl}
                    autoCapitalize="none"
                    keyboardType="url"
                    placeholder={`https://example.com/file.${
                      selectedMeta.headerFormat === "IMAGE"
                        ? "jpg"
                        : selectedMeta.headerFormat === "VIDEO"
                        ? "mp4"
                        : "pdf"
                    }`}
                    placeholderTextColor={colors.textMuted}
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
              ) : null}

              {selectedMeta?.headerKeys.map((key) => (
                <View key={`header-${key}`} style={styles.fieldGroup}>
                  <Text
                    style={[styles.fieldLabel, { color: colors.textSecondary }]}
                  >
                    Header variable {`{{${key}}}`} *
                  </Text>
                  <TextInput
                    value={headerVars[key] || ""}
                    onChangeText={(val) =>
                      setHeaderVars((prev) => ({ ...prev, [key]: val }))
                    }
                    placeholder={`Value for {{${key}}}`}
                    placeholderTextColor={colors.textMuted}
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
              ))}

              {selectedMeta?.bodyKeys.map((key) => (
                <View key={`body-${key}`} style={styles.fieldGroup}>
                  <Text
                    style={[styles.fieldLabel, { color: colors.textSecondary }]}
                  >
                    Body variable {`{{${key}}}`} *
                  </Text>
                  <TextInput
                    value={bodyVars[key] || ""}
                    onChangeText={(val) =>
                      setBodyVars((prev) => ({ ...prev, [key]: val }))
                    }
                    placeholder={`Value for {{${key}}}`}
                    placeholderTextColor={colors.textMuted}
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
              ))}

              <Pressable
                onPress={handleConfirmSend}
                disabled={sending}
                style={[
                  styles.sendBtn,
                  {
                    backgroundColor: sending ? colors.subtle : colors.sage,
                  },
                ]}
              >
                {sending ? (
                  <ActivityIndicator size="small" color="#FAF8F5" />
                ) : (
                  <>
                    <Ionicons
                      name="send"
                      size={16}
                      color="#FAF8F5"
                      style={{ marginRight: 6 }}
                    />
                    <Text style={styles.sendBtnText}>Send Template</Text>
                  </>
                )}
              </Pressable>
            </ScrollView>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "flex-end",
  },
  sheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 24,
    maxHeight: "82%",
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
    paddingRight: 8,
  },
  title: { fontSize: 17, fontWeight: "700" },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 10,
    marginBottom: 12,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 9,
    fontSize: 14,
  },
  emptyMsg: {
    textAlign: "center",
    paddingVertical: 30,
    fontSize: 14,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 8,
    gap: 10,
  },
  rowTitle: { fontSize: 14.5, fontWeight: "700" },
  rowMeta: { fontSize: 12, marginTop: 2 },
  rowPreview: { fontSize: 12.5, marginTop: 4, lineHeight: 17 },
  badge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  badgeText: { fontSize: 11, fontWeight: "700" },
  previewCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    marginBottom: 14,
  },
  previewLabel: { fontSize: 10.5, fontWeight: "700", marginBottom: 6 },
  previewHeader: { fontSize: 14.5, fontWeight: "700", marginBottom: 4 },
  previewMediaTag: { fontSize: 12, fontWeight: "700", marginBottom: 4 },
  previewBody: { fontSize: 14, lineHeight: 20 },
  previewFooter: { fontSize: 12, marginTop: 6 },
  fieldGroup: { marginBottom: 12 },
  fieldLabel: { fontSize: 12.5, fontWeight: "600", marginBottom: 5 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  sendBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
    paddingVertical: 13,
    marginTop: 6,
  },
  sendBtnText: {
    color: "#FAF8F5",
    fontSize: 15,
    fontWeight: "700",
  },
});
