import { Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useWaChatTheme } from "@/src/theme/palette";

export default function TabsLayout() {
  const { colors } = useWaChatTheme();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.sage,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: {
          backgroundColor: colors.card,
          borderTopColor: colors.borderHairline,
          borderTopWidth: 1,
          height: 62,
          paddingBottom: 8,
          paddingTop: 6,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: "600",
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Chats",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="chatbubbles-outline" size={size} color={String(color)} />
          ),
        }}
      />
      <Tabs.Screen
        name="templates"
        options={{
          title: "Templates",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="document-text-outline" size={size} color={String(color)} />
          ),
        }}
      />
      <Tabs.Screen
        name="flows"
        options={{
          title: "Flows",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="git-branch-outline" size={size} color={String(color)} />
          ),
        }}
      />
      <Tabs.Screen
        name="media"
        options={{
          title: "Media",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="images-outline" size={size} color={String(color)} />
          ),
        }}
      />
      <Tabs.Screen
        name="api-keys"
        options={{
          title: "API Keys",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="key-outline" size={size} color={String(color)} />
          ),
        }}
      />
    </Tabs>
  );
}
