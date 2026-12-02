// Capability 27 (`aka gallery`, `aka gallery create`, `aka publish`) and 28 (`aka cloud-accounts`), each against a mock of
// the API: the calls, what is printed, the refusals before anything is asked, the y/N, and --json. Every request is checked
// for the bearer token and a valid CLI signature.
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkCliRequest, loadOrCreateKey, updateConfig } from '@agentkubeapp/core';
import { main, type Io } from '../src/cli.js';

type Reply = { status?: number; json?: unknown };
type Seen = { method: string; path: string; body: unknown; signed: boolean; bearer: string | undefined };
let server: Server; let base: string; let home: string; let publicKey: string;
let routes: Record<string, (body: unknown) => Reply>;
let seen: Seen[];

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-gallery-'));
  publicKey = loadOrCreateKey(home).publicKey;
  routes = {}; seen = [];
  server = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d)); req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const p = url.pathname.replace(/^\/console/, '');
      const nonces = new Set<string>();
      const signed = checkCliRequest({ headers: (n) => req.headers[n] as string | undefined, method: req.method ?? '', path: p + url.search, body: raw, publicKey, seen: (_k, n) => nonces.has(n) }).ok;
      let body: unknown; try { body = raw ? JSON.parse(raw) : undefined; } catch { body = undefined; }
      seen.push({ method: req.method ?? '', path: p, body, signed, bearer: req.headers.authorization });
      const h = routes[`${req.method} ${p}`];
      const r: Reply = h ? h(body) : { status: 404, json: { error: `no route ${req.method} ${p}` } };
      res.writeHead(r.status ?? 200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r.json ?? {}));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/console`;
});
afterEach(() => { server.close(); rmSync(home, { recursive: true, force: true }); });

function io(answers: Array<string | null> = []): Io & { stdout: string; stderr: string; asked: string[] } {
  const o = {
    stdout: '', stderr: '', asked: [] as string[],
    out: (t: string) => { o.stdout += t; }, err: (t: string) => { o.stderr += t; },
    ask: async (q: string) => { o.asked.push(q); return answers.length ? answers.shift()! : null; },
    open: () => undefined, onInterrupt: () => () => undefined,
    env: { AGENTKUBEAPP_HOME: home } as NodeJS.ProcessEnv,
  };
  return o;
}
const calls = () => seen.map((s) => `${s.method} ${s.path}`);
const route = (r: Record<string, unknown>) => { for (const [k, v] of Object.entries(r)) routes[k] = () => ({ json: v }); };
async function run(argv: string[], want: string[], o: { code?: number; answers?: string[] } = {}) {
  updateConfig({ base, token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
  seen = [];
  const t = io(o.answers);
  const code = await main(argv, t);
  expect(code, t.stderr).toBe(o.code ?? 0);
  expect(calls()).toEqual(want);
  expect(seen.every((s) => s.signed && s.bearer === 'Bearer tok')).toBe(true);
  return t;
}

const OWNER = { user: { email: 'a@acme.test', org: 'acme' }, can: { owner: true, admin: false, labels: ['Owner'] } };
const DEV = { user: { email: 'd@acme.test', org: 'acme' }, can: { owner: false, admin: false, labels: ['Developer'] } };
const SELF = { user: { email: 'a@acme.test' }, can: { labels: ['Owner'] } };
const AGENT_FILE = '---\nname: greeter\ndescription: Greets customers\ntools:\n  - lookup-order\n  - send_email\n---\n\n# Step 1: Greet\nAsk.\n- capture: order\n- do lookup-order(order={order})\n- else -> end\n';
const BODY = { v: 1, id: 'ct_test_00000001', scope: 'global', title: 'Greeter', description: 'Greets customers', category: 'support', publisher: 'AgentKubeApp', published: '2026-11-24T10:00:00.000Z', agent: 'greeter', sample: 'Hello!', files: [{ path: 'agents/greeter.md', content: AGENT_FILE }, { path: 'tools/lookup-order/TOOL.md', content: 'x' }], tools: ['lookup-order', 'send_email'], builtinTools: ['send_email'], skills: [], teams: ['billing'], secrets: ['ORDERS_TOKEN'] };
const T1 = { id: 'ct_test_00000001', template: { body: BODY, signature: 's', key: 'k' }, check: { ok: true }, verified: true };
const T2 = { id: 'ct_test_00000002', template: { body: { ...BODY, id: 'ct_test_00000002', scope: 'org', org: 'acme', publisher: 'Acme', title: 'Ours', agent: 'ours', category: 'hr' }, signature: 's', key: 'k' }, check: { ok: true }, verified: false };
const T3 = { id: 'ct_test_00000003', template: { body: { ...BODY, id: 'ct_test_00000003', title: 'Changed', agent: 'changed' }, signature: 's', key: 'k' }, check: { ok: false, reason: 'bad signature', message: 'the signature does not match this template: it was changed after AgentKubeApp signed it' }, verified: false };
const ME = 'GET /api/auth/me'; const TPL = 'GET /api/catalog/templates'; const CREATE = 'POST /api/catalog/create';
// step 2: the template a publish replaces (S2-81) and Unpublish (S2-82), through the account relay
const REPL = 'GET /api/account/orgs/acme/catalog/replaces'; const UNPUB = 'POST /api/account/orgs/acme/catalog/templates/ct_test_00000002/unpublish';
const VIEW = { project: 'default', plan: { agent: 'greeter', tools: { 'lookup-order': 'lookup-order' }, skills: {} }, state: { agent: 'free', tools: { 'lookup-order': 'free' }, skills: {}, ok: true }, builtinTools: [{ name: 'send_email', binds: true }], secrets: ['ORDERS_TOKEN'], teams: ['billing'] };

describe('aka gallery: the templates with the server’s verdict, Preview', () => {
  it('lists the cards (Verified, category, publisher, id; a failed check in the console’s words); filters; --json', async () => {
    route({ [ME]: OWNER, [TPL]: { templates: [T1, T2, T3] } });
    const t = await run(['gallery'], [ME, TPL]);
    for (const s of ['Greeter', '✓ Verified', 'Support · AgentKubeApp · ct_test_00000001', 'Ours', 'HR · Acme · ct_test_00000002', 'tools: lookup-order, send_email', 'Signature check failed: the signature does not match']) expect(t.stdout).toContain(s);
    expect(t.stdout.match(/Verified/g)).toHaveLength(1);
    let c = await run(['gallery', '--category', 'hr'], [ME, TPL]);
    expect(c.stdout).toContain('Ours'); expect(c.stdout).not.toContain('Greeter');
    c = await run(['gallery', '--kind', 'tools'], [ME, TPL]);
    expect(c.stdout).toContain('No tool templates yet. Published agents bring their tools with them.');
    updateConfig({ base, token: 'tok' }, home); seen = [];
    const j = io(); expect(await main(['gallery', '--json'], j)).toBe(0);
    expect(JSON.parse(j.stdout)).toEqual({ templates: [T1, T2, T3] });
    for (const argv of [['gallery', '--kind', 'x'], ['gallery', '--category', 'x'], ['gallery', 'a', 'b']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
  });
  it('no catalog: no organization (self-hosted) or a server without the route say the console’s words', async () => {
    route({ [ME]: SELF });
    let t = await run(['gallery'], [ME], { code: 1 });
    expect(t.stderr).toContain('Templates come from the AgentKubeApp catalog, which this console cannot reach (it needs the hosted console).');
    route({ [ME]: OWNER });
    t = await run(['gallery'], [ME, TPL], { code: 1 });
    expect(t.stderr).toContain('it needs the hosted console');
    route({ [ME]: OWNER, [TPL]: { templates: [] } });
    t = await run(['gallery'], [ME, TPL]);
    expect(t.stdout).toContain('No templates here yet. Publish one of your agents from its ⋯ menu: Publish to Gallery.');
  });
  it('Preview by id, agent or title: publisher, the signature line, sample, built-in tools, teams, secrets (set/missing), files', async () => {
    route({ [ME]: OWNER, [TPL]: { templates: [T1, T2, T3] }, 'GET /api/connector/secrets': { keys: [{ name: 'ORDERS_TOKEN', status: 'missing' }] } });
    const t = await run(['gallery', 'greeter'], [ME, TPL, 'GET /api/connector/secrets']);
    for (const s of ['Verified by AgentKubeApp · Support · 2026-11-24', 'Signature checked: unchanged since it was approved', 'Hello!', 'Built-in tools', 'send_email', 'billing (add these teams in Inbox › Teams)', 'ORDERS_TOKEN  missing', 'agents/greeter.md', 'tools/lookup-order/TOOL.md', 'aka gallery create ct_test_00000001']) expect(t.stdout).toContain(s);
    const o = await run(['gallery', 'Ours'], [ME, TPL, 'GET /api/connector/secrets']);
    expect(o.stdout).toContain('Published by Acme · HR');
    const x = await run(['gallery', 'ct_test_00000003'], [ME, TPL, 'GET /api/connector/secrets']);
    expect(x.stdout).toContain('Signature check failed');
    expect(x.stdout).not.toContain('aka gallery create');
    const n = await run(['gallery', 'nope'], [ME, TPL], { code: 1 });
    expect(n.stderr).toContain('No template called "nope".');
  });
});

describe('aka gallery create: the server’s dry run first, then y/N, all or nothing', () => {
  it('shows the dialog (names, binds, secrets), asks, creates; n creates nothing; --yes; renames are sent as names', async () => {
    const bodies: unknown[] = [];
    route({ [ME]: OWNER, [TPL]: { templates: [T1] }, 'GET /api/connector/secrets': { keys: [{ name: 'ORDERS_TOKEN', status: 'set' }] } });
    routes[CREATE] = (b) => { bodies.push(b); return (b as { dryRun?: boolean }).dryRun ? { json: { ok: true, ...VIEW } } : { status: 201, json: { ok: true, agent: 'greeter', project: 'default', written: ['tools/lookup-order/TOOL.md', 'agents/greeter.md'] } }; };
    const t = await run(['gallery', 'create', 'greeter'], [ME, TPL, CREATE, 'GET /api/connector/secrets', CREATE], { answers: ['y'] });
    expect(t.stdout).not.toContain('in this project · project');
    for (const s of ['Create “Greeter” in this project', 'Copies the agent and its tools as new files into this project.', 'Agent name', 'binds to this workspace’s own tool send_email: check it does what the template expects', 'ORDERS_TOKEN  set', '✓ Created greeter in project default', 'agents/greeter.md']) expect(t.stdout).toContain(s);
    expect(t.asked.join('')).toContain('Create this agent (greeter) in project default?');
    expect(bodies).toEqual([{ template: 'ct_test_00000001', names: {}, dryRun: true }, { template: 'ct_test_00000001', names: {} }]);
    bodies.length = 0;
    const n = await run(['gallery', 'create', 'greeter'], [ME, TPL, CREATE, 'GET /api/connector/secrets'], { code: 1, answers: ['n'] });
    expect(n.stdout).toContain('Not created.');
    bodies.length = 0;
    await run(['gallery', 'create', 'ct_test_00000001', '--agent', 'Greeter-Copy', '--tool', 'lookup-order=lo2', '--yes'], [ME, TPL, CREATE, 'GET /api/connector/secrets', CREATE]);
    expect(bodies[0]).toEqual({ template: 'ct_test_00000001', names: { agent: 'greeter-copy', tools: { 'lookup-order': 'lo2' } }, dryRun: true });
  });
  it('refused before anything is asked: the server’s role refusal; a failed check; a taken name; usage mistakes send nothing', async () => {
    route({ [ME]: DEV, [TPL]: { templates: [T1, T3] } });
    routes[CREATE] = () => ({ status: 403, json: { error: 'forbidden', need: 'agents.write', project: 'default', message: 'Create this agent · needs write on Agents (you are Viewer) in project default' } });
    let t = await run(['gallery', 'create', 'greeter'], [ME, TPL, CREATE], { code: 1 });
    expect(t.stderr).toContain('Create this agent · needs write on Agents (you are Viewer) in project default');
    expect(t.asked).toHaveLength(0);
    t = await run(['gallery', 'create', 'changed'], [ME, TPL], { code: 1 });
    expect(t.stderr).toContain('Signature check failed');
    routes[CREATE] = () => ({ json: { ok: false, ...VIEW, state: { ...VIEW.state, agent: 'taken', ok: false } } });
    route({ 'GET /api/connector/secrets': { keys: [] } });
    t = await run(['gallery', 'create', 'greeter'], [ME, TPL, CREATE, 'GET /api/connector/secrets'], { code: 1 });
    expect(t.stdout).toContain('taken in this workspace: choose another name');
    expect(t.stderr).toContain('A name is taken or not valid here; choose another');
    expect(t.asked).toHaveLength(0);
    seen = [];
    for (const argv of [['gallery', 'create'], ['gallery', 'create', 'a', 'b'], ['gallery', 'create', 'a', '--tool', 'x']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
    expect(seen).toHaveLength(0);
  });
});

describe('aka publish: what is sent, then a y/N naming who it reaches', () => {
  const SNAP = { project: 'default', snapshot: { agent: 'greeter', files: [{ path: 'agents/greeter.md', content: AGENT_FILE }], tools: ['lookup-order', 'send_email'], builtinTools: ['lookup-order', 'send_email'], skills: [], teams: [], secrets: [] } };
  it('an Owner’s organization scope: published at once, the console’s defaults (title, the agent’s description, Support)', async () => {
    let sent: unknown;
    route({ [ME]: OWNER, 'POST /api/catalog/snapshot': SNAP });
    routes['POST /api/catalog/submissions'] = (b) => { sent = b; return { status: 201, json: { ok: true, autoApproved: true, submission: { id: 'ct_new_00000001', status: 'published', scope: 'org' } } }; };
    const t = await run(['publish', 'greeter'], [ME, 'POST /api/catalog/snapshot', REPL, 'POST /api/catalog/submissions'], { answers: ['y'] });
    for (const s of ['Publish greeter to Gallery', 'This organization', 'Published at once, as you are its Owner or Admin; only your organization sees it.', 'agents/greeter.md', 'Never sent: members, emails, conversations, memory or knowledge.', '✓ Published. Your organization sees it in Gallery › Templates.']) expect(t.stdout).toContain(s);
    expect(t.asked.join('')).toContain('Publish greeter to your organization now (everyone in it sees it at once)?');
    expect(sent).toEqual({ agent: 'greeter', scope: 'org', title: 'Greeter', description: 'Greets customers', category: 'support' });
  });
  it('a member’s submission waits; everyone’s says AgentKubeApp approves it; n sends nothing', async () => {
    route({ [ME]: DEV, 'POST /api/catalog/snapshot': SNAP, 'POST /api/catalog/submissions': { ok: true, submission: { id: 'ct_x', status: 'pending', scope: 'org' } } });
    let t = await run(['publish', 'greeter', '--title', 'Hi', '--description', 'D', '--category', 'sales', '--sample', 'S'], [ME, 'POST /api/catalog/snapshot', REPL, 'POST /api/catalog/submissions'], { answers: ['y'] });
    expect(t.asked.join('')).toContain('Submit greeter for your organization (its Owner or Admin approves it)?');
    expect(t.stdout).toContain('Sent. It waits for your organization’s Owner or Admin to approve it');
    expect(seen[3].body).toEqual({ agent: 'greeter', scope: 'org', title: 'Hi', description: 'D', category: 'sales', sample: 'S' });
    t = await run(['publish', 'greeter', '--scope', 'global'], [ME, 'POST /api/catalog/snapshot', REPL], { code: 1, answers: ['n'] });
    expect(t.stdout).toContain('AgentKubeApp reviews it; every organization sees it, Verified.');
    expect(t.asked.join('')).toContain('Submit greeter for everyone (every organization, after AgentKubeApp approves it)?');
    expect(t.stdout).toContain('Not published.');
  });
  it('refused before anything is asked: no Agents write (the server’s words), an unknown agent, self-hosted; usage', async () => {
    route({ [ME]: DEV });
    routes['POST /api/catalog/snapshot'] = () => ({ status: 403, json: { error: 'forbidden', need: 'agents.write', project: 'default', message: 'Publish to Gallery · needs write on Agents (you are Viewer) in project default' } });
    let t = await run(['publish', 'greeter'], [ME, 'POST /api/catalog/snapshot'], { code: 1 });
    // the server's words as they are: no full stop added
    expect(t.stderr).toContain('Publish to Gallery · needs write on Agents (you are Viewer) in project default\n');
    expect(t.asked).toHaveLength(0);
    routes['POST /api/catalog/snapshot'] = () => ({ status: 404, json: { error: 'no agent named nope' } });
    t = await run(['publish', 'nope'], [ME, 'POST /api/catalog/snapshot'], { code: 1 });
    expect(t.stderr).toContain('no agent named nope\n');
    route({ [ME]: SELF });
    t = await run(['publish', 'greeter'], [ME], { code: 1 });
    expect(t.stderr).toContain('Publishing to the Gallery needs the hosted console (your organization’s account).');
    seen = [];
    for (const argv of [['publish'], ['publish', 'a', 'b'], ['publish', 'a', '--scope', 'world'], ['publish', 'a', '--category', 'x']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
    expect(seen).toHaveLength(0);
  });
});

describe('step 2: the re-publish warning (S2-81) and aka gallery unpublish (S2-82), as the console', () => {
  const SNAP = { project: 'default', snapshot: { agent: 'ours', files: [{ path: 'agents/ours.md', content: AGENT_FILE }], tools: [], builtinTools: [], skills: [], teams: [], secrets: [] } };
  it('publish names the published template it replaces before asking; --json carries it', async () => {
    route({ [ME]: OWNER, 'POST /api/catalog/snapshot': SNAP, [REPL]: { replaces: { id: 'ct_test_00000002', title: 'Ours', published: '2026-11-24T10:00:00.000Z' } } });
    routes['POST /api/catalog/submissions'] = () => ({ status: 201, json: { ok: true, autoApproved: true, submission: { id: 'ct_new', status: 'published', scope: 'org' } } });
    const t = await run(['publish', 'ours'], [ME, 'POST /api/catalog/snapshot', REPL, 'POST /api/catalog/submissions'], { answers: ['y'] });
    expect(t.stdout).toContain('This replaces your published template "Ours" (published 2026-11-24).');
    expect(t.stdout.indexOf('This replaces')).toBeLessThan(t.stdout.indexOf('✓ Published'));
    const j = await run(['publish', 'ours', '--yes', '--json'], [ME, 'POST /api/catalog/snapshot', REPL, 'POST /api/catalog/submissions']);
    expect(JSON.parse(j.stdout.slice(j.stdout.indexOf('{"ok"'))).replaces).toEqual({ id: 'ct_test_00000002', title: 'Ours', published: '2026-11-24T10:00:00.000Z' });
  });
  it('unpublish: the Owner or Admin, after a y/N; n sends nothing; --yes', async () => {
    route({ [ME]: OWNER, [TPL]: { templates: [T1, T2] }, [UNPUB]: { ok: true, template: { id: 'ct_test_00000002', title: 'Ours', scope: 'org', status: 'unpublished' } } });
    const t = await run(['gallery', 'unpublish', 'Ours'], [ME, TPL, ME, UNPUB], { answers: ['y'] });
    expect(t.asked.join('')).toContain('Unpublish "Ours"? It leaves Gallery › Templates for your organization; agents already made from it keep their files.');
    expect(t.stdout).toContain('✓ Unpublished "Ours".');
    const n = await run(['gallery', 'unpublish', 'ct_test_00000002'], [ME, TPL, ME], { code: 1, answers: ['n'] });
    expect(n.stdout).toContain('Not unpublished.');
    await run(['gallery', 'unpublish', 'ours', '--yes'], [ME, TPL, ME, UNPUB]);
  });
  it('unpublish refused first: not the Owner or Admin; a template for everyone; the server\'s refusal as it is; usage', async () => {
    route({ [ME]: DEV, [TPL]: { templates: [T1, T2] } });
    let t = await run(['gallery', 'unpublish', 'Ours'], [ME, TPL, ME], { code: 1 });
    expect(t.stderr).toContain('Unpublish · the organization’s Owner or Admin unpublishes its Gallery templates');
    expect(t.asked).toHaveLength(0);
    route({ [ME]: OWNER });
    t = await run(['gallery', 'unpublish', 'greeter'], [ME, TPL, ME], { code: 1 });
    expect(t.stderr).toContain('Unpublish · a template for everyone is unpublished by AgentKubeApp staff');
    routes[UNPUB] = () => ({ status: 409, json: { error: 'this template changed meanwhile; reload the Gallery' } });
    t = await run(['gallery', 'unpublish', 'Ours', '--yes'], [ME, TPL, ME, UNPUB], { code: 1 });
    expect(t.stderr).toContain('this template changed meanwhile; reload the Gallery');
    seen = [];
    for (const argv of [['gallery', 'unpublish'], ['gallery', 'unpublish', 'a', 'b']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
    expect(seen).toHaveLength(0);
  });
});

describe('aka cloud-accounts: the records Deploy reads (list only)', () => {
  const REC = { id: 'ca_0123456789ab', provider: 'azure', account: 'contoso-sub', region: 'westeurope', status: 'connected', connectedAt: '2026-11-01T10:00:00.000Z', connectedBy: 'a@acme.test', secretRef: '${AZURE_CLIENT_SECRET}' };
  it('the rows (Deploy’s "<account> · connected"), --json, none, and the server’s labelled read refusal', async () => {
    route({ 'GET /api/cloud-accounts': { accounts: [REC, { ...REC, id: 'ca_1', provider: 'aws', account: '1234', region: undefined, status: 'pending', secretRef: undefined }] } });
    let t = await run(['cloud-accounts'], ['GET /api/cloud-accounts']);
    for (const s of ['azure', 'contoso-sub · connected · region westeurope · secret ${AZURE_CLIENT_SECRET} · by a@acme.test', 'aws', '1234 · pending', 'Records only: nothing here connects to a cloud.']) expect(t.stdout).toContain(s);
    seen = [];
    const j = io(); expect(await main(['cloud-accounts', '--json'], j)).toBe(0);
    expect(JSON.parse(j.stdout).accounts[0]).toEqual(REC);
    route({ 'GET /api/cloud-accounts': { accounts: [] } });
    t = await run(['cloud-accounts'], ['GET /api/cloud-accounts']);
    expect(t.stdout).toContain('No cloud accounts.');
    routes['GET /api/cloud-accounts'] = () => ({ status: 403, json: { error: 'forbidden', need: 'deploy.read', message: 'Cloud accounts · needs read on Deploy (you are QA)' } });
    t = await run(['cloud-accounts'], ['GET /api/cloud-accounts'], { code: 1 });
    expect(t.stderr).toContain('✗ Cloud accounts · needs read on Deploy (you are QA)');
    expect(t.stderr).not.toContain('Error 403');
    seen = [];
    expect(await main(['cloud-accounts', 'add'], io())).toBe(2);
    expect(seen).toHaveLength(0);
  });
});

describe('help', () => {
  it('a Gallery group; cloud-accounts under Release; each command’s usage', async () => {
    const t = io(); expect(await main(['help'], t)).toBe(0);
    expect(t.stdout).toMatch(/Gallery +gallery · gallery <template> · gallery create <template> · gallery unpublish <template> · publish <agent>/);
    expect(t.stdout).toMatch(/Release +env · env define <name> · cloud-accounts · deploy · golive · promote · rollback/);
    const h = io(); expect(await main(['help', 'gallery'], h)).toBe(0);
    for (const u of ['aka gallery [--kind all|agents|tools]', 'aka gallery <template> [--json]', 'aka gallery create <template>']) expect(h.stdout).toContain(u);
    const p = io(); expect(await main(['help', 'publish'], p)).toBe(0);
    expect(p.stdout).toContain('aka publish <agent> [--scope org|global]');
  });
});
