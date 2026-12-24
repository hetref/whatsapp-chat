import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { WaChatLogo } from "@/src/components/ui";
import { useWaChatTheme } from "@/src/theme/palette";

export default function IndexScreen() {
  const { colors } = useWaChatTheme();

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.canvas }]}>
      <View style={styles.center}>
        <WaChatLogo size={56} />
        <Text style={[styles.title, { color: colors.textPrimary }]}>WaChat</Text>
        <ActivityIndicator
          size="small"
          color={colors.sage}
          style={{ marginTop: 18 }}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    marginTop: 12,
    fontSize: 22,
    fontWeight: "700",
    letterSpacing: -0.3,
  },
});
