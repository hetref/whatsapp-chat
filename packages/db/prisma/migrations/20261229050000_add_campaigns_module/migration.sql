CREATE TYPE "CampaignStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'SENDING', 'PAUSED', 'COMPLETED', 'CANCELLED', 'FAILED');
CREATE TYPE "CampaignRuleTriggerType" AS ENUM ('BUTTON_CLICK', 'KEYWORD', 'ANY_REPLY');
CREATE TYPE "CampaignRuleActionType" AS ENUM ('SEND_FLOW', 'SEND_TEXT', 'SEND_TEMPLATE', 'NO_ACTION');
CREATE TYPE "CampaignDeliveryStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'SKIPPED');
CREATE TYPE "CampaignOutcome" AS ENUM ('NO_REPLY', 'REPLIED_OTHER', 'NOT_INTERESTED', 'INTERESTED', 'FLOW_SENT', 'FORM_SUBMITTED');

CREATE TABLE "campaigns" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" TEXT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(1000),
    "status" "CampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "template_name" TEXT NOT NULL,
    "template_language" VARCHAR(32) NOT NULL DEFAULT 'en_US',
    "template_category" VARCHAR(32),
    "template_snapshot" JSONB NOT NULL,
    "variable_mapping" JSONB NOT NULL DEFAULT '{}',
    "media_url" TEXT,
    "media_id" TEXT,
    "batch_size" INTEGER NOT NULL DEFAULT 10,
    "batch_delay_sec" INTEGER NOT NULL DEFAULT 3,
    "per_message_delay_ms" INTEGER NOT NULL DEFAULT 350,
    "follow_up_delay_hours" INTEGER NOT NULL DEFAULT 24,
    "webhook_url" TEXT,
    "webhook_secret" TEXT,
    "push_alerts_enabled" BOOLEAN NOT NULL DEFAULT true,
    "email_alerts_enabled" BOOLEAN NOT NULL DEFAULT true,
    "scheduled_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "paused_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "campaign_rules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "campaign_id" UUID NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "name" VARCHAR(120),
    "trigger_type" "CampaignRuleTriggerType" NOT NULL,
    "trigger_value" TEXT,
    "outcome_label" "CampaignOutcome" NOT NULL DEFAULT 'REPLIED_OTHER',
    "action_type" "CampaignRuleActionType" NOT NULL DEFAULT 'NO_ACTION',
    "action_config" JSONB NOT NULL DEFAULT '{}',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_rules_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "campaign_recipients" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "campaign_id" UUID NOT NULL,
    "contact_id" UUID,
    "phone_number" TEXT NOT NULL,
    "contact_name" TEXT,
    "variables" JSONB NOT NULL DEFAULT '{}',
    "custom_fields" JSONB NOT NULL DEFAULT '{}',
    "outbound_message_id" TEXT,
    "flow_message_id" TEXT,
    "flow_token" TEXT,
    "matched_rule_id" UUID,
    "flow_submission_id" UUID,
    "delivery_status" "CampaignDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "outcome" "CampaignOutcome" NOT NULL DEFAULT 'NO_REPLY',
    "clicked_button" TEXT,
    "last_reply_text" TEXT,
    "error_message" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sent_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    "read_at" TIMESTAMP(3),
    "first_reply_at" TIMESTAMP(3),
    "button_clicked_at" TIMESTAMP(3),
    "flow_sent_at" TIMESTAMP(3),
    "flow_submitted_at" TIMESTAMP(3),
    "failed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_recipients_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "campaign_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "campaign_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "event_type" VARCHAR(48) NOT NULL,
    "dedupe_key" TEXT,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "idx_campaigns_user_created" ON "campaigns"("user_id", "created_at" DESC);
CREATE INDEX "idx_campaigns_user_status" ON "campaigns"("user_id", "status");
CREATE INDEX "idx_campaigns_status_scheduled" ON "campaigns"("status", "scheduled_at");

CREATE INDEX "idx_campaign_rules_campaign_priority" ON "campaign_rules"("campaign_id", "priority");

CREATE UNIQUE INDEX "campaign_recipients_outbound_message_id_key" ON "campaign_recipients"("outbound_message_id");
CREATE UNIQUE INDEX "campaign_recipients_flow_message_id_key" ON "campaign_recipients"("flow_message_id");
CREATE UNIQUE INDEX "campaign_recipients_flow_token_key" ON "campaign_recipients"("flow_token");
CREATE UNIQUE INDEX "campaign_recipients_campaign_phone_key" ON "campaign_recipients"("campaign_id", "phone_number");
CREATE INDEX "idx_campaign_recipients_campaign_delivery" ON "campaign_recipients"("campaign_id", "delivery_status");
CREATE INDEX "idx_campaign_recipients_campaign_outcome" ON "campaign_recipients"("campaign_id", "outcome");
CREATE INDEX "idx_campaign_recipients_contact_id" ON "campaign_recipients"("contact_id");
CREATE INDEX "idx_campaign_recipients_flow_submission_id" ON "campaign_recipients"("flow_submission_id");

CREATE UNIQUE INDEX "campaign_events_dedupe_key_key" ON "campaign_events"("dedupe_key");
CREATE INDEX "idx_campaign_events_campaign_date" ON "campaign_events"("campaign_id", "occurred_at" DESC);
CREATE INDEX "idx_campaign_events_recipient_date" ON "campaign_events"("recipient_id", "occurred_at" ASC);
CREATE INDEX "idx_campaign_events_campaign_type" ON "campaign_events"("campaign_id", "event_type");

ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "campaign_rules" ADD CONSTRAINT "campaign_rules_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_flow_submission_id_fkey" FOREIGN KEY ("flow_submission_id") REFERENCES "whatsapp_flow_submissions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "campaign_events" ADD CONSTRAINT "campaign_events_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "campaign_events" ADD CONSTRAINT "campaign_events_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "campaign_recipients"("id") ON DELETE CASCADE ON UPDATE CASCADE;
