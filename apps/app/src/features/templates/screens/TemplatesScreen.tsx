import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { EmptyState, ErrorBanner } from "@/src/components/ui";
import { useAuth } from "@/src/features/auth";
import { useWaChatTheme } from "@/src/theme/palette";
import { templatesApi } from "../services/templates.service";
import type { WhatsAppTemplate } from "../types/templates.types";

export function TemplatesScreen() {
  const { colors } = useWaChatTheme();
  const { user } = useAuth();
  const userId = user?.id;

  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<WhatsAppTemplate | null>(null);
  const [inspectMode, setInspectMode] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [tplName, setTplName] = useState("");
  const [tplCategory, setTplCategory] = useState<"MARKETING" | "UTILITY" | "AUTHENTICATION">("MARKETING");
  const [tplLanguage, setTplLanguage] = useState("en_US");
  const [tplHeader, setTplHeader] = useState("");
  const [tplBody, setTplBody] = useState("");
  const [tplFooter, setTplFooter] = useState("");
  const [authOtpType, setAuthOtpType] = useState<"COPY_CODE" | "ONE_TAP">("COPY_CODE");
  const [authExpiryMins, setAuthExpiryMins] = useState("10");
  const [authSecurityRec, setAuthSecurityRec] = useState(true);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleCopyText = async (key: string, value: string) => {
    try {
      if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(value);
      }
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCreateTemplate = async () => {
    const cleanName = tplName.trim().toLowerCase().replace(/\s+/g, "_");
    if (!cleanName) {
      setError("Template name is required.");
      return;
    }
    if (tplCategory !== "AUTHENTICATION" && !tplBody.trim()) {
      setError("Body text is required for Marketing and Utility templates.");
      return;
    }
    setCreating(true);
    try {
      const components: {
        type: "HEADER" | "BODY" | "FOOTER" | "BUTTONS";
        format?: "TEXT";
        text?: string;
        add_security_recommendation?: boolean;
        code_expiration_minutes?: number;
        buttons?: {
          type: "OTP";
          otp_type: "COPY_CODE" | "ONE_TAP";
          text?: string;
        }[];
      }[] = [];

      if (tplCategory === "AUTHENTICATION") {
        components.push({
          type: "BODY",
          add_security_recommendation: authSecurityRec,
        });
        const mins = parseInt(authExpiryMins, 10);
        if (!Number.isNaN(mins) && mins > 0) {
          components.push({
            type: "FOOTER",
            code_expiration_minutes: mins,
          });
        }
        components.push({
          type: "BUTTONS",
          buttons: [
            {
              type: "OTP",
              otp_type: authOtpType,
              text: authOtpType === "COPY_CODE" ? "Copy code" : "Autofill",
            },
          ],
        });
      } else {
        if (tplHeader.trim()) {
          components.push({ type: "HEADER", format: "TEXT", text: tplHeader.trim() });
        }
        components.push({ type: "BODY", text: tplBody.trim() });
        if (tplFooter.trim()) {
          components.push({ type: "FOOTER", text: tplFooter.trim() });
        }
      }

      await templatesApi.createTemplate(
        {
          name: cleanName,
          category: tplCategory,
          language: tplLanguage.trim() || "en_US",
          components,
        },
        userId
      );
      setCreateOpen(false);
      setTplName("");
      setTplHeader("");
      setTplBody("");
      setTplFooter("");
      setError(null);
      await fetchTemplates();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create template");
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteTemplate = async (tpl: WhatsAppTemplate) => {
    setDeleting(true);
    try {
      await templatesApi.deleteTemplate(tpl.name, userId);
      setSelected(null);
      await fetchTemplates();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete template");
    } finally {
      setDeleting(false);
    }
  };

  const extractParams = (text?: string): string[] => {
    if (!text) return [];
    const matches = text.match(/\{\{\d+\}\}/g) || [];
    return Array.from(new Set(matches));
  };

  const fetchTemplates = useCallback(async () => {
    if (!userId) return;
    try {
      const res = await templatesApi.getTemplates(userId);
      setTemplates(res.data || []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load templates");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [userId]);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!active) return;
      await fetchTemplates();
    })();
    return () => {
      active = false;
    };
  }, [fetchTemplates]);

  const filtered = useMemo(() => {
    if (statusFilter === "ALL") return templates;
    return templates.filter(
      (t) => String(t.status || "").toUpperCase() === statusFilter
    );
  }, [templates, statusFilter]);

  const getBadgeStyle = (status: string) => {
    const s = String(status || "").toUpperCase();
    if (s === "APPROVED") return { bg: colors.tint, text: colors.deep };
    if (s === "REJECTED") return { bg: colors.errorBg, text: colors.error };
    return { bg: colors.warningBg, text: colors.warning };
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.canvas }]}>
      <View style={styles.header}>
        <View style={styles.headerTopRow}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: colors.textPrimary }]}>
              Templates
            </Text>
            <Text style={[styles.subtitle, { color: colors.textMuted }]}>
              Approved Meta WhatsApp message templates
            </Text>
          </View>
          <View style={styles.headerActions}>
            <Pressable
              onPress={() => {
                setRefreshing(true);
                void fetchTemplates();
              }}
              style={[
                styles.iconActionBtn,
                { backgroundColor: colors.card, borderColor: colors.borderHairline },
              ]}
            >
              <Ionicons name="refresh" size={17} color={colors.textPrimary} />
            </Pressable>
            <Pressable
              onPress={() => setCreateOpen(true)}
              style={[styles.createBtn, { backgroundColor: colors.sage }]}
            >
              <Ionicons name="add" size={17} color="#FAF8F5" />
              <Text style={styles.createBtnText}>Create</Text>
            </Pressable>
          </View>
        </View>
      </View>

      <View style={styles.filterRow}>
        {["ALL", "APPROVED", "PENDING", "REJECTED"].map((status) => {
          const active = statusFilter === status;
          return (
            <Pressable
              key={status}
              onPress={() => setStatusFilter(status)}
              style={[
                styles.chip,
                {
                  backgroundColor: active ? colors.sage : colors.card,
                  borderColor: active ? colors.sage : colors.borderHairline,
                },
              ]}
            >
              <Text
                style={{
                  color: active ? "#FAF8F5" : colors.textSecondary,
                  fontSize: 12,
                  fontWeight: "600",
                }}
              >
                {status}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {error ? <ErrorBanner message={error} /> : null}

      {loading ? (
        <View style={styles.loader}>
          <ActivityIndicator size="large" color={colors.sage} />
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(item) => item.id || item.name}
          contentContainerStyle={
            filtered.length === 0 ? { flexGrow: 1 } : styles.listContent
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void fetchTemplates();
              }}
              tintColor={colors.sage}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon="document-text-outline"
              title="No templates found"
              subtitle="Templates synced from your Meta WhatsApp Business Account will appear here."
            />
          }
          renderItem={({ item }) => {
            const badge = getBadgeStyle(item.status);
            const bodyComp = item.components?.find((c) => c.type === "BODY");
            return (
              <Pressable
                onPress={() => setSelected(item)}
                style={({ pressed }) => [
                  styles.card,
                  {
                    backgroundColor: pressed ? colors.subtle : colors.card,
                    borderColor: colors.borderHairline,
                  },
                ]}
              >
                <View style={styles.cardTop}>
                  <Text
                    numberOfLines={1}
                    style={[styles.tplName, { color: colors.textPrimary }]}
                  >
                    {item.name}
                  </Text>
                  <View style={[styles.badge, { backgroundColor: badge.bg }]}>
                    <Text
                      style={{
                        color: badge.text,
                        fontSize: 10.5,
                        fontWeight: "700",
                      }}
                    >
                      {item.status}
                    </Text>
                  </View>
                </View>

                {bodyComp?.text ? (
                  <Text
                    numberOfLines={2}
                    style={[styles.bodyText, { color: colors.textSecondary }]}
                  >
                    {bodyComp.text}
                  </Text>
                ) : null}

                <View style={styles.cardFooter}>
                  <Text style={[styles.meta, { color: colors.textMuted }]}>
                    {item.category} • {item.language}
                  </Text>
                  <View style={styles.cardActions}>
                    
                    <Pressable
                      onPress={() => {
                        setInspectMode(true);
                        setSelected(item);
                      }}
                      style={[
                        styles.inspectBtn,
                        { borderColor: colors.borderHairline, backgroundColor: colors.subtle },
                      ]}
                    >
                      <Ionicons name="code-slash-outline" size={14} color={colors.deep} />
                      <Text style={{ color: colors.deep, fontSize: 11.5, fontWeight: "600" }}>
                        Inspect
                      </Text>
                    </Pressable>
                  </View>
                </View>
              </Pressable>
            );
          }}
        />
      )}

      <Modal
        visible={Boolean(selected)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelected(null)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalSheet,
              { backgroundColor: colors.card, borderColor: colors.borderHairline },
            ]}
          >
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
                {selected?.name}
              </Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                {selected ? (
                  <Pressable
                    onPress={() => void handleDeleteTemplate(selected)}
                    disabled={deleting}
                    hitSlop={8}
                  >
                    {deleting ? (
                      <ActivityIndicator size="small" color={colors.error} />
                    ) : (
                      <Ionicons name="trash-outline" size={20} color={colors.error} />
                    )}
                  </Pressable>
                ) : null}
                <Pressable onPress={() => setSelected(null)} hitSlop={8}>
                  <Ionicons name="close" size={22} color={colors.textMuted} />
                </Pressable>
              </View>
            </View>
            <ScrollView style={{ maxHeight: 520 }} showsVerticalScrollIndicator={false}>
              {inspectMode && selected ? (
                (() => {
                  const headerComp = selected.components?.find((c) => c.type === "HEADER");
                  const bodyComp = selected.components?.find((c) => c.type === "BODY");
                  const footerComp = selected.components?.find((c) => c.type === "FOOTER");
                  const buttonsComp = selected.components?.find((c) => c.type === "BUTTONS");
                  const allParams = Array.from(
                    new Set([
                      ...extractParams(headerComp?.text),
                      ...extractParams(bodyComp?.text),
                    ])
                  );
                  const buttonCount = buttonsComp?.buttons?.length || 0;

                  return (
                    <View style={{ gap: 12, paddingBottom: 8 }}>
                      {/* Metadata Grid */}
                      <View style={styles.metaGrid}>
                        <View
                          style={[
                            styles.metaBox,
                            { backgroundColor: colors.subtle, borderColor: colors.borderHairline },
                          ]}
                        >
                          <View style={styles.metaBoxTop}>
                            <Text style={[styles.metaLabel, { color: colors.textMuted }]}>
                              TEMPLATE ID
                            </Text>
                            <Pressable
                              onPress={() => void handleCopyText("id", selected.id || selected.name)}
                              hitSlop={6}
                            >
                              <Ionicons
                                name={copiedKey === "id" ? "checkmark" : "copy-outline"}
                                size={13}
                                color={colors.sage}
                              />
                            </Pressable>
                          </View>
                          <Text
                            numberOfLines={1}
                            selectable
                            style={[styles.metaValue, { color: colors.textPrimary }]}
                          >
                            {selected.id || "—"}
                          </Text>
                        </View>

                        <View
                          style={[
                            styles.metaBox,
                            { backgroundColor: colors.subtle, borderColor: colors.borderHairline },
                          ]}
                        >
                          <Text style={[styles.metaLabel, { color: colors.textMuted }]}>
                            CATEGORY
                          </Text>
                          <Text style={[styles.metaValue, { color: colors.textPrimary }]}>
                            {selected.category || "—"}
                          </Text>
                        </View>

                        <View
                          style={[
                            styles.metaBox,
                            { backgroundColor: colors.subtle, borderColor: colors.borderHairline },
                          ]}
                        >
                          <Text style={[styles.metaLabel, { color: colors.textMuted }]}>
                            LANGUAGE
                          </Text>
                          <Text style={[styles.metaValue, { color: colors.textPrimary }]}>
                            {selected.language || "—"}
                          </Text>
                        </View>

                        <View
                          style={[
                            styles.metaBox,
                            { backgroundColor: colors.subtle, borderColor: colors.borderHairline },
                          ]}
                        >
                          <Text style={[styles.metaLabel, { color: colors.textMuted }]}>
                            PARAMS / BUTTONS
                          </Text>
                          <Text style={[styles.metaValue, { color: colors.textPrimary }]}>
                            {allParams.length} param • {buttonCount} btn
                          </Text>
                        </View>
                      </View>

                      {/* Live Handset Preview */}
                      <View
                        style={[
                          styles.handsetCard,
                          { backgroundColor: colors.subtle, borderColor: colors.borderHairline },
                        ]}
                      >
                        <Text style={[styles.sectionEyebrow, { color: colors.textMuted }]}>
                          LIVE HANDSET PREVIEW
                        </Text>
                        <View
                          style={[
                            styles.waBubble,
                            { backgroundColor: colors.sage },
                          ]}
                        >
                          {headerComp?.text ? (
                            <Text style={styles.waHeaderText}>{headerComp.text}</Text>
                          ) : null}
                          {bodyComp?.text ? (
                            <Text style={styles.waBodyText}>{bodyComp.text}</Text>
                          ) : null}
                          {footerComp?.text ? (
                            <Text style={styles.waFooterText}>{footerComp.text}</Text>
                          ) : null}
                          <Text style={styles.waTime}>12:30 PM ✓✓</Text>
                        </View>
                        {buttonsComp?.buttons?.map((b, bIdx) => (
                          <View
                            key={bIdx}
                            style={[
                              styles.waButtonPreview,
                              { backgroundColor: colors.card, borderColor: colors.borderHairline },
                            ]}
                          >
                            <Ionicons
                              name={
                                b.type === "URL"
                                  ? "link-outline"
                                  : b.type === "PHONE_NUMBER"
                                  ? "call-outline"
                                  : "chatbubble-outline"
                              }
                              size={14}
                              color={colors.sage}
                            />
                            <Text style={{ color: colors.textPrimary, fontSize: 12.5, fontWeight: "600" }}>
                              {b.text}
                            </Text>
                          </View>
                        ))}
                      </View>

                      {/* Template Components Architecture */}
                      <Text style={[styles.sectionEyebrow, { color: colors.textMuted }]}>
                        TEMPLATE COMPONENTS ARCHITECTURE ({selected.components?.length || 0})
                      </Text>

                      {headerComp ? (
                        <View
                          style={[
                            styles.compCard,
                            { backgroundColor: colors.subtle, borderColor: colors.borderHairline },
                          ]}
                        >
                          <View style={styles.compHeaderRow}>
                            <Text style={[styles.compType, { color: colors.deep }]}>HEADER</Text>
                            <Text style={{ color: colors.textMuted, fontSize: 11 }}>
                              Format: {headerComp.format || "TEXT"}
                            </Text>
                          </View>
                          {headerComp.text ? (
                            <>
                              <Text style={[styles.compText, { color: colors.textPrimary }]}>
                                {headerComp.text}
                              </Text>
                              <Pressable
                                onPress={() => void handleCopyText("header", headerComp.text || "")}
                                style={styles.copyLink}
                              >
                                <Ionicons
                                  name={copiedKey === "header" ? "checkmark" : "copy-outline"}
                                  size={13}
                                  color={colors.sage}
                                />
                                <Text style={{ color: colors.sage, fontSize: 11.5, fontWeight: "600" }}>
                                  {copiedKey === "header" ? "Copied" : "Copy Header"}
                                </Text>
                              </Pressable>
                            </>
                          ) : null}
                        </View>
                      ) : null}

                      {bodyComp ? (
                        <View
                          style={[
                            styles.compCard,
                            { backgroundColor: colors.subtle, borderColor: colors.borderHairline },
                          ]}
                        >
                          <View style={styles.compHeaderRow}>
                            <Text style={[styles.compType, { color: colors.deep }]}>BODY</Text>
                            <Text style={{ color: colors.textMuted, fontSize: 11 }}>
                              {(bodyComp.text || "").length} characters
                            </Text>
                          </View>
                          {bodyComp.text ? (
                            <>
                              <Text style={[styles.compText, { color: colors.textPrimary }]}>
                                {bodyComp.text}
                              </Text>
                              <View style={styles.compFooterRow}>
                                <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                                  {extractParams(bodyComp.text).map((p) => (
                                    <View
                                      key={p}
                                      style={[
                                        styles.paramChip,
                                        { backgroundColor: colors.warningBg },
                                      ]}
                                    >
                                      <Text style={{ color: colors.warning, fontSize: 11, fontWeight: "700" }}>
                                        {p}
                                      </Text>
                                    </View>
                                  ))}
                                </View>
                                <Pressable
                                  onPress={() => void handleCopyText("body", bodyComp.text || "")}
                                  style={styles.copyLink}
                                >
                                  <Ionicons
                                    name={copiedKey === "body" ? "checkmark" : "copy-outline"}
                                    size={13}
                                    color={colors.sage}
                                  />
                                  <Text style={{ color: colors.sage, fontSize: 11.5, fontWeight: "600" }}>
                                    {copiedKey === "body" ? "Copied" : "Copy Body"}
                                  </Text>
                                </Pressable>
                              </View>
                            </>
                          ) : null}
                        </View>
                      ) : null}

                      {footerComp ? (
                        <View
                          style={[
                            styles.compCard,
                            { backgroundColor: colors.subtle, borderColor: colors.borderHairline },
                          ]}
                        >
                          <Text style={[styles.compType, { color: colors.deep }]}>FOOTER</Text>
                          {footerComp.text ? (
                            <Text style={[styles.compText, { color: colors.textPrimary }]}>
                              {footerComp.text}
                            </Text>
                          ) : null}
                        </View>
                      ) : null}

                      {buttonsComp?.buttons?.length ? (
                        <View
                          style={[
                            styles.compCard,
                            { backgroundColor: colors.subtle, borderColor: colors.borderHairline },
                          ]}
                        >
                          <View style={styles.compHeaderRow}>
                            <Text style={[styles.compType, { color: colors.deep }]}>BUTTONS</Text>
                            <Text style={{ color: colors.textMuted, fontSize: 11 }}>
                              {buttonsComp.buttons.length} action buttons
                            </Text>
                          </View>
                          {buttonsComp.buttons.map((b, bIdx) => (
                            <View
                              key={bIdx}
                              style={[
                                styles.btnDetailRow,
                                { borderColor: colors.borderHairline, backgroundColor: colors.card },
                              ]}
                            >
                              <View style={{ flex: 1 }}>
                                <Text style={{ color: colors.textPrimary, fontSize: 13, fontWeight: "600" }}>
                                  {b.text}
                                </Text>
                                {b.url ? (
                                  <Text
                                    numberOfLines={1}
                                    style={{ color: colors.textMuted, fontSize: 11, marginTop: 2 }}
                                  >
                                    URL: {b.url}
                                  </Text>
                                ) : null}
                              </View>
                              <View
                                style={[
                                  styles.btnTypeBadge,
                                  { backgroundColor: colors.tint },
                                ]}
                              >
                                <Text style={{ color: colors.deep, fontSize: 10, fontWeight: "700" }}>
                                  {b.type}
                                </Text>
                              </View>
                            </View>
                          ))}
                        </View>
                      ) : null}
                    </View>
                  );
                })()
              ) : (
                selected?.components?.map((comp, idx) => (
                <View
                  key={`${comp.type}-${idx}`}
                  style={[
                    styles.compCard,
                    {
                      backgroundColor: colors.subtle,
                      borderColor: colors.borderHairline,
                    },
                  ]}
                >
                  <Text style={[styles.compType, { color: colors.deep }]}>
                    {comp.type} {comp.format ? `(${comp.format})` : ""}
                  </Text>
                  {comp.text ? (
                    <Text style={[styles.compText, { color: colors.textPrimary }]}>
                      {comp.text}
                    </Text>
                  ) : null}
                  {comp.buttons?.map((b, bIdx) => (
                    <Text
                      key={bIdx}
                      style={[styles.compBtnText, { color: colors.sage }]}
                    >
                      • Button ({b.type}): {b.text}
                    </Text>
                  ))}
                </View>
                ))
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal
        visible={createOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setCreateOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalSheet,
              { backgroundColor: colors.card, borderColor: colors.borderHairline },
            ]}
          >
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
                Create Template
              </Text>
              <Pressable onPress={() => setCreateOpen(false)} hitSlop={8}>
                <Ionicons name="close" size={22} color={colors.textMuted} />
              </Pressable>
            </View>

            <ScrollView style={{ maxHeight: 460 }} showsVerticalScrollIndicator={false}>
              <View style={{ gap: 10, paddingBottom: 8 }}>
                <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
                  TEMPLATE NAME
                </Text>
                <TextInput
                  value={tplName}
                  onChangeText={setTplName}
                  placeholder="e.g. order_confirmation"
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  style={[
                    styles.fieldInput,
                    {
                      color: colors.textPrimary,
                      backgroundColor: colors.subtle,
                      borderColor: colors.borderHairline,
                    },
                  ]}
                />

                <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
                  CATEGORY
                </Text>
                <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                  {(["MARKETING", "UTILITY", "AUTHENTICATION"] as const).map((cat) => {
                    const active = tplCategory === cat;
                    return (
                      <Pressable
                        key={cat}
                        onPress={() => setTplCategory(cat)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? colors.sage : colors.subtle,
                            borderColor: active ? colors.sage : colors.borderHairline,
                          },
                        ]}
                      >
                        <Text
                          style={{
                            color: active ? "#FAF8F5" : colors.textSecondary,
                            fontSize: 11.5,
                            fontWeight: "600",
                          }}
                        >
                          {cat}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
                  LANGUAGE
                </Text>
                <TextInput
                  value={tplLanguage}
                  onChangeText={setTplLanguage}
                  placeholder="en_US"
                  placeholderTextColor={colors.textMuted}
                  style={[
                    styles.fieldInput,
                    {
                      color: colors.textPrimary,
                      backgroundColor: colors.subtle,
                      borderColor: colors.borderHairline,
                    },
                  ]}
                />

                {tplCategory === "AUTHENTICATION" ? (
                  <>
                    <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
                      OTP BUTTON TYPE
                    </Text>
                    <View style={{ flexDirection: "row", gap: 6 }}>
                      {(["COPY_CODE", "ONE_TAP"] as const).map((otp) => {
                        const active = authOtpType === otp;
                        return (
                          <Pressable
                            key={otp}
                            onPress={() => setAuthOtpType(otp)}
                            style={[
                              styles.chip,
                              {
                                backgroundColor: active ? colors.sage : colors.subtle,
                                borderColor: active ? colors.sage : colors.borderHairline,
                              },
                            ]}
                          >
                            <Text
                              style={{
                                color: active ? "#FAF8F5" : colors.textSecondary,
                                fontSize: 11.5,
                                fontWeight: "600",
                              }}
                            >
                              {otp === "COPY_CODE" ? "Copy Code" : "One-Tap Autofill"}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>

                    <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
                      CODE EXPIRATION (MINUTES)
                    </Text>
                    <TextInput
                      value={authExpiryMins}
                      onChangeText={setAuthExpiryMins}
                      keyboardType="numeric"
                      placeholder="10"
                      placeholderTextColor={colors.textMuted}
                      style={[
                        styles.fieldInput,
                        {
                          color: colors.textPrimary,
                          backgroundColor: colors.subtle,
                          borderColor: colors.borderHairline,
                        },
                      ]}
                    />

                    <Pressable
                      onPress={() => setAuthSecurityRec((v) => !v)}
                      style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4 }}
                    >
                      <Ionicons
                        name={authSecurityRec ? "checkbox" : "square-outline"}
                        size={18}
                        color={colors.sage}
                      />
                      <Text style={{ color: colors.textPrimary, fontSize: 12.5 }}>
                        Include security recommendation
                      </Text>
                    </Pressable>
                  </>
                ) : (
                  <>
                    <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
                      HEADER (OPTIONAL)
                    </Text>
                    <TextInput
                      value={tplHeader}
                      onChangeText={setTplHeader}
                      placeholder="e.g. Hello {{1}}"
                      placeholderTextColor={colors.textMuted}
                      style={[
                        styles.fieldInput,
                        {
                          color: colors.textPrimary,
                          backgroundColor: colors.subtle,
                          borderColor: colors.borderHairline,
                        },
                      ]}
                    />

                    <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
                      BODY *
                    </Text>
                    <TextInput
                      value={tplBody}
                      onChangeText={setTplBody}
                      placeholder="Enter message body..."
                      placeholderTextColor={colors.textMuted}
                      multiline
                      numberOfLines={4}
                      style={[
                        styles.fieldInput,
                        styles.fieldTextArea,
                        {
                          color: colors.textPrimary,
                          backgroundColor: colors.subtle,
                          borderColor: colors.borderHairline,
                        },
                      ]}
                    />

                    <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
                      FOOTER (OPTIONAL)
                    </Text>
                    <TextInput
                      value={tplFooter}
                      onChangeText={setTplFooter}
                      placeholder="e.g. Reply STOP to opt out"
                      placeholderTextColor={colors.textMuted}
                      style={[
                        styles.fieldInput,
                        {
                          color: colors.textPrimary,
                          backgroundColor: colors.subtle,
                          borderColor: colors.borderHairline,
                        },
                      ]}
                    />
                  </>
                )}

                <Pressable
                  onPress={() => void handleCreateTemplate()}
                  disabled={creating}
                  style={[
                    styles.submitBtn,
                    { backgroundColor: creating ? colors.subtle : colors.sage },
                  ]}
                >
                  {creating ? (
                    <ActivityIndicator size="small" color="#FAF8F5" />
                  ) : (
                    <Text style={styles.submitBtnText}>Submit Template</Text>
                  )}
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  headerTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  iconActionBtn: {
    width: 36,
    height: 36,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  createBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 12,
    height: 36,
    borderRadius: 11,
  },
  createBtnText: {
    color: "#FAF8F5",
    fontSize: 13,
    fontWeight: "700",
  },
  fieldLabel: { fontSize: 10.5, fontWeight: "700", letterSpacing: 0.4, marginTop: 2 },
  fieldInput: {
    borderWidth: 1,
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
  },
  fieldTextArea: {
    minHeight: 88,
    textAlignVertical: "top",
  },
  submitBtn: {
    height: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 6,
  },
  submitBtnText: {
    color: "#FAF8F5",
    fontSize: 14,
    fontWeight: "700",
  },
  safe: { flex: 1 },
  header: {
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 10,
  },
  title: { fontSize: 22, fontWeight: "700", letterSpacing: -0.4 },
  subtitle: { fontSize: 12.5, marginTop: 2 },
  filterRow: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 16,
    marginBottom: 10,
  },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  loader: { flex: 1, alignItems: "center", justifyContent: "center" },
  listContent: { paddingHorizontal: 16, paddingBottom: 20, gap: 10 },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 15,
    gap: 8,
  },
  cardTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  tplName: { flex: 1, fontSize: 15.5, fontWeight: "600" },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  bodyText: { fontSize: 13, lineHeight: 18 },
  meta: { fontSize: 11.5 },
  cardFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 10,
  },
  cardActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  inspectBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  metaGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  metaBox: {
    width: "48%",
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    gap: 4,
  },
  metaBoxTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  metaLabel: { fontSize: 10, fontWeight: "700", letterSpacing: 0.4 },
  metaValue: { fontSize: 12.5, fontWeight: "700" },
  sectionEyebrow: { fontSize: 10.5, fontWeight: "700", letterSpacing: 0.5 },
  handsetCard: {
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
  },
  waBubble: {
    padding: 12,
    borderRadius: 12,
    gap: 6,
  },
  waHeaderText: { color: "#FAF8F5", fontSize: 13.5, fontWeight: "700" },
  waBodyText: { color: "#FAF8F5", fontSize: 13, lineHeight: 18 },
  waFooterText: { color: "rgba(250,248,245,0.8)", fontSize: 11.5 },
  waTime: { color: "rgba(250,248,245,0.8)", fontSize: 10, alignSelf: "flex-end" },
  waButtonPreview: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
  },
  compHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  compFooterRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 8,
    gap: 8,
  },
  paramChip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  copyLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 6,
    alignSelf: "flex-end",
  },
  btnDetailRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 9,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 6,
    gap: 8,
  },
  btnTypeBadge: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(12, 15, 13, 0.55)",
    justifyContent: "flex-end",
  },
  modalSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    padding: 20,
    gap: 14,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  modalTitle: { fontSize: 18, fontWeight: "700", flex: 1 },
  compCard: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 10,
    gap: 4,
  },
  compType: { fontSize: 11, fontWeight: "700" },
  compText: { fontSize: 13.5, lineHeight: 19 },
  compBtnText: { fontSize: 12.5, fontWeight: "600" },
});
