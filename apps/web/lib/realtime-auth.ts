import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  extractCampaignIdFromChannel,
  extractConversationIdFromChannel,
  isUpstashRedisConfigured,
} from "@/lib/realtime";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface RealtimeAuthorizationDeps {
  getSession?: (headers: Headers) => Promise<{ user?: { id?: string | null } } | null>;
  findOwnedConversationIds?: (userId: string, candidateIds: string[]) => Promise<string[]>;
  isRedisConfigured?: () => boolean;
}

/**
 * Verifies Better Auth session identity and database ownership for every
 * requested `conversation-{conversationId}` Upstash Realtime channel.
 */
export async function authorizeRealtimeSubscription(
  request: Request,
  channels: string[],
  deps: RealtimeAuthorizationDeps = {}
): Promise<Response | void> {
  const getSession =
    deps.getSession ||
    ((reqHeaders: Headers) => auth.api.getSession({ headers: reqHeaders }));
  const isConfigured = deps.isRedisConfigured || isUpstashRedisConfigured;

  const session = await getSession(request.headers).catch(() => null);
  const userId = session?.user?.id ? String(session.user.id) : null;

  if (!userId) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!Array.isArray(channels) || channels.length === 0) {
    return Response.json(
      { error: "At least one conversation channel is required" },
      { status: 400 }
    );
  }

  const conversationIds: string[] = [];
  const campaignIds: string[] = [];
  for (const channel of channels) {
    const conversationId = extractConversationIdFromChannel(channel);
    const campaignId = extractCampaignIdFromChannel(channel);
    if (conversationId && UUID_REGEX.test(conversationId)) {
      conversationIds.push(conversationId);
    } else if (campaignId && UUID_REGEX.test(campaignId)) {
      campaignIds.push(campaignId);
    } else {
      return Response.json(
        { error: "Forbidden: Invalid realtime channel" },
        { status: 403 }
      );
    }
  }

  const uniqueConversationIds = Array.from(new Set(conversationIds));
  const uniqueCampaignIds = Array.from(new Set(campaignIds));

  if (uniqueConversationIds.length > 0) {
    const findOwned =
      deps.findOwnedConversationIds ||
      (async (uid: string, ids: string[]) => {
        const [ownedContacts, ownedGroups] = await Promise.all([
          prisma.contact.findMany({
            where: { userId: uid, id: { in: ids } },
            select: { id: true },
          }),
          prisma.chatGroup.findMany({
            where: { ownerId: uid, id: { in: ids } },
            select: { id: true },
          }),
        ]);
        return [
          ...ownedContacts.map((c) => c.id),
          ...ownedGroups.map((g) => g.id),
        ];
      });

    const authorizedIds = new Set(await findOwned(userId, uniqueConversationIds));
    const unauthorized = uniqueConversationIds.some((id) => !authorizedIds.has(id));
    if (unauthorized) {
      return Response.json(
        { error: "Forbidden: Conversation access denied" },
        { status: 403 }
      );
    }
  }

  if (uniqueCampaignIds.length > 0) {
    const ownedCampaigns = await prisma.campaign.findMany({
      where: { userId, id: { in: uniqueCampaignIds } },
      select: { id: true },
    });
    const authorizedCampaignIds = new Set(ownedCampaigns.map((c) => c.id));
    if (uniqueCampaignIds.some((id) => !authorizedCampaignIds.has(id))) {
      return Response.json(
        { error: "Forbidden: Campaign access denied" },
        { status: 403 }
      );
    }
  }

  if (!isConfigured()) {
    return Response.json(
      { error: "Upstash Redis Realtime is not configured" },
      { status: 503 }
    );
  }

  return undefined;
}
