# Campaign operations

## Release state

Campaign dispatch is disabled by default. The API and worker require CAMPAIGN_LIVE_SEND to equal true and a configured META_APP_SECRET or WHATSAPP_APP_SECRET. Leave live dispatch disabled for offline review. The deployment must apply packages/db/prisma/migrations/20261229112000_campaign_delivery_guards and regenerate Prisma before starting the new API and web versions. The migration does not start jobs. Pre-existing campaigns have no verified permission snapshot and cannot be released by this worker. Rebuild them as reviewed drafts if needed.

The web and API webhook routes must use the same Meta app secret and PostgreSQL database. A configured secret causes invalid signatures to be rejected. Without a secret, ordinary chat handling continues but no signed campaign events are captured. The API includes a poller outside Vercel. For an ephemeral HTTP deployment use a persistent worker running the campaign-worker script from @repo/api. Do not rely on a long web request for scheduling. Keep worker and API environment settings consistent.

The send switch applies to campaign dispatch and campaign notifications. It does not disable ordinary chat, the separate Bulk Sender or other application integrations. Review already pending jobs before any future change to the switch.

## Audience and permission

- The cleaned workbook needs Recipients, Links and Summary. C23 selects the source batch and G23 limits its eligible size. Blank C23 imports the complete roster for review. A Queued or previously messaged phone is excluded. WaChat CSV alone lacks consent records and student mappings. Use the full XLSX for this roster.
- For CSV, use student_id, school, phone_number, alternate_phone, consent, evidence, alternate_consent, alternate_evidence and review. Verified requires a nonempty evidence reference for that phone. Use Confirmed for reviewed shared numbers. NA and blank alternate fields mean no alternate. Labels and references are operator attestations. The application cannot authenticate the underlying evidence.
- The preview checks existing opt-outs against the signed-in account. Saving creates a snapshot. Missing evidence, source exclusions, unconfirmed shared numbers and existing suppressions are skipped with reasons. Correct the source and save a new draft if the wrong phones are held. Never re-import previously released phones as a new campaign to retry them.
- Shared numbers keep every student ID and role. Avoid student-specific text for shared phones. A delivery receipt confirms delivery to a device, not the identity of the reader.
- Record opt-outs in the phone timeline. STOP and other explicit opt-out replies suppress the phone across the owner's campaigns. A Not Interested response alone declines this campaign and is tracked without a follow-up. Record nonstandard withdrawal requests manually.

## Dispatch and reconciliation

Use an approved template with Interested and Not Interested quick replies. Select the intended locally published Flow. The app never picks an arbitrary first Flow. Only an exact Interested quick reply with the outbound template ID and matching contact can queue it. A second click cannot create another Flow attempt. Text and inferred replies are recorded only. A negative reply cancels an unsent queued Flow. It cannot recall a request already in flight.

The first wave allows 25 eligible phones, the second 50 and subsequent waves up to 100. Each boundary pauses the initial template queue. Replies to earlier waves remain eligible for a Flow during a wave review. Manual pause stops new claims. Defaults are five per batch, two seconds between messages and 60 seconds between batches. These are operational settings with no guarantee of delivery or quality.

Review the sender, template, failed attempts, opt-outs and receipt counts before each release. Allow time for delayed feedback after the pilot. Health checks require an approved matching template, high quality, a connected green sender, verified webhook and known capacity. Five accepted messages missing a sent receipt for five minutes block fresh health checks. The capacity estimate uses locally visible activity over 24 hours for the configured WhatsApp Business Account. Other applications or accounts in the same portfolio may consume capacity outside this database. Reconcile in WhatsApp Manager and set CAMPAIGN_CAPACITY_24H as a conservative local ceiling if needed. The portfolio limit is documented in the [Meta account reference](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/).

Completion means the initial queue is drained. Accepted, held and unconfirmed are separate from delivered and read. The phone report includes attempts, provider IDs, timestamps, error details and next actions. The student report groups both roles. Check the timeline for inferred replies and Flow progress. Restrict exports to authorized staff.

Only confirmed temporary template rejections without a provider ID can be requeued, up to three attempts with backoff and a separate release. No automatic retry follows a timeout. Signed callbacks can reconcile a lost response by attempt ID. Inspect unresolved attempts and failed campaign_inbox rows before concluding that a phone was missed. Processed inbox records expire after seven days. Campaign history remains on the recipient timeline.

## Offline verification

Use only a disposable PostgreSQL instance for the integration test. Its URL must match postgresql://testuser@127.0.0.1:5433/wachat_test with both DATABASE_URL and CAMPAIGN_TEST_DATABASE set to that same value. Apply the schema only to that instance. Set CAMPAIGN_SCALE_TEST to 1 for the full-size synthetic cohort. The integration test injects an in-memory transport, disables live dispatch and blocks external fetch. It advances persisted times for the scale run. It never needs real account settings.

Run the API tests with node --test apps/api/tests/*.test.js and the importer tests with node --experimental-strip-types --test apps/web/tests/campaign-audience.test.mjs on Node 22. Run the web type check and lint separately. No real sender, private roster, or external notification service is needed.
