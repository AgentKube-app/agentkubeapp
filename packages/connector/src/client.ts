// The connector's side of the wire (Transport A, ): it calls out to AgentKubeApp over HTTPS, signs every request but the
// pairing with its own key, and checks every work item against AgentKubeApp's key before anything runs.
import { checkTools, checkWork, LIMITS, PATHS, signRequest, type EventsRequest, type EventsResponse, type PairRequest, type PairResponse, type PollRequest, type PollResponse, type ToolsResponse, type WorkAnswer, type WorkItem } from './wire.js';
import type { Paired } from './store.js';

export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/** Only https, except on this machine itself (local development and tests). */
export function checkBaseUrl(url: string): URL {
  let u: URL;
  try { u = new URL(url); } catch { throw new Error(`AGENTKUBEAPP_URL is not a URL: ${url}`); }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new Error('AGENTKUBEAPP_URL must be https');
  return u;
}

interface Call { base: string; path: string; body: string; headers?: Record<string, string>; timeoutMs: number; signal?: AbortSignal; fetchImpl?: typeof fetch }

async function call<T>(c: Call): Promise<T> {
  const signals = [AbortSignal.timeout(c.timeoutMs), ...(c.signal ? [c.signal] : [])];
  const res = await (c.fetchImpl ?? fetch)(new URL(c.path, c.base), { method: 'POST', headers: { 'content-type': 'application/json', ...c.headers }, body: c.body, signal: AbortSignal.any(signals) });
  const text = await res.text();
  if (text.length > LIMITS.maxMessageBytes) throw new HttpError(res.status, 'answer too large');
  let data: unknown = undefined;
  try { data = text ? JSON.parse(text) : undefined; } catch { /* not json */ }
  if (!res.ok) {
    const msg = data && typeof data === 'object' && typeof (data as { error?: unknown }).error === 'string' ? (data as { error: string }).error : `HTTP ${res.status}`;
    throw new HttpError(res.status, msg.slice(0, 300));
  }
  return data as T;
}

/** Pair once with the code from the console. Only the public half of the key leaves the machine. */
export async function pair(o: { url: string; request: PairRequest; fetchImpl?: typeof fetch; signal?: AbortSignal }): Promise<PairResponse> {
  const r = await call<PairResponse>({ base: o.url, path: PATHS.pair, body: JSON.stringify(o.request), timeoutMs: 30_000, signal: o.signal, fetchImpl: o.fetchImpl });
  if (!r || typeof r.connectorId !== 'string' || typeof r.org !== 'string' || typeof r.serverKey !== 'string') throw new Error('malformed pairing answer');
  return r;
}

/** Sanitised for a log line: work item fields come from the network. */
const printable = (v: unknown) => String(v).replace(/[^\x20-\x7e]/g, '?').slice(0, 80);

export class AgentKubeClient {
  /** Nonces of accepted work items, kept until they could no longer pass the expiry check anyway. */
  private seen = new Map<string, number>();

  constructor(private o: { url: string; identity: Paired; fetchImpl?: typeof fetch; now?: () => number; log?: (m: string) => void }) {}

  private now(): number { return (this.o.now ?? Date.now)(); }

  private signed<T>(path: string, payload: unknown, timeoutMs: number, signal?: AbortSignal): Promise<T> {
    const body = JSON.stringify(payload);
    const headers = signRequest({ connectorId: this.o.identity.connectorId, privateKey: this.o.identity.privateKey, method: 'POST', path, body, now: this.now() });
    return call<T>({ base: this.o.url, path, body, headers, timeoutMs, signal, fetchImpl: this.o.fetchImpl });
  }

  /** Long poll: AgentKubeApp holds it up to LIMITS.pollWaitMs. */
  async poll(req: PollRequest, signal?: AbortSignal): Promise<PollResponse> {
    const r = await this.signed<PollResponse>(PATHS.poll, req, LIMITS.pollWaitMs + 15_000, signal);
    if (!r || !Array.isArray(r.work) || typeof r.toolsVersion !== 'string') throw new Error('malformed poll answer');
    return { work: r.work, toolsVersion: r.toolsVersion, demo: r.demo === true };
  }

  /** The tools bundle, refused unless AgentKubeApp signed it for this connector. */
  async tools(signal?: AbortSignal): Promise<ToolsResponse> {
    const t = await this.signed<ToolsResponse>(PATHS.tools, {}, 60_000, signal);
    const bad = checkTools(t, { connectorId: this.o.identity.connectorId, serverKey: this.o.identity.serverKey, now: this.now() });
    if (bad) throw new Error(bad);
    return t;
  }

  async answer(a: WorkAnswer, signal?: AbortSignal): Promise<void> {
    let body: WorkAnswer = a;
    if ('result' in a && Buffer.byteLength(JSON.stringify(a)) > LIMITS.maxMessageBytes - 1024) body = { id: a.id, error: 'the result is too large to send' };
    await this.signed<unknown>(PATHS.answer, body, 30_000, signal);
  }

  /** Something the connector sends on its own (a scheduled run's fire, ): signed, POST PATHS.events. */
  async events(req: EventsRequest, signal?: AbortSignal): Promise<EventsResponse> {
    const r = await this.signed<EventsResponse>(PATHS.events, req, 30_000, signal);
    return { accepted: typeof r?.accepted === 'number' ? r.accepted : 0 };
  }

  private remember(n: string): boolean {
    const now = this.now();
    for (const [k, until] of this.seen) if (until < now) this.seen.delete(k);
    if (this.seen.has(n)) return true;
    this.seen.set(n, now + LIMITS.answerTimeoutMs + 2 * LIMITS.maxClockSkewMs);
    return false;
  }

  /** The items that may run: AgentKubeApp's signature, this connector's id, an allowed operation, in time, never seen before.
   *  Everything else is logged and dropped; nothing of it runs. At most LIMITS.maxItemsPerPoll per poll. */
  accept(items: unknown[]): WorkItem[] {
    const ok: WorkItem[] = [];
    for (const [i, w] of items.entries()) {
      const why = i >= LIMITS.maxItemsPerPoll ? 'too many work items in one poll'
        : checkWork(w as WorkItem, { connectorId: this.o.identity.connectorId, serverKey: this.o.identity.serverKey, seen: (n) => this.remember(n), now: this.now() });
      if (why) { this.o.log?.(`refused work item ${printable((w as WorkItem | null)?.id)}: ${why}`); continue; }
      ok.push(w as WorkItem);
    }
    return ok;
  }
}
