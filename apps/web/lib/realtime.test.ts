import test from "node:test";
import assert from "node:assert/strict";
import { authorizeRealtimeSubscription } from "./realtime-auth";
import { realtimeSchema, extractConversationIdFromChannel } from "./realtime";
import {
  applyRealtimeReaction,
  applyRealtimeStatus,
  getConversationChannelName,
  mapRealtimeMessageToUi,
  mergeRealtimeMessage,
  type ChatUiMessage,
} from "./realtime-shared";

const CONV_A = "11111111-1111-4111-8111-111111111111";
const CONV_B = "22222222-2222-4222-8222-222222222222";

test("getConversationChannelName and extractConversationIdFromChannel round-trip", () => {
  const channel = getConversationChannelName(CONV_A);
  assert.equal(channel, `conversation-${CONV_A}`);
  assert.equal(extractConversationIdFromChannel(channel), CONV_A);
  assert.equal(extractConversationIdFromChannel("other-channel"), null);
});

test("realtimeSchema validates chat.message payloads", () => {
  const valid = realtimeSchema.chat.message.safeParse({
    id: "wamid.123",
    conversationId: CONV_A,
    senderId: "user-1",
    receiverId: CONV_A,
    content: "Hello realtime",
    createdAt: "2026-01-01T00:00:00.000Z",
    isSentByMe: true,
    messageType: "text",
  });
  assert.equal(valid.success, true);

  const invalid = realtimeSchema.chat.message.safeParse({
    id: "",
    conversationId: CONV_A,
    senderId: "user-1",
    content: "Missing timestamp",
  });
  assert.equal(invalid.success, false);
});

test("authorizeRealtimeSubscription rejects unauthenticated requests with 401 even if x-user-id is spoofed", async () => {
  const request = new Request("http://localhost:3000/api/realtime", {
    headers: { "x-user-id": "spoofed-user" },
  });

  const response = await authorizeRealtimeSubscription(
    request,
    [getConversationChannelName(CONV_A)],
    {
      getSession: async () => null,
      findOwnedConversationIds: async () => [CONV_A],
      isRedisConfigured: () => true,
    }
  );

  assert.ok(response);
  assert.equal(response.status, 401);
});

test("authorizeRealtimeSubscription rejects non-conversation or unauthorized channels with 403", async () => {
  const request = new Request("http://localhost:3000/api/realtime");

  const invalidChannelRes = await authorizeRealtimeSubscription(
    request,
    ["user-123"],
    {
      getSession: async () => ({ user: { id: "user-1" } }),
      findOwnedConversationIds: async () => [CONV_A],
      isRedisConfigured: () => true,
    }
  );
  assert.ok(invalidChannelRes);
  assert.equal(invalidChannelRes.status, 403);

  const crossTenantRes = await authorizeRealtimeSubscription(
    request,
    [getConversationChannelName(CONV_A), getConversationChannelName(CONV_B)],
    {
      getSession: async () => ({ user: { id: "user-1" } }),
      findOwnedConversationIds: async () => [CONV_A],
      isRedisConfigured: () => true,
    }
  );
  assert.ok(crossTenantRes);
  assert.equal(crossTenantRes.status, 403);
});

test("authorizeRealtimeSubscription returns 503 when Redis credentials are not configured", async () => {
  const request = new Request("http://localhost:3000/api/realtime");

  const res = await authorizeRealtimeSubscription(
    request,
    [getConversationChannelName(CONV_A)],
    {
      getSession: async () => ({ user: { id: "user-1" } }),
      findOwnedConversationIds: async () => [CONV_A],
      isRedisConfigured: () => false,
    }
  );

  assert.ok(res);
  assert.equal(res.status, 503);
});

test("authorizeRealtimeSubscription permits owner when Redis is configured", async () => {
  const request = new Request("http://localhost:3000/api/realtime");

  const res = await authorizeRealtimeSubscription(
    request,
    [getConversationChannelName(CONV_A)],
    {
      getSession: async () => ({ user: { id: "user-1" } }),
      findOwnedConversationIds: async () => [CONV_A],
      isRedisConfigured: () => true,
    }
  );

  assert.equal(res, undefined);
});

test("mergeRealtimeMessage deduplicates HTTP + Redis deliveries and reconciles optimistic messages", () => {
  const optimistic: ChatUiMessage = {
    id: "optimistic_123",
    sender_id: "user-1",
    receiver_id: CONV_A,
    content: "Hi there",
    timestamp: "2026-01-01T00:00:00.000Z",
    is_sent_by_me: true,
    message_type: "text",
    isOptimistic: true,
  };

  const fromRealtime = mapRealtimeMessageToUi(
    {
      id: "wamid.real.1",
      conversationId: CONV_A,
      senderId: "user-1",
      receiverId: CONV_A,
      content: "Hi there",
      createdAt: "2026-01-01T00:00:01.000Z",
      isSentByMe: true,
      messageType: "text",
      status: "sent",
    },
    "user-1"
  );
  assert.ok(fromRealtime);

  // Realtime event replaces optimistic message
  const afterRealtime = mergeRealtimeMessage([optimistic], fromRealtime);
  assert.equal(afterRealtime.length, 1);
  assert.equal(afterRealtime[0].id, "wamid.real.1");
  assert.equal(afterRealtime[0].isOptimistic, undefined);

  // Duplicate delivery with same ID is ignored
  const afterDuplicate = mergeRealtimeMessage(afterRealtime, fromRealtime);
  assert.equal(afterDuplicate.length, 1);
  assert.equal(afterDuplicate[0].id, "wamid.real.1");
});

test("mapRealtimeMessageToUi skips reaction placeholder payloads and status/reaction updaters mutate only target message", () => {
  const ignored = mapRealtimeMessageToUi(
    {
      id: "wamid.react",
      conversationId: CONV_A,
      senderId: CONV_A,
      content: "[reaction]",
      createdAt: "2026-01-01T00:00:02.000Z",
      messageType: "reaction",
    },
    "user-1"
  );
  assert.equal(ignored, null);

  const base: ChatUiMessage[] = [
    {
      id: "wamid.1",
      sender_id: "user-1",
      receiver_id: CONV_A,
      content: "Hello",
      timestamp: "2026-01-01T00:00:00.000Z",
      is_sent_by_me: true,
      status: "sent",
    },
  ];

  const withStatus = applyRealtimeStatus(base, {
    messageId: "wamid.1",
    conversationId: CONV_A,
    status: "read",
    deliveredAt: "2026-01-01T00:00:01.000Z",
    readAt: "2026-01-01T00:00:02.000Z",
    timestamp: "2026-01-01T00:00:02.000Z",
  });
  assert.equal(withStatus[0].status, "read");
  assert.equal(withStatus[0].is_read, true);

  const withReaction = applyRealtimeReaction(withStatus, {
    messageId: "wamid.1",
    conversationId: CONV_A,
    reactions: [{ emoji: "👍", from: "919999999999", timestamp: "2026-01-01T00:00:03.000Z" }],
    timestamp: "2026-01-01T00:00:03.000Z",
  });
  assert.equal(withReaction[0].reactions?.length, 1);
  assert.equal(withReaction[0].reactions?.[0].emoji, "👍");
});
