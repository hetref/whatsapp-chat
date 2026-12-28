import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { ScreenHeader } from "@/src/components/layout";
import { EmptyState, ErrorBanner } from "@/src/components/ui";
import { useAuth } from "@/src/features/auth";
import { useWaChatTheme } from "@/src/theme/palette";
import { formatRelativeTime } from "@/src/utils/format";
import { apiKeysApi } from "../services/api-keys.service";
import type { ApiKeyItem } from "../types/api-keys.types";

export function ApiKeysScreen() {
  const { colors } = useWaChatTheme();
  const { user } = useAuth();
  const userId = user?.id;

  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [planLockedMsg, setPlanLockedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [newKeyName, setNewKeyName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createdKeyValue, setCreatedKeyValue] = useState<string | null>(null);
  const [revealedKeys, setRevealedKeys] = useState<Record<string, string>>({});
  const [revealingId, setRevealingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const fetchKeys = useCallback(async () => {
    if (!userId) return;
    try {
      const res = await apiKeysApi.getApiKeys(userId);
      setKeys(res.data || []);
      setPlanLockedMsg(null);
      setError(null);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to load API keys";
      if (msg.toLowerCase().includes("silver") || msg.toLowerCase().includes("plan")) {
        setPlanLockedMsg(msg);
        setError(null);
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [userId]);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!active) return;
      await fetchKeys();
    })();
    return () => {
      active = false;
    };
  }, [fetchKeys]);

  const handleCreate = async () => {
    if (!newKeyName.trim()) {
      Alert.alert("Name Required", "Enter a descriptive name for the API key.");
      return;
    }
    setCreating(true);
    try {
      const res = await apiKeysApi.createApiKey(newKeyName.trim(), userId);
      setCreatedKeyValue(res.data.key);
      setNewKeyName("");
      setCreateOpen(false);
      await fetchKeys();
    } catch (err) {
      Alert.alert(
        "Create Failed",
        err instanceof Error ? err.message : "Could not create API key"
      );
    } finally {
      setCreating(false);
    }
  };

  const handleReveal = async (item: ApiKeyItem) => {
    if (revealedKeys[item.id]) {
      setRevealedKeys((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      return;
    }

    setRevealingId(item.id);
    try {
      const res = await apiKeysApi.revealApiKey(item.id, userId);
      setRevealedKeys((prev) => ({ ...prev, [item.id]: res.data.key }));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reveal API key");
    } finally {
      setRevealingId(null);
    }
  };

  const handleCopy = async (id: string, value: string) => {
    try {
      if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(value);
      }
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 2000);
    } catch {
      setError("Could not copy API key to clipboard");
    }
  };

  const handleRevoke = (item: ApiKeyItem) => {
    Alert.alert("Revoke API Key", `Revoke "${item.name}"? External calls using it will fail.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Revoke",
        style: "destructive",
        onPress: async () => {
          try {
            await apiKeysApi.revokeApiKey(item.id, userId);
            await fetchKeys();
          } catch (err) {
            Alert.alert(
              "Error",
              err instanceof Error ? err.message : "Could not revoke key"
            );
          }
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.canvas }]}>
      <ScreenHeader
        title="API Keys"
        subtitle="Programmatic WhatsApp Cloud endpoints"
        right={
          !planLockedMsg ? (
            <Pressable
              onPress={() => setCreateOpen(true)}
              style={({ pressed }) => [
                styles.addBtn,
                { backgroundColor: pressed ? colors.sageHover : colors.sage },
              ]}
            >
              <Ionicons name="add" size={18} color="#FAF8F5" />
              <Text style={styles.addBtnText}>New Key</Text>
            </Pressable>
          ) : undefined
        }
      />

      {createdKeyValue ? (
        <View
          style={[
            styles.banner,
            { backgroundColor: colors.tint, borderColor: colors.borderAccent },
          ]}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.deep, fontSize: 12, fontWeight: "700" }}>
              New API Key Created (save securely):
            </Text>
            <Text
              selectable
              style={{ color: colors.textPrimary, fontSize: 12, marginTop: 4 }}
            >
              {createdKeyValue}
            </Text>
          </View>
          <Pressable onPress={() => setCreatedKeyValue(null)} hitSlop={8}>
            <Ionicons name="close" size={18} color={colors.textMuted} />
          </Pressable>
        </View>
      ) : null}

      {error ? <ErrorBanner message={error} compact /> : null}

      {loading ? (
        <View style={styles.loader}>
          <ActivityIndicator size="large" color={colors.sage} />
        </View>
      ) : planLockedMsg ? (
        <EmptyState
          icon="lock-closed-outline"
          title="API Keys Locked"
          subtitle={planLockedMsg}
        />
      ) : (
        <FlatList
          data={keys}
          keyExtractor={(item) => item.id}
          contentContainerStyle={
            keys.length === 0 ? { flexGrow: 1 } : styles.listContent
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void fetchKeys();
              }}
              tintColor={colors.sage}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon="key-outline"
              title="No API keys created"
              subtitle="Tap + New Key to generate a Bearer API key for external WaChat API integrations."
            />
          }
          renderItem={({ item }) => (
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
                <Text style={[styles.keyName, { color: colors.textPrimary }]}>
                  {item.name}
                </Text>
                <View
                  style={[
                    styles.statusBadge,
                    {
                      backgroundColor: item.is_active
                        ? colors.tint
                        : colors.errorBg,
                    },
                  ]}
                >
                  <Text
                    style={{
                      color: item.is_active ? colors.deep : colors.error,
                      fontSize: 10.5,
                      fontWeight: "700",
                    }}
                  >
                    {item.is_active ? "ACTIVE" : "REVOKED"}
                  </Text>
                </View>
              </View>

              <Text selectable style={[styles.partialKey, { color: colors.textSecondary }]}>
                {revealedKeys[item.id] ?? `${item.partial_key}••••••••••••••••`}
              </Text>

              <View style={styles.cardFooter}>
                <Text style={{ color: colors.textMuted, fontSize: 11.5 }}>
                  Created {formatRelativeTime(item.created_at)}
                </Text>
                {item.is_active ? (
                  <View style={styles.actionsRow}>
                    {revealedKeys[item.id] ? (
                      <Pressable
                        onPress={() => void handleCopy(item.id, revealedKeys[item.id])}
                        style={[
                          styles.actionChip,
                          { borderColor: colors.sage },
                        ]}
                      >
                        <Text style={{ color: colors.sage, fontSize: 12, fontWeight: "600" }}>
                          {copiedId === item.id ? "Copied" : "Copy"}
                        </Text>
                      </Pressable>
                    ) : null}
                    <Pressable
                      onPress={() => void handleReveal(item)}
                      disabled={revealingId === item.id}
                      style={[
                        styles.actionChip,
                        { borderColor: colors.borderHairline },
                      ]}
                    >
                      {revealingId === item.id ? (
                        <ActivityIndicator size="small" color={colors.deep} />
                      ) : (
                        <Text style={{ color: colors.deep, fontSize: 12, fontWeight: "600" }}>
                          {revealedKeys[item.id] ? "Hide" : "Reveal"}
                        </Text>
                      )}
                    </Pressable>
                    <Pressable
                      onPress={() => handleRevoke(item)}
                      style={[
                        styles.actionChip,
                        { borderColor: colors.error },
                      ]}
                    >
                      <Text style={{ color: colors.error, fontSize: 12, fontWeight: "600" }}>
                        Revoke
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            </View>
          )}
        />
      )}

      <Modal
        visible={createOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setCreateOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: colors.card, borderColor: colors.borderHairline },
            ]}
          >
            <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
              Create API Key
            </Text>
            <TextInput
              value={newKeyName}
              onChangeText={setNewKeyName}
              placeholder="e.g. CRM Integration"
              placeholderTextColor={colors.textMuted}
              style={[
                styles.modalInput,
                {
                  color: colors.textPrimary,
                  backgroundColor: colors.subtle,
                  borderColor: colors.borderHairline,
                },
              ]}
            />
            <View style={styles.modalActions}>
              <Pressable
                onPress={() => setCreateOpen(false)}
                style={[
                  styles.modalBtn,
                  { borderColor: colors.borderHairline, borderWidth: 1 },
                ]}
              >
                <Text style={{ color: colors.textSecondary, fontWeight: "600" }}>
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                onPress={handleCreate}
                disabled={creating}
                style={[styles.modalBtn, { backgroundColor: colors.sage }]}
              >
                {creating ? (
                  <ActivityIndicator size="small" color="#FAF8F5" />
                ) : (
                  <Text style={{ color: "#FAF8F5", fontWeight: "600" }}>
                    Create
                  </Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  addBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 11,
  },
  addBtnText: { color: "#FAF8F5", fontSize: 12.5, fontWeight: "600" },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    margin: 16,
    marginBottom: 4,
    padding: 12,
    borderRadius: 13,
    borderWidth: 1,
  },
  loader: { flex: 1, alignItems: "center", justifyContent: "center" },
  listContent: { padding: 16, gap: 10 },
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
  keyName: { flex: 1, fontSize: 15.5, fontWeight: "600" },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  partialKey: { fontSize: 13, fontWeight: "500" },
  cardFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 2,
  },
  actionsRow: { flexDirection: "row", gap: 8 },
  actionChip: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(12, 15, 13, 0.55)",
    justifyContent: "center",
    padding: 20,
  },
  modalCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 20,
    gap: 12,
  },
  modalTitle: { fontSize: 18, fontWeight: "700" },
  modalInput: {
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 14.5,
  },
  modalActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
  },
  modalBtn: {
    minWidth: 84,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 11,
    alignItems: "center",
  },
});
