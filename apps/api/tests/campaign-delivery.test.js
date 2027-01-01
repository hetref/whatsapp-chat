import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHmac } from 'node:crypto';
import { prepareAudience, placement, phoneDigits } from '@repo/db/campaign';
import { matchCampaignRule } from '../src/services/campaign-engine.service.js';

test('exact button matching rejects negative substrings and unrelated quick replies', () => {
    const rules = ['Interested', 'Not Interested'].map((triggerValue) => ({
        triggerType: 'BUTTON_CLICK',
        triggerValue,
    }));
    for (const name of ['Not Interested', 'not_interested', 'not-interested', ' NOT  INTERESTED '])
        assert.equal(
            matchCampaignRule(rules, { kind: 'button', buttonText: name, buttonPayload: 'Interested' }),
            rules[1],
        );
    assert.equal(matchCampaignRule(rules, { kind: 'button', buttonText: 'Very interested' }), null);
    assert.equal(
        matchCampaignRule(rules, {
            kind: 'button',
            buttonText: 'Interested',
            buttonPayload: 'not_interested',
        }),
        rules[1],
    );
});

test('both roles, duplicates, conflicting consent and a four-student shared phone', () => {
    assert.equal(phoneDigits('NA'), '');
    assert.equal(phoneDigits('9999xxx999999'), '');
    const links = ['a', 'b', 'c', 'd'].map((studentId, i) => ({
        studentId,
        role: i < 2 ? 'Main' : 'Alternate',
    }));
    const result = prepareAudience(
        links.map((link, i) => ({
            phoneNumber: i ? '9000000000' : '+91 90000 00000',
            links: [link],
            contactName: 'Private',
            evidence: i ? 'ok' : '',
        })),
    );
    assert.equal(result.shared, 1);
    assert.equal(result.repeats, 3);
    assert.equal(result.people[0].links.length, 4);
    assert.equal(result.people[0].contactName, '');
    assert.equal(result.people[0].evidence, '');
});

test('wave and batch boundaries for 1181 recipients', () => {
    const waves = Array.from({ length: 1181 }, (_, i) => placement(i, 5));
    assert.deepEqual(
        Object.values(Object.groupBy(waves, (r) => r.wave)).map((w) => w.length),
        [25, 50, ...Array(11).fill(100), 6],
    );
    assert.deepEqual(placement(25, 5), { wave: 2, batch: 1, sequence: 26 });
});

test(
    'offline campaign lifecycle with PostgreSQL and in-memory provider',
    { skip: !process.env.CAMPAIGN_TEST_DATABASE },
    async (t) => {
        assert.match(
            process.env.CAMPAIGN_TEST_DATABASE,
            /^postgresql:\/\/testuser@127\.0\.0\.1:\d+\/wachat_test$/,
        );
        assert.equal(process.env.DATABASE_URL, process.env.CAMPAIGN_TEST_DATABASE);
        process.env.CAMPAIGN_LIVE_SEND = 'false';
        process.env.META_APP_SECRET = 'test-fixture';
        delete process.env.UPSTASH_REDIS_REST_URL;
        const network = [];
        globalThis.fetch = async (...args) => {
            network.push(args[0]);
            throw Error('External request forbidden');
        };
        const { prisma: db } = await import('@repo/db');
        const { captureCampaignEvents, reserveTemplateSlot } = await import('@repo/db/campaign-inbox');
        const { default: router } = await import('../src/routes/campaigns.routes.js');
        const {
            processCampaignQueue: run,
            drainInbox,
            reconcileStale,
            inspectHealth,
        } = await import('../src/services/campaign-dispatcher.service.js');
        const { getCampaignAnalytics, exportCampaignCsv } =
            await import('../src/services/campaign-analytics.service.js');
        const {
            handleCampaignInboundEvent: reply,
            handleCampaignStatusEvent: status,
            handleCampaignFlowSubmission: submit,
        } = await import('../src/services/campaign-engine.service.js');
        const userId = randomUUID(),
            senderId = randomUUID();
        const phones = Array.from({ length: 32 }, (_, i) => String(919000000000 + i));
        const api = (url, body, owner = userId) =>
            new Promise((resolve, reject) => {
                const req = { method: 'POST', url, headers: {}, betterAuthSession: { userId: owner }, body };
                const res = {
                    statusCode: 200,
                    set() {
                        return this;
                    },
                    status(code) {
                        this.statusCode = code;
                        return this;
                    },
                    json(obj) {
                        resolve({ code: this.statusCode, ...obj });
                    },
                    sendStatus(code) {
                        resolve({ code });
                    },
                };
                router.handle(req, res, (e) => reject(e || Error('No route')));
            });
        await db.user.create({
            data: {
                id: userId,
                settings: {
                    create: {
                        phoneNumberId: senderId,
                        businessAccountId: senderId,
                        webhookVerified: true,
                        accessToken: 'synthetic',
                    },
                },
            },
        });
        t.after(async () => {
            await db.campaignInbox.deleteMany({ where: { senderId } });
            await db.campaignGate.deleteMany({ where: { senderId } });
            await db.campaignSuppression.deleteMany({ where: { userId } });
            await db.user.delete({ where: { id: userId } });
            await db.$disconnect();
            assert.deepEqual(network, []);
        });
        const flow = await db.whatsAppFlow.create({
            data: {
                userId,
                status: 'PUBLISHED',
                metaFlowId: randomUUID(),
                name: 'Test',
                flowJson: {},
                screenConfig: {},
            },
        });
        const template = {
            id: 'fake',
            name: 'demo',
            components: [
                {
                    type: 'BODY',
                    text: 'Does {{1}} need support? We give {{1}} attention. A batch for {{1}}?',
                },
                {
                    type: 'BUTTONS',
                    buttons: ['Interested', 'Not Now'].map((text) => ({ text, type: 'QUICK_REPLY' })),
                },
            ],
        };
        const payload = {
            name: 'Offline',
            variableMapping: { body: { 1: 'student_name' }, fallbacks: { body: { 1: 'your child' } } },
            templateName: 'demo',
            templateSnapshot: template,
            templateCategory: 'MARKETING',
            templateLanguage: 'en',
            rules: [
                {
                    triggerType: 'BUTTON_CLICK',
                    triggerValue: 'Interested',
                    outcomeLabel: 'INTERESTED',
                    actionType: 'SEND_FLOW',
                    actionConfig: { flowId: flow.id },
                },
                {
                    triggerType: 'BUTTON_CLICK',
                    triggerValue: 'Not Now',
                    outcomeLabel: 'NOT_INTERESTED',
                    actionType: 'NO_ACTION',
                },
            ],
            recipients: phones.map((phoneNumber, i) => ({
                phoneNumber,
                customFields: { student_name: i === 0 ? 'Demo' : '' },
                evidence: i === 31 ? '' : 'evidence',
                links: [{ studentId: 'student' + Math.floor(i / 2), role: i % 2 ? 'Alternate' : 'Main' }],
            })),
        };
        assert.equal((await api('/', { ...payload, launchNow: true })).code, 409);
        assert.equal((await api('/', { ...payload, rules: [] })).code, 400);
        const requestId = randomUUID();
        const draft = await api('/', { ...payload, requestId });
        const replay = await api('/', { ...payload, requestId, launchNow: true });
        assert.equal(replay.existing, true);
        assert.equal(replay.data.id, draft.data.id);
        assert.equal(replay.data.status, 'DRAFT');
        assert.equal(draft.code, 201);
        const id = draft.data.id;
        assert.equal(draft.data.recipientsSummary.eligible, 31);
        assert.equal((await api('/' + id + '/launch', { confirmWave: 1 })).code, 409);
        const campaign = () => db.campaign.findUnique({ where: { id } });
        const records = await db.campaignRecipient.findMany({
            where: { campaignId: id },
            orderBy: { sequence: 'asc' },
        });
        const get = (i) => db.campaignRecipient.findUnique({ where: { id: records[i].id } });
        assert.equal(records[0].deliveryStatus, 'SKIPPED');
        assert.equal(records[26].wave, 2);
        assert.deepEqual(records[1].variables.body, { 1: 'Demo' });
        assert.deepEqual(records[2].variables.body, { 1: 'your child' });
        const release = async () => {
            await db.campaign.update({
                where: { id },
                data: { status: 'SENDING', nextRunAt: new Date(0), pauseReason: null },
            });
            await db.campaignGate.deleteMany({ where: { senderId } });
        };
        const messages = [],
            flows = [];
        const provider = {
            inspect: async () => ({ ok: true, remaining: 500, checkedAt: new Date().toISOString() }),
            async template(input) {
                messages.push(input.to);
                const contact = await db.contact.create({ data: { userId, phoneNumber: input.to } });
                await input.onAccepted({ contact, messageId: 'test-' + contact.id });
            },
            async flow(input) {
                flows.push(input);
                await input.onAccepted({ messageId: 'test-flow-' + input.flowToken });
            },
        };
        await run(id, provider);
        assert.equal(messages.length, 0);
        await release();
        await run(id);
        assert.equal(messages.length, 0);
        await Promise.all([run(id, provider), run(id, provider)]);
        assert.equal(messages.length, 1);
        const one = await get(1);
        assert.equal(one.deliveryStatus, 'ACCEPTED');
        assert.equal(one.sentAt, null);
        const event = async (value) => {
            const raw = JSON.stringify({
                entry: [{ changes: [{ value: { metadata: { phone_number_id: senderId }, ...value } }] }],
            });
            assert.equal(await captureCampaignEvents(raw, 'wrong'), false);
            const sig = 'sha256=' + createHmac('sha256', 'test-fixture').update(raw).digest('hex');
            await captureCampaignEvents(raw, sig);
            await captureCampaignEvents(raw, sig);
            await drainInbox();
        };
        await event({
            statuses: [
                { id: one.outboundMessageId, status: 'read', timestamp: Math.floor(Date.now() / 1000) },
            ],
        });
        await status({ messageId: one.outboundMessageId, status: 'sent' });
        assert.equal((await get(1)).deliveryStatus, 'READ');
        const click = (row, title, extra = {}) =>
            reply({
                userId,
                contactId: row.contactId,
                contextMessageId: row.outboundMessageId,
                messageId: randomUUID(),
                messageType: 'button',
                buttonText: title,
                ...extra,
            });
        await event({
            messages: [
                {
                    id: randomUUID(),
                    type: 'button',
                    context: { id: one.outboundMessageId },
                    from: one.phoneNumber,
                    button: { text: 'Not Now', payload: 'Interested' },
                    timestamp: Math.floor(Date.now() / 1000),
                },
            ],
        });
        assert.equal((await get(1)).decision, 'NOT_INTERESTED');
        assert.equal((await get(1)).flowStatus, null);
        await release();
        await run(id, provider);
        const two = await get(2);
        await click(two, 'Interested', { contextMessageId: null });
        await click(two, 'Interested', { messageType: 'text', buttonText: null, text: 'Interested' });
        await click(two, 'Interested', { contextMessageId: one.outboundMessageId });
        assert.equal((await get(2)).flowStatus, null);
        const messageId = randomUUID();
        await click(two, 'Interested', { messageId });
        assert.equal((await click(two, 'Interested', { messageId })).duplicate, true);
        await click(two, 'Interested');
        assert.equal((await get(2)).flowStatus, 'QUEUED');
        await release();
        await Promise.all([run(id, provider), run(id, provider)]);
        assert.equal(flows.length, 1);
        const sent = await get(2);
        await click(two, 'Interested');
        assert.equal((await get(2)).flowStatus, 'ACCEPTED');
        await status({ messageId: sent.flowMessageId, status: 'delivered' });
        assert.equal((await get(2)).deliveryStatus, 'ACCEPTED');
        assert.equal((await get(2)).flowStatus, 'DELIVERED');
        const terminal = (from) => ({
            id: randomUUID(),
            from,
            context: { id: sent.flowMessageId },
            timestamp: Math.floor(Date.now() / 1000),
            type: 'interactive',
            interactive: { nfm_reply: { response_json: JSON.stringify({ flow_token: sent.flowToken }) } },
        });
        await event({ messages: [terminal(one.phoneNumber)] });
        await event({ messages: [terminal(two.phoneNumber)] });
        assert.equal((await get(2)).flowSubmissionId, null);
        await db.campaignInbox.create({
            data: {
                senderId,
                key: 'endpoint:' + two.id,
                payload: {
                    exchange: {
                        flowToken: sent.flowToken,
                        submittedAt: new Date().toISOString(),
                        data: { interest: 'synthetic' },
                    },
                },
            },
        });
        await drainInbox();
        await event({ messages: [terminal(two.phoneNumber)] });
        const completion = terminal(two.phoneNumber);
        completion.interactive.nfm_reply.response_json = JSON.stringify({
            flow_token: sent.flowToken,
            grade: '10',
            interest: '',
        });
        await event({ messages: [completion] });
        const submission = await db.whatsAppFlowSubmission.findUniqueOrThrow({
            where: { whatsappMessageId: 'campaign_' + two.id },
        });
        assert.equal(submission.responseData.interest, 'synthetic');
        assert.equal(submission.responseData.grade, '10');
        assert.equal(
            await db.campaignEvent.count({ where: { recipientId: two.id, eventType: 'FLOW_SUBMITTED' } }),
            1,
        );
        const args = {
            userId,
            flowSubmissionId: submission.id,
            flowToken: sent.flowToken,
            contactId: two.contactId,
        };
        assert.equal(await submit({ ...args, contactId: one.contactId }), null);
        await submit(args);
        assert.equal((await submit(args)).duplicate, true);
        assert.equal((await get(2)).outcome, 'FORM_SUBMITTED');
        await click(one, 'Interested', { timestamp: Date.now() + 1000 });
        await click(one, 'Not Now', { timestamp: Date.now() + 2000 });
        assert.equal((await get(1)).flowStatus, 'CANCELLED');
        await t.test('client report has distinct clicks, one submission and no recipient data', async () => {
            const url = '/' + id + '/report-link';
            assert.equal((await api(url, { action: 'create' }, randomUUID())).code, 404);
            const read = (token) => api('/client-report', { token }, null);
            assert.equal((await read('bad')).code, 404);
            const first = await api(url, { action: 'create' });
            const view = await read(first.token);
            assert.equal(view.interested, 2);
            assert.equal(view.declined, 1);
            assert.equal(view.submitted, 1);
            assert.equal(view.flowsDelivered, 1);
            assert(!JSON.stringify(view).includes(one.phoneNumber));
            assert(Object.values(view).every((v) => ['number', 'string'].includes(typeof v)));
            const second = await api(url, { action: 'create' });
            assert.equal((await read(first.token)).code, 404);
            await db.campaignReportLink.update({
                where: { campaignId: id },
                data: { expiresAt: new Date(0) },
            });
            assert.equal((await read(second.token)).code, 404);
            const third = await api(url, { action: 'create' });
            await api(url, { action: 'revoke' });
            assert.equal((await read(third.token)).code, 404);
        });
        const opt = '/' + id + '/recipients/' + records[3].id + '/suppress';
        assert.equal((await api(opt, {}, randomUUID())).code, 404);
        await api(opt, {});
        assert.equal((await get(3)).deliveryStatus, 'SKIPPED');
        assert.match(await reserveTemplateSlot(userId, senderId, records[3].phoneNumber), /opted out/);
        await release();
        await run(id, {
            ...provider,
            template: async () => {
                throw Error('timeout');
            },
        });
        assert.equal((await get(4)).deliveryStatus, 'UNCONFIRMED');
        assert.equal((await campaign()).status, 'PAUSED');
        assert.equal((await api('/' + id + '/retry-failed', {})).code, 409);
        await release();
        await run(id, {
            ...provider,
            template: async () => {
                throw Object.assign(Error('rate limit'), { statusCode: 429 });
            },
        });
        assert.equal((await get(5)).deliveryStatus, 'FAILED');
        assert.equal((await api('/' + id + '/retry-failed', {})).requeued, 1);
        assert.equal((await get(5)).deliveryStatus, 'PENDING');
        assert.equal((await get(4)).deliveryStatus, 'UNCONFIRMED');
        await db.campaignRecipient.update({ where: { id: records[5].id }, data: { nextAttemptAt: null } });
        await release();
        await run(id, {
            ...provider,
            template: async (input) => {
                await provider.template(input);
                throw Error('chat write failed');
            },
        });
        assert.equal((await get(5)).deliveryStatus, 'ACCEPTED');
        await db.campaignRecipient.update({
            where: { id: records[6].id },
            data: {
                deliveryStatus: 'SENDING',
                history: {
                    create: {
                        senderId,
                        kind: 'TEMPLATE',
                        state: 'SENDING',
                        number: 1,
                        createdAt: new Date(0),
                    },
                },
            },
        });
        await reconcileStale();
        assert.equal((await get(6)).deliveryStatus, 'UNCONFIRMED');
        await db.campaignRecipient.updateMany({
            where: { campaignId: id, wave: 1, deliveryStatus: 'PENDING' },
            data: { deliveryStatus: 'SKIPPED' },
        });
        await release();
        await run(id, provider);
        assert.equal((await campaign()).wave, 2);
        assert.equal((await campaign()).status, 'PAUSED');
        await release();
        await run(id, { ...provider, inspect: async () => ({ ok: false, reason: 'quality' }) });
        assert.equal((await campaign()).pauseReason, 'quality');
        assert.equal((await inspectHealth(await campaign(), null)).ok, false);
        const report = await getCampaignAnalytics(userId, id);
        assert.equal(report.coverage.students, 16);
        assert.equal(report.funnel.delivered, 1);
        assert.equal(report.funnel.formSubmitted, 1);
        assert.equal(report.funnel.unconfirmed, 2);
        assert.equal((await exportCampaignCsv(userId, id, { students: true })).csv.split('\n').length, 17);
        assert.equal((await exportCampaignCsv(userId, id)).csv.split('\n').length, 33);
        // A signed receipt reconciles a timed-out attempt, without another provider call.
        const lost = await db.campaignAttempt.findFirst({ where: { recipientId: records[4].id } });
        await event({
            statuses: [
                {
                    id: 'recovered-' + lost.id,
                    status: 'delivered',
                    timestamp: Math.floor(Date.now() / 1000),
                    biz_opaque_callback_data: lost.id,
                },
            ],
        });
        assert.equal((await get(4)).deliveryStatus, 'DELIVERED');
        assert.equal((await get(4)).attempts, 1);
        // Capture a receipt before the sender has written its message ID.
        const early = 'early-' + randomUUID();
        await event({ statuses: [{ id: early, status: 'read', timestamp: Math.floor(Date.now() / 1000) }] });
        const inboxKey = senderId + ':status:' + early + ':read';
        assert.equal((await db.campaignInbox.findUnique({ where: { key: inboxKey } })).done, false);
        await release();
        await run(id, {
            ...provider,
            template: async (input) =>
                input.onAccepted({
                    contact: await db.contact.create({ data: { userId, phoneNumber: input.to } }),
                    messageId: early,
                }),
        });
        await db.campaignInbox.update({ where: { key: inboxKey }, data: { due: new Date(0) } });
        await drainInbox();
        assert.equal((await get(26)).deliveryStatus, 'READ');
        await release();
        await run(id, {
            ...provider,
            template: async (input) =>
                input.onAccepted({
                    held: true,
                    contact: await db.contact.create({ data: { userId, phoneNumber: input.to } }),
                    messageId: 'held-' + randomUUID(),
                }),
        });
        assert.equal((await get(27)).deliveryStatus, 'HELD');
        assert.equal((await campaign()).status, 'PAUSED');
        const settings = await db.userSettings.findUnique({ where: { id: userId } });
        let flowState = 'PUBLISHED';
        let quality = 'GREEN',
            tier = 'TIER_250';
        const denied = globalThis.fetch;
        globalThis.fetch = async (url, options) => {
            assert.ok(!options.method || options.method === 'GET');
            assert.doesNotMatch(url, /\/messages$/);
            return {
                ok: true,
                json: async () =>
                    url.includes(flow.metaFlowId)
                        ? { id: flow.metaFlowId, status: flowState }
                        : url.includes('quality_rating')
                          ? { quality_rating: quality, status: 'CONNECTED' }
                          : url.includes('message_templates')
                            ? {
                                  data: [
                                      {
                                          ...template,
                                          language: 'en',
                                          category: 'MARKETING',
                                          quality_score: { score: 'GREEN' },
                                          status: 'APPROVED',
                                      },
                                  ],
                              }
                            : { whatsapp_business_manager_messaging_limit: tier },
            };
        };
        try {
            const c = await campaign();
            assert.equal((await inspectHealth(c, settings)).ok, true);
            flowState = 'DEPRECATED';
            assert.equal((await inspectHealth(c, settings)).ok, false);
            flowState = 'PUBLISHED';
            assert.equal(
                (await inspectHealth({ ...c, templateSnapshot: { ...template, components: [] } }, settings))
                    .ok,
                false,
            );
            quality = 'YELLOW';
            assert.equal((await inspectHealth(c, settings)).ok, false);
            quality = 'GREEN';
            tier = 'UNKNOWN';
            assert.equal((await inspectHealth(c, settings)).ok, false);
            assert.equal((await inspectHealth(c, settings, true)).ok, true);
        } finally {
            globalThis.fetch = denied;
        }
        assert.equal(flows.length, 1);
        if (process.env.CAMPAIGN_SCALE_TEST === '1') {
            await t.test(
                '1,201 synthetic links reconcile to 1,181 distinct attempts in 14 reviewed waves',
                async () => {
                    const data = Array.from({ length: 1201 }, (_, i) => ({
                        phoneNumber: String(918000000000 + (i < 1181 ? i : i < 1198 ? i - 1181 : 17)),
                        links: [{ studentId: 'S' + (i % 692), role: i < 692 ? 'Main' : 'Alternate' }],
                        evidence: 'synthetic consent',
                        confirmed: true,
                    }));
                    const bulk = await api('/', { ...payload, recipients: data });
                    assert.equal(bulk.data.recipientsSummary.eligible, 1181);
                    const campaignId = bulk.data.id;
                    const recipients = await db.campaignRecipient.findMany({
                        where: { campaignId },
                        include: { links: true },
                    });
                    assert.equal(recipients.flatMap((r) => r.links).length, 1201);
                    assert.equal(recipients.filter((r) => r.links.length > 1).length, 18);
                    const before = messages.length;
                    for (let wave = 1; wave <= 14; wave++) {
                        const batch = recipients.filter((r) => r.wave === wave);
                        await db.campaign.update({ where: { id: campaignId }, data: { status: 'SENDING' } });
                        for (let i = 0; i <= batch.length; i++) {
                            // Advance only the isolated fixture's persisted clock. No real network.
                            await db.campaign.update({
                                where: { id: campaignId },
                                data: { nextRunAt: new Date(0) },
                            });
                            await db.campaignGate.deleteMany({ where: { senderId } });
                            await run(campaignId, provider);
                        }
                        const current = await db.campaign.findUnique({ where: { id: campaignId } });
                        assert.equal(current.status, wave === 14 ? 'COMPLETED' : 'PAUSED');
                        assert.equal(
                            await db.campaignRecipient.count({
                                where: { campaignId, wave, deliveryStatus: 'ACCEPTED' },
                            }),
                            batch.length,
                        );
                    }
                    assert.equal(messages.length - before, 1181);
                    assert.equal(new Set(messages.slice(before)).size, 1181);
                    assert.equal(
                        await db.campaignAttempt.count({ where: { recipient: { campaignId } } }),
                        1181,
                    );
                    const check = await getCampaignAnalytics(userId, campaignId);
                    assert.equal(check.coverage.students, 692);
                    assert.equal(check.funnel.outstanding, 1181);
                    assert.equal(check.funnel.delivered, 0);
                },
            );
        }
    },
);
