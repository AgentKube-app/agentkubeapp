// G2: the webhook signature (signWebhook / verifyWebhook) and the endpoint checks.
import { describe, expect, it } from 'vitest';
import { WEBHOOK_HEADERS, webhookEventsProblem, webhookSignatures, webhookUrlProblem } from '../src/index.js';
import { signWebhook, verifyWebhook } from '../src/node.js';

const body = JSON.stringify({ id: 'evt_1', type: 'turn.completed', created: '2026-12-07T10:00:00Z', data: { session: 's1' } });
const now = 1_800_000_000_000;
const ts = Math.floor(now / 1000);
const headers = (sigs: string[], t = ts) => ({ [WEBHOOK_HEADERS.timestamp]: String(t), [WEBHOOK_HEADERS.signature]: sigs.map((s) => `v1=${s}`).join(', ') });

describe('verifyWebhook', () => {
  it('accepts a correctly signed delivery and answers the event', () => {
    const r = verifyWebhook({ body, headers: headers([signWebhook('whsec_a', ts, body)]), secret: 'whsec_a', now });
    expect(r).toMatchObject({ ok: true, event: { id: 'evt_1', type: 'turn.completed' } });
  });
  it('accepts a Headers object and bytes', () => {
    const h = new Headers(headers([signWebhook('whsec_a', ts, body)]));
    expect(verifyWebhook({ body: new TextEncoder().encode(body), headers: h, secret: 'whsec_a', now }).ok).toBe(true);
  });
  it('refuses a wrong secret, a changed body, and a stale timestamp', () => {
    const sig = signWebhook('whsec_a', ts, body);
    expect(verifyWebhook({ body, headers: headers([sig]), secret: 'whsec_b', now })).toMatchObject({ ok: false, error: 'the signature does not match' });
    expect(verifyWebhook({ body: body.replace('s1', 's2'), headers: headers([sig]), secret: 'whsec_a', now }).ok).toBe(false);
    const old = ts - 301;
    expect(verifyWebhook({ body, headers: headers([signWebhook('whsec_a', old, body)], old), secret: 'whsec_a', now })).toMatchObject({ ok: false, error: 'the timestamp is outside the replay window' });
    expect(verifyWebhook({ body, headers: {}, secret: 'whsec_a', now }).ok).toBe(false);
  });
  it('during a rotation either signature, and either secret, verifies', () => {
    const h = headers([signWebhook('whsec_new', ts, body), signWebhook('whsec_old', ts, body)]);
    expect(verifyWebhook({ body, headers: h, secret: 'whsec_old', now }).ok).toBe(true);
    expect(verifyWebhook({ body, headers: h, secret: 'whsec_new', now }).ok).toBe(true);
    expect(verifyWebhook({ body, headers: headers([signWebhook('whsec_new', ts, body)]), secret: ['whsec_old', 'whsec_new'], now }).ok).toBe(true);
  });
  it('parses signature headers strictly', () => {
    expect(webhookSignatures('v1=zz, v0=' + 'a'.repeat(64) + ', v1=' + 'B'.repeat(64))).toEqual(['b'.repeat(64)]);
  });
});

describe('endpoint checks', () => {
  it('url and events', () => {
    expect(webhookUrlProblem('https://portal.example.com/hooks')).toBeNull();
    expect(webhookUrlProblem('ftp://x')).toContain('https://');
    expect(webhookUrlProblem('https://u:p@x.com')).toContain('password');
    expect(webhookUrlProblem('')).toBe('url is required');
    expect(webhookEventsProblem(['*'])).toBeNull();
    expect(webhookEventsProblem(['file.ready', 'inbox.decided'])).toBeNull();
    expect(webhookEventsProblem(['nope'])).toContain('unknown event');
    expect(webhookEventsProblem('file.ready')).toBe('events must be a list');
  });
});
