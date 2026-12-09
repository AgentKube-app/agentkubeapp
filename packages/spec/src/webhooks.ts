// Outbound webhooks (G2): the events an organization's endpoints may subscribe to, the headers every delivery carries and
// the signed text. One source for the gateway (which signs), the SDK's verify helper and the CLI. The HMAC itself is in
// `@agentkubeapp/spec/node` (signWebhook, verifyWebhook): this half has no Node imports.
//
// A delivery is a POST with a JSON body { id, type, created, data }. `data` carries ids and a summary only (never a
// transcript or a file's bytes): the receiver reads the details with its `api` key. Headers:
//   X-AgentKubeApp-Event       the event type
//   X-AgentKubeApp-Delivery    the event id (the same on every retry and redeliver: dedupe on it)
//   X-AgentKubeApp-Timestamp   unix seconds when this attempt was signed
//   X-AgentKubeApp-Signature   v1=<hex HMAC-SHA256 of "<timestamp>.<body>"> (two v1= values while a rotated secret is in
//                              its grace period: either one verifying is enough)

/** Every event an endpoint may subscribe to. */
export const WEBHOOK_EVENTS = ['session.waiting_human', 'inbox.decided', 'session.resolved', 'turn.completed', 'file.ready', 'session.ended'] as const;
export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number];
/** The one event that is not in WEBHOOK_EVENTS: `aka webhooks test` / POST /api/webhooks/:id/test sends it to one endpoint. */
export const WEBHOOK_PING = 'ping';

/** What each event means, for help, docs and the CLI. */
export const WEBHOOK_EVENT_TEXT: Readonly<Record<WebhookEventType, string>> = {
  'session.waiting_human': 'a conversation waits for a person (hand-off or approval in the Inbox)',
  'inbox.decided': 'a team approved or requested changes on an Inbox item',
  'session.resolved': 'the agent finished a conversation',
  'turn.completed': 'an agent turn ended (its outcome: completed, stopped, timeout or error)',
  'file.ready': 'the agent made a file in a conversation',
  'session.ended': 'a conversation was closed',
};

export const isWebhookEvent = (v: unknown): v is WebhookEventType => typeof v === 'string' && (WEBHOOK_EVENTS as readonly string[]).includes(v);

export const WEBHOOK_HEADERS = {
  event: 'X-AgentKubeApp-Event',
  delivery: 'X-AgentKubeApp-Delivery',
  timestamp: 'X-AgentKubeApp-Timestamp',
  signature: 'X-AgentKubeApp-Signature',
} as const;

/** How old a signed timestamp may be when it is verified (replay window), in seconds. */
export const WEBHOOK_TOLERANCE_S = 300;
/** Endpoints per organization, and the largest delivery body. */
export const WEBHOOK_LIMITS = { endpoints: 20, bodyBytes: 64 * 1024, urlChars: 2000, descriptionChars: 200 } as const;
/** When the attempts after the first are made (ms after the previous one): 6 attempts over about 7 hours. */
export const WEBHOOK_RETRY_DELAYS_MS: readonly number[] = [30_000, 120_000, 600_000, 3_600_000, 6 * 3_600_000];
/** How long the old secret keeps signing after a rotation (both signatures are sent), unless `--now`. */
export const WEBHOOK_ROTATION_GRACE_MS = 24 * 3_600_000;

/** One delivery's body. */
export interface WebhookEvent<T extends string = WebhookEventType | typeof WEBHOOK_PING> {
  id: string;
  type: T;
  /** ISO time the event happened. */
  created: string;
  data: Record<string, unknown>;
}

/** The text that is signed: `<timestamp>.<body>`. */
export const webhookSignedText = (timestamp: number | string, body: string): string => `${timestamp}.${body}`;

/** The v1 signatures in a signature header (`v1=<hex>[, v1=<hex>]`), lower-case hex only. */
export function webhookSignatures(header: string | null | undefined): string[] {
  return String(header ?? '').split(',').map((p) => p.trim()).filter((p) => p.startsWith('v1=')).map((p) => p.slice(3).toLowerCase()).filter((h) => /^[0-9a-f]{64}$/.test(h));
}

/** An endpoint address's problem, or null. Only http(s), no user:password, at most WEBHOOK_LIMITS.urlChars. Where it may
 *  point (public addresses only on hosted) is the server's outbound check. */
export function webhookUrlProblem(url: unknown): string | null {
  if (typeof url !== 'string' || !url.trim()) return 'url is required';
  if (url.length > WEBHOOK_LIMITS.urlChars) return `url is longer than ${WEBHOOK_LIMITS.urlChars} characters`;
  let u: URL;
  try { u = new URL(url.trim()); } catch { return 'url is not a valid address'; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'url must start with https:// (or http://)';
  if (u.username || u.password) return 'url must not carry a user name or password; the signature proves the sender';
  return null;
}

/** The events an endpoint asked for: `*` (or none) means every event; unknown names are a problem. */
export function webhookEventsProblem(events: unknown): string | null {
  if (events === undefined || events === null) return null;
  if (!Array.isArray(events)) return 'events must be a list';
  const bad = events.filter((e) => e !== '*' && !isWebhookEvent(e));
  return bad.length ? `unknown event${bad.length > 1 ? 's' : ''}: ${bad.map(String).join(', ')} (${WEBHOOK_EVENTS.join(', ')}, or *)` : null;
}
