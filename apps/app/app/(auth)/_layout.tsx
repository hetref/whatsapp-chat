import { Stack } from "expo-router";
import { useWaChatTheme } from "@/src/theme/palette";

export default function AuthLayout() {
  const { colors } = useWaChatTheme();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.canvas },
      }}
    />
  );
}
