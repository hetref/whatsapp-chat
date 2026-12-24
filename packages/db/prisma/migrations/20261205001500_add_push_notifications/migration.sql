CREATE TYPE "PushReceiptStatus" AS ENUM ('PENDING', 'DELIVERED', 'ERROR', 'EXPIRED');

CREATE TABLE "push_device_tokens" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "platform" VARCHAR(16) NOT NULL,
    "device_name" VARCHAR(120),
    "app_version" VARCHAR(32),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disabled_at" TIMESTAMP(3),
    "disabled_reason" VARCHAR(120),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "push_device_tokens_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "push_notification_receipts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "device_token_id" UUID NOT NULL,
    "ticket_id" TEXT,
    "event_key" TEXT NOT NULL,
    "event_type" VARCHAR(24) NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "status" "PushReceiptStatus" NOT NULL DEFAULT 'PENDING',
    "error_code" VARCHAR(64),
    "error_message" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_check_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "checked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "push_notification_receipts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "push_device_tokens_token_key"
ON "push_device_tokens"("token");

CREATE INDEX "idx_push_device_tokens_user_active"
ON "push_device_tokens"("user_id", "is_active");

CREATE UNIQUE INDEX "push_notification_receipts_ticket_id_key"
ON "push_notification_receipts"("ticket_id");

CREATE UNIQUE INDEX "push_receipts_device_event_key"
ON "push_notification_receipts"("device_token_id", "event_key");

CREATE INDEX "idx_push_receipts_status_next_check"
ON "push_notification_receipts"("status", "next_check_at");

CREATE INDEX "idx_push_receipts_device_token_id"
ON "push_notification_receipts"("device_token_id");

ALTER TABLE "push_device_tokens"
ADD CONSTRAINT "push_device_tokens_user_id_fkey"
FOREIGN KEY ("user_id") REFERENCES "users"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "push_notification_receipts"
ADD CONSTRAINT "push_notification_receipts_device_token_id_fkey"
FOREIGN KEY ("device_token_id") REFERENCES "push_device_tokens"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
