// mcp.fetch: one HTTP request of AgentKubeApp's MCP client, sent from here so the keys its headers name (${NAME}) never leave
// this gateway. The values come from where a tool reads them (the container's environment, then /data/.env, read anew each
// time). A key goes only to its one address: the one a person saved or confirmed for it, which AgentKubeApp sends with the
// request and this gateway keeps itself (key-addresses.ts); both must say it. Nothing here logs or answers a value: failures are codes (wire.ts McpFetchFailure), and a server that repeats a
// value it was sent has it hidden in the answer. With `signIn` the request carries the sign-in kept here for exactly this
// server and address (mcp-sign-ins.ts), renewed when it is over.
import { reservedSecretName, secretRefs } from '@agentkubeapp/spec';
import { LIMITS, mcpFetchError, type McpFetchFailure, type McpFetchResult } from './wire.js';
import { checkPublic, type WebDeps } from './web.js';
import { keyAddresses } from './key-addresses.js';
import { pinnedFetch } from './pinned-fetch.js';
import { SignInFailure, type McpSignIns } from './mcp-sign-ins.js';

export interface McpFetchDeps {
  /** What a tool run reads ${NAME} from. */
  env: () => Record<string, string | undefined>;
  dataDir: string;
  fetchImpl?: typeof fetch;
  resolve?: WebDeps['resolve'];
  log?: (m: string) => void;
  signIns?: McpSignIns;
}

/** Headers of the MCP client itself. Some repeat what the server sent (its session id), so a ${NAME} in one is never filled. */
const CLIENT_HEADER = /^(accept|content-type|last-event-id|mcp-.*)$/i;
const HIDDEN = '[hidden]';
/** The answer's body at most, before it is packed for the wire (which is measured too). */
const MAX_BODY = LIMITS.maxMessageBytes - 64 * 1024;

class Failure extends Error { constructor(f: McpFetchFailure) { super(mcpFetchError(f)); } }

export async function mcpFetch(args: Record<string, unknown>, d: McpFetchDeps): Promise<McpFetchResult> {
  const started = Date.now();
  let said = 'failed';
  try {
    const r = await send(args, d);
    said = `HTTP ${r.status}`;
    return r;
  } catch (e) {
    // anything unexpected (undici names a header it refuses, with its value) becomes a code
    throw e instanceof Failure ? e : new Failure({ code: 'network' });
  } finally {
    const server = typeof args.server === 'string' ? args.server.replace(/[^A-Za-z0-9._-]/g, '?').slice(0, 80) : '?';
    d.log?.(`mcp ${server}: ${Date.now() - started} ms, ${said}`);
  }
}

async function send(args: Record<string, unknown>, d: McpFetchDeps): Promise<McpFetchResult> {
  const { method, body } = args;
  if (method !== 'POST' && method !== 'DELETE') throw new Failure({ code: 'refused' });
  if (body !== undefined && typeof body !== 'string') throw new Failure({ code: 'refused' });
  let url: URL;
  try { url = new URL(String(args.url)); } catch { throw new Failure({ code: 'address' }); }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Failure({ code: 'address' });

  const { headers, names, values } = fill(args.headers, d.env());
  checkAddresses(names, url.origin, args.addresses, d.dataDir);
  // too long a wait would end after AgentKubeApp stopped waiting for the answer
  const ms = Math.min(typeof args.timeoutMs === 'number' && args.timeoutMs > 0 ? args.timeoutMs : LIMITS.toolRunMs, LIMITS.toolRunMs);
  const signal = AbortSignal.timeout(ms);
  const checked = await inTime(checkPublic(url.hostname.replace(/^\[|\]$/g, ''), d.resolve), signal).catch((e) => {
    if (signal.aborted) throw new Failure({ code: 'timeout' });
    const code = codeOf(e);
    throw new Failure(code ? { code: 'network', detail: code } : { code: 'address' });
  });

  const ask = async (extra: Record<string, string> = {}): Promise<Response> => {
    try { return await (d.fetchImpl ?? pinnedFetch(checked))(url.toString(), { method, headers: { ...headers, ...extra }, redirect: 'manual', signal, ...(body === undefined ? {} : { body }) }); } catch (e) { throw lost(e, signal); }
  };
  let res: Response;
  if (args.signIn === true) {
    for (const h of Object.keys(headers)) if (/^authorization$/i.test(h)) delete headers[h];
    const token = await signedIn(d, args, signal); values.push(token);
    res = await ask({ authorization: `Bearer ${token}` });
    if (res.status === 401) {
      // it may have ended early: renewed once, asked once more (the server refused the request, so nothing ran)
      const next = await signedIn(d, args, signal, token);
      void res.body?.cancel().catch(() => undefined);
      values.push(next);
      res = await ask({ authorization: `Bearer ${next}` });
    }
  } else res = await ask();
  const hide = hider(values);
  const out: Record<string, string> = {};
  for (const h of ['content-type', 'mcp-session-id']) { const v = res.headers.get(h); if (v !== null) out[h] = hide(v); }
  // the scheme only: the rest is the server's text
  const scheme = /^[A-Za-z][A-Za-z0-9-]*/.exec(res.headers.get('www-authenticate') ?? '')?.[0];
  if (scheme) out['www-authenticate'] = hide(scheme);
  if (res.status >= 300 && res.status < 400) {
    // never followed here. Within the same address the client may ask again; elsewhere the key does not go
    void res.body?.cancel().catch(() => undefined);
    let to: URL | null = null;
    try { to = new URL(res.headers.get('location') ?? '', url); } catch { /* no address */ }
    if (!res.headers.has('location') || !to || to.origin !== url.origin) throw new Failure({ code: 'redirect' });
    return { status: res.status, headers: { ...out, location: hide(to.toString()) }, body: '' };
  }
  let text: string;
  try { text = hide(await bodyOf(res, requestId(body))); } catch (e) { throw e instanceof Failure ? e : lost(e, signal); }
  const answer = { status: res.status, headers: out, body: text };
  if (Buffer.byteLength(JSON.stringify(answer)) > MAX_BODY) throw new Failure({ code: 'too_large' });
  return answer;
}

/** The sign-in's token. `used`: the one the server just refused. */
async function signedIn(d: McpFetchDeps, args: Record<string, unknown>, signal: AbortSignal, used?: string): Promise<string> {
  if (!d.signIns) throw new Failure({ code: 'signed_out' });
  try { return await inTime(d.signIns.tokenFor(String(args.server), String(args.url), used), signal); } catch (e) {
    if (signal.aborted) throw new Failure({ code: 'timeout' });
    if (e instanceof SignInFailure && (e.code === 'signed_out' || e.code === 'ended')) throw new Failure({ code: e.code });
    throw new Failure({ code: 'network' });
  }
}

/** The request's headers with each ${NAME} replaced, and the names and values used. */
function fill(given: unknown, env: Record<string, string | undefined>): { headers: Record<string, string>; names: string[]; values: string[] } {
  const headers: Record<string, string> = {}; const names = new Set<string>(); const values = new Set<string>();
  const valueOf = (name: string) => (Object.hasOwn(env, name) ? env[name] : undefined);
  if (!given || typeof given !== 'object' || Array.isArray(given)) throw new Failure({ code: 'refused' });
  for (const [h, v] of Object.entries(given as Record<string, unknown>)) {
    if (typeof v !== 'string') throw new Failure({ code: 'refused' });
    if (CLIENT_HEADER.test(h)) { headers[h] = v; continue; }
    for (const name of secretRefs(v)) {
      if (reservedSecretName(name)) throw new Failure({ code: 'reserved', name });
      const value = valueOf(name);
      if (!value) throw new Failure({ code: 'no_value', name });
      names.add(name); values.add(value);
    }
    headers[h] = v.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (all, name: string) => valueOf(name) ?? all);
  }
  return { headers, names: [...names], values: [...values] };
}

/** Refuses a key that is kept for another address, or for none yet, by this gateway's own record and by AgentKubeApp's. */
function checkAddresses(names: string[], origin: string, sent: unknown, dataDir: string): void {
  const said = (sent && typeof sent === 'object' && !Array.isArray(sent) ? sent : {}) as Record<string, unknown>;
  const own = names.length ? keyAddresses(dataDir) : new Map<string, string>();
  for (const name of names) {
    const theirs = Object.hasOwn(said, name) ? said[name] : undefined; const mine = own.get(name);
    if (mine === undefined || typeof theirs !== 'string') throw new Failure({ code: 'no_address', name });
    if (mine !== origin || theirs !== origin) throw new Failure({ code: 'other_address', name, address: mine !== origin ? mine : theirs });
  }
}

/** A value shorter than this is not looked for in the answer: it would be found inside other words and numbers. */
const HIDE_FROM = 8;
/** Replaces the values in what the server sent: as they are, and as JSON, a web address and base64 write them. */
function hider(values: string[]): (text: string) => string {
  const find = [...new Set(values.filter((v) => v.length >= HIDE_FROM).flatMap(formsOf))].sort((a, b) => b.length - a.length);
  return (text) => find.reduce((t, f) => t.split(f).join(HIDDEN), text);
}
function formsOf(value: string): string[] {
  const inJson = (s: string) => JSON.stringify(s).slice(1, -1);
  const json = inJson(value); const jsonInText = inJson(json); // a tool's answer is often JSON itself, as text inside the message
  const url = encodeURIComponent(value); const strict = url.replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const urls = [url, strict, new URLSearchParams({ v: value }).toString().slice(2)];
  const bytes = Buffer.from(value);
  // inside a longer text the value starts at one of three places of a base64 group: the characters that hold only its bits
  const base64 = [0, 1, 2].map((k) => Buffer.concat([Buffer.alloc(k), bytes]).toString('base64').slice([0, 2, 3][k], Math.floor(((k + bytes.length) * 8) / 6)));
  const all = [value, json, jsonInText, ...urls, ...urls.map((u) => u.replace(/%[0-9A-F]{2}/g, (h) => h.toLowerCase())), ...base64, ...base64.map((b) => b.replace(/\+/g, '-').replace(/\//g, '_'))];
  return [...all, ...all.filter((f) => f.includes('/')).map((f) => f.replace(/\//g, '\\/'))];
}

/** The JSON-RPC request's id; undefined for a notification or an answer. */
function requestId(body: string | undefined): unknown {
  try { const m = JSON.parse(body ?? '') as { id?: unknown; method?: unknown }; return m.method === undefined ? undefined : m.id; } catch { return undefined; }
}

/** The whole body. A stream of events ends with the answer to `id`: many servers keep it open after that. */
async function bodyOf(res: Response, id: unknown): Promise<string> {
  if (!res.body) return '';
  const events = /^text\/event-stream\b/i.test(res.headers.get('content-type') ?? '');
  const reader = res.body.getReader(); const decoder = new TextDecoder();
  const out: string[] = []; const answered = events && id !== undefined ? answerSeen(id) : () => false;
  let size = 0;
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.length;
    if (size > MAX_BODY) { void reader.cancel().catch(() => undefined); throw new Failure({ code: 'too_large' }); }
    const text = decoder.decode(part.value, { stream: true });
    out.push(text);
    if (answered(text)) { void reader.cancel().catch(() => undefined); break; }
  }
  return out.join('') + decoder.decode();
}

/** Reads a stream of events piece by piece: true once the event with the answer to `id` is whole. */
function answerSeen(id: unknown): (text: string) => boolean {
  let line: string[] = []; let data: string[] = [];
  return (text) => {
    for (let at = 0; ;) {
      const nl = text.indexOf('\n', at);
      if (nl < 0) { line.push(text.slice(at)); return false; }
      const l = (line.join('') + text.slice(at, nl)).replace(/\r$/, '');
      line = []; at = nl + 1;
      if (l.startsWith('data:')) { data.push(l.slice(5)); continue; }
      if (l) continue;
      const whole = data.join('\n'); data = [];
      try { const m = JSON.parse(whole) as { id?: unknown; result?: unknown; error?: unknown }; if (m.id === id && (m.result !== undefined || m.error !== undefined)) return true; } catch { /* not a message */ }
    }
  };
}

const codeOf = (e: unknown): string | undefined => {
  const x = e as { code?: unknown; cause?: { code?: unknown } } | null;
  const c = x?.cause?.code ?? x?.code;
  return typeof c === 'string' && /^[A-Z][A-Z0-9_]{1,40}$/.test(c) ? c : undefined;
};
function lost(e: unknown, signal: AbortSignal): Failure {
  if (signal.aborted) return new Failure({ code: 'timeout' });
  const code = codeOf(e);
  return new Failure({ code: 'network', ...(code ? { detail: code } : {}) });
}
function inTime<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  return Promise.race([p, new Promise<never>((_, no) => { signal.addEventListener('abort', () => no(new Error('timeout')), { once: true }); })]);
}
