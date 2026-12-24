import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { ScreenHeader } from "@/src/components/layout";
import {
  EmptyState,
  ErrorBanner,
  SegmentedControl,
} from "@/src/components/ui";
import { useWaChatTheme } from "@/src/theme/palette";
import {
  formatFieldLabel,
  formatFieldValue,
  formatRelativeTime,
} from "@/src/utils/format";
import { flowsApi } from "../services/flows.service";
import type {
  CombinedSubmissionItem,
  FlowSubmissionItem,
  SubmissionsApiResponse,
  WhatsAppFlowSummary,
} from "../types/flows.types";

export function FlowsScreen() {
  const { colors } = useWaChatTheme();
  const [section, setSection] = useState<"flows" | "submissions">("flows");
  const [flows, setFlows] = useState<WhatsAppFlowSummary[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionsApiResponse | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testingEmail, setTestingEmail] = useState(false);
  const [selectedSub, setSelectedSub] = useState<FlowSubmissionItem | null>(
    null
  );

  const fetchAll = useCallback(async () => {
    try {
      const [flowsRes, subsRes] = await Promise.all([
        flowsApi.getFlows(),
        flowsApi.getSubmissions({ type: "all" }).catch(() => null),
      ]);
      setFlows(flowsRes.data || []);
      if (subsRes) setSubmissions(subsRes);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load flows");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!active) return;
      await fetchAll();
    })();
    return () => {
      active = false;
    };
  }, [fetchAll]);

  const getStatusStyle = (status: WhatsAppFlowSummary["status"]) => {
    if (status === "PUBLISHED") return { bg: colors.tint, text: colors.deep };
    if (status === "DEPRECATED") return { bg: colors.errorBg, text: colors.error };
    return { bg: colors.warningBg, text: colors.warning };
  };

  const handleTestEmail = async () => {
    setTestingEmail(true);
    try {
      const res = await flowsApi.sendTestSubmissionEmail();
      Alert.alert("Email Sent", res.message);
    } catch (err) {
      Alert.alert(
        "Test Email Failed",
        err instanceof Error ? err.message : "Could not send test email"
      );
    } finally {
      setTestingEmail(false);
    }
  };

  const combinedSubmissions: CombinedSubmissionItem[] =
    submissions?.data?.all || [];

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.canvas }]}>
      <ScreenHeader
        title="WhatsApp Flows"
        subtitle="Interactive forms & submissions"
        right={
          <Pressable
            onPress={() => {
              setRefreshing(true);
              void fetchAll();
            }}
            style={[
              styles.refreshBtn,
              { backgroundColor: colors.card, borderColor: colors.borderHairline },
            ]}
          >
            <Ionicons name="refresh" size={18} color={colors.textPrimary} />
          </Pressable>
        }
      />

      <SegmentedControl
        value={section}
        onChange={setSection}
        options={[
          { value: "flows", label: `Flows (${flows.length})` },
          { value: "submissions", label: `Submissions (${combinedSubmissions.length})` },
        ]}
      />

      {error ? <ErrorBanner message={error} /> : null}

      {loading ? (
        <View style={styles.loader}>
          <ActivityIndicator size="large" color={colors.sage} />
        </View>
      ) : section === "flows" ? (
        <FlatList
          data={flows}
          keyExtractor={(item) => item.id}
          contentContainerStyle={
            flows.length === 0 ? { flexGrow: 1 } : styles.listContent
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void fetchAll();
              }}
              tintColor={colors.sage}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon="git-branch-outline"
              title="No WhatsApp Flows found"
              subtitle="Create or publish a WhatsApp Flow to send it in chats and track submissions."
            />
          }
          renderItem={({ item }) => {
            const badge = getStatusStyle(item.status);
            return (
              <View
                style={[
                  styles.card,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.borderHairline,
                  },
                ]}
              >
                <View style={styles.cardTop}>
                  <Text
                    numberOfLines={1}
                    style={[styles.flowName, { color: colors.textPrimary }]}
                  >
                    {item.name}
                  </Text>
                  <View style={[styles.badge, { backgroundColor: badge.bg }]}>
                    <Text style={[styles.badgeText, { color: badge.text }]}>
                      {item.status}
                    </Text>
                  </View>
                </View>

                {item.description ? (
                  <Text
                    numberOfLines={2}
                    style={[styles.desc, { color: colors.textSecondary }]}
                  >
                    {item.description}
                  </Text>
                ) : null}

                <View style={styles.metaRow}>
                  <Text style={[styles.meta, { color: colors.textMuted }]}>
                    {item.category}
                    {item.metaFlowId ? ` • ID ${item.metaFlowId}` : ""}
                  </Text>
                  <Text style={[styles.meta, { color: colors.sage }]}>
                    Updated {formatRelativeTime(item.updatedAt)}
                  </Text>
                </View>
              </View>
            );
          }}
        />
      ) : (
        <FlatList
          data={combinedSubmissions}
          keyExtractor={(item) => `${item.itemType}-${item.id}`}
          contentContainerStyle={
            combinedSubmissions.length === 0 ? { flexGrow: 1 } : styles.listContent
          }
          ListHeaderComponent={
            submissions?.emailNotifications ? (
              <View
                style={[
                  styles.emailCard,
                  {
                    backgroundColor: submissions.emailNotifications.configured
                      ? colors.tint
                      : colors.warningBg,
                    borderColor: submissions.emailNotifications.configured
                      ? colors.borderAccent
                      : colors.warning,
                  },
                ]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.textPrimary, fontSize: 12.5, fontWeight: "700" }}>
                    Email Alerts:{" "}
                    {submissions.emailNotifications.configured ? "Active" : "SMTP Required"}
                  </Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 11.5, marginTop: 2 }}>
                    {submissions.emailNotifications.configured
                      ? `Notifies ${submissions.emailNotifications.ownerEmail || "owner"}`
                      : "Configure SMTP in apps/api/.env"}
                  </Text>
                </View>
                <Pressable
                  onPress={handleTestEmail}
                  disabled={!submissions.emailNotifications.configured || testingEmail}
                  style={[styles.testEmailBtn, { backgroundColor: colors.sage }]}
                >
                  {testingEmail ? (
                    <ActivityIndicator size="small" color="#FAF8F5" />
                  ) : (
                    <Text style={{ color: "#FAF8F5", fontSize: 12, fontWeight: "600" }}>
                      Test Email
                    </Text>
                  )}
                </Pressable>
              </View>
            ) : undefined
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void fetchAll();
              }}
              tintColor={colors.sage}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon="clipboard-outline"
              title="No submissions yet"
              subtitle="Completed WhatsApp Flows and template replies will appear here."
            />
          }
          renderItem={({ item }) => {
            const isFlow = item.itemType === "flow";
            return (
              <Pressable
                onPress={() => {
                  if (isFlow) setSelectedSub(item);
                }}
                style={[
                  styles.card,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.borderHairline,
                  },
                ]}
              >
                <View style={styles.cardTop}>
                  <Text style={[styles.flowName, { color: colors.textPrimary }]}>
                    {isFlow ? item.flowName : item.templateName}
                  </Text>
                  <Text style={{ color: colors.textMuted, fontSize: 11.5 }}>
                    {formatRelativeTime(item.submittedAt)}
                  </Text>
                </View>
                <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
                  {item.contactName} • {item.contactPhone}
                </Text>
                <Text style={{ color: isFlow ? colors.sage : colors.textMuted, fontSize: 12 }}>
                  {isFlow ? "Tap to inspect fields →" : `Clicked: ${item.buttonText}`}
                </Text>
              </Pressable>
            );
          }}
        />
      )}

      <Modal
        visible={Boolean(selectedSub)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedSub(null)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalSheet,
              { backgroundColor: colors.card, borderColor: colors.borderHairline },
            ]}
          >
            <View style={styles.cardTop}>
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
                {selectedSub?.flowName}
              </Text>
              <Pressable onPress={() => setSelectedSub(null)} hitSlop={8}>
                <Ionicons name="close" size={22} color={colors.textMuted} />
              </Pressable>
            </View>
            <ScrollView style={{ maxHeight: 360 }}>
              {selectedSub
                ? Object.entries(selectedSub.responseData || {})
                    .filter(([k]) => k !== "flow_token" && k !== "flowToken")
                    .map(([key, val]) => (
                      <View
                        key={key}
                        style={[
                          styles.fieldRow,
                          { borderBottomColor: colors.borderHairline },
                        ]}
                      >
                        <Text style={[styles.fieldKey, { color: colors.textMuted }]}>
                          {formatFieldLabel(key)}
                        </Text>
                        <Text style={[styles.fieldVal, { color: colors.textPrimary }]}>
                          {formatFieldValue(val)}
                        </Text>
                      </View>
                    ))
                : null}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  loader: { flex: 1, alignItems: "center", justifyContent: "center" },
  listContent: { paddingHorizontal: 16, paddingBottom: 20, gap: 10 },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 15,
    gap: 7,
  },
  cardTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  flowName: { flex: 1, fontSize: 15.5, fontWeight: "600" },
  badge: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999 },
  badgeText: { fontSize: 10.5, fontWeight: "700" },
  desc: { fontSize: 13, lineHeight: 18 },
  metaRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  meta: { fontSize: 11.5, fontWeight: "500" },
  emailCard: {
    flexDirection: "row",
    alignItems: "center",
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    gap: 10,
    marginBottom: 4,
  },
  testEmailBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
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
  modalTitle: { fontSize: 18, fontWeight: "700", flex: 1 },
  fieldRow: { paddingVertical: 10, borderBottomWidth: 1, gap: 3 },
  fieldKey: { fontSize: 11, fontWeight: "600", textTransform: "uppercase" },
  fieldVal: { fontSize: 14.5 },
});
