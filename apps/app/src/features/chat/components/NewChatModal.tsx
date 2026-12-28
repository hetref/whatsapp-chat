import React, { useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useWaChatTheme } from "@/src/theme/palette";

export function NewChatModal({
  visible,
  onClose,
  onCreate,
}: {
  visible: boolean;
  onClose: () => void;
  onCreate: (phoneNumber: string, customName?: string) => Promise<void>;
}) {
  const { colors } = useWaChatTheme();
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    setError(null);
    if (!phone.trim()) {
      setError("Phone number is required (e.g. 918097296453).");
      return;
    }
    setSubmitting(true);
    try {
      await onCreate(phone.trim(), name.trim() || undefined);
      setPhone("");
      setName("");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create chat");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.borderHairline },
          ]}
        >
          <Text style={[styles.title, { color: colors.textPrimary }]}>
            New WhatsApp Chat
          </Text>
          <Text style={[styles.subtitle, { color: colors.textMuted }]}>
            Include country code without + (10–15 digits).
          </Text>

          {error ? (
            <View style={[styles.errBox, { backgroundColor: colors.errorBg }]}>
              <Text style={[styles.errText, { color: colors.error }]}>{error}</Text>
            </View>
          ) : null}

          <TextInput
            value={phone}
            onChangeText={setPhone}
            placeholder="918097296453"
            placeholderTextColor={colors.textMuted}
            keyboardType="phone-pad"
            style={[
              styles.input,
              {
                color: colors.textPrimary,
                backgroundColor: colors.subtle,
                borderColor: colors.borderHairline,
              },
            ]}
          />

          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Contact name (optional)"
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

          <View style={styles.actions}>
            <Pressable
              onPress={onClose}
              disabled={submitting}
              style={[styles.btn, { borderColor: colors.borderHairline, borderWidth: 1 }]}
            >
              <Text style={{ color: colors.textSecondary, fontWeight: "600" }}>
                Cancel
              </Text>
            </Pressable>
            <Pressable
              onPress={handleSubmit}
              disabled={submitting}
              style={[styles.btn, { backgroundColor: colors.sage }]}
            >
              {submitting ? (
                <ActivityIndicator size="small" color="#FAF8F5" />
              ) : (
                <Text style={{ color: "#FAF8F5", fontWeight: "600" }}>Start Chat</Text>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(12, 15, 13, 0.55)",
    justifyContent: "center",
    padding: 20,
  },
  card: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 20,
    gap: 12,
  },
  title: {
    fontSize: 18,
    fontWeight: "700",
  },
  subtitle: {
    fontSize: 13,
  },
  errBox: {
    padding: 10,
    borderRadius: 10,
  },
  errText: {
    fontSize: 12.5,
  },
  input: {
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 14.5,
  },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
    marginTop: 4,
  },
  btn: {
    minWidth: 84,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 11,
    alignItems: "center",
  },
});
