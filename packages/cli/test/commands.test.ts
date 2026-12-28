// The commands in src/commands/, each against a mock of AgentKubeApp's API: the operation it calls, what it prints, and
// --json. Every request is checked for the bearer token and a valid CLI signature.
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EMBED_SETTINGS_OWNER_ONLY, NO_ENVIRONMENTS_YET, NO_ENVIRONMENTS_YET_CLI, checkCliRequest, loadOrCreateKey, readConfig, updateConfig, KEY_BUILDER_SIGNIN_OWNER_ONLY } from '@agentkubeapp/core';
import { FIRST_WORDS, main, type Io } from '../src/cli.js';
import { COMMANDS, HELP_GROUPS, NOT_AVAILABLE, command, helpLabel, slashItemOf, slashItems } from '../src/commands.js';
import { INDEX_WAIT } from '../src/commands/knowledge.js';
import { SUBS as GATEWAY_SUBS } from '../src/commands/gateway.js';
import { AGENT_VERBS } from '../src/grammar.js';

type Reply = { status?: number; json?: unknown };
type Seen = { method: string; path: string; query: string; body: unknown; raw: string; signed: boolean; bearer: string | undefined; type: string | undefined; project?: string };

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
      seen.push({ method: req.method ?? '', path: p, query: url.search, body, raw, signed, bearer: req.headers.authorization, type: req.headers['content-type'], ...(req.headers['x-agentkubeapp-project'] ? { project: req.headers['x-agentkubeapp-project'] as string } : {}) });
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
  // capability 21: the view (?view=1) adds the Builder picker's value, Also available and who may use each control
  const yes = (title: string) => ({ allowed: true, title });
  const CAN = { setDefault: yes('Default model'), setBuilder: yes('Builder model'), setEmbedding: yes('Embedding model'), test: yes('Test connection'), remove: yes('Remove provider'), addWithKey: yes('Add with key') };
  const V = { ...P, effective: { builder: 'anthropic/claude-sonnet-5-5' }, also: [{ id: 'groq', name: 'Groq' }], can: CAN };
  const LIVE = { provider: 'anthropic', models: [{ id: 'claude-opus-5-5' }, { id: 'claude-haiku-5-5' }], cached: false };
  it('models: the defaults (the builder as the console shows it), each provider with its live check, key and models, also available', async () => {
    route({ 'GET /api/providers': V, 'GET /api/providers/anthropic/models': LIVE });
    const t = await run(['models'], ['GET /api/providers', 'GET /api/providers/anthropic/models']);
    expect(seen[0].query).toBe('?view=1');
    expect(t.stdout).toContain('Models and providers · acme');
    expect(t.stdout).toMatch(/Builder +anthropic\/claude-sonnet-5-5/);
    expect(t.stdout).toMatch(/Embedding +openai\/text-embedding-3-small/);
    // the card: state, chips (the default's first, marked "· default"), the key line "key ${ ENV } · set | missing"
    expect(t.stdout).toMatch(/anthropic +● connected +claude-sonnet-5-5 · default {2}claude-opus-5-5\n +key \$\{ ANTHROPIC_API_KEY \} · set\n/);
    expect(t.stdout).toMatch(/gemini +● no key\s*\n +key \$\{ GEMINI_API_KEY \} · missing\n/);
    expect(t.stdout).toMatch(/Also available +Groq/);
    expect(t.stdout).toContain('Test one: aka models test anthropic');
    expect(await runJson(['models'])).toEqual({ ...V, checks: { anthropic: { state: 'connected', models: ['claude-opus-5-5', 'claude-haiku-5-5'] }, gemini: { state: 'no-key', models: [] } } });
  });
  it('models: no builder set shows the default, as the console\'s Builder picker; a rejected key is the card\'s state', async () => {
    routes['GET /api/providers'] = () => ({ json: { ...V, builder: null, effective: { builder: 'anthropic/claude-sonnet-5-5' }, keyVars: { anthropic: 'MY_ANTHROPIC', gemini: 'GEMINI_API_KEY' } } });
    routes['GET /api/providers/anthropic/models'] = () => ({ status: 502, json: { error: 'HTTP 401 invalid key', rejected: true } });
    const t = await run(['models'], ['GET /api/providers', 'GET /api/providers/anthropic/models']);
    expect(t.stdout).toMatch(/Builder +anthropic\/claude-sonnet-5-5/);
    expect(t.stdout).toMatch(/anthropic +● key rejected .*\n +key \$\{ MY_ANTHROPIC \} · set\n +HTTP 401 invalid key/);
  });
  it('models: roles not set say "not set", as the pickers; "Test one" names the default\'s provider', async () => {
    route({ 'GET /api/providers': { ...V, default: 'gemini/g1', builder: null, embedding: null, effective: { builder: null } }, 'GET /api/providers/anthropic/models': LIVE });
    const t = await run(['models'], ['GET /api/providers', 'GET /api/providers/anthropic/models']);
    // no builder: the Builder picker shows the default
    expect(t.stdout).toMatch(/Builder +gemini\/g1/);
    expect(t.stdout).toMatch(/Embedding +not set/);
    expect(t.stdout).toContain('Test one: aka models test gemini');
    // one name column for every card
    expect(t.stdout).toMatch(/\n {2}anthropic {3}● connected/);
    expect(t.stdout).toMatch(/\n {2}gemini {6}● no key/);
    route({ 'GET /api/providers': { ...V, default: null, builder: null, embedding: null, effective: { builder: null } } });
    seen = [];
    const u = await run(['models'], ['GET /api/providers', 'GET /api/providers/anthropic/models']);
    expect(u.stdout).toMatch(/Default +not set\n +Builder +not set\n +Embedding +not set/);
  });
  it('models as a person who may not read Settings: the server\'s refusal, labelled with the page (the console\'s banner)', async () => {
    routes['GET /api/providers'] = () => ({ status: 403, json: { error: 'forbidden', need: 'settings.read', message: 'Models and providers · needs read on Settings (you are Viewer)' } });
    signIn();
    for (const argv of [['models'], ['models', 'test', 'anthropic'], ['models', 'remove', 'gemini', '--yes'], ['models', 'set-role', 'embedding', 'anthropic/claude-opus-5-5'], ['models', 'add', 'groq']]) {
      seen = []; const t = io();
      expect(await main(argv, t)).toBe(1);
      expect(t.stderr).toContain('✗ Models and providers · needs read on Settings (you are Viewer)');
      expect(calls()).toEqual(['GET /api/providers']);
    }
  });
  it('models test <provider>: the server picks the model (the console card\'s first chip) and names it', async () => {
    route({ 'GET /api/providers': V, 'POST /api/providers/test': { ok: true, latencyMs: 640, reply: 'ok', provider: 'anthropic', model: 'claude-sonnet-5-5' } });
    const t = await run(['models', 'test', 'anthropic'], ['GET /api/providers', 'POST /api/providers/test']);
    expect(seen[1].body).toEqual({ provider: 'anthropic' });
    expect(t.stdout).toBe('  ◆ anthropic/claude-sonnet-5-5 … ✓ replied in 640 ms\n');
    route({ 'POST /api/providers/test': { ok: true, latencyMs: 640, reply: 'ok' } });
    expect(await runJson(['models', 'test', 'anthropic/claude-opus-5-5'])).toEqual({ model: 'anthropic/claude-opus-5-5', ok: true, latencyMs: 640, reply: 'ok' });
    expect(seen[1].body).toEqual({ model: 'anthropic/claude-opus-5-5' });
  });
  it('models test: a failed call exits 1; an unknown provider is a usage mistake; who may not test is refused before sending', async () => {
    route({ 'GET /api/providers': V, 'POST /api/providers/test': { ok: false, latencyMs: 0, error: 'bad key', provider: 'anthropic', model: 'claude-sonnet-5-5' } });
    const t = await run(['models', 'test', 'anthropic'], ['GET /api/providers', 'POST /api/providers/test'], { code: 1 });
    expect(t.stdout).toContain('✗ failed bad key');
    seen = [];
    const u = io(); expect(await main(['models', 'test', 'nope'], u)).toBe(2);
    expect(u.stderr).toContain('No provider called "nope"');
    route({ 'GET /api/providers': { ...V, can: { ...CAN, test: { allowed: false, title: 'Test connection · needs write on Settings (you are Developer)' } } } });
    seen = [];
    const d = io(); expect(await main(['models', 'test', 'anthropic'], d)).toBe(1);
    expect(d.stderr).toContain('✗ Test connection · needs write on Settings (you are Developer)');
    expect(calls()).toEqual(['GET /api/providers']);
  });
  it('models set-role: the picker\'s choices, the server edits providers.yaml and says the console\'s note', async () => {
    let sent: unknown;
    route({ 'GET /api/providers': V, 'GET /api/providers/anthropic/models': LIVE });
    routes['PUT /api/providers/roles'] = (b) => { sent = b; return { json: { ok: true, diagnostics: [], message: 'Embedding model is now anthropic/claude-haiku-5-5' } }; };
    const t = await run(['models', 'set-role', 'embedding', 'anthropic/claude-haiku-5-5'], ['GET /api/providers', 'GET /api/providers/anthropic/models', 'PUT /api/providers/roles']);
    expect(sent).toEqual({ embedding: 'anthropic/claude-haiku-5-5' });
    expect(t.stdout).toBe('  ✓ Embedding model is now anthropic/claude-haiku-5-5\n');
    // none clears Embedding (the console's "not set")
    seen = [];
    routes['PUT /api/providers/roles'] = (b) => { sent = b; return { json: { ok: true, diagnostics: [], message: 'Embedding model cleared' } }; };
    expect((await run(['models', 'set-role', 'embedding', 'none'], ['GET /api/providers', 'PUT /api/providers/roles'])).stdout).toContain('Embedding model cleared');
    expect(sent).toEqual({ embedding: null });
  });
  it('models set-role: usage mistakes (exit 2); what the picker does not offer is refused before sending (exit 1)', async () => {
    route({ 'GET /api/providers': V, 'GET /api/providers/anthropic/models': LIVE });
    signIn();
    for (const argv of [['models', 'set-role'], ['models', 'set-role', 'nope', 'a/b'], ['models', 'set-role', 'default', 'no-slash']]) { const t = io(); expect(await main(argv, t)).toBe(2); }
    for (const argv of [['models', 'set-role', 'default', 'gemini/x'], ['models', 'set-role', 'default', 'none']]) { const t = io(); expect(await main(argv, t), argv.join(' ')).toBe(1); }
    // S2-58 (step 2-13): the server's refusal words (spec roleClearRefusal), checked here first
    { const t = io(); await main(['models', 'set-role', 'default', 'none'], t); expect(t.stderr).toContain("The default model can't be cleared; choose another model."); }
    expect(calls().includes('PUT /api/providers/roles')).toBe(false);
    // choosing what the picker shows changes nothing (the builder shows the default when none is set)
    seen = [];
    const same = await run(['models', 'set-role', 'builder', 'anthropic/claude-sonnet-5-5'], ['GET /api/providers']);
    expect(same.stdout).toContain('Builder model is already anthropic/claude-sonnet-5-5.');
  });
  it('models remove: the rule first, then the console\'s confirm, then DELETE /api/providers/<id>', async () => {
    route({ 'GET /api/providers': V, 'DELETE /api/providers/gemini': { ok: true, diagnostics: [], message: 'Removed gemini' } });
    const no = await run(['models', 'remove', 'anthropic'], ['GET /api/providers'], { code: 1 });
    expect(no.stderr).toContain('anthropic is the default and builder model. Point them at another provider in providers.yaml first.');
    seen = [];
    const ask = await run(['models', 'remove', 'gemini'], ['GET /api/providers'], { code: 1, answers: ['n'] });
    expect(ask.stdout).toContain('Remove gemini? Agents using gemini/… models stop working. The key stays where it is.');
    expect(ask.stdout).toContain('Not removed.');
    seen = [];
    expect((await run(['models', 'remove', 'gemini'], ['GET /api/providers', 'DELETE /api/providers/gemini'], { answers: ['y'] })).stdout).toContain('✓ Removed gemini');
    seen = [];
    route({ 'GET /api/providers': { ...V, can: { ...CAN, remove: { allowed: false, title: 'Remove provider · needs write on Settings (you are Developer)' } } } });
    expect((await run(['models', 'remove', 'gemini', '--yes'], ['GET /api/providers'], { code: 1 })).stderr).toContain('✗ Remove provider · needs write on Settings (you are Developer)');
  });
  const SCHEMAS = { schemas: [
    { id: 'groq', name: 'Groq', protocol: 'openai-chat', note: 'Fast inference.', addable: true, fields: [{ key: 'key', label: 'API key', type: 'secret', required: true, secret: true, env: 'GROQ_API_KEY', placeholder: 'Goes to your secrets as GROQ_API_KEY', form: true }, { key: 'base_url', label: 'Base URL', type: 'url', default: 'https://api.groq.com/openai/v1', form: false }] },
    { id: 'bedrock', name: 'Amazon Bedrock', protocol: 'bedrock-converse', note: 'Converse API.', addable: false, notice: 'Credentials: AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY in your secrets, then add the entry to providers.yaml.', fields: [] },
  ] };
  it('models registry: the providers Add a provider offers, from their settings schemas', async () => {
    route({ 'GET /api/providers': V, 'GET /api/providers/registry': { entries: [{ id: 'groq', name: 'Groq', protocol: 'openai-chat', yaml: 'x' }] }, 'GET /api/providers/schemas': SCHEMAS });
    const t = await run(['models', 'registry'], ['GET /api/providers', 'GET /api/providers/registry', 'GET /api/providers/schemas']);
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/PROVIDER NAME KEY GOES IN NOTE .*groq Groq GROQ_API_KEY Fast inference\./);
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/bedrock Amazon Bedrock your secrets/);
  });
  it('models add: from the schema; the key is never asked here (the browser opens), Bedrock gets its notice; who may not is refused first', async () => {
    route({ 'GET /api/providers': V, 'GET /api/providers/schemas': SCHEMAS });
    const opened: string[] = [];
    signIn();
    const t = io(); t.open = (u: string) => { opened.push(u); };
    expect(await main(['models', 'add', 'groq'], t)).toBe(0);
    expect(t.stdout).toContain('API key goes to your secrets as GROQ_API_KEY');
    expect(t.stdout).toContain('Keys are entered there, never in the terminal.');
    expect(opened).toEqual([`${base}/settings/models-and-providers`]);
    const b = io(); expect(await main(['models', 'add', 'bedrock'], b)).toBe(0);
    expect(b.stdout).toContain('Credentials: AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY');
    const u = io(); expect(await main(['models', 'add', 'nope'], u)).toBe(2);
    expect(calls().every((c) => c.startsWith('GET '))).toBe(true);
    route({ 'GET /api/providers': { ...V, can: { ...CAN, addWithKey: { allowed: false, title: 'Add with key · needs write on Settings (you are Developer)' } } } });
    seen = [];
    const d = io(); expect(await main(['models', 'add', 'groq'], d)).toBe(1);
    expect(d.stderr).toContain('✗ Add with key · needs write on Settings (you are Developer)');
    expect(calls()).toEqual(['GET /api/providers']);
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
    expect(t.stdout).toMatch(/PROJECT +AGENTS +TYPE +WHERE FILES ARE KEPT\n/);
    expect(t.stdout).toMatch(/default \(default\) +2 +steps +your workspace\n/);
    expect(t.stdout).toMatch(/my-first-project +1 +steps +repo acme\/agents@main\n/);
    expect(t.stdout).toMatch(/stale +0 +steps +your workspace\n/);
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
    const t = await run(['project', 'new', 'Sales', 'desk', '--type', 'workflow', '--agent', 'seller', '--require-approval'], ['POST /api/projects']);
    expect(seen[0].body).toEqual({ name: 'Sales desk', type: 'workflow', agent: 'seller', agentFile: false, start: 'empty', requireApproval: true });
    expect(t.stdout).toContain('Created project sales');
    expect(t.stdout).toContain('Project: sales for every command (--project overrides it)');
    expect(readConfig(home).project).toBe('sales');
    // without the flag nothing about approval is sent (the server's default, as the console's form for other types)
    seen = [];
    await run(['project', 'new', 'Other', '--agent', 'other'], ['POST /api/projects']);
    expect(seen[0].body).toEqual({ name: 'Other', type: 'steps', agent: 'other', agentFile: false, start: 'empty' });
  });

  it('C19: aka project <name> switches the current project, as the console\'s project picker; a project that is not there switches nothing', async () => {
    route({ 'GET /api/projects/sales': { project: SALES } });
    const t = await run(['project', 'sales'], ['GET /api/projects/sales']);
    expect(t.stdout).toContain('Project: sales for every command (--project overrides it)');
    expect(readConfig(home).project).toBe('sales');
    // --json switches too (the same command), and prints only the object
    route({ 'GET /api/projects/other': { project: { ...SALES, slug: 'other' } } });
    expect(await runJson(['project', 'other'])).toMatchObject({ slug: 'other' });
    expect(readConfig(home).project).toBe('other');
    routes['GET /api/projects/nope'] = () => ({ status: 404, json: { error: 'project not found' } });
    seen = [];
    await run(['project', 'nope'], ['GET /api/projects/nope'], { code: 1 });
    expect(readConfig(home).project).toBe('other');
  });

  it('capability 5: --require-approval without --type workflow is a usage error (exit 2), and nothing is sent', async () => {
    for (const argv of [['project', 'new', 'Sales', '--agent', 'seller', '--require-approval'], ['project', 'new', 'Sales', '--type', 'steps', '--agent', 'seller', '--require-approval']]) {
      seen = [];
      const t = await run(argv, [], { code: 2 });
      expect(t.stderr).toContain('--require-approval needs --type workflow (human approval is a Workflow option)');
      expect(t.stdout).not.toContain('Created project');
    }
  });
});

describe('§7.2–7.3 show and delete', () => {
  const D = { parsed: { frontmatter: { name: 'hours-bot', description: 'Answers questions about our opening hours', model: 'default', builder: { type: 'support', memory: 'local' } }, guardrails: [{ text: 'a' }, { text: 'b' }, { text: 'c' }], steps: [{ n: 1, name: 'Answer hours questions', mode: 'guided', instructionsFile: 'hours-bot/hours.md', branches: [{ text: 'they ask for a person', then: { target: { kind: 'handoff' } } }], else: { target: { kind: 'step', n: 1 } } }] }, diagnostics: [] };
  // S2-19: the steps are the server's Steps view (the cards `aka agent <name> steps` and the console draw), not a summary of its own
  const SV = { agent: 'hours-bot', path: 'agents/hours-bot.md', diagnostics: [], save: { allowed: true, title: 'Save' }, file: D.parsed, guardrails: [], handoff: { team: 'front-desk', via: [] },
    steps: [{ n: 1, name: 'Answer hours questions', mode: 'guided', says: '', text: '', meta: [], lines: [], teamHandoff: ['if they ask for a person'], branches: [{ cond: 'else', to: 'step 1', else: true }], opens: true }] };
  it('show: the header, steps and parts', async () => {
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot': D, 'GET /api/agents/hours-bot/steps': SV });
    const t = await run(['agent', 'hours-bot', 'show'], ['GET /api/agents', 'GET /api/agents/hours-bot', 'GET /api/agents/hours-bot/steps']);
    expect(t.stdout).toContain('hours-bot  support · default · model default\n  Answers questions about our opening hours\n');
    expect(t.stdout).toContain('  STEPS\n  1  Answer hours questions  guided · instructions hours-bot/hours.md\n');
    expect(t.stdout).toContain('↳ if they ask for a person → handoff\n     else → step 1\n');
    expect(t.stdout).toContain('Change it: aka agent hours-bot edit');
    expect(t.stdout).toMatch(/Guardrails +3 · Tools none · Knowledge none · Memory local/);
    expect(t.stdout).toMatch(/File +agents\/hours-bot\.md/);
    expect(await runJson(['agent', 'hours-bot', 'show'])).toEqual(D);
  });
  it('2-12: show prints the agent page\'s Runtime line when the server sends it (only while the runtime choice is on)', async () => {
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot': { ...D, runtime: { runtime: 'agentkubeapp', requested: 'claude', source: 'agent', label: 'AgentKubeApp', line: 'AgentKubeApp · Claude set in the agent file, not available: Claude needs an Anthropic key: add one in Settings › Models and providers first.' } }, 'GET /api/agents/hours-bot/steps': SV });
    const t = await run(['agent', 'hours-bot', 'show'], ['GET /api/agents', 'GET /api/agents/hours-bot', 'GET /api/agents/hours-bot/steps']);
    expect(t.stdout).toMatch(/Runtime +AgentKubeApp · Claude set in the agent file, not available: Claude needs an Anthropic key/);
  });
  it('show: a mistyped name gets "Did you mean"', async () => {
    route({ 'GET /api/agents': AGENTS });
    const t = await run(['agent', 'hours-bott', 'show'], ['GET /api/agents'], { code: 1 });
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
    let before = '';
    t.ask = async (p) => { if (!asked.length) before = t.stdout; asked.push(p); return answers.shift() ?? null; };
    expect(await main(['agent', 'hours-bot', 'delete'], t)).toBe(1);
    expect(before).toContain(DIALOG.text.keepMemory);
    expect(calls()).toEqual(['GET /api/agents', 'GET /api/agents/hours-bot']);
    expect(t.stdout).toContain('Delete hours-bot?');
    expect(asked[0]).toContain("Keep this agent's memory? [Y/n]");
    // the box on by default (Enter): the console's text and button for keeping the memory
    expect(t.stdout).toContain(DIALOG.text.keepMemory);
    // S2-116 (2-10): the dialog's text comes before the memory question, once
    expect(t.stdout.split(DIALOG.text.keepMemory)).toHaveLength(2);
    expect(asked[1]).toContain("Delete, keep memory? This can't be undone. Type the name to confirm:");
    expect(t.stdout).toContain('Not deleted.');
  });
  it('delete: the right name deletes it with the box\'s answer; --yes --json for scripts', async () => {
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot': { ...D, delete: DIALOG } });
    routes['DELETE /api/agents/hours-bot'] = (_b, url) => ({ json: { ok: true, keptMemory: url.searchParams.get('keepMemory') === '1', keptSessions: url.searchParams.get('keep') === 'sessions', sessionsRemoved: url.searchParams.get('keep') ? 0 : 2 } });
    let t = await run(['agent', 'hours-bot', 'delete'], ['GET /api/agents', 'GET /api/agents/hours-bot', 'DELETE /api/agents/hours-bot'], { answers: ['n', 'hours-bot'] });
    expect(seen[2].query).toBe('');
    expect(t.stdout).toContain(DIALOG.text.everything);
    expect(t.stdout).toContain('✓ Deleted hours-bot · memory removed · 2 conversations');
    seen = [];
    t = await run(['agent', 'hours-bot', 'delete'], ['GET /api/agents', 'GET /api/agents/hours-bot', 'DELETE /api/agents/hours-bot'], { answers: ['y', 'hours-bot'] });
    expect(seen[2].query).toBe('?keepMemory=1');
    expect(t.stdout).toContain('✓ Deleted hours-bot · memory kept · 2 conversations');
    // --yes: the console's default, the box on (memory kept)
    expect(await runJson(['agent', 'hours-bot', 'delete', '--yes'])).toEqual({ ok: true, keptMemory: true, keptSessions: false, sessionsRemoved: 2 });
    expect(seen.at(-1)!.query).toBe('?keepMemory=1');
    expect(await runJson(['agent', 'hours-bot', 'delete', '--yes', '--remove-memory'])).toEqual({ ok: true, keptMemory: false, keptSessions: false, sessionsRemoved: 2 });
    expect(seen.at(-1)!.query).toBe('');
  });
  it('delete: --keep-memory / --remove-memory answer the box (no question); never keep=sessions; both is a usage mistake', async () => {
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot': { ...D, delete: DIALOG }, 'DELETE /api/agents/hours-bot': { ok: true, keptMemory: true, memoryArchive: 'hours-bot@deleted-x', keptSessions: false, sessionsRemoved: 0, inboxClosed: 0 } });
    signIn();
    const t = io();
    const asked: string[] = [];
    t.ask = async (p) => { asked.push(p); return 'hours-bot'; };
    expect(await main(['agent', 'hours-bot', 'delete', '--keep-memory'], t)).toBe(0);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('Delete, keep memory? ');
    expect(seen[2].query).toBe('?keepMemory=1');
    expect(t.stdout).toContain('✓ Deleted hours-bot · memory kept (archived as hours-bot@deleted-x)');
    seen = [];
    const r = io(); const asked2: string[] = [];
    r.ask = async (p) => { asked2.push(p); return 'hours-bot'; };
    expect(await main(['agent', 'hours-bot', 'delete', '--remove-memory'], r)).toBe(0);
    expect(asked2).toHaveLength(1);
    expect(asked2[0]).toContain('Delete everything? ');
    expect(seen[2].query).toBe('');
    for (const argv of [['hours-bot', 'delete', '--keep-memory', '--remove-memory'], ['hours-bot', 'delete', '--keep-conversations']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
  });
  it('delete: who may not gets the console\'s faded title, nothing sent', async () => {
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot': { ...D, delete: { ...DIALOG, allowed: false, title: 'Delete agent · needs delete on Agents (you are Viewer)' } } });
    const t = await run(['agent', 'hours-bot', 'delete', '--yes'], ['GET /api/agents', 'GET /api/agents/hours-bot'], { code: 1 });
    expect(t.stderr).toContain('✗ Delete agent · needs delete on Agents (you are Viewer)');
    expect(await main(['agent', 'hours-bot', 'delete', 'extra'], io())).toBe(2);
  });
  it('show and agents: the console\'s Committed line from the server\'s lastChange', async () => {
    const at = '2026-11-30T17:14:00.000Z';
    const when = `${new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${String(new Date(at).getHours()).padStart(2, '0')}:${String(new Date(at).getMinutes()).padStart(2, '0')}`;
    route({ 'GET /api/agents': [{ ...AGENTS[0], lastChange: { file: 'agents/hours-bot.md', by: 'Maria Ruiz', version: 'v3', at } }], 'GET /api/agents/hours-bot': { ...D, lastChange: { file: 'agents/hours-bot.md', by: 'Maria Ruiz', version: 'v3', at } }, 'GET /api/agents/hours-bot/steps': SV });
    let t = await run(['agent', 'hours-bot', 'show'], ['GET /api/agents', 'GET /api/agents/hours-bot', 'GET /api/agents/hours-bot/steps']);
    expect(t.stdout).toMatch(new RegExp(`Committed +agents/hours-bot\\.md · Maria Ruiz · v3 · ${when}`));
    seen = [];
    t = await run(['agents'], ['GET /api/agents']);
    expect(t.stdout).toContain(`Maria Ruiz · v3 · ${when}`);
    // no history (a plain folder): the time alone, as the console
    seen = [];
    route({ 'GET /api/agents/hours-bot': { ...D, lastChange: { file: 'agents/hours-bot.md', at } } });
    t = await run(['agent', 'hours-bot', 'show'], ['GET /api/agents', 'GET /api/agents/hours-bot', 'GET /api/agents/hours-bot/steps']);
    expect(t.stdout).toMatch(new RegExp(`Committed +agents/hours-bot\\.md · ${when}\\n`));
  });
  it('M7: agents and show say the access level (teams with their ids; private from an older runtime as members)', async () => {
    route({ 'GET /api/agents': [{ ...AGENTS[0], access: 'teams', accessTeams: ['hr', 'finance'] }, { ...AGENTS[0], name: 'staff-bot', access: 'private' }, { ...AGENTS[0], name: 'open-bot', access: 'signed-in' }], 'GET /api/agents/hours-bot': { ...D, access: 'teams', accessTeams: ['hr', 'finance'] }, 'GET /api/agents/hours-bot/steps': SV });
    let t = await run(['agents'], ['GET /api/agents']);
    expect(t.stdout).toContain('ACCESS');
    expect(t.stdout).toContain('teams: hr, finance');
    expect(t.stdout).toMatch(/staff-bot.*members/);
    expect(t.stdout).toMatch(/open-bot.*signed-in/);
    seen = [];
    t = await run(['agent', 'hours-bot', 'show'], ['GET /api/agents', 'GET /api/agents/hours-bot', 'GET /api/agents/hours-bot/steps']);
    expect(t.stdout).toMatch(/Access +Teams: hr, finance · people in the named teams only/);
  });
  it('check: what the steps use but does not exist, or that all exists; --json the same answer', async () => {
    const raw = '---\nname: hours-bot\ndescription: Answers hours\nskills: [tone]\ntools: [lookup_hours, workday.get_rates]\nknowledge: [faq, handbook]\n---\n\n# Step 1: Ask\nAsk.\n- else -> resolve\n';
    const want = ['GET /api/agents', 'GET /api/agents/hours-bot', 'GET /api/skills', 'GET /api/tools', 'GET /api/actions', 'GET /api/knowledge'];
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot': { raw }, 'GET /api/skills': { skills: [] }, 'GET /api/tools': { tools: [{ name: 'lookup_hours' }] }, 'GET /api/actions': { servers: [] }, 'GET /api/knowledge': { sources: [{ id: 'faq' }] } });
    let t = await run(['agent', 'hours-bot', 'check'], want);
    expect(t.stdout).toContain('hours-bot uses what does not exist:');
    expect(t.stdout).toMatch(/Skills +tone/);
    expect(t.stdout).toMatch(/Knowledge +handbook/);
    expect(t.stdout).toMatch(/MCP servers missing or not connected +workday/);
    expect(t.stdout).not.toMatch(/Tools +/);
    expect(t.stdout).toContain('Ask the builder to create them: aka agent hours-bot edit');
    seen = [];
    expect(await runJson(['agent', 'hours-bot', 'check'])).toEqual({ agent: 'hours-bot', ok: false, missing: { skills: ['tone'], tools: [], knowledge: ['handbook'], mcp: ['workday'] } });
    seen = [];
    route({ 'GET /api/skills': { skills: [{ name: 'tone' }] }, 'GET /api/knowledge': { sources: [{ id: 'faq' }, { id: 'handbook' }] }, 'GET /api/actions': { servers: [{ name: 'workday', status: 'ok', tools: [{ name: 'get_rates' }] }] } });
    t = await run(['agent', 'hours-bot', 'check'], want);
    expect(t.stdout).toContain('All skills, tools and knowledge exist.');
  });
  it('packages: the console\'s Tool packages rows; remove asks nothing (as the console) and sends the console\'s call', async () => {
    const P = { agent: 'hours-bot', remove: { allowed: true, title: 'Remove package from this tool' }, packages: [
      { tool: 'pdf', npm: ['pdf-lib@1.17.1'], pip: [], labels: [], hash: 'h', installed: true, installedAt: '2026-11-19T10:00:00Z', status: 'ok', state: 'Installed 2026-11-19', removable: true },
      { tool: 'xl', npm: [], pip: ['openpyxl'], labels: [], hash: 'h2', installed: false, installedAt: null, status: 'not installed', state: 'Not installed yet; they install on the next run by someone in your organization', removable: false },
    ] };
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot/packages': P, 'DELETE /api/agents/hours-bot/packages/pdf': { ok: true } });
    let t = await run(['agent', 'hours-bot', 'packages'], ['GET /api/agents', 'GET /api/agents/hours-bot/packages']);
    expect(t.stdout).toContain('Tool packages');
    expect(t.stdout).toMatch(/npm +pdf-lib +1\.17\.1 +ok +Installed 2026-11-19/);
    expect(t.stdout).toMatch(/pip +openpyxl +xl +not installed/);
    expect(t.stdout).toContain('aka agent hours-bot packages remove <tool>');
    seen = [];
    {
      signIn();
      const q = io(); let asked = 0;
      q.ask = async () => { asked++; return 'n'; };
      expect(await main(['agent', 'hours-bot', 'packages', 'remove', 'pdf'], q)).toBe(0);
      expect(asked).toBe(0);
      expect(calls()).toEqual(['GET /api/agents', 'GET /api/agents/hours-bot/packages', 'DELETE /api/agents/hours-bot/packages/pdf']);
      expect(q.stdout).toContain('✓ Removed the packages of pdf');
    }
    // --yes is accepted and changes nothing
    seen = [];
    t = await run(['agent', 'hours-bot', 'packages', 'remove', 'pdf', '--yes'], ['GET /api/agents', 'GET /api/agents/hours-bot/packages', 'DELETE /api/agents/hours-bot/packages/pdf']);
    expect(t.stdout).toContain('✓ Removed the packages of pdf');
    // not installed: the console shows no Remove; nothing sent
    seen = [];
    t = await run(['agent', 'hours-bot', 'packages', 'remove', 'xl', '--yes'], ['GET /api/agents', 'GET /api/agents/hours-bot/packages'], { code: 1 });
    expect(t.stderr).toContain('No packages recorded for xl.');
    // who may not: the console's faded title
    seen = [];
    route({ 'GET /api/agents/hours-bot/packages': { ...P, remove: { allowed: false, title: 'Remove package from this tool · needs delete on Agents (you are Viewer)' } } });
    t = await run(['agent', 'hours-bot', 'packages', 'remove', 'pdf', '--yes'], ['GET /api/agents', 'GET /api/agents/hours-bot/packages'], { code: 1 });
    expect(t.stderr).toContain('✗ Remove package from this tool · needs delete on Agents (you are Viewer)');
    seen = [];
    route({ 'GET /api/agents/hours-bot/packages': { agent: 'hours-bot', packages: [] } });
    t = await run(['agent', 'hours-bot', 'packages'], ['GET /api/agents', 'GET /api/agents/hours-bot/packages']);
    expect(t.stdout).toContain('No packages. Libraries this agent’s tools bring show here once installed on your gateway.');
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
    const t = await run(['agent', 'hours-bot', 'steps'], ['GET /api/agents', 'GET /api/agents/hours-bot/steps']);
    for (const s of ['hours-bot · Steps', 'edits write to agents/hours-bot.md', '1  Ask', 'Ask what they need.', 'capture need', 'handoff: front-desk · Chat', '↳ if a person → handoff', 'if done → resolve', 'else → step 2', 'handoff: front-desk · Inbox', '↳ if approved → step 3', 'GUARDRAILS', 'Never promise a time.', 'aka agent hours-bot steps set --file steps.json']) expect(t.stdout).toContain(s);
    expect((await runJson(['agent', 'hours-bot', 'steps'])).steps).toEqual(STEPS.steps);
    route({ 'GET /api/agents/hours-bot/steps': { ...STEPS, save: { allowed: false, title: 'Save · needs write on Agents (you are Viewer)' } } });
    seen = [];
    expect((await run(['agent', 'hours-bot', 'steps'], ['GET /api/agents', 'GET /api/agents/hours-bot/steps'])).stdout).not.toContain('steps set');
    for (const argv of [['hours-bot', 'steps', 'extra'], ['hours-bot', 'steps', 'set'], ['hours-bot', 'steps', 'set', 'x']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
  });
  it('steps set: asks, then the console\'s Save (PUT …/steps) with { file } from steps --json or { markdown }; a Viewer is refused before sending', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'aka-steps-'));
    const json = path.join(dir, 'steps.json'); const md = path.join(dir, 'hours-bot.md');
    writeFileSync(json, JSON.stringify(STEPS)); writeFileSync(md, '---\nname: hours-bot\n---\n');
    let sent: unknown;
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot/steps': STEPS });
    routes['PUT /api/agents/hours-bot/steps'] = (b) => { sent = b; return { json: { path: 'agents/hours-bot.md', mtime: 'now', diagnostics: [{ level: 'warning', message: 'no teams.yaml', line: 2 }], message: 'Edited steps in the builder' } }; };
    let t = await run(['agent', 'hours-bot', 'steps', 'set', '--file', json], ['GET /api/agents', 'GET /api/agents/hours-bot/steps'], { code: 1, answers: ['n'] });
    expect(t.stdout).toContain('Not saved.');
    seen = [];
    t = await run(['agent', 'hours-bot', 'steps', 'set', '--file', json], ['GET /api/agents', 'GET /api/agents/hours-bot/steps', 'PUT /api/agents/hours-bot/steps'], { answers: ['y'] });
    expect(sent).toEqual({ file: FILE });
    expect(t.stdout).toContain('✓ Saved agents/hours-bot.md');
    expect(t.stdout).toContain('line 2: no teams.yaml');
    seen = [];
    await run(['agent', 'hours-bot', 'steps', 'set', '--file', md, '--yes'], ['GET /api/agents', 'GET /api/agents/hours-bot/steps', 'PUT /api/agents/hours-bot/steps']);
    expect(sent).toEqual({ markdown: '---\nname: hours-bot\n---\n' });
    route({ 'GET /api/agents/hours-bot/steps': { ...STEPS, save: { allowed: false, title: 'Save · needs write on Agents (you are Viewer)' } } });
    seen = [];
    t = await run(['agent', 'hours-bot', 'steps', 'set', '--file', json, '--yes'], ['GET /api/agents', 'GET /api/agents/hours-bot/steps'], { code: 1 });
    expect(t.stderr).toContain('Save · needs write on Agents (you are Viewer)');
    expect(await main(['agent', 'hours-bot', 'steps', 'set', '--file', path.join(dir, 'missing.md')], io())).toBe(2);
    rmSync(dir, { recursive: true, force: true });
  });
  it('knowledge: the sources card; attach / detach ask nothing and send the console\'s call; the server\'s message is printed', async () => {
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot/knowledge': KNOW, 'POST /api/agents/hours-bot/knowledge/attach': { path: 'agents/hours-bot.md', mtime: 'now', diagnostics: [], message: 'Attached Price list to hours-bot', source: 'prices' }, 'POST /api/agents/hours-bot/knowledge/detach': { path: 'agents/hours-bot.md', mtime: 'now', diagnostics: [], message: 'Detached faq from hours-bot', source: 'faq' } });
    let t = await run(['agent', 'hours-bot', 'knowledge'], ['GET /api/agents', 'GET /api/agents/hours-bot/knowledge']);
    for (const s of ['Sources for hours-bot', 'FAQ', 'Website · 64 pages · daily', 'own', '412 chunks', 'Every step', 'Available in this workspace', 'Price list', '(prices)', 'aka agent hours-bot knowledge attach <source>', 'aka agent hours-bot knowledge detach <source>']) expect(t.stdout).toContain(s);
    seen = [];
    t = await run(['agent', 'hours-bot', 'knowledge', 'attach', 'prices'], ['GET /api/agents', 'GET /api/agents/hours-bot/knowledge', 'POST /api/agents/hours-bot/knowledge/attach']);
    expect(seen[2].body).toEqual({ source: 'prices' });
    expect(t.stdout).toContain('✓ Attached Price list to hours-bot');
    seen = [];
    t = await run(['agent', 'hours-bot', 'knowledge', 'detach', 'faq'], ['GET /api/agents', 'GET /api/agents/hours-bot/knowledge', 'POST /api/agents/hours-bot/knowledge/detach']);
    expect(t.stdout).toContain('✓ Detached faq from hours-bot');
    route({ 'GET /api/agents/hours-bot/knowledge': { ...KNOW, sources: [], available: [], empty: 'hours-bot lists no knowledge. Attach a source below, or add `- knowledge: <id>` to a step.', attach: { allowed: false, title: 'Attach · needs write on Agents (you are Viewer)' } } });
    seen = [];
    t = await run(['agent', 'hours-bot', 'knowledge'], ['GET /api/agents', 'GET /api/agents/hours-bot/knowledge']);
    expect(t.stdout).toContain('hours-bot lists no knowledge.');
    seen = [];
    t = await run(['agent', 'hours-bot', 'knowledge', 'attach', 'prices'], ['GET /api/agents', 'GET /api/agents/hours-bot/knowledge'], { code: 1 });
    expect(t.stderr).toContain('Attach · needs write on Agents (you are Viewer)');
    for (const argv of [['hours-bot', 'knowledge', 'attach'], ['hours-bot', 'knowledge', 'detach', 'a', 'b'], ['hours-bot', 'knowledge', 'extra']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
  });
});

describe('§12 conversations (capability 12: the server\'s rows, filters and derived view)', () => {
  const today = new Date(); today.setHours(22, 56, 0, 0);
  const LABELS = { sources: { members: 'Members', public: 'Public', scheduled: 'Scheduled', try: 'Try', test: 'Test suite' }, statuses: { open: 'open', waiting: 'waiting on team', finished: 'finished', failed: 'failed check' }, channels: { cli: 'CLI' } };
  const row = (o: Record<string, unknown>) => ({ who: 'V4 Owner', first: '', people: [], env: '', ...o });
  const L = {
    sessions: [
      { id: 's_mwzx1', agent: 'invoice-final', created: today.toISOString(), updated: today.toISOString(), preview: 'Make an invoice for Acme Ltd', test: true, channel: 'cli', source: 'use', row: row({ id: 's_mwzx1', agent: 'invoice-final', first: 'Make an invoice for Acme Ltd', source: 'try', channel: 'cli', created: today.toISOString(), status: 'open' }) },
      { id: 's_mvq2', agent: 'invoice-final', created: '2026-11-25T10:00:00Z', updated: '2026-11-25T10:00:00Z', preview: 'Can I get my invoice resent?', source: 'schedule', row: row({ id: 's_mvq2', agent: 'invoice-final', title: 'Invoice resend', who: 'Schedule · invoice-final', source: 'scheduled', created: '2026-11-25T10:00:00Z', status: 'finished' }) },
    ],
    view: { me: 'V4 Owner', total: 2, filters: { agents: ['all', 'invoice-final'], froms: ['all', 'harness', 'cli'], envs: ['all'] }, labels: LABELS },
  };
  it('conversations: one call for both sources, each row as the console draws it (tag, channel, status, started, title or first, who)', async () => {
    route({ 'GET /api/sessions': L });
    const t = await run(['conversations'], ['GET /api/sessions']);
    // without --date: the last 30 days, the console's start, said where the console's filter bar says it
    expect(new URLSearchParams(seen[0].query)).toEqual(new URLSearchParams({ view: '1', date: '30' }));
    expect(t.stdout).toContain('  Date · last 30 days (--date all for everything)\n\n');
    expect(t.stdout.indexOf('Date · last 30 days')).toBeLessThan(t.stdout.indexOf('s_mwzx1'));
    // S2-112 (2-10): columns two spaces apart ("Try · CLI" is one column), then the title · who
    expect(t.stdout).toMatch(/s_mwzx1 +invoice-final +Try · CLI +open +today 22:56\s+Make an invoice for Acme Ltd · V4 Owner/);
    expect(t.stdout).toMatch(/s_mvq2 +invoice-final +Scheduled +finished +25 Nov.*\s+Invoice resend · Schedule · invoice-final/);
    expect(await runJson(['conversations'])).toEqual(L);
  });
  it('conversations: the console\'s filters go to the server (src, agent, from, status, q); schedule is the Scheduled tab', async () => {
    route({ 'GET /api/sessions': { sessions: [], view: { ...L.view, total: 2 } } });
    const t = await run(['conversations', '--source', 'schedule', '--agent', 'invoice-final', '--channel', 'cli', '--status', 'open', '--search', 'acme ltd'], ['GET /api/sessions']);
    expect(new URLSearchParams(seen[0].query)).toEqual(new URLSearchParams({ view: '1', src: 'scheduled', agent: 'invoice-final', from: 'cli', status: 'open', q: 'acme ltd', date: '30' }));
    expect(t.stdout).toContain('No conversations match. Clear a filter, or widen the date range.');
    seen = [];
    routes['GET /api/sessions'] = () => ({ status: 400, json: { error: 'status must be one of all, open, waiting, finished, failed' } });
    const b = await run(['conversations', '--status', 'nope'], ['GET /api/sessions'], { code: 1 });
    expect(b.stderr).toContain('status must be one of all, open, waiting, finished, failed');
    seen = [];
    route({ 'GET /api/sessions': { sessions: [], view: { ...L.view, total: 0 } } });
    expect((await run(['conversations'], ['GET /api/sessions'])).stdout).toContain('No conversations yet.');
    // the console's Date and Environment filters: the server's date steps (30, 7, 1, all) and env
    for (const [flag, date, words] of [['30d', '30', 'last 30 days'], ['7d', '7', 'last 7 days'], ['today', '1', 'today'], ['all', 'all', 'all time']]) {
      seen = [];
      const d = await run(['conversations', '--date', flag, '--environment', 'prod'], ['GET /api/sessions']);
      expect(new URLSearchParams(seen[0].query)).toEqual(new URLSearchParams({ view: '1', env: 'prod', date }));
      expect(d.stdout).toContain(`  Date · ${words}\n`);
      expect(d.stdout).not.toContain('--date all for everything');
    }
    expect(await main(['conversations', '--date', '5d'], io())).toBe(2);
  });
  it('conversation <id>: the server\'s view (source, who, status, team decisions as events, every file, the finished line)', async () => {
    const S = {
      id: 's_1', agent: 'hours-bot', status: 'resolved', test: true,
      transcript: [{ role: 'user', text: 'Open Saturday?' }, { role: 'assistant', text: 'No, closed.', agent: 'hours-bot' }, { role: 'human', name: 'Jon Lee', text: 'Checking.' }, { role: 'user', text: '[Support approved] fine' }],
      keptFiles: [{ name: 'a.pdf' }],
      view: { status: 'finished', source: 'try', statusLabel: 'finished', sourceLabel: 'Try', who: 'V4 Owner', finish: { finished: true, over: true, line: 'The agent finished.', placeholder: 'Keep trying the agent…', afterSend: 'new' }, decisions: [{ index: 3, team: 'Support', approved: true, note: 'fine' }], files: [{ name: 'b.png', from: 'agent', draft: 1 }, { name: 'a.pdf', from: 'user' }] },
    };
    route({ 'GET /api/sessions/s_1': S });
    const t = await run(['conversation', 's_1'], ['GET /api/sessions/s_1']);
    expect(seen[0].query).toBe('?view=1');
    expect(t.stdout).toContain('● hours-bot  · Try · V4 Owner · finished · s_1\n');
    expect(t.stdout).toContain('you › Open Saturday?\nhours-bot › No, closed.\nJon Lee › Checking.\n  ✓ Support approved · fine\n');
    expect(t.stdout).not.toContain('you › [Support approved]');
    expect(t.stdout).toContain('  The agent finished.\n');
    expect(t.stdout).toContain('↳ files b.png, a.pdf');
    expect(await runJson(['conversation', 's_1'])).toEqual(S);
  });
});

describe('§13 conversation files (capability 13: the Files panel and its Save to repository)', () => {
  const FILES = { files: [
    { name: 'quote.pdf', type: 'application/pdf', from: 'agent', draft: 2, save: { offered: true, path: 'files/hours-bot/quote.pdf' } },
    { name: 'chart.png', type: 'image/png', from: 'agent', draft: 1, saved: 'files/hours-bot/chart.png', save: { offered: false, path: 'files/hours-bot/chart.png' } },
    { name: 'in.csv', type: 'text/csv', from: 'user', save: { offered: false, path: 'files/hours-bot/in.csv' } },
  ] };
  it('files: the server\'s list, newest first, saved or not, and how to save', async () => {
    route({ 'GET /api/sessions/s_1/files': FILES });
    const t = await run(['conversation', 's_1', 'files'], ['GET /api/sessions/s_1/files']);
    expect(t.stdout).toMatch(/quote\.pdf +agent · draft 2 +not saved\n/);
    expect(t.stdout).toMatch(/chart\.png +agent · draft 1 +saved to files\/hours-bot\/chart\.png\n/);
    expect(t.stdout).toMatch(/in\.csv +you +not saved\n/);
    expect(t.stdout).toContain('Save to repository: aka conversation s_1 files save <name>');
    expect(await runJson(['conversation', 's_1', 'files'])).toEqual(FILES);
    seen = [];
    route({ 'GET /api/sessions/s_2/files': { files: [] } });
    expect((await run(['conversation', 's_2', 'files'], ['GET /api/sessions/s_2/files'])).stdout).toContain('No files in this conversation.');
  });
  it('files save: the console\'s Save to repository (same route, its default path or --path; no question); a refusal is the server\'s', async () => {
    let body: unknown;
    route({ 'GET /api/sessions/s_1/files': FILES });
    routes['POST /api/sessions/s_1/files/quote.pdf/save'] = (b) => { body = b; return { json: { path: 'files/hours-bot/quote.pdf' } }; };
    const t = await run(['conversation', 's_1', 'files', 'save', 'quote.pdf'], ['GET /api/sessions/s_1/files', 'POST /api/sessions/s_1/files/quote.pdf/save']);
    expect(body).toEqual({});
    expect(t.stdout).toContain('✓ Saved quote.pdf to files/hours-bot/quote.pdf');
    seen = [];
    routes['POST /api/sessions/s_1/files/quote.pdf/save'] = (b) => { body = b; return { json: { path: 'files/quotes/q.pdf' } }; };
    expect((await run(['conversation', 's_1', 'files', 'save', 'quote.pdf', '--path', 'files/quotes/q.pdf'], ['GET /api/sessions/s_1/files', 'POST /api/sessions/s_1/files/quote.pdf/save'])).stdout).toContain('✓ Saved quote.pdf to files/quotes/q.pdf');
    expect(body).toEqual({ path: 'files/quotes/q.pdf' });
    seen = [];
    routes['POST /api/sessions/s_1/files/quote.pdf/save'] = () => ({ status: 403, json: { error: 'forbidden', need: 'repository.write', message: 'Save to repository · needs write on Repository (you are Viewer)' } });
    expect((await run(['conversation', 's_1', 'files', 'save', 'quote.pdf'], ['GET /api/sessions/s_1/files', 'POST /api/sessions/s_1/files/quote.pdf/save'], { code: 1 })).stderr).toContain('Save to repository · needs write on Repository (you are Viewer)');
    for (const argv of [['conversation', 's_1', 'files', 'save'], ['conversation', 's_1', 'files', 'delete', 'x'], ['conversation', 's_1', 'files', 'delete-unsaved', 'x'], ['conversation', 's_1', 'other']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
  });
  it('files save on a file the console offers no Save for (an upload, or already saved): the server\'s reason, nothing sent', async () => {
    route({ 'GET /api/sessions/s_1/files': { files: [
      { name: 'in.csv', from: 'user', save: { offered: false, path: 'files/hours-bot/in.csv', why: 'The console offers Save to repository only for files the agent made; in.csv was uploaded.' } },
      { name: 'chart.png', from: 'agent', saved: 'files/hours-bot/chart.png', save: { offered: false, path: 'files/hours-bot/chart.png', why: 'chart.png is already saved to files/hours-bot/chart.png.' } },
    ] } });
    let t = await run(['conversation', 's_1', 'files', 'save', 'in.csv'], ['GET /api/sessions/s_1/files'], { code: 1 });
    expect(t.stderr).toContain('✗ The console offers Save to repository only for files the agent made; in.csv was uploaded.');
    seen = [];
    t = await run(['conversation', 's_1', 'files', 'save', 'chart.png'], ['GET /api/sessions/s_1/files'], { code: 1 });
    expect(t.stderr).toContain('✗ chart.png is already saved to files/hours-bot/chart.png.');
  });
  it('files delete-unsaved: the console\'s Delete unsaved files (its question as y/N, --yes skips it); the Viewer is refused with the console\'s title and nothing is sent', async () => {
    const DU = { offered: true, names: ['quote.pdf', 'in.csv'], question: 'Delete 2 unsaved files? Saved files stay.', allowed: true, title: 'Delete unsaved files', need: { area: 'conversations', op: 'write' } };
    route({ 'GET /api/sessions/s_1/files': { ...FILES, deleteUnsaved: DU }, 'POST /api/sessions/s_1/files/delete-unsaved': { deleted: ['quote.pdf', 'in.csv'] } });
    // n: asked, nothing deleted
    let t = await run(['conversation', 's_1', 'files', 'delete-unsaved'], ['GET /api/sessions/s_1/files'], { code: 1, answers: ['n'] });
    expect(t.stdout).toContain('Delete 2 unsaved files? Saved files stay.\n  quote.pdf, in.csv\n');
    expect(t.stdout).toContain('Not deleted.');
    seen = [];
    t = await run(['conversation', 's_1', 'files', 'delete-unsaved'], ['GET /api/sessions/s_1/files', 'POST /api/sessions/s_1/files/delete-unsaved'], { answers: ['y'] });
    expect(t.stdout).toContain('✓ Deleted quote.pdf, in.csv');
    seen = [];
    t = await run(['conversation', 's_1', 'files', 'delete-unsaved', '--yes'], ['GET /api/sessions/s_1/files', 'POST /api/sessions/s_1/files/delete-unsaved']);
    expect(t.stdout).not.toContain('Saved files stay.');
    // every file saved: nothing to delete, nothing sent
    seen = [];
    route({ 'GET /api/sessions/s_1/files': { ...FILES, deleteUnsaved: { ...DU, offered: false, names: [], question: 'Every file is saved' } } });
    expect((await run(['conversation', 's_1', 'files', 'delete-unsaved', '--yes'], ['GET /api/sessions/s_1/files'])).stdout).toContain('Every file is saved: nothing to delete.');
    // S2-115 (2-10): no files at all: the console's Files panel line
    seen = [];
    route({ 'GET /api/sessions/s_1/files': { ...FILES, files: [], deleteUnsaved: { ...DU, offered: false, names: [], question: 'Every file is saved' } } });
    expect((await run(['conversation', 's_1', 'files', 'delete-unsaved', '--yes'], ['GET /api/sessions/s_1/files'])).stdout).toBe('  No files in this conversation.\n');
    // the Viewer: the console's faded title, exit 1, no POST
    seen = [];
    route({ 'GET /api/sessions/s_1/files': { ...FILES, deleteUnsaved: { ...DU, allowed: false, title: 'Delete unsaved files · needs write on Conversations (you are Viewer)' } } });
    t = await run(['conversation', 's_1', 'files', 'delete-unsaved', '--yes'], ['GET /api/sessions/s_1/files'], { code: 1 });
    expect(t.stderr).toContain('✗ Delete unsaved files · needs write on Conversations (you are Viewer)');
  });
  // 2-3b: the Viewer's answer in the terminal, and C12's download
  const inDir = async (argv: string[], code = 0) => { signIn(); const t = Object.assign(io(), { cwd: home }); const c = await main(argv, t); expect(c, t.stderr).toBe(code); return t; };
  it('files view: code printed with line numbers; a site\'s preview link; a tree; anything else saved to ./out/', async () => {
    const A = (o: Record<string, unknown>) => ({ name: 'x', link: '/api/sessions/s_1/files/x/view/content?r=code', note: '', type: 'text/x-python', renderer: 'code', mode: 'as-is', size: 8, download: '/api/sessions/s_1/files/x', ...o });
    route({ 'GET /api/sessions/s_1/files/run.py/view': A({ name: 'run.py', kind: 'text', note: 'Python code', link: '/api/sessions/s_1/files/run.py/view/content?r=code' }), 'GET /api/sessions/s_1/files/run.py/view/content': 'print(1)' });
    let t = await inDir(['conversation', 's_1', 'files', 'view', 'run.py']);
    expect(t.stdout).toContain('run.py  code · text/x-python · 8 B');
    expect(t.stdout).toContain('Python code');
    expect(t.stdout).toMatch(/1 {2}"print\(1\)"/);
    route({ 'GET /api/sessions/s_1/files/app.zip/view': A({ name: 'app.zip', kind: 'site', type: 'application/x-site+zip', renderer: 'site', mode: 'site', link: 'http://h/preview/acme/tok.sig/', note: 'A site: it runs at its preview link.' }) });
    t = await inDir(['conversation', 's_1', 'files', 'view', 'app.zip']);
    expect(t.stdout).toContain('Preview link: http://h/preview/acme/tok.sig/');
    route({ 'GET /api/sessions/s_1/files/code.zip/view': A({ name: 'code.zip', kind: 'tree', type: 'application/zip', entries: [{ name: 'src/', size: 0, dir: true }, { name: 'src/a.py', size: 3, dir: false, view: '…' }] }) });
    t = await inDir(['conversation', 's_1', 'files', 'view', 'code.zip']);
    expect(t.stdout).toContain('src/a.py');
    expect(t.stdout).toContain('aka conversation s_1 files view code.zip --path <file>');
    // a website in a zip a person sent: the files, then the server's question (default no)
    const offer = { title: 'This zip holds a website. Open it at a link?', text: 'Anyone who has the link can open it.', open: 'Open the website', files: 'Just show the files' };
    const VIEW = '/api/sessions/s_1/files/mine.zip/view';
    routes[`GET ${VIEW}`] = () => (/openSite=1/.test(seen[seen.length - 1].query)
      ? { json: A({ name: 'mine.zip', kind: 'site', type: 'application/x-site+zip', link: 'http://h/preview/acme/me.sig/' }) }
      : { json: A({ name: 'mine.zip', kind: 'tree', type: 'application/x-site+zip', entries: [{ name: 'index.html', size: 6, dir: false, view: '…' }], siteOffer: offer }) });
    const site = async (args: string[], o: { answers?: Array<string | null>; interactive?: boolean } = {}) => { signIn(); seen = []; let opened = ''; const x = Object.assign(io(o.answers), { cwd: home, open: (u: string) => { opened = u; }, ...(o.interactive === false ? { interactive: false } : {}) }); expect(await main(['conversation', 's_1', 'files', 'view', 'mine.zip', ...args], x), x.stderr).toBe(0); return { ...x, opened, yes: seen.filter((q) => /openSite=1/.test(q.query)).length, asked: seen.length }; };
    for (const a of ['', 'n', null]) {
      const no = await site(['--open'], { answers: [a] });
      expect(no.stdout).toContain('index.html'); expect(no.stdout).toContain(offer.text); expect(no.stdout).toContain('No link was made.');
      expect(no).toMatchObject({ yes: 0, asked: 1, opened: '' }); expect(no.stdout).not.toContain('/preview/');
    }
    const y = await site(['--open'], { answers: ['y'] });
    expect(y.stdout.indexOf('index.html')).toBeLessThan(y.stdout.indexOf('Preview link: http://h/preview/acme/me.sig/'));
    expect(y).toMatchObject({ yes: 1, asked: 2, opened: 'http://h/preview/acme/me.sig/' });
    expect(await site(['--yes'])).toMatchObject({ yes: 1, asked: 1, stdout: expect.stringContaining('Preview link:') });
    // no one to ask: no link, and how to say yes
    const piped = await site([], { answers: ['y'], interactive: false });
    expect(piped).toMatchObject({ yes: 0, asked: 1 }); expect(piped.stdout).toContain('No link was made. To say yes: aka conversation s_1 files view mine.zip --yes');
    const js = await site(['--json'], { answers: ['y'] });
    expect(js).toMatchObject({ yes: 0, asked: 1 }); expect(JSON.parse(js.stdout)).toMatchObject({ kind: 'tree', siteOffer: offer }); expect(js.stderr).toContain('files view mine.zip --yes');
    expect(JSON.parse((await site(['--json', '--yes'])).stdout)).toMatchObject({ kind: 'site' });
    route({ 'GET /api/sessions/s_1/files/clip.mp4/view': A({ name: 'clip.mp4', kind: 'video', type: 'video/mp4', renderer: 'video', link: '/api/sessions/s_1/files/clip.mp4/view/content?r=video' }), 'GET /api/sessions/s_1/files/clip.mp4/view/content': 'MP4' });
    t = await inDir(['conversation', 's_1', 'files', 'view', 'clip.mp4']);
    expect(t.stdout).toContain('Saved to out/clip.mp4');
    expect(readFileSync(path.join(home, 'out', 'clip.mp4'), 'utf8')).toBe('"MP4"');
  });
  it('files download (C12): one file, or --all, saved to ./out/ or --out', async () => {
    route({ 'GET /api/sessions/s_1/files': FILES, 'GET /api/sessions/s_1/files/chart.png': 'PNG' });
    let t = await inDir(['conversation', 's_1', 'files', 'download', 'chart.png', '--out', 'got']);
    expect(t.stdout).toContain('✓ chart.png → got/chart.png');
    expect(readFileSync(path.join(home, 'got', 'chart.png'), 'utf8')).toBe('"PNG"');
    t = await inDir(['conversation', 's_1', 'files', 'download'], 2);
    expect(t.stderr).toContain('Name a file, or --all');
  });
  it('files download: a file not ready yet (404 while the gateway starts) is read again, as the console does', async () => {
    let n = 0;
    routes['GET /api/sessions/s_1/files/late.txt'] = () => (++n < 2 ? { status: 404, json: { error: 'not found' } } : { json: 'LATE' });
    const t = await inDir(['conversation', 's_1', 'files', 'download', 'late.txt', '--out', 'got']);
    expect(n).toBe(2);
    expect(t.stdout).toContain('✓ late.txt → got/late.txt');
    expect(readFileSync(path.join(home, 'got', 'late.txt'), 'utf8')).toBe('"LATE"');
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
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/happy-path ✓ passed 26 Nov core · 4 checks/);
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/approval-declined never run edge/);
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/other ✗ 2 failed 26 Nov core · 3 checks/);
    seen = [];
    const a = io(); expect(await main(['tests', '--agent', 'invoice-final'], a)).toBe(0);
    expect(a.stdout).toContain('happy-path'); expect(a.stdout).not.toContain('other'); expect(a.stdout).not.toContain('approval-declined');
    const j = await runJson(['tests', '--agent', 'invoice-final']);
    // capability 25: `enabled` added
    expect(j).toEqual({ enabled: true, cases: [{ name: 'happy-path', kind: 'core', lastRun: V.runs[1] }] });
  });

  // ---- capability 25 ----
  const RD = (o: Record<string, unknown> = {}) => ({ id: 'tr_13', case: 'refund-desk', agent: 'refund-desk-1', item: 'i1', itemLabel: 'Item 1', itemOrder: 1, run: 13, built: true, startedAt: '2026-11-26T10:00:00Z', buildPass: 3, buildTotal: 4, usePass: 5, useFail: 0, useSkipped: 0, useTotal: 5, cost: 0.12, calls: 7, passed: false, verdict: 'fail', ...o });
  it('the refund-desk example: use checks 5/5, a build check failed in a run that built the agent → ✗ 1 failed (the Tests page\'s rule)', async () => {
    route({ 'GET /api/tests': { enabled: true, cases: [{ name: 'refund-desk', kind: 'core' }], runs: [RD()] } });
    const t = await run(['tests'], ['GET /api/tests']);
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/refund-desk ✗ 1 failed 26 Nov core · 5 checks/);
    // an older server without `passed`: the same rule here
    route({ 'GET /api/tests': { enabled: true, cases: [{ name: 'refund-desk', kind: 'core' }], runs: [RD({ passed: undefined, verdict: undefined })] } });
    seen = [];
    const o = io(); expect(await main(['tests'], o)).toBe(0);
    expect(o.stdout).toMatch(/refund-desk .*✗ 1 failed/);
  });
  it('the last run: the newest start time, then the higher run number', async () => {
    route({ 'GET /api/tests': { enabled: true, cases: [{ name: 'refund-desk', kind: 'core' }], runs: [RD({ id: 'a', run: 14, passed: true, verdict: 'pass', buildPass: 4 }), RD({ id: 'b', run: 13 })] } });
    signIn();
    const j = await runJson(['tests']) as { cases: Array<{ lastRun: { id: string } }> };
    expect(j.cases[0].lastRun.id).toBe('a');
  });
  it('--json on a plan without Tests says enabled:false', async () => {
    route({ 'GET /api/tests': { enabled: false } });
    signIn();
    expect(await runJson(['tests'])).toEqual({ enabled: false, cases: [] });
    seen = [];
    const t = await run(['tests', 'refund-desk'], ['GET /api/tests']);
    expect(t.stdout).toContain('Tests are not turned on for this workspace.');
  });
  it('aka tests <case>: the case page (file, agents, history with Build / Use and the verdict)', async () => {
    route({ 'GET /api/tests': { enabled: true, cases: [], runs: [] }, 'GET /api/tests/cases/refund-desk': { case: 'refund-desk', file: 'agent: refund-desk-1\nkind: core\n', runs: [RD(), RD({ id: 'tr_14', run: 14, buildPass: 4, passed: true, verdict: 'pass' })] } });
    const t = await run(['tests', 'refund-desk'], ['GET /api/tests', 'GET /api/tests/cases/refund-desk']);
    expect(t.stdout).toContain('File');
    expect(t.stdout).toContain('tests/refund-desk.yaml');
    expect(t.stdout).toContain('refund-desk-1 · persistent · 2 runs');
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/tr_14 Item 1 · run 14 · refund-desk-1 · 26 Nov · ✓ Build 4\/4 · ✓ Use 5\/5 · \$0\.120 · 7 calls · ✓ passed/);
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/tr_13 Item 1 · run 13 · refund-desk-1 · 26 Nov · ✗ Build 1 3\/4 · ✓ Use 5\/5 · \$0\.120 · 7 calls · ✗ 1 failed/);
    expect(t.stdout.indexOf('tr_14')).toBeLessThan(t.stdout.indexOf('tr_13'));
  });
  it('aka tests <case> <run>: the run\'s status line and its checks; a run of another case is refused', async () => {
    const RUN = { ...RD(), title: 'Refund desk', turns: [], checks: [{ part: 'build', type: 'structure', status: 'pass' }, { part: 'build', type: 'tool', spec: 'has the refund tool', status: 'fail', evidence: 'no refund tool' }, { part: 'use', type: 'reply', spec: 'gives the order number', status: 'pass' }], usage: { cost: 0.12, calls: 7 } };
    route({ 'GET /api/tests': { enabled: true, cases: [], runs: [] }, 'GET /api/tests/runs/tr_13': RUN });
    const t = await run(['tests', 'refund-desk', 'tr_13'], ['GET /api/tests', 'GET /api/tests/runs/tr_13']);
    expect(t.stdout).toContain('Test suite · Refund desk · run 13');
    expect(t.stdout).toContain('✗ A check failed · waiting for you');
    expect(t.stdout).toContain('✗ has the refund tool · no refund tool');
    expect(t.stdout).toContain('✓ gives the order number');
    seen = [];
    const o = io(); expect(await main(['tests', 'other-case', 'tr_13'], o)).toBe(2);
    expect(o.stderr).toContain('Run tr_13 is a run of refund-desk, not other-case.');
  });
  it('another project\'s run or case: the server\'s "not found in this project" (exit 1)', async () => {
    route({ 'GET /api/tests': { enabled: true, cases: [], runs: [] } });
    routes['GET /api/tests/cases/beta-case'] = () => ({ status: 404, json: { error: 'not found in this project', project: true } });
    const o = io(); signIn(); expect(await main(['tests', 'beta-case'], o)).toBe(1);
    expect(o.stderr).toContain('not found in this project');
  });
});

describe('capability 26: aka monitor (the console\'s Monitor, from GET /api/stats/summary)', () => {
  const S = {
    view: { tiles: [{ l: 'Conversations', v: '15', d: 'all time' }, { l: 'Model cost', v: '$0.61', d: '30 days · newest 60' }, { l: 'Cost per conversation', v: '$0.101', d: 'Use and scheduled' }, { l: 'Hand-offs', v: '2', d: '1 waiting on team' }, { l: 'Failed checks', v: '1', d: 'test suite · run 12' }],
      bars: [], range: 'Nov 18 to Dec 1', activity: [{ l: 'Test runs', sub: 'test suite', cost: '$0.40', w: '0%' }, { l: 'Public channels', sub: 'widget, hosted page · no cost', cost: '—', w: '0%' }], activityTotal: '$0.61',
      bySource: [{ l: 'Public', s: 'public', n: '4 conv.', cost: '—', w: '0%' }, { l: 'Members', s: 'members', n: '5 conv.', cost: '$0.21', w: '0%' }], testCost: '$0.400' },
    days: [{ day: '2026-11-30', n: 2 }, { day: '2026-12-01', n: 3 }],
    environments: { rows: [{ name: 'dev', where: 'Docker · local', version: '—', conversations: '4', calls: '9', cost: '$0.01' }], note: null },
    caching: { cost: '$0.036', hit: '56%', saved: '$0.012 (25%)', line: 'All model calls $0.036 · cache hit 56% · saved by caching $0.012 (25%)', tokens: [{ l: 'New in', v: '4,956' }, { l: 'Cache read', v: '8,903' }, { l: 'Cache write', v: '2,040' }, { l: 'Out', v: '1,977' }], note: 'saved vs no caching, on total cost' },
    agents: [{ agent: 'faq', label: 'faq', conversations: '6', calls: '5', cache: '63%', cost: '$0.025', saved: '$0.008 (24%)', perConversation: '$0.004' }, { agent: '(builder)', label: 'builder (building)', conversations: '—', calls: '2', cache: '40%', cost: '$0.010', saved: '$0.004 (27%)', perConversation: '—' }],
    byAgent: [{ agent: 'faq', conversations: 15, cost: 0.2 }], byEnvironment: [], totals: { conversations: 15, cost: 0.61, calls: 9 }, window: { days: 30, since: '2026-11-01T00:00:00.000Z', costLimit: 60 },
  };
  it('prints the console\'s numbers: the caching line and tokens, the tiles, per day, by activity and source, per agent (the builder\'s row), environments', async () => {
    // 2-3a: the Installed list's new-advisory alert comes first, as on the console's Monitor
    route({ 'GET /api/stats/summary': S, 'GET /api/connector/packages': { rows: [], audit: [], alert: '1 package installed on your gateway has a new security advisory. Review them in Settings › Engine and gateway › Installed (aka gateway packages).' } });
    const t = await run(['monitor'], ['GET /api/stats/summary', 'GET /api/connector/packages']);
    expect(t.stdout).toContain('1 package installed on your gateway has a new security advisory.');
    for (const s of ['All model calls $0.036 · cache hit 56% · saved by caching $0.012 (25%)', 'New in 4,956', 'Cache write 2,040', 'Saved: saved vs no caching, on total cost.', 'Nov 18 to Dec 1', 'Test suite runs add $0.400.', 'builder (building)', 'Costs come from your own model keys']) expect(t.stdout).toContain(s);
    expect(t.stdout).toMatch(/Conversations +15 +all time/);
    expect(t.stdout).toMatch(/Failed checks +1 +test suite · run 12/);
    expect(t.stdout).toMatch(/faq +6 +5 +63% +\$0\.025 +\$0\.008 \(24%\) +\$0\.004/);
    expect(t.stdout).toMatch(/dev +Docker · local +— +4 +9 +\$0\.01/);
    expect(t.stdout).toMatch(/12-01 3/);
    expect(await runJson(['monitor'])).toEqual(S);
  });
  it('the new-advisory alert names the gateways the rows are on (the console Monitor\'s banner words)', async () => {
    const r = (gw: { id: string; label: string }) => ({ id: gw.id, kind: 'tool', state: 'installed', packages: [], total: 1, why: [], installedAt: null, how: '', checkedAt: null, advisories: [{ id: 'GHSA-1', severity: 'HIGH', package: 'axios@1.6.0' }], size: null, lastUsed: null, removable: true, gateway: gw });
    route({ 'GET /api/stats/summary': S, 'GET /api/connector/packages': { rows: [r({ id: 'gw_3f2a9c1d', label: 'dev-gw' }), r({ id: 'gw_77aa0011', label: 'prod-gw' })], audit: [], alerts: 2, alert: 'old words' } });
    const t = await run(['monitor'], ['GET /api/stats/summary', 'GET /api/connector/packages']);
    expect(t.stdout).toContain('2 packages installed on 2 gateways (dev-gw, prod-gw) have a new security advisory. Review them in Settings › Execution & Gateway › Installed (aka gateway packages).');
    expect(t.stdout).not.toContain('old words');
  });
  it('aka monitor <agent>: that agent\'s row; an agent with no calls is refused with the nearest name', async () => {
    route({ 'GET /api/stats/summary': S });
    const t = await run(['monitor', 'faq'], ['GET /api/stats/summary']);
    expect(t.stdout).toMatch(/faq +6 +5 +63%/);
    expect(t.stdout).not.toContain('builder (building)');
    seen = [];
    const o = io(); expect(await main(['monitor', 'fqa'], o)).toBe(1);
    expect(o.stderr).toContain('No model calls of "fqa" on Monitor (last 30 days). Did you mean faq?');
    seen = [];
    const u = io(); expect(await main(['monitor', 'a', 'b'], u)).toBe(2);
  });
  it('step 2 (S2-86): --window 7d|30d|90d|all asks the server for that window and says it; another word is refused (exit 2, no call)', async () => {
    // 2-3a: the list's second call is the Installed list's alert (GET /api/connector/packages), as on the console's Monitor
    route({ 'GET /api/stats/summary': S, 'GET /api/connector/packages': { rows: [], audit: [] } });
    for (const [w, label] of [['7d', 'last 7 days'], ['90d', 'last 90 days'], ['all', 'all time']]) {
      seen = [];
      const t = await run(['monitor', '--window', w], ['GET /api/stats/summary', 'GET /api/connector/packages']);
      expect(seen[0].query).toBe(`?window=${w}`);
      expect(t.stdout).toContain(`usage and cost, ${label}`);
      expect(t.stdout).toContain(`Costs come from your own model keys: ${label}, every conversation.`);
    }
    seen = [];
    await run(['monitor'], ['GET /api/stats/summary', 'GET /api/connector/packages']);
    expect(seen[0].query).toBe('?window=30d');
    seen = [];
    const o = io(); expect(await main(['monitor', '--window', '14d'], o)).toBe(2);
    expect(o.stderr).toContain('window must be 7d, 30d, 90d or all');
    expect(seen).toHaveLength(0);
  });
});

describe('step 2 (S2-90): aka agent <name> test [<case>] (Tests › a case › Re-run)', () => {
  const EST = { agent: 'faq', cases: ['info-desk'], confirm: 'Run 1 test case on faq (2 messages): about $0.20 (earlier runs). It spends model calls on your own key.', estimate: { total: 0.2, unpriced: false, text: '', cases: [] } };
  const JOB = { id: 'tj_1', agent: 'faq', cases: ['info-desk'], status: 'done', done: 1, total: 1, runs: [{ case: 'info-desk', id: 'tr_9', verdict: 'pass' }], errors: [], startedAt: 'x', estimate: '' };
  it('shows the server\'s estimate and asks y/N; n spends nothing; y starts the run (confirm) and prints the verdict', async () => {
    route({ 'GET /api/tests/run': EST, 'POST /api/tests/run': { job: JOB } });
    let t = await run(['agent', 'faq', 'test', 'info-desk'], ['GET /api/tests/run'], { code: 1, answers: ['n'] });
    expect(t.stdout).toContain(EST.confirm);
    expect(t.stdout).toContain('Not run. Nothing was spent.');
    expect(seen[0].query).toBe('?agent=faq&case=info-desk');
    seen = [];
    t = await run(['agent', 'faq', 'test', 'info-desk'], ['GET /api/tests/run', 'POST /api/tests/run'], { answers: ['y'] });
    expect(seen[1].body).toEqual({ agent: 'faq', case: 'info-desk', confirm: true });
    expect(t.stdout).toMatch(/✓ passed +info-desk +\(aka tests info-desk tr_9\)/);
    seen = [];
    await run(['agent', 'faq', 'test', 'info-desk', '--yes'], ['GET /api/tests/run', 'POST /api/tests/run']);
  });
  it('several cases and none named: lists them (the console re-runs one case at a time); refusals are the server\'s words', async () => {
    route({ 'GET /api/tests/run': { ...EST, cases: ['a', 'b'] } });
    const t = await run(['agent', 'faq', 'test'], ['GET /api/tests/run'], { code: 2 });
    expect(t.stdout).toContain('faq has 2 test cases: a, b.');
    routes['GET /api/tests/run'] = () => ({ status: 403, json: { error: 'forbidden', message: 'Run tests · needs write on Tests' } });
    seen = [];
    const o = io(); signIn(); expect(await main(['agent', 'faq', 'test', 'a'], o)).toBe(1);
    expect(o.stderr).toContain('Run tests · needs write on Tests');
    expect(calls()).toEqual(['GET /api/tests/run']);
  });
});

describe('capability 26: aka monitor --by-model, --org, --by-project (the console\'s By model table and organization view)', () => {
  const M = (provider: string, model: string, calls: string, share?: string) => ({ provider, model, calls, ...(share ? { share } : {}), input: '1,956', cacheRead: '6,903', cacheWrite: '2,040', output: '1,577', cache: '63%', cost: provider === 'fake' ? 'no price' : '$0.025', saved: provider === 'fake' ? 'no price' : '$0.008 (24%)' });
  const ORG = { projects: [{ project: 'alpha', calls: '1', cache: '63%', cost: '$0.025', saved: '$0.008 (24%)' }, { project: 'beta', calls: '3', cache: '0%', cost: 'no price', saved: 'no price' }], models: [M('fake', 'fake-model', '3', '75%'), M('anthropic', 'claude-sonnet-5-5', '1', '25%')], mostUsed: 'Most used: fake/fake-model · 75% of calls', window: { days: 30, since: 'x' } };
  const SUM = { view: { tiles: [], bars: [], range: '', activity: [], activityTotal: '', bySource: [], testCost: '' }, days: [], environments: { rows: [], note: null }, caching: null, agents: [], models: [M('anthropic', 'claude-sonnet-5-5', '1')], org: null, byAgent: [], byEnvironment: [], byModel: [], totals: {}, window: { days: 30 } };
  it('--by-model: this project\'s calls by provider and model', async () => {
    route({ 'GET /api/stats/summary': SUM });
    const t = await run(['monitor', '--by-model'], ['GET /api/stats/summary']);
    expect(t.stdout).toMatch(/anthropic\/claude-sonnet-5-5 +1 +1,956 +6,903 +2,040 +1,577 +63% +\$0\.025 +\$0\.008 \(24%\)/);
  });
  it('--org: cost by project, then the whole organization\'s By model ranked by calls with the share and the most used; --by-project and --org --by-model each part', async () => {
    route({ 'GET /api/stats/organization': ORG });
    let t = await run(['monitor', '--org'], ['GET /api/stats/organization']);
    expect(t.stdout).toMatch(/alpha +1 +63% +\$0\.025 +\$0\.008 \(24%\)/);
    expect(t.stdout).toMatch(/beta +3 +0% +no price +no price/);
    expect(t.stdout).toContain('Most used: fake/fake-model · 75% of calls');
    expect(t.stdout.indexOf('fake/fake-model  ')).toBeLessThan(t.stdout.indexOf('anthropic/claude-sonnet-5-5'));
    expect(t.stdout).toMatch(/fake\/fake-model +3 +75%/);
    seen = [];
    t = await run(['monitor', '--by-project'], ['GET /api/stats/organization']);
    expect(t.stdout).toContain('Cost by project');
    expect(t.stdout).not.toContain('Most used');
    seen = [];
    t = await run(['monitor', '--org', '--by-model'], ['GET /api/stats/organization']);
    expect(t.stdout).not.toContain('Cost by project');
    expect(t.stdout).toContain('Most used: fake/fake-model · 75% of calls');
    signIn();
    expect(await runJson(['monitor', '--org'])).toEqual(ORG);
  });
  it('the organization view is refused with the server\'s words for someone who is not the organization\'s Owner or Admin (1); an agent with a flag is a usage mistake (2, nothing sent)', async () => {
    routes['GET /api/stats/organization'] = () => ({ status: 403, json: { error: 'forbidden', message: 'Cost by project · needs Owner or Admin (you are Viewer)' } });
    let t = await run(['monitor', '--org'], ['GET /api/stats/organization'], { code: 1 });
    expect(t.stderr).toContain('Cost by project · needs Owner or Admin (you are Viewer)');
    expect(t.stderr).not.toContain('Error 403');
    seen = [];
    t = await run(['monitor', 'faq', '--org'], [], { code: 2 });
    expect(t.stderr).toContain('Usage: aka monitor');
  });
});

describe('capability 29: aka status (the console\'s connection, version and licence lines)', () => {
  it('prints them first, without the fixed "Cloud mode"', async () => {
    route({
      'GET /api/health': { ok: true, connection: { ok: true, label: 'Hosted · all services active' }, mode: 'hosted', version: '0.1.0', update: 'up to date · 0.1.0', licence: 'Not required · hosted by AgentKubeApp' },
      'GET /api/projects': { projects: [{ slug: 'default' }] }, 'GET /api/agents': [], 'GET /api/environments': { names: [], rows: [] }, 'GET /api/inbox': { items: [] },
    });
    const t = await run(['status'], ['GET /api/health', 'GET /api/projects', 'GET /api/agents', 'GET /api/environments', 'GET /api/inbox']);
    expect(t.stdout).not.toContain('Cloud mode');
    expect(t.stdout).toMatch(/Connection +● Hosted · all services active/);
    expect(t.stdout).toMatch(/Version +up to date · 0\.1\.0/);
    expect(t.stdout).toMatch(/Licence +Not required · hosted by AgentKubeApp/);
    expect(seen[0].query).toBe('?view=1');
  });
  it('--json prints the server\'s health view as JSON (no text lines); hosted, it also asks for the services report and leaves it out when that fails', async () => {
    const H = { ok: true, connection: { ok: true, label: 'Hosted · all services active' }, mode: 'hosted', version: '0.1.0', update: 'up to date · 0.1.0', licence: 'Not required · hosted by AgentKubeApp' };
    route({ 'GET /api/health': H });
    signIn();
    seen = [];
    expect(await runJson(['status'])).toEqual(H);
    expect(seen.map((s) => `${s.method} ${s.path}`)).toEqual(['GET /api/health', 'GET /api/services']);
    expect(seen[0].query).toBe('?view=1');
  });
});

describe('§13 knowledge', () => {
  const K = { sources: [{ id: 'pricing-docs', name: 'pricing-docs', kind: 'folder', path: 'knowledge/pricing', documents: 14, status: 'indexed', lastIndexed: new Date(Date.now() - 2 * 3600_000).toISOString() }, { id: 'help', name: 'help-centre', kind: 'website', url: 'https://help.acme.example/', documents: 212, status: 'new' }] };
  it('knowledge: each source, its size and when it was indexed', async () => {
    route({ 'GET /api/knowledge': K });
    const t = await run(['knowledge'], ['GET /api/knowledge']);
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/pricing-docs ✓ folder · knowledge\/pricing · 14 files · indexed 2h ago/);
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/help-centre not indexed website · help\.acme\.example · 212 pages/);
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

describe('capability 16: aka knowledge as Settings › Knowledge', () => {
  const L = {
    sources: [{ id: 'org-docs', name: 'org-docs', kind: 'folder', path: 'knowledge/org', documents: 2, refresh: 'weekly', status: 'indexed', inProject: null, lastIndexed: new Date().toISOString() }, { id: 'alpha', name: 'Alpha help', kind: 'website', url: 'https://alpha.example/', include: '/help', refresh: 'daily', status: 'stale', inProject: 'alpha' }],
    embeddings: { state: 'missing', message: 'Knowledge needs an embedding model.' },
    embeddingChange: { message: 'The embedding model changed.' },
  };
  it('lists every project (no project header), each source labelled; --project narrows it; the banners as the console', async () => {
    route({ 'GET /api/knowledge': L });
    updateConfig({ project: 'alpha' }, home);
    let t = await run(['knowledge'], ['GET /api/knowledge']);
    expect(seen[0].project).toBeUndefined();
    expect(t.stdout).toContain('Knowledge needs an embedding model.');
    expect(t.stdout).toContain('The embedding model changed.');
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/Alpha help needs re-index website · alpha\.example\/help · daily · project alpha/);
    seen = [];
    t = await run(['knowledge', '--project', 'alpha'], ['GET /api/knowledge']);
    expect(seen[0].project).toBe('alpha');
  });
  it('add: a skipped file shows the server\'s reason', async () => {
    const pdf = path.join(home, 'scan.pdf'); writeFileSync(pdf, 'x');
    routes['POST /api/knowledge/uploads'] = () => ({ status: 201, json: { files: [], skipped: ['scan.pdf'], skippedReason: 'the server says why', source: 'uploads' } });
    const t = await run(['knowledge', 'add', pdf], ['POST /api/knowledge/uploads'], { code: 1 });
    expect(t.stdout).toContain('✗ Not added: scan.pdf · the server says why');
  });
  it('add-source: a website or a folder, the form\'s defaults from the server; the server\'s notice', async () => {
    routes['POST /api/knowledge/sources'] = (b) => ({ status: 201, json: { source: { id: 'northwind', name: 'northwind', ...(b as object) }, message: 'Added northwind · indexing started' } });
    let t = await run(['knowledge', 'add-source', 'https://www.northwind.health', '--include', '/benefits'], ['POST /api/knowledge/sources']);
    expect(seen[0].body).toEqual({ kind: 'website', url: 'https://www.northwind.health', include: '/benefits', formDefaults: true });
    expect(t.stdout).toContain('✓ Added northwind · indexing started');
    seen = [];
    t = await run(['knowledge', 'add-source', 'knowledge/policies', '--id', 'pol', '--refresh', 'daily'], ['POST /api/knowledge/sources']);
    expect(seen[0].body).toEqual({ id: 'pol', kind: 'folder', refresh: 'daily', path: 'knowledge/policies', formDefaults: true });
    for (const argv of [['knowledge', 'add-source'], ['knowledge', 'add-source', 'x', '--refresh', 'hourly'], ['knowledge', 'add-source', 'folder', '--include', '/x']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
  });
  it('remove: asks the console\'s question (y/N); --yes skips it; the server\'s notice', async () => {
    route({ 'GET /api/knowledge': L, 'DELETE /api/knowledge/sources/alpha': { ok: true, message: 'Removed Alpha help from knowledge.yaml' } });
    let t = await run(['knowledge', 'remove', 'Alpha help'], ['GET /api/knowledge'], { code: 1, answers: ['n'] });
    expect(t.stdout).toContain('Remove Alpha help from knowledge.yaml?');
    expect(t.stdout).toContain('Not removed.');
    seen = [];
    t = await run(['knowledge', 'remove', 'alpha', '--yes'], ['GET /api/knowledge', 'DELETE /api/knowledge/sources/alpha']);
    expect(t.stdout).toContain('✓ Removed Alpha help from knowledge.yaml');
  });
  it('the tester\'s items: an unknown source exits 1; a Viewer\'s remove is refused before asking; Retry on a failed source', async () => {
    route({ 'GET /api/knowledge': L });
    let t = await run(['knowledge', 'refresh', 'ghost'], ['GET /api/knowledge'], { code: 1 });
    expect(t.stderr).toContain('No knowledge source ghost.');
    seen = [];
    route({ 'GET /api/knowledge': { ...L, can: { remove: { allowed: false, title: 'Remove · needs delete on Knowledge (you are Viewer)' } } } });
    t = await run(['knowledge', 'remove', 'alpha'], ['GET /api/knowledge'], { code: 1, answers: ['y'] });
    expect(t.stderr).toContain('✗ Remove · needs delete on Knowledge (you are Viewer)');
    expect(t.stdout).not.toContain('Remove?');
    seen = [];
    route({ 'GET /api/knowledge': { sources: [{ id: 'bad', name: 'bad', kind: 'folder', path: 'x', status: 'failed' }] }, 'POST /api/knowledge/sources/bad/index': { job: { id: 'j9' } } });
    await run(['knowledge', 'refresh', 'bad'], ['GET /api/knowledge', 'POST /api/knowledge/sources/bad/index']);
    expect(seen[1].body).toEqual({ retry: true });
  });
  it('refresh --all: Index now, one server action (every project, as the list)', async () => {
    route({ 'POST /api/knowledge/index': { jobs: [{ id: 'j1' }, { id: 'j2' }], started: 2, message: 'Indexing started' } });
    const t = await run(['knowledge', 'refresh', '--all'], ['POST /api/knowledge/index']);
    expect(seen[0].project).toBeUndefined();
    expect(t.stdout).toContain('✓ Indexing started · 2 sources');
    expect(await main(['knowledge', 'refresh', 'x', '--all'], io())).toBe(2);
  });
  it('refresh-schedule: a source\'s refresh choice', async () => {
    route({ 'GET /api/knowledge': L, 'PUT /api/knowledge/sources/org-docs': { source: { id: 'org-docs', name: 'org-docs', refresh: 'manual' } } });
    const t = await run(['knowledge', 'refresh-schedule', 'org-docs', 'manual'], ['GET /api/knowledge', 'PUT /api/knowledge/sources/org-docs']);
    expect(seen[1].body).toEqual({ refresh: 'manual' });
    expect(t.stdout).toContain('✓ org-docs · refresh manual');
    expect(await main(['knowledge', 'refresh-schedule', 'org-docs', 'hourly'], io())).toBe(2);
  });
  it('check: the server\'s rows with their labels; exit 1 when one fails', async () => {
    route({ 'POST /api/knowledge/check': { checks: [{ id: 'embeddings', ok: true, detail: 'fake · 12 ms', label: 'Embedding model reachable' }, { id: 'write-find', ok: false, detail: 'not found', fix: 'Index again', label: 'Test passage written and found' }] } });
    const t = await run(['knowledge', 'check'], ['POST /api/knowledge/check'], { code: 1 });
    expect(t.stdout).toMatch(/✓ Embedding model reachable +fake · 12 ms/);
    expect(t.stdout).toMatch(/✗ Test passage written and found +Fix: Index again/);
  });
});

describe('capability 17: aka memory (Settings › Memory) and Accept all / Dismiss all', () => {
  const O = {
    agents: [{ agent: 'hours-bot', project: 'default', memory: { files: [{ path: 'f', title: 'Opens at 9', type: 'fact', learned: '2026-11-20' }], proposed: [{ id: 'p1', text: 'Closes at 5', session: 's_abcdefgh12' }] }, factsText: '1 facts · agents/hours-bot/memory/' }, { agent: 'quiet', project: 'alpha', memory: { files: [], proposed: [] } }],
    pending: [{ agent: 'hours-bot', project: 'default', id: 'p1', text: 'Closes at 5', src: 'conversation s_abcdef' }],
    nothingWaiting: 'Nothing waiting. Agents propose what to remember during conversations; you accept or dismiss it here.',
  };
  it('aka memory: every agent\'s pending proposals and facts (no project header)', async () => {
    route({ 'GET /api/memory': O });
    updateConfig({ project: 'alpha' }, home);
    const t = await run(['memory'], ['GET /api/memory']);
    expect(seen[0].project).toBeUndefined();
    expect(t.stdout).toContain('Pending proposals  (1)');
    expect(t.stdout).toContain('hours-bot [default]  p1  "Closes at 5"  · conversation s_abcdef');
    expect(t.stdout).toContain('hours-bot [default]  1 facts · agents/hours-bot/memory/');
    expect(t.stdout).toContain('• Opens at 9  fact  2026-11-20');
    expect(t.stdout).not.toContain('quiet [alpha]');
    route({ 'GET /api/memory': { ...O, pending: [] } });
    expect((await run(['memory'], ['GET /api/memory', 'GET /api/memory'])).stdout).toContain(O.nothingWaiting);
    // step 2 (S2-28): no storage line from an older server
    expect(t.stdout).not.toContain('Memory: ');
  });
  it('step 2 (S2-28): aka memory says where memory lives, in the console badge\'s words (the server\'s)', async () => {
    route({ 'GET /api/memory': { ...O, store: 'postgres', storageText: 'In Postgres' } });
    const t = await run(['memory'], ['GET /api/memory']);
    expect(t.stdout).toContain('Memory: In Postgres');
  });
  it('aka memory accept|dismiss --all: the server\'s bulk action and its line; a failed one exits 1', async () => {
    routes['POST /api/memory'] = (b) => ({ json: { action: (b as { action: string }).action, results: [{ agent: 'hours-bot', id: 'p1', ok: true }, { agent: 'other', id: 'p9', ok: false, error: 'not found in this project' }], done: 1, failed: 1, message: 'Accepted 1 · 1 failed' } });
    const t = await run(['memory', 'accept', '--all'], ['POST /api/memory'], { code: 1 });
    expect(seen[0].body).toEqual({ action: 'accept' });
    expect(t.stdout).toContain('✓ Accepted 1 · 1 failed');
    expect(t.stdout).toContain('other p9 · not found in this project');
    for (const argv of [['memory', 'accept'], ['memory', 'dismiss', 'p1'], ['memory', 'forget']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
  });
  it('aka agent <name> memory dismiss --all: that agent\'s open proposals through the bulk action', async () => {
    route({ 'GET /api/memory/hours-bot': { files: [], proposed: [{ id: 'p1', text: 'a' }, { id: 'p2', text: 'b' }] }, 'POST /api/memory': { action: 'dismiss', results: [], done: 2, failed: 0, message: 'Dismissed 2' } });
    const t = await run(['agent', 'hours-bot', 'memory', 'dismiss', '--all'], ['GET /api/memory/hours-bot', 'POST /api/memory']);
    expect(seen[1].body).toEqual({ action: 'dismiss', items: [{ agent: 'hours-bot', id: 'p1' }, { agent: 'hours-bot', id: 'p2' }] });
    expect(t.stdout).toContain('✓ Dismissed 2');
  });
});

describe('§14 memory', () => {
  const M = { index: '', files: [{ path: 'memory/a.md', title: "Acme Ltd's billing contact is billing@acme.example" }], proposed: [{ id: 'p_12', text: 'Acme prefers PDF only', session: 's_mwzx' }] };
  it('facts and the proposals waiting', async () => {
    route({ 'GET /api/memory/invoice-final': M });
    const t = await run(['agent', 'invoice-final', 'memory'], ['GET /api/memory/invoice-final']);
    expect(t.stdout).toContain('  Facts  (1)\n    • Acme Ltd\'s billing contact is billing@acme.example\n');
    expect(t.stdout).toContain('┃ 1 proposal waiting');
    expect(t.stdout).toContain('p_12  "Acme prefers PDF only"  · from conversation s_mwzx');
    expect(await runJson(['agent', 'invoice-final', 'memory'])).toEqual(M);
  });
  it('no proposal waiting is said in the console\'s words', async () => {
    route({ 'GET /api/memory/invoice-final': { ...M, proposed: [] } });
    const t = await run(['agent', 'invoice-final', 'memory'], ['GET /api/memory/invoice-final']);
    expect(t.stdout).toContain('  Facts  (1)\n    • Acme Ltd\'s billing contact is billing@acme.example\n\n  Nothing proposed. Memories are proposed from real conversations (Test mode off).\n');
    expect(t.stdout).not.toContain('waiting');
  });
  it('accept and dismiss a proposal', async () => {
    route({ 'POST /api/memory/invoice-final/proposals/p_12': { ok: true } });
    const t = await run(['agent', 'invoice-final', 'memory', 'accept', 'p_12'], ['POST /api/memory/invoice-final/proposals/p_12']);
    expect(seen[0].body).toEqual({ action: 'accept' });
    expect(t.stdout).toContain('✓ Remembered. invoice-final will use it from the next conversation.');
    seen = [];
    expect(await runJson(['agent', 'invoice-final', 'memory', 'dismiss', 'p_12'])).toEqual({ ok: true });
    expect(seen[0].body).toEqual({ action: 'dismiss' });
  });
});

describe('§15 tools, skills, mcp', () => {
  it('tools: kind, needs, used by', async () => {
    const T = { tools: [{ name: 'make-invoice', tool: { kind: 'command', needs: ['python3'] }, usedBy: ['invoice-final'] }, { name: 'web-search', tool: { kind: 'http' }, usedBy: [] }] };
    route({ 'GET /api/tools': T });
    const t = await run(['tools'], ['GET /api/tools']);
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/make-invoice command .*needs python3 · used by invoice-final/);
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/web-search http .*not used yet/);
    expect(await runJson(['tools'])).toEqual(T);
  });
  it('tools test: the arguments sent, the time and result', async () => {
    route({ 'GET /api/tools': { tools: [] }, 'POST /api/tools/make-invoice/test': { ok: true, result: 'invoice.pdf (14 KB)', ms: 1200 } });
    const t = await run(['tools', 'test', 'make-invoice', '--args', '{"customer":"Acme"}'], ['GET /api/tools', 'POST /api/tools/make-invoice/test']);
    expect(seen[0].query).toBe('?view=1');
    expect(seen[1].body).toEqual({ args: { customer: 'Acme' } });
    expect(t.stdout).toBe('  ◆ make-invoice … ✓ 1.2s ↳ invoice.pdf (14 KB)\n');
    expect(await runJson(['tools', 'test', 'make-invoice'])).toEqual({ ok: true, result: 'invoice.pdf (14 KB)', ms: 1200 });
    const bad = io(); expect(await main(['tools', 'test', 'make-invoice', '--args', 'nope'], bad)).toBe(2);
  });
  it('tools test: an offline gateway gets the §22 message', async () => {
    route({ 'GET /api/tools': { tools: [] }, 'POST /api/tools/make-invoice/test': { ok: false, error: 'Your gateway is offline. Start the AgentKubeApp gateway again.', ms: 3 } });
    const t = await run(['tools', 'test', 'make-invoice'], ['GET /api/tools', 'POST /api/tools/make-invoice/test'], { code: 1 });
    expect(t.stderr).toBe("✗ Your gateway is offline, so make-invoice can't run.\n  Start it: aka gateway start · or check: aka gateway status\n");
  });
  it('skills: the console\'s columns (what it is for, used by, changed, the project); --json leaves out the bodies', async () => {
    route({ 'GET /api/skills': { skills: [{ name: 'brand-voice', description: 'Keeps the tone', body: '# long', usedBy: ['a', 'b', 'c'], diagnostics: [], inProject: null, changed: '2026-10-24T12:00:00Z' }, { name: 'broken', description: '', body: '', usedBy: [], diagnostics: [{ level: 'error', message: 'SKILL.md needs a description' }], inProject: 'alpha', changed: null }] } });
    const t = await run(['skills'], ['GET /api/skills']);
    expect(seen[0].query).toBe('?view=1');
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/brand-voice a, b, c 24 Oct Keeps the tone/);
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/broken unused SKILL\.md needs a description · in alpha/);
    expect(await runJson(['skills'])).toEqual({ skills: [{ name: 'brand-voice', description: 'Keeps the tone', usedBy: ['a', 'b', 'c'], diagnostics: [], inProject: null, changed: '2026-10-24T12:00:00Z' }, { name: 'broken', description: '', usedBy: [], diagnostics: [{ level: 'error', message: 'SKILL.md needs a description' }], inProject: 'alpha', changed: null }] });
  });
  it('skills and tools list every project\'s items, as Settings does (no project header)', async () => {
    route({ 'GET /api/skills': { skills: [] }, 'GET /api/tools': { tools: [{ name: 'x', tool: { kind: 'http', description: 'Finds things' }, usedBy: [], inProject: 'alpha' }] } });
    signIn(); updateConfig({ project: 'alpha' }, home);
    const t = io();
    expect(await main(['tools'], t)).toBe(0);
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/x http Finds things · not used yet · in alpha/);
    expect(await main(['skills'], io())).toBe(0);
    expect(seen.map((s) => [s.query, s.project])).toEqual([['?view=1', undefined], ['?view=1', undefined]]);
    // a member of some projects only is refused without the header: asked again from the current project (the console's retry)
    seen = [];
    routes['GET /api/tools'] = () => (seen.length === 1 ? { status: 403, json: { error: 'forbidden', need: 'mcp.read' } } : { json: { tools: [] } });
    expect(await main(['tools'], io())).toBe(0);
    expect(seen.map((s) => s.project)).toEqual([undefined, 'alpha']);
  });
  it('mcp: each server in the MCP screen\'s words (the server\'s state and "N tools"); an offline gateway says how to start it', async () => {
    const A = { servers: [{ name: 'crm', target: 'https://crm.acme.example/mcp', status: 'ok', tools: [{ name: 'a' }, { name: 'b' }], state: 'connected', count: '2 tools' }, { name: 'Gateway', target: 'connector', status: 'error', error: 'Your gateway is offline. Start it again.', tools: [], state: 'needs attention', count: '0 tools' }] };
    route({ 'GET /api/actions': A });
    const t = await run(['mcp'], ['GET /api/actions']);
    expect(seen[0].query).toBe('?view=1');
    expect(t.stdout).toMatch(/crm +https:\/\/crm\.acme\.example\/mcp · ● connected · 2 tools\n/);
    expect(t.stdout).toMatch(/Gateway +connector · ● needs attention · 0 tools · Your gateway is offline/);
    expect(t.stdout).toContain("✗ Your gateway is offline, so Gateway's tools can't run.");
    expect(await runJson(['mcp'])).toEqual(A);
  });
  it('mcp reconnect: the console\'s note from the server, the rows in its words', async () => {
    const R = { servers: [{ name: 'crm', target: 'x', status: 'ok', tools: [], state: 'connected', count: '0 tools' }, { name: 'other', target: 'y', status: 'ok', tools: [], state: 'connected', count: '0 tools' }], message: 'Reconnected to every server in .mcp.json' };
    route({ 'GET /api/actions': { servers: [] }, 'POST /api/actions/reconnect': R });
    const t = await run(['mcp', 'reconnect', 'crm'], ['GET /api/actions', 'POST /api/actions/reconnect']);
    expect(t.stdout).toBe('  ✓ Reconnected to every server in .mcp.json\n  crm   x · ● connected · 0 tools\n');
    expect(await runJson(['mcp', 'reconnect'])).toEqual({ servers: R.servers });
  });
  // capability 18: + Add server, Add the demo MCP, + New tool; who may not is refused with the console's title, nothing sent
  const no = (title: string) => ({ allowed: false, title: `${title} · needs write on MCP and tools (you are Viewer)` });
  const yes = (title: string) => ({ allowed: true, title });
  const MCP_OK = { servers: [], demo: { name: 'northwind-demo', offered: true }, can: { addServer: yes('+ Add server'), addDemo: yes('Add the demo MCP'), reconnectAll: yes('Reconnect all'), need: { area: 'mcp', op: 'write' } } };
  const RECONNECTED = { servers: [{ name: 'my-crm', target: 'https://mcp.example.com/mcp', status: 'ok', tools: [{ name: 'a' }], state: 'connected', count: '1 tools' }], message: 'Reconnected to every server in .mcp.json' };
  it('mcp add: the form (http with a header, or stdio) to POST /api/actions/servers, then Reconnect; the server\'s notes', async () => {
    route({ 'GET /api/actions': MCP_OK, 'POST /api/actions/servers': { ok: true, name: 'my-crm', server: {}, path: '.mcp.json', message: 'Added MCP server my-crm' }, 'POST /api/actions/reconnect': RECONNECTED });
    const t = await run(['mcp', 'add', 'My CRM', '--url', 'https://mcp.example.com/mcp', '--header', 'Authorization: Bearer ${CRM_TOKEN}'], ['GET /api/actions', 'POST /api/actions/servers', 'POST /api/actions/reconnect']);
    expect(seen[0].query).toBe('?view=1');
    expect(seen[1].body).toEqual({ name: 'My CRM', kind: 'http', target: 'https://mcp.example.com/mcp', header: 'Authorization: Bearer ${CRM_TOKEN}' });
    expect(t.stdout).toContain('✓ Added MCP server my-crm\n  ✓ Reconnected to every server in .mcp.json\n');
    expect(t.stdout).toMatch(/my-crm +https:\/\/mcp\.example\.com\/mcp · ● connected · 1 tools\n/);
    seen = [];
    await run(['mcp', 'add', 'fs', '--command', 'npx -y server /data'], ['GET /api/actions', 'POST /api/actions/servers', 'POST /api/actions/reconnect']);
    expect(seen[1].body).toEqual({ name: 'fs', kind: 'stdio', target: 'npx -y server /data' });
    seen = [];
    await run(['mcp', 'add', '--demo'], ['GET /api/actions', 'POST /api/actions/servers', 'POST /api/actions/reconnect']);
    expect(seen[1].body).toEqual({ demo: true });
  });
  it('mcp add: usage mistakes (exit 2, nothing sent); the server\'s refusal; the demo already there; a Viewer refused first', async () => {
    signIn();
    for (const argv of [['mcp', 'add'], ['mcp', 'add', 'x'], ['mcp', 'add', 'x', '--url', 'u', '--command', 'c'], ['mcp', 'add', 'x', '--command', 'c', '--header', 'A: b'], ['mcp', 'add', 'x', '--demo'], ['mcp', 'add', '--demo', '--url', 'u']]) {
      const t = io(); expect(await main(argv, t), argv.join(' ')).toBe(2);
    }
    expect(seen).toEqual([]);
    routes['GET /api/actions'] = () => ({ json: MCP_OK });
    routes['POST /api/actions/servers'] = () => ({ status: 422, json: { error: '.mcp.json is not valid JSON; fix it in the Repository first' } });
    let t = await run(['mcp', 'add', 'x', '--url', 'https://x'], ['GET /api/actions', 'POST /api/actions/servers'], { code: 1 });
    expect(t.stderr).toBe('✗ .mcp.json is not valid JSON; fix it in the Repository first\n');
    seen = [];
    route({ 'GET /api/actions': { ...MCP_OK, demo: { name: 'northwind-demo', offered: false } } });
    t = await run(['mcp', 'add', '--demo'], ['GET /api/actions'], { code: 1 });
    expect(t.stderr).toContain('✗ The demo MCP is already one of your servers.');
    seen = [];
    route({ 'GET /api/actions': { ...MCP_OK, can: { addServer: no('+ Add server'), addDemo: no('Add the demo MCP'), reconnectAll: no('Reconnect all'), need: { area: 'mcp', op: 'write' } } } });
    t = await run(['mcp', 'add', 'x', '--url', 'https://x'], ['GET /api/actions'], { code: 1 });
    expect(t.stderr).toBe('✗ + Add server · needs write on MCP and tools (you are Viewer)\n');
    seen = [];
    t = await run(['mcp', 'add', '--demo'], ['GET /api/actions'], { code: 1 });
    expect(t.stderr).toBe('✗ Add the demo MCP · needs write on MCP and tools (you are Viewer)\n');
    seen = [];
    t = await run(['mcp', 'reconnect'], ['GET /api/actions'], { code: 1 });
    expect(t.stderr).toBe('✗ Reconnect all · needs write on MCP and tools (you are Viewer)\n');
  });
  it('tools save: New tool\'s form from the flags to POST /api/tools; the note; the server\'s 422 with its diagnostics', async () => {
    route({ 'GET /api/tools': { tools: [], can: { newTool: yes('+ New tool'), testTool: yes('Test this tool') } }, 'POST /api/tools': { ok: true, path: 'tools/crm-lookup/TOOL.md', content: '', diagnostics: [], message: 'Saved tools/crm-lookup/TOOL.md · your MCP serves it within a few seconds' } });
    const t = await run(['tools', 'save', 'crm-lookup', '--description', 'Finds a contact', '--url', 'https://api.example.com/c?e={email}', '--headers', 'Authorization: Bearer ${CRM_TOKEN}\nX-Trace: 1', '--inputs', '[{"name":"email","description":"the email"},{"name":"limit","type":"number","required":false}]'], ['GET /api/tools', 'POST /api/tools']);
    expect(seen[1].body).toEqual({ name: 'crm-lookup', description: 'Finds a contact', kind: 'http', args: [{ name: 'email', type: 'string', description: 'the email', required: true }, { name: 'limit', type: 'number', description: '', required: false }], http: { method: 'GET', url: 'https://api.example.com/c?e={email}', headers: { Authorization: 'Bearer ${CRM_TOKEN}', 'X-Trace': '1' }, body: '', pick: '' }, sql: '', command: '', connection: 'DATA_DATABASE_URL', notes: '' });
    expect(t.stdout).toBe('  ✓ Saved tools/crm-lookup/TOOL.md · your MCP serves it within a few seconds\n');
    seen = [];
    await run(['tools', 'save', 'rates', '--description', 'Rates', '--kind', 'sql', '--sql', 'select 1', '--connection', 'RATES_DB_URL', '--notes', 'By zip'], ['GET /api/tools', 'POST /api/tools']);
    expect(seen[1].body).toMatchObject({ kind: 'sql', sql: 'select 1', connection: 'RATES_DB_URL', notes: 'By zip' });
    seen = [];
    routes['POST /api/tools'] = () => ({ status: 422, json: { error: 'tool file has errors', diagnostics: [{ level: 'error', message: 'a command tool needs its command line in a ```sh block (or command: in the frontmatter)' }] } });
    const bad = await run(['tools', 'save', 'run-it', '--description', 'Runs', '--kind', 'command'], ['GET /api/tools', 'POST /api/tools'], { code: 1 });
    expect(bad.stderr).toBe('✗ tool file has errors\n  ┃ a command tool needs its command line in a ```sh block (or command: in the frontmatter)\n');
  });
  it('tools save / tools test: usage mistakes (exit 2, nothing sent); a Viewer is refused first with the console\'s title', async () => {
    signIn();
    for (const argv of [['tools', 'save'], ['tools', 'save', 'x'], ['tools', 'save', 'x', '--description', 'd', '--kind', 'ftp'], ['tools', 'save', 'x', '--description', 'd', '--inputs', 'nope'], ['tools', 'save', 'x', '--description', 'd', '--inputs', '{}']]) {
      const t = io(); expect(await main(argv, t), argv.join(' ')).toBe(2);
    }
    expect(seen).toEqual([]);
    route({ 'GET /api/tools': { tools: [], can: { newTool: no('+ New tool'), testTool: no('Test this tool') } } });
    let t = await run(['tools', 'save', 'x', '--description', 'd', '--url', 'https://x'], ['GET /api/tools'], { code: 1 });
    expect(t.stderr).toBe('✗ + New tool · needs write on MCP and tools (you are Viewer)\n');
    seen = [];
    t = await run(['tools', 'test', 'make-invoice'], ['GET /api/tools'], { code: 1 });
    expect(t.stderr).toBe('✗ Test this tool · needs write on MCP and tools (you are Viewer)\n');
  });
});

describe('§21 members and keys', () => {
  it('members and invitations', async () => {
    const R = { members: [{ email: 'you@example.com', role: 'owner', labels: ['Owner'] }, { email: 'sam@acme.example', role: 'builder', labels: ['Builder'] }], invites: [{ email: 'pat@acme.example', role: 'qa', labels: ['QA'] }] };
    route({ 'GET /api/account/orgs/acme/members': R });
    const t = await run(['members'], ['GET /api/account/orgs/acme/members']);
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/you@example\.com Owner member/);
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/pat@acme\.example QA invited/);
    expect(await runJson(['members'])).toEqual(R);
  });
  it('members: the API error passes through (exit 1)', async () => {
    routes['GET /api/account/orgs/acme/members'] = () => ({ status: 400, json: { error: 'no control plane configured' } });
    const t = await run(['members'], ['GET /api/account/orgs/acme/members'], { code: 1 });
    expect(t.stderr).toContain('Error 400: no control plane configured');
  });
  it('members and groups: a runtime without the account API (404) answers on /api/org/…, as the console falls back', async () => {
    const R = { members: [{ email: 'you@example.com', role: 'owner', labels: ['Owner'] }], invites: [] };
    route({ 'GET /api/org/members': R, 'GET /api/org/groups': { groups: [] }, 'POST /api/org/members': { ok: true } });
    let t = await run(['members'], ['GET /api/account/orgs/acme/members', 'GET /api/org/members']);
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/you@example\.com Owner member/);
    seen = [];
    t = await run(['groups'], ['GET /api/account/orgs/acme/groups', 'GET /api/org/groups']);
    expect(t.stdout).toContain('No groups yet.');
    seen = [];
    t = await run(['members', 'invite', 'pat@acme.example', '--role', 'qa'], ['POST /api/account/orgs/acme/members', 'POST /api/org/members']);
    expect(seen[1].body).toEqual({ email: 'pat@acme.example', role: 'qa' });
    expect(t.stdout).toContain('✓ Invited pat@acme.example as qa');
  });
  it('members invite needs --role', async () => {
    route({ 'POST /api/account/orgs/acme/members': { ok: true } });
    const t = await run(['members', 'invite', 'pat@acme.example', '--role', 'qa'], ['POST /api/account/orgs/acme/members']);
    expect(seen[0].body).toEqual({ email: 'pat@acme.example', role: 'qa' });
    expect(t.stdout).toContain('✓ Invited pat@acme.example as qa');
    seen = [];
    expect(await main(['members', 'invite', 'pat@acme.example'], io())).toBe(2);
    expect(seen).toHaveLength(0);
  });
  it('members invite --file invites a list (Excel cells or CSV), one by one, and says what was not invited', async () => {
    routes['POST /api/account/orgs/acme/members'] = (b) => ((b as { email: string }).email === 'no@acme.example' ? { status: 400, json: { error: 'unknown role boss' } } : { json: { ok: true } });
    const list = path.join(home, 'people.csv');
    writeFileSync(list, 'Email\tRole\nana@acme.example\tdeveloper\nbo@acme.example\nnot-an-email\tqa\nno@acme.example\tboss\n');
    const t = await run(['members', 'invite', '--file', list, '--role', 'viewer'], ['POST /api/account/orgs/acme/members', 'POST /api/account/orgs/acme/members', 'POST /api/account/orgs/acme/members'], { code: 1 });
    expect(seen.map((s) => s.body)).toEqual([{ email: 'ana@acme.example', role: 'developer' }, { email: 'bo@acme.example', role: 'viewer' }, { email: 'no@acme.example', role: 'boss' }]);
    expect(t.stdout).toContain('✓ Invited ana@acme.example as developer');
    expect(t.stdout).toContain('✓ Invited bo@acme.example as viewer');
    expect(t.stdout).toContain('2 invited, 2 not');
    expect(t.stderr).toContain('Line 4: "not-an-email" is not an email address');
    writeFileSync(list, 'cy@acme.example,qa\n');
    seen = [];
    expect((await run(['members', 'invite', '--file', list], ['POST /api/account/orgs/acme/members'])).stdout).toContain('1 invited');
    seen = [];
    expect(await main(['members', 'invite', 'pat@acme.example', '--file', list], io())).toBe(2);
    expect(seen).toHaveLength(0);
  });
  it('keys: never a value, in text or JSON (S2-63: the server\'s masked form and the id)', async () => {
    // the server lists a widget key's value (public, for Go live) and never a secret key's; the CLI prints neither
    route({ 'GET /api/access': { keys: [{ id: 'k_aaaaaaaaaaaa', masked: 'ak_…3456', key: 'aka_live_SECRET123456', label: 'k_widget_1', scopes: ['widget'], agents: ['invoice-final'], created: '2026-11-20T10:00:00Z' }, { id: 'k_bbbbbbbbbbbb', masked: 'ak_…4321', sealed: true, label: 'k_server', scopes: ['mcp', 'api'], agents: [], created: '2026-11-20T10:00:00Z' }] } });
    const t = await run(['keys'], ['GET /api/access']);
    // S2-114 (2-10): the console's date ("Nov 20")
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/k_widget_1 widget ak_…3456 Nov 20 invoice-final · k_aaaaaaaaaaaa/);
    // capability 22: the console's scope words (spec KEY_SCOPE_LABELS)
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/k_server MCP, API ak_…4321 Nov 20 all agents · k_bbbbbbbbbbbb/);
    expect(t.stdout).not.toContain('SECRET');
    const j = await runJson(['keys']);
    expect(JSON.stringify(j)).not.toContain('SECRET');
    expect((j as { keys: Array<{ id: string }> }).keys.map((k) => k.id)).toEqual(['k_aaaaaaaaaaaa', 'k_bbbbbbbbbbbb']);
  });
  it('keys with none: the console\'s tab is named (capability 22: "API keys", not "Access")', async () => {
    route({ 'GET /api/access': { keys: [] } });
    const t = await run(['keys'], ['GET /api/access']);
    expect(t.stdout).toContain('No API keys. Create one in Settings › API keys.');
    expect(await main(['keys', 'x'], io())).toBe(2);
  });
});

describe('capability 22: aka keys create|revoke and aka keys origins, as Settings › API keys and Domain restrictions', () => {
  const ALL = { allowed: true };
  const CAN = { create: { ...ALL, title: 'Create key' }, revoke: { ...ALL, title: 'Revoke' }, addOrigin: { ...ALL, title: 'Add origin' }, removeOrigin: { ...ALL, title: 'Remove origin' }, enforce: { ...ALL, title: 'Disable domain restrictions' } };
  const ADMIN = { ...CAN, revoke: { allowed: false, title: 'Revoke · needs delete on Settings (you are Admin)' } };
  const DEV = Object.fromEntries(Object.entries(CAN).map(([k, v]) => [k, { allowed: false, title: `${v.title} · needs write on Settings (you are Developer)` }]));
  const SECRET = `ak_acme_${'s'.repeat(32)}`;
  const OTHER = `ak_acme_${'o'.repeat(32)}`;
  const OTHER_ID = 'k_0123456789ab';
  const VIEW = { org: { id: 'acme', name: 'Acme' }, allowed_origins: ['https://a.example'], enforce_origins: true, keys: [{ id: OTHER_ID, masked: 'ak_…oooo', key: OTHER, label: 'Website', scopes: ['widget'], agents: [], created: '2026-11-20' }], files_keep_days: 0, diagnostics: [], origins_added: { 'https://a.example': '2026-11-20' }, can: CAN };
  const V = 'GET /api/access';

  it('create: the console\'s body (label as typed, widget unless named, agents named); S2-63: each key made printed once', async () => {
    let body: unknown;
    route({ [V]: VIEW, 'GET /api/agents': AGENTS });
    const W = { id: 'k_wwwwwwwwwwww', masked: 'ak_…wwww', key: OTHER, label: 'Site', scopes: ['widget'], agents: ['hours-bot'], created: '2026-12-01' };
    const S = { id: 'k_ssssssssssss', masked: 'ak_…ssss', sealed: true, key: SECRET, label: 'Site', scopes: ['api'], agents: ['hours-bot'], created: '2026-12-01' };
    // widget + api: the server makes two keys (the public one and the secret one)
    routes['POST /api/access/keys'] = (b) => { body = b; return { status: 201, json: { ...VIEW, key: W, new_keys: [W, S] } }; };
    const t = await run(['keys', 'create', '--label', ' Site ', '--scope', 'widget,api', '--agent', 'hours-bot'], [V, 'GET /api/agents', 'POST /api/access/keys']);
    expect(seen[0].query).toBe('?view=1');
    expect(body).toEqual({ label: 'Site', scopes: ['widget', 'api'], agents: ['hours-bot'] });
    for (const s of ['Your new key · shown once', `widget: ${OTHER}`, `API: ${SECRET}`, 'Copy it now. You won’t see it again.', '✓ Key created', 'Site · widget · hours-bot · k_wwwwwwwwwwww', 'Site · API · hours-bot · k_ssssssssssss']) expect(t.stdout).toContain(s);
    expect(t.stdout.split(SECRET)).toHaveLength(2); // once
    seen = [];
    routes['POST /api/access/keys'] = (b) => { body = b; return { status: 201, json: { ...VIEW, key: S, new_keys: [S] } }; };
    const one = await run(['keys', 'create', '--scope', 'api'], [V, 'POST /api/access/keys']);
    expect(one.stdout).toContain(`  ${SECRET}\n`); // one key: no scope prefix, as before
    // the embedded builder's key: scope builder, a secret printed once like mcp and api
    seen = [];
    const B = { ...S, id: 'k_bbbbbbbbbbbb', label: 'Embed', scopes: ['builder'], agents: [] };
    routes['POST /api/access/keys'] = (b) => { body = b; return { status: 201, json: { ...VIEW, key: B, new_keys: [B] } }; };
    const bk = await run(['keys', 'create', '--label', 'Embed', '--scope', 'builder'], [V, 'POST /api/access/keys']);
    expect(body).toEqual({ label: 'Embed', scopes: ['builder'], agents: [] });
    expect(bk.stdout).toContain(`  ${SECRET}\n`);
    expect(bk.stdout.split(SECRET)).toHaveLength(2); // once
    expect(bk.stdout).toContain('Embed · builder · all agents · k_bbbbbbbbbbbb');
    routes['POST /api/access/keys'] = (b) => { body = b; return { status: 201, json: { ...VIEW, key: S, new_keys: [S] } }; };
    seen = [];
    const j = await runJson(['keys', 'create']);
    expect(j).toEqual({ key: S, new_keys: [S] });
    expect(body).toEqual({ label: '', scopes: ['widget'], agents: [] }); // no label: the server's one default
  });
  it('create --scope all: the four everyday scopes, after the warning (y/N; --yes accepts)', async () => {
    let body: unknown;
    route({ [V]: VIEW });
    const A = { id: 'k_aaaaaaaaaaaa', masked: 'ak_…ssss', sealed: true, key: SECRET, label: 'Everything', scopes: ['mcp', 'api', 'builder'], agents: [], created: '2026-12-06' };
    const W = { id: 'k_wwwwwwwwwwww', masked: 'ak_…oooo', key: OTHER, label: 'Everything', scopes: ['widget'], agents: [], created: '2026-12-06' };
    routes['POST /api/access/keys'] = (b) => { body = b; return { status: 201, json: { ...VIEW, key: W, new_keys: [W, A] } }; };
    const warning = 'This key can open chats from websites, call your MCP servers, run your agents and change them with the builder. Keep it secret; prefer one scope per use.';
    const no = await run(['keys', 'create', '--label', 'Everything', '--scope', 'all'], [V], { code: 1, answers: ['n'] });
    expect(no.stdout).toContain(warning);
    expect(no.stdout).toContain('Not created.');
    expect(body).toBeUndefined();
    seen = [];
    const t = await run(['keys', 'create', '--label', 'Everything', '--scope', 'all'], [V, 'POST /api/access/keys'], { answers: ['y'] });
    expect(body).toEqual({ label: 'Everything', scopes: ['widget', 'mcp', 'api', 'builder'], agents: [] });
    expect(t.stdout).toContain(`MCP, API, builder: ${SECRET}`);
    seen = [];
    const y = await run(['keys', 'create', '--label', 'Everything', '--scope', 'all', '--yes'], [V, 'POST /api/access/keys']);
    expect(y.stdout).not.toContain(warning);
    expect(body).toEqual({ label: 'Everything', scopes: ['widget', 'mcp', 'api', 'builder'], agents: [] });
  });
  it('create --scope full: full access, expiring (90 days unless --expires, at most 365), after the red warning (y/N)', async () => {
    let body: unknown;
    route({ [V]: VIEW });
    const F = { id: 'k_ffffffffffff', masked: 'ak_…ssss', sealed: true, key: SECRET, label: 'Ops', scopes: ['full'], agents: [], created: '2026-12-06', expires: '2027-03-06' };
    routes['POST /api/access/keys'] = (b) => { body = b; return { status: 201, json: { ...VIEW, key: F, new_keys: [F] } }; };
    const no = await run(['keys', 'create', '--label', 'Ops', '--scope', 'full'], [V], { code: 1, answers: ['n'] });
    expect(no.stdout).toContain('Full access: this key can do almost everything an Owner can — change settings, members, roles and policy, run and change agents — except manage API keys. Treat it like an Owner\'s password; it expires on ');
    expect(body).toBeUndefined();
    seen = [];
    const t = await run(['keys', 'create', '--label', 'Ops', '--scope', 'full'], [V, 'POST /api/access/keys'], { answers: ['y'] });
    expect(body).toEqual({ label: 'Ops', scopes: ['full'], agents: [], expires_days: 90 });
    expect(t.stdout.split(SECRET)).toHaveLength(2); // once
    expect(t.stdout).toContain('Ops · full access · all agents · k_ffffffffffff · expires 2027-03-06');
    seen = [];
    await run(['keys', 'create', '--label', 'Ops', '--scope', 'full', '--expires', '30', '--yes'], [V, 'POST /api/access/keys']);
    expect(body).toEqual({ label: 'Ops', scopes: ['full'], agents: [], expires_days: 30 });
    // usage mistakes send nothing: a lifetime out of range, --expires without full
    seen = [];
    for (const argv of [['keys', 'create', '--scope', 'full', '--expires', '366'], ['keys', 'create', '--scope', 'full', '--expires', '0'], ['keys', 'create', '--scope', 'api', '--expires', '30']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
    expect(seen).toHaveLength(0);
  });
  it('create: refused first for who may not, an unset organization, an unknown agent; usage mistakes send nothing', async () => {
    route({ [V]: { ...VIEW, can: DEV }, 'GET /api/agents': AGENTS });
    let t = await run(['keys', 'create'], [V], { code: 1 });
    expect(t.stderr).toContain('Create key · needs write on Settings (you are Developer)');
    route({ [V]: { ...VIEW, org: null } });
    seen = [];
    t = await run(['keys', 'create'], [V], { code: 1 });
    expect(t.stderr).toContain('Set the organization first (General and profile).');
    route({ [V]: VIEW });
    seen = [];
    t = await run(['keys', 'create', '--agent', 'nobody'], [V, 'GET /api/agents'], { code: 1 });
    expect(t.stderr).toContain('No agent called "nobody"');
    seen = [];
    for (const argv of [['keys', 'create', '--scope', 'nope'], ['keys', 'create', '--scope', ''], ['keys', 'create', 'extra']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
    const bad = io();
    await main(['keys', 'create', '--scope', 'nope'], bad);
    expect(bad.stderr).toContain('A scope is widget, mcp, api, builder, full or all (not "nope").');
    expect(seen).toHaveLength(0);
  });
  it('revoke <label>|<id>: refused first; the console\'s question as y/N; the same route by the id (S2-63); n sends nothing', async () => {
    route({ [V]: VIEW });
    routes[`DELETE /api/access/keys/${OTHER_ID}`] = () => ({ json: { ...VIEW, keys: [] } });
    let t = await run(['keys', 'revoke', 'Website'], [V, `DELETE /api/access/keys/${OTHER_ID}`], { answers: ['y'] });
    expect(t.stdout).toContain('Revoke the key Website? Sites using it stop working.');
    expect(t.stdout).toContain('✓ Revoked Website');
    expect(t.stdout + t.stderr).not.toContain(OTHER);
    seen = [];
    t = await run(['keys', 'revoke', 'Website'], [V], { code: 1, answers: ['n'] });
    expect(t.stdout).toContain('Not revoked.');
    seen = [];
    expect(await runJson(['keys', 'revoke', 'Website', '--yes'])).toEqual({ revoked: 'Website', id: OTHER_ID });
    route({ [V]: { ...VIEW, can: ADMIN } });
    seen = [];
    t = await run(['keys', 'revoke', 'Website'], [V], { code: 1 });
    expect(t.stderr).toContain('Revoke · needs delete on Settings (you are Admin)');
    // S2-68: two keys with one label: named by id (the error lists them), never ambiguous
    const SECOND = { id: 'k_ba9876543210', masked: 'ak_…ssss', sealed: true, label: 'Website', scopes: ['api'], agents: [], created: '2026-11-21' };
    route({ [V]: { ...VIEW, keys: [...VIEW.keys, SECOND] } });
    seen = [];
    t = await run(['keys', 'revoke', 'Website'], [V], { code: 1 });
    expect(t.stderr).toContain(`2 keys are labelled "Website"; name the one you mean by its id: ${OTHER_ID} (widget), k_ba9876543210 (API).`);
    routes['DELETE /api/access/keys/k_ba9876543210'] = () => ({ json: VIEW });
    seen = [];
    t = await run(['keys', 'revoke', 'k_ba9876543210', '--yes'], [V, 'DELETE /api/access/keys/k_ba9876543210']);
    expect(t.stdout).toContain('✓ Revoked Website');
    route({ [V]: VIEW });
    seen = [];
    t = await run(['keys', 'revoke', 'nope'], [V], { code: 1 }); // not found: 1, as the other removes
    expect(t.stderr).toContain('No key labelled "nope".');
    seen = [];
    expect(await main(['keys', 'revoke'], io())).toBe(2);
    expect(seen).toHaveLength(0);
  });
  it('N1 builder-signin <label>|<id> on|off: the same route by the id; a non-Owner gets the server\'s words; the list shows it', async () => {
    const API = { id: 'k_ba9876543210', masked: 'ak_…ssss', sealed: true, label: 'Backend', scopes: ['api'], agents: [], created: '2026-11-21' };
    route({ [V]: { ...VIEW, keys: [...VIEW.keys, API] } });
    let body: unknown;
    routes['PUT /api/access/keys/k_ba9876543210/builder-signin'] = (b) => { body = b; return { json: { ...VIEW, key: { ...API, builder_signin: (b as { on: boolean }).on || undefined } } }; };
    let t = await run(['keys', 'builder-signin', 'Backend', 'on'], [V, 'PUT /api/access/keys/k_ba9876543210/builder-signin']);
    expect(body).toEqual({ on: true });
    expect(t.stdout).toContain('✓ Backend may sign people in to the builder');
    seen = [];
    expect(await runJson(['keys', 'builder-signin', 'k_ba9876543210', 'off'])).toEqual({ id: 'k_ba9876543210', label: 'Backend', builder_signin: false });
    expect(body).toEqual({ on: false });
    // a non-Owner: the server refuses with its words (exit 1)
    routes['PUT /api/access/keys/k_ba9876543210/builder-signin'] = () => ({ status: 403, json: { error: 'forbidden', owner: true, message: KEY_BUILDER_SIGNIN_OWNER_ONLY } });
    seen = [];
    t = await run(['keys', 'builder-signin', 'Backend', 'on'], [V, 'PUT /api/access/keys/k_ba9876543210/builder-signin'], { code: 1 });
    expect(t.stderr).toContain(KEY_BUILDER_SIGNIN_OWNER_ONLY);
    // the list marks a key that may
    route({ 'GET /api/access': { ...VIEW, keys: [{ ...API, builder_signin: true }] } });
    seen = [];
    t = await run(['keys'], ['GET /api/access']);
    expect(t.stdout.replace(/\s+/g, ' '), t.stdout).toContain('k_ba9876543210 · builder sign-in');
    seen = [];
    expect(await runJson(['keys'])).toEqual({ keys: [{ id: 'k_ba9876543210', masked: 'ak_…ssss', label: 'Backend', scopes: ['api'], agents: [], created: '2026-11-21', builder_signin: true }] });
    // usage mistakes send nothing; an unknown key is 1
    seen = [];
    for (const argv of [['keys', 'builder-signin'], ['keys', 'builder-signin', 'Backend'], ['keys', 'builder-signin', 'Backend', 'maybe']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
    expect(seen).toHaveLength(0);
    route({ [V]: VIEW });
    t = await run(['keys', 'builder-signin', 'nope', 'on'], [V], { code: 1 });
    expect(t.stderr).toContain('No key labelled "nope".');
  });
  it('origins: the list as the console draws it (S2-69: Added is the kept date, "—" when none), the switch\'s state; --json without keys', async () => {
    route({ [V]: { ...VIEW, allowed_origins: ['https://a.example', 'https://old.example'] } });
    let t = await run(['keys', 'origins'], [V]);
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/https:\/\/a\.example Nov 20 widget, embed/);
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/https:\/\/old\.example — widget, embed/);
    route({ [V]: VIEW });
    expect(t.stdout).toMatch(/Domain restrictions +on/);
    seen = [];
    expect(await runJson(['keys', 'origins'])).toEqual({ allowed_origins: ['https://a.example'], enforce_origins: true, origins_added: { 'https://a.example': '2026-11-20' } });
    route({ [V]: { ...VIEW, allowed_origins: [], enforce_origins: false } });
    seen = [];
    t = await run(['keys', 'origins'], [V]);
    expect(t.stdout).toContain('No domains yet: any site can embed once it has a key, and without keys anyone can.');
    expect(t.stdout).toContain('Domain restrictions are disabled: any site with a key can embed your agents. For development only.');
    expect(t.stdout).not.toContain(OTHER);
  });
  it('origins add|remove: the origin as typed (the server normalises it); its words; refusals first; a duplicate is the server\'s 409', async () => {
    let body: unknown;
    route({ [V]: VIEW });
    routes['POST /api/access/origins'] = (b) => { body = b; return { json: { ...VIEW, origin: 'https://cap22.example.test' } }; };
    let t = await run(['keys', 'origins', 'add', 'cap22.example.test/'], [V, 'POST /api/access/origins']);
    expect(body).toEqual({ add: 'cap22.example.test/' });
    expect(t.stdout).toContain('✓ Added https://cap22.example.test');
    seen = [];
    t = await run(['keys', 'origins', 'remove', 'https://cap22.example.test'], [V, 'POST /api/access/origins']);
    expect(body).toEqual({ remove: 'https://cap22.example.test' });
    expect(t.stdout).toContain('✓ Removed https://cap22.example.test');
    routes['POST /api/access/origins'] = () => ({ status: 409, json: { error: 'https://a.example is already allowed' } });
    seen = [];
    t = await run(['keys', 'origins', 'add', 'a.example'], [V, 'POST /api/access/origins'], { code: 1 });
    expect(t.stderr).toContain('https://a.example is already allowed');
    route({ [V]: { ...VIEW, can: DEV } });
    seen = [];
    t = await run(['keys', 'origins', 'add', 'x.example'], [V], { code: 1 });
    expect(t.stderr).toContain('Add origin · needs write on Settings (you are Developer)');
    seen = [];
    t = await run(['keys', 'origins', 'remove', 'https://a.example'], [V], { code: 1 });
    expect(t.stderr).toContain('Remove origin · needs write on Settings (you are Developer)');
    seen = [];
    for (const argv of [['keys', 'origins', 'add'], ['keys', 'origins', 'add', ' '], ['keys', 'origins', 'remove'], ['keys', 'origins', 'nope']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
    expect(seen).toHaveLength(0);
  });
  it('origins enforce on|off: off asks first and names what it exposes; the same PUT as the console\'s switch; already so sends nothing', async () => {
    let body: unknown;
    route({ [V]: VIEW });
    routes['PUT /api/access/origins'] = (b) => { body = b; return { json: { ...VIEW, enforce_origins: false } }; };
    let t = await run(['keys', 'origins', 'enforce', 'off'], [V, 'PUT /api/access/origins'], { answers: ['y'] });
    expect(t.stdout).toContain('Turning domain restrictions off lets any site with a key embed your agents (keys are still required). For development only.');
    expect(body).toEqual({ enforce_origins: false });
    expect(t.stdout).toContain('✓ Domain restrictions disabled');
    seen = [];
    t = await run(['keys', 'origins', 'enforce', 'off'], [V], { code: 1, answers: ['n'] });
    expect(t.stdout).toContain('Not changed.');
    seen = [];
    t = await run(['keys', 'origins', 'enforce', 'on'], [V]);
    expect(t.stdout).toContain('Domain restrictions are already on.');
    route({ [V]: { ...VIEW, enforce_origins: false } });
    routes['PUT /api/access/origins'] = (b) => { body = b; return { json: VIEW }; };
    seen = [];
    t = await run(['keys', 'origins', 'enforce', 'on'], [V, 'PUT /api/access/origins']);
    expect(body).toEqual({ enforce_origins: true });
    expect(t.stdout).toContain('✓ Domain restrictions enabled');
    route({ [V]: { ...VIEW, can: DEV } });
    seen = [];
    t = await run(['keys', 'origins', 'enforce', 'off', '--yes'], [V], { code: 1 });
    expect(t.stderr).toContain('Disable domain restrictions · needs write on Settings (you are Developer)');
    seen = [];
    expect(await main(['keys', 'origins', 'enforce', 'maybe'], io())).toBe(2);
    expect(seen).toHaveLength(0);
  });
  it('G4 embed: the state, on asks first and names what it opens, off, already so sends nothing, the snippet; refusals first', async () => {
    let body: unknown;
    const EMBED_VIEW = { ...VIEW, embed_base: 'https://agentkube.app/builder/acme', can: { ...CAN, embed: { allowed: true, title: 'Embed the builder' } } };
    route({ [V]: EMBED_VIEW });
    let t = await run(['keys', 'embed'], [V]);
    expect(t.stdout).toMatch(/Embed the builder +off/);
    expect(t.stdout).toContain('https://a.example');
    expect(t.stdout).toContain('https://agentkube.app/builder/acme');
    seen = [];
    t = await run(['keys', 'embed', '--json'], [V]);
    expect(JSON.parse(t.stdout)).toEqual({ embed_builder: false, allowed_origins: ['https://a.example'], embed_base: 'https://agentkube.app/builder/acme' });
    routes['PUT /api/access/embed'] = (b) => { body = b; return { json: { ...EMBED_VIEW, embed_builder: true } }; };
    seen = [];
    t = await run(['keys', 'embed', 'on'], [V, 'PUT /api/access/embed'], { answers: ['y'] });
    expect(t.stdout).toContain('Turning embedding on lets pages on your allowed origins show the builder with your public key.');
    expect(body).toEqual({ embed_builder: true });
    expect(t.stdout).toContain('✓ Embedding the builder is on');
    seen = [];
    t = await run(['keys', 'embed', 'on'], [V], { code: 1, answers: ['n'] });
    expect(t.stdout).toContain('Not changed.');
    seen = [];
    t = await run(['keys', 'embed', 'off'], [V]);
    expect(t.stdout).toContain('Embedding the builder is off already.');
    route({ [V]: { ...EMBED_VIEW, embed_builder: true } });
    routes['PUT /api/access/embed'] = (b) => { body = b; return { json: EMBED_VIEW }; };
    seen = [];
    t = await run(['keys', 'embed', 'off'], [V, 'PUT /api/access/embed']);
    expect(body).toEqual({ embed_builder: false });
    expect(t.stdout).toContain('✓ Embedding the builder is off');
    seen = [];
    t = await run(['keys', 'embed', 'snippet', '--agent', 'intake-desk'], [V]);
    expect(t.stdout).toContain('<script src="https://agentkube.app/builder/acme/builder.js"></script>\n<agent-builder runtime="https://agentkube.app/builder/acme" pk="YOUR_PUBLIC_KEY" agent="intake-desk"></agent-builder>');
    expect(t.stdout).not.toContain('key="');
    route({ [V]: { ...EMBED_VIEW, can: { ...DEV, embed: { allowed: false, title: 'Embed the builder · needs write on Settings (you are Developer)' } } } });
    seen = [];
    t = await run(['keys', 'embed', 'on', '--yes'], [V], { code: 1 });
    expect(t.stderr).toContain('Embed the builder · needs write on Settings (you are Developer)');
    seen = [];
    expect(await main(['keys', 'embed', 'maybe'], io())).toBe(2);
    expect(seen).toHaveLength(0);
  });
  it('H2: the public key shows and goes in the snippet; rotate asks first and names the new key; an Owner-only refusal is said', async () => {
    const PK1 = 'pk_acme_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    const PK2 = 'pk_acme_BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';
    const EMBED_VIEW = { ...VIEW, embed_builder: true, embed_key: PK1, embed_base: 'https://agentkube.app/builder/acme', can: { ...CAN, embed: { allowed: true, title: 'Embed the builder' } } };
    route({ [V]: EMBED_VIEW });
    let t = await run(['keys', 'embed'], [V]);
    expect(t.stdout).toMatch(new RegExp(`Public key +${PK1}`));
    seen = [];
    t = await run(['keys', 'embed', 'snippet'], [V]);
    expect(t.stdout).toContain(`<agent-builder runtime="https://agentkube.app/builder/acme" pk="${PK1}"></agent-builder>`);
    expect(t.stdout).toContain('The public key is safe in your page');
    seen = [];
    t = await run(['keys', 'embed', 'rotate'], [V], { code: 1, answers: ['n'] });
    expect(t.stdout).toContain('Pages with the old key stop showing the builder');
    expect(t.stdout).toContain('Not rotated.');
    routes['POST /api/access/embed/rotate'] = () => ({ json: { ...EMBED_VIEW, embed_key: PK2, rotated: true } });
    seen = [];
    t = await run(['keys', 'embed', 'rotate', '--yes'], [V, 'POST /api/access/embed/rotate']);
    expect(t.stdout).toContain('New public key made; the old one no longer works.');
    expect(t.stdout).toContain('Update your pages: aka keys embed snippet');
    expect(t.stdout).toContain(PK2);
    routes['POST /api/access/embed/rotate'] = () => ({ status: 403, json: { error: 'forbidden', message: 'Rotating the builder\'s public key needs the Owner role.' } });
    seen = [];
    t = await run(['keys', 'embed', 'rotate', '--yes'], [V, 'POST /api/access/embed/rotate'], { code: 1 });
    expect(t.stderr).toContain('needs the Owner role');
  });
  it('N7: an Admin is refused by the server on aka keys origins add|remove|enforce and aka keys embed on|off; the Owner-only words are said (exit 1)', async () => {
    const OWNER_ONLY = { status: 403, json: { error: 'forbidden', need: 'settings.write', owner: true, message: EMBED_SETTINGS_OWNER_ONLY } };
    const ADMIN_VIEW = { ...VIEW, allowed_origins: ['https://www.acme.com'], embed_builder: true, can: { ...CAN, embed: { allowed: true, title: 'Embed the builder' } } };
    route({ [V]: ADMIN_VIEW });
    routes['POST /api/access/origins'] = () => OWNER_ONLY;
    routes['PUT /api/access/origins'] = () => OWNER_ONLY;
    routes['PUT /api/access/embed'] = () => OWNER_ONLY;
    for (const [args, call] of [
      [['keys', 'origins', 'add', 'https://attacker.example'], 'POST /api/access/origins'], [['keys', 'origins', 'remove', 'https://www.acme.com'], 'POST /api/access/origins'],
      [['keys', 'origins', 'enforce', 'off', '--yes'], 'PUT /api/access/origins'], [['keys', 'embed', 'off'], 'PUT /api/access/embed'],
    ] as Array<[string[], string]>) {
      seen = [];
      const t = await run(args, [V, call], { code: 1 });
      expect(t.stderr).toContain(EMBED_SETTINGS_OWNER_ONLY);
    }
    route({ [V]: { ...ADMIN_VIEW, embed_builder: false } });
    routes['PUT /api/access/embed'] = () => OWNER_ONLY;
    seen = [];
    const t = await run(['keys', 'embed', 'on', '--yes'], [V, 'PUT /api/access/embed'], { code: 1 });
    expect(t.stderr).toContain(EMBED_SETTINGS_OWNER_ONLY);
  });
  it('M6: aka keys token --audience builder asks for a builder token; another audience is a usage error', async () => {
    let body: unknown;
    routes['POST /api/widget/tokens'] = (b) => { body = b; return { json: { token: 'awt_x', email: 'dana@acme.com', agents: [], expires: '2026-12-08T10:15:00Z', ttl: 10, audience: 'builder' } }; };
    const t = await run(['keys', 'token', 'dana@acme.com', '--audience', 'builder'], ['POST /api/widget/tokens']);
    expect(body).toEqual({ email: 'dana@acme.com', ttl: 10, audience: 'builder' });
    expect(t.stdout).toContain('Builder token for dana@acme.com');
    seen = [];
    expect(await main(['keys', 'token', 'dana@acme.com', '--audience', 'admin'], io())).toBe(2);
    expect(await main(['keys', 'token', 'dana@acme.com', '--audience', 'builder', '--agent', 'x'], io())).toBe(2);
    expect(seen).toHaveLength(0);
  });
  it('step 4B: aka keys token prints the widget token with the lines the console\'s "Test the widget as yourself" shows (words s4b)', async () => {
    routes['POST /api/widget/tokens'] = () => ({ json: { token: 'awt_x', email: 'dana@acme.com', agents: [], expires: '2026-12-08T10:15:00Z', ttl: 10 } });
    const t = await run(['keys', 'token', 'dana@acme.com'], ['POST /api/widget/tokens']);
    expect(t.stdout).toContain('Widget token for dana@acme.com · shown once');
    expect(t.stdout).toContain('Expires 2026-12-08T10:15:00Z (10 min) · all agents. Pass it to the widget: data-token="…" or AgentKube.identify(token).');
  });
  it('a person who may not read Settings gets the server\'s labelled refusal as it is (no "Error 403:"); help lists the commands', async () => {
    const NO_READ = 'API keys · needs read on Settings (you are Viewer)';
    routes[V] = () => ({ status: 403, json: { error: 'forbidden', message: NO_READ } });
    for (const argv of [['keys'], ['keys', '--json'], ['keys', 'create'], ['keys', 'revoke', 'x', '--yes'], ['keys', 'origins'], ['keys', 'origins', 'add', 'x.example'], ['keys', 'origins', 'remove', 'https://x.example'], ['keys', 'origins', 'enforce', 'off']]) {
      seen = [];
      const s = await run(argv, [V], { code: 1 });
      expect(s.stderr, argv.join(' ')).toContain(`✗ ${NO_READ}`);
      expect(s.stderr).not.toContain('Error 403');
    }
    const h = io(); expect(await main(['help', 'keys'], h)).toBe(0);
    for (const u of ['aka keys [--json]', 'aka keys create [--label <label>]', 'aka keys revoke <label>|<id> [--yes]', 'aka keys origins [--json]', 'aka keys origins add <origin>', 'aka keys origins remove <origin>', 'aka keys origins enforce on|off [--yes]']) expect(h.stdout).toContain(u);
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
    route({ 'GET /api/account/orgs/acme/members': MEMBERS, 'DELETE /api/account/orgs/acme/members/vi%40acme.test': { ok: true, removed: 'member' }, 'DELETE /api/account/orgs/acme/members/new%40acme.test': { ok: true, removed: 'invite' } });
    let t = await run(['members', 'remove', 'vi@acme.test'], ['GET /api/account/orgs/acme/members', 'DELETE /api/account/orgs/acme/members/vi%40acme.test'], { answers: ['y'] });
    expect(t.stdout).toContain('✓ Removed vi@acme.test');
    seen = [];
    t = await run(['members', 'remove', 'vi@acme.test'], ['GET /api/account/orgs/acme/members'], { code: 1, answers: ['n'] });
    expect(t.stdout).toContain('Not removed.');
    seen = [];
    t = await run(['members', 'remove', 'new@acme.test', '--yes'], ['GET /api/account/orgs/acme/members', 'DELETE /api/account/orgs/acme/members/new%40acme.test']);
    expect(t.stdout).toContain('✓ Withdrew new@acme.test');
    seen = [];
    t = await run(['members', 'remove', 'nobody@acme.test', '--yes'], ['GET /api/account/orgs/acme/members'], { code: 1 });
    expect(t.stderr).toContain('nobody@acme.test is not a member or invited.');
    expect(await main(['members', 'remove'], io())).toBe(2);
  });
  it('members role: PATCH { roles } as the console\'s Edit roles; the server\'s refusal passes through (exit 1)', async () => {
    route({ 'PATCH /api/account/orgs/acme/members/vi%40acme.test': { ok: true, member: { ...MEMBERS.members[1], roles: ['qa', 'viewer'], labels: ['QA', 'Viewer'] } } });
    const t = await run(['members', 'role', 'vi@acme.test', 'qa,viewer'], ['PATCH /api/account/orgs/acme/members/vi%40acme.test']);
    expect(seen[0].body).toEqual({ roles: ['qa', 'viewer'] });
    expect(t.stdout).toContain('✓ Saved the roles of vi@acme.test · QA, Viewer');
    routes['PATCH /api/account/orgs/acme/members/boss%40acme.test'] = () => ({ status: 403, json: { error: 'forbidden', message: 'Edit roles · nobody changes their own roles or grants' } });
    seen = [];
    const r = await run(['members', 'role', 'boss@acme.test', 'viewer'], ['PATCH /api/account/orgs/acme/members/boss%40acme.test'], { code: 1 });
    expect(r.stderr).toContain('nobody changes their own roles');
    expect(await main(['members', 'role', 'vi@acme.test'], io())).toBe(2);
  });
  it('groups: list, create, add, remove, delete, each on /api/account/orgs/acme/groups as the console', async () => {
    route({ 'GET /api/account/orgs/acme/groups': { groups: [GROUP] }, 'GET /api/account/orgs/acme/groups/qa-team': { group: GROUP }, 'POST /api/account/orgs/acme/groups': { ok: true, group: { ...GROUP, id: 'ops', name: 'Ops team', members: ['a@acme.test', 'b@acme.test'], roles: ['viewer', 'qa'], labels: ['Viewer', 'QA'] } }, 'DELETE /api/account/orgs/acme/groups/qa-team': { ok: true } });
    routes['PATCH /api/account/orgs/acme/groups/qa-team'] = (body) => ({ json: { ok: true, group: { ...GROUP, members: (body as { members: string[] }).members } } });
    let t = await run(['groups'], ['GET /api/account/orgs/acme/groups']);
    expect(t.stdout.replace(/\s+/g, ' ')).toMatch(/QA team qa-team 1 Developer/);
    expect(await runJson(['groups'])).toEqual({ groups: [GROUP] });
    seen = [];
    t = await run(['groups', 'create', 'Ops', 'team', '--role', 'viewer,qa', '--members', 'a@acme.test, b@acme.test'], ['POST /api/account/orgs/acme/groups']);
    expect(seen[0].body).toEqual({ name: 'Ops team', source: 'local', members: ['a@acme.test', 'b@acme.test'], roles: ['viewer', 'qa'] });
    expect(t.stdout).toContain('✓ Created Ops team · ops · 2 members · Viewer, QA');
    seen = [];
    t = await run(['groups', 'add', 'qa-team', 'new@acme.test'], ['GET /api/account/orgs/acme/groups/qa-team', 'PATCH /api/account/orgs/acme/groups/qa-team']);
    expect(seen[1].body).toEqual({ members: ['vi@acme.test', 'new@acme.test'] });
    expect(t.stdout).toContain('✓ Saved QA team · 2 members');
    seen = [];
    t = await run(['groups', 'remove', 'qa-team', 'VI@acme.test'], ['GET /api/account/orgs/acme/groups/qa-team', 'PATCH /api/account/orgs/acme/groups/qa-team']);
    expect(seen[1].body).toEqual({ members: [] });
    seen = [];
    t = await run(['groups', 'remove', 'qa-team', 'x@acme.test'], ['GET /api/account/orgs/acme/groups/qa-team'], { code: 1 });
    expect(t.stderr).toContain('x@acme.test is not in QA team.');
    seen = [];
    t = await run(['groups', 'delete', 'qa-team'], ['GET /api/account/orgs/acme/groups/qa-team', 'DELETE /api/account/orgs/acme/groups/qa-team'], { answers: ['yes'] });
    expect(t.stdout).toContain('✓ Deleted QA team');
    seen = [];
    await run(['groups', 'delete', 'qa-team'], ['GET /api/account/orgs/acme/groups/qa-team'], { code: 1, answers: [''] });
    for (const argv of [['groups', 'create', 'X'], ['groups', 'delete'], ['groups', 'add', 'qa-team'], ['groups', 'nope']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
  });
  it('TP15 groups linked to a directory group: create --members-from, link entra:<id>|off, sync [<id>]', async () => {
    const REF = 'entra:4f1c2b7e-0000-4000-8000-000000000001';
    const LINKED = { ...GROUP, id: 'approvers', name: 'Approvers', source: 'entra', membersFrom: REF, members: ['bo@acme.test', 'cy@acme.test'], roles: [], labels: [] };
    const SYNC = { id: 'approvers', name: 'Approvers', membersFrom: REF, added: ['bo@acme.test', 'cy@acme.test'], removed: [], members: 2 };
    route({ 'POST /api/account/orgs/acme/groups': { ok: true, group: LINKED, sync: SYNC }, 'PATCH /api/account/orgs/acme/groups/approvers': { ok: true, group: LINKED, sync: SYNC }, 'POST /api/account/orgs/acme/groups/sync': { groups: [{ ...SYNC, added: ['dan@acme.test'], removed: ['cy@acme.test'] }], changed: 1, synced: 'now' } });
    let t = await run(['groups', 'create', 'Approvers', '--members-from', REF], ['POST /api/account/orgs/acme/groups']);
    expect(seen[0].body).toEqual({ name: 'Approvers', membersFrom: REF, roles: [] });
    expect(t.stdout).toContain(`✓ Created Approvers · approvers · ${REF} · 2 members · no roles`);
    expect(t.stdout).toContain('✓ Approvers: 2 added, 0 removed');
    seen = [];
    t = await run(['groups', 'link', 'approvers', REF], ['PATCH /api/account/orgs/acme/groups/approvers']);
    expect(seen[0].body).toEqual({ membersFrom: REF });
    expect(t.stdout).toContain(`✓ Saved Approvers · ${REF} · 2 members`);
    seen = [];
    await run(['groups', 'link', 'approvers', 'off'], ['PATCH /api/account/orgs/acme/groups/approvers']);
    expect(seen[0].body).toEqual({ membersFrom: null });
    seen = [];
    t = await run(['groups', 'sync'], ['POST /api/account/orgs/acme/groups/sync']);
    expect(seen[0].body).toEqual({});
    expect(t.stdout).toContain('✓ Approvers: 1 added, 1 removed');
    seen = [];
    await run(['groups', 'sync', 'approvers'], ['POST /api/account/orgs/acme/groups/sync']);
    expect(seen[0].body).toEqual({ id: 'approvers' });
    // a member edit on a linked group: the server's read-only refusal passes through (exit 1)
    routes['PATCH /api/account/orgs/acme/groups/approvers'] = () => ({ status: 409, json: { error: `Approvers: Synced from ${REF} and read only here. Change its members in the directory, or unlink it (aka groups link <id> off).` } });
    seen = [];
    t = await run(['groups', 'link', 'approvers', REF], ['PATCH /api/account/orgs/acme/groups/approvers'], { code: 1 });
    expect(t.stderr).toContain('read only here');
    for (const argv of [['groups', 'create', 'X', '--members-from', REF, '--members', 'a@acme.test'], ['groups', 'link', 'approvers'], ['groups', 'sync', 'a', 'b']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
  });
  it('TP15 aka project <name> team: list, add <email|group:<id>|entra:<id>> <roles> [--env <env>,…|all], remove (asks first)', async () => {
    const REF = 'entra:4f1c2b7e-0000-4000-8000-000000000001';
    const ROW = { project: 'support', subjectType: 'group', subject: 'approvers', roles: ['qa'], labels: ['QA'] };
    route({ 'GET /api/account/orgs/acme/projects/support/roles': { project: 'support', roles: [{ project: 'support', subjectType: 'person', subject: 'vi@acme.test', roles: ['developer'], labels: ['Developer'] }, { ...ROW, environments: ['prod'] }] }, 'DELETE /api/account/orgs/acme/projects/support/roles/group/entra%3A4f1c2b7e-0000-4000-8000-000000000001': { ok: true }, 'DELETE /api/account/orgs/acme/projects/support/roles/person/vi%40acme.test': { ok: true } });
    // the server keeps only the environments it knows: the answer, not the typed list, is printed
    routes['PUT /api/account/orgs/acme/projects/support/roles'] = (body) => ({ json: { ok: true, role: { ...ROW, environments: ((body as { environments?: string[] }).environments ?? []).filter((e) => e === 'prod') } } });
    let t = await run(['project', 'support', 'team'], ['GET /api/account/orgs/acme/projects/support/roles']);
    expect(t.stdout.replace(/ +/g, ' ')).toContain('vi@acme.test person Developer all');
    expect(t.stdout.replace(/ +/g, ' ')).toContain('approvers group QA prod');
    seen = [];
    t = await run(['project', 'support', 'team', 'add', REF, 'qa', '--env', 'prod,typo'], ['PUT /api/account/orgs/acme/projects/support/roles']);
    expect(seen[0].body).toEqual({ subjectType: 'group', subject: REF, roles: ['qa'], environments: ['prod', 'typo'] });
    expect(t.stdout).toContain(`✓ ${REF} (group approvers): QA on support · prod\n`);
    seen = [];
    t = await run(['project', 'support', 'team', 'add', REF, 'qa', '--env', 'all'], ['PUT /api/account/orgs/acme/projects/support/roles']);
    expect(seen[0].body).toEqual({ subjectType: 'group', subject: REF, roles: ['qa'], environments: [] });
    expect(t.stdout).toContain(`✓ ${REF} (group approvers): QA on support\n`);
    seen = [];
    await run(['project', 'support', 'team', 'add', 'group:approvers', 'qa,developer'], ['PUT /api/account/orgs/acme/projects/support/roles']);
    expect(seen[0].body).toEqual({ subjectType: 'group', subject: 'approvers', roles: ['qa', 'developer'] });
    seen = [];
    await run(['project', 'support', 'team', 'add', 'vi@acme.test', 'developer'], ['PUT /api/account/orgs/acme/projects/support/roles']);
    expect(seen[0].body).toEqual({ subjectType: 'person', subject: 'vi@acme.test', roles: ['developer'] });
    seen = [];
    t = await run(['project', 'support', 'team', 'remove', REF, '--yes'], ['DELETE /api/account/orgs/acme/projects/support/roles/group/entra%3A4f1c2b7e-0000-4000-8000-000000000001']);
    expect(t.stdout).toContain(`✓ ${REF} holds no role on support now`);
    seen = [];
    await run(['project', 'support', 'team', 'remove', 'vi@acme.test'], [], { code: 1, answers: ['n'] });
    // one form for the environments: nothing after the roles, no --envs
    for (const argv of [['project', 'support', 'team', 'add', 'nobody', 'qa'], ['project', 'support', 'team', 'add', 'vi@acme.test'], ['project', 'support', 'team', 'nope'], ['project', 'support', 'team', 'add', 'vi@acme.test', 'developer', 'test,prod']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
    expect(seen).toHaveLength(0);
  });
  it('roles: the roles table as the Roles and permissions screen; roles <email>: that person\'s roles as the server merged them', async () => {
    const TABLE = { sections: ['Requirements', 'Agents'], roles: [{ id: 'owner', label: 'Owner', description: 'all', cells: ['rwd', 'rwd'] }, { id: 'viewer', label: 'Viewer', description: 'read', cells: ['r--', '---'] }] };
    route({ 'GET /api/access/roles-table': TABLE, 'GET /api/account/orgs/acme/members': MEMBERS });
    let t = await run(['roles'], ['GET /api/access/roles-table']);
    expect(t.stdout).toMatch(/Role +Req Age\n/);
    expect(t.stdout).toMatch(/Owner +rwd rwd\n/);
    expect(t.stdout).toMatch(/Viewer +r-- +---\n/);
    expect(t.stdout).toContain('Columns: Requirements · Agents.');
    expect(await runJson(['roles'])).toEqual(TABLE);
    seen = [];
    t = await run(['roles', 'vi@acme.test'], ['GET /api/account/orgs/acme/members']);
    expect(t.stdout).toMatch(/Organization +Viewer\n/);
    expect(t.stdout).toMatch(/Project default +Release manager\n/);
    expect(t.stdout).toMatch(/Through groups +Developer, QA from QA team\n/);
    expect(t.stdout).toMatch(/In default +Viewer, Release manager\n/);
    expect(await runJson(['roles', 'vi@acme.test'])).toEqual(MEMBERS.members[1]);
    seen = [];
    t = await run(['roles', 'new@acme.test'], ['GET /api/account/orgs/acme/members']);
    expect(t.stdout).toMatch(/Invited +QA\n/);
    seen = [];
    t = await run(['roles', 'nobody@acme.test'], ['GET /api/account/orgs/acme/members'], { code: 1 });
    expect(t.stderr).toContain('nobody@acme.test is not a member or invited.');
  });
  it('help lists groups and roles under Team; signed out they say so and call nothing', async () => {
    const t = io();
    expect(await main(['help'], t)).toBe(0);
    expect(t.stdout).toMatch(/Team +members · groups · roles · teams · teams add\|remove <id> · teams notify <id> · teams bot · teams members <id> · teams sync · sso · sso set\|test\|remove · sso groups \[add\|remove <id>\] · sso trusted-apps add\|remove · copies \[copy\|changes\|take\|keep\] · keys · keys create\|revoke · keys origins add\|remove\|enforce · keys embed on\|off\|rotate\|snippet · audit/);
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
    expect(t.stderr).toContain('✗ Sync now · needs Owner or Admin (you are Viewer)');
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
    expect(t.stderr).toContain('✗ Approve · needs Owner (you are Viewer)');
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

describe('capability 19: aka agent <name> schedules and aka agent <name> schedules pause|resume [<id>], as Agent › Steps › Schedules', () => {
  const CAN = { pause: { allowed: true, title: 'Pause' }, resume: { allowed: true, title: 'Resume' } };
  const VIEWER = { pause: { allowed: false, title: 'Pause · needs write on Agents (you are Viewer)' }, resume: { allowed: false, title: 'Resume · needs write on Agents (you are Viewer)' } };
  const S1 = { id: 'new-year', cron: '0 9 1 1 *', tz: 'America/Chicago', say: 'Send the summary.', deliver: 'files', missed: 'once', paused: false, next: '2027-01-01T15:00:00.000Z', last: null, when: 'every January 1 at 9:00 AM (America/Chicago)', state: 'active', lastAt: null };
  const S2 = { id: 'weekly', cron: '30 6 * * 0', say: 'Post the digest.', deliver: 'inbox', missed: 'once', paused: true, next: null, last: { slot: '2026-11-29T06:30:00.000Z', at: '2026-11-29T06:30:01.000Z', status: 'done' }, when: 'every Sunday at 6:30 AM (UTC)', state: 'paused', lastAt: '2026-11-29T06:30:01.000Z' };
  const TWO = { agent: 'hours-bot', schedules: [S1, S2], can: CAN };
  const ONE = { agent: 'hours-bot', schedules: [S1], can: CAN };
  const NONE = { agent: 'hours-bot', schedules: [], can: CAN, empty: 'No schedules. Ask the builder to add one.' };
  const local = (iso: string) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const LIST = ['GET /api/agents', 'GET /api/agents/hours-bot/schedules'];

  it('schedules: the card\'s rows and words (the server\'s), the times in this computer\'s zone; --json is the server\'s answer', async () => {
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot/schedules': TWO });
    let t = await run(['agent', 'hours-bot', 'schedules'], LIST);
    for (const s of ['Schedules for hours-bot', 'new-year', 'every January 1 at 9:00 AM (America/Chicago)', 'active', 'Send the summary.', `next ${local(S1.next)}`, 'weekly', 'every Sunday at 6:30 AM (UTC)', 'paused', 'Post the digest.', `next — · last ${local(S2.lastAt)} done`, 'aka agent hours-bot schedules pause|resume <id>']) expect(t.stdout).toContain(s);
    seen = [];
    expect(await runJson(['agent', 'hours-bot', 'schedules'])).toEqual(TWO);
    route({ 'GET /api/agents/hours-bot/schedules': NONE });
    seen = [];
    t = await run(['agent', 'hours-bot', 'schedules'], LIST);
    expect(t.stdout).toContain('No schedules. Ask the builder to add one.');
    expect(t.stdout).not.toContain('aka schedule');
    route({ 'GET /api/agents/hours-bot/schedules': { ...TWO, can: VIEWER } });
    seen = [];
    t = await run(['agent', 'hours-bot', 'schedules'], LIST);
    expect(t.stdout).toContain('every Sunday at 6:30 AM (UTC)');
    expect(t.stdout).not.toContain('aka schedule');
    seen = [];
    t = await run(['agent', 'nobody', 'schedules'], ['GET /api/agents'], { code: 1 });
    expect(t.stderr).toContain('No agent called "nobody"');
    expect(await main(['agent', 'hours-bot', 'schedules', 'extra'], io())).toBe(2);
  });

  it('2-5: the last run\'s note, error and conversation (S2-39/S2-40), the missed runs (C14), and names in any letter case (S2-42)', async () => {
    const FAILED = { ...S1, last: { slot: '2026-12-02T01:21:00.000Z', at: '2026-12-02T01:21:48.000Z', status: 'failed', error: 'the tool failed', session: 's_abc', catchUp: true }, lastAt: '2026-12-02T01:21:48.000Z', lastError: 'the tool failed', lastNote: 'catch-up for a missed run', conversation: { id: 's_abc', label: 'Open conversation' }, missedRuns: null, missedText: null };
    const MISSED = { ...S1, missedRuns: { count: 2, first: '2026-12-02T01:22:00.000Z', last: '2026-12-02T01:23:00.000Z', clock: 'gateway' }, missedText: '2 runs missed (the gateway was offline) · the latest runs once when the gateway is back' };
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot/schedules': { ...TWO, schedules: [FAILED, MISSED] } });
    const t = await run(['agent', 'Hours-Bot', 'schedules'], LIST);
    for (const s of [`last ${local(FAILED.lastAt)} failed · catch-up for a missed run`, 'Open conversation:', 'aka conversation s_abc', 'the tool failed', `2 runs missed (the gateway was offline) · the latest runs once when the gateway is back · ${local('2026-12-02T01:22:00.000Z')} – ${local('2026-12-02T01:23:00.000Z')}`]) expect(t.stdout).toContain(s);
  });

  it('schedule pause|resume <id>: one schedule, the console\'s call; the server\'s words; --json its answer', async () => {
    let body: unknown;
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot/schedules': TWO });
    routes['POST /api/agents/hours-bot/schedules/new-year/pause'] = (b) => { body = b; return { json: { ok: true, paused: true, id: 'new-year', changed: true, message: 'Paused new-year of hours-bot.' } }; };
    let t = await run(['agent', 'hours-bot', 'schedules', 'pause', 'new-year'], [...LIST, 'POST /api/agents/hours-bot/schedules/new-year/pause']);
    expect(body).toEqual({});
    expect(t.stdout).toContain('✓ Paused new-year of hours-bot.');
    route({ 'POST /api/agents/hours-bot/schedules/weekly/pause': { ok: true, paused: true, id: 'weekly', changed: false, message: 'weekly of hours-bot is already paused.' } });
    seen = [];
    t = await run(['agent', 'hours-bot', 'schedules', 'pause', 'weekly'], [...LIST, 'POST /api/agents/hours-bot/schedules/weekly/pause']);
    expect(t.stdout).toContain('weekly of hours-bot is already paused.');
    expect(t.stdout).not.toContain('✓');
    seen = [];
    expect(await runJson(['agent', 'hours-bot', 'schedules', 'pause', 'weekly'])).toEqual({ ok: true, paused: true, id: 'weekly', changed: false, message: 'weekly of hours-bot is already paused.' });
    routes['POST /api/agents/hours-bot/schedules/nope/resume'] = () => ({ status: 404, json: { error: 'schedule not found' } });
    seen = [];
    t = await run(['agent', 'hours-bot', 'schedules', 'resume', 'nope'], [...LIST, 'POST /api/agents/hours-bot/schedules/nope/resume'], { code: 1 });
    expect(t.stderr).toContain('schedule not found');
  });

  it('without an id: the only schedule; with several or none, the list and the usage (exit 2), nothing sent; no "all"', async () => {
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot/schedules': ONE, 'POST /api/agents/hours-bot/schedules/new-year/resume': { ok: true, paused: false, id: 'new-year', changed: false, message: 'new-year of hours-bot is already active.' } });
    let t = await run(['agent', 'hours-bot', 'schedules', 'resume'], [...LIST, 'POST /api/agents/hours-bot/schedules/new-year/resume']);
    expect(t.stdout).toContain('new-year of hours-bot is already active.');
    route({ 'GET /api/agents/hours-bot/schedules': TWO });
    seen = [];
    t = await run(['agent', 'hours-bot', 'schedules', 'pause'], LIST, { code: 2 });
    for (const s of ['Schedules for hours-bot', 'new-year', 'weekly']) expect(t.stdout).toContain(s);
    expect(t.stderr).toContain('Usage: aka agent <name> schedules pause|resume <id>');
    route({ 'GET /api/agents/hours-bot/schedules': NONE });
    seen = [];
    t = await run(['agent', 'hours-bot', 'schedules', 'pause'], LIST, { code: 2 });
    expect(t.stdout).toContain('No schedules. Ask the builder to add one.');
    for (const argv of [['agent', 'hours-bot', 'schedules', 'pause', 'a', 'b']]) {
      seen = [];
      const e = io(); signIn();
      expect(await main(argv, e), argv.join(' ')).toBe(2);
      expect(e.stderr).toContain('Usage: aka agent <name> schedules pause|resume [<id>]');
      expect(seen).toHaveLength(0);
    }
    // --all exists for other commands (memory, knowledge refresh); here it is a usage mistake and nothing is sent
    seen = [];
    const all = io();
    expect(await main(['agent', 'hours-bot', 'schedules', 'pause', '--all'], all)).toBe(2);
    expect(all.stderr).toContain('Usage: aka agent <name> schedules pause|resume [<id>]');
    expect(seen).toHaveLength(0);
  });

  it('a Viewer is refused first with the console\'s faded title: no usage question, nothing sent', async () => {
    route({ 'GET /api/agents': AGENTS, 'GET /api/agents/hours-bot/schedules': { ...TWO, can: VIEWER } });
    for (const [argv, title] of [[['agent', 'hours-bot', 'schedules', 'pause', 'new-year'], 'Pause'], [['agent', 'hours-bot', 'schedules', 'resume', 'weekly'], 'Resume'], [['agent', 'hours-bot', 'schedules', 'pause'], 'Pause']] as Array<[string[], string]>) {
      seen = [];
      const t = await run(argv, LIST, { code: 1 });
      expect(t.stderr).toContain(`${title} · needs write on Agents (you are Viewer)`);
      expect(t.stderr).not.toContain('Usage');
    }
  });

  it('help: both commands, in Agent parts', async () => {
    const t = io();
    expect(await main(['help'], t)).toBe(0);
    expect(t.stdout).toMatch(/Agent parts +knowledge · memory · tools · tools runs-on · skills · mcp · agent <name> schedules · agent <name> schedules pause\|resume/);
    const h = io();
    expect(await main(['help', 'schedule'], h)).toBe(0);
    expect(h.stdout).toContain('aka agent <name> schedules pause|resume [<id>] [--json]');
    const s = io();
    expect(await main(['help', 'schedules'], s)).toBe(0);
    expect(s.stdout).toContain('aka agent <name> schedules [--json]');
  });
});

describe('§22 and the registry', () => {
  it('a plan limit gets the amber message, not an error code', async () => {
    routes['POST /api/knowledge/test'] = () => ({ status: 403, json: { error: 'This plan allows 3 sources.', limit: { name: 'maxSources', max: 3 } } });
    const t = await run(['knowledge', 'test', 'x'], ['POST /api/knowledge/test'], { code: 1 });
    expect(t.stderr).toBe("┃ You've reached your plan's limit. This plan allows 3 sources. Upgrade in Settings › Plan and billing.\n");
  });
  it('signed out: every new command says so and calls nothing', async () => {
    for (const argv of [['whoami'], ['models'], ['projects'], ['agent', 'x', 'show'], ['conversations'], ['tests'], ['knowledge'], ['agent', 'x', 'memory'], ['tools'], ['skills'], ['mcp'], ['members'], ['keys']]) {
      const t = io();
      expect(await main(argv, t), argv.join(' ')).toBe(2);
      expect(t.stderr).toContain('aka login');
    }
    expect(seen).toHaveLength(0);
  });
  it('--json on the existing listings: agents, inbox, env', async () => {
    signIn();
    // capability 23: `aka env --json` prints the definitions as before, from the server's environments view
    route({ 'GET /api/agents': AGENTS, 'GET /api/inbox': { items: [{ id: 'i1' }] }, 'GET /api/environments': { defined: { environments: [{ name: 'dev' }], unassigned: [] }, names: ['dev'], rows: [], choices: { local: ['local'], cloud: ['dev', 'prod'] }, prod: ['prod'] } });
    expect(await runJson(['agents'])).toEqual(AGENTS);
    expect(await runJson(['inbox'])).toEqual({ items: [{ id: 'i1' }] });
    // R7: each definition gains `protected` (the console's Protected column)
    expect(await runJson(['env'])).toEqual({ environments: [{ name: 'dev', protected: false }] });
  });
  it('help lists the new commands; promote and rollback stay not available yet (capability 23: deploy renders files now)', async () => {
    const t = io();
    expect(await main(['help'], t)).toBe(0);
    for (const n of ['whoami', 'models', 'config', 'projects', 'agent <name> show', 'agent <name> delete', 'conversations', 'memory', 'tools', 'skills', 'mcp', 'tests', 'members', 'keys', 'env define <name>', 'golive']) expect(t.stdout).toContain(n);
    for (const g of HELP_GROUPS) for (const [name] of g.items) if (!['gateway install', 'gateway pair', 'gateway status'].includes(name)) expect(COMMANDS.some((c) => c.name === name), name).toBe(true);
    for (const w of ['promote', 'rollback']) { const d = io(); expect(await main(['agent', 'faq', w, 'dev'], d)).toBe(2); expect(d.stderr).toContain(NOT_AVAILABLE); }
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

  describe('aka project default connect github: change the organization\'s repository', () => {
    const org = (allowed = true) => ({ ...BASE, project: 'default', connect: { available: false, kind: 'hosted', allowed }, line: { state: 'hidden', kind: 'hosted', title: 'Stored in the organization repository' }, organization: { state: 'connected', title: 'Connected to GitHub', note: "Your agent files are saved to your organization's repository.", repository: { label: 'acme/agents@main', url: 'https://github.com/acme/agents' }, change: { label: 'Change repository', allowed, title: allowed ? 'Change repository' : 'Change repository · needs Owner (you are Admin)' } } });
    const CHOICES = { project: 'default', choices: [{ id: 'acme/agents', label: 'acme/agents', owner: 'acme', repo: 'agents', branch: 'main', inUse: 'the organization' }, { id: 'acme/next', label: 'acme/next', owner: 'acme', repo: 'next', branch: 'main' }] };
    const COPY = { kind: 'copy', title: "Change the organization's repository to acme/next?", rows: [{ label: 'The old repository', text: '`acme/agents` stays on GitHub as it is, with its history.' }], note: 'Saving is paused for everyone while the files are copied.', confirm: { label: 'Copy the files and change', value: 'copy' }, cancel: { label: 'Cancel' }, files: 42, agents: 6, there: 0 };
    const THEIRS = { kind: 'choice', title: 'acme/next already has agent files', choices: [{ label: 'Choose another repository', text: 'Nothing changes. Go back to the list.' }, { label: 'Use the files that are already there', text: 'Acme will show the 3 agents.', confirm: 'theirs' }], note: 'This is also how to go back to an earlier repository.', confirm: { label: 'Continue' }, cancel: { label: 'Cancel' }, files: 42, agents: 6, there: 3 };
    const DONE = { ok: true, project: 'default', stored: 'organization', changed: { title: 'Repository changed.', text: '42 files were copied from `acme/agents`, which stays on GitHub unchanged.', files: 42, used: 'copied' }, organization: { ...org().organization, repository: { label: 'acme/next@main', url: 'https://github.com/acme/next' } } };
    const GETS = ['GET /api/projects/default/repo', 'GET /api/projects/default/repo/choices'];
    const PUT = 'PUT /api/projects/default/repo';
    const bodies = () => seen.filter((x) => x.method === 'PUT').map((x) => x.body);
    const github = { owner: 'acme', repo: 'next', branch: 'main' };
    const serve = (question: object) => { route({ [GETS[0]]: org(), [GETS[1]]: CHOICES }); let n = 0; routes[PUT] = () => ({ json: n++ ? DONE : { ok: false, project: 'default', stored: 'organization', question } }); };

    it('the server\'s question, no: nothing more is sent; yes: the same request with the answer, then the new line', async () => {
      serve(COPY);
      let t = await run(['project', 'default', 'connect', 'github'], [...GETS, PUT], { code: 1, answers: ['2', 'n'] });
      expect(t.stdout).toContain('acme/agents stays on GitHub as it is, with its history.');
      expect(t.stdout).toContain('Not changed');
      expect(bodies()).toEqual([{ github, move: true }]);
      seen = []; serve(COPY);
      t = await run(['project', 'default', 'connect', 'github', 'acme/next'], [...GETS, PUT, PUT], { answers: ['y'] });
      expect(bodies()).toEqual([{ github, move: true }, { github, confirm: 'copy', move: true }]);
      expect(t.stdout).toContain('Repository changed. 42 files were copied from acme/agents, which stays on GitHub unchanged.');
      expect(t.stdout).toContain('Connected to GitHub · acme/next@main');
    });

    it('the last commit, short, after the repository; the organization\'s line and a project\'s own', async () => {
      const lastCommit = { sha: '3f2a91c0b7d64e5f8a9012345678901234567890', url: 'https://github.com/acme/agents/commit/3f2a91c0b7d64e5f8a9012345678901234567890' };
      const o = org(); o.organization.repository = { ...o.organization.repository, lastCommit } as typeof o.organization.repository;
      route({ [GETS[0]]: o, 'GET /api/projects/sales/repo': { ...OWN, line: { ...OWN.line, repository: { ...OWN.line.repository, lastCommit: { ...lastCommit, sha: 'ab12cd34ef' } } } } });
      expect((await run(['project', 'default', 'repo'], [GETS[0]])).stdout).toMatch(/Organization +Connected to GitHub · acme\/agents@main · 3f2a91c · Your agent files/);
      expect((await run(['project', 'sales', 'repo'], [GETS[0], 'GET /api/projects/sales/repo'])).stdout).toContain('acme/sales@main · ab12cd3\n');
    });

    it('agent files there already: a choice, which --yes never makes', async () => {
      serve(THEIRS);
      let t = await run(['project', 'default', 'connect', 'github', 'acme/next', '--yes'], [...GETS, PUT], { code: 1, answers: [''] });
      expect(t.stdout).toContain('Use the files that are already there');
      expect(bodies()).toHaveLength(1);
      seen = []; serve(THEIRS);
      t = await run(['project', 'default', 'connect', 'github', 'acme/next', '--yes'], [...GETS, PUT, PUT], { answers: ['2'] });
      expect(bodies()[1]).toEqual({ github, confirm: 'theirs', move: true });
    });

    it('not the Owner: the console\'s refusal, nothing sent; `repo` says how to change it for the Owner only', async () => {
      route({ [GETS[0]]: org(false) });
      const t = await run(['project', 'default', 'connect', 'github', 'acme/next'], [GETS[0]], { code: 1 });
      expect(t.stderr).toContain('Change repository · needs Owner (you are Admin)');
      seen = [];
      expect((await run(['project', 'default', 'repo'], [GETS[0]])).stdout).not.toContain('aka project default connect github');
      seen = []; route({ [GETS[0]]: org() });
      const own = await run(['project', 'default', 'repo'], [GETS[0]]);
      expect(own.stdout).toContain('acme/agents@main');
      expect(own.stdout).toContain('aka project default connect github');
    });
  });

  const repo = (id: string, over: Record<string, unknown> = {}) => { const [owner, name] = id.split('/'); return { id, label: id, owner, repo: name, branch: 'main', account: owner, ...over }; };
  const WAYS = { organization: 'Acme', accounts: [{ account: 'acme' }], add: { label: 'Add a repository on GitHub', url: 'https://github.com/organizations/acme/settings/installations/1', note: 'No repository yet? Make it on GitHub first, then share it here.' }, other: { label: 'Use another GitHub organization', url: '/github/connect?project=sales', allowed: true, title: 'Use another GitHub organization' } };
  const NONE_FREE = { project: 'sales', choices: [repo('acme/agents', { inUse: 'the organization' })], github: { ...WAYS, note: 'Only acme/agents is shared.' } };

  it('connect github: nothing free → why, GitHub\'s page, the console\'s link; c lists again and names the new one', async () => {
    let n = 0;
    route({ 'GET /api/projects/sales/repo': { ...BASE, line: LINE_GH } });
    routes['GET /api/projects/sales/repo/choices'] = () => ({ json: n++ === 0 ? NONE_FREE : { ...NONE_FREE, choices: [...NONE_FREE.choices, repo('acme/sales')], github: WAYS } });
    routes['PUT /api/projects/sales/repo'] = () => ({ json: { ok: true, project: 'sales', stored: 'own', label: 'acme/sales@main' } });
    const t = await run(['project', 'sales', 'connect', 'github'], ['GET /api/projects/sales/repo', 'GET /api/projects/sales/repo/choices', 'GET /api/projects/sales/repo/choices', 'PUT /api/projects/sales/repo', 'GET /api/projects/sales/repo'], { answers: ['c', '2', 'y'] });
    for (const x of ['Only acme/agents is shared.', 'Not in the list?', 'Add a repository on GitHub: https://github.com/organizations/acme/settings/installations/1', `Use another GitHub organization: ${new URL(base).origin}/github/connect?project=sales`, 'No repository yet?', 'New in the list: acme/sales']) expect(t.stdout).toContain(x);
    expect(seen.find((x) => x.method === 'PUT')?.body).toEqual({ github: { owner: 'acme', repo: 'sales', branch: 'main' }, move: true });
  });

  it('connect github: several GitHub accounts → by account, one missing named; not an Owner: who may, no link', async () => {
    route({ 'GET /api/projects/sales/repo': { ...BASE, line: LINE_GH }, 'GET /api/projects/sales/repo/choices': { project: 'sales', choices: [repo('acme/a'), repo('labs/b')], github: { ...WAYS, accounts: [{ account: 'acme' }, { account: 'labs' }, { account: 'old', problem: 'GitHub no longer gives access to old.' }], other: { ...WAYS.other, allowed: false, title: 'Use another GitHub organization · needs Owner (you are Developer)' } } } });
    const t = await run(['project', 'sales', 'connect', 'github'], ['GET /api/projects/sales/repo', 'GET /api/projects/sales/repo/choices'], { code: 1, answers: ['2', 'n'] });
    expect(t.stdout).toMatch(/Repositories\n +acme\n +1 +acme\/a @main\n +labs\n +2 +labs\/b @main\n/);
    expect(t.stdout).toContain('GitHub no longer gives access to old.');
    expect(t.stdout).toContain('Use another GitHub organization · needs Owner (you are Developer)');
    expect(t.stdout).not.toContain('/github/connect');
    expect(t.stdout).not.toContain('No repository yet?');
  });

  it('connect github --json without a repository: the server\'s list, nothing asked or sent', async () => {
    route({ 'GET /api/projects/sales/repo': { ...BASE, line: LINE_GH }, 'GET /api/projects/sales/repo/choices': NONE_FREE });
    signIn();
    expect(await runJson(['project', 'sales', 'connect', 'github'])).toEqual(NONE_FREE);
    expect(seen.some((x) => x.method !== 'GET')).toBe(false);
  });

  it('repo: GitHub took the repository away → the server\'s sentence and the Owner\'s link', async () => {
    route({ 'GET /api/projects/sales/repo': { ...OWN, line: { ...OWN.line, problem: 'GitHub no longer gives access to acme/sales.', other: WAYS.other } } });
    const t = await run(['project', 'sales', 'repo'], ['GET /api/projects/sales/repo']);
    expect(t.stdout).toContain('GitHub no longer gives access to acme/sales.');
    expect(t.stdout).toContain('/github/connect?project=sales');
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
    expect(t.stdout).toContain('aka agent hours-bot edit');
    expect(t.stdout).toContain('aka files save agents/hours-bot.md --file <local>');
    expect(await runJson(['files', 'show', 'agents/hours-bot.md'])).toEqual(FILE);
    // a Viewer: no Save hint; a form's file says so; a file with no text view: the console's words
    seen = [];
    route({ 'GET /api/files/.mcp.json': { path: '.mcp.json', content: '{}', mtime: FILE.mtime, view: VIEW('.mcp.json', { lang: 'JSON', editInChat: null, form: { label: 'MCP', to: '/settings/mcp' }, save: { offered: true, allowed: false, title: 'Save · needs write on Repository (you are Viewer)', message: 'Edited in file view' } }) } });
    const m = await run(['files', 'show', '.mcp.json'], ['GET /api/files/.mcp.json']);
    expect(m.stdout).toContain('This file is managed as a form: MCP');
    expect(m.stdout).not.toContain('aka files save');
    expect(m.stdout).not.toContain('Edit in chat');
    // S2-93 (step 2-13): a Viewer on an agent's file is not offered Edit in chat (the console fades it)
    seen = [];
    route({ 'GET /api/files/agents/hours-bot.md': { ...FILE, view: VIEW('agents/hours-bot.md', { save: { offered: true, allowed: false, title: 'Save · needs write on Agents (you are Viewer)', message: 'Edited in file view' } }) } });
    const v = await run(['files', 'show', 'agents/hours-bot.md'], ['GET /api/files/agents/hours-bot.md']);
    expect(v.stdout).not.toContain('Edit in chat');
    expect(v.stdout).not.toContain('aka agent hours-bot edit');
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
  it('save --json: only the JSON (no change preview before it), also when nothing changed', async () => {
    const saved = { path: 'agents/hours-bot.md', mtime: FILE.mtime, diagnostics: [] };
    route({ 'GET /api/files/agents/hours-bot.md': FILE, 'PUT /api/files/agents/hours-bot.md': saved });
    const f = path.join(home, 'bot.md'); writeFileSync(f, FILE.content.replace('Say hi.', 'Say hello.'));
    const j = await run(['files', 'save', 'agents/hours-bot.md', '--file', f, '--yes', '--json'], ['GET /api/files/agents/hours-bot.md', 'PUT /api/files/agents/hours-bot.md']);
    expect(JSON.parse(j.stdout)).toEqual(saved);
    expect(j.stdout).not.toContain('Say hello.');
    seen = [];
    writeFileSync(f, FILE.content);
    const same = await run(['files', 'save', 'agents/hours-bot.md', '--file', f, '--yes', '--json'], ['GET /api/files/agents/hours-bot.md']);
    expect(JSON.parse(same.stdout)).toEqual({ path: 'agents/hours-bot.md', changed: false });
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
    for (const u of ['aka files [path] [--json]', 'aka files show <path> [--json]', 'aka files history <path> [--json]', 'aka files save <path> --file <local> [--new] [--yes] [--json]', 'aka files delete <path> [--yes]']) expect(h.stdout).toContain(u);
    expect(HELP_GROUPS.find((g) => g.title === 'Repository')?.items.map(([n]) => n)).toEqual(['files', 'files show', 'files view', 'files history', 'files save', 'files delete']);
    expect(h.stdout).toContain('aka files view <path> [--path <file in a zip>] [--open] [--json]');
  });

  // The Repository's Viewer in the terminal: the same answer and the same printing as `aka conversation <id> files view`
  const inDir = async (argv: string[], code = 0) => { signIn(); const t = Object.assign(io(), { cwd: home }); const c = await main(argv, t); expect(c, t.stderr).toBe(code); return t; };
  const A = (o: Record<string, unknown>) => ({ name: 'x', link: '/api/files/x?preview=content&r=code', note: '', type: 'text/plain', renderer: 'code', mode: 'as-is', size: 8, download: '/api/files/x?preview=content&r=download', ...o });
  it('files view: a PDF saved to ./out/ from its link; a page printed; a tree with how to view one; the reason and Download when nothing fits; --json', async () => {
    route({ 'GET /api/files/files/a/report.pdf': A({ name: 'files/a/report.pdf', kind: 'pdf', type: 'application/pdf', renderer: 'pdf', note: 'A PDF', size: 8, link: '/api/files/files/a/report.pdf?preview=content&r=pdf' }) });
    let t = await inDir(['files', 'view', 'files/a/report.pdf']);
    expect(seen.map((s) => `${s.method} ${s.path}${s.query}`)).toEqual(['GET /api/files/files/a/report.pdf?preview=1', 'GET /api/files/files/a/report.pdf?preview=content&r=pdf']);
    expect(t.stdout).toContain('files/a/report.pdf  PDF · application/pdf · 8 B');
    expect(t.stdout).toContain('Saved to out/report.pdf');
    seen = [];
    route({ 'GET /api/files/docs/a.md': A({ name: 'docs/a.md', kind: 'markdown', type: 'text/markdown', renderer: 'markdown', note: 'Markdown, shown as a page', link: '/api/files/docs/a.md?preview=content&r=markdown' }) });
    t = await inDir(['files', 'view', 'docs/a.md']);
    expect(t.stdout).toContain('Markdown, shown as a page');
    route({ 'GET /api/files/files/code.zip': A({ name: 'files/code.zip', kind: 'tree', type: 'application/zip', entries: [{ name: 'src/', size: 0, dir: true }, { name: 'src/a.py', size: 3, dir: false, view: '…' }] }) });
    t = await inDir(['files', 'view', 'files/code.zip']);
    expect(t.stdout).toContain('src/a.py');
    expect(t.stdout).toContain('View one: aka files view files/code.zip --path <file>');
    route({ 'GET /api/files/files/blob.bin': A({ name: 'files/blob.bin', kind: 'download', type: 'application/octet-stream', renderer: 'download', note: 'No preview for this kind of file (application/octet-stream, 6 bytes). Download it to open it.', link: '/api/files/files/blob.bin?preview=content&r=download', download: '/api/files/files/blob.bin?preview=content&r=download', skipped: [{ renderer: 'docx-html', why: 'your gateway needs an update for converted previews' }] }) });
    t = await inDir(['files', 'view', 'files/blob.bin']);
    expect(t.stdout).toContain('No preview for this kind of file');
    expect(t.stdout).toContain('(docx-html: your gateway needs an update for converted previews)');
    expect(t.stdout).toContain('Saved to out/blob.bin');
    t = await inDir(['files', 'view', 'files/a/report.pdf', '--json']);
    expect(JSON.parse(t.stdout)).toMatchObject({ kind: 'pdf', link: '/api/files/files/a/report.pdf?preview=content&r=pdf' });
    // a file inside a zip: --path, as for a conversation's file
    seen = [];
    route({ 'GET /api/files/files/code.zip': A({ name: 'src/a.py', kind: 'text', note: 'Python code', link: '/api/files/files/code.zip?preview=content&entry=src%2Fa.py&r=code' }) });
    t = await inDir(['files', 'view', 'files/code.zip', '--path', 'src/a.py']);
    expect(seen[0].query).toBe('?preview=1&entry=src%2Fa.py');
    seen = [];
    await run(['files', 'view'], [], { code: 2 });
  });
  it('files show: a file with no text view says how to view it (the console shows it in its Viewer)', async () => {
    route({ 'GET /api/files/files/x/chart.png': { path: 'files/x/chart.png', mtime: FILE.mtime, view: VIEW('files/x/chart.png', { binary: true, noTextView: '[file] chart.png · no text view; open it from its conversation', editInChat: null, save: { offered: false, allowed: true, title: 'Save', message: 'Edited in file view' } }) } });
    const b = await run(['files', 'show', 'files/x/chart.png'], ['GET /api/files/files/x/chart.png']);
    expect(b.stdout).toContain('View it: aka files view files/x/chart.png');
  });
});

describe('2-4: aka copies, as the console\'s CopyLine and See changes (SharedCopies)', () => {
  const COPY = { project: 'alpha', kind: 'tool', name: 'heartbeat', path: 'tools/heartbeat', origin: { from: 'github:acme/org@main', path: 'tools/heartbeat', commit: '3f2a9c0d1e', short: '3f2a9c0', copied: '2026-12-02T00:00:00.000Z' }, edited: true, behind: true, orgGone: false, orgCommit: 'aaaa' };
  it('aka copies: the rows with the CopyLine\'s words; --agent names the agent; --json is the answer', async () => {
    route({ 'GET /api/shared': { project: 'alpha', copies: [COPY] } });
    const t = await run(['copies'], ['GET /api/shared']);
    expect(t.stdout).toContain('Project alpha');
    expect(t.stdout).toContain('tool heartbeat');
    expect(t.stdout).toContain('Copied from org · commit 3f2a9c0 · edited in this project · Update available');
    seen = [];
    await run(['copies', '--agent', 'a1'], ['GET /api/shared']);
    expect(seen[0].query).toBe('?agent=a1');
    expect(await runJson(['copies'])).toEqual({ project: 'alpha', copies: [COPY] });
  });
  it('copy, changes, take (with the conflicts\' choices) and keep call the console\'s routes; usage mistakes exit 2', async () => {
    let sent: unknown;
    route({
      'POST /api/shared/tool/heartbeat/copy': { ok: true, copied: true, commit: null, copy: { ...COPY, edited: false, behind: false } },
      'GET /api/shared/tool/heartbeat/changes': { project: 'alpha', kind: 'tool', name: 'heartbeat', path: 'tools/heartbeat', mode: 'three-way', conflicts: 1, unresolved: 1, files: [{ path: 'tools/heartbeat/TOOL.md', status: 'conflict', conflicts: 1, lines: [{ kind: 'same', text: 'a\n' }, { kind: 'conflict-project', text: 'mine\n', conflict: 0 }, { kind: 'conflict-org', text: 'theirs\n', conflict: 0 }] }] },
      'POST /api/shared/tool/heartbeat/keep': { ok: true, commit: null, copy: { ...COPY, behind: false } },
    });
    routes['POST /api/shared/tool/heartbeat/take'] = (b) => { sent = b; return { json: { ok: true, commit: null, copy: { ...COPY, behind: false } } }; };
    expect((await run(['copies', 'copy', 'tool', 'heartbeat'], ['POST /api/shared/tool/heartbeat/copy'])).stdout).toContain('Copied tool heartbeat into this project');
    seen = [];
    const ch = await run(['copies', 'changes', 'tool', 'heartbeat'], ['GET /api/shared/tool/heartbeat/changes']);
    expect(ch.stdout).toContain('three-way · 1 conflict');
    expect(ch.stdout).toContain('< mine');
    expect(ch.stdout).toContain('> theirs');
    seen = [];
    expect((await run(['copies', 'take', 'tool', 'heartbeat', '--resolve', 'tools/heartbeat/TOOL.md#0=org'], ['POST /api/shared/tool/heartbeat/take'])).stdout).toContain('Took the organization\'s update of tool heartbeat');
    expect(sent).toEqual({ resolutions: { 'tools/heartbeat/TOOL.md': { 0: 'org' } } });
    seen = [];
    expect((await run(['copies', 'keep', 'tool', 'heartbeat'], ['POST /api/shared/tool/heartbeat/keep'])).stdout).toContain('Kept this project\'s tool heartbeat');
    for (const argv of [['copies', 'copy'], ['copies', 'copy', 'widget', 'x'], ['copies', 'nope', 'tool', 'x'], ['copies', 'take', 'tool', 'x', '--resolve', 'bad']]) { seen = []; await run(argv, [], { code: 2 }); }
  });
});

describe('capability 15: aka teams, as Project team › Hand-off teams', () => {
  const BILLING = { id: 'billing', name: 'Billing', members: ['jo@acme.test'], channels: ['chat', 'email'], email: 'billing@acme.test', hours: 'Mon-Fri 09:00-17:00', pick: 'queue' };
  const NURSES = { id: 'nurses', name: 'On-call nurses', members: ['priya@acme.test', 'marco@acme.test'], channels: ['chat'], pick: 'round-robin' };
  const VIEW = { teams: [BILLING, NURSES], members: [], yaml: 'teams: {}\n', diagnostics: [], scope: 'organization', file: 'teams.yaml', usedBy: { billing: ['hours-bot'] }, removeQuestions: { billing: 'Remove the team Billing? Agents that hand off to it will land in the unassigned queue.', nurses: 'Remove the team On-call nurses? Agents that hand off to it will land in the unassigned queue.' } };
  const LIST = 'GET /api/teams';
  it('aka teams: the cards (name, pick, hours, id, members, channels, agents handing off); --json is the answer; none yet', async () => {
    route({ [LIST]: VIEW });
    const t = await run(['teams'], [LIST]);
    expect(seen[0].query).toBe('?scope=project&view=1');
    expect(t.stdout).toContain('Billing  queue · Mon-Fri 09:00-17:00');
    expect(t.stdout).toContain('Team billing · in teams.yaml');
    expect(t.stdout).toContain('1 member · jo@acme.test');
    expect(t.stdout).toContain('Receives hand-offs on Inbox, Email · billing@acme.test');
    expect(t.stdout).toContain('Agents handing off here · hours-bot');
    expect(t.stdout).toContain('On-call nurses  round-robin · any time');
    expect(t.stdout).toContain('Agents handing off here · none yet');
    expect(await runJson(['teams'])).toEqual(VIEW);
    route({ [LIST]: { ...VIEW, teams: [], usedBy: {}, removeQuestions: {} } });
    seen = [];
    const e = await run(['teams'], [LIST]);
    expect(e.stdout).toContain('No hand-off teams yet. A team receives the conversations an agent hands off, in its Inbox queue or by email.');
  });
  it('aka teams add: New team (the id as typed, the form\'s defaults) or Edit team (the team\'s values, the flags change only what they name)', async () => {
    let sent: unknown; let url = '';
    route({ [LIST]: VIEW });
    routes['PUT /api/teams/Front%20Desk'] = (b, u) => { sent = b; url = u.search; return { json: { ok: true, teams: [], diagnostics: [{ level: 'warning', message: 'teams.yaml: team "front-desk": member "bob" is not an email; skipped' }], team: { id: 'front-desk', name: 'Front desk' }, message: 'Saved team Front desk' } }; };
    let t = await run(['teams', 'add', 'Front Desk', '--name', 'Front desk', '--members', 'ann@acme.test, bob'], [LIST, 'PUT /api/teams/Front%20Desk']);
    expect(url).toBe('?scope=project');
    expect(sent).toEqual({ team: { name: 'Front desk', members: ['ann@acme.test', 'bob'], channels: ['chat'], pick: 'queue' }, new: true });
    expect(t.stdout).toContain('✓ Saved team Front desk');
    expect(t.stdout).toContain('teams.yaml: team "front-desk": member "bob" is not an email; skipped');
    seen = [];
    routes['PUT /api/teams/billing'] = (b) => { sent = b; return { json: { ok: true, teams: [], diagnostics: [], team: { id: 'billing', name: 'Billing' }, message: 'Saved team Billing' } }; };
    t = await run(['teams', 'add', 'billing', '--hours', 'Mon-Sun 08:00-20:00', '--channels', 'inbox', '--pick', 'round-robin'], [LIST, 'PUT /api/teams/billing']);
    expect(sent).toEqual({ team: { name: 'Billing', members: ['jo@acme.test'], channels: ['chat'], email: 'billing@acme.test', hours: 'Mon-Sun 08:00-20:00', pick: 'round-robin' } });
    expect(t.stdout).toContain('✓ Saved team Billing');
    expect(await main(['teams', 'add', 'x', '--pick', 'nobody'], io())).toBe(2);
    expect(await main(['teams', 'add'], io())).toBe(2);
  });
  it('aka teams add: the server\'s check text, its 422 diagnostics, and a refusal are printed as the console\'s notes (exit 1)', async () => {
    route({ [LIST]: VIEW });
    routes['PUT /api/teams/mail'] = () => ({ status: 422, json: { error: 'Email delivery needs a team email address' } });
    let t = await run(['teams', 'add', 'mail', '--members', 'a@acme.test', '--channels', 'chat,email'], [LIST, 'PUT /api/teams/mail'], { code: 1 });
    expect(t.stderr).toContain('✗ Email delivery needs a team email address');
    seen = [];
    routes['PUT /api/teams/empty'] = () => ({ status: 422, json: { error: 'teams.yaml has errors', diagnostics: [{ level: 'error', message: 'teams.yaml: team "empty" needs members: a list of emails' }] } });
    t = await run(['teams', 'add', 'empty'], [LIST, 'PUT /api/teams/empty'], { code: 1 });
    expect(t.stderr).toContain('✗ teams.yaml has errors');
    expect(t.stderr).toContain('teams.yaml: team "empty" needs members: a list of emails');
    seen = [];
    routes['PUT /api/teams/x'] = () => ({ status: 403, json: { error: 'forbidden', need: 'team.write', message: 'New team · needs write on Team (you are Viewer)' } });
    t = await run(['teams', 'add', 'x', '--members', 'a@acme.test'], [LIST, 'PUT /api/teams/x'], { code: 1 });
    expect(t.stderr).toContain('New team · needs write on Team (you are Viewer)');
  });
  it('aka teams remove: the console\'s question (y/N), --yes; a team the file does not have: the server\'s answer', async () => {
    route({ [LIST]: VIEW, 'DELETE /api/teams/billing': { ok: true, teams: [NURSES], diagnostics: [], team: { id: 'billing', name: 'Billing' }, message: 'Removed team Billing' } });
    let t = await run(['teams', 'remove', 'billing'], [LIST], { code: 1, answers: ['n'] });
    expect(t.stdout).toContain('Not removed.');
    seen = [];
    t = await run(['teams', 'remove', 'billing'], [LIST, 'DELETE /api/teams/billing'], { answers: ['y'] });
    expect(seen[1].query).toBe('?scope=project');
    expect(t.stdout).toContain('✓ Removed team Billing');
    seen = [];
    await run(['teams', 'remove', 'billing', '--yes'], [LIST, 'DELETE /api/teams/billing']);
    seen = [];
    routes['DELETE /api/teams/ghost'] = () => ({ status: 404, json: { error: 'No team called "ghost"' } });
    t = await run(['teams', 'remove', 'ghost'], [LIST, 'DELETE /api/teams/ghost'], { code: 1 });
    expect(t.stderr).toContain('No team called "ghost"');
    expect(await main(['teams', 'remove'], io())).toBe(2);
  });
  it('a Viewer (the server\'s `can`): add and remove refuse with the console\'s title before asking, nothing sent, exit 1', async () => {
    const no = (label: string) => ({ allowed: false, title: `${label} · needs write on Team (you are Viewer)` });
    route({ [LIST]: { ...VIEW, can: { newTeam: no('New team'), editTeam: no('Edit team'), removeTeam: no('Remove'), need: { area: 'team', op: 'write' } } } });
    let t = await run(['teams', 'remove', 'billing'], [LIST], { code: 1, answers: ['y'] });
    expect(t.stderr).toContain('✗ Remove · needs write on Team (you are Viewer)');
    expect(t.stdout).not.toContain('[y/N]');
    seen = [];
    t = await run(['teams', 'remove', 'billing', '--yes'], [LIST], { code: 1 });
    expect(t.stderr).toContain('Remove · needs write on Team (you are Viewer)');
    seen = [];
    t = await run(['teams', 'add', 'billing', '--hours', 'x'], [LIST], { code: 1 });
    expect(t.stderr).toContain('✗ Edit team · needs write on Team (you are Viewer)');
    seen = [];
    t = await run(['teams', 'add', 'new-one', '--members', 'a@acme.test'], [LIST], { code: 1 });
    expect(t.stderr).toContain('✗ New team · needs write on Team (you are Viewer)');
  });
  it('TP10: --members-from and `members <id> from` send membersFrom on the team route (the same Save); off sends null; a malformed group is refused before sending', async () => {
    const G = '99999999-8888-7777-6666-555555555555';
    let sent: Record<string, unknown> = {};
    route({ [LIST]: { ...VIEW, teams: [BILLING, { ...NURSES, membersFrom: `entra:${G}` }] } });
    routes['PUT /api/teams/approvers'] = (b) => { sent = b as Record<string, unknown>; return { json: { ok: true, teams: [], diagnostics: [], team: { id: 'approvers', name: 'approvers', membersFrom: `entra:${G}` }, message: 'Saved team approvers' } }; };
    let t = await run(['teams', 'add', 'approvers', '--members-from', `entra:${G}`], [LIST, 'PUT /api/teams/approvers']);
    expect(sent).toEqual({ team: { name: '', members: [], channels: ['chat'], pick: 'queue', membersFrom: `entra:${G}` }, new: true });
    expect(t.stdout).toContain('✓ Saved team approvers');
    expect(t.stdout).toContain(`Team approvers takes its members from entra:${G}; they fill at the next sync (every 15 minutes, or aka teams sync)`);
    // an existing team: set with `members <id> from`, its other values as they are
    seen = [];
    routes['PUT /api/teams/billing'] = (b) => { sent = b as Record<string, unknown>; return { json: { ok: true, teams: [], diagnostics: [], team: { id: 'billing', name: 'Billing', membersFrom: `entra:${G}` }, message: 'Saved team Billing' } }; };
    t = await run(['teams', 'members', 'billing', 'from', `entra:${G}`], [LIST, 'PUT /api/teams/billing']);
    expect(seen[1].query).toBe('?scope=project');
    expect(sent).toEqual({ team: { name: 'Billing', members: ['jo@acme.test'], channels: ['chat', 'email'], email: 'billing@acme.test', hours: 'Mon-Fri 09:00-17:00', pick: 'queue', membersFrom: `entra:${G}` } });
    expect(t.stdout).toContain(`Team billing takes its members from entra:${G}`);
    // cleared: null, the members it has become typed ones
    seen = [];
    routes['PUT /api/teams/nurses'] = (b) => { sent = b as Record<string, unknown>; return { json: { ok: true, teams: [], diagnostics: [], team: { id: 'nurses', name: 'On-call nurses' }, message: 'Saved team On-call nurses' } }; };
    t = await run(['teams', 'members', 'nurses', 'from', 'off'], [LIST, 'PUT /api/teams/nurses']);
    expect((sent.team as Record<string, unknown>).membersFrom).toBeNull();
    expect((sent.team as Record<string, unknown>).members).toEqual(['priya@acme.test', 'marco@acme.test']);
    expect(t.stdout).toContain('Team nurses no longer takes its members from a directory group; its members are typed emails again');
    seen = [];
    await run(['teams', 'add', 'nurses', '--members-from', 'off'], [LIST, 'PUT /api/teams/nurses']);
    expect((sent.team as Record<string, unknown>).membersFrom).toBeNull();
    // the cards say where the members come from
    seen = [];
    expect((await run(['teams'], [LIST])).stdout).toContain(`· from entra:${G}`);
    // refused before sending: a malformed group, --members with a group, a team the file doesn't have
    seen = [];
    for (const argv of [['teams', 'add', 'x', '--members-from', 'just-a-name'], ['teams', 'members', 'billing', 'from', 'nope'], ['teams', 'add', 'x', '--members', 'a@acme.test', '--members-from', `entra:${G}`]]) {
      signIn(); const o = io(); expect(await main(argv, o), argv.join(' ')).toBe(2);
      expect(o.stderr).toMatch(/--members-from is <directory>:<group id>|leave out --members/);
    }
    expect(seen).toEqual([]);
    t = await run(['teams', 'members', 'ghost', 'from', `entra:${G}`], [LIST], { code: 1 });
    expect(t.stderr).toContain('No team called "ghost"');
  });
  it('help lists teams under Team; signed out it says so and calls nothing', async () => {
    const h = io(); expect(await main(['help', 'teams'], h)).toBe(0);
    for (const u of ['aka teams [--json]', 'aka teams add <id>', 'aka teams remove <id> [--yes]']) expect(h.stdout).toContain(u);
    for (const argv of [['teams'], ['teams', 'add', 'x'], ['teams', 'remove', 'x']]) { const s = io(); expect(await main(argv, s), argv.join(' ')).toBe(2); expect(s.stderr).toContain('aka login'); }
    expect(seen).toHaveLength(0);
  });
});

describe('G5: aka teams notify and aka teams bot (Microsoft Teams)', () => {
  const BILLING = { id: 'billing', name: 'Billing', members: ['jo@acme.test'], channels: ['chat'], pick: 'queue' };
  const VIEW = { teams: [BILLING], members: [], yaml: 'teams: {}\n', diagnostics: [], scope: 'organization', file: 'teams.yaml' };
  const NOTIFY = { team: 'billing', channels: { teams: { name: 'Microsoft Teams', settings: { webhook: { label: 'Teams Workflows webhook address', set: false } } } } };
  const HOOK = 'https://prod-1.westus.logic.azure.test/workflows/abc?sig=secret';
  it('notify: shows whether each setting is set; a webhook is saved write-only and teams is added to the team; off removes both', async () => {
    route({ 'GET /api/teams/billing/notify': NOTIFY, 'GET /api/teams': VIEW });
    let t = await run(['teams', 'notify', 'billing'], ['GET /api/teams/billing/notify']);
    expect(t.stdout).toContain('Microsoft Teams (teams) · Teams Workflows webhook address · not set');
    let put: unknown; let team: unknown;
    routes['PUT /api/teams/billing/notify/teams'] = (b) => { put = b; return { json: { team: 'billing', channel: 'teams', saved: ['webhook'] } }; };
    routes['PUT /api/teams/billing'] = (b) => { team = b; return { json: { ok: true, teams: [], diagnostics: [], team: { id: 'billing', name: 'Billing' }, message: 'Saved team Billing' } }; };
    seen = [];
    t = await run(['teams', 'notify', 'billing', 'teams', HOOK], ['GET /api/teams/billing/notify', 'GET /api/teams', 'PUT /api/teams/billing/notify/teams', 'PUT /api/teams/billing']);
    expect(put).toEqual({ settings: { webhook: HOOK } });
    expect(team).toEqual({ team: { name: 'Billing', members: ['jo@acme.test'], channels: ['chat', 'teams'], pick: 'queue' } });
    expect(t.stdout).toContain('✓ Billing receives hand-offs on Microsoft Teams');
    expect(t.stdout).not.toContain(HOOK);
    // without the address it is asked
    seen = [];
    route({ 'GET /api/teams': { ...VIEW, teams: [{ ...BILLING, channels: ['chat', 'teams'] }] } });
    await run(['teams', 'notify', 'billing', 'teams'], ['GET /api/teams/billing/notify', 'GET /api/teams', 'PUT /api/teams/billing/notify/teams'], { answers: [HOOK] });
    expect(put).toEqual({ settings: { webhook: HOOK } });
    seen = [];
    routes['DELETE /api/teams/billing/notify/teams'] = () => ({ json: { team: 'billing', channel: 'teams', removed: true } });
    t = await run(['teams', 'notify', 'billing', 'teams', 'off'], ['GET /api/teams/billing/notify', 'GET /api/teams', 'DELETE /api/teams/billing/notify/teams', 'PUT /api/teams/billing']);
    expect(team).toEqual({ team: { name: 'Billing', members: ['jo@acme.test'], channels: ['chat'], pick: 'queue' } });
    expect(t.stdout).toContain('Billing no longer receives hand-offs on Microsoft Teams');
    seen = [];
    routes['PUT /api/teams/billing/notify/teams'] = () => ({ status: 400, json: { error: 'Teams webhook address must be an https address' } });
    t = await run(['teams', 'notify', 'billing', 'teams', 'http://x.test/'], ['GET /api/teams/billing/notify', 'GET /api/teams', 'PUT /api/teams/billing/notify/teams'], { code: 1 });
    expect(t.stderr).toContain('Teams webhook address must be an https address');
    seen = [];
    await run(['teams', 'notify'], [], { code: 2 });
    await run(['teams', 'notify', 'billing', 'pager', 'x'], ['GET /api/teams/billing/notify'], { code: 2 });
  });
  it('bot: show, set (the password asked, never an argument or printed), remove (asks first)', async () => {
    route({ 'GET /api/channels/teams': { kind: 'teams', connected: false, detail: 'messaging endpoint https://aka.test/api/channels/teams/receive' } });
    let t = await run(['teams', 'bot'], ['GET /api/channels/teams']);
    expect(t.stdout).toContain('Microsoft Teams bot not set');
    expect(t.stdout).toContain('messaging endpoint https://aka.test/api/channels/teams/receive');
    let sent: unknown;
    routes['POST /api/channels/teams/connect'] = (b) => { sent = b; return { json: { kind: 'teams', connected: true, account: '00000000-0000-0000-0000-000000000001' } }; };
    seen = [];
    t = await run(['teams', 'bot', 'set', '--app-id', '00000000-0000-0000-0000-000000000001', '--tenant', '11111111-1111-1111-1111-111111111111'], ['POST /api/channels/teams/connect'], { answers: ['s3cret-pw'] });
    expect(sent).toEqual({ settings: { app_id: '00000000-0000-0000-0000-000000000001', app_password: 's3cret-pw', tenant: '11111111-1111-1111-1111-111111111111' } });
    expect(t.stdout).toContain('Microsoft Teams bot connected');
    expect(t.stdout).not.toContain('s3cret-pw');
    seen = [];
    await run(['teams', 'bot', 'set', '--app-id', 'x'], [], { code: 1, answers: [''] });
    seen = [];
    await run(['teams', 'bot', 'set'], [], { code: 2 });
    routes['DELETE /api/channels/teams'] = () => ({ json: { kind: 'teams', connected: false } });
    seen = [];
    t = await run(['teams', 'bot', 'remove'], [], { code: 1, answers: ['n'] });
    expect(t.stdout).toContain('Not removed.');
    seen = [];
    expect((await run(['teams', 'bot', 'remove', '--yes'], ['DELETE /api/channels/teams'])).stdout).toContain('Microsoft Teams bot removed');
  });
});

describe('2-1a: aka agent-types and aka engine settings (AgentTypes, EngineSettings; read-only as the console)', () => {
  const TYPES = {
    types: [
      { type: 'support', title: 'Prompt', summary: 'The standard agent.', requires: '1 step · memory & data asked', status: '', projectType: 'prompt', source: 'shipped' },
      { type: 'sales', title: 'Sales', summary: 'On hold.', requires: '1 or more steps', status: 'on hold', projectType: null, source: 'shipped' },
      { type: 'workflow', title: 'Workflow', summary: 'Several steps; approvals only when asked for.', requires: '2 or more steps · approvals only when asked for', status: '', projectType: 'workflow', source: 'shipped' },
    ],
    problems: [{ path: 'agent-types/bad.md', message: 'an agent type file starts with front matter between --- lines' }],
  };
  const WORKFLOW = { ...TYPES.types[2], sections: { 'What it is': 'A multi-step agent.', 'Required parts': '- Two or more steps.', 'Default steps': '1. Collect.', 'Questions the builder must ask': '- Which step needs whose approval?' }, path: 'shipped/agent-types/workflow.md', firstAgent: true };
  const SETTINGS = {
    limits: { max_step_tool_calls: 4 }, words: { approve: '^yes' },
    orchestration: { max_workers_at_once: 4, max_workers_per_conversation: 20, worker_step_budget: 12, parallel_workers: 'on', workers_min_jobs: 4 },
    rows: [{ k: 'Max workers at once', d: 'per run row · extra workers wait their turn', v: '4' }, { k: 'Workers per conversation', d: 'across every step, including retries', v: '20' }, { k: 'Step budget per worker', d: 'steps before a worker is marked failed', v: '12' }, { k: 'Parallel workers', d: 'the builder may split a big job into workers', v: 'on' }, { k: 'Workers from', d: 'independent jobs · fewer: one agent does them in turn', v: '4' }],
    sources: { limits: 'shipped', words: 'shipped', orchestration: 'shipped' }, diagnostics: [], files: { orchestration: 'runtime.yaml' },
  };

  it('aka agent-types: every type with what it must have, on hold marked, problems shown', async () => {
    route({ 'GET /api/agent-types': TYPES });
    const t = await run(['agent-types'], ['GET /api/agent-types']);
    expect(t.stdout).toMatch(/support +Prompt +The standard agent\./);
    expect(t.stdout).toMatch(/sales +Sales +on hold · On hold\./);
    expect(t.stdout).toMatch(/workflow +Workflow +Several steps/);
    expect(t.stdout).toContain('2 or more steps · approvals only when asked for');
    expect(t.stdout).toContain('agent-types/bad.md: an agent type file starts with front matter');
    expect(await runJson(['agent-types'])).toEqual(TYPES);
  });

  it('aka agent-types <type>: what it is, what it must have, default steps, what the builder asks; an unknown type is the server\'s refusal', async () => {
    route({ 'GET /api/agent-types/workflow': WORKFLOW });
    const t = await run(['agent-types', 'workflow'], ['GET /api/agent-types/workflow']);
    for (const s of ['Several steps; approvals only when asked for.', 'Must have', 'What it is', 'A multi-step agent.', 'Questions the builder must ask', '- Which step needs whose approval?']) expect(t.stdout).toContain(s);
    seen = [];
    routes['GET /api/agent-types/nope'] = () => ({ status: 404, json: { error: 'no such agent type' } });
    const o = io(); expect(await main(['agent-types', 'nope'], o)).toBe(1);
    expect(o.stderr).toContain('no such agent type');
    const u = io(); expect(await main(['agent-types', 'a', 'b'], u)).toBe(2);
  });

  it('aka engine settings: Settings › Orchestration\'s rows in its order and words (two new), and its cost line', async () => {
    route({ 'GET /api/engine-settings': SETTINGS });
    const t = await run(['engine', 'settings'], ['GET /api/engine-settings']);
    expect(t.stdout).toMatch(/Max workers at once +4 +per run row · extra workers wait their turn/);
    expect(t.stdout).toMatch(/Parallel workers +on +the builder may split a big job into workers/);
    expect(t.stdout).toMatch(/Workers from +4 +independent jobs · fewer: one agent does them in turn/);
    expect(t.stdout).toContain('Cost scales with workers: 4 workers on your default model use about 4 times the tokens of one turn. Set the limits in runtime.yaml.');
    expect(await runJson(['engine', 'settings'])).toEqual(SETTINGS);
    const u = io(); expect(await main(['engine'], u)).toBe(2);
    expect(u.stderr).toContain('aka engine settings');
  });
});

describe('2-12: aka engine runtime (Settings › Engine and gateway › Agent runtime)', () => {
  const ROWS = [
    { k: 'Agent runtime', v: 'AgentKubeApp', d: 'the default · an agent file’s runtime: overrides it' },
    { k: 'AgentKubeApp', v: 'available', d: 'our engine runs every step, with any model' },
    { k: 'Claude', v: 'not available', d: 'Claude needs an Anthropic key: add one in Settings › Models and providers first.' },
  ];
  const VIEW = { available: true, setting: 'agentkubeapp', label: 'AgentKubeApp', source: 'default', runtimes: [], claude: { offered: false, reason: ROWS[2].d }, rows: ROWS, can: { set: { allowed: true, title: 'Change' } } };

  it('aka engine runtime: the console\'s rows in its words, and how to change it', async () => {
    route({ 'GET /api/engine/runtime': VIEW });
    const t = await run(['engine', 'runtime'], ['GET /api/engine/runtime']);
    expect(t.stdout).toMatch(/Agent runtime +AgentKubeApp +the default · an agent file’s runtime: overrides it/);
    expect(t.stdout).toMatch(/Claude +not available +Claude needs an Anthropic key: add one in Settings › Models and providers first\./);
    expect(t.stdout).toContain('aka engine runtime set agentkubeapp|claude to change it');
    expect(await runJson(['engine', 'runtime'])).toEqual(VIEW);
  });

  it('someone who may not change it sees the console\'s faded title; the flag off says so', async () => {
    route({ 'GET /api/engine/runtime': { ...VIEW, can: { set: { allowed: false, title: 'Agent runtime · needs Owner or Admin (you are Viewer)' } } } });
    expect((await run(['engine', 'runtime'], ['GET /api/engine/runtime'])).stdout).toContain('Agent runtime · needs Owner or Admin (you are Viewer)');
    seen = [];
    route({ 'GET /api/engine/runtime': { available: false, message: 'The agent runtime choice is not available yet: every agent runs on AgentKubeApp.', setting: 'agentkubeapp', rows: [] } });
    expect((await run(['engine', 'runtime'], ['GET /api/engine/runtime'])).stdout).toContain('The agent runtime choice is not available yet: every agent runs on AgentKubeApp.');
  });

  it('aka engine runtime set: the server\'s done line, and its refusals word for word', async () => {
    route({ 'PUT /api/engine/runtime': { ...VIEW, setting: 'claude', message: 'Agent runtime: Claude' } });
    const t = await run(['engine', 'runtime', 'set', 'claude'], ['PUT /api/engine/runtime']);
    expect(t.stdout).toContain('Agent runtime: Claude');
    for (const [status, message] of [[409, 'Claude needs an Anthropic key: add one in Settings › Models and providers first.'], [403, 'Agent runtime · needs Owner or Admin (you are Viewer)'], [409, 'The agent runtime choice is not available yet: every agent runs on AgentKubeApp.']] as const) {
      routes['PUT /api/engine/runtime'] = () => ({ status, json: { error: 'x', message } });
      const o = io(); expect(await main(['engine', 'runtime', 'set', 'claude'], o)).toBe(1);
      expect(o.stderr).toContain(message);
    }
    const u = io(); expect(await main(['engine', 'runtime', 'set'], u)).toBe(2);
    expect(u.stderr).toContain('aka engine runtime [set agentkubeapp|claude]');
    // 2-10: a refusal is the console's words alone, no "Error 409:"
    routes['PUT /api/engine/runtime'] = () => ({ status: 409, json: { error: 'x', message: 'Claude needs an Anthropic key: add one in Settings › Models and providers first.' } });
    const r = io(); expect(await main(['engine', 'runtime', 'set', 'claude'], r)).toBe(1);
    expect(r.stderr).toBe('✗ Claude needs an Anthropic key: add one in Settings › Models and providers first.\n');
  });
});

describe('step 2-10: CLI polish and parity', () => {
  const CONNECTOR = { available: true, max: 1, connectors: [{ id: 'g1', label: 'box', version: '0.1.0', state: 'online', lastSeen: null, created: '', tools: [{ name: 'send-sms' }, { name: 'lookup' }] }], placement: { default: 'hosted', tools: { 'send-sms': 'connector' } } };

  it('aka tools runs-on: each gateway tool and where it runs, as Settings › MCP › Runs on', async () => {
    route({ 'GET /api/connector': CONNECTOR });
    const t = await run(['tools', 'runs-on'], ['GET /api/connector']);
    expect(t.stdout).toMatch(/send-sms +My server/);
    expect(t.stdout).toMatch(/lookup +AgentKubeApp/);
    expect(await runJson(['tools', 'runs-on'])).toEqual({ placement: CONNECTOR.placement, tools: [{ name: 'send-sms', place: 'connector' }, { name: 'lookup', place: 'hosted' }] });
  });

  it('aka tools runs-on <tool> <place>: the console\'s PUT (the whole placement, one tool changed) and its toast words', async () => {
    route({ 'GET /api/connector': CONNECTOR, 'PUT /api/connector/placement': { ok: true, placement: { default: 'hosted', tools: { 'send-sms': 'connector', lookup: 'connector' } } } });
    const t = await run(['tools', 'runs-on', 'lookup', 'my-server'], ['GET /api/connector', 'PUT /api/connector/placement']);
    expect(seen[1].body).toEqual({ default: 'hosted', tools: { 'send-sms': 'connector', lookup: 'connector' } });
    expect(t.stdout).toContain('✓ lookup runs on your gateway');
    seen = [];
    const same = await run(['tools', 'runs-on', 'send-sms', 'my-server'], ['GET /api/connector']);
    expect(same.stdout).toContain('send-sms already runs on your gateway.');
    // who may not: the server's refusal, the console's faded title, alone
    seen = [];
    routes['PUT /api/connector/placement'] = () => ({ status: 403, json: { error: 'Runs on · needs write on Deploy (you are Viewer)' } });
    const v = await run(['tools', 'runs-on', 'lookup', 'my-server'], ['GET /api/connector', 'PUT /api/connector/placement'], { code: 1 });
    expect(v.stderr).toBe('✗ Runs on · needs write on Deploy (you are Viewer)\n');
    const u = io(); expect(await main(['tools', 'runs-on', 'lookup', 'moon'], u)).toBe(2);
    expect(u.stderr).toContain('agentkubeapp or my-server');
  });

  it('aka tools runs-on with no gateway paired: every tool runs on AgentKubeApp', async () => {
    route({ 'GET /api/connector': { available: true, max: 1, connectors: [] } });
    const t = await run(['tools', 'runs-on'], ['GET /api/connector'], { code: 1 });
    expect(t.stderr).toContain('No gateway paired yet');
  });

  it('aka agent <name> knowledge test: Agent › Knowledge › Test a question, over the agent\'s own sources', async () => {
    route({
      'GET /api/agents': AGENTS,
      'GET /api/agents/hours-bot/knowledge': { agent: 'hours-bot', sources: [{ id: 'hr', name: 'HR', sub: '', chunks: '' }, { id: 'gone', name: 'gone', sub: '', chunks: '', missing: true }], available: [], attach: { allowed: true, title: '' }, detach: { allowed: true, title: '' } },
      'POST /api/knowledge/test': { passages: [{ source: 'hr', path: 'leave.md', text: 'x', score: 0.5 }] },
    });
    const t = await run(['agent', 'hours-bot', 'knowledge', 'test', 'how', 'much', 'leave'], ['GET /api/agents', 'GET /api/agents/hours-bot/knowledge', 'POST /api/knowledge/test']);
    expect(seen[2].body).toEqual({ query: 'how much leave', sources: ['hr'] });
    expect(t.stdout).toContain('1 passage');
  });

  it('S2-117: aka config project with no slug shows the current project', async () => {
    updateConfig({ project: 'cli-b' }, home);
    const t = io(); expect(await main(['config', 'project'], t)).toBe(0);
    expect(t.stdout).toMatch(/Project +cli-b/);
  });

  it('S2-119: with no environment the CLI names its command, the console its form below (one source)', () => {
    expect(NO_ENVIRONMENTS_YET_CLI).toBe('No environments yet. Define one with aka env define <name> [--target <target>]; it shows here once its runtime checks in.');
    expect(NO_ENVIRONMENTS_YET).toBe('No environments yet. Define one below; it shows here once its runtime checks in.');
  });

  it('S2-118: the connect usage names github and repository', async () => {
    signIn();
    const t = io(); expect(await main(['project', 'p1', 'connect', 'gitlab'], t)).toBe(2);
    expect(t.stderr).toContain('connect repository');
  });

  it('aka --project p gateway status works as aka gateway status --project p', async () => {
    route({ 'GET /api/connector': { available: true, max: 1, connectors: [] } });
    signIn();
    const t = io(); await main(['--project', 'cli-b', 'gateway', 'status'], t);
    expect(t.stderr).not.toContain('Unknown command');
    expect(seen.some((s) => s.path === '/api/connector' && s.project === 'cli-b')).toBe(true);
  });

  it('S2-112: aka conversations rows fit the terminal', async () => {
    const row = (id: string) => ({ id, agent: 'content-calendar-agent', created: '2026-11-20T10:00:00Z', row: { agent: 'content-calendar-agent', source: 'try', channel: 'cli', status: 'open', created: '2026-11-20T10:00:00Z', title: 'Make the weekly content calendar for LinkedIn and Instagram with tips', who: 'E2E CLI B Runner' } });
    route({ 'GET /api/sessions': { sessions: [row('s_mx5oz3jx7kajx065'), row('s_mx5oz3k3q7kh0spw')], view: { total: 2, labels: { sources: { try: 'Try' }, channels: { cli: 'CLI' }, statuses: { open: 'open' } } } } });
    signIn();
    for (const columns of [80, 110]) {
      const t = { ...io(), tty: true, columns } as Io & { stdout: string; stderr: string };
      t.stdout = ''; t.out = (s: string) => { t.stdout += s; };
      expect(await main(['conversations'], t)).toBe(0);
      for (const l of t.stdout.replace(/\x1b\[[0-9;]*m/g, '').split('\n')) expect([...l].length).toBeLessThan(columns);
      expect(t.stdout).toContain('Try · CLI');
    }
  });
});

describe('G3: aka sso, aka teams members|sync, aka keys create --team, aka login --sso', () => {
  const SSO = { configured: true, kind: 'oidc', provider: 'entra', clientId: 'cid-1', tenant: 'tid-1', issuer: 'https://login.microsoftonline.com/tid-1/v2.0', domains: ['acme.test'], require: false, join: true, defaultRole: 'viewer', groupsClaim: 'groups', directory: 'entra', secret: { set: true, at: '2026-12-07T12:00:00Z' }, signin: '/signin/sso?org=acme' };
  it('aka sso: the settings, never a secret; not set up says how', async () => {
    route({ 'GET /api/org/sso': SSO });
    const t = await run(['sso'], ['GET /api/org/sso']);
    for (const s of ['Provider', 'entra', 'tid-1', 'cid-1', 'acme.test', `${base}/signin/sso?org=acme`, 'members_from: entra:<group id>']) expect(t.stdout).toContain(s);
    expect(await runJson(['sso'])).toEqual(SSO);
    route({ 'GET /api/org/sso': { configured: false } });
    seen = [];
    expect((await run(['sso'], ['GET /api/org/sso'])).stdout).toContain('Single sign-on is not set up.');
  });
  it('W5: New people and a group search with no match read the words file, in the CLI\'s words', async () => {
    route({ 'GET /api/org/sso': SSO });
    expect((await run(['sso'], ['GET /api/org/sso'])).stdout).toContain('join as viewer unless a claim mapping gives roles');
    route({ 'GET /api/org/sso/groups/search': { directory: 'entra', groups: [] } });
    seen = [];
    expect((await run(['sso', 'groups', 'search', 'nobody'], ['GET /api/org/sso/groups/search'])).stdout).toBe('  No entra security groups match "nobody".\n');
  });
  it('aka sso set: only the flags named; the secret from a file or the environment, never a flag value', async () => {
    let body: unknown;
    routes['PUT /api/org/sso'] = (b) => { body = b; return { json: SSO }; };
    const file = path.join(home, 'secret.txt');
    writeFileSync(file, 'the-secret\n');
    const t = await run(['sso', 'set', '--provider', 'entra', '--tenant', 'tid-1', '--client-id', 'cid-1', '--client-secret-file', file, '--domains', 'acme.test, b.test', '--require', 'off', '--join', 'on', '--default-role', 'viewer'], ['PUT /api/org/sso']);
    expect(body).toEqual({ provider: 'entra', tenant: 'tid-1', clientId: 'cid-1', domains: ['acme.test', 'b.test'], require: false, join: true, defaultRole: 'viewer', clientSecret: 'the-secret' });
    expect(t.stdout).toContain('Single sign-on saved (client secret replaced).');
    expect(t.stdout).not.toContain('the-secret');
    seen = [];
    const e = io(); e.env.AKA_SSO_CLIENT_SECRET = 'from-env';
    signIn();
    expect(await main(['sso', 'set', '--require', 'on'], e)).toBe(0);
    expect(body).toEqual({ require: true, clientSecret: 'from-env' });
    expect(await main(['sso', 'set'], io())).toBe(2);
    expect(await main(['sso', 'set', '--require', 'maybe'], io())).toBe(2);
    expect(await main(['sso', 'set', '--client-secret', 'x'], io())).toBe(2);
    routes['PUT /api/org/sso'] = () => ({ status: 400, json: { error: 'tenant is your Directory (tenant) ID (a GUID) or a verified domain; not common or organizations' } });
    const bad = io();
    expect(await main(['sso', 'set', '--tenant', 'common'], bad)).toBe(1);
    expect(bad.stderr).toContain('not common or organizations');
  });
  it('aka sso test: each check; exit 1 when one fails; aka sso remove asks first', async () => {
    route({ 'POST /api/org/sso/test': { ok: false, checks: [{ check: 'discovery', ok: true, detail: 'https://login…' }, { check: 'client credentials', ok: false, detail: 'refused (invalid_client)' }] } });
    const t = await run(['sso', 'test'], ['POST /api/org/sso/test'], { code: 1 });
    expect(t.stdout).toContain('discovery');
    expect(t.stdout).toContain('refused (invalid_client)');
    expect(t.stdout).toContain('Single sign-on is not ready');
    route({ 'DELETE /api/org/sso': { configured: false } });
    seen = [];
    const no = await run(['sso', 'remove'], [], { code: 1, answers: ['n'] });
    expect(no.stdout).toContain('Not removed.');
    seen = [];
    expect((await run(['sso', 'remove', '--yes'], ['DELETE /api/org/sso'])).stdout).toContain('Single sign-on is off.');
  });
  it('H2: aka sso trusted-apps lists, adds, removes (asks first); a bad id is a usage error; the Owner-only refusal is the server\'s', async () => {
    const APP = '6f1c2a9e-1111-4222-8333-944455556666';
    route({ 'GET /api/org/sso/trusted-apps': { apps: [], sso: true } });
    let t = await run(['sso', 'trusted-apps'], ['GET /api/org/sso/trusted-apps']);
    expect(t.stdout).toContain('No trusted apps');
    let body: unknown;
    routes['POST /api/org/sso/trusted-apps'] = (b) => { body = b; return { status: 201, json: { apps: [{ app: APP, added: '2026-12-08T10:00:00Z', by: 'boss@acme.test' }], sso: true, app: APP } }; };
    seen = [];
    t = await run(['sso', 'trusted-apps', 'add', APP], ['POST /api/org/sso/trusted-apps']);
    expect(body).toEqual({ app: APP });
    expect(t.stdout).toContain(`Trusted ${APP}`);
    route({ 'GET /api/org/sso/trusted-apps': { apps: [{ app: APP, added: '2026-12-08T10:00:00Z', by: 'boss@acme.test' }], sso: false } });
    seen = [];
    t = await run(['sso', 'trusted-apps'], ['GET /api/org/sso/trusted-apps']);
    expect(t.stdout).toContain(APP);
    expect(t.stdout).toContain('Single sign-on is not set up');
    seen = [];
    t = await run(['sso', 'trusted-apps', 'remove', APP], [], { code: 1, answers: ['n'] });
    expect(t.stdout).toContain('Not removed.');
    routes[`DELETE /api/org/sso/trusted-apps/${APP}`] = () => ({ json: { apps: [], sso: true, app: APP } });
    seen = [];
    t = await run(['sso', 'trusted-apps', 'remove', APP, '--yes'], [`DELETE /api/org/sso/trusted-apps/${APP}`]);
    expect(t.stdout).toContain(`No longer trusted: ${APP}.`);
    routes['POST /api/org/sso/trusted-apps'] = () => ({ status: 403, json: { error: 'forbidden', owner: true, message: 'Trusted apps · needs the Owner role' } });
    seen = [];
    t = await run(['sso', 'trusted-apps', 'add', APP], ['POST /api/org/sso/trusted-apps'], { code: 1 });
    expect(t.stderr).toContain('Trusted apps · needs the Owner role');
    seen = [];
    expect(await main(['sso', 'trusted-apps', 'add', 'has space'], io())).toBe(2);
    expect(await main(['sso', 'trusted-apps', 'add'], io())).toBe(2);
    expect(seen).toHaveLength(0);
  });
  it('aka sso groups search finds directory groups by name; aka sso steps shows the Entra set-up with this server\'s callback', async () => {
    const G = '12345678-1234-1234-1234-123456789abc';
    route({ 'GET /api/org/sso/groups/search': { directory: 'entra', groups: [{ id: G, ref: `entra:${G}`, name: 'Approvers', description: 'Approve releases', listed: true }] } });
    const t = await run(['sso', 'groups', 'search', 'appr', 'team'], ['GET /api/org/sso/groups/search']);
    expect(seen[0].query).toBe('?q=appr%20team');
    expect(t.stdout).toContain('Approvers');
    expect(t.stdout).toContain(G);
    expect(t.stdout).toContain('listed');
    seen = [];
    // a local command: its one call is feature telemetry's cmd:sso.steps event
    const st = await run(['sso', 'steps'], ['POST /api/telemetry']);
    expect(st.stdout).toContain(`${new URL(base).origin}/signin/sso/callback`);
    expect(st.stdout).toContain('GroupMember.Read.All');
    expect(st.stdout).toContain('Microsoft Entra ID: set-up steps');
    seen = [];
    const sj = await run(['sso', 'steps', '--provider', 'entra', '--json'], ['POST /api/telemetry']);
    expect(JSON.parse(sj.stdout).provider).toBe('entra');
    // TP6: --json carries the values to copy; on a terminal they are in the brand blue
    const cb = `${new URL(base).origin}/signin/sso/callback`;
    expect(JSON.parse(sj.stdout).steps[0].copy).toEqual([cb]);
    const ct = { ...io(), tty: true, columns: 200 } as Io & { stdout: string; stderr: string };
    ct.stdout = ''; ct.out = (s: string) => { ct.stdout += s; }; ct.env = { ...ct.env, COLORTERM: 'truecolor' };
    expect(await main(['sso', 'steps'], ct)).toBe(0);
    const blue = /\x1b\[38;2;\d+;\d+;\d+m([^\x1b]*)\x1b\[0m/g;
    const painted = [...ct.stdout.matchAll(blue)].map((m) => m[1]);
    expect(painted).toContain(cb);
    expect(painted).toContain('GroupMember.Read.All');
    expect(ct.stdout).toContain(`Redirect URI: platform Web, \x1b[38;2;127;156;240m${cb}\x1b[0m`);
    const o = io();
    expect(await main(['sso', 'steps', '--provider', 'okta'], o)).toBe(2);
    expect(o.stderr).toContain('No set-up steps for okta. Providers with steps: entra');
  });
  it('members invite says whether the invitation was emailed', async () => {
    route({ 'POST /api/account/orgs/acme/members': { ok: true, emailed: true } });
    expect((await run(['members', 'invite', 'pat@acme.example', '--role', 'qa'], ['POST /api/account/orgs/acme/members'])).stdout).toContain('invitation emailed');
    route({ 'POST /api/account/orgs/acme/members': { ok: true, emailed: false } });
    seen = [];
    expect((await run(['members', 'invite', 'pat@acme.example', '--role', 'qa'], ['POST /api/account/orgs/acme/members'])).stdout).toContain('no email sent');
  });
  it('aka sso groups: the Owner\'s list of syncable directory groups; add and remove; the refusal is the server\'s', async () => {
    const G = '99999999-8888-7777-6666-555555555555';
    const LIST = { directory: 'entra', groups: [{ id: G, ref: `entra:${G}`, added: '2026-12-08T10:00:00Z', by: 'ana@acme.test' }] };
    route({ 'GET /api/org/sso/groups': { directory: 'entra', groups: [] } });
    expect((await run(['sso', 'groups'], ['GET /api/org/sso/groups'])).stdout).toContain('No syncable directory groups.');
    let body: unknown;
    routes['POST /api/org/sso/groups'] = (b) => { body = b; return { json: LIST }; };
    seen = [];
    const add = await run(['sso', 'groups', 'add', G], ['POST /api/org/sso/groups']);
    expect(body).toEqual({ group: G });
    expect(add.stdout).toContain(`entra:${G}`);
    route({ [`DELETE /api/org/sso/groups/entra%3A${G}`]: { directory: 'entra', groups: [] } });
    seen = [];
    expect((await run(['sso', 'groups', 'remove', `entra:${G}`], [`DELETE /api/org/sso/groups/entra%3A${G}`])).stdout).toContain('off the list');
    expect(await runJson(['sso', 'groups'])).toEqual({ directory: 'entra', groups: [] });
    expect(await main(['sso', 'groups', 'add'], io())).toBe(2);
    expect(await main(['sso', 'groups', 'drop', G], io())).toBe(2);
    routes['POST /api/org/sso/groups'] = () => ({ status: 403, json: { error: 'forbidden', owner: true, message: 'Add a syncable directory group · needs the Owner role (you are Admin)' } });
    const e = io();
    expect(await main(['sso', 'groups', 'add', G], e)).toBe(1);
  });
  it('aka teams members: read, set, add, remove; a directory team\'s refusal is the server\'s', async () => {
    let body: unknown;
    route({ 'GET /api/teams/tier1/members': { team: 'tier1', name: 'Tier 1', members: ['ana@acme.test'], scope: 'organization' } });
    const t = await run(['teams', 'members', 'tier1'], ['GET /api/teams/tier1/members']);
    expect(t.stdout).toContain('Tier 1');
    expect(t.stdout).toContain('ana@acme.test');
    routes['PUT /api/teams/tier1/members'] = (b) => { body = b; return { json: { team: 'tier1', members: ['bo@acme.test'], added: ['bo@acme.test'], removed: ['ana@acme.test'] } }; };
    seen = [];
    expect((await run(['teams', 'members', 'tier1', 'set', 'bo@acme.test'], ['PUT /api/teams/tier1/members'])).stdout).toContain('Team tier1: +bo@acme.test -ana@acme.test');
    expect(body).toEqual({ members: ['bo@acme.test'] });
    routes['PATCH /api/teams/tier1/members'] = (b) => { body = b; return { json: { team: 'tier1', members: ['bo@acme.test', 'cy@acme.test'], added: ['cy@acme.test'], removed: [] } }; };
    seen = [];
    await run(['teams', 'members', 'tier1', 'add', 'cy@acme.test'], ['PATCH /api/teams/tier1/members']);
    expect(body).toEqual({ add: ['cy@acme.test'] });
    seen = [];
    await run(['teams', 'members', 'tier1', 'remove', 'bo@acme.test,cy@acme.test'], ['PATCH /api/teams/tier1/members']);
    expect(body).toEqual({ remove: ['bo@acme.test', 'cy@acme.test'] });
    routes['PUT /api/teams/approvers/members'] = () => ({ status: 409, json: { error: 'Team approvers takes its members from the directory group entra:g; change the group in the directory, then run aka teams sync' } });
    seen = [];
    const d = await run(['teams', 'members', 'approvers', 'set', 'x@acme.test'], ['PUT /api/teams/approvers/members'], { code: 1 });
    expect(d.stderr).toContain('then run aka teams sync');
    expect(await main(['teams', 'members', 'tier1', 'move', 'x'], io())).toBe(2);
    expect(await main(['teams', 'members'], io())).toBe(2);
  });
  it('aka teams sync: each team\'s change or why it failed; exit 1 when one failed', async () => {
    route({ 'POST /api/teams/sync': { teams: [{ id: 'approvers', from: 'entra:g1', members: ['a@acme.test', 'z@acme.test'], added: ['z@acme.test'], removed: [] }, { id: 'leads', from: 'entra:g2', error: 'Entra has no group g2' }], changed: 1, synced: '2026-12-07T12:00:00Z' } });
    const t = await run(['teams', 'sync'], ['POST /api/teams/sync'], { code: 1 });
    expect(t.stdout).toContain('approvers');
    expect(t.stdout).toContain('+z@acme.test');
    expect(t.stdout).toContain('Entra has no group g2');
    expect(t.stdout).toContain('1 team changed; each change is in the audit log.');
    route({ 'POST /api/teams/sync': { teams: [], message: 'No team takes its members from a directory group (members_from).' } });
    seen = [];
    expect((await run(['teams', 'sync'], ['POST /api/teams/sync'])).stdout).toContain('No team takes its members');
  });
  it('aka keys create --team: an api key\'s teams', async () => {
    let body: unknown;
    const VIEW = { org: { id: 'acme', name: 'Acme' }, allowed_origins: [], keys: [], can: { create: { allowed: true, title: 'Create key' } } };
    const S = { id: 'k_ssssssssssss', key: `ak_acme_${'s'.repeat(32)}`, label: 'sync', scopes: ['api'], agents: [], teams: ['tier1'] };
    route({ 'GET /api/access': VIEW });
    routes['POST /api/access/keys'] = (b) => { body = b; return { status: 201, json: { ...VIEW, key: S, new_keys: [S] } }; };
    await run(['keys', 'create', '--label', 'sync', '--scope', 'api', '--team', 'tier1, billing'], ['GET /api/access', 'POST /api/access/keys']);
    expect(body).toEqual({ label: 'sync', scopes: ['api'], agents: [], teams: ['tier1', 'billing'] });
    expect(await main(['keys', 'create', '--scope', 'widget', '--team', 'tier1'], io())).toBe(2);
  });
  it('aka login --sso <org> opens /signin/sso?org= with the CLI\'s port and state', async () => {
    const t = io();
    let opened = '';
    t.open = (u: string) => { opened = u; throw new Error('stop here'); };
    t.signinTimeoutMs = 50;
    await main(['login', '--sso', 'Acme', '--base', base], t);
    const u = new URL(opened);
    expect(u.pathname).toBe('/console/signin/sso');
    expect(u.searchParams.get('org')).toBe('acme');
    expect(u.searchParams.get('cli')).toMatch(/^\d+$/);
    expect(u.searchParams.get('state')).toBeTruthy();
    expect(await main(['login', '--sso', ' '], io())).toBe(2);
  });
});

describe('the app\'s slash menu: one registry with aka help', () => {
  it('lists /help, every command of aka help in its order with its help label, then /exit; "not available yet" from the registry', () => {
    const items = slashItems();
    expect(items[0]).toEqual({ words: '/help', rest: '', does: 'list the commands', needsArg: false });
    // the app's own /shortcuts comes second (scrolling and the other keys of the screen); /keys stays the API keys row
    expect(items[1]).toEqual({ words: '/shortcuts', rest: '', does: 'scrolling, history and the other keys of this screen', needsArg: false });
    expect(items.filter((i) => i.words === '/keys')).toEqual([{ words: '/keys', rest: '', does: 'API keys (their secrets are never shown)', needsArg: false }]);
    expect(items.at(-1)).toEqual({ words: '/exit', rest: '', does: 'leave', needsArg: false });
    const labels = items.map((i) => (i.rest ? `${i.words} ${i.rest}` : i.words));
    // the rows of aka help keep its order (the other commands sit between them, by area)
    const expected = [...new Set(['help', 'shortcuts', ...HELP_GROUPS.flatMap((g) => g.items.map(([n]) => command(n)).filter((c): c is NonNullable<typeof c> => !!c).map(helpLabel))])].map((l) => `/${l}`);
    expect(labels.filter((l) => expected.includes(l))).toEqual(expected);
    // the words Tab fills never hold a placeholder, a choice or quotes
    for (const i of items) expect(i.words).toMatch(/^\/[a-z0-9][a-z0-9 -]*$/i);
    const label = (i: ReturnType<typeof slashItemOf>) => (i.rest ? `${i.words} ${i.rest}` : i.words);
    expect(items.filter((i) => i.notYet).map(label).sort())
      .toEqual([...new Set(COMMANDS.filter((c) => c.operation === null).map((c) => label(slashItemOf(c))))].sort());
    expect(items.filter((i) => i.notYet).length).toBeGreaterThan(0);
  });

  it('parity: every command of the registry, and every subcommand the CLI accepts, has its row in the / menu', () => {
    const items = slashItems();
    const label = (i: ReturnType<typeof slashItemOf>) => (i.rest ? `${i.words} ${i.rest}` : i.words);
    const rows = new Set(items.map(label));
    expect(COMMANDS.filter((c) => !rows.has(label(slashItemOf(c)))).map((c) => c.name)).toEqual([]);
    // no row twice
    expect(items.length).toBe(rows.size);
    // the subcommands the CLI runs are registry commands: `aka gateway <sub>` and `aka agent <name> <verb>`
    for (const sub of GATEWAY_SUBS) expect(COMMANDS.some((c) => c.name === `gateway ${sub}`), `gateway ${sub}`).toBe(true);
    for (const verb of AGENT_VERBS) expect(COMMANDS.some((c) => c.usage.split(' | ').some((u) => u.startsWith(`aka agent <name> ${verb}`))), `agent <name> ${verb}`).toBe(true);
    // every first word aka accepts starts a row
    const firsts = new Set(items.map((i) => (i.words.slice(1).split(' ')[0])));
    for (const w of FIRST_WORDS) expect(firsts.has(w), w).toBe(true);
    // the rows the owner named (Q: slash commands before 0.3.0)
    for (const l of ['/gateway tag', '/gateway deploy <gateway>', '/gateway deploys <gateway>', '/gateway rollback <gateway>', '/audit export', '/env protect <name>', '/github link', '/alm connect <provider>', '/groups link <id> entra:<id>|off', '/groups sync', '/groups role <id> <role>[,<role>…]', '/teams members <id>', '/project <name> team add <email|group:<id>|entra:<id>> <role>[,<role>…]', '/monitor'])
      expect(rows.has(l), l).toBe(true);
    // a command help does not list sits after the other rows of its area: gateway tag after the gateway rows of help
    const order = items.map(label);
    expect(order.indexOf('/gateway tag')).toBeGreaterThan(order.indexOf('/gateway rollback <gateway>'));
    expect(order.indexOf('/gateway tag')).toBeLessThan(order.indexOf('/env'));
    // a group of options in brackets ends the label, as an option does
    expect(slashItemOf(command('mcp add')!)).toMatchObject({ words: '/mcp add', rest: '<name>', needsArg: true });
  });

  it('a row needs more typed for a <placeholder>, a choice, a text or a required option; Enter runs the others', () => {
    const of = (name: string) => slashItemOf(command(name)!);
    expect(of('agents')).toMatchObject({ words: '/agents', rest: '', needsArg: false });
    expect(of('status')).toMatchObject({ words: '/status', rest: '', needsArg: false });
    expect(of('chat')).toMatchObject({ words: '/agent', rest: '<name> chat', needsArg: true });
    expect(of('run')).toMatchObject({ words: '/agent', rest: '<name> run "message"', needsArg: true });
    expect(of('new project')).toMatchObject({ words: '/project new', rest: '<name>', needsArg: true });
    expect(of('completion')).toMatchObject({ words: '/completion', rest: 'bash|zsh|fish', needsArg: true });
    expect(of('notify')).toMatchObject({ words: '/notify', notYet: true });
    expect(of('agents').notYet).toBeUndefined();
    expect(of('org set')).toMatchObject({ words: '/org set', rest: '', needsArg: true });
  });
});

describe("A2A: aka agent <name> a2a on|off|card", () => {
  const FILE = { frontmatter: { name: "hours-bot", description: "x" }, steps: [{ n: 1, name: "Ask" }], guardrails: [] };
  const STEPS = { agent: "hours-bot", path: "agents/hours-bot.md", diagnostics: [], save: { allowed: true, title: "Save" }, file: FILE, steps: [], guardrails: [] };
  const CARD = {
    name: "hours-bot", description: "Answers hours", version: "abc123def456",
    supportedInterfaces: [{ url: "https://agentkube.app/console/api/agents/hours-bot/a2a", protocolBinding: "JSONRPC", protocolVersion: "1.0" }],
    capabilities: { streaming: true }, defaultInputModes: ["text/plain"], defaultOutputModes: ["text/plain"],
    skills: [{ id: "hours-bot", name: "hours-bot", description: "Answers hours", tags: ["support", "ask"] }],
  };
  it("on: a2a: true in the agent file through Steps › Save, then the card address; again: nothing to save", async () => {
    let sent: unknown;
    route({ "GET /api/agents": AGENTS, "GET /api/agents/hours-bot/steps": STEPS, "GET /api/agents/hours-bot/agent-card.json": CARD });
    routes["PUT /api/agents/hours-bot/steps"] = (b) => { sent = b; return { json: { path: "agents/hours-bot.md", mtime: "now", diagnostics: [] } }; };
    const t = await run(["agent", "hours-bot", "a2a", "on"], ["GET /api/agents", "GET /api/agents/hours-bot/steps", "PUT /api/agents/hours-bot/steps", "GET /api/agents/hours-bot/agent-card.json"]);
    expect(sent).toEqual({ file: { ...FILE, frontmatter: { ...FILE.frontmatter, a2a: true } } });
    expect(t.stdout).toContain("A2A is on for hours-bot. Its Agent Card: https://agentkube.app/console/api/agents/hours-bot/agent-card.json");
    expect(t.stdout).toContain("Authorization: Bearer");
    seen = [];
    route({ "GET /api/agents/hours-bot/steps": { ...STEPS, file: { ...FILE, frontmatter: { ...FILE.frontmatter, a2a: true } } } });
    expect((await run(["agent", "hours-bot", "a2a", "on"], ["GET /api/agents", "GET /api/agents/hours-bot/steps"])).stdout).toContain("already on");
  });
  it("off: the file without a2a", async () => {
    let sent: { file: { frontmatter: Record<string, unknown> } } | undefined;
    route({ "GET /api/agents": AGENTS, "GET /api/agents/hours-bot/steps": { ...STEPS, file: { ...FILE, frontmatter: { ...FILE.frontmatter, a2a: true } } } });
    routes["PUT /api/agents/hours-bot/steps"] = (b) => { sent = b as typeof sent; return { json: { path: "agents/hours-bot.md", mtime: "now", diagnostics: [] } }; };
    const t = await run(["agent", "hours-bot", "a2a", "off"], ["GET /api/agents", "GET /api/agents/hours-bot/steps", "PUT /api/agents/hours-bot/steps"]);
    expect(sent?.file.frontmatter).toEqual(FILE.frontmatter);
    expect(t.stdout).toContain("A2A is off for hours-bot.");
  });
  it("card: the card, its endpoint and skill; --json is the card; off says how to turn it on; a bad word is usage", async () => {
    route({ "GET /api/agents": AGENTS, "GET /api/agents/hours-bot/agent-card.json": CARD });
    const t = await run(["agent", "hours-bot", "a2a", "card"], ["GET /api/agents", "GET /api/agents/hours-bot/agent-card.json"]);
    for (const s of ["hours-bot", "vabc123def456", "https://agentkube.app/console/api/agents/hours-bot/agent-card.json", "https://agentkube.app/console/api/agents/hours-bot/a2a", "JSONRPC 1.0", "(support, ask)"]) expect(t.stdout).toContain(s);
    expect(await runJson(["agent", "hours-bot", "a2a", "card"])).toEqual(CARD);
    delete routes["GET /api/agents/hours-bot/agent-card.json"];
    signIn();
    const o = io();
    expect(await main(["agent", "hours-bot", "a2a", "card"], o)).toBe(1);
    expect(o.stderr).toContain("aka agent hours-bot a2a on");
    for (const argv of [["agent", "hours-bot", "a2a"], ["agent", "hours-bot", "a2a", "maybe"], ["agent", "hours-bot", "a2a", "on", "x"]]) expect(await main(argv, io()), argv.join(" ")).toBe(2);
  });
});
