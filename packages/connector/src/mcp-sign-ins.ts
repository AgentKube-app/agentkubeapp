// Sign-ins to the companies of MCP servers (MCP authorization: OAuth 2.1 with PKCE), made and kept on this gateway.
// AgentKube.app reads what the server publishes about its sign-in and passes the browser's code on; the PKCE secret, the tokens
// and their renewal stay here, in /data/mcp-sign-ins.json (mode 0600). A token goes only to the exact address it was made
// for. Nothing here logs or answers a token, a code or what a company said: failures are codes (wire.ts McpSignInFailure).
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { mcpSignInError, type McpSignInCode, type McpSignInFinishArgs, type McpSignInForgetArgs, type McpSignInStartArgs } from './wire.js';
import { checkPublic, type WebDeps } from './web.js';
import { pinnedFetch } from './pinned-fetch.js';
import { writePrivate } from './store.js';

export const MCP_SIGN_INS = 'mcp-sign-ins.json';
/** A sign-in is finished in this time, or started again. */
export const SIGN_IN_MS = 10 * 60_000;
const ASK_MS = 20_000;
const MAX_ANSWER = 64 * 1024;
/** What the company's own token address says when a code or a sign-in is no good any more (RFC 6749). Only that is a no: a
 *  403 page in between, or any other answer, says nothing about the sign-in. */
const REFUSED = new Set(['invalid_grant', 'invalid_client', 'unauthorized_client']);
/** Unfinished sign-ins kept at most. */
const MAX_PENDING = 20;

export interface McpSignInsOptions {
  dataDir: string;
  /** The organization this gateway is paired with: another organization's sign-ins are never used. */
  org?: string;
  fetchImpl?: typeof fetch;
  resolve?: WebDeps['resolve'];
  now?: () => number;
  log?: (m: string) => void;
}
/** What a company knows this sign-in by. */
interface OAuthClient { id: string; secret?: string; /** How the secret is sent: 'client_secret_post', else basic. */ method?: string }
/** Everything of the company that a sign-in needs later: as it was when it started. */
interface Company { server: string; url: string; resource: string; issuer: string; tokenEndpoint: string; revocationEndpoint?: string; client: OAuthClient; org: string }
interface Pending extends Company { id: string; verifier: string; redirectUri: string; issRequired: boolean; until: number }
interface Kept extends Company { id: string; access: string; refresh?: string; /** When the access token ends, and how long before that it is renewed. */ ends?: number; early?: number }
interface File { signIns: Record<string, Kept>; pending: Record<string, Pending>; clients: Record<string, OAuthClient> }

export class SignInFailure extends Error { constructor(readonly code: McpSignInCode) { super(mcpSignInError({ code })); } }

const hash = (s: string) => createHash('sha256').update(s).digest('base64url');
/** A token that can stand in a header. */
const isToken = (v: unknown): v is string => typeof v === 'string' && v.length <= 16_384 && /^[\x21-\x7e]+$/.test(v);
const text = (v: unknown, max = 2_000): v is string => typeof v === 'string' && !!v && v.length <= max;

export class McpSignIns {
  private queue: Promise<unknown> = Promise.resolve();
  private renewing = new Map<string, Promise<Kept>>();
  constructor(private o: McpSignInsOptions) {}

  /** Makes the PKCE secret (and the client, when the company only offers registration): the company's own page to open. */
  async start(args: Record<string, unknown>): Promise<{ url: string }> {
    const a = args as unknown as McpSignInStartArgs;
    if (![a.id, a.server, a.state, a.issuer, a.resource, a.redirectUri].every((v) => text(v))) throw new SignInFailure('refused');
    https(a.url); const authorize = https(a.authorizationEndpoint); const token = https(a.tokenEndpoint);
    const revoke = a.revocationEndpoint === undefined ? undefined : https(a.revocationEndpoint);
    let client: OAuthClient;
    if (text(a.clientId)) client = { id: a.clientId };
    else if (a.registrationEndpoint !== undefined) client = await this.register(a, https(a.registrationEndpoint));
    else throw new SignInFailure('refused');
    const verifier = randomBytes(32).toString('base64url');
    const pending: Pending = {
      id: a.id, server: a.server, url: String(a.url), resource: a.resource, issuer: a.issuer, tokenEndpoint: token.href, ...(revoke ? { revocationEndpoint: revoke.href } : {}),
      client, org: this.org, verifier, redirectUri: a.redirectUri, issRequired: a.issRequired === true, until: this.now() + SIGN_IN_MS,
    };
    await this.change((f) => {
      f.pending[hash(a.state)] = pending;
      const open = Object.entries(f.pending).sort((x, y) => y[1].until - x[1].until);
      f.pending = Object.fromEntries(open.slice(0, MAX_PENDING));
    });
    const q = authorize.searchParams;
    q.set('response_type', 'code'); q.set('client_id', client.id); q.set('redirect_uri', a.redirectUri);
    q.set('code_challenge', hash(verifier)); q.set('code_challenge_method', 'S256');
    q.set('state', a.state); q.set('resource', a.resource);
    if (text(a.scope)) q.set('scope', a.scope);
    this.log(`mcp ${name(a.server)}: a sign-in started`);
    return { url: authorize.href };
  }

  /** The browser's code for the tokens. A state works once, whatever happens then. */
  async finish(args: Record<string, unknown>): Promise<{ server: string }> {
    const a = args as unknown as McpSignInFinishArgs;
    if (!text(a.state)) throw new SignInFailure('expired');
    let p: Pending | undefined;
    await this.change((f) => { const k = hash(a.state); p = Object.hasOwn(f.pending, k) ? f.pending[k] : undefined; delete f.pending[k]; });
    if (!p || p.until <= this.now() || p.org !== this.org) throw new SignInFailure('expired');
    // which company answered (RFC 9207): another one's code never goes to this one
    if (a.iss === undefined ? p.issRequired : a.iss !== p.issuer) throw new SignInFailure('issuer');
    if (!text(a.code, 8_000)) throw new SignInFailure('denied');
    const got = await this.token(p, { grant_type: 'authorization_code', code: a.code, redirect_uri: p.redirectUri, code_verifier: p.verifier, resource: p.resource });
    const { verifier: _v, redirectUri: _r, issRequired: _i, until: _u, ...company } = p;
    const kept: Kept = { ...company, ...got };
    let before: Kept | undefined;
    await this.change((f) => { before = f.signIns[kept.server]; f.signIns[kept.server] = kept; });
    if (before) void this.revoke(before).catch(() => undefined);
    this.log(`mcp ${name(kept.server)}: signed in`);
    return { server: kept.server };
  }

  /** Deletes a sign-in here, then tells the company to end it. `id`: only that one, not a newer one of the same server. */
  async forget(args: Record<string, unknown>): Promise<{ forgotten: boolean; revoked: boolean }> {
    const a = args as unknown as McpSignInForgetArgs;
    let kept: Kept | undefined;
    await this.change((f) => {
      const k = Object.hasOwn(f.signIns, String(a.server)) ? f.signIns[a.server] : undefined;
      if (k && k.org === this.org && k.id === a.id) { kept = k; delete f.signIns[a.server]; }
      for (const [s, p] of Object.entries(f.pending)) if (p.server === a.server && p.id === a.id) delete f.pending[s];
    });
    if (!kept) return { forgotten: false, revoked: false };
    const revoked = await this.revoke(kept).catch(() => false);
    this.log(`mcp ${name(kept.server)}: signed out${revoked ? '' : ' (the company was not told)'}`);
    return { forgotten: true, revoked };
  }

  /** The token for one request to exactly `url`, renewed when it is about to end. `used`: the server refused that one. */
  async tokenFor(server: string, url: string, used?: string): Promise<string> {
    const all = this.read().signIns;
    const k = Object.hasOwn(all, server) ? all[server] : undefined;
    if (!k || k.org !== this.org || k.url !== url) throw new SignInFailure('signed_out');
    const over = k.ends !== undefined && k.ends - (k.early ?? 0) <= this.now();
    if (used === undefined ? !over : used !== k.access) return k.access;
    // one renewal at a time: the others wait for it and use what it brought
    let run = this.renewing.get(server);
    if (!run) { run = this.renew(k).finally(() => { this.renewing.delete(server); }); this.renewing.set(server, run); }
    return (await run).access;
  }

  private async renew(k: Kept): Promise<Kept> {
    const ended = async (): Promise<never> => {
      await this.change((f) => { if (f.signIns[k.server]?.id === k.id) delete f.signIns[k.server]; });
      this.log(`mcp ${name(k.server)}: the sign-in ended`);
      throw new SignInFailure('ended');
    };
    if (!k.refresh) return ended();
    let got: Awaited<ReturnType<McpSignIns['token']>>;
    try { got = await this.token(k, { grant_type: 'refresh_token', refresh_token: k.refresh, resource: k.resource }); } catch (e) {
      if (e instanceof SignInFailure && e.code === 'denied') return ended();
      throw e;
    }
    const { access: _a, refresh, ends: _e, early: _y, ...rest } = k;
    // a company that sends no new renewal token goes on with the one it gave
    const next: Kept = { ...rest, ...(refresh ? { refresh } : {}), ...got };
    let there = false;
    await this.change((f) => { if (f.signIns[k.server]?.id === k.id) { f.signIns[k.server] = next; there = true; } });
    if (!there) { void this.revoke(next).catch(() => undefined); throw new SignInFailure('signed_out'); } // signed out meanwhile
    this.log(`mcp ${name(k.server)}: the sign-in was renewed`);
    return next;
  }

  /** One request to the token address. 'denied': the company clearly said no (the code or the sign-in is not good any more). */
  private async token(c: Company, form: Record<string, string>): Promise<{ access: string; refresh?: string; ends?: number; early?: number }> {
    const { status, body } = await this.ask(https(c.tokenEndpoint), this.asClient(c.client, form));
    if (status >= 400 && status < 500 && REFUSED.has(String(body.error))) {
      // this client is not known there any more: the next sign-in registers again
      if (body.error === 'invalid_client') await this.change((f) => { for (const [i, x] of Object.entries(f.clients)) if (x.id === c.client.id) delete f.clients[i]; });
      throw new SignInFailure('denied');
    }
    if (status !== 200) throw new SignInFailure('network');
    if (!isToken(body.access_token) || String(body.token_type ?? '').toLowerCase() !== 'bearer') throw new SignInFailure('answer');
    const secs = Number(body.expires_in);
    const life = body.expires_in !== undefined && Number.isFinite(secs) && secs > 0 ? Math.min(secs, 10 * 365 * 86_400) * 1000 : undefined;
    return { access: body.access_token, ...(isToken(body.refresh_token) ? { refresh: body.refresh_token } : {}), ...(life ? { ends: this.now() + life, early: Math.min(60_000, life / 4) } : {}) };
  }

  /** RFC 7009: the renewal token, then the access token. True when the company took it. */
  private async revoke(k: Kept): Promise<boolean> {
    if (!k.revocationEndpoint) return false;
    let ok = true;
    for (const [token, hint] of [[k.refresh, 'refresh_token'], [k.access, 'access_token']] as const) {
      if (!token) continue;
      const r = await this.ask(https(k.revocationEndpoint), this.asClient(k.client, { token, token_type_hint: hint })).catch(() => null);
      ok &&= r?.status === 200 || r?.status === 204;
    }
    return ok;
  }

  /** Automatic registration (RFC 7591), once for each company and return address. */
  private async register(a: McpSignInStartArgs, at: URL): Promise<OAuthClient> {
    const key = `${a.issuer} ${a.redirectUri}`;
    const known = this.read().clients;
    if (Object.hasOwn(known, key)) return known[key];
    const meta = { client_name: 'AgentKube.app', redirect_uris: [a.redirectUri], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', ...(text(a.scope) ? { scope: a.scope } : {}) };
    const { status, body } = await this.ask(at, { headers: { 'content-type': 'application/json' }, body: JSON.stringify(meta) });
    if (status !== 200 && status !== 201) throw new SignInFailure(status >= 500 ? 'network' : 'register');
    if (!text(body.client_id)) throw new SignInFailure('answer');
    const client: OAuthClient = { id: body.client_id, ...(text(body.client_secret) ? { secret: body.client_secret, method: text(body.token_endpoint_auth_method) ? body.token_endpoint_auth_method : 'client_secret_basic' } : {}) };
    await this.change((f) => { f.clients[key] = client; });
    return client;
  }

  private asClient(c: OAuthClient, form: Record<string, string>): { headers: Record<string, string>; body: string } {
    const enc = (s: string) => new URLSearchParams({ v: s }).toString().slice(2);
    const basic = c.secret && c.method !== 'client_secret_post' && c.method !== 'none';
    return {
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...(basic ? { authorization: `Basic ${Buffer.from(`${enc(c.id)}:${enc(c.secret!)}`).toString('base64')}` } : {}) },
      body: new URLSearchParams({ ...form, ...(basic ? {} : { client_id: c.id }), ...(c.secret && c.method === 'client_secret_post' ? { client_secret: c.secret } : {}) }).toString(),
    };
  }

  /** One POST to a public address, looked up once and never redirected. */
  private async ask(url: URL, r: { headers: Record<string, string>; body: string }): Promise<{ status: number; body: Record<string, unknown> }> {
    const signal = AbortSignal.timeout(ASK_MS);
    let checked: string[];
    try { checked = await checkPublic(url.hostname.replace(/^\[|\]$/g, ''), this.o.resolve); } catch (e) { throw new SignInFailure((e as { code?: unknown }).code ? 'network' : 'address'); }
    try {
      const res = await (this.o.fetchImpl ?? pinnedFetch(checked))(url.href, { method: 'POST', headers: { accept: 'application/json', ...r.headers }, redirect: 'manual', signal, body: r.body });
      const said = await capped(res);
      let body: unknown;
      try { body = JSON.parse(said); } catch { body = null; }
      return { status: res.status, body: body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {} };
    } catch { throw new SignInFailure('network'); }
  }

  private get org(): string { return this.o.org ?? ''; }
  private now(): number { return (this.o.now ?? Date.now)(); }
  private log(m: string): void { this.o.log?.(m); }
  private read(): File {
    const map = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, never>;
    let f: Record<string, unknown> = {};
    try { f = map(JSON.parse(readFileSync(path.join(this.o.dataDir, MCP_SIGN_INS), 'utf8'))); } catch { /* none yet */ }
    return { signIns: map(f.signIns), pending: map(f.pending), clients: map(f.clients) };
  }
  /** One change of the file at a time; unfinished sign-ins past their time go. */
  private change(fn: (f: File) => void): Promise<void> {
    const run = this.queue.then(async () => {
      const f = this.read();
      const was = JSON.stringify(f);
      fn(f);
      for (const [k, p] of Object.entries(f.pending)) if (!(p.until > this.now())) delete f.pending[k];
      if (JSON.stringify(f) !== was) await writePrivate(path.join(this.o.dataDir, MCP_SIGN_INS), JSON.stringify(f, null, 2) + '\n');
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}

const name = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, '?').slice(0, 80);
/** An https address without a user name; anything else is refused. */
function https(v: unknown): URL {
  let u: URL;
  try { u = new URL(String(v)); } catch { throw new SignInFailure('address'); }
  if (u.protocol !== 'https:' || u.username || u.password || u.href.length > 2_000) throw new SignInFailure('address');
  return u;
}
async function capped(res: Response): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader(); const parts: Uint8Array[] = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts).toString('utf8');
    n += value.length;
    if (n > MAX_ANSWER) { void reader.cancel().catch(() => undefined); throw new Error('too large'); }
    parts.push(value);
  }
}
