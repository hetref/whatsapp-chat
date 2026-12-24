import { useColorScheme } from "react-native";

/**
 * WaChat Editorial Botanical palette aligned with design.md.
 */
export const WACHAT_PALETTE = {
  light: {
    canvas: "#FAF8F5",
    subtle: "#F4F1EB",
    card: "#FFFFFF",
    elevated: "#FFFFFF",
    sage: "#5F7C65",
    sageHover: "#526D57",
    deep: "#2D583F",
    forest: "#062E1E",
    tint: "rgba(95, 124, 101, 0.12)",
    textPrimary: "#1C1917",
    textSecondary: "#44403C",
    textMuted: "#78716C",
    borderHairline: "rgba(231, 229, 228, 0.90)",
    borderAccent: "rgba(95, 124, 101, 0.25)",
    bubbleOutgoing: "#2D583F",
    bubbleOutgoingText: "#FAF8F5",
    bubbleIncoming: "#FFFFFF",
    bubbleIncomingText: "#1C1917",
    warning: "#D97706",
    warningBg: "rgba(217, 119, 6, 0.10)",
    error: "#B91C1C",
    errorBg: "rgba(185, 28, 28, 0.08)",
    info: "#2563EB",
    infoBg: "rgba(37, 99, 235, 0.10)",
  },
  dark: {
    canvas: "#0C0F0D",
    subtle: "#131915",
    card: "#18201B",
    elevated: "#202A24",
    sage: "#5F7C65",
    sageHover: "#526D57",
    deep: "#8EAE95",
    forest: "#D6E5D9",
    tint: "rgba(95, 124, 101, 0.18)",
    textPrimary: "#F5F5F4",
    textSecondary: "#D6D3D1",
    textMuted: "#A8A29E",
    borderHairline: "rgba(41, 48, 43, 0.90)",
    borderAccent: "rgba(142, 174, 149, 0.30)",
    bubbleOutgoing: "#2D583F",
    bubbleOutgoingText: "#FAF8F5",
    bubbleIncoming: "#18201B",
    bubbleIncomingText: "#F5F5F4",
    warning: "#F59E0B",
    warningBg: "rgba(245, 158, 11, 0.14)",
    error: "#EF4444",
    errorBg: "rgba(239, 68, 68, 0.14)",
    info: "#60A5FA",
    infoBg: "rgba(96, 165, 250, 0.14)",
  },
} as const;

export type WaChatThemeColors =
  | (typeof WACHAT_PALETTE)["light"]
  | (typeof WACHAT_PALETTE)["dark"];

export function useWaChatTheme(): {
  colors: WaChatThemeColors;
  isDark: boolean;
} {
  const scheme = useColorScheme();
  const isDark = scheme === "dark";
  return {
    colors: isDark ? WACHAT_PALETTE.dark : WACHAT_PALETTE.light,
    isDark,
  };
}
