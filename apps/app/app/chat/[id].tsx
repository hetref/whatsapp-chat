import { useLocalSearchParams } from "expo-router";
import { ChatDetailScreen } from "@/src/features/chat";

export default function ChatDetailRoute() {
  const params = useLocalSearchParams<{
    id: string;
    name?: string;
    phone?: string;
  }>();

  return (
    <ChatDetailScreen
      conversationId={params.id}
      initialName={params.name}
      initialPhone={params.phone}
    />
  );
}
