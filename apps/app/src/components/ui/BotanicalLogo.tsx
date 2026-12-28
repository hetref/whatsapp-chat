import React from "react";
import { StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useWaChatTheme } from "@/src/theme/palette";

export function WaChatLogo({ size = 40 }: { size?: number }) {
  const { colors } = useWaChatTheme();
  return (
    <View
      style={[
        styles.badge,
        {
          width: size,
          height: size,
          borderRadius: Math.round(size * 0.3),
          backgroundColor: colors.deep,
        },
      ]}
    >
      <Ionicons
        name="chatbubble-ellipses"
        size={Math.round(size * 0.54)}
        color="#FAF8F5"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignItems: "center",
    justifyContent: "center",
  },
});
