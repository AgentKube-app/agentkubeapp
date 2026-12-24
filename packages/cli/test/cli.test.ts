// Command → operation, against a mock of AgentKubeApp's API. Every request is checked for the bearer token and a valid
// CLI signature (the core's checkCliRequest, the connector's scheme).
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkCliRequest, loadOrCreateKey, readConfig, updateConfig } from '@agentkubeapp/core';
import { PassThrough } from 'node:stream';
import { NO_MODEL_MESSAGE, main, playbackLines, printer, type Io } from '../src/cli.js';
import { makeUi } from '../src/ui/index.js';
import { lineReader } from '../src/lines.js';
import { COMMANDS, NOT_AVAILABLE } from '../src/commands.js';

type Reply = { status?: number; json?: unknown; sse?: unknown[] };
type Seen = { method: string; path: string; body: unknown; signed: boolean; bearer: string | undefined };

let server: Server; let base: string; let home: string; let publicKey: string;
let routes: Record<string, (body: unknown, url: URL) => Reply>;
let seen: Seen[];

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-cli-'));
  publicKey = loadOrCreateKey(home).publicKey;
  routes = {}; seen = [];
  server = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d)); req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const apiPath = url.pathname.replace(/^\/console/, '') + url.search;
      const nonces = new Set<string>();
      const signed = checkCliRequest({ headers: (n) => req.headers[n] as string | undefined, method: req.method ?? '', path: apiPath, body: raw, publicKey, seen: (_k, n) => nonces.has(n) }).ok;
      const body = raw ? JSON.parse(raw) : undefined;
      seen.push({ method: req.method ?? '', path: url.pathname.replace(/^\/console/, ''), body, signed, bearer: req.headers.authorization });
      const key = `${req.method} ${url.pathname.replace(/^\/console/, '')}`;
      const h = routes[key];
      const r: Reply = h ? h(body, url) : { status: 404, json: { error: `no route ${key}` } };
      if (r.sse) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const ev of r.sse) res.write(`data: ${JSON.stringify(ev)}\n\n`);
        res.end();
      } else { res.writeHead(r.status ?? 200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r.json ?? {})); }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/console`;
});
afterEach(() => { server.close(); rmSync(home, { recursive: true, force: true }); });

const signIn = () => updateConfig({ base, token: 'tok', org: 'acme', email: 'a@acme.test' }, home);

function io(answers: Array<string | null> = []): Io & { stdout: string; stderr: string; opened: string[]; interrupt?: () => void } {
  const o = {
    stdout: '', stderr: '', opened: [] as string[], interrupt: undefined as undefined | (() => void),
    out: (t: string) => { o.stdout += t; }, err: (t: string) => { o.stderr += t; },
    ask: async () => (answers.length ? answers.shift()! : null),
    open: (u: string) => { o.opened.push(u); },
    onInterrupt: (fn: () => void) => { o.interrupt = fn; return () => { o.interrupt = undefined; }; },
    env: { AGENTKUBEAPP_HOME: home } as NodeJS.ProcessEnv,
  };
  return o;
}
const calls = () => seen.map((s) => `${s.method} ${s.path}`);

/** Capability 29: GET /api/health?view=1 (hosted). */
const HEALTH_VIEW = { ok: true, agents: 1, builder: true, license: { required: false, state: 'not required' }, workspace: 'Acme', connection: { ok: true, label: 'Hosted · all services active' }, mode: 'hosted', version: '0.1.0', update: 'up to date · 0.1.0', licence: 'Not required · hosted by AgentKubeApp' };
/** Capability 26: GET /api/stats/summary (what the console's Monitor draws). */
const MONITOR = {
  view: { tiles: [{ l: 'Conversations', v: '15', d: 'all time' }, { l: 'Model cost', v: '$0.61', d: '30 days · newest 60' }, { l: 'Cost per conversation', v: '$0.101', d: 'Use and scheduled' }, { l: 'Hand-offs', v: '2', d: '1 waiting on team' }, { l: 'Failed checks', v: '1', d: 'test suite · run 12' }],
    bars: [], range: 'Nov 18 to Dec 1', activity: [{ l: 'Test runs', sub: 'test suite', cost: '$0.40', w: '0%' }, { l: 'Public channels', sub: 'widget, hosted page · no cost', cost: '—', w: '0%' }], activityTotal: '$0.61',
    bySource: [{ l: 'Public', s: 'public', n: '4 conv.', cost: '—', w: '0%' }, { l: 'Members', s: 'members', n: '5 conv.', cost: '$0.21', w: '0%' }], testCost: '$0.400' },
  days: [{ day: '2026-11-30', n: 2 }, { day: '2026-12-01', n: 3 }],
  environments: { rows: [{ name: 'dev', where: 'Docker · local', version: '—', conversations: '4', calls: '9', cost: '$0.01' }], note: null },
  caching: { cost: '$0.036', hit: '56%', saved: '$0.012 (25%)', line: 'All model calls $0.036 · cache hit 56% · saved by caching $0.012 (25%)', tokens: [{ l: 'New in', v: '4,956' }, { l: 'Cache read', v: '8,903' }, { l: 'Cache write', v: '2,040' }, { l: 'Out', v: '1,977' }], note: 'saved vs no caching, on total cost' },
  agents: [{ agent: 'faq', label: 'faq', conversations: '6', calls: '5', cache: '63%', cost: '$0.025', saved: '$0.008 (24%)', perConversation: '$0.004' }, { agent: '(builder)', label: 'builder (building)', conversations: '—', calls: '2', cache: '40%', cost: '$0.010', saved: '$0.004 (27%)', perConversation: '—' }],
  byAgent: [], byEnvironment: [], totals: { conversations: 15, cost: 0.61, calls: 9 }, window: { days: 30, since: '2026-11-01T00:00:00.000Z', costLimit: 60 },
};
/** Capability 23: GET /api/environments?view=1 as the server answers it (a control plane with dev and prod). */
const DEF = (name: string, target: string, tags: Record<string, string> = {}) => ({ org: 'acme', name, tags, target, components: ['runtime'], urls: {}, created: '', by: '', updated: '', runtimes: [] });
const ALLOW = { allowed: true, title: '+ Define environment' };
const ENV_VIEW = {
  current: 'local', environments: [], scope: 'organization',
  defined: { environments: [DEF('dev', 'appservice', { region: 'East US' }), DEF('prod', 'cloudrun', { tier: 'prod' })], unassigned: [] }, names: ['dev', 'prod'],
  rows: [{ name: 'dev', where: 'Azure East US', version: 'v1.4', conn: 'connected', target: 'appservice', components: ['runtime'], implicit: false, branchless: true }, { name: 'prod', where: 'Google Cloud Run', version: '—', conn: 'waiting', target: 'cloudrun', components: ['runtime', 'memory'], implicit: false, branchless: true }],
  choices: { local: ['local'], cloud: ['dev', 'prod'] }, prod: ['prod'],
  can: { define: ALLOW, defineProd: ALLOW, deploy: { allowed: true, reason: '' }, deployProd: { allowed: true, reason: '' } },
};

describe('signed calls', () => {
  it('every API call carries the bearer token and a valid signature', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ json: [{ name: 'faq', type: 'prompt', description: 'Answers' }] });
    const t = io();
    expect(await main(['agents'], t)).toBe(0);
    expect(t.stdout).toContain('faq');
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ signed: true, bearer: 'Bearer tok' });
  });

  it('a command that needs a token says so and calls nothing', async () => {
    const t = io();
    expect(await main(['agents'], t)).toBe(2);
    expect(t.stderr).toContain('aka login');
    expect(seen).toHaveLength(0);
  });

  it('a 401 tells the person to sign in again', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ status: 401, json: { error: 'token revoked' } });
    const t = io();
    expect(await main(['agents'], t)).toBe(1);
    expect(t.stderr).toContain('aka login');
  });

  it('a 409 {setup} (workspace not set up yet) prints the server\'s message and the setup address it sent', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ status: 409, json: { error: 'your organization is not set up yet', setup: '/welcome' } });
    const t = io();
    expect(await main(['agents', '--plain'], t)).toBe(1);
    expect(t.stderr).toContain('your organization is not set up yet');
    expect(t.stderr).toContain(`${new URL(base).origin}/welcome`);
    expect(t.stderr).not.toContain('Error 409');
    // an address on another host: the refusal alone, as before
    routes['GET /api/agents'] = () => ({ status: 409, json: { error: 'busy', setup: '//evil.test/x' } });
    const u = io();
    expect(await main(['agents', '--plain'], u)).toBe(1);
    expect(u.stderr).toContain('busy');
    expect(u.stderr).not.toContain('evil.test');
  });
});

describe('sign-in commands', () => {
  it('login: the browser at /signin, the token saved; logout revokes and forgets it', async () => {
    routes['POST /api/cli/token'] = (b) => ({ json: { token: 'tok-new', org: 'acme', email: 'a@acme.test', got: b } });
    const t = io();
    t.open = async (u: string) => { t.opened.push(u); const q = new URL(u).searchParams; await fetch(`http://127.0.0.1:${q.get('cli')}/callback?code=c-1&state=${q.get('state')}`); };
    expect(await main(['login', '--base', base], t)).toBe(0);
    expect(new URL(t.opened[0]).pathname).toBe('/console/signin');
    expect(seen[0].body).toMatchObject({ code: 'c-1', publicKey });
    expect(readConfig(home)).toMatchObject({ token: 'tok-new', org: 'acme', email: 'a@acme.test', base });

    routes['DELETE /api/cli/token'] = () => ({ json: { ok: true } });
    const t2 = io();
    expect(await main(['logout'], t2)).toBe(0);
    expect(seen[1]).toMatchObject({ method: 'DELETE', path: '/api/cli/token', signed: true, bearer: 'Bearer tok-new' });
    expect(readConfig(home).token).toBeUndefined();
  });

  it('signup opens /signup', async () => {
    routes['POST /api/cli/token'] = () => ({ json: { token: 't', org: 'o', email: 'e@x.test' } });
    const t = io();
    t.open = async (u: string) => { t.opened.push(u); const q = new URL(u).searchParams; await fetch(`http://127.0.0.1:${q.get('cli')}/callback?code=c&state=${q.get('state')}`); };
    expect(await main(['signup', '--base', base], t)).toBe(0);
    expect(new URL(t.opened[0]).pathname).toBe('/console/signup');
  });

  it('times out with the approval hint', async () => {
    const t = io(); t.signinTimeoutMs = 30;
    expect(await main(['login', '--base', base], t)).toBe(1);
    expect(t.stderr).toContain('aka login');
  });
});

describe('command → operation', () => {
  const cases: Array<{ argv: string[]; routes: Record<string, Reply>; expect: string[]; body?: Record<string, unknown> }> = [
    { argv: ['project', 'new', 'Support', 'desk', '--agent', 'helper'], routes: { 'POST /api/projects': { status: 201, json: { project: { slug: 'support-desk' }, files: ['projects/support-desk/project.yaml'] } } }, expect: ['POST /api/projects'], body: { name: 'Support desk', type: 'steps', agent: 'helper', agentFile: false, start: 'empty' } },
    { argv: ['project', 'support-desk'], routes: { 'GET /api/projects/support-desk': { json: { project: { slug: 'support-desk' } } } }, expect: ['GET /api/projects/support-desk'] },
    // capability 23: the server's environments view (the console's), one call
    { argv: ['env'], routes: { 'GET /api/environments': { json: ENV_VIEW } }, expect: ['GET /api/environments'] },
    { argv: ['env', 'prod'], routes: { 'GET /api/environments': { json: ENV_VIEW } }, expect: ['GET /api/environments'] },
    { argv: ['inbox'], routes: { 'GET /api/inbox': { json: { items: [{ id: 'i1', state: 'todo', agent: 'faq', team: 'support' }] } } }, expect: ['GET /api/inbox'] },
    { argv: ['inbox', 'pick', 'i1'], routes: { 'POST /api/inbox/i1/pick': { json: { item: {} } } }, expect: ['POST /api/inbox/i1/pick'], body: { as: 'a@acme.test' } },
    { argv: ['inbox', 'approve', 'i1', 'looks', 'good'], routes: { 'POST /api/inbox/i1/decision': { json: { item: {} } } }, expect: ['POST /api/inbox/i1/decision'], body: { as: 'a@acme.test', decision: 'approved', note: 'looks good' } },
    { argv: ['inbox', 'changes', 'i1', 'fix', 'the', 'price'], routes: { 'POST /api/inbox/i1/decision': { json: { item: {} } } }, expect: ['POST /api/inbox/i1/decision'], body: { as: 'a@acme.test', decision: 'changes', note: 'fix the price' } },
    // capability 19: one schedule, as the console's row: the id given, or the agent's only one
    { argv: ['agent', 'faq', 'schedules', 'pause', 's2'], routes: { 'GET /api/agents': { json: [{ name: 'faq' }] }, 'GET /api/agents/faq/schedules': { json: { agent: 'faq', schedules: [{ id: 's1' }, { id: 's2' }], can: { pause: { allowed: true, title: 'Pause' }, resume: { allowed: true, title: 'Resume' } } } }, 'POST /api/agents/faq/schedules/s2/pause': { json: { ok: true, paused: true, id: 's2', changed: true, message: 'Paused s2 of faq.' } } }, expect: ['GET /api/agents', 'GET /api/agents/faq/schedules', 'POST /api/agents/faq/schedules/s2/pause'] },
    { argv: ['agent', 'faq', 'schedules', 'resume'], routes: { 'GET /api/agents': { json: [{ name: 'faq' }] }, 'GET /api/agents/faq/schedules': { json: { agent: 'faq', schedules: [{ id: 's1' }], can: { pause: { allowed: true, title: 'Pause' }, resume: { allowed: true, title: 'Resume' } } } }, 'POST /api/agents/faq/schedules/s1/resume': { json: { ok: true, paused: false, id: 's1', changed: true, message: 'Resumed s1 of faq.' } } }, expect: ['GET /api/agents', 'GET /api/agents/faq/schedules', 'POST /api/agents/faq/schedules/s1/resume'] },
    { argv: ['knowledge', 'refresh', 'Help site'], routes: { 'GET /api/knowledge': { json: { sources: [{ id: 'k1', name: 'Help site' }] } }, 'POST /api/knowledge/sources/k1/index': { json: { job: { id: 'j1' } } } }, expect: ['GET /api/knowledge', 'POST /api/knowledge/sources/k1/index'] },
    // capability 29: the connection, version and licence lines first (GET /api/health?view=1)
    { argv: ['status'], routes: { 'GET /api/health': { json: HEALTH_VIEW }, 'GET /api/projects': { json: { projects: [{ slug: 'default' }] } }, 'GET /api/agents': { json: [{ name: 'faq' }] }, 'GET /api/environments': { json: ENV_VIEW }, 'GET /api/inbox': { json: { items: [{ state: 'todo' }, { state: 'done' }] } } }, expect: ['GET /api/health', 'GET /api/projects', 'GET /api/agents', 'GET /api/environments', 'GET /api/inbox'] },
    // capability 26: Monitor in one call
    // 2-3a: and the Installed list's new-advisory alert (as the console's Monitor shows it)
    { argv: ['monitor'], routes: { 'GET /api/stats/summary': { json: MONITOR }, 'GET /api/connector/packages': { json: { rows: [], audit: [] } } }, expect: ['GET /api/stats/summary', 'GET /api/connector/packages'] },
  ];
  for (const c of cases) {
    it(`aka ${c.argv.join(' ')} → ${c.expect.join(', ')}`, async () => {
      signIn();
      for (const [k, r] of Object.entries(c.routes)) routes[k] = () => r;
      const t = io();
      expect(await main(c.argv, t), t.stderr).toBe(0);
      expect(calls()).toEqual(c.expect);
      expect(seen.every((s) => s.signed && s.bearer === 'Bearer tok')).toBe(true);
      if (c.body) expect(seen[seen.length - 1].body).toEqual(c.body);
    });
  }

  it('inbox asks as the signed-in person', async () => {
    signIn();
    let as: string | null = null;
    routes['GET /api/inbox'] = (_b, url) => { as = url.searchParams.get('as'); return { json: { items: [] } }; };
    await main(['inbox'], io());
    expect(as).toBe('a@acme.test');
  });

  it('connect opens Channels in the browser and calls no API (only its feature telemetry event)', async () => {
    signIn();
    const t = io();
    expect(await main(['connect', 'slack'], t)).toBe(0);
    expect(t.opened).toEqual([`${base}/settings/channels`]);
    expect(seen.map((s) => `${s.method} ${s.path}`)).toEqual(['POST /api/telemetry']);
    expect(JSON.stringify(seen[0].body)).not.toContain('slack');
    // capability 24: any vendor Channels offers, by its id or its name
    for (const w of ['teams', 'Telegram', 'google-chat', 'Zoom Team Chat']) { const x = io(); expect(await main(['connect', w], x), w).toBe(0); expect(x.stdout).toContain(`to connect ${w}.`); }
  });

  it('capability 24: connect <unknown> refuses with the vendors Channels offers, opens nothing, calls nothing', async () => {
    signIn();
    const t = io();
    expect(await main(['connect', 'nope'], t)).toBe(2);
    expect(t.stderr).toContain('No channel called "nope". Channels offers: Slack, Microsoft Teams, WhatsApp, SMS, Voice, Email, Extensions, Google Chat, Zoom Team Chat, Telegram, VS Code extension, Google Workspace add-on.');
    expect(t.opened).toEqual([]);
    expect(seen).toHaveLength(0);
  });

  it('capability 23: env prints the console\'s rows; env <name> one; env define on a target, refused first for a person who may not', async () => {
    signIn();
    routes['GET /api/environments'] = () => ({ json: ENV_VIEW });
    const t = io();
    expect(await main(['env'], t)).toBe(0);
    // R7: the PROTECTED column before CONNECTION (a narrow terminal puts the connection on the next line)
    expect(t.stdout).toMatch(/dev +Azure East US +v1\.4 +no\s+● connected/);
    expect(t.stdout).toMatch(/prod +Google Cloud Run +— +yes\s+○ waiting/);
    const one = io();
    expect(await main(['env', 'prod'], one)).toBe(0);
    expect(one.stdout).toContain('Target and region');
    expect(one.stdout).toContain('runtime, memory');
    const none = io();
    expect(await main(['env', 'nope'], none)).toBe(2);
    expect(none.stderr).toContain('No environment named nope.');
    routes['GET /api/deploy/targets'] = () => ({ json: [{ id: 'docker', name: 'Docker', note: '', status: 'ready' }, { id: 'cloudrun', name: 'Google Cloud Run', note: '', status: 'ready' }] });
    routes['PUT /api/org/environments/staging-eu'] = () => ({ json: { name: 'staging-eu' } });
    seen = [];
    const d = io();
    expect(await main(['env', 'define', 'Staging EU', '--target', 'cloudrun'], d), d.stderr).toBe(0);
    expect(d.stdout).toContain('Defined staging-eu');
    expect(seen.find((s) => s.method === 'PUT')).toMatchObject({ path: '/api/org/environments/staging-eu', body: { target: 'cloudrun', components: ['runtime'] } });
    const bad = io();
    expect(await main(['env', 'define', 'x', '--target', 'nope'], bad)).toBe(2);
    expect(bad.stderr).toContain('No deploy target called "nope". Targets: docker, cloudrun.');
    routes['GET /api/environments'] = () => ({ json: { ...ENV_VIEW, can: { ...ENV_VIEW.can, define: { allowed: false, title: '+ Define environment · needs write on Deploy (you are Viewer)' } } } });
    seen = [];
    const v = io();
    expect(await main(['env', 'define', 'qa'], v)).toBe(1);
    expect(v.stderr).toContain('+ Define environment · needs write on Deploy (you are Viewer)');
    expect(seen.some((s) => s.method === 'PUT')).toBe(false);
  });

  it('capability 23: deploy renders and saves the deploy files and prints the command (never DB URLs, never a deploy)', async () => {
    signIn();
    const cwd = mkdtempSync(path.join(tmpdir(), 'aka-deploy-'));
    routes['GET /api/environments'] = () => ({ json: ENV_VIEW });
    routes['GET /api/deploy/targets'] = () => ({ json: [{ id: 'docker', name: 'Docker', note: '', status: 'ready' }, { id: 'cloudrun', name: 'Google Cloud Run', note: '', status: 'ready' }] });
    routes['GET /api/deploy/latest'] = () => ({ json: { version: '1.4' } });
    routes['GET /api/agents'] = () => ({ json: [{ name: 'faq' }] });
    let query = '';
    routes['GET /api/deploy/cloudrun'] = (_b, url) => { query = url.search; return { json: { target: { id: 'cloudrun' }, components: ['runtime', 'memory'], files: [{ name: 'service.yaml', content: 'image: agentkubeapp/gateway:1.4\n' }, { name: 'memory-init.sh', content: '#!/bin/sh\n' }], commands: ['gcloud run services replace service.yaml'], steps: ['Run it.'], envKeys: [] } }; };
    const t = io(); t.cwd = cwd;
    expect(await main(['agent', 'faq', 'deploy', 'prod'], t), t.stderr).toBe(0);
    expect(new URLSearchParams(query).toString()).toBe('port=4000&components=runtime%2Cmemory&environment=prod');
    expect(query).not.toMatch(/databaseUrl|image=/i);
    expect(t.stdout).toContain('gcloud run services replace service.yaml');
    expect(t.stdout).toContain('Deploy to Google · prod · files saved');
    const { readFileSync } = await import('node:fs');
    expect(readFileSync(path.join(cwd, 'out', 'deploy-cloudrun-prod', 'service.yaml'), 'utf8')).toBe('image: agentkubeapp/gateway:1.4\n');
    // a production cloud deploy needs the production role: refused first, with the button's label, nothing rendered
    routes['GET /api/environments'] = () => ({ json: { ...ENV_VIEW, can: { ...ENV_VIEW.can, deployProd: { allowed: false, reason: 'needs write on Deploy in production (you are Developer)' } } } });
    seen = [];
    const p = io(); p.cwd = cwd;
    expect(await main(['agent', 'faq', 'deploy', 'prod'], p)).toBe(1);
    expect(p.stderr).toContain('Deploy to Google · prod · needs write on Deploy in production (you are Developer)');
    expect(seen.some((s) => s.path.startsWith('/api/deploy/cloudrun'))).toBe(false);
    // the environment a target offers; an unknown agent
    const env = io(); env.cwd = cwd;
    expect(await main(['agent', 'faq', 'deploy', 'qa9'], env)).toBe(2);
    expect(env.stderr).toContain('qa9 is not an environment Docker offers. Env: local.');
    const ag = io(); ag.cwd = cwd;
    expect(await main(['agent', 'ghost', 'deploy', 'local'], ag)).toBe(1);
    expect(ag.stderr).toContain('No agent called "ghost"');
    rmSync(cwd, { recursive: true, force: true });
  });

  it('capability 24: golive prints the console\'s cards for an agent and environment (the snippet as the server gives it)', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ json: [{ name: 'faq' }, { name: 'intake' }] });
    routes['GET /api/environments'] = () => ({ json: ENV_VIEW });
    routes['GET /api/agents/faq/schedules'] = () => ({ json: { agent: 'faq', schedules: [{ id: 's1', every: 'day at 07:00', say: 'remind them', paused: false }], can: {} } });
    let asked = '';
    routes['GET /api/golive'] = (_b, url) => { asked = url.search; return { json: { project: 'default', scope: 'organization', environments: [], channels: [], ignored: [], reachability: { mode: 'cloud', reachable: true }, environmentNames: ['dev', 'prod'], agents: [{ agent: 'faq', state: 'Live', sessions: 2, stateText: 'Live · 2 conversations', base: 'https://c.test', inline: '<div id="agentkube-chat" style="height:520px"></div>\n<script src="https://c.test/w.js" data-agent="faq" data-inline="#agentkube-chat"></script>', link: 'https://c.test/chat/faq', snippet: 'S0', environments: { dev: { base: 'https://dev', snippet: 'S-dev' }, prod: { base: 'https://prod', snippet: 'S-prod' } }, keyLabel: null }] } }; };
    const t = io();
    expect(await main(['golive'], t), t.stderr).toBe(0);
    expect(new URLSearchParams(asked).get('agent')).toBe('faq');
    expect(new URLSearchParams(asked).get('origin')).toBe(new URL(base).origin);
    for (const s of ['Website widget', '0 of 2 environments published', '▸ dev', 'no gateway tagged dev', 'no gateway tagged prod', 'Not published · no golive/dev.yaml yet', 'Embed snippet · dev', 'S-dev', 'Hosted chat page', 'https://dev/chat/faq', 'On. Visitors here are tagged Public.', 'Coming soon', 'Routing by tag', 'Promote an agent', 'aka golive publish dev --agent faq']) expect(t.stdout, s).toContain(s);
    // the Schedule card is gone (schedules are on the agent's Steps): not printed, not read
    expect(t.stdout).not.toContain('Schedule');
    expect(t.stdout).not.toContain('Intranet widget');
    expect(calls().some((x) => x.endsWith('/schedules'))).toBe(false);
    const dev = io();
    expect(await main(['agent', 'faq', 'golive', '--env', 'prod'], dev)).toBe(0);
    expect(dev.stdout).toContain('S-prod');
    expect(dev.stdout).toContain('▸ prod');
    const bad = io();
    expect(await main(['agent', 'faq', 'golive', '--env', 'nope'], bad)).toBe(2);
    expect(bad.stderr).toContain('No environment named nope. Environments: dev, prod.');
    const ghost = io();
    expect(await main(['agent', 'ghost', 'golive'], ghost)).toBe(1);
  });

  it('step 2 (S2-73): golive shows the selected environment\'s switches as the console\'s cards: "Off · golive/<env>.yaml"', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ json: [{ name: 'faq' }] });
    routes['GET /api/environments'] = () => ({ json: ENV_VIEW });
    routes['GET /api/agents/faq/schedules'] = () => ({ json: { agent: 'faq', schedules: [], can: {} } });
    const agentView = { agent: 'faq', state: 'Live', sessions: 2, stateText: 'Live · 2 conversations', base: 'https://c.test', inline: 'INLINE', link: 'https://c.test/chat/faq', snippet: 'S0', environments: { dev: { base: 'https://dev', snippet: 'S-dev' }, prod: { base: 'https://prod', snippet: 'S-prod' } }, keyLabel: null };
    const switches = { dev: { widget: true, hostedPage: true, path: null }, prod: { widget: false, hostedPage: false, path: 'projects/p/golive/prod.yaml' }, local: { widget: true, hostedPage: true, path: null } };
    routes['GET /api/golive'] = () => ({ json: { project: 'default', scope: 'organization', environments: [], channels: [], ignored: [], reachability: { mode: 'cloud', reachable: true }, environmentNames: ['dev', 'prod'], currentEnvironment: 'local', switches, agents: [agentView] } });
    const off = io();
    expect(await main(['agent', 'faq', 'golive', '--env', 'prod'], off), off.stderr).toBe(0);
    expect(off.stdout).toMatch(/prod +no gateway tagged prod +Not published · widget: off in golive\/prod\.yaml/);
    expect(off.stdout).toMatch(/Hosted chat page +off \(Off · golive\/prod\.yaml\)/);
    expect(off.stdout).not.toContain('Live · 2 conversations');
    expect(off.stdout).not.toContain('Always on today');
    const on = io();
    expect(await main(['agent', 'faq', 'golive', '--env', 'dev'], on)).toBe(0);
    expect(on.stdout).toContain('Embed snippet · dev');
    expect(on.stdout).toContain('on (Always on today)');
    expect(on.stdout).toContain('On. Visitors here are tagged Public.');
    const j = io();
    expect(await main(['agent', 'faq', 'golive', '--env', 'prod', '--json'], j)).toBe(0);
    expect(JSON.parse(j.stdout).switches).toEqual(switches.prod);
  });

  it('golive: the rows come from the gateway tags (as the console); none tagged and none defined: today\'s single row and the hint', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ json: [{ name: 'faq' }] });
    routes['GET /api/environments'] = () => ({ json: { ...ENV_VIEW, defined: null, definedError: 'not here', names: null } });
    const agentView = { agent: 'faq', state: 'Live', sessions: 2, stateText: 'Live · 2 conversations', base: 'https://c.test', inline: 'INLINE', link: 'https://c.test/chat/faq', snippet: '<script src="https://c.test/w.js" data-agent="faq" data-org="acme"></script>', environments: {}, keyLabel: null };
    routes['GET /api/golive'] = () => ({ json: { project: 'default', scope: 'organization', environments: [{ name: 'dev', golive: { path: 'golive/dev.yaml', widget: true, hostedPage: true, agents: ['faq'] } }], channels: [], ignored: [], reachability: { mode: 'cloud', reachable: true }, environmentNames: [], agents: [agentView] } });
    // none tagged: the single row, with the hint
    const one = io();
    expect(await main(['golive'], one), one.stderr).toBe(0);
    for (const s of ['Intranet widget', 'Live · 2 conversations', 'https://c.test/chat/faq', 'Tag a gateway with environment: <name> in Settings › Execution & Gateway to get one row per environment.']) expect(one.stdout, s).toContain(s);
    expect(one.stdout).not.toContain('Website widget');
    // e2e-gw tagged environment: dev → a dev row, published (its golive/dev.yaml), with its gateway
    routes['GET /api/connector'] = () => ({ json: { available: true, connectors: [{ id: 'e2e-gw', label: 'e2e-gw', state: 'online', version: 'v1', created: '', lastSeen: '' }] } });
    routes['GET /api/files/gateways.yaml'] = () => ({ json: { path: 'gateways.yaml', mtime: '', content: 'gateways:\n  e2e-gw:\n    tags:\n      environment: dev\n' } });
    const t = io();
    expect(await main(['golive'], t), t.stderr).toBe(0);
    expect(t.stdout).toContain('1 of 1 environment published');
    expect(t.stdout).toMatch(/▸ dev +e2e-gw +Published · widget on · hosted page on/);
    expect(t.stdout).toContain('src="https://c.test/w.js" data-agent="faq" data-org="acme"');
    const j = io();
    expect(await main(['golive', '--json'], j)).toBe(0);
    expect(JSON.parse(j.stdout).environments).toEqual([{ name: 'dev', gateway: 'e2e-gw', approval: false, published: true, state: 'Published · widget on · hosted page on', file: 'golive/dev.yaml' }]);
  });

  it('golive publish | unpublish <env>: the project\'s golive/<env>.yaml through the files route, as the console\'s Publish / Update / Unpublish', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ json: [{ name: 'faq' }, { name: 'intake' }] });
    routes['GET /api/environments'] = () => ({ json: ENV_VIEW });
    routes['GET /api/golive'] = () => ({ json: { project: 'cli-a', scope: 'project', environments: [], channels: [], ignored: [], reachability: { mode: 'cloud', reachable: true }, environmentNames: ['dev', 'prod'], agents: [] } });
    const files: Record<string, string> = {};
    const puts: Array<{ path: string; content: string; message: string }> = [];
    for (const env of ['dev', 'prod']) {
      const p = `/api/files/projects/cli-a/golive/${env}.yaml`;
      routes[`GET ${p}`] = () => (files[env] === undefined ? { status: 404, json: { error: 'not found' } } : { json: { path: p, content: files[env], mtime: '' } });
      routes[`PUT ${p}`] = (b) => { const x = b as { content: string; message: string }; files[env] = x.content; puts.push({ path: p, ...x }); return { json: { path: p, mtime: '', diagnostics: [] } }; };
    }
    // Publish: the file is made, widget on, the agent
    const pub = io();
    expect(await main(['golive', 'publish', 'dev', '--agent', 'faq'], pub), pub.stderr).toBe(0);
    expect(files.dev).toBe('# what cli-a has live in dev (read by the dev runtime)\nwidget: on\nhosted_page: on\nagents: [faq]\n');
    expect(puts[0]!.message).toBe('Go live: publish dev');
    expect(pub.stdout).toContain('Published in dev');
    expect(pub.stdout).toContain('projects/cli-a/golive/dev.yaml');
    // Update: the hosted page off, the agent kept
    const upd = io();
    expect(await main(['golive', 'publish', 'dev', '--hosted-page', 'off', '--json'], upd), upd.stderr).toBe(0);
    expect(JSON.parse(upd.stdout)).toMatchObject({ environment: 'dev', published: true, settings: { widget: true, hostedPage: false, agents: ['faq'] } });
    expect(puts[1]!.message).toBe('Go live: update dev');
    // Unpublish: both off, the file stays; again: nothing to do, nothing written
    const un = io();
    expect(await main(['golive', 'unpublish', 'dev'], un), un.stderr).toBe(0);
    expect(files.dev).toBe('# what cli-a has live in dev (read by the dev runtime)\nwidget: off\nhosted_page: off\nagents: [faq]\n');
    const again = io();
    expect(await main(['golive', 'unpublish', 'dev'], again)).toBe(0);
    expect(again.stdout).toContain('Not published');
    expect(puts).toHaveLength(3);
    // an environment that is not defined, an agent that is not there, a bad switch
    const bad = io();
    expect(await main(['golive', 'publish', 'qa'], bad)).toBe(2);
    expect(bad.stderr).toContain('No environment named qa. Environments: dev, prod.');
    const ghost = io();
    expect(await main(['golive', 'publish', 'dev', '--agent', 'ghost'], ghost)).toBe(1);
    const sw = io();
    expect(await main(['golive', 'publish', 'dev', '--hosted-page', 'maybe'], sw)).toBe(2);
    // the old form stays refused with the new one
    const old = io();
    expect(await main(['golive', 'faq'], old)).toBe(2);
    expect(old.stderr).toContain('aka agent faq golive');
    expect(puts).toHaveLength(3);
  });

  it('golive publish: an environment whose gateway is tagged approval: yes is not published (Request approval is coming soon)', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ json: [{ name: 'faq' }] });
    routes['GET /api/environments'] = () => ({ json: ENV_VIEW });
    routes['GET /api/golive'] = () => ({ json: { project: 'default', scope: 'organization', environments: [], channels: [], ignored: [], reachability: { mode: 'cloud', reachable: true }, environmentNames: ['dev', 'prod'], agents: [] } });
    routes['GET /api/connector'] = () => ({ json: { available: true, connectors: [{ id: 'gw-prod', label: 'h', state: 'online', version: 'v1', created: '', lastSeen: '' }] } });
    routes['GET /api/files/gateways.yaml'] = () => ({ json: { path: 'gateways.yaml', mtime: '', content: 'gateways:\n  gw-prod:\n    name: prod-gw\n    tags:\n      environment: prod\n      approval: yes\n' } });
    let wrote = false;
    routes['PUT /api/files/golive/prod.yaml'] = () => { wrote = true; return { json: {} }; };
    routes['PUT /api/files/golive/dev.yaml'] = () => { wrote = true; return { json: { path: 'golive/dev.yaml', mtime: '', diagnostics: [] } }; };
    const t = io();
    expect(await main(['golive', 'publish', 'prod'], t)).toBe(1);
    expect(t.stderr).toContain('Request approval: coming soon');
    expect(t.stderr).toContain('prod-gw');
    expect(wrote).toBe(false);
    // dev's gateway asks for none: published (the default project's golive/dev.yaml)
    const d = io();
    expect(await main(['golive', 'publish', 'dev'], d), d.stderr).toBe(0);
    expect(wrote).toBe(true);
  });

  it('step 2 (S2-75, S2-78): deploy prints the server\'s "turned off"; env define names a production environment\'s refusal as the server does', async () => {
    signIn();
    routes['GET /api/environments'] = () => ({ json: ENV_VIEW });
    routes['GET /api/agents'] = () => ({ json: [{ name: 'faq' }] });
    routes['GET /api/deploy/latest'] = () => ({ json: { version: '1.4' } });
    routes['GET /api/deploy/targets'] = () => ({ status: 403, json: { error: 'Deploy · turned off here', message: 'Deploy · turned off here', off: 'deploy' } });
    const d = io();
    expect(await main(['agent', 'faq', 'deploy', 'local'], d)).toBe(1);
    expect(d.stderr).toContain('Deploy · turned off here');
    routes['GET /api/deploy/targets'] = () => ({ json: [{ id: 'docker', name: 'Docker', note: '', status: 'ready' }] });
    routes['GET /api/environments'] = () => ({ json: { ...ENV_VIEW, can: { ...ENV_VIEW.can, define: { allowed: false, title: '+ Define environment · needs write on Deploy (you are Viewer)' }, defineProd: { allowed: false, title: '+ Define environment · needs write on Deploy in production (you are Viewer)' } } } });
    seen = [];
    const p = io();
    expect(await main(['env', 'define', 'prod-eu'], p)).toBe(1);
    expect(p.stderr).toContain('+ Define environment · needs write on Deploy in production (you are Viewer)');
    const q = io();
    expect(await main(['env', 'define', 'qa'], q)).toBe(1);
    expect(q.stderr).toContain('+ Define environment · needs write on Deploy (you are Viewer)');
    expect(q.stderr).not.toContain('in production');
    expect(seen.some((s) => s.method === 'PUT')).toBe(false);
  });

  // capability 23: `aka deploy` renders and saves the deploy files now; promote and rollback stay not available yet
  const notYet = [['agent', 'faq', 'promote', 'prod'], ['agent', 'faq', 'rollback', 'prod'], ['notify', 'support', 'hi'], ['project', 'p', 'requirements', 'approve']];
  for (const argv of notYet) {
    it(`aka ${argv.join(' ')} → not available yet (exit 2, stderr), no call`, async () => {
      signIn();
      const t = io();
      expect(await main(argv, t)).toBe(2);
      expect(t.stderr).toContain(NOT_AVAILABLE);
      expect(seen).toHaveLength(0);
    });
  }

  it('--version prints the version alone (the package version), exit 0, no header; help names the option', async () => {
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    const t = io();
    expect(await main(['--version'], t)).toBe(0);
    expect(t.stdout).toBe(`${version}\n`);
    const h = io();
    await main(['help'], h);
    expect(h.stdout).toContain('--version');
  });

  it('help lists every command and marks the ones not available yet', async () => {
    const t = io();
    expect(await main(['help'], t)).toBe(0);
    // The grouped list (§4.3) names the commands; `aka help <command>` gives each one's usage.
    for (const n of ['signup', 'login', 'logout', 'status', 'connect models', 'connect <service>', 'project new <name>', 'project <name>', 'agents', 'agent new <name>', 'agent <name> edit', 'agent <name> chat', 'agent <name> run "…"', 'inbox', 'inbox pick <id>', 'inbox approve <id>', 'inbox changes <id>', 'notify', 'knowledge', 'agent <name> schedules pause|resume', 'agent <name> test', 'env', 'agent <name> deploy <env>', 'agent <name> promote <env>', 'agent <name> rollback <env>', 'audit']) expect(t.stdout).toContain(n);
    expect(t.stdout).toContain(`Marked "${NOT_AVAILABLE}" in the list: `);
    for (const c of COMMANDS) {
      const h = io();
      expect(await main(['help', ...c.name.split(' ')], h)).toBe(0);
      expect(h.stdout).toContain(c.usage);
      if (c.operation === null) expect(h.stdout).toContain(NOT_AVAILABLE);
    }
    expect(COMMANDS.filter((c) => c.operation === null).map((c) => c.name).sort()).toEqual(['notify', 'project requirements approve', 'promote', 'rollback'].sort());
  });
});

describe('agent chat and run', () => {
  it('run: a session, the message, the streamed answer and files; an approval answered y', async () => {
    signIn();
    routes['POST /api/sessions'] = () => ({ status: 201, json: { id: 's1' } });
    routes['POST /api/sessions/s1/messages'] = () => ({ sse: [{ type: 'message_start' }, { type: 'text', delta: 'Let me ' }, { type: 'approval_needed', approval: { id: 'ap1', kind: 'tool', step: 1, items: [{ skill: 'send_email', args: { to: 'x' } }] } }, { type: 'done' }] });
    routes['POST /api/sessions/s1/approval'] = () => ({ sse: [{ type: 'text', delta: 'sent it.' }, { type: 'files', files: [{ name: 'receipt.pdf' }] }, { type: 'done' }] });
    const t = io(['y']);
    expect(await main(['agent', 'faq', 'run', 'email', 'Bob'], t)).toBe(0);
    expect(calls()).toEqual(['POST /api/sessions', 'POST /api/sessions/s1/messages', 'POST /api/sessions/s1/approval']);
    expect(seen[0].body).toEqual({ agent: 'faq', source: 'use', channel: 'cli' });
    expect(seen[1].body).toEqual({ text: 'email Bob' });
    expect(seen[2].body).toEqual({ id: 'ap1', approve: true });
    expect(t.stdout).toContain('Let me ');
    expect(t.stdout).toContain('sent it.');
    expect(t.stdout).toContain('receipt.pdf');
    expect(seen.every((s) => s.signed)).toBe(true);
  });

  it('run --file reads the agent type from the local file', async () => {
    signIn();
    const file = path.join(home, 'faq.md');
    writeFileSync(file, '---\nname: faq\ndescription: Answers\nengine: aka\n---\nYou answer.\n');
    routes['POST /api/sessions'] = () => ({ json: { id: 's1' } });
    routes['POST /api/sessions/s1/messages'] = () => ({ sse: [{ type: 'text', delta: 'ok' }, { type: 'done' }] });
    const t = io();
    expect(await main(['agent', 'faq', 'run', 'hi', '--file', file], t)).toBe(0);
    expect(t.stdout).toContain('Agent type: aka');
  });

  it('chat: messages until an empty line; an approval answered n; Ctrl-C posts /stop', async () => {
    signIn();
    routes['POST /api/sessions'] = () => ({ json: { id: 's2' } });
    let turn = 0; let t: ReturnType<typeof io>;
    routes['POST /api/sessions/s2/messages'] = () => {
      turn++;
      if (turn === 1) return { sse: [{ type: 'text', delta: 'Hello' }, { type: 'approval_needed', approval: { id: 'ap2', kind: 'tool', step: 1, items: [] } }, { type: 'done' }] };
      t.interrupt?.(); // the person presses Ctrl-C while this turn streams
      return { sse: [{ type: 'text', delta: 'partial' }, { type: 'stopped' }, { type: 'done' }] };
    };
    routes['POST /api/sessions/s2/approval'] = () => ({ sse: [{ type: 'text', delta: 'Skipped.' }, { type: 'done' }] });
    routes['POST /api/sessions/s2/stop'] = () => ({ json: { ok: true, wasRunning: true } });
    t = io(['hi', 'n', 'long task', '']);
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(calls()).toEqual(['POST /api/sessions', 'POST /api/sessions/s2/messages', 'POST /api/sessions/s2/approval', 'POST /api/sessions/s2/messages', 'POST /api/sessions/s2/stop']);
    expect(seen[2].body).toEqual({ id: 'ap2', approve: false });
    expect(t.stdout).toContain('[stopped]');
  });
});

describe('build', () => {
  it('asks for the name; an existing agent opens the builder on it (change); applies proposals like Apply all', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ json: [{ name: 'faq' }] });
    routes['POST /api/builder/sessions'] = () => ({ status: 201, json: { id: 'b1' } });
    let turn = 0;
    routes['POST /api/builder/sessions/b1/messages'] = () => {
      turn++;
      if (turn === 1) return { sse: [{ type: 'text', delta: 'Here is your agent.' },
        { type: 'block', block: { type: 'source', path: 'tools/lookup/TOOL.md', content: 'tool', unsaved: true, diagnostics: [] } },
        { type: 'block', block: { type: 'source', path: 'agents/broken.md', content: 'x', unsaved: true, diagnostics: [{ level: 'error', message: 'frontmatter needs "name"' }] } },
        { type: 'block', block: { type: 'diff', path: 'agents/faq.md', diff: '@@', add: 1, del: 0, applies: true, diagnostics: [] } },
        { type: 'done' }] };
      return { sse: [{ type: 'text', delta: 'Fixed.' }, { type: 'done' }] };
    };
    // capability 10: the server applies them (its rules, the console's) and words the builder's follow-up
    const followUp = 'These files were not created because they have errors: agents/broken.md (frontmatter needs "name"). Fix them and propose them again.';
    routes['POST /api/builder/sessions/b1/apply'] = () => ({ json: { mode: 'all', action: 'Apply all', results: [{ path: 'tools/lookup/TOOL.md', kind: 'file', state: 'created' }, { path: 'agents/broken.md', kind: 'agent', state: 'skipped' }, { path: 'agents/faq.md', kind: 'diff', state: 'applied' }], written: ['tools/lookup/TOOL.md', 'agents/faq.md'], agents: [], created: ['tools/lookup/TOOL.md'], broken: [{ path: 'agents/broken.md', error: 'frontmatter needs "name"' }], held: [], failed: [], notices: [], followUp, maxAutoRounds: 5 } });
    const t = io(['faq', 'Answers FAQs', 'y', null]);
    expect(await main(['agent', 'new'], t), t.stderr).toBe(0);
    expect(calls()).toEqual(['GET /api/health', 'GET /api/agents', 'POST /api/builder/sessions', 'POST /api/builder/sessions/b1/messages', 'POST /api/builder/sessions/b1/apply', 'POST /api/builder/sessions/b1/messages']);
    expect(seen[2].body).toEqual({ agent: 'faq', surface: 'cli' }); // 2-1b: the builder speaks the CLI's words
    expect((seen[3].body as { text: string }).text).toBe('Answers FAQs');
    expect(seen[4].body).toEqual({
      mode: 'all',
      files: [{ path: 'tools/lookup/TOOL.md', content: 'tool', diagnostics: [] }, { path: 'agents/broken.md', content: 'x', diagnostics: [{ level: 'error', message: 'frontmatter needs "name"' }] }],
      diffs: [{ path: 'agents/faq.md', diff: '@@', text: 'Here is your agent.' }],
    });
    expect((seen[5].body as { text: string }).text).toBe(followUp);
    expect(t.stdout).toContain('✓ Created tools/lookup/TOOL.md\n');
    expect(t.stdout).toContain('✓ Applied agents/faq.md\n');
    expect(t.stdout).not.toContain('Try it');
    expect(t.stdout).toContain('Not created: agents/broken.md');
  });

  it('capability 10: an agent held for a skill, Apply all failures, and a write that stops the batch (as before)', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ json: [] });
    routes['POST /api/builder/sessions'] = () => ({ json: { id: 'b4' } });
    routes['POST /api/builder/sessions/b4/messages'] = () => ({ sse: [{ type: 'block', block: { type: 'source', path: 'agents/h.md', content: 'H', diagnostics: [] } }, { type: 'done' }] });
    routes['POST /api/builder/sessions/b4/apply'] = () => ({ json: { written: [], broken: [], held: [{ path: 'agents/h.md', waitsFor: ['lookup'] }], failed: ['agents/x.md (does not apply)'], notices: [], maxAutoRounds: 5 } });
    const t = io([null]);
    expect(await main(['agent', 'h', 'edit', 'x', '--yes'], t)).toBe(0);
    expect(t.stdout).toContain('Not created: agents/h.md · waits for lookup');
    expect(t.stdout).toContain('Not applied: agents/x.md (does not apply).');
    routes['POST /api/builder/sessions/b4/apply'] = () => ({ json: { written: [], broken: [], held: [], failed: [], notices: [], maxAutoRounds: 5, stopped: { path: 'agents/h.md', status: 403, error: 'forbidden', body: { error: 'forbidden', need: 'agents.write', message: 'This · needs write on Agents (you are Viewer)' } } } });
    const t2 = io([null]);
    expect(await main(['agent', 'h', 'edit', 'x', '--yes'], t2)).toBe(1);
    expect(t2.stderr).toContain('✗ This · needs write on Agents (you are Viewer)');
  });

  it('capability 10: aka agent new <name> opens the new-agent builder', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ json: [] });
    routes['POST /api/builder/sessions'] = () => ({ json: { id: 'b5' } });
    routes['POST /api/builder/sessions/b5/messages'] = () => ({ sse: [{ type: 'text', delta: 'ok' }, { type: 'done' }] });
    const t = io([null]);
    expect(await main(['agent', 'new', 'faq', 'Answers', 'FAQs'], t)).toBe(0);
    expect(seen[3].body).toEqual({ text: 'Create a new agent named faq. Answers FAQs' });
    expect(t.stdout).toContain('Creating faq');
    const t2 = io(['']);
    expect(await main(['agent', 'new'], t2)).toBe(2);
    expect(t2.stderr).toContain('Usage: aka agent new <name> [description] [--yes]');
    const t3 = io();
    expect(await main(['agent', 'new', 'run'], t3)).toBe(2);
    expect(t3.stderr).toContain('"run" can\'t be an agent\'s name');
  });

  it('built in your chat: aka agent new <name> --in-chat prints the build guide and the session; no builder health, no model', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ json: [{ name: 'support' }] });
    routes['POST /api/builder/sessions'] = () => ({ status: 201, json: { id: 'c1', caller: 'ai-app', guide: 'How to build agents in this chat …', next: [{ kind: 'agent-file', name: 'marketing', agent: 'marketing', text: 'send agents/marketing.md: the agent this conversation builds has no file yet' }] } });
    const t = io();
    expect(await main(['agent', 'new', 'marketing', '--in-chat'], t), t.stderr).toBe(0);
    expect(calls()).toEqual(['GET /api/agents', 'POST /api/builder/sessions']);
    expect(seen[1].body).toEqual({ agent: 'marketing', caller: 'ai-app' });
    expect(t.stdout).toContain('How to build agents in this chat …');
    expect(t.stdout).toContain('Session: c1');
    expect(t.stdout).toContain('- send agents/marketing.md: the agent this conversation builds has no file yet');
    expect(t.stdout).toContain('aka agent marketing edit --session c1 --propose <file…>');
    const t2 = io();
    expect(await main(['agent', 'new', 'support', '--in-chat'], t2)).toBe(2);
    expect(t2.stderr).toContain('An agent called "support" exists already.');
  });

  it('built in your chat: aka agent <name> edit --session <id> --propose <file…> sends the files and prints the next list; --yes applies (nothing written while something is still to build)', async () => {
    signIn();
    const cwd = mkdtempSync(path.join(tmpdir(), 'aka-inchat-'));
    try {
      writeFileSync(path.join(cwd, 'marketing.md'), '---\nname: marketing\n---\n');
      routes['POST /api/builder/sessions/c1/messages'] = () => ({ sse: [
        { type: 'block', block: { type: 'source', path: 'marketing.md', content: 'x', unsaved: true, diagnostics: [] } },
        { type: 'block', block: { type: 'notice', tone: 'note', text: 'Still to build:\n- build agent linkedin-writer: step 1 of marketing runs it (run agents [linkedin-writer] in order)' } },
        { type: 'block', block: { type: 'next', items: [{ kind: 'agent', name: 'linkedin-writer', agent: 'marketing', text: 'build agent linkedin-writer: step 1 of marketing runs it (run agents [linkedin-writer] in order)' }], ready: false, text: 'Still to build:\n- build agent linkedin-writer: step 1 of marketing runs it (run agents [linkedin-writer] in order)' } },
        { type: 'done' }] });
      routes['GET /api/builder/sessions/c1'] = () => ({ json: { id: 'c1', caller: 'ai-app', transcript: [], pending: [{ type: 'source', path: 'marketing.md', content: 'x' }] } });
      routes['POST /api/builder/sessions/c1/apply'] = () => ({ json: { written: [], results: [], agents: [], broken: [], held: [], failed: [], notices: [{ text: 'Not applied: build what next names first, then apply.', tone: 'warn' }], maxAutoRounds: 0, ready: false, next: [{ kind: 'agent', name: 'linkedin-writer', agent: 'marketing', text: 'build agent linkedin-writer: step 1 of marketing runs it' }], text: 'Still to build:' } });
      const t = Object.assign(io(), { cwd });
      expect(await main(['agent', 'marketing', 'edit', '--session', 'c1', '--propose', 'marketing.md', '--yes'], t), t.stderr).toBe(0);
      expect(calls()).toEqual(['POST /api/builder/sessions/c1/messages', 'GET /api/builder/sessions/c1', 'POST /api/builder/sessions/c1/apply']);
      expect(seen[0].body).toEqual({ text: '', files: [{ path: 'marketing.md', content: '---\nname: marketing\n---\n' }] });
      expect(t.stdout).toContain('Taken: marketing.md');
      expect(t.stdout).toContain('Not applied: build what next names first, then apply.');
      expect(t.stdout).toContain('Still to build:');
      expect(t.stdout).toContain('- build agent linkedin-writer: step 1 of marketing runs it');
      // a file outside this folder is refused before anything is sent
      seen.length = 0;
      const t2 = Object.assign(io(), { cwd });
      expect(await main(['agent', 'marketing', 'edit', '--session', 'c1', '--propose', '../x.md'], t2)).toBe(2);
      expect(seen).toEqual([]);
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });

  it('a new name opens a new-agent builder that names the agent; --yes applies without asking; n rejects', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ json: [] });
    routes['POST /api/builder/sessions'] = () => ({ json: { id: 'b2' } });
    routes['POST /api/builder/sessions/b2/messages'] = () => ({ sse: [{ type: 'block', block: { type: 'proposal', id: 'p1', agents: [{ name: 'a1', path: 'agents/a1.md', content: 'A' }], handoffs: [], files: [{ path: 'knowledge/x.md', content: 'K' }] } }, { type: 'done' }] });
    routes['POST /api/builder/sessions/b2/apply'] = () => ({ json: { written: ['knowledge/x.md', 'agents/a1.md'], results: [{ path: 'knowledge/x.md', kind: 'file', state: 'created' }, { path: 'agents/a1.md', kind: 'agent', state: 'created' }], agents: ['a1'], broken: [], held: [], failed: [], notices: [], maxAutoRounds: 5 } });
    const t = io([null]);
    expect(await main(['agent', 'a1', 'edit', 'A', 'two', 'agent', 'desk', '--yes'], t)).toBe(0);
    expect(calls().slice(0, 5)).toEqual(['GET /api/health', 'GET /api/agents', 'POST /api/builder/sessions', 'POST /api/builder/sessions/b2/messages', 'POST /api/builder/sessions/b2/apply']);
    expect(seen[4].body).toEqual({ mode: 'all', proposal: { files: [{ path: 'knowledge/x.md', content: 'K' }], agents: [{ name: 'a1', path: 'agents/a1.md', content: 'A' }] } });
    expect(seen[2].body).toEqual({ surface: 'cli' });
    expect(seen[3].body).toEqual({ text: 'Create a new agent named a1. A two agent desk' });
    // capability 10: a proposal's Create sends no Carry on (as the console); Try it for the agent it created
    expect(calls().filter((c) => c.endsWith('/messages')).length).toBe(1);
    expect(t.stdout).toContain('Created knowledge/x.md, agents/a1.md');
    expect(t.stdout).toContain('Try it: aka agent a1 chat');
    // 5 automatic follow-ups at most (the console's automatic mode)
    expect(calls().filter((c) => c.endsWith('/messages')).length).toBeLessThanOrEqual(7);

    seen = [];
    routes['POST /api/builder/sessions/b2/messages'] = () => ({ sse: [{ type: 'block', block: { type: 'source', path: 'agents/z.md', content: 'Z', diagnostics: [] } }, { type: 'done' }] });
    routes['POST /api/builder/sessions/b2/reject'] = () => ({ json: { ok: true } });
    const t2 = io(['n', null]);
    expect(await main(['agent', 'z', 'edit', 'something'], t2)).toBe(0);
    expect(calls()).toEqual(['GET /api/health', 'GET /api/agents', 'POST /api/builder/sessions', 'POST /api/builder/sessions/b2/messages', 'POST /api/builder/sessions/b2/reject']);
    expect(seen[4].body).toEqual({ blockType: 'source', path: 'agents/z.md' });
  });
});

describe('build: d shows the changes (§8.3)', () => {
  it('d prints the content and diff from the blocks, calls nothing, then asks again', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ json: [] });
    routes['POST /api/builder/sessions'] = () => ({ json: { id: 'b3' } });
    routes['POST /api/builder/sessions/b3/messages'] = () => ({ sse: [
      { type: 'block', block: { type: 'source', path: 'agents/hours-bot/hours.md', content: 'Opening hours: Mon-Fri 9-5\n', diagnostics: [] } },
      { type: 'block', block: { type: 'diff', path: 'agents/x.md', diff: '@@ -1 +1 @@\n-old\n+new', diagnostics: [] } },
      { type: 'done' }] });
    routes['POST /api/builder/sessions/b3/reject'] = () => ({ json: { ok: true } });
    const t = io(['d', 'n', null]);
    expect(await main(['agent', 'hours-bot', 'edit', 'hours'], t)).toBe(0);
    expect(t.stdout).toContain('Builder › Proposed changes:\n  + agents/hours-bot/hours.md   new\n  ~ agents/x.md                 +1 −1\n');
    expect(t.stdout).toContain('  ─── agents/hours-bot/hours.md ───\n  + Opening hours: Mon-Fri 9-5\n  ─── agents/x.md ───\n  @@ -1 +1 @@\n  -old\n  +new\n');
    expect(calls()).toEqual(['GET /api/health', 'GET /api/agents', 'POST /api/builder/sessions', 'POST /api/builder/sessions/b3/messages', 'POST /api/builder/sessions/b3/reject', 'POST /api/builder/sessions/b3/reject']);
  });
});

describe('CLI E2E rough edges', () => {
  const noModel = { type: 'error', message: 'no provider for model "default" (check providers.yaml)' };

  it('item 3: no model → the plain message, never providers.yaml; connect models opens Settings › Models and providers', async () => {
    signIn();
    routes['POST /api/sessions'] = () => ({ json: { id: 's1' } });
    routes['POST /api/sessions/s1/messages'] = () => ({ sse: [noModel, { type: 'done' }] });
    const t = io();
    expect(await main(['agent', 'faq', 'run', 'hi'], t)).toBe(1);
    expect(t.stderr).toContain(NO_MODEL_MESSAGE);
    expect(t.stderr).not.toContain('providers.yaml');
    const t2 = io();
    expect(await main(['connect', 'models'], t2)).toBe(0);
    expect(t2.opened).toEqual([`${base}/settings/models-and-providers`]);
  });

  it('item 4: a bare y at you> is not sent to the builder', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ json: [{ name: 'faq' }] });
    routes['POST /api/builder/sessions'] = () => ({ json: { id: 'b1' } });
    routes['POST /api/builder/sessions/b1/messages'] = () => ({ sse: [{ type: 'text', delta: 'ok' }, { type: 'done' }] });
    const t = io(['y', null]);
    expect(await main(['agent', 'faq', 'edit', 'Answers FAQs'], t)).toBe(0);
    expect(calls()).toEqual(['GET /api/health', 'GET /api/agents', 'POST /api/builder/sessions', 'POST /api/builder/sessions/b1/messages']);
    expect(t.stdout).toContain('Nothing to approve.');
  });

  it('items 5 and 9: build and chat exit 1 after an error', async () => {
    signIn();
    routes['POST /api/builder/sessions'] = () => ({ json: { id: 'b1' } });
    routes['POST /api/builder/sessions/b1/messages'] = () => ({ sse: [noModel, { type: 'done' }] });
    expect(await main(['agent', 'faq', 'edit', 'x'], io([null]))).toBe(1);
    routes['POST /api/sessions'] = () => ({ json: { id: 's1' } });
    routes['POST /api/sessions/s1/messages'] = () => ({ sse: [noModel, { type: 'done' }] });
    expect(await main(['agent', 'faq', 'chat'], io(['hi', null]))).toBe(1);
  });

  it('item 6: piped stdin echoes each line after you>', async () => {
    signIn();
    routes['POST /api/sessions'] = () => ({ json: { id: 's1' } });
    routes['POST /api/sessions/s1/messages'] = () => ({ sse: [{ type: 'text', delta: 'Mon-Fri' }, { type: 'done' }] });
    const t = io(['When are you open?', null]); t.interactive = false;
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(t.stdout).toContain('When are you open?\n');
  });

  it('item 7 / S2-110: new project without --agent asks for the first agent (optional, the suggested name by default; "-" or --no-agent: none)', async () => {
    signIn();
    routes['POST /api/projects'] = () => ({ status: 201, json: { project: { slug: 'oss-demo' }, files: [] } });
    const t = io(['faq-bot']);
    const prompts: string[] = []; const ask0 = t.ask; t.ask = async (p: string) => { prompts.push(p); return ask0(p); };
    expect(await main(['project', 'new', 'OSS', 'demo'], t), t.stderr).toBe(0);
    // one marked line, no second bar before the colon (as it printed piped on akv5)
    expect(prompts).toEqual(['  ┃ First agent name [oss-demo] (- for none): ']);
    expect(seen[0].body).toEqual({ name: 'OSS demo', type: 'steps', agent: 'faq-bot', agentFile: false, start: 'empty' });
    expect(t.stdout).toContain('Next: build its first agent: aka agent new faq-bot "What it should do"');
    // piped stdin that is empty: the suggested name, as the console's ticked First agent follows the project's name
    seen = [];
    const p = io(); p.interactive = false;
    expect(await main(['project', 'new', 'Open', 'enrollment', '2027'], p), p.stderr).toBe(0);
    expect(seen[0].body).toMatchObject({ name: 'Open enrollment 2027', agent: 'open-enrollment', agentFile: false });
    // "-": no first agent
    seen = [];
    const n = io(['-']);
    expect(await main(['project', 'new', 'OSS', 'demo'], n), n.stderr).toBe(0);
    expect(seen[0].body).toEqual({ name: 'OSS demo', type: 'steps', start: 'empty' });
    expect(n.stdout).toContain('Next: aka agent new <name> "What it should do"');
    // --no-agent: no question, no first agent; with --agent it is a usage error
    seen = [];
    const q = io();
    expect(await main(['project', 'new', 'OSS', 'demo', '--no-agent'], q), q.stderr).toBe(0);
    expect(seen[0].body).toEqual({ name: 'OSS demo', type: 'steps', start: 'empty' });
    seen = [];
    const u = io();
    expect(await main(['project', 'new', 'OSS', '--no-agent', '--agent', 'x'], u)).toBe(2);
    expect(seen).toHaveLength(0);
  });

  it('status lists the services that need attention, with what to do: the same report and words as the console Services panel', async () => {
    signIn();
    routes['GET /api/health'] = () => ({ json: { ...HEALTH_VIEW, connection: { ok: false, label: 'Hosted · 2 services unavailable' } } });
    routes['GET /api/services'] = () => ({ json: { place: 'Hosted', services: [
      { id: 'agents', name: 'Agents', state: 'unavailable', place: 'Hosted', action: 'Your data is safe. This usually clears within a minute; refresh to check.' },
      { id: 'memory', name: 'Memory', state: 'active', place: 'Hosted' },
      { id: 'models', name: 'Model providers', state: 'setup', place: 'Hosted', action: 'Add a model key under Settings, Models and Providers.' },
      { id: 'accounts', name: 'Sign-in and teams', state: 'unavailable', place: 'Hosted', action: "Sign-in and team details can't be checked right now. Refresh in a minute." },
    ] } });
    routes['GET /api/projects'] = () => ({ json: { projects: [] } });
    routes['GET /api/agents'] = () => ({ json: [] });
    routes['GET /api/environments'] = () => ({ json: ENV_VIEW });
    routes['GET /api/inbox'] = () => ({ json: { items: [] } });
    const t = io();
    expect(await main(['status'], t)).toBe(0);
    expect(calls().slice(0, 2)).toEqual(['GET /api/health', 'GET /api/services']);
    expect(t.stdout).toContain('Hosted · 2 services unavailable');
    expect(t.stdout).toContain('✗ Agents · Unavailable · Hosted');
    expect(t.stdout).toContain('Your data is safe. This usually clears within a minute; refresh to check.');
    expect(t.stdout).toContain('! Model providers · Not set up · Hosted');
    expect(t.stdout).toContain('✗ Sign-in and teams · Unavailable · Hosted');
    expect(t.stdout).not.toContain('Memory');
    // --json: the health view with the services report
    seen.length = 0;
    const j = io();
    expect(await main(['status', '--json'], j)).toBe(0);
    expect((JSON.parse(j.stdout) as { services: unknown[] }).services).toHaveLength(4);
  });

  it('item 10: status says Environments: not available yet, no variable names', async () => {
    signIn();
    routes['GET /api/projects'] = () => ({ json: { projects: [] } });
    routes['GET /api/agents'] = () => ({ json: [] });
    // capability 23: the view says why the definitions cannot be read; the status row still says not available yet
    routes['GET /api/environments'] = () => ({ json: { ...ENV_VIEW, defined: null, definedError: 'no control plane configured (AGENTKUBEAPP_CONTROL_URL)', names: null, rows: [] } });
    routes['GET /api/inbox'] = () => ({ json: { items: [] } });
    const t = io();
    expect(await main(['status'], t)).toBe(0);
    expect(t.stdout).toMatch(new RegExp(`Environments +${NOT_AVAILABLE}`));
    expect(t.stdout).not.toContain('AGENTKUBEAPP_CONTROL_URL');
  });

  it('item 12: signup says to finish in the browser, the approval hint and the wait', async () => {
    routes['POST /api/cli/token'] = () => ({ json: { token: 't', org: 'o', email: 'e@x.test' } });
    const t = io();
    t.open = async (u: string) => { const q = new URL(u).searchParams; await fetch(`http://127.0.0.1:${q.get('cli')}/callback?code=c&state=${q.get('state')}`); };
    expect(await main(['signup', '--base', base], t)).toBe(0);
    expect(t.stdout).toContain('Finish signing up there. Waiting up to 10 minutes…');
    // S2-95: said as a condition, since the person has not signed up yet
    expect(t.stdout).toContain('┃ If your new account waits for approval, the browser says so.\n  ┃ Then run aka login once it\'s approved.');
    expect(t.stdout).not.toContain('Your account is waiting for approval.');
  });
});

describe('fix2', () => {
  it('build at the end of piped stdin ends cleanly (no ERR_USE_AFTER_CLOSE)', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ json: [{ name: 'faq' }] });
    routes['POST /api/builder/sessions'] = () => ({ json: { id: 'b1' } });
    routes['POST /api/builder/sessions/b1/messages'] = () => ({ sse: [{ type: 'text', delta: 'ok' }, { type: 'done' }] });
    const input = new PassThrough(); const output = new PassThrough(); output.resume();
    const { rl, ask } = lineReader(input, output, false);
    const t = io(); t.interactive = false;
    // The input ends while a prompt waits, as with a pipe that closes after the last line.
    let asked = 0;
    t.ask = (p) => { const l = ask(p); setTimeout(() => (asked++ ? input.end() : input.write('y\n')), 10); return l; };
    expect(await main(['agent', 'faq', 'edit', 'hi'], t), t.stderr).toBe(0);
    expect(t.stdout).toContain('Nothing to approve.');
    rl.close();
  });

  it('new project reads the first agent name from piped stdin', async () => {
    signIn();
    routes['POST /api/projects'] = () => ({ status: 201, json: { project: { slug: 'oss-demo' }, files: [] } });
    const t = io(['faq-bot']); t.interactive = false;
    expect(await main(['project', 'new', 'OSS', 'demo'], t), t.stderr).toBe(0);
    expect(seen[0].body).toMatchObject({ name: 'OSS demo', agent: 'faq-bot' });
  });

  it('login says to finish signing in, without the approval sentence', async () => {
    routes['POST /api/cli/token'] = () => ({ json: { token: 't', org: 'o', email: 'e@x.test' } });
    const t = io();
    t.open = async (u: string) => { const q = new URL(u).searchParams; await fetch(`http://127.0.0.1:${q.get('cli')}/callback?code=c&state=${q.get('state')}`); };
    expect(await main(['login', '--base', base], t)).toBe(0);
    expect(t.stdout).toContain('Finish signing in there. Waiting up to 10 minutes…\n');
    expect(t.stdout).not.toContain('approv');
  });
});

describe('builder playback', () => {
  it('prints the playback summary, structure and suggested guardrails', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ json: [] });
    routes['POST /api/builder/sessions'] = () => ({ json: { id: 'b9' } });
    routes['POST /api/builder/sessions/b9/messages'] = () => ({ sse: [{ type: 'block', block: { type: 'playback', id: 'pb1', agentType: 'support', summary: 'One open step that answers hours questions.', structure: 'prompt-based: one step', guardrails: [{ text: 'Never guess holiday hours', required: false }] } }, { type: 'done' }] });
    const t = io([null]);
    expect(await main(['agent', 'hours-bot', 'edit', 'Opening hours'], t)).toBe(0);
    expect(t.stdout).toContain('prompt-based: one step');
    expect(t.stdout).toContain('One open step that answers hours questions.');
    // 2-1b (C1/P4): a suggestion is numbered (kept with "go ahead 1"), as an unticked box in the console
    expect(t.stdout).toContain('    1 Never guess holiday hours');
  });

  it('2-1b: the structure once, every summary line indented (2-1a\'s quirk)', () => {
    const ui = makeUi({ tty: false, env: {} });
    expect(playbackLines(ui, { structure: 'Structure: prompt-based: no hand-off', summary: 'Structure: prompt-based: no hand-off\nRead the sales sheet\nWrite the weekly summary file\nTools: read-sales-sheet' }))
      .toBe('  Structure  prompt-based: no hand-off\n  Read the sales sheet\n  Write the weekly summary file\n  Tools: read-sales-sheet\n');
    expect(playbackLines(ui, { summary: '- Structure: 2 steps: approval\n1. Collect\n2. Approve' })).toBe('  Structure  2 steps: approval\n  1. Collect\n  2. Approve\n');
  });

  it('2-1b (C1/P4): "go ahead 1" keeps the required guardrails and suggestion 1, as the console\'s Go ahead with that box ticked', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ json: [] });
    routes['POST /api/builder/sessions'] = () => ({ json: { id: 'g1' } });
    let turn = 0;
    routes['POST /api/builder/sessions/g1/messages'] = () => (++turn === 1
      ? { sse: [{ type: 'block', block: { type: 'playback', id: 'pb1', agentType: 'support', summary: 'Answers.', structure: 'prompt-based: x', guardrails: [{ text: 'Read the order back', required: true }, { text: 'Never quote a date', required: false }, { text: 'Be brief', required: false }] } }, { type: 'done' }] }
      : { sse: [{ type: 'text', delta: 'ok' }, { type: 'done' }] });
    const t = io(['go ahead 1', 'n', null]);
    expect(await main(['agent', 'desk', 'edit', 'A desk'], t), t.stderr).toBe(0);
    expect(t.stdout).toContain('    ✓ Read the order back (required, always kept)\n    1 Never quote a date\n    2 Be brief');
    expect(t.stdout).toContain('Reply "go ahead" (add the numbers of the guardrails to keep, e.g. go ahead 1 2), or say what to change.');
    expect((seen.filter((s) => s.path.endsWith('/messages'))[1].body as { text: string }).text).toBe('Go ahead. Guardrails: Read the order back; Never quote a date');
    // a bare y keeps the required ones only; a number out of range is refused and asked again
    turn = 0; seen = [];
    const t2 = io(['3', 'y', null]);
    expect(await main(['agent', 'desk2', 'edit', 'A desk'], t2), t2.stderr).toBe(0);
    expect(t2.stderr).toContain('No guardrail 3: pick from 1 to 2.');
    expect((seen.filter((s) => s.path.endsWith('/messages'))[1].body as { text: string }).text).toBe('Go ahead. Guardrails: Read the order back');
  });
});

describe('2-1b C10: aka agent new X again continues the conversation', () => {
  it('the session is remembered per agent; again, its unapplied proposal is offered first; /new starts over', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ json: [{ name: 'faq' }] });
    routes['POST /api/builder/sessions'] = () => ({ json: { id: 'r1' } });
    routes['POST /api/builder/sessions/r1/messages'] = () => ({ sse: [{ type: 'block', block: { type: 'diff', path: 'agents/faq.md', diff: '@@ -1 +1 @@\n-a\n+b', add: 1, del: 1, applies: true, diagnostics: [] } }, { type: 'done' }] });
    routes['POST /api/builder/sessions/r1/reject'] = () => ({ json: { ok: true } });
    // the person leaves at "Apply all?" (end of input)
    const t0 = io([null]);
    expect(await main(['agent', 'faq', 'edit', 'change it'], t0)).toBe(0);
    expect(readConfig(home).builderSessions).toEqual({ 'acme/-/faq': 'r1' });
    // leaving is not a "no": nothing is dismissed
    expect(calls()).not.toContain('POST /api/builder/sessions/r1/reject');
    expect(t0.stdout).toContain('Not applied yet: aka agent new faq offers it again.');
    seen = [];
    routes['GET /api/builder/sessions/r1'] = () => ({ json: { id: 'r1', focus: 'faq', transcript: [{ role: 'user', text: 'change it' }, { role: 'assistant', text: 'Proposed a change to agents/faq.md (+1 -1).' }], pending: [{ type: 'diff', path: 'agents/faq.md', diff: '@@ -1 +1 @@\n-a\n+b', add: 1, del: 1 }] } });
    routes['POST /api/builder/sessions/r1/apply'] = () => ({ json: { written: ['agents/faq.md'], results: [{ path: 'agents/faq.md', kind: 'diff', state: 'applied' }], agents: [], broken: [], held: [], failed: [], notices: [], maxAutoRounds: 5 } });
    const t = io(['y', null]);
    expect(await main(['agent', 'new', 'faq'], t), t.stderr).toBe(0);
    expect(calls()).toEqual(['GET /api/health', 'GET /api/agents', 'GET /api/builder/sessions/r1', 'POST /api/builder/sessions/r1/apply']);
    expect(t.stdout).toContain('continuing your conversation · /new starts over');
    expect(t.stdout).toContain('Still waiting from last time:');
    expect(t.stdout).toContain('✓ Applied agents/faq.md');
    // /new: a new builder conversation for this agent
    seen = [];
    routes['POST /api/builder/sessions'] = () => ({ json: { id: 'r2' } });
    routes['GET /api/builder/sessions/r2'] = () => ({ json: { id: 'r2', transcript: [], pending: [] } });
    routes['GET /api/builder/sessions/r1'] = () => ({ json: { id: 'r1', transcript: [{ role: 'user', text: 'x' }], pending: [] } });
    const t3 = io(['/new', null]);
    expect(await main(['agent', 'new', 'faq'], t3), t3.stderr).toBe(0);
    expect(t3.stdout).toContain('A new builder conversation.');
    expect(readConfig(home).builderSessions?.['acme/-/faq']).toBe('r2');
  });

  it('inside the app the builder gives the menu its list (/attach /new /exit); /exit leaves without sending anything', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ json: [{ name: 'faq' }] });
    routes['POST /api/builder/sessions'] = () => ({ json: { id: 'x1' } });
    const lists: Array<Array<{ words: string; needsArg: boolean; does: string }> | null> = [];
    const t = Object.assign(io(['/exit', 'never sent']), { setCommands: (l: Array<{ words: string; needsArg: boolean; does: string }> | null) => { lists.push(l); } });
    expect(await main(['agent', 'faq', 'edit'], t), t.stderr).toBe(0);
    expect(lists).toEqual([[
      { words: '/attach', rest: '', does: 'send a text file to the builder', needsArg: true },
      { words: '/new', rest: '', does: 'start the builder conversation over', needsArg: false },
      { words: '/exit', rest: '', does: 'leave', needsArg: false },
    ]]);
    expect(calls().filter((c) => c.endsWith('/messages'))).toEqual([]);
  });

  it('a session the server no longer has starts a new one', async () => {
    signIn();
    updateConfig({ builderSessions: { 'acme/-/faq': 'gone' } }, home);
    routes['GET /api/agents'] = () => ({ json: [{ name: 'faq' }] });
    routes['POST /api/builder/sessions'] = () => ({ json: { id: 'n1' } });
    routes['POST /api/builder/sessions/n1/messages'] = () => ({ sse: [{ type: 'text', delta: 'ok' }, { type: 'done' }] });
    expect(await main(['agent', 'faq', 'edit', 'hi'], io([null]))).toBe(0);
    expect(calls()).toEqual(['GET /api/health', 'GET /api/agents', 'GET /api/builder/sessions/gone', 'POST /api/builder/sessions', 'POST /api/builder/sessions/n1/messages']);
    expect(readConfig(home).builderSessions?.['acme/-/faq']).toBe('n1');
  });
});

describe('2-1b P7: a whole agent definition in the CLI builder', () => {
  const DEF = '---\ndescription: Expert C# developer\nmode: subagent\n---\n\nYou are an expert C# developer.\n\n## Rules\n- Write tests first.';
  it('a paste (lines that came together) is one message, its empty lines included', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ json: [] });
    routes['POST /api/builder/sessions'] = () => ({ json: { id: 'p1' } });
    routes['POST /api/builder/sessions/p1/messages'] = () => ({ sse: [{ type: 'text', delta: 'ok' }, { type: 'done' }] });
    const lines = DEF.split('\n');
    const t = io([lines[0], null]);
    let drained = false;
    t.drain = async () => (drained ? [] : ((drained = true), lines.slice(1)));
    expect(await main(['agent', 'csharp-expert', 'edit'], t), t.stderr).toBe(0);
    expect((seen.find((s) => s.path.endsWith('/messages'))!.body as { text: string }).text).toBe(`Create a new agent named csharp-expert.\n\n${DEF}`);
    expect(t.stdout).toContain(`(${lines.length} lines pasted)`);
  });

  it('lineReader.drain: in a terminal the lines that came with the answer; piped, none', async () => {
    const input = new PassThrough(); const output = new PassThrough(); output.resume();
    const term = lineReader(input, output, true);
    const first = term.ask('> ');
    input.write('---\ndescription: x\n---\n');
    expect(await first).toBe('---');
    expect(await term.drain()).toEqual(['description: x', '---']);
    term.rl.close();
    const pin = new PassThrough();
    const piped = lineReader(pin, output, false);
    const a = piped.ask('> ');
    pin.write('one\ntwo\n');
    expect(await a).toBe('one');
    expect(await piped.drain()).toEqual([]);
    expect(await piped.ask('> ')).toBe('two');
    piped.rl.close();
  });

  it('""" … """ joins typed or piped lines; /attach sends a text file', async () => {
    signIn();
    routes['GET /api/agents'] = () => ({ json: [] });
    routes['POST /api/builder/sessions'] = () => ({ json: { id: 'p2' } });
    routes['POST /api/builder/sessions/p2/messages'] = () => ({ sse: [{ type: 'text', delta: 'ok' }, { type: 'done' }] });
    const t = io(['"""', ...DEF.split('\n'), '"""', null]);
    expect(await main(['agent', 'cs1', 'edit'], t), t.stderr).toBe(0);
    expect((seen.find((s) => s.path.endsWith('/messages'))!.body as { text: string }).text).toBe(`Create a new agent named cs1.\n\n${DEF}`);
    seen = [];
    writeFileSync(path.join(home, 'csharp.agent.md'), DEF);
    const t2 = io([`/attach ${path.join(home, 'csharp.agent.md')} Import this agent`, null]);
    expect(await main(['agent', 'cs2', 'edit'], t2), t2.stderr).toBe(0);
    expect((seen.find((s) => s.path.endsWith('/messages'))!.body as { text: string }).text).toBe(`Create a new agent named cs2.\n\nImport this agent\n\ncsharp.agent.md:\n${DEF}`);
    expect(t2.stdout).toContain('✓ Attached csharp.agent.md');
    seen = [];
    writeFileSync(path.join(home, 'logo.png'), 'x');
    const t3 = io([`/attach ${path.join(home, 'logo.png')}`, null]);
    expect(await main(['agent', 'cs3', 'edit'], t3)).toBe(0);
    expect(t3.stderr).toContain('logo.png: the builder reads text files');
    expect(seen.some((s) => s.path.endsWith('/messages'))).toBe(false);
  });
});

describe('final fix', () => {
  it('build exits 1 with a §22 message when the builder agents are not installed, before any builder session', async () => {
    signIn();
    routes['GET /api/health'] = () => ({ json: { ok: true, builder: false, builderSource: { source: 'dir', installed: false, version: '' } } });
    const t = io(['y', null]);
    expect(await main(['agent', 'opening-hours', 'edit', 'Answers questions about opening hours'], t)).toBe(1);
    expect(t.stderr).toBe("✗ AgentKube.app's builder is not installed on this server.\n");
    expect(calls()).toEqual(['GET /api/health']);
  });

  it('chat replies wrap on word boundaries at the terminal width, in the app and in plain chat', () => {
    const t = io(); t.tty = true; t.columns = 30;
    const p = printer(makeUi({ tty: false, env: {} }), t, { prefix: 'hours-bot' });
    // Streamed in pieces that split words, as the model sends them.
    for (const d of ["I'm sorry, but I have two diff", 'erent sets of hours for Saturday, so I can', "'t give you a reliable ans", 'wer. Seeabcdefghijklmnopqrstuvwxyz0123456789 ok']) p({ type: 'text', delta: d });
    p.end();
    expect(t.stdout.split('\n').filter(Boolean)).toEqual([
      "hours-bot › I'm sorry, but I",
      'have two different sets of',
      "hours for Saturday, so I can't",
      'give you a reliable answer.',
      'Seeabcdefghijklmnopqrstuvwxyz0',
      '123456789 ok',
    ]);
    // Piped (not a terminal), the text passes through as streamed.
    const piped = io(); const q = printer(makeUi({ tty: false, env: {} }), piped);
    q({ type: 'text', delta: 'two diff' }); q({ type: 'text', delta: 'erent words' }); q.end();
    expect(piped.stdout).toBe('two different words\n');
  });

  it('2-12: a turn\'s runtime line, as the console: the warning when ours runs instead of Claude, "runs on Claude" otherwise', () => {
    const t = io(); const p = printer(makeUi({ tty: false, env: {} }), t, { prefix: 'designer' });
    p({ type: 'runtime', agent: 'designer', runtime: 'agentkubeapp', requested: 'claude', warning: 'Claude needs an Anthropic key: add one in Settings › Models and providers first. This turn runs on AgentKubeApp.' });
    p({ type: 'text', delta: 'Hello.' });
    p.end();
    expect(t.stdout).toBe('  ! Claude needs an Anthropic key: add one in Settings › Models and providers first. This turn runs on AgentKubeApp.\ndesigner › Hello.\n');
    const c = io(); const q = printer(makeUi({ tty: false, env: {} }), c);
    q({ type: 'runtime', agent: 'designer', runtime: 'claude', requested: 'claude' }); q({ type: 'runtime', agent: 'designer', runtime: 'agentkubeapp', requested: 'agentkubeapp' }); q.end();
    expect(c.stdout).toBe('  runs on Claude\n');
  });

  it('login and signup print the same header, differing only in the title', async () => {
    routes['POST /api/cli/token'] = () => ({ json: { token: 't', org: 'o', email: 'e@x.test' } });
    const headerOf = async (cmd: 'login' | 'signup') => {
      const t = io();
      t.open = async (u: string) => { const q = new URL(u).searchParams; await fetch(`http://127.0.0.1:${q.get('cli')}/callback?code=c&state=${q.get('state')}`); };
      expect(await main([cmd, '--base', base], t)).toBe(0);
      return t.stdout.split('\n')[0];
    };
    expect(await headerOf('signup')).toBe('▲ AgentKubeApp  Sign up');
    expect(await headerOf('login')).toBe('▲ AgentKubeApp  Sign in');
  });
});
