// MCP sign-in in the terminal: `aka org apps [--all]`, `aka org apps revoke`, `aka org apps allowed` (Settings › Models and
// providers › Connected apps, design/console-review/mcp-oauth/connected-apps-cli.txt), `aka files save --new` (G1) and `--json` on
// `aka inbox approve|changes` (J1), each against a mock of the API: the calls and bodies, the words, the y/N, --json, a role
// the server refuses, and a server without the routes ("not available on this server"). Every request is signed.
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkCliRequest, loadOrCreateKey, updateConfig, words } from '@agentkubeapp/core';
import { main, type Io } from '../src/cli.js';

type Reply = { status?: number; json?: unknown };
type Seen = { method: string; path: string; body: unknown; signed: boolean };
let server: Server; let base: string; let home: string; let publicKey: string;
let routes: Record<string, (body: unknown) => Reply>;
let seen: Seen[];

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-apps-'));
  publicKey = loadOrCreateKey(home).publicKey;
  routes = {}; seen = [];
  server = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d)); req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const p = url.pathname.replace(/^\/console/, '');
      const signed = checkCliRequest({ headers: (n) => req.headers[n] as string | undefined, method: req.method ?? '', path: p + url.search, body: raw, publicKey, seen: () => false }).ok;
      let body: unknown; try { body = raw ? JSON.parse(raw) : undefined; } catch { body = undefined; }
      const key = `${req.method} ${p}${url.search}`;
      seen.push({ method: req.method ?? '', path: p + url.search, body, signed });
      const h = routes[key];
      const r: Reply = h ? h(body) : { status: 404, json: { error: `no route ${key}` } };
      res.writeHead(r.status ?? 200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r.json ?? {}));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/console`;
});
afterEach(() => { server.close(); rmSync(home, { recursive: true, force: true }); });

function io(answers: Array<string | null> = []): Io & { stdout: string; stderr: string; asked: string[] } {
  const o = {
    stdout: '', stderr: '', asked: [] as string[], cwd: home,
    out: (t: string) => { o.stdout += t; }, err: (t: string) => { o.stderr += t; },
    ask: async (q: string) => { o.asked.push(q); return answers.length ? answers.shift()! : null; },
    open: () => undefined, onInterrupt: () => () => undefined,
    env: { AGENTKUBEAPP_HOME: home, NO_COLOR: '1' } as NodeJS.ProcessEnv,
  };
  return o;
}
const calls = () => seen.map((s) => `${s.method} ${s.path}`);
const route = (k: string, json: unknown, status = 200) => { routes[k] = () => ({ status, json }); };
async function run(argv: string[], want: string[], o: { code?: number; answers?: string[]; email?: string } = {}) {
  updateConfig({ base, token: 'tok', org: 'acme', email: o.email ?? 'ana@acme.test' }, home);
  seen = [];
  const t = io(o.answers);
  const code = await main(argv, t);
  expect(code, t.stderr + t.stdout).toBe(o.code ?? 0);
  expect(calls()).toEqual(want);
  expect(seen.every((s) => s.signed)).toBe(true);
  return t;
}
const w = (k: Parameters<typeof words>[0], v?: Parameters<typeof words>[2]) => words(k, 'cli', v);
const ALL = ['agents:read', 'agents:write', 'inbox:read', 'inbox:decide', 'account:read'];
const CLAUDE = { id: 'oac_7k2m9q', app: 'Claude', client_id: 'https://claude.ai/oauth/mcp-client-metadata', scopes: ['agents:read', 'agents:write', 'inbox:decide', 'account:read'], connected: '2026-12-09T10:14:03Z', last_used: '2026-12-14T09:48:51Z' };
const CODE = { id: 'oac_3fz81b', app: 'Claude Code', client_id: 'akoc_51c0e2', scopes: ['agents:read', 'agents:write', 'account:read'], connected: '2026-12-11T16:02:40Z', last_used: '2026-12-14T07:01:12Z' };
const VIEW = { org: { id: 'acme', name: 'Example Co' }, allowed: true, scopes_allowed: ALL, owners: ['owner@example.com'], can_change: false, can_see_all: false, apps: [CLAUDE, CODE] };
const NOT_HERE = w('oauthApps.notAvailable');

describe('aka org apps', () => {
  it('lists your apps with what each can do; --json is the data', async () => {
    route('GET /api/oauth/apps', VIEW);
    const t = await run(['org', 'apps'], ['GET /api/oauth/apps']);
    expect(t.stdout).toContain('AI apps allowed');
    expect(t.stdout).toContain(w('oauthApps.setByOwner'));
    expect(t.stdout).toMatch(/APP\s+CAN\s+CONNECTED\s+LAST USED/);
    expect(t.stdout).toContain('See agents, Change agents, Work your Inbox, Who you are');
    expect(t.stdout).toContain('oac_3fz81b');
    const j = await run(['org', 'apps', '--json'], ['GET /api/oauth/apps']);
    expect(JSON.parse(j.stdout)).toEqual({ allowed: true, scopes_allowed: ALL, apps: [CLAUDE, CODE] });
  });
  it('no apps, and AI apps off (the Owners to ask)', async () => {
    route('GET /api/oauth/apps', { ...VIEW, apps: [] });
    expect((await run(['org', 'apps'], ['GET /api/oauth/apps'])).stdout).toContain(w('oauthApps.none', { address: 'https://agentkube.app/mcp' }));
    route('GET /api/oauth/apps', { ...VIEW, allowed: false, scopes_allowed: [], apps: [] });
    expect((await run(['org', 'apps'], ['GET /api/oauth/apps'])).stdout).toContain(w('oauthApps.offFor', { org: 'Example Co', owners: 'owner@example.com' }));
  });
  it('G-a: the server address is the server\'s own mcp_url (the console shows the same); an older server: the hosted one', async () => {
    route('GET /api/oauth/apps', { ...VIEW, apps: [], mcp_url: 'https://acme.example.test/mcp' });
    const t = await run(['org', 'apps'], ['GET /api/oauth/apps']);
    expect(t.stdout).toContain(w('oauthApps.none', { address: 'https://acme.example.test/mcp' }));
    expect(t.stdout).not.toContain('https://agentkube.app/mcp');
    route('GET /api/oauth/apps', { ...VIEW, apps: [] });
    expect((await run(['org', 'apps'], ['GET /api/oauth/apps'])).stdout).toContain(w('oauthApps.none', { address: 'https://agentkube.app/mcp' }));
  });
  it('--all: everyone\'s for an Owner or Admin; a Builder gets the server\'s refusal (exit 1)', async () => {
    route('GET /api/oauth/apps?all=1', { ...VIEW, all: true, apps: [{ ...CLAUDE, id: 'oac_9wq4tx', email: 'owner@example.com', role: 'owner', role_label: 'Owner' }, { ...CLAUDE, email: 'ana@example.com', role: 'builder', role_label: 'Builder' }] });
    const t = await run(['org', 'apps', '--all'], ['GET /api/oauth/apps?all=1'], { email: 'owner@example.com' });
    expect(t.stdout).toMatch(/PERSON\s+APP/);
    expect(t.stdout).toContain('owner@example.com (you)');
    expect(t.stdout).toContain('ana@example.com · Builder');
    expect(t.stdout).toContain('2 connections · 2 people');
    const refusal = 'Connected apps · All connections · needs an Owner or Admin (you are Builder)';
    route('GET /api/oauth/apps?all=1', { error: refusal }, 403);
    expect((await run(['org', 'apps', '--all'], ['GET /api/oauth/apps?all=1'], { code: 1 })).stderr).toContain(refusal);
  });
  it('an older server without the routes: "not available on this server" (list, revoke, allowed)', async () => {
    expect((await run(['org', 'apps'], ['GET /api/oauth/apps'], { code: 1 })).stderr).toContain(NOT_HERE);
    expect((await run(['org', 'apps', 'revoke', 'Claude', '--yes'], ['GET /api/oauth/apps'], { code: 1 })).stderr).toContain(NOT_HERE);
    expect((await run(['org', 'apps', 'allowed'], ['GET /api/org/ai-apps'], { code: 1 })).stderr).toContain(NOT_HERE);
    expect((await run(['org', 'apps', 'allowed', 'on', '--yes'], ['GET /api/org/ai-apps'], { code: 1 })).stderr).toContain(NOT_HERE);
  });
  it('usage mistakes exit 2 and send nothing', async () => {
    updateConfig({ base, token: 'tok', org: 'acme', email: 'ana@acme.test' }, home);
    for (const argv of [['org', 'apps', 'nope'], ['org', 'apps', 'revoke'], ['org', 'apps', 'allowed', 'maybe'], ['org', 'apps', 'allowed', 'off', '--scopes', 'agents:read'], ['org', 'apps', 'allowed', 'on', '--scopes', 'admin:all']]) {
      seen = [];
      expect(await main(argv, io()), argv.join(' ')).toBe(2);
      expect(seen).toEqual([]);
    }
  });
});

describe('aka org apps revoke', () => {
  it('your own by its name: asks first; no sends nothing; yes revokes', async () => {
    route('GET /api/oauth/apps', VIEW);
    route('DELETE /api/oauth/apps/oac_7k2m9q', { revoked: { id: 'oac_7k2m9q', app: 'Claude', email: 'ana@acme.test' } });
    const no = await run(['org', 'apps', 'revoke', 'claude'], ['GET /api/oauth/apps'], { code: 1, answers: ['n'] });
    expect(no.asked[0]).toContain(w('oauthApps.revokeOwn', { app: 'Claude' }));
    const t = await run(['org', 'apps', 'revoke', 'Claude'], ['GET /api/oauth/apps', 'DELETE /api/oauth/apps/oac_7k2m9q'], { answers: ['y'] });
    expect(t.stdout).toContain(w('oauthApps.revoked', { app: 'Claude' }));
  });
  it('someone else\'s by id (Owner or Admin) with --yes --json', async () => {
    route('GET /api/oauth/apps', { ...VIEW, can_see_all: true, apps: [] });
    route('GET /api/oauth/apps?all=1', { ...VIEW, apps: [{ ...CLAUDE, id: 'oac_0pd6ya', app: 'ChatGPT', email: 'lee@example.com' }] });
    route('DELETE /api/oauth/apps/oac_0pd6ya', { revoked: { id: 'oac_0pd6ya', app: 'ChatGPT', email: 'lee@example.com' } });
    const t = await run(['org', 'apps', 'revoke', 'oac_0pd6ya', '--yes', '--json'], ['GET /api/oauth/apps', 'GET /api/oauth/apps?all=1', 'DELETE /api/oauth/apps/oac_0pd6ya']);
    expect(JSON.parse(t.stdout)).toEqual({ revoked: { id: 'oac_0pd6ya', app: 'ChatGPT', email: 'lee@example.com' } });
  });
  it('a connection that is not yours and you cannot see: not found, nothing sent', async () => {
    route('GET /api/oauth/apps', VIEW);
    const t = await run(['org', 'apps', 'revoke', 'oac_0pd6ya', '--yes'], ['GET /api/oauth/apps'], { code: 1 });
    expect(t.stderr).toContain(w('oauthApps.notFound', { app: 'oac_0pd6ya' }));
  });
});

describe('aka org apps allowed', () => {
  const OFF = { org: { id: 'acme', name: 'Example Co' }, allowed: false, scopes_allowed: [], owners: ['owner@example.com'], can_change: true, connections: 0, people: 0 };
  it('shows the switch; --json', async () => {
    route('GET /api/org/ai-apps', OFF);
    const t = await run(['org', 'apps', 'allowed'], ['GET /api/org/ai-apps']);
    expect(t.stdout).toContain('AI apps allowed');
    expect(t.stdout).toContain(w('oauthApps.offHint', { org: 'Example Co' }));
    // G-b: the apps named as the console names them
    expect(t.stdout).toContain('connect Claude and Claude Code. ChatGPT, Codex and GitHub Copilot coming soon.');
    expect(w('oauthApps.offHint', { org: 'Example Co' })).toContain(words('oauthApps.offHint', 'console', { org: 'Example Co' }));
    expect(JSON.parse((await run(['org', 'apps', 'allowed', '--json'], ['GET /api/org/ai-apps'])).stdout)).toEqual({ allowed: false, scopes_allowed: [] });
  });
  it('an Owner turns it on (asked), with --scopes, and off (asked, with the count removed)', async () => {
    route('GET /api/org/ai-apps', OFF);
    let body: unknown;
    routes['PUT /api/org/ai-apps'] = (b) => { body = b; return { json: { allowed: true, scopes_allowed: ALL } }; };
    const on = await run(['org', 'apps', 'allowed', 'on'], ['GET /api/org/ai-apps', 'PUT /api/org/ai-apps'], { email: 'owner@example.com', answers: ['y'] });
    expect(on.asked[0]).toContain(w('oauthApps.turnOnQuestion', { org: 'Example Co' }));
    expect(body).toEqual({ on: true });
    expect(on.stdout).toContain('AI apps allowed: on · See agents, Change agents, See Inbox, Work your Inbox, Who you are');
    routes['PUT /api/org/ai-apps'] = (b) => { body = b; return { json: { allowed: true, scopes_allowed: ['account:read', 'agents:read'] } }; };
    const j = await run(['org', 'apps', 'allowed', 'on', '--scopes', 'agents:read,account:read', '--yes', '--json'], ['GET /api/org/ai-apps', 'PUT /api/org/ai-apps']);
    expect(body).toEqual({ on: true, scopes: ['agents:read', 'account:read'] });
    expect(JSON.parse(j.stdout)).toEqual({ allowed: true, scopes_allowed: ['account:read', 'agents:read'] });
    route('GET /api/org/ai-apps', { ...OFF, allowed: true, scopes_allowed: ALL, connections: 4, people: 3 });
    routes['PUT /api/org/ai-apps'] = (b) => { body = b; return { json: { allowed: false, scopes_allowed: [], removed: 4, people: 3 } }; };
    const off = await run(['org', 'apps', 'allowed', 'off'], ['GET /api/org/ai-apps', 'PUT /api/org/ai-apps'], { answers: ['y'] });
    expect(off.asked[0]).toContain(w('oauthApps.turnOffQuestion', { org: 'Example Co', connections: '4 connections', people: '3 people' }));
    expect(off.stdout).toContain(w('oauthApps.turnedOff', { removed: '4 connections' }));
    await run(['org', 'apps', 'allowed', 'off'], ['GET /api/org/ai-apps'], { code: 1, answers: ['n'] });
  });
  it('the new scopes: --scopes takes each of them; shown in the console\'s order with their labels', async () => {
    route('GET /api/org/ai-apps', { ...OFF, allowed: true, scopes_allowed: ['account:read', 'agents:read'] });
    let body: unknown;
    const NEW = ['agents:run', 'monitor:read', 'gateways:write', 'org:settings:read'];
    routes['PUT /api/org/ai-apps'] = (b) => { body = b; return { json: { allowed: true, scopes_allowed: ['account:read', 'agents:run', 'inbox:decide', 'monitor:read', 'gateways:write', 'org:settings:read'] } }; };
    const t = await run(['org', 'apps', 'allowed', 'on', '--scopes', [...NEW, 'inbox:decide'].join(','), '--yes'], ['GET /api/org/ai-apps', 'PUT /api/org/ai-apps']);
    expect(body).toEqual({ on: true, scopes: [...NEW, 'inbox:decide'] });
    expect(t.stdout).toContain('AI apps allowed: on · Run your agents (uses model credits), Work your Inbox, Monitor your workspace, Manage your gateways, See organization settings, Who you are');
  });
  it('already so: nothing sent', async () => {
    route('GET /api/org/ai-apps', OFF);
    expect((await run(['org', 'apps', 'allowed', 'off'], ['GET /api/org/ai-apps'])).stdout).toContain(w('oauthApps.alreadyOff'));
  });
  it('an Admin is not asked; the server\'s refusal is printed (exit 1)', async () => {
    route('GET /api/org/ai-apps', { ...OFF, can_change: false });
    const refusal = 'AI apps allowed · only an Owner can change this (you are Admin)';
    route('PUT /api/org/ai-apps', { error: refusal }, 403);
    const t = await run(['org', 'apps', 'allowed', 'on'], ['GET /api/org/ai-apps', 'PUT /api/org/ai-apps'], { code: 1 });
    expect(t.asked).toEqual([]);
    expect(t.stderr).toContain(refusal);
  });
});

describe('aka files save --new (G1): a new file through the same Save', () => {
  const local = () => { const f = path.join(home, 'triage.md'); writeFileSync(f, '---\nname: triage\n---\n# Triage\n'); return f; };
  const P = 'agents/triage/agent.md';
  it('creates it where the editor is on: create-only, the fixed message; --json', async () => {
    route('GET /api/features', { effective: { 'repository.editor': 'on' } });
    let body: unknown;
    routes[`PUT /api/files/${P}`] = (b) => { body = b; return { json: { path: P, mtime: '2026-12-14T10:00:00Z', diagnostics: [] } }; };
    const t = await run(['files', 'save', P, '--file', local(), '--new'], [`GET /api/files/${P}?view=1`, 'GET /api/features', `PUT /api/files/${P}`], { answers: ['y'] });
    expect(t.asked[0]).toContain(w('repository.newAsk', { path: P }));
    expect(body).toEqual({ content: '---\nname: triage\n---\n# Triage\n', message: 'Edited in file view', replace: true, ifAbsent: true });
    expect(t.stdout).toContain(`Created ${P}`);
    const j = await run(['files', 'save', P, '--file', local(), '--new', '--yes', '--json'], [`GET /api/files/${P}?view=1`, 'GET /api/features', `PUT /api/files/${P}`]);
    expect(JSON.parse(j.stdout)).toMatchObject({ path: P });
  });
  it('refuses an existing file, an editor that is off, and a file made meanwhile (409); nothing overwritten', async () => {
    route(`GET /api/files/${P}?view=1`, { path: P, content: 'x', mtime: '' });
    expect((await run(['files', 'save', P, '--file', local(), '--new', '--yes'], [`GET /api/files/${P}?view=1`], { code: 1 })).stderr).toContain(w('repository.newExists', { path: P }));
    delete routes[`GET /api/files/${P}?view=1`];
    route('GET /api/features', { effective: { 'repository.editor': 'off' } });
    expect((await run(['files', 'save', P, '--file', local(), '--new', '--yes'], [`GET /api/files/${P}?view=1`, 'GET /api/features'], { code: 1 })).stderr).toContain(w('repository.newEditorOff'));
    route('GET /api/features', { effective: { 'repository.editor': 'on' } });
    route(`PUT /api/files/${P}`, { error: 'exists', path: P }, 409);
    expect((await run(['files', 'save', P, '--file', local(), '--new', '--yes'], [`GET /api/files/${P}?view=1`, 'GET /api/features', `PUT /api/files/${P}`], { code: 1 })).stderr).toContain(w('repository.newExists', { path: P }));
  });
  it('a role the server refuses: its words, exit 1', async () => {
    route('GET /api/features', { effective: { 'repository.editor': 'on' } });
    route(`PUT /api/files/${P}`, { error: 'forbidden', message: 'Save needs write on Agents (you are Viewer)' }, 403);
    const t = await run(['files', 'save', P, '--file', local(), '--new', '--yes'], [`GET /api/files/${P}?view=1`, 'GET /api/features', `PUT /api/files/${P}`], { code: 1 });
    expect(t.stderr).toContain('Save needs write on Agents');
  });
});

describe('--json on aka inbox approve|changes (J1)', () => {
  it('prints the route\'s answer; without --json the words as before', async () => {
    route('POST /api/inbox/42/decision', { item: { id: '42', state: 'approved' } });
    const j = await run(['inbox', 'approve', '42', 'Looks good', '--json'], ['POST /api/inbox/42/decision']);
    expect(JSON.parse(j.stdout)).toEqual({ item: { id: '42', state: 'approved' } });
    expect(seen[0].body).toEqual({ as: 'ana@acme.test', decision: 'approved', note: 'Looks good' });
    const c = await run(['inbox', 'changes', '42', '--json'], ['POST /api/inbox/42/decision']);
    expect(JSON.parse(c.stdout)).toEqual({ item: { id: '42', state: 'approved' } });
    expect(seen[0].body).toEqual({ as: 'ana@acme.test', decision: 'changes' });
    expect((await run(['inbox', 'approve', '42'], ['POST /api/inbox/42/decision'])).stdout).toContain(w('inbox.approved', { id: '42' }));
  });
});
