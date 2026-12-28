import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter, type Href } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  EmptyState,
  ErrorBanner,
  SegmentedControl,
} from "@/src/components/ui";
import { useAuth } from "@/src/features/auth";
import { useWaChatTheme } from "@/src/theme/palette";
import { getInitials } from "@/src/utils/format";
import { ConversationRow } from "../components/ConversationRow";
import { NewChatModal } from "../components/NewChatModal";
import { useConversations } from "../hooks/useConversations";
import { chatApi } from "../services/chat.service";
import type { ChatGroupSummary } from "../types/chat.types";
import { getDisplayName } from "../utils/chat.utils";

export function ChatsScreen() {
  const { colors } = useWaChatTheme();
  const { user } = useAuth();
  const userId = user?.id;
  const router = useRouter();
  const {
    conversations,
    setupComplete,
    loading,
    refreshing,
    error,
    refresh,
    reload,
  } = useConversations(userId);

  const [segment, setSegment] = useState<"direct" | "groups">("direct");
  const [search, setSearch] = useState("");
  const [newChatOpen, setNewChatOpen] = useState(false);

  const [groups, setGroups] = useState<ChatGroupSummary[]>([]);
  const [loadingGroups, setLoadingGroups] = useState(false);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [groupDesc, setGroupDesc] = useState("");
  const [creatingGroup, setCreatingGroup] = useState(false);

  const fetchGroups = useCallback(async () => {
    if (!userId) return;
    try {
      const res = await chatApi.getGroups(userId);
      setGroups(res.groups || []);
    } catch {
      // ignore non-fatal group load error
    } finally {
      setLoadingGroups(false);
    }
  }, [userId]);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!active || !userId) return;
      await fetchGroups();
    })();
    return () => {
      active = false;
    };
  }, [userId, fetchGroups]);

  const filteredConversations = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        getDisplayName(c).toLowerCase().includes(q) ||
        c.phone_number.toLowerCase().includes(q) ||
        (c.last_message || "").toLowerCase().includes(q)
    );
  }, [conversations, search]);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter(
      (g) =>
        g.name.toLowerCase().includes(q) ||
        (g.description || "").toLowerCase().includes(q)
    );
  }, [groups, search]);

  const handleCreateChat = async (phoneNumber: string, customName?: string) => {
    await chatApi.createChat({ phoneNumber, customName });
    await reload();
  };

  const handleCreateGroup = async () => {
    if (!groupName.trim()) {
      Alert.alert("Validation", "Group name is required.");
      return;
    }
    setCreatingGroup(true);
    try {
      await chatApi.createGroup(
        { name: groupName.trim(), description: groupDesc.trim() || undefined },
        userId
      );
      setGroupName("");
      setGroupDesc("");
      setNewGroupOpen(false);
      await fetchGroups();
    } catch (err) {
      Alert.alert(
        "Group Error",
        err instanceof Error ? err.message : "Could not create broadcast group"
      );
    } finally {
      setCreatingGroup(false);
    }
  };

  const handleDeleteConversation = (id: string, name: string) => {
    Alert.alert(
      "Delete Conversation",
      `Delete chat and media history with ${name}?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              await chatApi.deleteConversation(id, userId);
              await reload();
            } catch (err) {
              Alert.alert(
                "Delete Failed",
                err instanceof Error ? err.message : "Failed to delete chat"
              );
            }
          },
        },
      ]
    );
  };

  const handleDeleteGroup = (group: ChatGroupSummary) => {
    Alert.alert("Delete Group", `Delete broadcast group "${group.name}"?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            await chatApi.deleteGroup(group.id, userId);
            await fetchGroups();
          } catch (err) {
            Alert.alert(
              "Error",
              err instanceof Error ? err.message : "Failed to delete group"
            );
          }
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.canvas }]}>
      <View
        style={[
          styles.header,
          {
            backgroundColor: colors.subtle,
            borderBottomColor: colors.borderHairline,
          },
        ]}
      >
        <View style={styles.brandRow}>
          <View
            style={[
              styles.iconBox,
              { backgroundColor: colors.tint, borderColor: colors.borderAccent },
            ]}
          >
            <Ionicons
              name="chatbubble-ellipses-outline"
              size={19}
              color={colors.deep}
            />
          </View>
          <View>
            <View style={styles.titleCountRow}>
              <Text style={[styles.title, { color: colors.textPrimary }]}>
                Messages
              </Text>
              <View
                style={[
                  styles.countPill,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.borderHairline,
                  },
                ]}
              >
                <Text style={[styles.countText, { color: colors.textMuted }]}>
                  {segment === "direct" ? conversations.length : groups.length}
                </Text>
              </View>
            </View>
            <Text style={[styles.subtitle, { color: colors.textMuted }]}>
              Direct WhatsApp Conversations
            </Text>
          </View>
        </View>

        <View style={styles.headerRight}>
          <Pressable
            onPress={() =>
              segment === "direct" ? setNewChatOpen(true) : setNewGroupOpen(true)
            }
            style={({ pressed }) => [
              styles.newChatBtn,
              { backgroundColor: pressed ? colors.sageHover : colors.sage },
            ]}
          >
            <Ionicons name="add" size={18} color="#FAF8F5" />
          </Pressable>

          <Pressable
            onPress={() => router.push("/profile" as Href)}
            style={[
              styles.profilePill,
              {
                backgroundColor: colors.tint,
                borderColor: colors.borderAccent,
              },
            ]}
          >
            <Text style={[styles.profileInitials, { color: colors.deep }]}>
              {getInitials(user?.name || user?.email)}
            </Text>
          </Pressable>
        </View>
      </View>

      <SegmentedControl
        value={segment}
        onChange={setSegment}
        compactBottom
        options={[
          { value: "direct", label: "Direct Chats" },
          { value: "groups", label: `Broadcast Groups (${groups.length})` },
        ]}
      />

      <View
        style={[
          styles.searchBar,
          {
            backgroundColor: colors.card,
            borderColor: colors.borderHairline,
          },
        ]}
      >
        <Ionicons name="search-outline" size={18} color={colors.textMuted} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder={
            segment === "direct"
              ? "Search conversations by name or number..."
              : "Search broadcast groups..."
          }
          placeholderTextColor={colors.textMuted}
          style={[styles.searchInput, { color: colors.textPrimary }]}
        />
        {search ? (
          <Pressable onPress={() => setSearch("")} hitSlop={8}>
            <Ionicons name="close-circle" size={17} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>

      {setupComplete === false ? (
        <ErrorBanner
          tone="warning"
          message="WhatsApp Cloud setup is incomplete. Connect your Meta credentials to send live messages."
        />
      ) : null}

      {error ? <ErrorBanner message={error} /> : null}

      {segment === "direct" ? (
        loading ? (
          <View style={styles.loader}>
            <ActivityIndicator size="large" color={colors.sage} />
          </View>
        ) : (
          <FlatList
            data={filteredConversations}
            keyExtractor={(item) => item.id}
            contentContainerStyle={
              filteredConversations.length === 0
                ? { flexGrow: 1 }
                : styles.listContent
            }
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={refresh}
                tintColor={colors.sage}
              />
            }
            ListEmptyComponent={
              <EmptyState
                icon="chatbubbles-outline"
                title={search ? "No matching chats" : "No conversations yet"}
                subtitle={
                  search
                    ? "Try searching another phone number or contact name."
                    : "Tap + above to start your first WhatsApp conversation."
                }
              />
            }
            renderItem={({ item }) => (
              <ConversationRow
                conversation={item}
                onPress={() =>
                  router.push({
                    pathname: "/chat/[id]",
                    params: {
                      id: item.id,
                      name: getDisplayName(item),
                      phone: item.phone_number,
                    },
                  })
                }
                onLongPress={() =>
                  handleDeleteConversation(item.id, getDisplayName(item))
                }
              />
            )}
          />
        )
      ) : loadingGroups ? (
        <View style={styles.loader}>
          <ActivityIndicator size="large" color={colors.sage} />
        </View>
      ) : (
        <FlatList
          data={filteredGroups}
          keyExtractor={(item) => item.id}
          contentContainerStyle={
            filteredGroups.length === 0 ? { flexGrow: 1 } : styles.listContent
          }
          refreshControl={
            <RefreshControl
              refreshing={loadingGroups}
              onRefresh={() => {
                setLoadingGroups(true);
                void fetchGroups();
              }}
              tintColor={colors.sage}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon="people-outline"
              title="No broadcast groups yet"
              subtitle="Tap + above to create a broadcast group for multi-contact campaigns."
            />
          }
          renderItem={({ item }) => (
            <Pressable
              onLongPress={() => handleDeleteGroup(item)}
              style={[
                styles.groupCard,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.borderHairline,
                },
              ]}
            >
              <View
                style={[
                  styles.groupIcon,
                  {
                    backgroundColor: colors.tint,
                    borderColor: colors.borderAccent,
                  },
                ]}
              >
                <Ionicons name="people" size={19} color={colors.deep} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.groupName, { color: colors.textPrimary }]}>
                  {item.name}
                </Text>
                {item.description ? (
                  <Text
                    numberOfLines={1}
                    style={{ color: colors.textMuted, fontSize: 12.5 }}
                  >
                    {item.description}
                  </Text>
                ) : null}
              </View>
              <View style={[styles.memberPill, { backgroundColor: colors.subtle }]}>
                <Text
                  style={{
                    color: colors.textSecondary,
                    fontSize: 11.5,
                    fontWeight: "600",
                  }}
                >
                  {item.member_count} members
                </Text>
              </View>
            </Pressable>
          )}
        />
      )}

      <NewChatModal
        visible={newChatOpen}
        onClose={() => setNewChatOpen(false)}
        onCreate={handleCreateChat}
      />

      <Modal
        visible={newGroupOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setNewGroupOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: colors.card, borderColor: colors.borderHairline },
            ]}
          >
            <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
              New Broadcast Group
            </Text>
            <TextInput
              value={groupName}
              onChangeText={setGroupName}
              placeholder="Group name (e.g. VIP Customers)"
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
            <TextInput
              value={groupDesc}
              onChangeText={setGroupDesc}
              placeholder="Description (optional)"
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
                onPress={() => setNewGroupOpen(false)}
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
                onPress={handleCreateGroup}
                disabled={creatingGroup}
                style={[styles.modalBtn, { backgroundColor: colors.sage }]}
              >
                {creatingGroup ? (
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
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  titleCountRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  title: { fontSize: 18, fontWeight: "700", letterSpacing: -0.3 },
  countPill: {
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  countText: { fontSize: 11, fontWeight: "600" },
  subtitle: { fontSize: 11.5, marginTop: 1 },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 8 },
  newChatBtn: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  profilePill: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  profileInitials: { fontSize: 12.5, fontWeight: "700" },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 16,
    marginBottom: 10,
    paddingHorizontal: 12,
    height: 44,
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
  },
  searchInput: { flex: 1, fontSize: 14 },
  loader: { flex: 1, alignItems: "center", justifyContent: "center" },
  listContent: { paddingHorizontal: 16, paddingBottom: 20 },
  groupCard: {
    flexDirection: "row",
    alignItems: "center",
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 8,
    gap: 12,
  },
  groupIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  groupName: { fontSize: 15, fontWeight: "600" },
  memberPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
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
