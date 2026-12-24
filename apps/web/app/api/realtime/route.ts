import { handle } from "@upstash/realtime";
import { realtime } from "@/lib/realtime";
import { authorizeRealtimeSubscription } from "@/lib/realtime-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle({
  realtime,
  middleware: async ({ request, channels }) => {
    return authorizeRealtimeSubscription(request, channels);
  },
});
