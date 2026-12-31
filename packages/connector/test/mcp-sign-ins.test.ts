// Sign-ins to the companies of MCP servers: PKCE, the exchange, the renewal and the revoking happen on the gateway; a token
// goes only to the exact address it was made for and never comes back in an answer, an error or the log.
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, statSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { Runner } from '../src/runner.js';
import { detectCapabilities } from '../src/capabilities.js';
import { CONNECTOR_OPERATIONS, WIRE_VERSION, mcpFetchFailure, mcpSignInFailure, type McpFetchResult } from '../src/wire.js';

const SERVER = 'https://mcp.hunt.example/mcp'; const ISSUER = 'https://www.hunt.example/oauth';
const AT = `${ISSUER}/authorize`; const TOKEN = `${ISSUER}/token`; const REVOKE = `${ISSUER}/revoke`; const REGISTER = `${ISSUER}/register`;
const BACK = 'https://site.example/mcp/sign-in/return';
let dir: string; let log: string[]; let now: number; let identity: { org: string; connectorId: string };
let calls: Array<{ url: string; headers: Record<string, string>; form: URLSearchParams; raw: string }>;
let n: number; let live: Set<string>; let refresh: Set<string>; let expiresIn: number | undefined; let noRefresh: boolean; let tokenAnswer: (() => Response) | undefined;
let addresses: string[]; let hold: Promise<void> | undefined;
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
const give = () => { n++; const access = `made-up-access-token-${n}`; const r = `made-up-refresh-token-${n}`; live.add(access); refresh.add(r); return json({ access_token: access, token_type: 'Bearer', ...(expiresIn ? { expires_in: expiresIn } : {}), ...(noRefresh ? {} : { refresh_token: r }) }); };
const web = (async (url: string, init: RequestInit) => {
  const headers = Object.fromEntries(new Headers(init.headers)); const raw = String(init.body ?? ''); const form = new URLSearchParams(raw);
  calls.push({ url, headers, form, raw });
  if (url === REGISTER) return json({ client_id: 'registered-1' }, 201);
  if (url === REVOKE) { live.delete(form.get('token')!); refresh.delete(form.get('token')!); return new Response(null, { status: 200 }); }
  if (url === TOKEN) {
    await hold;
    if (tokenAnswer) return tokenAnswer();
    if (form.get('grant_type') === 'refresh_token') { if (!refresh.delete(form.get('refresh_token')!)) return json({ error: 'invalid_grant' }, 400); live.clear(); return give(); }
    return form.get('code') === 'good' && createHash('sha256').update(form.get('code_verifier')!).digest('base64url') === challenge ? give() : json({ error: 'invalid_grant' }, 400);
  }
  const token = /^Bearer (.+)$/.exec(headers.authorization ?? '')?.[1] ?? '';
  return live.has(token) ? json({ jsonrpc: '2.0', id: 1, result: { said: `you sent ${token}` } }) : new Response('no', { status: 401, headers: { 'www-authenticate': 'Bearer' } });
}) as unknown as typeof fetch;
let challenge = '';
let r: Runner;
const runner = () => new Runner({ dataDir: dir, env: {}, log: (m: string) => log.push(m), resolve: async () => addresses, fetchImpl: web, identity } as never);
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'akc-sign-')); log = []; calls = []; n = 0; live = new Set(); refresh = new Set(); expiresIn = 3600; noRefresh = false; tokenAnswer = undefined; hold = undefined;
  addresses = ['93.184.216.34']; identity = { org: 'acme', connectorId: 'c1' }; r = runner(); now = Date.now();
  (r as unknown as { signIns: { o: { now: () => number } } }).signIns.o.now = () => now;
});
const start = async (over: Record<string, unknown> = {}) => {
  const { url } = await r.handle('mcp.signIn.start', { id: 's1', server: 'hunt', url: SERVER, state: 'state-1', issuer: ISSUER, resource: SERVER, redirectUri: BACK, scope: 'read', authorizationEndpoint: AT, tokenEndpoint: TOKEN, revocationEndpoint: REVOKE, clientId: 'https://site.example/mcp/client.json', issRequired: true, ...over }) as { url: string };
  const u = new URL(url); challenge = u.searchParams.get('code_challenge')!; return u;
};
const finish = (over: Record<string, unknown> = {}) => r.handle('mcp.signIn.finish', { state: 'state-1', code: 'good', iss: ISSUER, ...over });
const ask = (over: Record<string, unknown> = {}) => r.handle('mcp.fetch', { server: 'hunt', url: SERVER, method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}', timeoutMs: 2000, addresses: {}, signIn: true, ...over }) as Promise<McpFetchResult>;
const code = async (p: Promise<unknown>) => { const e = await p.then(() => { throw new Error('it worked'); }, (x: Error) => x); expect(e.message).not.toContain('made-up'); return (mcpSignInFailure(e.message) ?? mcpFetchFailure(e.message))?.code; };
const file = () => readFileSync(path.join(dir, 'mcp-sign-ins.json'), 'utf8');
const to = (url: string) => calls.filter((c) => c.url === url);

describe('sign-ins on the gateway', () => {
  it('the wire version stays; the capability says so', () => {
    expect(WIRE_VERSION).toBe(4); expect(CONNECTOR_OPERATIONS).toContain('mcp.signIn.start');
    expect(detectCapabilities({ PATH: '' }).mcpSignIn).toBe(true);
  });

  it('opens the company\'s own page with PKCE, the state, the resource and the scope; the secret stays here', async () => {
    const u = await start(); const q = Object.fromEntries(u.searchParams);
    expect(`${u.origin}${u.pathname}`).toBe(AT);
    expect(q).toMatchObject({ response_type: 'code', client_id: 'https://site.example/mcp/client.json', redirect_uri: BACK, code_challenge_method: 'S256', state: 'state-1', resource: SERVER, scope: 'read' });
    const { verifier } = Object.values(JSON.parse(file()).pending as Record<string, { verifier: string }>)[0];
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(q.code_challenge);
    expect(u.href).not.toContain(verifier); expect(log.join()).not.toContain(verifier); expect(file()).not.toContain('state-1');
    expect(calls).toHaveLength(0);
  });

  it('exchanges the code, keeps the tokens in a private file and sends them only to that address', async () => {
    await start(); expect(await finish()).toEqual({ server: 'hunt' });
    expect(Object.fromEntries(to(TOKEN)[0].form)).toMatchObject({ grant_type: 'authorization_code', code: 'good', redirect_uri: BACK, client_id: 'https://site.example/mcp/client.json', resource: SERVER });
    expect(statSync(path.join(dir, 'mcp-sign-ins.json')).mode & 0o777).toBe(0o600);
    const a = await ask();
    expect(a.status).toBe(200); expect(a.body).toContain('you sent [hidden]'); expect(a.body).not.toContain('made-up');
    for (const over of [{ url: 'https://mcp.hunt.example/other' }, { url: 'https://evil.example/mcp' }, { server: 'other' }, { server: '__proto__' }]) expect(await code(ask(over))).toBe('signed_out');
    // without `signIn` nothing is added
    expect((await ask({ signIn: undefined })).status).toBe(401);
    expect(log.join('\n')).not.toMatch(/made-up|good/);
  });

  it('a state works once, for ten minutes', async () => {
    await start(); await finish(); expect(await code(finish())).toBe('expired');
    await start(); now += 10 * 60_000; expect(await code(finish())).toBe('expired');
    expect(await code(finish({ state: 'made up' }))).toBe('expired');
    // refused or wrong: used up too
    await start(); expect(await code(finish({ code: 'bad' }))).toBe('denied'); expect(await code(finish())).toBe('expired');
  });

  it('another company\'s answer is refused before the code goes anywhere', async () => {
    await start(); expect(await code(finish({ iss: 'https://evil.example' }))).toBe('issuer');
    await start(); expect(await code(finish({ iss: undefined }))).toBe('issuer');
    expect(to(TOKEN)).toHaveLength(0);
    await start({ issRequired: undefined }); await finish({ iss: undefined });
  });

  it('only public https addresses', async () => {
    for (const over of [{ tokenEndpoint: 'http://www.hunt.example/token' }, { authorizationEndpoint: 'javascript:alert(1)' }, { url: 'http://mcp.hunt.example/mcp' }]) expect(await code(start(over))).toBe('address');
    await start(); addresses = ['10.0.0.7']; expect(await code(finish())).toBe('address'); expect(calls).toHaveLength(0);
  });

  it('registers once when the company has only that', async () => {
    const u = await start({ clientId: undefined, registrationEndpoint: REGISTER }); expect(u.searchParams.get('client_id')).toBe('registered-1');
    expect(JSON.parse(to(REGISTER)[0].raw)).toMatchObject({ client_name: 'AgentKube.app', redirect_uris: [BACK], token_endpoint_auth_method: 'none' });
    await start({ clientId: undefined, registrationEndpoint: REGISTER, state: 'state-2' }); expect(to(REGISTER)).toHaveLength(1);
    await finish({ state: 'state-2' }); expect(to(TOKEN)[0].form.get('client_id')).toBe('registered-1');
  });

  it('renews before the end and when the server refuses, once for calls at the same time', async () => {
    await start(); await finish(); now += 3600_000 - 30_000;
    let go!: () => void; hold = new Promise((y) => { go = y; });
    const all = [ask(), ask(), ask()]; await new Promise((y) => setTimeout(y, 20)); go();
    expect((await Promise.all(all)).map((x) => x.status)).toEqual([200, 200, 200]);
    expect(to(TOKEN).filter((c) => c.form.get('grant_type') === 'refresh_token')).toHaveLength(1);
    // the company ended the access token early
    live.clear(); const two = await Promise.all([ask(), ask()]); expect(two.map((x) => x.status)).toEqual([200, 200]);
    expect(two.map((x) => x.body).join()).not.toContain('made-up');
    expect(to(TOKEN).filter((c) => c.form.get('grant_type') === 'refresh_token')).toHaveLength(2);
  });

  it('a refused renewal, or none to use, ends it; a company that does not answer does not', async () => {
    await start(); await finish(); live.clear();
    tokenAnswer = () => new Response('busy', { status: 503 }); expect(await code(ask())).toBe('network');
    tokenAnswer = undefined; refresh.clear(); expect(await code(ask())).toBe('ended'); expect(await code(ask())).toBe('signed_out'); expect(file()).not.toContain('made-up');
    noRefresh = true; await start(); await finish(); expect((await ask()).status).toBe(200); now += 3600_000; expect(await code(ask())).toBe('ended');
  });

  it('only the company\'s own clear no ends it: a 403 page or another answer in between is tried again', async () => {
    await start(); await finish(); live.clear();
    for (const no of [() => new Response('<html>Forbidden</html>', { status: 403, headers: { 'content-type': 'text/html' } }), () => json({ error: 'invalid_request' }, 400), () => new Response('gone', { status: 404 }), () => json({ message: 'denied' }, 401)]) { tokenAnswer = no; expect(await code(ask())).toBe('network'); expect(file()).toContain('made-up-refresh-token-1'); }
    tokenAnswer = undefined; expect((await ask()).status).toBe(200);
    live.clear(); tokenAnswer = () => json({ error: 'invalid_grant' }, 403); expect(await code(ask())).toBe('ended'); expect(file()).not.toContain('made-up');
  });

  it('signing out deletes it here and revokes both tokens there; not a newer one', async () => {
    await start(); await finish();
    expect(await r.handle('mcp.signIn.forget', { server: 'hunt', id: 'older' })).toEqual({ forgotten: false, revoked: false });
    expect(await r.handle('mcp.signIn.forget', { server: 'hunt', id: 's1' })).toEqual({ forgotten: true, revoked: true });
    expect(to(REVOKE).map((c) => c.form.get('token_type_hint'))).toEqual(['refresh_token', 'access_token']);
    expect(live.size + refresh.size).toBe(0); expect(file()).not.toContain('made-up'); expect(await code(ask())).toBe('signed_out');
  });

  it('kept over a restart, never used by another organization', async () => {
    await start(); await finish(); r = runner(); expect((await ask()).status).toBe(200);
    identity = { org: 'other', connectorId: 'c2' }; r = runner(); expect(await code(ask())).toBe('signed_out');
    expect(existsSync(path.join(dir, '.env'))).toBe(false);
  });
});
