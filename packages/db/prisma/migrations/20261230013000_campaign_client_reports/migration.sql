CREATE TABLE "campaign_report_links" (
  "campaign_id" UUID PRIMARY KEY REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "token_hash" TEXT NOT NULL UNIQUE,
  "expires_at" TIMESTAMP(3) NOT NULL
);
ALTER TABLE "campaigns" ADD COLUMN "request_key" TEXT;
CREATE UNIQUE INDEX "campaigns_request_key_key" ON "campaigns"("request_key");

