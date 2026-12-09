// Node-only half of @agentkubeapp/spec (`@agentkubeapp/spec/node`): Ed25519 public keys as raw base64url (32 bytes in the
// fixed DER prefix), as licences (packages/licence-check) use them. Never imported by the browser bundle (index.ts does
// not re-export it). Policy, recovery-token and runtime-key checks are private (@agentkubeapp/spec-cloud/node).

import { createHmac, createPublicKey, timingSafeEqual, type KeyObject } from 'node:crypto';
import { WEBHOOK_HEADERS, WEBHOOK_TOLERANCE_S, webhookSignatures, webhookSignedText, type WebhookEvent } from './webhooks.js';

/** The DER prefix that wraps a raw 32-byte Ed25519 public key (SubjectPublicKeyInfo). */
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export function publicKeyFrom(raw: string): KeyObject {
  return createPublicKey({ key: Buffer.concat([SPKI_PREFIX, Buffer.from(raw.trim(), 'base64url')]), format: 'der', type: 'spki' });
}

// ---- outbound webhooks (G2): HMAC-SHA256 over "<timestamp>.<body>" ------------------------------------------------------

/** The hex signature of one delivery: HMAC-SHA256 with the endpoint's secret over `<timestamp>.<body>`. */
export function signWebhook(secret: string, timestamp: number | string, body: string): string {
  return createHmac('sha256', secret).update(webhookSignedText(timestamp, body)).digest('hex');
}

export interface VerifyWebhookInput {
  /** The raw request body, exactly as received (before any JSON parsing). */
  body: string | Uint8Array;
  /** The request's headers (a Headers object, or a plain record; names in any case). */
  headers: Headers | Record<string, string | string[] | undefined>;
  /** The endpoint's secret; during a rotation pass both, either verifying is enough. */
  secret: string | readonly string[];
  /** Replay window in seconds (default WEBHOOK_TOLERANCE_S, 300). */
  toleranceS?: number;
  /** For tests: the current time in ms. */
  now?: number;
}
export type VerifyWebhookResult = { ok: true; event: WebhookEvent<string> } | { ok: false; error: string };

const headerOf = (h: VerifyWebhookInput['headers'], name: string): string | undefined => {
  if (typeof (h as Headers).get === 'function') return (h as Headers).get(name) ?? undefined;
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(h as Record<string, string | string[] | undefined>)) if (k.toLowerCase() === want) return Array.isArray(v) ? v.join(', ') : v;
  return undefined;
};

/** Verify a webhook delivery: the signature (constant time), the timestamp inside the replay window, and the body as an
 *  event. Dedupe on `event.id` (the X-AgentKubeApp-Delivery header): a retry or redeliver sends the same id again. */
export function verifyWebhook(i: VerifyWebhookInput): VerifyWebhookResult {
  const body = typeof i.body === 'string' ? i.body : Buffer.from(i.body).toString('utf8');
  const ts = headerOf(i.headers, WEBHOOK_HEADERS.timestamp);
  if (!ts || !/^\d{1,12}$/.test(ts)) return { ok: false, error: `missing or bad ${WEBHOOK_HEADERS.timestamp}` };
  const age = Math.abs((i.now ?? Date.now()) / 1000 - Number(ts));
  if (age > (i.toleranceS ?? WEBHOOK_TOLERANCE_S)) return { ok: false, error: 'the timestamp is outside the replay window' };
  const given = webhookSignatures(headerOf(i.headers, WEBHOOK_HEADERS.signature));
  if (!given.length) return { ok: false, error: `missing ${WEBHOOK_HEADERS.signature}` };
  const secrets = (typeof i.secret === 'string' ? [i.secret] : [...i.secret]).filter(Boolean);
  if (!secrets.length) return { ok: false, error: 'no secret to verify with' };
  const match = secrets.some((s) => {
    const want = Buffer.from(signWebhook(s, ts, body), 'hex');
    return given.some((g) => { const b = Buffer.from(g, 'hex'); return b.length === want.length && timingSafeEqual(b, want); });
  });
  if (!match) return { ok: false, error: 'the signature does not match' };
  let event: WebhookEvent<string>;
  try { event = JSON.parse(body) as WebhookEvent<string>; } catch { return { ok: false, error: 'the body is not JSON' }; }
  if (!event || typeof event.id !== 'string' || typeof event.type !== 'string') return { ok: false, error: 'the body is not a webhook event' };
  return { ok: true, event };
}
