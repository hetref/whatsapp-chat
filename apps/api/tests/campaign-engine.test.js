import test from 'node:test';
import assert from 'node:assert/strict';
import {
    generateCampaignFlowToken,
    interpolateCampaignText,
    matchCampaignRule,
    parseCampaignFlowToken,
    shouldAdvanceDeliveryStatus,
    shouldAdvanceOutcome,
} from '../src/services/campaign-engine.service.js';

test('shouldAdvanceDeliveryStatus enforces monotonic status progression', () => {
    assert.equal(shouldAdvanceDeliveryStatus('PENDING', 'SENT'), true);
    assert.equal(shouldAdvanceDeliveryStatus('SENT', 'DELIVERED'), true);
    assert.equal(shouldAdvanceDeliveryStatus('DELIVERED', 'READ'), true);
    assert.equal(shouldAdvanceDeliveryStatus('READ', 'DELIVERED'), false);
    assert.equal(shouldAdvanceDeliveryStatus('DELIVERED', 'SENT'), false);
    assert.equal(shouldAdvanceDeliveryStatus('DELIVERED', 'FAILED'), false);
    assert.equal(shouldAdvanceDeliveryStatus('READ', 'FAILED'), false);
    assert.equal(shouldAdvanceDeliveryStatus('SENT', 'FAILED'), true);
    assert.equal(shouldAdvanceDeliveryStatus('READ', 'READ'), false);
});

test('shouldAdvanceOutcome allows changing mind from NOT_INTERESTED to INTERESTED -> FLOW_SENT -> FORM_SUBMITTED', () => {
    assert.equal(shouldAdvanceOutcome('NO_REPLY', 'REPLIED_OTHER'), true);
    assert.equal(shouldAdvanceOutcome('NO_REPLY', 'NOT_INTERESTED'), true);
    assert.equal(shouldAdvanceOutcome('NOT_INTERESTED', 'INTERESTED'), true);
    assert.equal(shouldAdvanceOutcome('INTERESTED', 'FLOW_SENT'), true);
    assert.equal(shouldAdvanceOutcome('FLOW_SENT', 'FORM_SUBMITTED'), true);
    assert.equal(shouldAdvanceOutcome('FORM_SUBMITTED', 'NOT_INTERESTED'), false);
    assert.equal(shouldAdvanceOutcome('FLOW_SENT', 'NO_REPLY'), false);
    assert.equal(shouldAdvanceOutcome('INTERESTED', 'INTERESTED'), false);
});

test('generateCampaignFlowToken and parseCampaignFlowToken round-trip recipient UUID', () => {
    const recipientId = '123e4567-e89b-12d3-a456-426614174000';
    const token = generateCampaignFlowToken(recipientId);
    assert.match(token, /^cmp_123e4567-e89b-12d3-a456-426614174000_[0-9a-f]{32}$/);
    assert.deepEqual(parseCampaignFlowToken('cmp_' + recipientId + '_0123abcd'), { recipientId });
    assert.deepEqual(parseCampaignFlowToken(token), { recipientId });
    assert.equal(parseCampaignFlowToken('flow_123456_170000000'), null);
    assert.equal(parseCampaignFlowToken('unused'), null);
});

test('interpolateCampaignText resolves positional and named CSV placeholders', () => {
    const text = 'Hi! Please share details for {{1}} (Grade: {{grade}}) so we can guide {{parent_name}}.';
    const result = interpolateCampaignText(
        text,
        { body: { '1': 'Aarav' } },
        { grade: '8th ICSE', parent_name: 'Rajesh' }
    );
    assert.equal(
        result,
        'Hi! Please share details for Aarav (Grade: 8th ICSE) so we can guide Rajesh.'
    );
    assert.equal(interpolateCampaignText('Hello {{unknown}}', {}, {}), 'Hello {{unknown}}');
});

test('matchCampaignRule matches Brilliant Minds button clicks, keywords, and priority', () => {
    const rules = [
        {
            id: 'rule-not-now',
            priority: 1,
            triggerType: 'BUTTON_CLICK',
            triggerValue: 'Not Now, Not Interested',
            outcomeLabel: 'NOT_INTERESTED',
            actionType: 'SEND_TEXT',
            isActive: true,
        },
        {
            id: 'rule-interested',
            priority: 0,
            triggerType: 'BUTTON_CLICK',
            triggerValue: 'Interested',
            outcomeLabel: 'INTERESTED',
            actionType: 'SEND_FLOW',
            isActive: true,
        },
        {
            id: 'rule-kw',
            priority: 2,
            triggerType: 'KEYWORD',
            triggerValue: 'fees, timings',
            outcomeLabel: 'INTERESTED',
            actionType: 'SEND_FLOW',
            isActive: true,
        },
    ];

    assert.equal(
        matchCampaignRule(rules, { kind: 'button', buttonText: 'Interested' })?.id,
        'rule-interested'
    );
    assert.equal(
        matchCampaignRule(rules, { kind: 'button', buttonText: 'Not Now', buttonPayload: 'not_now' })?.id,
        'rule-not-now'
    );
    assert.equal(
        matchCampaignRule(rules, { kind: 'text', text: 'Can you share the batch timings?' })?.id,
        'rule-kw'
    );
    assert.equal(
        matchCampaignRule(rules, { kind: 'text', text: 'Hello there' }),
        null
    );
});
