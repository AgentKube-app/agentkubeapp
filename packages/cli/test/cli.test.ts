// Command → operation, against a mock of AgentKubeApp's API. Every request is checked for the bearer token and a valid
// CLI signature (the core's checkCliRequest, the connector's scheme).
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkCliRequest, loadOrCreateKey, readConfig, updateConfig } from '@agentkubeapp/core';
import { main, type Io } from '../src/cli.js';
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
    { argv: ['new', 'project', 'Support', 'desk', '--agent', 'helper'], routes: { 'POST /api/projects': { status: 201, json: { project: { slug: 'support-desk' }, files: ['projects/support-desk/project.yaml'] } } }, expect: ['POST /api/projects'], body: { name: 'Support desk', type: 'steps', agent: 'helper', start: 'empty' } },
    { argv: ['project', 'support-desk'], routes: { 'GET /api/projects/support-desk': { json: { project: { slug: 'support-desk' } } } }, expect: ['GET /api/projects/support-desk'] },
    { argv: ['env'], routes: { 'GET /api/org/environments/defined': { json: { environments: [{ name: 'dev' }, { name: 'prod' }] } } }, expect: ['GET /api/org/environments/defined'] },
    { argv: ['env', 'prod'], routes: { 'GET /api/org/environments/defined': { json: { environments: [{ name: 'dev' }, { name: 'prod' }] } } }, expect: ['GET /api/org/environments/defined'] },
    { argv: ['inbox'], routes: { 'GET /api/inbox': { json: { items: [{ id: 'i1', state: 'todo', agent: 'faq', team: 'support' }] } } }, expect: ['GET /api/inbox'] },
    { argv: ['pick', 'i1'], routes: { 'POST /api/inbox/i1/pick': { json: { item: {} } } }, expect: ['POST /api/inbox/i1/pick'], body: { as: 'a@acme.test' } },
    { argv: ['approve', 'i1', 'looks', 'good'], routes: { 'POST /api/inbox/i1/decision': { json: { item: {} } } }, expect: ['POST /api/inbox/i1/decision'], body: { as: 'a@acme.test', decision: 'approved', note: 'looks good' } },
    { argv: ['changes', 'i1', 'fix', 'the', 'price'], routes: { 'POST /api/inbox/i1/decision': { json: { item: {} } } }, expect: ['POST /api/inbox/i1/decision'], body: { as: 'a@acme.test', decision: 'changes', note: 'fix the price' } },
    { argv: ['schedule', 'faq', 'pause'], routes: { 'GET /api/agents/faq/schedules': { json: { schedules: [{ id: 's1' }, { id: 's2' }] } }, 'POST /api/agents/faq/schedules/s1/pause': { json: { ok: true } }, 'POST /api/agents/faq/schedules/s2/pause': { json: { ok: true } } }, expect: ['GET /api/agents/faq/schedules', 'POST /api/agents/faq/schedules/s1/pause', 'POST /api/agents/faq/schedules/s2/pause'] },
    { argv: ['schedule', 'faq', 'resume'], routes: { 'GET /api/agents/faq/schedules': { json: { schedules: [{ id: 's1' }] } }, 'POST /api/agents/faq/schedules/s1/resume': { json: { ok: true } } }, expect: ['GET /api/agents/faq/schedules', 'POST /api/agents/faq/schedules/s1/resume'] },
    { argv: ['knowledge', 'refresh', 'Help site'], routes: { 'GET /api/knowledge': { json: { sources: [{ id: 'k1', name: 'Help site' }] } }, 'POST /api/knowledge/sources/k1/index': { json: { job: { id: 'j1' } } } }, expect: ['GET /api/knowledge', 'POST /api/knowledge/sources/k1/index'] },
    { argv: ['status'], routes: { 'GET /api/projects': { json: { projects: [{ slug: 'default' }] } }, 'GET /api/agents': { json: [{ name: 'faq' }] }, 'GET /api/org/environments/defined': { json: { environments: [{ name: 'dev' }] } }, 'GET /api/inbox': { json: { items: [{ state: 'todo' }, { state: 'done' }] } } }, expect: ['GET /api/projects', 'GET /api/agents', 'GET /api/org/environments/defined', 'GET /api/inbox'] },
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

  it('connect opens Channels in the browser and calls no API', async () => {
    signIn();
    const t = io();
    expect(await main(['connect', 'slack'], t)).toBe(0);
    expect(t.opened).toEqual([`${base}/settings/channels`]);
    expect(seen).toHaveLength(0);
  });

  const notYet = [['test', 'faq'], ['deploy', 'faq', 'dev'], ['promote', 'faq', 'prod'], ['rollback', 'faq', 'prod'], ['notify', 'support', 'hi'], ['audit', '10'], ['project', 'p', 'requirements'], ['project', 'p', 'requirements', 'approve'], ['project', 'p', 'team', 'add', 'b@x.test', 'qa']];
  for (const argv of notYet) {
    it(`aka ${argv.join(' ')} → not available yet, no call`, async () => {
      signIn();
      const t = io();
      expect(await main(argv, t)).toBe(0);
      expect(t.stdout).toContain(NOT_AVAILABLE);
      expect(seen).toHaveLength(0);
    });
  }

  it('help lists every command and marks the ones not available yet', async () => {
    const t = io();
    expect(await main(['help'], t)).toBe(0);
    for (const c of COMMANDS) expect(t.stdout).toContain(c.usage);
    expect(COMMANDS.filter((c) => c.operation === null).map((c) => c.name).sort()).toEqual(['audit', 'deploy', 'notify', 'project requirements', 'project team', 'promote', 'rollback', 'test'].sort());
  });
});

describe('agent chat and run', () => {
  it('run: a session, the message, the streamed answer and files; an approval answered y', async () => {
    signIn();
    routes['POST /api/sessions'] = () => ({ status: 201, json: { id: 's1' } });
    routes['POST /api/sessions/s1/messages'] = () => ({ sse: [{ type: 'message_start' }, { type: 'text', delta: 'Let me ' }, { type: 'approval_needed', approval: { id: 'ap1', kind: 'tool', step: 1, items: [{ skill: 'send_email', args: { to: 'x' } }] } }, { type: 'done' }] });
    routes['POST /api/sessions/s1/approval'] = () => ({ sse: [{ type: 'text', delta: 'sent it.' }, { type: 'files', files: [{ name: 'receipt.pdf' }] }, { type: 'done' }] });
    const t = io(['y']);
    expect(await main(['faq', 'run', 'email', 'Bob'], t)).toBe(0);
    expect(calls()).toEqual(['POST /api/sessions', 'POST /api/sessions/s1/messages', 'POST /api/sessions/s1/approval']);
    expect(seen[0].body).toEqual({ agent: 'faq', source: 'use' });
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
    expect(await main(['faq', 'run', 'hi', '--file', file], t)).toBe(0);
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
    expect(await main(['faq', 'chat'], t)).toBe(0);
    expect(calls()).toEqual(['POST /api/sessions', 'POST /api/sessions/s2/messages', 'POST /api/sessions/s2/approval', 'POST /api/sessions/s2/messages', 'POST /api/sessions/s2/stop']);
    expect(seen[2].body).toEqual({ id: 'ap2', approve: false });
    expect(t.stdout).toContain('[stopped]');
  });
});

describe('build', () => {
  it('asks for the name, sends the description, applies proposals like Apply all and tells the builder', async () => {
    signIn();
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
    routes['PUT /api/files/tools/lookup/TOOL.md'] = () => ({ json: { diagnostics: [] } });
    routes['POST /api/files/apply'] = () => ({ json: { diagnostics: [] } });
    const t = io(['faq', 'Answers FAQs', 'y', null]);
    expect(await main(['build'], t), t.stderr).toBe(0);
    expect(calls()).toEqual(['POST /api/builder/sessions', 'POST /api/builder/sessions/b1/messages', 'PUT /api/files/tools/lookup/TOOL.md', 'POST /api/files/apply', 'POST /api/builder/sessions/b1/messages']);
    expect(seen[0].body).toEqual({ agent: 'faq' });
    expect(seen[2].body).toMatchObject({ content: 'tool', builderSession: 'b1' });
    expect(seen[3].body).toMatchObject({ path: 'agents/faq.md', diff: '@@', builderSession: 'b1' });
    expect((seen[4].body as { text: string }).text).toContain('agents/broken.md');
    expect(t.stdout).toContain('Not created: agents/broken.md');
  });

  it('build <name> <description> --yes applies without asking; n rejects the proposals', async () => {
    signIn();
    routes['POST /api/builder/sessions'] = () => ({ json: { id: 'b2' } });
    routes['POST /api/builder/sessions/b2/messages'] = () => ({ sse: [{ type: 'block', block: { type: 'proposal', id: 'p1', agents: [{ name: 'a1', path: 'agents/a1.md', content: 'A' }], handoffs: [], files: [{ path: 'knowledge/x.md', content: 'K' }] } }, { type: 'done' }] });
    routes['PUT /api/files/knowledge/x.md'] = () => ({ json: {} });
    routes['PUT /api/files/agents/a1.md'] = () => ({ json: {} });
    const t = io([null]);
    expect(await main(['build', 'a1', 'A', 'two', 'agent', 'desk', '--yes'], t)).toBe(0);
    expect(calls().slice(0, 4)).toEqual(['POST /api/builder/sessions', 'POST /api/builder/sessions/b2/messages', 'PUT /api/files/knowledge/x.md', 'PUT /api/files/agents/a1.md']);
    expect(seen[1].body).toEqual({ text: 'A two agent desk' });
    // 5 automatic follow-ups at most (the console's automatic mode)
    expect(calls().filter((c) => c.endsWith('/messages')).length).toBeLessThanOrEqual(7);

    seen = [];
    routes['POST /api/builder/sessions/b2/messages'] = () => ({ sse: [{ type: 'block', block: { type: 'source', path: 'agents/z.md', content: 'Z', diagnostics: [] } }, { type: 'done' }] });
    routes['POST /api/builder/sessions/b2/reject'] = () => ({ json: { ok: true } });
    const t2 = io(['n', null]);
    expect(await main(['build', 'z', 'something'], t2)).toBe(0);
    expect(calls()).toEqual(['POST /api/builder/sessions', 'POST /api/builder/sessions/b2/messages', 'POST /api/builder/sessions/b2/reject']);
    expect(seen[2].body).toEqual({ blockType: 'source', path: 'agents/z.md' });
  });
});
