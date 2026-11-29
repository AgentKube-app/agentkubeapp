// The commands in src/commands/, each against a mock of AgentKubeApp's API: the operation it calls, what it prints, and
// --json. Every request is checked for the bearer token and a valid CLI signature.
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkCliRequest, loadOrCreateKey, readConfig, updateConfig } from '@agentkubeapp/core';
import { main, type Io } from '../src/cli.js';
import { COMMANDS, HELP_GROUPS, NOT_AVAILABLE } from '../src/commands.js';
import { INDEX_WAIT } from '../src/commands/knowledge.js';

type Reply = { status?: number; json?: unknown };
type Seen = { method: string; path: string; query: string; body: unknown; raw: string; signed: boolean; bearer: string | undefined; type: string | undefined };

let server: Server; let base: string; let home: string; let publicKey: string;
let routes: Record<string, (body: unknown, url: URL) => Reply>;
let seen: Seen[];

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-cmds-'));
  publicKey = loadOrCreateKey(home).publicKey;
  routes = {}; seen = [];
  server = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d)); req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const p = url.pathname.replace(/^\/console/, '');
      const nonces = new Set<string>();
      const signed = checkCliRequest({ headers: (n) => req.headers[n] as string | undefined, method: req.method ?? '', path: p + url.search, body: raw, publicKey, seen: (_k, n) => nonces.has(n) }).ok;
      let body: unknown; try { body = raw ? JSON.parse(raw) : undefined; } catch { body = undefined; }
      seen.push({ method: req.method ?? '', path: p, query: url.search, body, raw, signed, bearer: req.headers.authorization, type: req.headers['content-type'] });
      const h = routes[`${req.method} ${p}`];
      const r: Reply = h ? h(body, url) : { status: 404, json: { error: `no route ${req.method} ${p}` } };
      res.writeHead(r.status ?? 200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r.json ?? {}));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/console`;
});
afterEach(() => { server.close(); rmSync(home, { recursive: true, force: true }); });

const signIn = () => updateConfig({ base, token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
function io(answers: Array<string | null> = []): Io & { stdout: string; stderr: string } {
  const o = {
    stdout: '', stderr: '',
    out: (t: string) => { o.stdout += t; }, err: (t: string) => { o.stderr += t; },
    ask: async () => (answers.length ? answers.shift()! : null),
    open: () => undefined,
    onInterrupt: () => () => undefined,
    env: { AGENTKUBEAPP_HOME: home } as NodeJS.ProcessEnv,
  };
  return o;
}
const calls = () => seen.map((s) => `${s.method} ${s.path}`);
const route = (r: Record<string, unknown>) => { for (const [k, v] of Object.entries(r)) routes[k] = () => ({ json: v }); };

/** Runs one command signed in; checks the calls, that each is signed, and returns the output. */
async function run(argv: string[], want: string[], o: { code?: number; answers?: string[] } = {}) {
  signIn();
  const t = io(o.answers);
  const code = await main(argv, t);
  expect(code, t.stderr).toBe(o.code ?? 0);
  expect(calls()).toEqual(want);
  expect(seen.every((s) => s.signed && s.bearer === 'Bearer tok')).toBe(true);
  return t;
}
/** --json prints only the data, one line. */
async function runJson(argv: string[]) {
  seen = [];
  const t = io();
  expect(await main([...argv, '--json'], t), t.stderr).toBe(0);
  const lines = t.stdout.trim().split('\n');
  expect(lines).toHaveLength(1);
  return JSON.parse(lines[0]) as Record<string, unknown>;
}

const AGENTS = [{ name: 'hours-bot', type: 'support', project: 'default', path: 'agents/hours-bot.md', description: 'Answers hours' }];

describe('§3.4 whoami', () => {
  it('email · workspace · role · server', async () => {
    const me = { user: { email: 'a@acme.test', org: 'acme', role: 'owner', labels: ['Owner'] } };
    route({ 'GET /api/auth/me': me });
    const t = await run(['whoami'], ['GET /api/auth/me']);
    expect(t.stdout).toBe(`  a@acme.test · acme · role Owner · ${base}\n`);
    expect(await runJson(['whoami'])).toEqual(me);
  });
});

describe('§5 models and config', () => {
  const P = { default: 'anthropic/claude-sonnet-5-5', builder: 'anthropic/claude-sonnet-5-5', embedding: 'openai/text-embedding-3-small', providers: [{ id: 'anthropic', hasKey: true, models: ['claude-opus-5-5', 'claude-sonnet-5-5'] }, { id: 'gemini', hasKey: false, models: [] }] };
  it('models: the defaults and each provider with its key and models', async () => {
    route({ 'GET /api/providers': P });
    const t = await run(['models'], ['GET /api/providers']);
    expect(t.stdout).toContain('Models and providers · acme');
    expect(t.stdout).toMatch(/Embedding +openai\/text-embedding-3-small/);
    expect(t.stdout).toMatch(/anthropic +✓ key set +claude-opus-5-5 · claude-sonnet-5-5/);
    expect(t.stdout).toMatch(/gemini +no key/);
    expect(await runJson(['models'])).toEqual(P);
  });
  it('models test <provider> tests the default model of that provider', async () => {
    route({ 'GET /api/providers': P, 'POST /api/providers/test': { ok: true, latencyMs: 640, reply: 'ok' } });
    const t = await run(['models', 'test', 'anthropic'], ['GET /api/providers', 'POST /api/providers/test']);
    expect(seen[1].body).toEqual({ model: 'anthropic/claude-sonnet-5-5' });
    expect(t.stdout).toBe('  ◆ anthropic/claude-sonnet-5-5 … ✓ replied in 640 ms\n');
    expect(await runJson(['models', 'test', 'anthropic/claude-opus-5-5'])).toEqual({ model: 'anthropic/claude-opus-5-5', ok: true, latencyMs: 640, reply: 'ok' });
  });
  it('models test: a failed call exits 1; an unknown provider is a usage mistake', async () => {
    route({ 'GET /api/providers': P, 'POST /api/providers/test': { ok: false, latencyMs: 0, error: 'bad key' } });
    const t = await run(['models', 'test', 'anthropic'], ['GET /api/providers', 'POST /api/providers/test'], { code: 1 });
    expect(t.stdout).toContain('✗ failed bad key');
    seen = [];
    const u = io(); expect(await main(['models', 'test', 'nope'], u)).toBe(2);
    expect(u.stderr).toContain('No provider called "nope"');
  });
  it('config: shows the local settings, sets the project and colour; calls nothing', async () => {
    const t = io();
    expect(await main(['config'], t)).toBe(0);
    expect(t.stdout).toMatch(/Server +https:\/\/agentkube\.app\/console/);
    expect(t.stdout).toContain(path.join(home, 'config.json'));
    expect(await main(['config', 'project', 'my-first-project'], io())).toBe(0);
    expect(await main(['config', 'colour', 'off'], io())).toBe(0);
    expect(readConfig(home)).toMatchObject({ project: 'my-first-project', colour: 'off' });
    expect(await runJson(['config'])).toMatchObject({ project: 'my-first-project', colour: 'off' });
    expect(await main(['config', 'colour', 'blue'], io())).toBe(2);
    expect(seen).toHaveLength(0);
  });
  it('the saved project is sent with every call; colour off is plain even on a terminal', async () => {
    signIn(); updateConfig({ project: 'p1', colour: 'off' }, home);
    let header: string | undefined;
    routes['GET /api/projects'] = () => ({ json: { projects: [] } });
    const t = io(); t.tty = true;
    const orig = server.listeners('request')[0] as (...a: unknown[]) => void;
    server.removeAllListeners('request');
    server.on('request', (req, res) => { header = (req as { headers: Record<string, string> }).headers['x-agentkubeapp-project']; orig(req, res); });
    expect(await main(['projects'], t)).toBe(0);
    expect(header).toBe('p1');
    expect(t.stdout).not.toContain('\x1b[');
  });
});

describe('§6.2 projects', () => {
  it('slug, agents, type, repository', async () => {
    const r = { default: 'default', projects: [{ slug: 'default', type: 'steps', agents: ['a', 'b'] }, { slug: 'my-first-project', type: 'steps', agents: ['hours-bot'], repo: 'github.com/acme/agents' }] };
    route({ 'GET /api/projects': r });
    const t = await run(['projects'], ['GET /api/projects']);
    expect(t.stdout).toMatch(/default +2 agents · steps · default\n/);
    expect(t.stdout).toMatch(/my-first-project +1 agent · steps · repo github\.com\/acme\/agents\n/);
    expect(await runJson(['projects'])).toEqual(r);
  });
});

describe('§7.2–7.3 show and delete', () => {
  const D = { parsed: { frontmatter: { name: 'hours-bot', description: 'Answers questions about our opening hours', model: 'default', builder: { type: 'support', memory: 'local' } }, guardrails: [{ text: 'a' }, { text: 'b' }, { text: 'c' }], steps: [{ n: 1, name: 'Answer hours questions', mode: 'guided', instructionsFile: 'hours-bot/hours.md', branches: [{ text: 'they ask for a person', then: { target: { kind: 'handoff' } } }], else: { target: { kind: 'step', n: 1 } } }] }, diagnostics: [] };
  it('show: the header, steps and parts', async () => {
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot': D });
    const t = await run(['hours-bot', 'show'], ['GET /api/agents', 'GET /api/agents/hours-bot']);
    expect(t.stdout).toContain('hours-bot · support · default · model default\n  Answers questions about our opening hours\n');
    expect(t.stdout).toContain('  Step 1 Answer hours questions · guided · instructions hours-bot/hours.md\n');
    expect(t.stdout).toContain('    "they ask for a person" → hand off\n    else → step 1\n');
    expect(t.stdout).toMatch(/Guardrails +3 · Tools none · Knowledge none · Memory local/);
    expect(t.stdout).toMatch(/File +agents\/hours-bot\.md/);
    expect(await runJson(['hours-bot', 'show'])).toEqual(D);
  });
  it('show: a mistyped name gets "Did you mean"', async () => {
    route({ 'GET /api/agents': AGENTS });
    const t = await run(['hours-bott', 'show'], ['GET /api/agents'], { code: 1 });
    expect(t.stderr).toContain('No agent called "hours-bott". Did you mean hours-bot?');
  });
  it('delete: asks for the name; the wrong name deletes nothing', async () => {
    route({ 'GET /api/agents': AGENTS });
    signIn();
    const t = io(['hours']);
    let asked = '';
    t.ask = async (p) => { asked = p; return 'hours'; };
    expect(await main(['hours-bot', 'delete'], t)).toBe(1);
    expect(calls()).toEqual(['GET /api/agents']);
    expect(asked).toContain("Delete hours-bot and its files? This can't be undone. Type the name to confirm:");
    expect(t.stdout).toContain('Not deleted.');
  });
  it('delete: the right name deletes it; --yes --json for scripts', async () => {
    route({ 'GET /api/agents': AGENTS, 'DELETE /api/agents/hours-bot': { ok: true, keptMemory: false, sessionsRemoved: 2 } });
    const t = await run(['hours-bot', 'delete'], ['GET /api/agents', 'DELETE /api/agents/hours-bot'], { answers: ['hours-bot'] });
    expect(t.stdout).toContain('✓ Deleted hours-bot · 2 conversations');
    expect(await runJson(['hours-bot', 'delete', '--yes'])).toEqual({ ok: true, keptMemory: false, sessionsRemoved: 2 });
  });
  it('a command word is never taken for an agent name', async () => {
    signIn();
    const t = io();
    expect(await main(['project', 'p', 'show'], t)).toBe(2);
    expect(calls()).toEqual([]);
  });
});

describe('§11 conversations', () => {
  const today = new Date(); today.setHours(22, 56, 0, 0);
  const L = { sessions: [{ id: 's_mwzx1', agent: 'invoice-final', updated: today.toISOString(), preview: 'Make an invoice for Acme Ltd', test: true, channel: 'harness' }, { id: 's_mvq2', agent: 'invoice-final', updated: '2026-11-25T10:00:00Z', preview: 'Can I get my invoice resent?', channel: 'widget' }] };
  it('conversations --agent: the Use list for that agent', async () => {
    route({ 'GET /api/sessions': L });
    const t = await run(['conversations', '--agent', 'invoice-final'], ['GET /api/sessions']);
    expect(new URLSearchParams(seen[0].query)).toEqual(new URLSearchParams({ source: 'use', agent: 'invoice-final' }));
    expect(t.stdout).toMatch(/s_mwzx1 +invoice-final +Try +· today 22:56 · Make an invoice for Acme Ltd/);
    expect(t.stdout).toMatch(/s_mvq2 +invoice-final +Widget · 25 Nov/);
    expect(await runJson(['conversations'])).toEqual(L);
  });
  it('conversation <id>: the transcript and files', async () => {
    const S = { id: 's_1', agent: 'hours-bot', status: 'active', test: true, transcript: [{ role: 'user', text: 'Open Saturday?' }, { role: 'assistant', text: 'No, closed.', agent: 'hours-bot' }], keptFiles: [{ name: 'a.pdf' }] };
    route({ 'GET /api/sessions/s_1': S });
    const t = await run(['conversation', 's_1'], ['GET /api/sessions/s_1']);
    expect(t.stdout).toContain('● hours-bot  · Try · active · s_1\n');
    expect(t.stdout).toContain('you › Open Saturday?\nhours-bot › No, closed.\n');
    expect(t.stdout).toContain('↳ files a.pdf');
    expect(await runJson(['conversation', 's_1'])).toEqual(S);
  });
});

describe('§12.1 tests', () => {
  it('each case with its last run; --agent keeps the cases that agent ran', async () => {
    const V = { enabled: true, cases: [{ name: 'happy-path', kind: 'core' }, { name: 'approval-declined', kind: 'edge' }, { name: 'other', kind: 'core' }], runs: [
      { id: 'r1', case: 'happy-path', agent: 'invoice-final', startedAt: '2026-11-25T10:00:00Z', useFail: 1, useTotal: 4 },
      { id: 'r2', case: 'happy-path', agent: 'invoice-final', startedAt: '2026-11-26T10:00:00Z', useFail: 0, useTotal: 4 },
      { id: 'r3', case: 'other', agent: 'faq', startedAt: '2026-11-26T10:00:00Z', useFail: 2, useTotal: 3 },
    ] };
    route({ 'GET /api/tests': V });
    const t = await run(['tests'], ['GET /api/tests']);
    expect(t.stdout).toMatch(/happy-path +core · 4 checks · last run 26 Nov · ✓ passed/);
    expect(t.stdout).toMatch(/approval-declined +edge · never run/);
    expect(t.stdout).toMatch(/other +core · 3 checks · last run 26 Nov · ✗ 2 failed/);
    seen = [];
    const a = io(); expect(await main(['tests', '--agent', 'invoice-final'], a)).toBe(0);
    expect(a.stdout).toContain('happy-path'); expect(a.stdout).not.toContain('other'); expect(a.stdout).not.toContain('approval-declined');
    const j = await runJson(['tests', '--agent', 'invoice-final']);
    expect(j).toEqual({ cases: [{ name: 'happy-path', kind: 'core', lastRun: V.runs[1] }] });
  });
});

describe('§13 knowledge', () => {
  const K = { sources: [{ id: 'pricing-docs', name: 'pricing-docs', kind: 'folder', path: 'knowledge/pricing', documents: 14, status: 'indexed', lastIndexed: new Date(Date.now() - 2 * 3600_000).toISOString() }, { id: 'help', name: 'help-centre', kind: 'website', url: 'https://help.acme.example/', documents: 212, status: 'new' }] };
  it('knowledge: each source, its size and when it was indexed', async () => {
    route({ 'GET /api/knowledge': K });
    const t = await run(['knowledge'], ['GET /api/knowledge']);
    expect(t.stdout).toMatch(/pricing-docs +folder · knowledge\/pricing · 14 files · indexed 2h ago +✓/);
    expect(t.stdout).toMatch(/help-centre +website · help\.acme\.example · 212 pages +not indexed/);
    expect(await runJson(['knowledge'])).toEqual(K);
  });
  it('knowledge add: a multipart upload, signed; waits for the index job', async () => {
    const file = path.join(home, 'prices.md'); writeFileSync(file, '# Prices\nPro: $20\n');
    let polls = 0;
    routes['POST /api/knowledge/uploads'] = () => ({ status: 201, json: { files: ['knowledge/uploads/prices.md'], skipped: ['price-list.pdf'], source: 'uploads', job: { id: 'k_81', status: 'running' } } });
    routes['GET /api/knowledge/jobs/k_81'] = () => ({ json: { id: 'k_81', status: ++polls > 1 ? 'done' : 'running' } });
    INDEX_WAIT.everyMs = 5;
    const pdf = path.join(home, 'price-list.pdf'); writeFileSync(pdf, 'x');
    const t = await run(['knowledge', 'add', file, pdf], ['POST /api/knowledge/uploads', 'GET /api/knowledge/jobs/k_81', 'GET /api/knowledge/jobs/k_81']);
    expect(seen[0].type).toMatch(/^multipart\/form-data; boundary=/);
    expect(seen[0].raw).toContain('filename="prices.md"');
    expect(seen[0].raw).toContain('Pro: $20');
    expect(t.stdout).toContain('✗ Not added: price-list.pdf');
    expect(t.stdout).toMatch(/✓ Uploaded prices\.md · uploads · indexing… ✓ done in \d+s/);
    polls = 0;
    expect(await runJson(['knowledge', 'add', file])).toMatchObject({ files: ['knowledge/uploads/prices.md'], job: { id: 'k_81', status: 'done' } });
  });
  it('knowledge test: the passages found', async () => {
    const R = { passages: [{ source: 'pricing-docs', path: 'plans.md', score: 0.912 }, { source: 'help', path: 'faq.md', score: 0.5 }] };
    route({ 'POST /api/knowledge/test': R });
    const t = await run(['knowledge', 'test', 'What does the Pro plan cost?'], ['POST /api/knowledge/test']);
    expect(seen[0].body).toEqual({ query: 'What does the Pro plan cost?' });
    expect(t.stdout).toBe('  ✓ 2 passages · pricing-docs/plans.md (0.91), help/faq.md (0.50)\n');
    expect(await runJson(['knowledge', 'test', 'x'])).toEqual(R);
  });
  it('knowledge refresh is still the existing command', async () => {
    route({ 'GET /api/knowledge': K, 'POST /api/knowledge/sources/help/index': { job: { id: 'j1' } } });
    await run(['knowledge', 'refresh', 'help-centre'], ['GET /api/knowledge', 'POST /api/knowledge/sources/help/index']);
  });
});

describe('§14 memory', () => {
  const M = { index: '', files: [{ path: 'memory/a.md', title: "Acme Ltd's billing contact is billing@acme.example" }], proposed: [{ id: 'p_12', text: 'Acme prefers PDF only', session: 's_mwzx' }] };
  it('facts and the proposals waiting', async () => {
    route({ 'GET /api/memory/invoice-final': M });
    const t = await run(['invoice-final', 'memory'], ['GET /api/memory/invoice-final']);
    expect(t.stdout).toContain('  Facts  (1)\n    • Acme Ltd\'s billing contact is billing@acme.example\n');
    expect(t.stdout).toContain('┃ 1 proposal waiting');
    expect(t.stdout).toContain('p_12  "Acme prefers PDF only"  · from conversation s_mwzx');
    expect(await runJson(['invoice-final', 'memory'])).toEqual(M);
  });
  it('accept and dismiss a proposal', async () => {
    route({ 'POST /api/memory/invoice-final/proposals/p_12': { ok: true } });
    const t = await run(['invoice-final', 'memory', 'accept', 'p_12'], ['POST /api/memory/invoice-final/proposals/p_12']);
    expect(seen[0].body).toEqual({ action: 'accept' });
    expect(t.stdout).toContain('✓ Remembered. invoice-final will use it from the next conversation.');
    seen = [];
    expect(await runJson(['invoice-final', 'memory', 'dismiss', 'p_12'])).toEqual({ ok: true });
    expect(seen[0].body).toEqual({ action: 'dismiss' });
  });
});

describe('§15 tools, skills, mcp', () => {
  it('tools: kind, needs, used by', async () => {
    const T = { tools: [{ name: 'make-invoice', tool: { kind: 'command', needs: ['python3'] }, usedBy: ['invoice-final'] }, { name: 'web-search', tool: { kind: 'http' }, usedBy: [] }] };
    route({ 'GET /api/tools': T });
    const t = await run(['tools'], ['GET /api/tools']);
    expect(t.stdout).toMatch(/make-invoice +command · needs python3 · used by invoice-final/);
    expect(t.stdout).toMatch(/web-search +http · not used yet/);
    expect(await runJson(['tools'])).toEqual(T);
  });
  it('tools test: the arguments sent, the time and result', async () => {
    route({ 'POST /api/tools/make-invoice/test': { ok: true, result: 'invoice.pdf (14 KB)', ms: 1200 } });
    const t = await run(['tools', 'test', 'make-invoice', '--args', '{"customer":"Acme"}'], ['POST /api/tools/make-invoice/test']);
    expect(seen[0].body).toEqual({ args: { customer: 'Acme' } });
    expect(t.stdout).toBe('  ◆ make-invoice … ✓ 1.2s ↳ invoice.pdf (14 KB)\n');
    expect(await runJson(['tools', 'test', 'make-invoice'])).toEqual({ ok: true, result: 'invoice.pdf (14 KB)', ms: 1200 });
    const bad = io(); expect(await main(['tools', 'test', 'make-invoice', '--args', 'nope'], bad)).toBe(2);
  });
  it('tools test: an offline gateway gets the §22 message', async () => {
    route({ 'POST /api/tools/make-invoice/test': { ok: false, error: 'Your MCP server is offline. Start the AgentKubeApp connector again.', ms: 3 } });
    const t = await run(['tools', 'test', 'make-invoice'], ['POST /api/tools/make-invoice/test'], { code: 1 });
    expect(t.stderr).toBe("✗ Your gateway is offline, so make-invoice can't run.\n  Start it: aka gateway start · or check: aka gateway status\n");
  });
  it('skills: used by how many agents; --json leaves out the bodies', async () => {
    route({ 'GET /api/skills': { skills: [{ name: 'brand-voice', body: '# long', usedBy: ['a', 'b', 'c'] }] } });
    const t = await run(['skills'], ['GET /api/skills']);
    expect(t.stdout).toMatch(/brand-voice +used by 3 agents/);
    expect(await runJson(['skills'])).toEqual({ skills: [{ name: 'brand-voice', usedBy: ['a', 'b', 'c'] }] });
  });
  it('mcp: each server, connected or not; an offline gateway says how to start it', async () => {
    const A = { servers: [{ name: 'crm', target: 'https://crm.acme.example/mcp', status: 'ok', tools: [{ name: 'a' }, { name: 'b' }] }, { name: 'My MCP server', target: 'connector', status: 'error', error: 'Your MCP server is offline. Start it again.', tools: [] }] };
    route({ 'GET /api/actions': A });
    const t = await run(['mcp'], ['GET /api/actions']);
    expect(t.stdout).toMatch(/crm +https:\/\/crm\.acme\.example\/mcp · ● connected · 2 actions/);
    expect(t.stdout).toMatch(/My MCP server +connector · ● offline · Your MCP server is offline/);
    expect(t.stdout).toContain("✗ Your gateway is offline, so My MCP server's tools can't run.");
    expect(await runJson(['mcp'])).toEqual(A);
  });
  it('mcp reconnect', async () => {
    route({ 'POST /api/actions/reconnect': { servers: [{ name: 'crm', target: 'x', status: 'ok', tools: [] }] } });
    const t = await run(['mcp', 'reconnect', 'crm'], ['POST /api/actions/reconnect']);
    expect(t.stdout).toContain('✓ Reconnected crm');
    expect(await runJson(['mcp', 'reconnect'])).toEqual({ servers: [{ name: 'crm', target: 'x', status: 'ok', tools: [] }] });
  });
});

describe('§21 members and keys', () => {
  it('members and invitations', async () => {
    const R = { members: [{ email: 'you@example.com', role: 'owner', labels: ['Owner'] }, { email: 'sam@acme.example', role: 'builder', labels: ['Builder'] }], invites: [{ email: 'pat@acme.example', role: 'qa', labels: ['QA'] }] };
    route({ 'GET /api/org/members': R });
    const t = await run(['members'], ['GET /api/org/members']);
    expect(t.stdout).toMatch(/you@example\.com +Owner\n/);
    expect(t.stdout).toMatch(/pat@acme\.example +QA · invited/);
    expect(await runJson(['members'])).toEqual(R);
  });
  it('members: the API error passes through (exit 1)', async () => {
    routes['GET /api/org/members'] = () => ({ status: 400, json: { error: 'no control plane configured' } });
    const t = await run(['members'], ['GET /api/org/members'], { code: 1 });
    expect(t.stderr).toContain('Error 400: no control plane configured');
  });
  it('members invite needs --role', async () => {
    route({ 'POST /api/org/members': { ok: true } });
    const t = await run(['members', 'invite', 'pat@acme.example', '--role', 'qa'], ['POST /api/org/members']);
    expect(seen[0].body).toEqual({ email: 'pat@acme.example', role: 'qa' });
    expect(t.stdout).toContain('✓ Invited pat@acme.example as qa');
    seen = [];
    expect(await main(['members', 'invite', 'pat@acme.example'], io())).toBe(2);
    expect(seen).toHaveLength(0);
  });
  it('keys: never the secret, in text or JSON', async () => {
    route({ 'GET /api/access': { keys: [{ key: 'aka_live_SECRET123456', label: 'k_widget_1', scopes: ['widget'], agents: ['invoice-final'], created: '2026-11-20T10:00:00Z' }] } });
    const t = await run(['keys'], ['GET /api/access']);
    expect(t.stdout).toMatch(/k_widget_1 +widget · invoice-final · created 20 Nov · aka_li…/);
    expect(t.stdout).not.toContain('SECRET');
    const j = await runJson(['keys']);
    expect(JSON.stringify(j)).not.toContain('SECRET');
  });
});

describe('§22 and the registry', () => {
  it('a plan limit gets the amber message, not an error code', async () => {
    routes['POST /api/knowledge/test'] = () => ({ status: 403, json: { error: 'This plan allows 3 sources.', limit: { name: 'maxSources', max: 3 } } });
    const t = await run(['knowledge', 'test', 'x'], ['POST /api/knowledge/test'], { code: 1 });
    expect(t.stderr).toBe("┃ You've reached your plan's limit. This plan allows 3 sources. Upgrade in Settings › Plan and billing.\n");
  });
  it('signed out: every new command says so and calls nothing', async () => {
    for (const argv of [['whoami'], ['models'], ['projects'], ['x', 'show'], ['conversations'], ['tests'], ['knowledge'], ['x', 'memory'], ['tools'], ['skills'], ['mcp'], ['members'], ['keys']]) {
      const t = io();
      expect(await main(argv, t), argv.join(' ')).toBe(2);
      expect(t.stderr).toContain('aka login');
    }
    expect(seen).toHaveLength(0);
  });
  it('--json on the existing listings: agents, inbox, env', async () => {
    signIn();
    route({ 'GET /api/agents': AGENTS, 'GET /api/inbox': { items: [{ id: 'i1' }] }, 'GET /api/org/environments/defined': { environments: [{ name: 'dev' }] } });
    expect(await runJson(['agents'])).toEqual(AGENTS);
    expect(await runJson(['inbox'])).toEqual({ items: [{ id: 'i1' }] });
    expect(await runJson(['env'])).toEqual({ environments: [{ name: 'dev' }] });
  });
  it('help lists the new commands; deploy stays not available yet', async () => {
    const t = io();
    expect(await main(['help'], t)).toBe(0);
    for (const n of ['whoami', 'models', 'config', 'projects', '<agent> show', '<agent> delete', 'conversations', 'memory', 'tools', 'skills', 'mcp', 'tests', 'members', 'keys']) expect(t.stdout).toContain(n);
    for (const g of HELP_GROUPS) for (const [name] of g.items) if (!['gateway install', 'gateway pair', 'gateway status'].includes(name)) expect(COMMANDS.some((c) => c.name === name), name).toBe(true);
    const d = io(); expect(await main(['deploy', 'faq', 'dev'], d)).toBe(2);
    expect(d.stderr).toContain(NOT_AVAILABLE);
  });
});
