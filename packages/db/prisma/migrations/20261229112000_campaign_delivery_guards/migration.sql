-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "CampaignDeliveryStatus" ADD VALUE 'ACCEPTED';
ALTER TYPE "CampaignDeliveryStatus" ADD VALUE 'HELD';
ALTER TYPE "CampaignDeliveryStatus" ADD VALUE 'UNCONFIRMED';

-- AlterTable
ALTER TABLE "campaigns" ADD COLUMN     "health" JSONB,
ADD COLUMN     "interestOnly" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "nextRunAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "pauseReason" TEXT,
ADD COLUMN     "purpose" TEXT NOT NULL DEFAULT 'marketing',
ADD COLUMN     "senderId" TEXT,
ADD COLUMN     "wave" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "campaign_recipients" ADD COLUMN     "acceptedAt" TIMESTAMP(3),
ADD COLUMN     "batch" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "consentAt" TIMESTAMP(3),
ADD COLUMN     "decision" TEXT,
ADD COLUMN     "decisionAt" TIMESTAMP(3),
ADD COLUMN     "errorCode" TEXT,
ADD COLUMN     "evidence" TEXT,
ADD COLUMN     "flowDueAt" TIMESTAMP(3),
ADD COLUMN     "flowStatus" TEXT,
ADD COLUMN     "nextAttemptAt" TIMESTAMP(3),
ADD COLUMN     "sequence" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "wave" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "campaign_student_links" (
    "recipientId" UUID NOT NULL,
    "studentId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "school" TEXT,

    CONSTRAINT "campaign_student_links_pkey" PRIMARY KEY ("recipientId","studentId","role")
);

-- CreateTable
CREATE TABLE "campaign_attempts" (
    "id" UUID NOT NULL,
    "recipientId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "senderId" TEXT NOT NULL,
    "providerId" TEXT,
    "state" TEXT NOT NULL,
    "code" TEXT,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "campaign_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_suppressions" (
    "userId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_suppressions_pkey" PRIMARY KEY ("userId","phone")
);

-- CreateTable
CREATE TABLE "campaign_gates" (
    "senderId" TEXT NOT NULL,
    "availableAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "campaign_gates_pkey" PRIMARY KEY ("senderId")
);

-- CreateTable
CREATE TABLE "campaign_inbox" (
    "key" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "due" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "tries" INTEGER NOT NULL DEFAULT 0,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "error" TEXT,

    CONSTRAINT "campaign_inbox_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "campaign_attempts_providerId_key" ON "campaign_attempts"("providerId");

-- CreateIndex
CREATE INDEX "campaign_attempts_senderId_createdAt_idx" ON "campaign_attempts"("senderId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_attempts_recipientId_kind_number_key" ON "campaign_attempts"("recipientId", "kind", "number");

-- CreateIndex
CREATE INDEX "campaign_inbox_done_due_idx" ON "campaign_inbox"("done", "due");

-- CreateIndex
CREATE INDEX "campaign_recipients_campaign_id_wave_delivery_status_sequen_idx" ON "campaign_recipients"("campaign_id", "wave", "delivery_status", "sequence");

-- AddForeignKey
ALTER TABLE "campaign_student_links" ADD CONSTRAINT "campaign_student_links_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "campaign_recipients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_attempts" ADD CONSTRAINT "campaign_attempts_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "campaign_recipients"("id") ON DELETE CASCADE ON UPDATE CASCADE;
