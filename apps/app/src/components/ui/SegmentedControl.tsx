import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useWaChatTheme } from "@/src/theme/palette";

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  compactBottom = false,
}: {
  options: SegmentOption<T>[];
  value: T;
  onChange: (next: T) => void;
  compactBottom?: boolean;
}) {
  const { colors } = useWaChatTheme();

  return (
    <View style={[styles.wrap, compactBottom ? { paddingBottom: 8 } : null]}>
      <View
        style={[
          styles.track,
          {
            backgroundColor: colors.subtle,
            borderColor: colors.borderHairline,
          },
        ]}
      >
        {options.map((opt) => {
          const active = opt.value === value;
          return (
            <Pressable
              key={opt.value}
              onPress={() => onChange(opt.value)}
              style={[
                styles.btn,
                active && {
                  backgroundColor: colors.card,
                  borderColor: colors.borderAccent,
                  borderWidth: 1,
                },
              ]}
            >
              <Text
                style={[
                  styles.text,
                  { color: active ? colors.deep : colors.textSecondary },
                ]}
              >
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
  },
  track: {
    flexDirection: "row",
    padding: 4,
    borderRadius: 13,
    borderWidth: 1,
    gap: 4,
  },
  btn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 9,
    alignItems: "center",
  },
  text: {
    fontSize: 12.5,
    fontWeight: "600",
  },
});
