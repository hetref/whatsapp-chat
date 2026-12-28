import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useWaChatTheme } from "@/src/theme/palette";

export function PickerModal<T extends { id: string }>({
  visible,
  title,
  items,
  loading,
  emptyText,
  renderItemContent,
  onSelect,
  onClose,
}: {
  visible: boolean;
  title: string;
  items: T[];
  loading: boolean;
  emptyText: string;
  renderItemContent: (item: T) => { heading: string; meta: string; badge?: string };
  onSelect: (item: T) => Promise<void>;
  onClose: () => void;
}) {
  const { colors } = useWaChatTheme();
  const [sendingId, setSendingId] = useState<string | null>(null);

  const handlePress = async (item: T) => {
    setSendingId(item.id);
    try {
      await onSelect(item);
      onClose();
    } catch (err) {
      Alert.alert(
        "Request Failed",
        err instanceof Error ? err.message : "Could not complete action"
      );
    } finally {
      setSendingId(null);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.sheetBackdrop}>
        <View
          style={[
            styles.sheet,
            { backgroundColor: colors.card, borderColor: colors.borderHairline },
          ]}
        >
          <View style={styles.sheetHeader}>
            <Text style={[styles.title, { color: colors.textPrimary }]}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <Ionicons name="close" size={22} color={colors.textMuted} />
            </Pressable>
          </View>

          {loading ? (
            <ActivityIndicator color={colors.sage} style={{ marginVertical: 32 }} />
          ) : items.length === 0 ? (
            <Text style={[styles.emptyMsg, { color: colors.textMuted }]}>{emptyText}</Text>
          ) : (
            <FlatList
              data={items}
              keyExtractor={(item) => item.id}
              style={{ maxHeight: 380 }}
              renderItem={({ item }) => {
                const info = renderItemContent(item);
                const busy = sendingId === item.id;
                return (
                  <Pressable
                    onPress={() => void handlePress(item)}
                    disabled={Boolean(sendingId)}
                    style={({ pressed }) => [
                      styles.pickerRow,
                      {
                        backgroundColor: pressed ? colors.subtle : colors.canvas,
                        borderColor: colors.borderHairline,
                      },
                    ]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.pickerTitle, { color: colors.textPrimary }]}>
                        {info.heading}
                      </Text>
                      <Text style={[styles.pickerMeta, { color: colors.textMuted }]}>
                        {info.meta}
                      </Text>
                    </View>
                    {busy ? (
                      <ActivityIndicator size="small" color={colors.sage} />
                    ) : info.badge ? (
                      <View style={[styles.pill, { backgroundColor: colors.tint }]}>
                        <Text style={[styles.pillText, { color: colors.deep }]}>
                          {info.badge}
                        </Text>
                      </View>
                    ) : (
                      <Ionicons name="send" size={16} color={colors.sage} />
                    )}
                  </Pressable>
                );
              }}
            />
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  title: {
    fontSize: 18,
    fontWeight: "700",
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: "rgba(12, 15, 13, 0.55)",
    justifyContent: "flex-end",
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    padding: 20,
    gap: 12,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  emptyMsg: {
    textAlign: "center",
    paddingVertical: 28,
    fontSize: 13.5,
  },
  pickerRow: {
    flexDirection: "row",
    alignItems: "center",
    padding: 13,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 8,
    gap: 10,
  },
  pickerTitle: {
    fontSize: 14.5,
    fontWeight: "600",
  },
  pickerMeta: {
    fontSize: 12,
    marginTop: 2,
  },
  pill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  pillText: {
    fontSize: 11,
    fontWeight: "700",
  },
});
