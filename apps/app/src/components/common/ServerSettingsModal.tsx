import React, { useState } from "react";
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { getApiUrlStatus } from "@/src/config/app-config";
import { useWaChatTheme } from "@/src/theme/palette";

interface ServerSettingsModalProps {
  visible: boolean;
  currentUrl: string;
  onSave: (url: string | null) => Promise<void>;
  onClose: () => void;
}

export function ServerSettingsModal({
  visible,
  currentUrl,
  onSave,
  onClose,
}: ServerSettingsModalProps) {
  const { colors } = useWaChatTheme();
  const [input, setInput] = useState(currentUrl);
  const [saving, setSaving] = useState(false);

  const status = getApiUrlStatus();

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(input.trim() || null);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    try {
      await onSave(null);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onShow={() => setInput(currentUrl)}
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.borderHairline },
          ]}
        >
          <Text style={[styles.title, { color: colors.textPrimary }]}>
            WaChat Server URL
          </Text>
          <Text style={[styles.desc, { color: colors.textMuted }]}>
            Point the mobile app to your running Express API backend (port 4000) using your PC&apos;s LAN IP or HTTPS tunnel URL.
            {status.source === "inferred" && status.baseUrl
              ? `\n\nAuto-detected: ${status.baseUrl}`
              : ""}
          </Text>

          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder="http://192.168.1.50:4000"
            placeholderTextColor={colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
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
              onPress={handleReset}
              disabled={saving}
              style={[styles.btn, { borderColor: colors.borderHairline, borderWidth: 1 }]}
            >
              <Text style={[styles.btnText, { color: colors.textSecondary }]}>
                Auto
              </Text>
            </Pressable>
            <Pressable
              onPress={onClose}
              disabled={saving}
              style={[styles.btn, { borderColor: colors.borderHairline, borderWidth: 1 }]}
            >
              <Text style={[styles.btnText, { color: colors.textSecondary }]}>
                Cancel
              </Text>
            </Pressable>
            <Pressable
              onPress={handleSave}
              disabled={saving}
              style={[styles.btn, { backgroundColor: colors.sage }]}
            >
              <Text style={[styles.btnText, { color: "#FAF8F5" }]}>
                {saving ? "Saving..." : "Save"}
              </Text>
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
  desc: {
    fontSize: 13,
    lineHeight: 19,
  },
  input: {
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 14,
  },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
    marginTop: 4,
  },
  btn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
  },
  btnText: {
    fontSize: 13.5,
    fontWeight: "600",
  },
});
