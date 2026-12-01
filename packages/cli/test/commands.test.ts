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
  it('the role is the server\'s answer (auth/me `can.labels`, Access capability 2), not worked out here', async () => {
    const me = { user: { email: 'a@acme.test', org: 'acme', role: 'owner' }, can: { roles: ['owner', 'qa'], labels: ['Owner', 'QA'] } };
    route({ 'GET /api/auth/me': me });
    const t = await run(['whoami'], ['GET /api/auth/me']);
    expect(t.stdout).toBe(`  a@acme.test · acme · role Owner, QA · ${base}\n`);
    route({ 'GET /api/auth/me': { user: { email: 'a@acme.test', org: 'acme', role: 'owner' }, can: { labels: [] } } });
    seen = [];
    expect((await run(['whoami'], ['GET /api/auth/me'])).stdout).toBe(`  a@acme.test · acme · ${base}\n`);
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
    // capability 6: the repository is the server's pointer (`repository`), not the project.yaml `repo:` text
    const r = { default: 'default', projects: [{ slug: 'default', type: 'steps', agents: ['a', 'b'], repository: { stored: 'organization' } }, { slug: 'my-first-project', type: 'steps', agents: ['hours-bot'], repo: 'github:acme/old@main', repository: { stored: 'own', label: 'acme/agents@main', kind: 'github' } }, { slug: 'stale', type: 'steps', agents: [], repo: 'hosted', repository: { stored: 'organization' } }] };
    route({ 'GET /api/projects': r });
    const t = await run(['projects'], ['GET /api/projects']);
    expect(t.stdout).toMatch(/default +2 agents · steps · default\n/);
    expect(t.stdout).toMatch(/my-first-project +1 agent · steps · repo acme\/agents@main\n/);
    expect(t.stdout).toMatch(/stale +0 agents · steps\n/);
    expect(t.stdout).not.toContain('github:acme/old');
    expect(await runJson(['projects'])).toEqual(r);
  });

  const SALES = { slug: 'sales', name: 'Sales desk', type: 'workflow', requireApproval: true, default: false, created: '2026-11-30T10:00:00.000Z', agents: ['seller'], environments: [], channels: [{ channel: 'chat', agent: 'seller' }], files: { root: 'projects/sales', project: 'projects/sales/project.yaml', requirements: 'projects/sales/requirements.md' } };
  it('capability 5: aka project <name> is a readable summary; --json the raw object', async () => {
    route({ 'GET /api/projects/sales': { project: SALES } });
    const t = await run(['project', 'sales'], ['GET /api/projects/sales']);
    expect(t.stdout).toMatch(/^Sales desk · sales · workflow\n/);
    expect(t.stdout).toMatch(/Human approval +on\n/);
    expect(t.stdout).toMatch(/Agents +seller\n/);
    expect(t.stdout).toMatch(/Environments +none\n/);
    expect(t.stdout).toMatch(/Channels +chat \(seller\)\n/);
    expect(t.stdout).toMatch(/Files +projects\/sales\/project\.yaml · projects\/sales\/requirements\.md\n/);
    expect(t.stdout).not.toContain('{');
    expect(await runJson(['project', 'sales'])).toEqual(SALES);
  });

  it('capability 5: aka new project sends Require human approval and makes the new project the current one', async () => {
    routes['POST /api/projects'] = () => ({ status: 201, json: { project: SALES, files: ['projects/sales/project.yaml'], open: 'build', agent: 'seller' } });
    const t = await run(['new', 'project', 'Sales', 'desk', '--type', 'workflow', '--agent', 'seller', '--require-approval'], ['POST /api/projects']);
    expect(seen[0].body).toEqual({ name: 'Sales desk', type: 'workflow', agent: 'seller', start: 'empty', requireApproval: true });
    expect(t.stdout).toContain('Created project sales');
    expect(t.stdout).toContain('Project: sales for every command (--project overrides it)');
    expect(readConfig(home).project).toBe('sales');
    // without the flag nothing about approval is sent (the server's default, as the console's form for other types)
    seen = [];
    await run(['new', 'project', 'Other', '--agent', 'other'], ['POST /api/projects']);
    expect(seen[0].body).toEqual({ name: 'Other', type: 'steps', agent: 'other', start: 'empty' });
  });

  it('capability 5: --require-approval without --type workflow is a usage error (exit 2), and nothing is sent', async () => {
    for (const argv of [['new', 'project', 'Sales', '--agent', 'seller', '--require-approval'], ['new', 'project', 'Sales', '--type', 'steps', '--agent', 'seller', '--require-approval']]) {
      seen = [];
      const t = await run(argv, [], { code: 2 });
      expect(t.stderr).toContain('--require-approval needs --type workflow (human approval is a Workflow option)');
      expect(t.stdout).not.toContain('Created project');
    }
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
  // capability 8: the console's Delete agent dialog, from the server's `delete` answer
  const DIALOG = {
    allowed: true, title: 'Delete agent', question: 'Delete hours-bot?',
    text: { keepMemory: 'Removes agents/hours-bot.md, … and its Inbox items. A new agent …', everything: 'Removes agents/hours-bot.md, … and its Inbox items, and its memory. A new agent …' },
    keepMemoryLabel: "Keep this agent's memory", keepMemoryDefault: true, confirm: { keepMemory: 'Delete, keep memory', everything: 'Delete everything' },
  };
  it('delete: asks the console\'s question and memory box, then the name; the wrong name deletes nothing', async () => {
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot': { ...D, delete: DIALOG } });
    signIn();
    const t = io();
    const asked: string[] = [];
    const answers = ['', 'hours'];
    t.ask = async (p) => { asked.push(p); return answers.shift() ?? null; };
    expect(await main(['hours-bot', 'delete'], t)).toBe(1);
    expect(calls()).toEqual(['GET /api/agents', 'GET /api/agents/hours-bot']);
    expect(t.stdout).toContain('Delete hours-bot?');
    expect(asked[0]).toContain("Keep this agent's memory? [Y/n]");
    // the box on by default (Enter): the console's text and button for keeping the memory
    expect(t.stdout).toContain(DIALOG.text.keepMemory);
    expect(asked[1]).toContain("Delete, keep memory? This can't be undone. Type the name to confirm:");
    expect(t.stdout).toContain('Not deleted.');
  });
  it('delete: the right name deletes it with the box\'s answer; --yes --json for scripts', async () => {
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot': { ...D, delete: DIALOG } });
    routes['DELETE /api/agents/hours-bot'] = (_b, url) => ({ json: { ok: true, keptMemory: url.searchParams.get('keepMemory') === '1', keptSessions: url.searchParams.get('keep') === 'sessions', sessionsRemoved: url.searchParams.get('keep') ? 0 : 2 } });
    let t = await run(['hours-bot', 'delete'], ['GET /api/agents', 'GET /api/agents/hours-bot', 'DELETE /api/agents/hours-bot'], { answers: ['n', 'hours-bot'] });
    expect(seen[2].query).toBe('');
    expect(t.stdout).toContain(DIALOG.text.everything);
    expect(t.stdout).toContain('✓ Deleted hours-bot · memory removed · 2 conversations');
    seen = [];
    t = await run(['hours-bot', 'delete'], ['GET /api/agents', 'GET /api/agents/hours-bot', 'DELETE /api/agents/hours-bot'], { answers: ['y', 'hours-bot'] });
    expect(seen[2].query).toBe('?keepMemory=1');
    expect(t.stdout).toContain('✓ Deleted hours-bot · memory kept · 2 conversations');
    // --yes: the console's default, the box on (memory kept)
    expect(await runJson(['hours-bot', 'delete', '--yes'])).toEqual({ ok: true, keptMemory: true, keptSessions: false, sessionsRemoved: 2 });
    expect(seen.at(-1)!.query).toBe('?keepMemory=1');
    expect(await runJson(['hours-bot', 'delete', '--yes', '--remove-memory'])).toEqual({ ok: true, keptMemory: false, keptSessions: false, sessionsRemoved: 2 });
    expect(seen.at(-1)!.query).toBe('');
  });
  it('delete: --keep-memory / --remove-memory answer the box (no question); never keep=sessions; both is a usage mistake', async () => {
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot': { ...D, delete: DIALOG }, 'DELETE /api/agents/hours-bot': { ok: true, keptMemory: true, memoryArchive: 'hours-bot@deleted-x', keptSessions: false, sessionsRemoved: 0, inboxClosed: 0 } });
    signIn();
    const t = io();
    const asked: string[] = [];
    t.ask = async (p) => { asked.push(p); return 'hours-bot'; };
    expect(await main(['hours-bot', 'delete', '--keep-memory'], t)).toBe(0);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('Delete, keep memory? ');
    expect(seen[2].query).toBe('?keepMemory=1');
    expect(t.stdout).toContain('✓ Deleted hours-bot · memory kept (archived as hours-bot@deleted-x)');
    seen = [];
    const r = io(); const asked2: string[] = [];
    r.ask = async (p) => { asked2.push(p); return 'hours-bot'; };
    expect(await main(['hours-bot', 'delete', '--remove-memory'], r)).toBe(0);
    expect(asked2).toHaveLength(1);
    expect(asked2[0]).toContain('Delete everything? ');
    expect(seen[2].query).toBe('');
    for (const argv of [['hours-bot', 'delete', '--keep-memory', '--remove-memory'], ['hours-bot', 'delete', '--keep-conversations']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
  });
  it('delete: who may not gets the console\'s faded title, nothing sent', async () => {
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot': { ...D, delete: { ...DIALOG, allowed: false, title: 'Delete agent · needs delete on Agents (you are Viewer)' } } });
    const t = await run(['hours-bot', 'delete', '--yes'], ['GET /api/agents', 'GET /api/agents/hours-bot'], { code: 1 });
    expect(t.stderr).toContain('✗ Delete agent · needs delete on Agents (you are Viewer)');
    expect(await main(['hours-bot', 'delete', 'extra'], io())).toBe(2);
  });
  it('show and agents: the console\'s Committed line from the server\'s lastChange', async () => {
    const at = '2026-11-30T17:14:00.000Z';
    const when = `${new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${String(new Date(at).getHours()).padStart(2, '0')}:${String(new Date(at).getMinutes()).padStart(2, '0')}`;
    route({ 'GET /api/agents': [{ ...AGENTS[0], lastChange: { file: 'agents/hours-bot.md', by: 'Maria Ruiz', version: 'v3', at } }], 'GET /api/agents/hours-bot': { ...D, lastChange: { file: 'agents/hours-bot.md', by: 'Maria Ruiz', version: 'v3', at } } });
    let t = await run(['hours-bot', 'show'], ['GET /api/agents', 'GET /api/agents/hours-bot']);
    expect(t.stdout).toMatch(new RegExp(`Committed +agents/hours-bot\\.md · Maria Ruiz · v3 · ${when}`));
    seen = [];
    t = await run(['agents'], ['GET /api/agents']);
    expect(t.stdout).toContain(`Maria Ruiz · v3 · ${when} ·`);
    // no history (a plain folder): the time alone, as the console
    seen = [];
    route({ 'GET /api/agents/hours-bot': { ...D, lastChange: { file: 'agents/hours-bot.md', at } } });
    t = await run(['hours-bot', 'show'], ['GET /api/agents', 'GET /api/agents/hours-bot']);
    expect(t.stdout).toMatch(new RegExp(`Committed +agents/hours-bot\\.md · ${when}\\n`));
  });
  it('packages: the console\'s Tool packages rows; remove asks nothing (as the console) and sends the console\'s call', async () => {
    const P = { agent: 'hours-bot', remove: { allowed: true, title: 'Remove package from this tool' }, packages: [
      { tool: 'pdf', npm: ['pdf-lib@1.17.1'], pip: [], labels: [], hash: 'h', installed: true, installedAt: '2026-11-19T10:00:00Z', status: 'ok', state: 'Installed 2026-11-19', removable: true },
      { tool: 'xl', npm: [], pip: ['openpyxl'], labels: [], hash: 'h2', installed: false, installedAt: null, status: 'not installed', state: 'Not installed yet; they install on the next run by someone in your organization', removable: false },
    ] };
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot/packages': P, 'DELETE /api/agents/hours-bot/packages/pdf': { ok: true } });
    let t = await run(['hours-bot', 'packages'], ['GET /api/agents', 'GET /api/agents/hours-bot/packages']);
    expect(t.stdout).toContain('Tool packages');
    expect(t.stdout).toMatch(/npm +pdf-lib +1\.17\.1 +ok +Installed 2026-11-19/);
    expect(t.stdout).toMatch(/pip +openpyxl +xl +not installed/);
    expect(t.stdout).toContain('aka hours-bot packages remove <tool>');
    seen = [];
    {
      signIn();
      const q = io(); let asked = 0;
      q.ask = async () => { asked++; return 'n'; };
      expect(await main(['hours-bot', 'packages', 'remove', 'pdf'], q)).toBe(0);
      expect(asked).toBe(0);
      expect(calls()).toEqual(['GET /api/agents', 'GET /api/agents/hours-bot/packages', 'DELETE /api/agents/hours-bot/packages/pdf']);
      expect(q.stdout).toContain('✓ Removed the packages of pdf');
    }
    // --yes is accepted and changes nothing
    seen = [];
    t = await run(['hours-bot', 'packages', 'remove', 'pdf', '--yes'], ['GET /api/agents', 'GET /api/agents/hours-bot/packages', 'DELETE /api/agents/hours-bot/packages/pdf']);
    expect(t.stdout).toContain('✓ Removed the packages of pdf');
    // not installed: the console shows no Remove; nothing sent
    seen = [];
    t = await run(['hours-bot', 'packages', 'remove', 'xl', '--yes'], ['GET /api/agents', 'GET /api/agents/hours-bot/packages'], { code: 1 });
    expect(t.stderr).toContain('No packages recorded for xl.');
    // who may not: the console's faded title
    seen = [];
    route({ 'GET /api/agents/hours-bot/packages': { ...P, remove: { allowed: false, title: 'Remove package from this tool · needs delete on Agents (you are Viewer)' } } });
    t = await run(['hours-bot', 'packages', 'remove', 'pdf', '--yes'], ['GET /api/agents', 'GET /api/agents/hours-bot/packages'], { code: 1 });
    expect(t.stderr).toContain('✗ Remove package from this tool · needs delete on Agents (you are Viewer)');
    seen = [];
    route({ 'GET /api/agents/hours-bot/packages': { agent: 'hours-bot', packages: [] } });
    t = await run(['hours-bot', 'packages'], ['GET /api/agents', 'GET /api/agents/hours-bot/packages']);
    expect(t.stdout).toContain('No packages. Libraries this agent’s tools bring show here once installed on your MCP server.');
    for (const argv of [['hours-bot', 'packages', 'remove'], ['hours-bot', 'packages', 'remove', 'a', 'b'], ['hours-bot', 'packages', 'extra']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
  });
  it('a command word is never taken for an agent name', async () => {
    signIn();
    const t = io();
    expect(await main(['project', 'p', 'show'], t)).toBe(2);
    expect(calls()).toEqual([]);
  });
});

describe('capability 9: agent configuration (steps, knowledge attach/detach)', () => {
  const FILE = { frontmatter: { name: 'hours-bot', description: 'x' }, steps: [{ n: 1, name: 'Ask' }], guardrails: [] };
  const STEPS = {
    agent: 'hours-bot', path: 'agents/hours-bot.md', diagnostics: [], save: { allowed: true, title: 'Save' }, file: FILE,
    handoff: { team: 'front-desk', via: ['chat'] }, guardrails: ['Never promise a time.'],
    steps: [
      { n: 1, name: 'Ask', mode: 'guided', says: 'Ask.', text: 'Ask what they need.', meta: [{ k: 'capture', v: 'need' }], lines: [], teamHandoff: ['if a person'], branches: [{ cond: 'done', to: 'resolve' }, { cond: 'else', to: 'step 2', else: true }], opens: true },
      { n: 2, name: 'Review', mode: 'guided', says: 'Review.', text: 'Review.', meta: [], lines: [{ k: 'handoff', target: 'front-desk', ch: 'Inbox', branches: [{ cond: 'if approved', to: 'step 3' }] }], teamHandoff: [], branches: [], opens: true },
    ],
  };
  const KNOW = {
    agent: 'hours-bot', path: 'agents/hours-bot.md', attach: { allowed: true, title: 'Attach' }, detach: { allowed: true, title: 'Detach' },
    sources: [{ id: 'faq', name: 'FAQ', sub: 'Website · 64 pages · daily', scope: 'own', chunks: '412 chunks', where: 'Every step', detachable: true }],
    available: [{ id: 'prices', name: 'Price list', sub: 'Uploads · 2 files · weekly', chunks: '1,200 chunks' }],
  };
  it('steps: the console\'s cards, hand-off and routing lines, Guardrails; --json is the server\'s view', async () => {
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot/steps': STEPS });
    const t = await run(['hours-bot', 'steps'], ['GET /api/agents', 'GET /api/agents/hours-bot/steps']);
    for (const s of ['hours-bot · Steps', 'edits write to agents/hours-bot.md', '1  Ask', 'Ask what they need.', 'capture need', 'handoff: front-desk · Chat', '↳ if a person → handoff', 'if done → resolve', 'else → step 2', 'handoff: front-desk · Inbox', '↳ if approved → step 3', 'Guardrails', 'Never promise a time.', 'aka hours-bot steps set --file steps.json']) expect(t.stdout).toContain(s);
    expect((await runJson(['hours-bot', 'steps'])).steps).toEqual(STEPS.steps);
    route({ 'GET /api/agents/hours-bot/steps': { ...STEPS, save: { allowed: false, title: 'Save · needs write on Agents (you are Viewer)' } } });
    seen = [];
    expect((await run(['hours-bot', 'steps'], ['GET /api/agents', 'GET /api/agents/hours-bot/steps'])).stdout).not.toContain('steps set');
    for (const argv of [['hours-bot', 'steps', 'extra'], ['hours-bot', 'steps', 'set'], ['hours-bot', 'steps', 'set', 'x']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
  });
  it('steps set: asks, then the console\'s Save (PUT …/steps) with { file } from steps --json or { markdown }; a Viewer is refused before sending', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'aka-steps-'));
    const json = path.join(dir, 'steps.json'); const md = path.join(dir, 'hours-bot.md');
    writeFileSync(json, JSON.stringify(STEPS)); writeFileSync(md, '---\nname: hours-bot\n---\n');
    let sent: unknown;
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot/steps': STEPS });
    routes['PUT /api/agents/hours-bot/steps'] = (b) => { sent = b; return { json: { path: 'agents/hours-bot.md', mtime: 'now', diagnostics: [{ level: 'warning', message: 'no teams.yaml', line: 2 }], message: 'Edited steps in the builder' } }; };
    let t = await run(['hours-bot', 'steps', 'set', '--file', json], ['GET /api/agents', 'GET /api/agents/hours-bot/steps'], { code: 1, answers: ['n'] });
    expect(t.stdout).toContain('Not saved.');
    seen = [];
    t = await run(['hours-bot', 'steps', 'set', '--file', json], ['GET /api/agents', 'GET /api/agents/hours-bot/steps', 'PUT /api/agents/hours-bot/steps'], { answers: ['y'] });
    expect(sent).toEqual({ file: FILE });
    expect(t.stdout).toContain('✓ Saved agents/hours-bot.md');
    expect(t.stdout).toContain('line 2: no teams.yaml');
    seen = [];
    await run(['hours-bot', 'steps', 'set', '--file', md, '--yes'], ['GET /api/agents', 'GET /api/agents/hours-bot/steps', 'PUT /api/agents/hours-bot/steps']);
    expect(sent).toEqual({ markdown: '---\nname: hours-bot\n---\n' });
    route({ 'GET /api/agents/hours-bot/steps': { ...STEPS, save: { allowed: false, title: 'Save · needs write on Agents (you are Viewer)' } } });
    seen = [];
    t = await run(['hours-bot', 'steps', 'set', '--file', json, '--yes'], ['GET /api/agents', 'GET /api/agents/hours-bot/steps'], { code: 1 });
    expect(t.stderr).toContain('Save · needs write on Agents (you are Viewer)');
    expect(await main(['hours-bot', 'steps', 'set', '--file', path.join(dir, 'missing.md')], io())).toBe(2);
    rmSync(dir, { recursive: true, force: true });
  });
  it('knowledge: the sources card; attach / detach ask nothing and send the console\'s call; the server\'s message is printed', async () => {
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot/knowledge': KNOW, 'POST /api/agents/hours-bot/knowledge/attach': { path: 'agents/hours-bot.md', mtime: 'now', diagnostics: [], message: 'Attached Price list to hours-bot', source: 'prices' }, 'POST /api/agents/hours-bot/knowledge/detach': { path: 'agents/hours-bot.md', mtime: 'now', diagnostics: [], message: 'Detached faq from hours-bot', source: 'faq' } });
    let t = await run(['hours-bot', 'knowledge'], ['GET /api/agents', 'GET /api/agents/hours-bot/knowledge']);
    for (const s of ['Sources for hours-bot', 'FAQ', 'Website · 64 pages · daily', 'own', '412 chunks', 'Every step', 'Available in this workspace', 'Price list', '(prices)', 'aka hours-bot knowledge attach <source>', 'aka hours-bot knowledge detach <source>']) expect(t.stdout).toContain(s);
    seen = [];
    t = await run(['hours-bot', 'knowledge', 'attach', 'prices'], ['GET /api/agents', 'GET /api/agents/hours-bot/knowledge', 'POST /api/agents/hours-bot/knowledge/attach']);
    expect(seen[2].body).toEqual({ source: 'prices' });
    expect(t.stdout).toContain('✓ Attached Price list to hours-bot');
    seen = [];
    t = await run(['hours-bot', 'knowledge', 'detach', 'faq'], ['GET /api/agents', 'GET /api/agents/hours-bot/knowledge', 'POST /api/agents/hours-bot/knowledge/detach']);
    expect(t.stdout).toContain('✓ Detached faq from hours-bot');
    route({ 'GET /api/agents/hours-bot/knowledge': { ...KNOW, sources: [], available: [], empty: 'hours-bot lists no knowledge. Attach a source below, or add `- knowledge: <id>` to a step.', attach: { allowed: false, title: 'Attach · needs write on Agents (you are Viewer)' } } });
    seen = [];
    t = await run(['hours-bot', 'knowledge'], ['GET /api/agents', 'GET /api/agents/hours-bot/knowledge']);
    expect(t.stdout).toContain('hours-bot lists no knowledge.');
    seen = [];
    t = await run(['hours-bot', 'knowledge', 'attach', 'prices'], ['GET /api/agents', 'GET /api/agents/hours-bot/knowledge'], { code: 1 });
    expect(t.stderr).toContain('Attach · needs write on Agents (you are Viewer)');
    for (const argv of [['hours-bot', 'knowledge', 'attach'], ['hours-bot', 'knowledge', 'detach', 'a', 'b'], ['hours-bot', 'knowledge', 'extra']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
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

describe('capability 3: members, groups and roles on the one route shape', () => {
  const MEMBERS = {
    members: [
      { email: 'boss@acme.test', role: 'owner', roles: ['owner'], labels: ['Owner'], direct: ['owner'], directLabels: ['Owner'], projectRoles: [], viaGroups: [] },
      { email: 'vi@acme.test', role: 'viewer', roles: ['viewer'], labels: ['Viewer'], direct: ['viewer', 'release-manager'], directLabels: ['Viewer', 'Release manager'], projectRoles: ['release-manager'], viaGroups: [{ id: 'qa-team', group: 'QA team', roles: ['developer', 'qa'], labels: ['Developer', 'QA'] }] },
    ],
    invites: [{ email: 'new@acme.test', role: 'qa', roles: ['qa'], labels: ['QA'], by: 'boss@acme.test', at: '2026-11-20T10:00:00Z' }],
    project: 'default',
    assignments: [{ type: 'person', id: 'vi@acme.test', orgRoles: ['viewer'], orgLabels: ['Viewer'], projectRoles: ['release-manager'], projectLabels: ['Release manager'], roles: ['viewer', 'release-manager'], labels: ['Viewer', 'Release manager'] }],
    roleChoices: [{ id: 'owner', label: 'Owner' }],
  };
  const GROUP = { id: 'qa-team', name: 'QA team', source: 'local', externalId: null, members: ['vi@acme.test'], roles: ['developer'], labels: ['Developer'] };
  it('members remove: asks as the console does, then removes; --yes skips the question; an invitation is withdrawn', async () => {
    route({ 'GET /api/org/members': MEMBERS, 'DELETE /api/org/members/vi%40acme.test': { ok: true, removed: 'member' }, 'DELETE /api/org/members/new%40acme.test': { ok: true, removed: 'invite' } });
    let t = await run(['members', 'remove', 'vi@acme.test'], ['GET /api/org/members', 'DELETE /api/org/members/vi%40acme.test'], { answers: ['y'] });
    expect(t.stdout).toContain('✓ Removed vi@acme.test');
    seen = [];
    t = await run(['members', 'remove', 'vi@acme.test'], ['GET /api/org/members'], { code: 1, answers: ['n'] });
    expect(t.stdout).toContain('Not removed.');
    seen = [];
    t = await run(['members', 'remove', 'new@acme.test', '--yes'], ['GET /api/org/members', 'DELETE /api/org/members/new%40acme.test']);
    expect(t.stdout).toContain('✓ Withdrew new@acme.test');
    seen = [];
    t = await run(['members', 'remove', 'nobody@acme.test', '--yes'], ['GET /api/org/members'], { code: 1 });
    expect(t.stderr).toContain('nobody@acme.test is not a member or invited.');
    expect(await main(['members', 'remove'], io())).toBe(2);
  });
  it('members role: PATCH { roles } as the console\'s Edit roles; the server\'s refusal passes through (exit 1)', async () => {
    route({ 'PATCH /api/org/members/vi%40acme.test': { ok: true, member: { ...MEMBERS.members[1], roles: ['qa', 'viewer'], labels: ['QA', 'Viewer'] } } });
    const t = await run(['members', 'role', 'vi@acme.test', 'qa,viewer'], ['PATCH /api/org/members/vi%40acme.test']);
    expect(seen[0].body).toEqual({ roles: ['qa', 'viewer'] });
    expect(t.stdout).toContain('✓ Saved the roles of vi@acme.test · QA, Viewer');
    routes['PATCH /api/org/members/boss%40acme.test'] = () => ({ status: 403, json: { error: 'forbidden', message: 'Edit roles · nobody changes their own roles or grants' } });
    seen = [];
    const r = await run(['members', 'role', 'boss@acme.test', 'viewer'], ['PATCH /api/org/members/boss%40acme.test'], { code: 1 });
    expect(r.stderr).toContain('nobody changes their own roles');
    expect(await main(['members', 'role', 'vi@acme.test'], io())).toBe(2);
  });
  it('groups: list, create, add, remove, delete, each on /api/org/groups as the console', async () => {
    route({ 'GET /api/org/groups': { groups: [GROUP] }, 'GET /api/org/groups/qa-team': { group: GROUP }, 'POST /api/org/groups': { ok: true, group: { ...GROUP, id: 'ops', name: 'Ops team', members: ['a@acme.test', 'b@acme.test'], roles: ['viewer', 'qa'], labels: ['Viewer', 'QA'] } }, 'DELETE /api/org/groups/qa-team': { ok: true } });
    routes['PATCH /api/org/groups/qa-team'] = (body) => ({ json: { ok: true, group: { ...GROUP, members: (body as { members: string[] }).members } } });
    let t = await run(['groups'], ['GET /api/org/groups']);
    expect(t.stdout).toMatch(/QA team +qa-team · 1 member · Developer/);
    expect(await runJson(['groups'])).toEqual({ groups: [GROUP] });
    seen = [];
    t = await run(['groups', 'create', 'Ops', 'team', '--role', 'viewer,qa', '--members', 'a@acme.test, b@acme.test'], ['POST /api/org/groups']);
    expect(seen[0].body).toEqual({ name: 'Ops team', source: 'local', members: ['a@acme.test', 'b@acme.test'], roles: ['viewer', 'qa'] });
    expect(t.stdout).toContain('✓ Created Ops team · ops · 2 members · Viewer, QA');
    seen = [];
    t = await run(['groups', 'add', 'qa-team', 'new@acme.test'], ['GET /api/org/groups/qa-team', 'PATCH /api/org/groups/qa-team']);
    expect(seen[1].body).toEqual({ members: ['vi@acme.test', 'new@acme.test'] });
    expect(t.stdout).toContain('✓ Saved QA team · 2 members');
    seen = [];
    t = await run(['groups', 'remove', 'qa-team', 'VI@acme.test'], ['GET /api/org/groups/qa-team', 'PATCH /api/org/groups/qa-team']);
    expect(seen[1].body).toEqual({ members: [] });
    seen = [];
    t = await run(['groups', 'remove', 'qa-team', 'x@acme.test'], ['GET /api/org/groups/qa-team'], { code: 1 });
    expect(t.stderr).toContain('x@acme.test is not in QA team.');
    seen = [];
    t = await run(['groups', 'delete', 'qa-team'], ['GET /api/org/groups/qa-team', 'DELETE /api/org/groups/qa-team'], { answers: ['yes'] });
    expect(t.stdout).toContain('✓ Deleted QA team');
    seen = [];
    await run(['groups', 'delete', 'qa-team'], ['GET /api/org/groups/qa-team'], { code: 1, answers: [''] });
    for (const argv of [['groups', 'create', 'X'], ['groups', 'delete'], ['groups', 'add', 'qa-team'], ['groups', 'nope']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
  });
  it('roles: the roles table as the Roles and permissions screen; roles <email>: that person\'s roles as the server merged them', async () => {
    const TABLE = { sections: ['Requirements', 'Agents'], roles: [{ id: 'owner', label: 'Owner', description: 'all', cells: ['rwd', 'rwd'] }, { id: 'viewer', label: 'Viewer', description: 'read', cells: ['r--', '---'] }] };
    route({ 'GET /api/access/roles-table': TABLE, 'GET /api/org/members': MEMBERS });
    let t = await run(['roles'], ['GET /api/access/roles-table']);
    expect(t.stdout).toMatch(/Role +Req Age\n/);
    expect(t.stdout).toMatch(/Owner +rwd rwd\n/);
    expect(t.stdout).toMatch(/Viewer +r-- +---\n/);
    expect(t.stdout).toContain('Columns: Requirements · Agents.');
    expect(await runJson(['roles'])).toEqual(TABLE);
    seen = [];
    t = await run(['roles', 'vi@acme.test'], ['GET /api/org/members']);
    expect(t.stdout).toMatch(/Organization +Viewer\n/);
    expect(t.stdout).toMatch(/Project default +Release manager\n/);
    expect(t.stdout).toMatch(/Through groups +Developer, QA from QA team\n/);
    expect(t.stdout).toMatch(/In default +Viewer, Release manager\n/);
    expect(await runJson(['roles', 'vi@acme.test'])).toEqual(MEMBERS.members[1]);
    seen = [];
    t = await run(['roles', 'new@acme.test'], ['GET /api/org/members']);
    expect(t.stdout).toMatch(/Invited +QA\n/);
    seen = [];
    t = await run(['roles', 'nobody@acme.test'], ['GET /api/org/members'], { code: 1 });
    expect(t.stderr).toContain('nobody@acme.test is not a member or invited.');
  });
  it('help lists groups and roles under Team; signed out they say so and call nothing', async () => {
    const t = io();
    expect(await main(['help'], t)).toBe(0);
    expect(t.stdout).toMatch(/Team +members · groups · roles · keys · audit/);
    const h = io(); expect(await main(['help', 'groups'], h)).toBe(0);
    for (const u of ['aka groups [--json]', 'aka groups create <name>', 'aka groups delete <id>', 'aka groups add <id> <email>', 'aka groups remove <id> <email>']) expect(h.stdout).toContain(u);
    const m = io(); expect(await main(['help', 'members'], m)).toBe(0);
    for (const u of ['aka members remove <email>', 'aka members role <email> <role>']) expect(m.stdout).toContain(u);
    for (const argv of [['groups'], ['roles'], ['members', 'remove', 'x@acme.test'], ['groups', 'create', 'X', '--role', 'qa']]) { const s = io(); expect(await main(argv, s), argv.join(' ')).toBe(2); expect(s.stderr).toContain('aka login'); }
    expect(seen).toHaveLength(0);
  });
});

describe('capability 4: aka policy, as the console\'s Roles and permissions screen and Roles policy panel', () => {
  const VIEW = { version: 1, issued: '2026-11-23', org: '*', status: 'default', source: 'image', matrix: { sections: ['Requirements', 'Agents'], roles: [{ id: 'owner', label: 'Owner', description: 'all', cells: ['rwd', 'rwd'] }, { id: 'viewer', label: 'Viewer', description: 'read', cells: ['r--', '---'] }] }, rules: ['r1'], statusLabel: 'signed default (from the image)', sourceLabel: 'the runtime image' };
  const PENDING = { items: [{ id: 'org-abc', scope: 'org', file: '.agentkubeapp/policy/grants.yaml', detected: '2026-11-20T10:00:00Z', source: 'x', diff: { added: ['org_roles: lee@acme.test admin'], removed: ['org_roles: kim@acme.test viewer'] } }] };
  it('aka policy: the policy line in the server\'s words, then the matrix; --json is the answer', async () => {
    route({ 'GET /api/policy': VIEW });
    const t = await run(['policy'], ['GET /api/policy']);
    expect(t.stdout).toMatch(/Roles policy +version 1 · signed Nov 23, 2026 · signed default \(from the image\) · from the runtime image\n/);
    expect(t.stdout).toMatch(/Owner +rwd rwd\n/);
    expect(t.stdout).toContain('Columns: Requirements · Agents.');
    expect(await runJson(['policy'])).toEqual(VIEW);
    route({ 'GET /api/policy': { ...VIEW, status: 'tampered', statusLabel: 'changed · not signed by AgentKubeApp', alert: 'roles.md does not verify' } });
    seen = [];
    const a = await run(['policy'], ['GET /api/policy']);
    expect(a.stdout).toContain('changed · not signed by AgentKubeApp');
    expect(a.stdout).toContain('✗ roles.md does not verify');
  });
  it('aka policy sync: POST /api/policy/sync; offline in the console\'s words (exit 1); a refusal is the server\'s', async () => {
    route({ 'POST /api/policy/sync': VIEW });
    let t = await run(['policy', 'sync'], ['POST /api/policy/sync']);
    expect(t.stdout).toContain('✓ Synced: the latest signed policy is in force');
    routes['POST /api/policy/sync'] = () => ({ status: 503, json: { error: 'offline', message: 'no policy address is set (CONTROL_POLICY_URL)' } });
    seen = [];
    t = await run(['policy', 'sync'], ['POST /api/policy/sync'], { code: 1 });
    expect(t.stderr).toContain('✗ Offline: the latest signed policy could not be fetched. Import it instead. (no policy address is set (CONTROL_POLICY_URL))');
    routes['POST /api/policy/sync'] = () => ({ status: 403, json: { error: 'forbidden', need: 'settings.write', message: 'Sync now · needs Owner or Admin (you are Viewer)' } });
    seen = [];
    t = await run(['policy', 'sync'], ['POST /api/policy/sync'], { code: 1 });
    expect(t.stderr).toContain('✗ Error 403: Sync now · needs Owner or Admin (you are Viewer)');
  });
  it('aka policy import <file>: the file as it is, text/markdown, as the console sends it; a refusal is the server\'s', async () => {
    const file = path.join(home, 'roles.md');
    writeFileSync(file, '---\norg: "*"\nversion: 1\n---\n# Roles\n');
    route({ 'POST /api/policy/import': VIEW });
    let t = await run(['policy', 'import', file], ['POST /api/policy/import']);
    expect(seen[0].type).toBe('text/markdown');
    expect(seen[0].raw).toBe('---\norg: "*"\nversion: 1\n---\n# Roles\n');
    expect(t.stdout).toContain('✓ Imported roles.md');
    routes['POST /api/policy/import'] = () => ({ status: 400, json: { error: 'roles.md signature does not verify', reason: 'bad signature' } });
    seen = [];
    t = await run(['policy', 'import', file], ['POST /api/policy/import'], { code: 1 });
    expect(t.stderr).toContain('✗ Error 400: roles.md signature does not verify');
    expect(await main(['policy', 'import'], io())).toBe(2);
    expect(await main(['policy', 'import', path.join(home, 'missing.md')], io())).toBe(2);
  });
  it('aka policy pending / approve / reject: the console\'s list and buttons, on the same routes', async () => {
    route({ 'GET /api/policy/pending': PENDING, 'POST /api/policy/pending/org-abc/approve': { ok: true, items: [] }, 'POST /api/policy/pending/org-abc/reject': { ok: true, items: [] } });
    let t = await run(['policy', 'pending'], ['GET /api/policy/pending']);
    expect(t.stdout).toContain('.agentkubeapp/policy/grants.yaml · organization · detected Nov 20, 2026 · org-abc');
    expect(t.stdout).toContain('+ org_roles: lee@acme.test admin');
    expect(t.stdout).toContain('− org_roles: kim@acme.test viewer');
    expect(await runJson(['policy', 'pending'])).toEqual(PENDING);
    seen = [];
    t = await run(['policy', 'approve', 'org-abc'], ['GET /api/policy/pending', 'POST /api/policy/pending/org-abc/approve']);
    expect(t.stdout).toContain('✓ Approved: .agentkubeapp/policy/grants.yaml applied');
    seen = [];
    t = await run(['policy', 'reject', 'org-abc'], ['GET /api/policy/pending', 'POST /api/policy/pending/org-abc/reject']);
    expect(t.stdout).toContain('✓ Rejected: .agentkubeapp/policy/grants.yaml restored');
    // A Viewer: the list is refused (and skipped); the approve refusal is the server's own
    routes['GET /api/policy/pending'] = () => ({ status: 403, json: { error: 'forbidden', message: 'Pending grant changes · needs Owner or Admin (you are Viewer)' } });
    routes['POST /api/policy/pending/org-abc/approve'] = () => ({ status: 403, json: { error: 'forbidden', message: 'Approve · needs Owner (you are Viewer)' } });
    seen = [];
    t = await run(['policy', 'approve', 'org-abc'], ['GET /api/policy/pending', 'POST /api/policy/pending/org-abc/approve'], { code: 1 });
    expect(t.stderr).toContain('✗ Error 403: Approve · needs Owner (you are Viewer)');
    route({ 'GET /api/policy/pending': { items: [] } });
    seen = [];
    t = await run(['policy', 'pending'], ['GET /api/policy/pending']);
    expect(t.stdout).toContain('No pending grant changes · every grant change went through AgentKubeApp');
    for (const argv of [['policy', 'approve'], ['policy', 'reject', 'a', 'b'], ['policy', 'nope'], ['policy', 'pending', 'x']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
  });
  it('aka policy scheduled / cancel: the routes; the server answers who may', async () => {
    route({ 'GET /api/policy/scheduled': { items: [{ id: 'sched_1', email: 'boss@acme.test', roles: null, due: '2026-12-01T10:00:00Z', by: 'rec@acme.test', at: '2026-11-30T10:00:00Z', change: 'remove boss@acme.test' }] }, 'POST /api/policy/scheduled/sched_1/cancel': { ok: true } });
    let t = await run(['policy', 'scheduled'], ['GET /api/policy/scheduled']);
    // `change` is the server's words; the CLI works nothing out
    expect(t.stdout).toMatch(/sched_1 +remove boss@acme.test · due Dec 1, 2026 · by rec@acme.test\n/);
    seen = [];
    t = await run(['policy', 'cancel', 'sched_1'], ['POST /api/policy/scheduled/sched_1/cancel'], { answers: ['y'] });
    expect(t.stdout).toContain('✓ Cancelled sched_1');
    seen = [];
    t = await run(['policy', 'cancel', 'sched_1'], [], { code: 1, answers: ['n'] });
    expect(t.stdout).toContain('Not cancelled.');
    seen = [];
    await run(['policy', 'cancel', 'sched_1', '--yes'], ['POST /api/policy/scheduled/sched_1/cancel']);
    route({ 'GET /api/policy/scheduled': { items: [] } });
    seen = [];
    t = await run(['policy', 'scheduled'], ['GET /api/policy/scheduled']);
    expect(t.stdout).toContain('No scheduled changes.');
    expect(await main(['policy', 'cancel'], io())).toBe(2);
  });
  it('help has a Policy group; aka help policy lists every usage; signed out they say so and call nothing', async () => {
    const t = io();
    expect(await main(['help'], t)).toBe(0);
    expect(t.stdout).toMatch(/Policy +policy · policy sync · policy import <file> · policy pending · policy approve\|reject <id> · policy scheduled · policy cancel <id>/);
    const h = io(); expect(await main(['help', 'policy'], h)).toBe(0);
    for (const u of ['aka policy [--json]', 'aka policy sync', 'aka policy import <file>', 'aka policy pending', 'aka policy approve <id>', 'aka policy reject <id>', 'aka policy scheduled', 'aka policy cancel <id>']) expect(h.stdout).toContain(u);
    for (const argv of [['policy'], ['policy', 'sync'], ['policy', 'pending'], ['policy', 'approve', 'x']]) { const s = io(); expect(await main(argv, s), argv.join(' ')).toBe(2); expect(s.stderr).toContain('aka login'); }
    expect(seen).toHaveLength(0);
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

// ---- capability 6, Project repository ----------------------------------------------------------------------------------
describe('capability 6: aka project <name> repo / connect github / disconnect github', () => {
  const LINE_GH = { state: 'not-connected', kind: 'github', title: 'Stored in the organization repository', note: 'Connect GitHub for this project to keep its files in its own repository.', connect: { label: 'Connect GitHub for this project', allowed: true, title: 'Connect GitHub for this project' } };
  const BASE = { project: 'sales', stored: 'organization', where: 'the organization record', connect: { available: true, kind: 'github', allowed: true } };
  const OWN = { project: 'sales', stored: 'own', repo: { kind: 'github', owner: 'acme', repo: 'sales', branch: 'main' }, label: 'acme/sales@main', source: 'api', where: 'the organization record', connect: { available: true, kind: 'github', allowed: true }, line: { state: 'connected', kind: 'github', title: 'Connected to GitHub', note: "This project's files are saved to its own repository.", repository: { label: 'acme/sales@main', url: 'https://github.com/acme/sales/tree/main' }, disconnect: { label: 'Disconnect', allowed: true, title: 'Move the files back into the organization repository', question: "Move sales's files back into the organization repository and disconnect acme/sales@main?" } } };

  it('repo: the server\'s line, where it is kept and the organization\'s GitHub line; --json the answer', async () => {
    const s = { ...BASE, line: LINE_GH, organization: { state: 'connected', title: 'Connected to GitHub', note: "Your agent files are saved to your organization's repository." } };
    route({ 'GET /api/projects/sales/repo': s });
    const t = await run(['project', 'sales', 'repo'], ['GET /api/projects/sales/repo']);
    expect(t.stdout).toContain('sales  Stored in the organization repository');
    expect(t.stdout).toContain('Connect GitHub for this project to keep its files in its own repository.');
    expect(t.stdout).toMatch(/Where +the organization record/);
    expect(t.stdout).toMatch(/Organization +Connected to GitHub · Your agent files are saved to your organization's repository\./);
    expect(t.stdout).toContain('aka project sales connect github');
    expect(await runJson(['project', 'sales', 'repo'])).toEqual(s);
  });

  it('connect github: the organization not linked yet → the console\'s words and the Repository page, nothing sent', async () => {
    route({ 'GET /api/projects/sales/repo': { ...BASE, connect: { available: false, kind: 'github', allowed: true, reason: 'org-not-connected' }, line: { state: 'org-not-connected', kind: 'github', title: 'Stored in the organization repository', note: 'Connect GitHub for the organization first (Settings › Repository); then this project can keep its own repository.' } } });
    const t = await run(['project', 'sales', 'connect', 'github'], ['GET /api/projects/sales/repo'], { code: 1 });
    expect(t.stderr).toContain('Connect GitHub for the organization first (Settings › Repository)');
    expect(t.stderr).toContain(`${base}/repository`);
  });

  it('connect github: GitHub not set up on this deployment → says so with the console\'s page, nothing sent', async () => {
    route({ 'GET /api/projects/sales/repo': { ...BASE, connect: { available: true, kind: 'hosted', allowed: true }, line: { state: 'not-connected', kind: 'hosted', title: 'Stored in the organization repository', note: "Connect a repository to keep this project's files apart from the organization's.", connect: { label: 'Connect a repository for this project', allowed: true, title: 'Connect a repository for this project' }, github: 'GitHub is not set up on this deployment.' }, organization: { state: 'unconfigured', title: 'GitHub is not set up on this deployment. Your agent files are kept in your hosted workspace.' } } });
    const t = await run(['project', 'sales', 'connect', 'github'], ['GET /api/projects/sales/repo'], { code: 1 });
    expect(t.stderr).toContain('✗ GitHub is not set up on this deployment.');
    expect(t.stderr).toContain(`${base}/p/sales/project-repository`);
  });

  it('connect github: lists the choices, asks, then sends the console\'s Connect (move) with the branch', async () => {
    route({ 'GET /api/projects/sales/repo': { ...BASE, line: LINE_GH }, 'GET /api/projects/sales/repo/choices': { project: 'sales', choices: [{ id: 'acme/agents', label: 'acme/agents', owner: 'acme', repo: 'agents', branch: 'main', inUse: 'the organization' }, { id: 'acme/sales', label: 'acme/sales', owner: 'acme', repo: 'sales', branch: 'trunk', private: true }] } });
    routes['PUT /api/projects/sales/repo'] = () => ({ json: { ok: true, project: 'sales', stored: 'own', label: 'acme/sales@trunk', moved: { direction: 'in', files: 4, agents: [], skills: [], tools: [], knowledge: [], teams: [] } } });
    let t = await run(['project', 'sales', 'connect', 'github'], ['GET /api/projects/sales/repo', 'GET /api/projects/sales/repo/choices'], { code: 1, answers: ['2', 'n'] });
    expect(t.stdout).toContain('acme/agents');
    expect(t.stdout).toContain('in use: the organization');
    expect(t.stdout).toContain('Not connected.');
    seen = [];
    t = await run(['project', 'sales', 'connect', 'github'], ['GET /api/projects/sales/repo', 'GET /api/projects/sales/repo/choices', 'PUT /api/projects/sales/repo', 'GET /api/projects/sales/repo'], { answers: ['2', 'y'] });
    expect(seen.find((x) => x.method === 'PUT')?.body).toEqual({ github: { owner: 'acme', repo: 'sales', branch: 'trunk' }, move: true });
    expect(t.stdout).toContain('Connected acme/sales@trunk');
    seen = [];
    await run(['project', 'sales', 'connect', 'github', 'acme/sales', '--branch', 'dev', '--yes'], ['GET /api/projects/sales/repo', 'GET /api/projects/sales/repo/choices', 'PUT /api/projects/sales/repo', 'GET /api/projects/sales/repo']);
    expect(seen.find((x) => x.method === 'PUT')?.body).toEqual({ github: { owner: 'acme', repo: 'sales', branch: 'dev' }, move: true });
  });

  it('connect github: who may not connect gets the server\'s refusal', async () => {
    route({ 'GET /api/projects/sales/repo': { ...BASE, line: LINE_GH } });
    routes['GET /api/projects/sales/repo/choices'] = () => ({ status: 403, json: { error: 'forbidden', message: 'Connect a repository for project sales · needs the Project manager or Developer role in the project' } });
    const t = await run(['project', 'sales', 'connect', 'github'], ['GET /api/projects/sales/repo', 'GET /api/projects/sales/repo/choices'], { code: 1 });
    expect(t.stderr).toContain('Connect a repository for project sales');
  });

  it('disconnect github: the console\'s question, then DELETE ?move=1; nothing to disconnect says so', async () => {
    route({ 'GET /api/projects/sales/repo': OWN });
    routes['DELETE /api/projects/sales/repo'] = () => ({ json: { ok: true, project: 'sales', removed: true, stored: 'organization', moved: { direction: 'out', files: 4, agents: [], skills: [], tools: [], knowledge: [], teams: [] } } });
    let t = await run(['project', 'sales', 'disconnect', 'github'], ['GET /api/projects/sales/repo'], { code: 1, answers: ['n'] });
    expect(t.stdout).toContain('Not disconnected.');
    seen = [];
    t = await run(['project', 'sales', 'disconnect', 'github', '--yes'], ['GET /api/projects/sales/repo', 'DELETE /api/projects/sales/repo', 'GET /api/projects/sales/repo']);
    expect(seen.find((x) => x.method === 'DELETE')?.query).toBe('?move=1');
    expect(t.stdout).toContain('Disconnected acme/sales@main');
    seen = [];
    route({ 'GET /api/projects/sales/repo': { ...BASE, line: LINE_GH } });
    t = await run(['project', 'sales', 'disconnect', 'github'], ['GET /api/projects/sales/repo'], { code: 1 });
    expect(t.stderr).toContain('nothing to disconnect');
  });

  it('usage mistakes exit 2', async () => {
    signIn();
    for (const argv of [['project', 'sales', 'connect'], ['project', 'sales', 'connect', 'gitlab'], ['project', 'sales', 'disconnect', 'github', 'x'], ['project', 'sales', 'repo', 'extra']]) expect(await main(argv, io())).toBe(2);
  });

  it('aka connect github opens the console\'s Repository page (not Channels), with the organization\'s line', async () => {
    route({ 'GET /api/projects/default/repo': { ...BASE, project: 'default', organization: { state: 'unconfigured', title: 'GitHub is not set up on this deployment. Your agent files are kept in your hosted workspace.' } } });
    signIn();
    const t = io(); let opened = '';
    t.open = (u: string) => { opened = u; };
    expect(await main(['connect', 'github'], t)).toBe(0);
    expect(opened).toBe(`${base}/repository`);
    expect(t.stdout).toContain('GitHub is not set up on this deployment.');
  });
});

describe('capability 6: aka project <name> connect repository (the console\'s "Connect a repository for this project")', () => {
  const HOSTED = { project: 'sales', stored: 'organization', where: 'the organization record', connect: { available: true, kind: 'hosted', allowed: true }, line: { state: 'not-connected', kind: 'hosted', title: 'Stored in the organization repository', note: "Connect a repository to keep this project's files apart from the organization's.", connect: { label: 'Connect a repository for this project', allowed: true, title: 'Connect a repository for this project' }, github: 'GitHub is not set up on this deployment.' } };
  const CONNECTED = { ...HOSTED, stored: 'own', repo: { kind: 'hosted' }, label: 'a folder kept by the service', source: 'api', line: { state: 'connected', kind: 'hosted', title: 'In its own repository', note: "This project's files are saved to its own repository.", repository: { label: 'a folder kept by the service' }, disconnect: { label: 'Disconnect', allowed: true, title: 'Move the files back into the organization repository', question: "Move sales's files back into the organization repository and disconnect a folder kept by the service?" } } };

  it('hosted without GitHub: asks with the console\'s label, then the console\'s request (PUT with move, no body), then the line', async () => {
    let n = 0;
    routes['GET /api/projects/sales/repo'] = () => ({ json: n++ === 0 ? HOSTED : CONNECTED });
    routes['PUT /api/projects/sales/repo'] = () => ({ json: { ok: true, project: 'sales', stored: 'own', label: 'a folder kept by the service', moved: { direction: 'in', files: 2, agents: [], skills: [], tools: [], knowledge: [], teams: [] } } });
    let t = await run(['project', 'sales', 'connect', 'repository'], ['GET /api/projects/sales/repo'], { code: 1, answers: ['n'] });
    expect(t.stdout).toContain('Not connected.');
    seen = []; n = 0;
    t = await run(['project', 'sales', 'connect', 'repository'], ['GET /api/projects/sales/repo', 'PUT /api/projects/sales/repo', 'GET /api/projects/sales/repo'], { answers: ['y'] });
    expect(seen.find((x) => x.method === 'PUT')?.body).toEqual({ move: true });
    expect(t.stdout).toContain('Connected a folder kept by the service · 2 files moved');
    expect(t.stdout).toContain('sales  In its own repository a folder kept by the service');
  });

  it('self-hosted: the folders from the server, the one picked sent as { dir }', async () => {
    const DIR = { ...HOSTED, connect: { available: true, kind: 'dir', allowed: true }, line: { ...HOSTED.line, kind: 'dir' } };
    route({ 'GET /api/projects/sales/repo': DIR, 'GET /api/projects/sales/repo/choices': { project: 'sales', choices: [{ id: '/r/sales', label: 'sales', dir: '/r/sales' }] } });
    routes['PUT /api/projects/sales/repo'] = () => ({ json: { ok: true, project: 'sales', stored: 'own', label: '/r/sales' } });
    await run(['project', 'sales', 'connect', 'repository', 'sales', '--yes'], ['GET /api/projects/sales/repo', 'GET /api/projects/sales/repo/choices', 'PUT /api/projects/sales/repo', 'GET /api/projects/sales/repo']);
    expect(seen.find((x) => x.method === 'PUT')?.body).toEqual({ dir: '/r/sales', move: true });
  });

  it('who may not: the one refusal (the console\'s faded title), nothing sent; a GitHub deployment points to connect github', async () => {
    const title = 'Connect a repository for this project · needs Owner, Admin, Project manager or Developer (you are Viewer)';
    route({ 'GET /api/projects/sales/repo': { ...HOSTED, line: { ...HOSTED.line, connect: { label: 'Connect a repository for this project', allowed: false, title } } } });
    let t = await run(['project', 'sales', 'connect', 'repository'], ['GET /api/projects/sales/repo'], { code: 1 });
    expect(t.stderr).toContain(`✗ ${title}`);
    seen = [];
    route({ 'GET /api/projects/sales/repo': { ...HOSTED, connect: { available: true, kind: 'github', allowed: true }, line: { ...HOSTED.line, kind: 'github', connect: { label: 'Connect GitHub for this project', allowed: true, title: 'Connect GitHub for this project' } } } });
    t = await run(['project', 'sales', 'connect', 'repository'], ['GET /api/projects/sales/repo'], { code: 1 });
    expect(t.stderr).toContain('aka project sales connect github');
  });

  it('disconnect (any kind): the console\'s question; who may not gets the one refusal, nothing sent', async () => {
    route({ 'GET /api/projects/sales/repo': CONNECTED });
    routes['DELETE /api/projects/sales/repo'] = () => ({ json: { ok: true, project: 'sales', removed: true, stored: 'organization' } });
    await run(['project', 'sales', 'disconnect', '--yes'], ['GET /api/projects/sales/repo', 'DELETE /api/projects/sales/repo', 'GET /api/projects/sales/repo']);
    seen = [];
    await run(['project', 'sales', 'disconnect', 'repository'], ['GET /api/projects/sales/repo'], { code: 1, answers: ['n'] });
    seen = [];
    const title = 'Disconnect · needs Owner, Admin, Project manager or Developer (you are Viewer)';
    route({ 'GET /api/projects/sales/repo': { ...CONNECTED, line: { ...CONNECTED.line, disconnect: { ...CONNECTED.line.disconnect, allowed: false, title } } } });
    const t = await run(['project', 'sales', 'disconnect'], ['GET /api/projects/sales/repo'], { code: 1 });
    expect(t.stderr).toContain(`✗ ${title}`);
  });

  it('repo: the hint names connect repository where there is no GitHub', async () => {
    route({ 'GET /api/projects/sales/repo': HOSTED });
    const t = await run(['project', 'sales', 'repo'], ['GET /api/projects/sales/repo']);
    expect(t.stdout).toContain('aka project sales connect repository');
  });
});

// ---- capability 7, Requirements -----------------------------------------------------------------------------------------
describe('capability 7: aka project <name> requirements [update]', () => {
  const DOC = { project: 'sales', name: 'Sales', path: 'projects/sales/requirements.md', exists: true, text: '# Sales · Requirements\n\n## 1. Overview\nIt sells.\n', mtime: '2026-11-30T10:00:00.000Z', edit: { allowed: true, title: 'Edit' } };
  const PUT = { 'PUT /api/projects/sales/requirements': { ok: true, project: 'sales', path: 'projects/sales/requirements.md', mtime: '2026-11-30T10:01:00.000Z' } };

  it('show: the console\'s heading, the file, then the text; the edit hint; --json the answer', async () => {
    route({ 'GET /api/projects/sales/requirements': DOC });
    const t = await run(['project', 'sales', 'requirements'], ['GET /api/projects/sales/requirements']);
    expect(t.stdout).toContain('Sales · Requirements');
    expect(t.stdout).toContain('projects/sales/requirements.md');
    expect(t.stdout).toContain('## 1. Overview');
    expect(t.stdout).toContain('It sells.');
    expect(t.stdout).toContain('aka project sales requirements update --file <path>');
    expect(await runJson(['project', 'sales', 'requirements'])).toEqual(DOC);
  });
  it('show: the last change where the server has history; no file yet: the console\'s words; a Viewer gets no hint', async () => {
    route({ 'GET /api/projects/sales/requirements': { ...DOC, lastChange: { commit: 'abcdef1234567', by: 'Ann', at: '2026-11-30T10:00:00.000Z', revisions: 3 } } });
    const t = await run(['project', 'sales', 'requirements'], ['GET /api/projects/sales/requirements']);
    expect(t.stdout).toMatch(/last change .* by Ann \(v3 · abcdef1\)/);
    seen = [];
    route({ 'GET /api/projects/sales/requirements': { ...DOC, exists: false, text: '', mtime: undefined, edit: { allowed: false, title: 'Edit · needs write on Requirements (you are Viewer)' } } });
    const e = await run(['project', 'sales', 'requirements'], ['GET /api/projects/sales/requirements']);
    expect(e.stdout).toContain('No requirements yet. Write what the project must do; the agent is built from it.');
    expect(e.stdout).not.toContain('requirements update');
  });
  it('update <text>: asks first; n → nothing sent, exit 1; y → the console\'s request (text, "Requirements edited")', async () => {
    route({ 'GET /api/projects/sales/requirements': DOC, ...PUT });
    const n = await run(['project', 'sales', 'requirements', 'update', 'Only', 'this'], ['GET /api/projects/sales/requirements'], { code: 1, answers: ['n'] });
    expect(n.stdout).toContain('Not saved.');
    seen = [];
    const y = await run(['project', 'sales', 'requirements', 'update', 'Only', 'this'], ['GET /api/projects/sales/requirements', 'PUT /api/projects/sales/requirements'], { answers: ['y'] });
    expect(seen[1].body).toEqual({ text: 'Only this', message: 'Requirements edited' });
    expect(y.stdout).toContain('Saved projects/sales/requirements.md');
  });
  it('update --file: the file\'s text, --yes skips the question; the same text: nothing to save', async () => {
    route({ 'GET /api/projects/sales/requirements': DOC, ...PUT });
    const f = path.join(home, 'req.md'); writeFileSync(f, '# New\n');
    await run(['project', 'sales', 'requirements', 'update', '--file', f, '--yes'], ['GET /api/projects/sales/requirements', 'PUT /api/projects/sales/requirements']);
    expect(seen[1].body).toEqual({ text: '# New\n', message: 'Requirements edited' });
    seen = [];
    writeFileSync(f, DOC.text);
    const same = await run(['project', 'sales', 'requirements', 'update', '--file', f, '--yes'], ['GET /api/projects/sales/requirements']);
    expect(same.stdout).toContain('Nothing to save');
  });
  it('update by someone who may not: the console\'s faded Edit title, nothing sent, exit 1', async () => {
    route({ 'GET /api/projects/sales/requirements': { ...DOC, edit: { allowed: false, title: 'Edit · needs write on Requirements (you are Viewer)' } } });
    const t = await run(['project', 'sales', 'requirements', 'update', 'x', '--yes'], ['GET /api/projects/sales/requirements'], { code: 1 });
    expect(t.stderr).toContain('Edit · needs write on Requirements (you are Viewer)');
  });
  it('usage mistakes exit 2 with no call; approve stays not available yet (exit 2)', async () => {
    for (const argv of [['project', 'sales', 'requirements', 'update'], ['project', 'sales', 'requirements', 'update', 'x', '--file', '/nope'], ['project', 'sales', 'requirements', 'update', '--file', '/nonexistent/req.md'], ['project', 'sales', 'requirements', 'extra']]) {
      seen = [];
      await run(argv, [], { code: 2 });
    }
    signIn();
    const a = io(); expect(await main(['project', 'sales', 'requirements', 'approve'], a)).toBe(2);
    expect(a.stderr).toBe('aka project requirements: not available yet\n');
  });
});

describe('capability 11: aka files (the console\'s Repository)', () => {
  const VIEW = (path: string, over: Record<string, unknown> = {}) => ({
    path, group: 'agents', lang: 'Markdown · schema: agent', binary: false, storage: 'In your workspace', form: null,
    editInChat: { agent: 'hours-bot', to: '/agents/hours-bot/build' }, editor: 'on',
    save: { offered: true, allowed: true, title: 'Save', message: 'Edited in file view' },
    delete: { offered: false, text: `The console's Repository offers no Delete for ${path}. To delete the agent, use Agent actions › Delete agent (aka hours-bot delete).` },
    history: { shown: false, text: `No history for ${path}: the console's History tab shows a file's versions where the repository's host provides them, and none does yet.` },
    ...over,
  });
  const FILE = { path: 'agents/hours-bot.md', content: '---\nname: hours-bot\n---\n# Step 1\nSay hi.\n', mtime: '2026-11-30T10:00:00.000Z', view: VIEW('agents/hours-bot.md') };
  const FOLDER = { root: '/w', tree: [], view: { scope: 'org', groups: [{ id: 'workspace', label: 'Workspace', icon: 'lucide:house', files: ['AGENTS.md'] }, { id: 'agents', label: 'Agents', icon: 'lucide:bot', files: ['agents/hours-bot.md', 'agents/hours-bot/memory/MEMORY.md'] }, { id: 'files', label: 'Saved files', icon: 'lucide:folder', files: ['files/x/chart.png'] }], selected: 'AGENTS.md', binary: ['files/x/chart.png'] } };

  it('files: the server\'s groups (GET /api/folder?view=org), a folder filter, --json the answer', async () => {
    route({ 'GET /api/folder': FOLDER });
    const t = await run(['files'], ['GET /api/folder']);
    expect(seen[0].query).toBe('?view=org');
    expect(t.stdout).toContain('Repository · the whole organization');
    expect(t.stdout).toMatch(/Workspace 1\n +AGENTS\.md\n/);
    expect(t.stdout).toMatch(/Agents 2\n +agents\/hours-bot\.md\n +agents\/hours-bot\/memory\/MEMORY\.md\n/);
    expect(t.stdout).toContain('files/x/chart.png · no text view');
    seen = [];
    const a = await run(['files', 'agents/hours-bot'], ['GET /api/folder']);
    expect(a.stdout).not.toContain('AGENTS.md');
    expect(a.stdout).toContain('agents/hours-bot/memory/MEMORY.md');
    expect(await runJson(['files'])).toEqual(FOLDER);
  });
  it('show: the header (path, date, where kept), the language line, the text, Edit in chat and Save hints from the view', async () => {
    route({ 'GET /api/files/agents/hours-bot.md': FILE });
    const t = await run(['files', 'show', 'agents/hours-bot.md'], ['GET /api/files/agents/hours-bot.md']);
    expect(seen[0].query).toBe('?view=1');
    expect(t.stdout).toContain('agents/hours-bot.md  Nov 30  In your workspace');
    expect(t.stdout).toContain('Markdown · schema: agent');
    expect(t.stdout).toContain('# Step 1');
    expect(t.stdout).toContain('aka build agent hours-bot');
    expect(t.stdout).toContain('aka files save agents/hours-bot.md --file <local>');
    expect(await runJson(['files', 'show', 'agents/hours-bot.md'])).toEqual(FILE);
    // a Viewer: no Save hint; a form's file says so; a file with no text view: the console's words
    seen = [];
    route({ 'GET /api/files/.mcp.json': { path: '.mcp.json', content: '{}', mtime: FILE.mtime, view: VIEW('.mcp.json', { lang: 'JSON', editInChat: null, form: { label: 'MCP', to: '/settings/mcp' }, save: { offered: true, allowed: false, title: 'Save · needs write on Repository (you are Viewer)', message: 'Edited in file view' } }) } });
    const m = await run(['files', 'show', '.mcp.json'], ['GET /api/files/.mcp.json']);
    expect(m.stdout).toContain('This file is managed as a form: MCP');
    expect(m.stdout).not.toContain('aka files save');
    expect(m.stdout).not.toContain('Edit in chat');
    seen = [];
    route({ 'GET /api/files/files/x/chart.png': { path: 'files/x/chart.png', mtime: FILE.mtime, view: VIEW('files/x/chart.png', { binary: true, noTextView: '[file] chart.png · no text view; open it from its conversation', editInChat: null, save: { offered: false, allowed: true, title: 'Save', message: 'Edited in file view' } }) } });
    const b = await run(['files', 'show', 'files/x/chart.png'], ['GET /api/files/files/x/chart.png']);
    expect(b.stdout).toContain('[file] chart.png · no text view; open it from its conversation');
  });
  it('history: the server\'s words, and the last change where the repository keeps one', async () => {
    route({ 'GET /api/files/agents/hours-bot.md': FILE });
    const t = await run(['files', 'history', 'agents/hours-bot.md'], ['GET /api/files/agents/hours-bot.md']);
    expect(t.stdout).toContain('No history for agents/hours-bot.md');
    seen = [];
    route({ 'GET /api/files/agents/hours-bot.md': { ...FILE, view: VIEW(FILE.path, { history: { shown: false, text: 'No history.', lastChange: { commit: 'abcdef1234567', by: 'Ann', at: '2026-11-30T10:00:00.000Z', revisions: 3 } } }) } });
    const h = await run(['files', 'history', 'agents/hours-bot.md'], ['GET /api/files/agents/hours-bot.md']);
    expect(h.stdout).toMatch(/Last change: Ann · v3 · abcdef1 · Nov 30/);
  });
  it('save: the change and the message, then asks; n → nothing sent (exit 1); y → the editor\'s PUT (replace, "Edited in file view")', async () => {
    route({ 'GET /api/files/agents/hours-bot.md': FILE, 'PUT /api/files/agents/hours-bot.md': { path: 'agents/hours-bot.md', mtime: FILE.mtime, diagnostics: [{ level: 'warning', message: 'no guardrails', line: 4 }] } });
    const f = path.join(home, 'bot.md'); writeFileSync(f, FILE.content.replace('Say hi.', 'Say hello.'));
    const n = await run(['files', 'save', 'agents/hours-bot.md', '--file', f], ['GET /api/files/agents/hours-bot.md'], { code: 1, answers: ['n'] });
    expect(n.stdout).toContain('Save agents/hours-bot.md');
    expect(n.stdout).toContain('- Say hi.');
    expect(n.stdout).toContain('+ Say hello.');
    expect(n.stdout).toContain('Message: Edited in file view');
    expect(n.stdout).toContain('Not saved.');
    seen = [];
    const y = await run(['files', 'save', 'agents/hours-bot.md', '--file', f], ['GET /api/files/agents/hours-bot.md', 'PUT /api/files/agents/hours-bot.md'], { answers: ['y'] });
    expect(seen[1].body).toEqual({ content: FILE.content.replace('Say hi.', 'Say hello.'), message: 'Edited in file view', replace: true });
    expect(y.stdout).toContain('Saved agents/hours-bot.md · just now');
    expect(y.stdout).toContain('Line 4: no guardrails');
    seen = [];
    await run(['files', 'save', 'agents/hours-bot.md', '--file', f, '--yes'], ['GET /api/files/agents/hours-bot.md', 'PUT /api/files/agents/hours-bot.md']);
    // the same text: the console's Save is off ("No changes"), nothing sent
    seen = [];
    writeFileSync(f, FILE.content);
    const same = await run(['files', 'save', 'agents/hours-bot.md', '--file', f, '--yes'], ['GET /api/files/agents/hours-bot.md']);
    expect(same.stdout).toContain('Nothing to save: the text is the same as agents/hours-bot.md.');
  });
  it('save refused: the console\'s faded Save title, or why it offers no Save; nothing sent, exit 1', async () => {
    const f = path.join(home, 'x.md'); writeFileSync(f, 'x');
    route({ 'GET /api/files/AGENTS.md': { path: 'AGENTS.md', content: '# A', mtime: FILE.mtime, view: VIEW('AGENTS.md', { save: { offered: true, allowed: false, title: 'Save · needs write on Repository (you are Viewer)', message: 'Edited in file view' } }) } });
    const v = await run(['files', 'save', 'AGENTS.md', '--file', f, '--yes'], ['GET /api/files/AGENTS.md'], { code: 1 });
    expect(v.stderr).toContain('Save · needs write on Repository (you are Viewer)');
    seen = [];
    route({ 'GET /api/files/AGENTS.md': { path: 'AGENTS.md', content: '# A', mtime: FILE.mtime, view: VIEW('AGENTS.md', { editor: 'off', save: { offered: false, allowed: true, title: 'Save', message: 'Edited in file view', why: 'The file editor is off here, so the console offers no Save.' } }) } });
    const o = await run(['files', 'save', 'AGENTS.md', '--file', f, '--yes'], ['GET /api/files/AGENTS.md'], { code: 1 });
    expect(o.stderr).toContain('The file editor is off here, so the console offers no Save.');
  });
  it('delete: the Repository offers none; the server\'s words (the agent\'s own Delete), nothing deleted, exit 1', async () => {
    route({ 'GET /api/files/agents/hours-bot.md': FILE });
    const t = await run(['files', 'delete', 'agents/hours-bot.md', '--yes'], ['GET /api/files/agents/hours-bot.md'], { code: 1 });
    expect(t.stderr).toContain("The console's Repository offers no Delete for agents/hours-bot.md. To delete the agent, use Agent actions › Delete agent (aka hours-bot delete).");
  });
  it('usage mistakes exit 2 with no call; help lists the commands', async () => {
    for (const argv of [['files', 'show'], ['files', 'history'], ['files', 'save', 'AGENTS.md'], ['files', 'save', 'AGENTS.md', '--file', '/nonexistent/x.md'], ['files', 'delete'], ['files', 'a', 'b'], ['files', 'show', 'a', 'b']]) {
      seen = [];
      await run(argv, [], { code: 2 });
    }
    const h = io(); expect(await main(['help', 'files'], h)).toBe(0);
    for (const u of ['aka files [path] [--json]', 'aka files show <path> [--json]', 'aka files history <path> [--json]', 'aka files save <path> --file <local> [--yes]', 'aka files delete <path> [--yes]']) expect(h.stdout).toContain(u);
    expect(HELP_GROUPS.find((g) => g.title === 'Repository')?.items.map(([n]) => n)).toEqual(['files', 'files show', 'files history', 'files save', 'files delete']);
  });
});
