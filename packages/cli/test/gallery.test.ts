// Capability 27 (`aka gallery`, `aka gallery create`, `aka publish`) and 28 (`aka cloud-accounts`), each against a mock of
// the API: the calls, what is printed, the refusals before anything is asked, the y/N, and --json. Every request is checked
// for the bearer token and a valid CLI signature.
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
    for (const s of ['Greeter', '✓ Verified by AgentKubeApp', 'Support · AgentKubeApp · ct_test_00000001', 'Ours', '✓ Verified by Acme', 'HR · Acme · ct_test_00000002', 'tools: lookup-order, send_email', 'Signature check failed: the signature does not match']) expect(t.stdout).toContain(s);
    // console item #16: one badge per template that passed (none for the one that failed its check)
    expect(t.stdout.match(/Verified by/g)).toHaveLength(2);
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
  it('Preview by id, agent or title: publisher, the signature line, sample, built-in tools, secrets (set/missing), files; a v1 template\'s team names are not shown', async () => {
    route({ [ME]: OWNER, [TPL]: { templates: [T1, T2, T3] }, 'GET /api/connector/secrets': { keys: [{ name: 'ORDERS_TOKEN', status: 'missing' }] } });
    const t = await run(['gallery', 'greeter'], [ME, TPL, 'GET /api/connector/secrets']);
    for (const s of ['Greeter  ✓ Verified by AgentKubeApp  ct_test_00000001', 'Published by AgentKubeApp · Support · 2026-11-24', 'Signature checked: unchanged since it was approved', 'Hello!', 'Built-in tools', 'send_email', 'ORDERS_TOKEN  missing', 'agents/greeter.md', 'tools/lookup-order/TOOL.md', 'aka gallery create ct_test_00000001']) expect(t.stdout).toContain(s);
    expect(t.stdout).not.toContain('billing');
    const o = await run(['gallery', 'Ours'], [ME, TPL, 'GET /api/connector/secrets']);
    expect(o.stdout).toContain('Ours  ✓ Verified by Acme  ct_test_00000002');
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
    const t = await run(['agent', 'greeter', 'publish'], [ME, 'POST /api/catalog/snapshot', REPL, 'POST /api/catalog/submissions'], { answers: ['y'] });
    for (const s of ['Publish greeter to Gallery', 'This organization', 'Published at once, as you are its Owner or Admin; only your organization sees it.', 'agents/greeter.md', 'Never sent: members, emails, conversations, memory or knowledge.', '✓ Published. Your organization sees it in Gallery › Templates.']) expect(t.stdout).toContain(s);
    expect(t.asked.join('')).toContain('Publish greeter to your organization now (everyone in it sees it at once)?');
    expect(sent).toEqual({ agent: 'greeter', scope: 'org', title: 'Greeter', description: 'Greets customers', category: 'support' });
  });
  it('a member’s submission waits; everyone’s says AgentKubeApp approves it; n sends nothing', async () => {
    route({ [ME]: DEV, 'POST /api/catalog/snapshot': SNAP, 'POST /api/catalog/submissions': { ok: true, submission: { id: 'ct_x', status: 'pending', scope: 'org' } } });
    let t = await run(['agent', 'greeter', 'publish', '--title', 'Hi', '--description', 'D', '--category', 'sales', '--sample', 'S'], [ME, 'POST /api/catalog/snapshot', REPL, 'POST /api/catalog/submissions'], { answers: ['y'] });
    expect(t.asked.join('')).toContain('Submit greeter for your organization (its Owner or Admin approves it)?');
    expect(t.stdout).toContain('Sent. It waits for your organization’s Owner or Admin to approve it');
    expect(seen[3].body).toEqual({ agent: 'greeter', scope: 'org', title: 'Hi', description: 'D', category: 'sales', sample: 'S' });
    t = await run(['agent', 'greeter', 'publish', '--scope', 'global'], [ME, 'POST /api/catalog/snapshot', REPL], { code: 1, answers: ['n'] });
    expect(t.stdout).toContain('AgentKubeApp reviews it; every organization sees it, Verified.');
    expect(t.asked.join('')).toContain('Submit greeter for everyone (every organization, after AgentKubeApp approves it)?');
    expect(t.stdout).toContain('Not published.');
  });
  it('refused before anything is asked: no Agents write (the server’s words), an unknown agent, self-hosted; usage', async () => {
    route({ [ME]: DEV });
    routes['POST /api/catalog/snapshot'] = () => ({ status: 403, json: { error: 'forbidden', need: 'agents.write', project: 'default', message: 'Publish to Gallery · needs write on Agents (you are Viewer) in project default' } });
    let t = await run(['agent', 'greeter', 'publish'], [ME, 'POST /api/catalog/snapshot'], { code: 1 });
    // the server's words as they are: no full stop added
    expect(t.stderr).toContain('Publish to Gallery · needs write on Agents (you are Viewer) in project default\n');
    expect(t.asked).toHaveLength(0);
    routes['POST /api/catalog/snapshot'] = () => ({ status: 404, json: { error: 'no agent named nope' } });
    t = await run(['agent', 'nope', 'publish'], [ME, 'POST /api/catalog/snapshot'], { code: 1 });
    expect(t.stderr).toContain('no agent named nope\n');
    route({ [ME]: SELF });
    t = await run(['agent', 'greeter', 'publish'], [ME], { code: 1 });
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
    const t = await run(['agent', 'ours', 'publish'], [ME, 'POST /api/catalog/snapshot', REPL, 'POST /api/catalog/submissions'], { answers: ['y'] });
    expect(t.stdout).toContain('This replaces your published template "Ours" (published 2026-11-24).');
    expect(t.stdout.indexOf('This replaces')).toBeLessThan(t.stdout.indexOf('✓ Published'));
    const j = await run(['agent', 'ours', 'publish', '--yes', '--json'], [ME, 'POST /api/catalog/snapshot', REPL, 'POST /api/catalog/submissions']);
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

describe('aka gallery hide / show: Hide from our Gallery, as the console', () => {
  const HIDE = 'POST /api/account/orgs/acme/catalog/templates/ct_test_00000001/hide';
  const SHOW = 'POST /api/account/orgs/acme/catalog/templates/ct_test_00000001/show';
  const OURS = { ...T2, mine: true };
  it('hide: the Owner or Admin, a template not the organization\'s own, after a y/N; n sends nothing; --yes; --json', async () => {
    route({ [ME]: OWNER, [TPL]: { templates: [T1, OURS] }, [HIDE]: { ok: true, template: { id: 'ct_test_00000001', title: 'Greeter', scope: 'global', hidden: true } } });
    const t = await run(['gallery', 'hide', 'greeter'], [ME, TPL, ME, HIDE], { answers: ['y'] });
    expect(t.asked.join('')).toContain('Hide "Greeter" from your organization’s Gallery?');
    expect(t.stdout).toContain('✓ Hidden "Greeter" from your organization’s Gallery.');
    const n = await run(['gallery', 'hide', 'greeter'], [ME, TPL, ME], { code: 1, answers: ['n'] });
    expect(n.stdout).toContain('Not hidden.');
    const j = await run(['gallery', 'hide', 'greeter', '--yes', '--json'], [ME, TPL, ME, HIDE]);
    expect(JSON.parse(j.stdout).template.hidden).toBe(true);
  });
  it('show: the hidden one shows again; the list marks hidden templates', async () => {
    route({ [ME]: OWNER, [TPL]: { templates: [{ ...T1, hidden: true }, OURS] }, [SHOW]: { ok: true, template: { id: 'ct_test_00000001', title: 'Greeter', scope: 'global', hidden: false } } });
    const l = await run(['gallery'], [ME, TPL]);
    expect(l.stdout).toMatch(/Greeter .*Hidden/);
    expect(l.stdout).not.toMatch(/Ours .*Hidden/);
    const t = await run(['gallery', 'show', 'greeter', '--yes'], [ME, TPL, ME, SHOW]);
    expect(t.stdout).toContain('✓ "Greeter" shows in your organization’s Gallery again.');
  });
  it('refused first: not the Owner or Admin; the organization\'s own template; usage', async () => {
    route({ [ME]: DEV, [TPL]: { templates: [T1, OURS] } });
    let t = await run(['gallery', 'hide', 'greeter'], [ME, TPL, ME], { code: 1 });
    expect(t.stderr).toContain('Hide from our Gallery · the organization’s Owner or Admin hides or shows Gallery templates');
    expect(t.asked).toHaveLength(0);
    route({ [ME]: OWNER });
    t = await run(['gallery', 'hide', 'Ours'], [ME, TPL, ME], { code: 1 });
    expect(t.stderr).toContain('Hide from our Gallery · this is your organization’s own template: Unpublish it instead');
    seen = [];
    for (const argv of [['gallery', 'hide'], ['gallery', 'show', 'a', 'b']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
    expect(seen).toHaveLength(0);
  });
});

describe('unverified templates for everyone: the badge, the warning, the acceptance, publish --unverified', () => {
  const UBODY = { ...BODY, id: 'ct_test_00000004', title: 'Community', agent: 'community', publisher: 'Acme', unverified: true };
  const T4 = { id: 'ct_test_00000004', template: { body: UBODY, signature: 's', key: 'k' }, check: { ok: true }, verified: false, unverified: true };
  const UVIEW = { ...VIEW, plan: { ...VIEW.plan, agent: 'community' }, unverified: true };
  const SNAP = { project: 'default', snapshot: { agent: 'greeter', files: [{ path: 'agents/greeter.md', content: AGENT_FILE }, { path: 'tools/lookup-order/TOOL.md', content: 'x' }, { path: 'tools/lookup-order/run.js', content: 'x' }], tools: ['lookup-order', 'send_email'], builtinTools: ['send_email'], skills: [], teams: [], secrets: [] } };

  it('aka gallery shows Verified and Unverified; Preview shows the warning', async () => {
    route({ [ME]: OWNER, [TPL]: { templates: [T1, T4] }, 'GET /api/connector/secrets': { keys: [] } });
    const t = await run(['gallery'], [ME, TPL]);
    expect(t.stdout).toContain('✓ Verified by AgentKubeApp');
    expect(t.stdout).toContain('! Unverified');
    const p = await run(['gallery', 'community'], [ME, TPL, 'GET /api/connector/secrets']);
    expect(p.stdout).toContain('Community  ! Unverified  ct_test_00000004');
    expect(p.stdout).toContain('Unverified, use at your own risk');
    expect(p.stdout).toContain('Published by Acme');
  });

  it('create asks for the acceptance first (n creates nothing); --yes alone refuses; --accept-unverified sends acceptUnverified', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    route({ [ME]: OWNER, [TPL]: { templates: [T4] }, 'GET /api/connector/secrets': { keys: [] } });
    routes[CREATE] = (b) => { bodies.push(b as Record<string, unknown>); return (b as { dryRun?: boolean }).dryRun ? { json: { ok: true, ...UVIEW } } : { status: 201, json: { ok: true, agent: 'community', project: 'default', written: ['agents/community.md'] } }; };
    const no = await run(['gallery', 'create', 'community'], [ME, TPL, CREATE, 'GET /api/connector/secrets'], { code: 1, answers: ['n'] });
    expect(no.stdout).toContain('Unverified, use at your own risk');
    expect(no.asked[0]).toContain('I accept the risk of creating this agent from an unverified template');
    const y = await run(['gallery', 'create', 'community', '--yes'], [ME, TPL, CREATE, 'GET /api/connector/secrets'], { code: 1 });
    expect(y.stderr).toContain('--accept-unverified');
    bodies.length = 0;
    const ok = await run(['gallery', 'create', 'community'], [ME, TPL, CREATE, 'GET /api/connector/secrets', CREATE], { answers: ['y', 'y'] });
    expect(ok.asked).toHaveLength(2);
    expect(bodies[1]).toMatchObject({ template: 'ct_test_00000004', acceptUnverified: true });
    bodies.length = 0;
    await run(['gallery', 'create', 'community', '--accept-unverified', '--yes'], [ME, TPL, CREATE, 'GET /api/connector/secrets', CREATE]);
    expect(bodies[1]).toMatchObject({ acceptUnverified: true });
    // a verified template never sends it
    route({ [TPL]: { templates: [T1] } });
    bodies.length = 0;
    routes[CREATE] = (b) => { bodies.push(b as Record<string, unknown>); return (b as { dryRun?: boolean }).dryRun ? { json: { ok: true, ...VIEW } } : { status: 201, json: { ok: true, agent: 'greeter', project: 'default', written: [] } }; };
    await run(['gallery', 'create', 'greeter', '--yes'], [ME, TPL, CREATE, 'GET /api/connector/secrets', CREATE]);
    expect(bodies[1].acceptUnverified).toBeUndefined();
  });

  it('publish --unverified: for everyone, waits for AgentKubeApp staff even for the Owner, verification sent; with --scope org it is a usage mistake', async () => {
    let sent: Record<string, unknown> = {};
    route({ [ME]: OWNER, 'POST /api/catalog/snapshot': SNAP, [REPL]: { replaces: null } });
    routes['POST /api/catalog/submissions'] = (b) => { sent = b as Record<string, unknown>; return { status: 201, json: { ok: true, submission: { id: 'ct_x', status: 'pending', scope: 'global', verification: 'unverified' } } }; };
    const t = await run(['agent', 'greeter', 'publish', '--unverified'], [ME, 'POST /api/catalog/snapshot', REPL, 'POST /api/catalog/submissions'], { answers: ['y'] });
    expect(sent).toMatchObject({ agent: 'greeter', scope: 'global', verification: 'unverified' });
    for (const s of ['Everyone, unverified', 'AgentKubeApp staff approve it; every organization then sees it, marked Unverified', 'tools/lookup-order/run.js', 'Sent. It waits for AgentKubeApp to approve it (it is then marked Unverified)']) expect(t.stdout).toContain(s);
    expect(t.stdout).not.toContain('Owner or Admin approves');
    expect(t.asked[0]).toContain('for everyone, unverified (every organization, after AgentKubeApp staff approve it');
    // without --unverified, everyone's is verified as before (no verification sent)
    await run(['agent', 'greeter', 'publish', '--scope', 'global', '--yes'], [ME, 'POST /api/catalog/snapshot', REPL, 'POST /api/catalog/submissions']);
    expect(sent.verification).toBeUndefined();
    expect(await main(['agent', 'greeter', 'publish', '--scope', 'org', '--unverified'], io())).toBe(2);
  });
});

describe('aka cloud-accounts: the records Deploy reads (list only)', () => {
  const REC = { id: 'ca_0123456789ab', provider: 'azure', account: 'contoso-sub', region: 'westeurope', status: 'connected', connectedAt: '2026-11-01T10:00:00.000Z', connectedBy: 'a@acme.test', secretRef: '${AZURE_CLIENT_SECRET}' };
  it('the rows (Deploy’s "<account> · connected"), --json, none, and the server’s labelled read refusal', async () => {
    route({ 'GET /api/cloud-accounts': { accounts: [REC, { ...REC, id: 'ca_1', provider: 'aws', account: '1234', region: undefined, status: 'pending', secretRef: undefined }] } });
    let t = await run(['cloud-accounts'], ['GET /api/cloud-accounts']);
    for (const s of ['CLOUD ACCOUNT STATUS DETAILS', 'azure contoso-sub connected region westeurope · secret ${AZURE_CLIENT_SECRET} · by a@acme.test', 'aws 1234 pending', 'Records only: nothing here connects to a cloud.']) expect(t.stdout.replace(/\s+/g, ' ')).toContain(s);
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
    expect(t.stdout).toMatch(/Gallery +gallery · gallery <template> · gallery create <template> · gallery download <template> · gallery import <file.zip> · gallery unpublish <template> · gallery hide <template> · gallery show <template> · agent <name> publish/);
    expect(t.stdout).toMatch(/Release +env · env define <name> · env delete <name> · env names · env runtimes · cloud-accounts · agent <name> deploy <env> · golive · golive publish <env> · golive unpublish <env> · agent <name> promote <env> · agent <name> rollback <env>/);
    const h = io(); expect(await main(['help', 'gallery'], h)).toBe(0);
    for (const u of ['aka gallery [--kind all|agents|tools]', 'aka gallery <template> [--json]', 'aka gallery create <template>', 'aka gallery download <template>', 'aka gallery import <file.zip>']) expect(h.stdout).toContain(u);
    const p = io(); expect(await main(['help', 'publish'], p)).toBe(0);
    expect(p.stdout).toContain('aka agent <name> publish [--scope org|global]');
  });
});

describe('template v2: no hand-off team is sent; the setup notes (README.md) travel and are shown', () => {
  const HANDOFF_FILE = '---\nname: refunds\ndescription: Refunds\nbuilder:\n  handoff:\n    wait: 30s - 2m\n---\n\n# Step 1: Ask\nAsk.\n- if like "the amount is over $200" -> handoff\n- else -> step 2\n\n# Step 2: VIP\n- handoff: unassigned\n- else -> end\n';
  const NOTES = 'Refunds over $200 go to a person: create a Finance team and set it as the hand-off.\nVIP customers in step 2 go to a person too.\n';
  const V2 = { v: 2, id: 'ct_test_00000005', scope: 'org', org: 'acme', title: 'Refunds', description: 'Refunds', category: 'support', publisher: 'Acme', published: '2026-12-06T10:00:00.000Z', agent: 'refunds', files: [{ path: 'agents/refunds.md', content: HANDOFF_FILE }, { path: 'agents/refunds/README.md', content: NOTES }], tools: [], builtinTools: [], skills: [], handoffs: 2, secrets: [] };
  const T5 = { id: 'ct_test_00000005', template: { body: V2, signature: 's', key: 'k' }, check: { ok: true }, verified: false };
  const RVIEW = { project: 'default', plan: { agent: 'refunds', tools: {}, skills: {} }, state: { agent: 'free', tools: {}, skills: {}, ok: true }, builtinTools: [], secrets: [], teams: [], handoffs: 2, readme: NOTES };
  const SNAP = { project: 'default', readmeFrom: 'publish', snapshot: { agent: 'refunds', files: [{ path: 'agents/refunds.md', content: HANDOFF_FILE }, { path: 'agents/refunds/README.md', content: NOTES }], tools: [], builtinTools: [], skills: [], teams: [], handoffs: 2, secrets: [] } };

  it('Preview shows the hand-offs to set up and the setup notes', async () => {
    route({ [ME]: OWNER, [TPL]: { templates: [T5] } });
    const t = await run(['gallery', 'refunds'], [ME, TPL]);
    for (const s of ['Hand-offs to set up: 2', 'unassigned queue until you set your own team', 'Setup notes (README.md)', '    Refunds over $200 go to a person: create a Finance team and set it as the hand-off.', '    VIP customers in step 2 go to a person too.', 'agents/refunds/README.md']) expect(t.stdout).toContain(s);
  });

  it('create prints the setup notes and the hand-offs to set up after creating', async () => {
    route({ [ME]: OWNER, [TPL]: { templates: [T5] } });
    routes[CREATE] = (b) => ((b as { dryRun?: boolean }).dryRun ? { json: { ok: true, ...RVIEW } } : { status: 201, json: { ok: true, agent: 'refunds', project: 'default', written: ['agents/refunds/README.md', 'agents/refunds.md'], handoffs: 2, readme: NOTES } });
    const t = await run(['gallery', 'create', 'refunds', '--yes'], [ME, TPL, CREATE, CREATE]);
    const after = t.stdout.slice(t.stdout.indexOf('✓ Created refunds'));
    for (const s of ['agents/refunds/README.md', 'Before you use this agent:', '    Refunds over $200 go to a person', 'Hand-offs to set up: 2', 'They go to the Inbox\'s unassigned queue until you set your own team']) expect(after).toContain(s);
    expect(after.indexOf('Before you use this agent:')).toBeLessThan(after.indexOf('Hand-offs to set up: 2'));
  });

  it('publish --readme sends the notes to the snapshot and the submission; the summary says where they come from and that teams are never sent', async () => {
    route({ [ME]: OWNER, 'POST /api/catalog/snapshot': SNAP, 'POST /api/catalog/submissions': { ok: true, submission: { id: 'ct_n', status: 'published', scope: 'org' } } });
    const t = await run(['agent', 'refunds', 'publish', '--readme', NOTES, '--yes'], [ME, 'POST /api/catalog/snapshot', REPL, 'POST /api/catalog/submissions']);
    for (const s of ['agents/refunds/README.md', 'Setup notes (README.md): given at publish', 'Hand-offs to set up: 2', 'Hand-off teams are never sent: customers set up their own.']) expect(t.stdout).toContain(s);
    expect(t.stdout).not.toContain('Teams it hands off to');
    expect(seen[1].body).toEqual({ agent: 'refunds', readme: NOTES });
    expect(seen[3].body).toMatchObject({ agent: 'refunds', readme: NOTES });
  });

  it('publish --readme-file reads the file; the repository\'s README.md is named, and typed notes are then not sent', async () => {
    const file = path.join(home, 'setup.md');
    writeFileSync(file, NOTES);
    route({ [ME]: OWNER, 'POST /api/catalog/snapshot': { ...SNAP, readmeFrom: 'repository' }, 'POST /api/catalog/submissions': { ok: true, submission: { id: 'ct_n', status: 'published', scope: 'org' } } });
    const t = await run(['agent', 'refunds', 'publish', '--readme-file', file, '--yes'], [ME, 'POST /api/catalog/snapshot', REPL, 'POST /api/catalog/submissions']);
    expect(seen[1].body).toEqual({ agent: 'refunds', readme: NOTES });
    expect(t.stdout).toContain('Setup notes (README.md): from agents/refunds/README.md');
    expect((seen[3].body as Record<string, unknown>).readme).toBeUndefined();
  });

  it('refused: the server\'s words when an agent hands off without notes; both flags, or a file it cannot read, are usage mistakes', async () => {
    route({ [ME]: OWNER });
    routes['POST /api/catalog/snapshot'] = () => ({ status: 400, json: { error: 'This agent hands off to a team. Add a README (setup notes) that says what each hand-off is for and what the customer should set up; customers set up their own teams.' } });
    const t = await run(['agent', 'refunds', 'publish'], [ME, 'POST /api/catalog/snapshot'], { code: 1 });
    expect(t.stderr).toContain('This agent hands off to a team. Add a README (setup notes)');
    expect(t.asked).toHaveLength(0);
    seen = [];
    for (const argv of [['agent', 'refunds', 'publish', '--readme', 'x', '--readme-file', 'y'], ['agent', 'refunds', 'publish', '--readme-file', path.join(home, 'missing.md')]]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
    expect(seen).toHaveLength(0);
  });
});

describe('console item #16: the three badge words, as the console\'s template page', () => {
  it('the server\'s badge (or, from an older server, the signed body): Verified by AgentKubeApp, Verified by <org>, Unverified', async () => {
    const ORG = { ...T2, template: { ...T2.template, body: { ...T2.template.body, verifiedBy: 'org' } }, badge: 'org' };
    const UNV = { id: 'ct_test_00000004', template: { body: { ...BODY, id: 'ct_test_00000004', title: 'Community', agent: 'community', publisher: 'Acme', unverified: true }, signature: 's', key: 'k' }, check: { ok: true }, verified: false, unverified: true, badge: 'unverified' };
    route({ [ME]: OWNER, [TPL]: { templates: [{ ...T1, badge: 'agentkubeapp' }, ORG, UNV, T3] }, 'GET /api/connector/secrets': { keys: [] } });
    const t = await run(['gallery'], [ME, TPL]);
    for (const s of ['Greeter  ✓ Verified by AgentKubeApp ·', 'Ours  ✓ Verified by Acme ·', 'Community  ! Unverified ·']) expect(t.stdout).toContain(s);
    expect(t.stdout).toContain('Changed  Support');
    for (const [name, line] of [['greeter', 'Greeter  ✓ Verified by AgentKubeApp  ct_test_00000001'], ['ours', 'Ours  ✓ Verified by Acme  ct_test_00000002'], ['community', 'Community  ! Unverified  ct_test_00000004']]) {
      const p = await run(['gallery', name], [ME, TPL, 'GET /api/connector/secrets']);
      expect(p.stdout).toContain(line);
    }
    // an organization template signed before verifiedBy, from a server that sends no badge: still Verified by <org>
    route({ [ME]: OWNER, [TPL]: { templates: [T2] } });
    expect((await run(['gallery'], [ME, TPL])).stdout).toContain('Ours  ✓ Verified by Acme ·');
  });
});

describe('aka gallery download and import: the template page\'s Download package and the Gallery\'s Import package', () => {
  const PKG = 'GET /api/account/orgs/acme/catalog/templates/ct_test_00000001/package';
  const IMPORT = 'POST /api/catalog/import';
  it('download: saves the server\'s zip (base64) under --out; an existing file is never replaced; usage mistakes send nothing', async () => {
    route({ [ME]: OWNER, [TPL]: { templates: [T1] }, [PKG]: { id: 'ct_test_00000001', filename: 'greeter-ct_test_00000001.zip', package: Buffer.from('PK zip').toString('base64') } });
    const out = path.join(home, 'greeter.zip');
    const t = await run(['gallery', 'download', 'greeter', '--out', out], [ME, TPL, ME, PKG]);
    expect(t.stdout).toContain(`Saved Greeter as ${out}`);
    expect(readFileSync(out, 'utf8')).toBe('PK zip');
    const again = await run(['gallery', 'download', 'greeter', '--out', out], [ME, TPL, ME, PKG], { code: 1 });
    expect(again.stderr).toContain('already exists');
    seen = [];
    for (const argv of [['gallery', 'download'], ['gallery', 'download', 'a', 'b']]) expect(await main(argv, io()), argv.join(' ')).toBe(2);
    expect(seen).toHaveLength(0);
  });
  it('import: the server\'s dry run with who published it, then y/N, then Create on the import route with the package', async () => {
    const file = path.join(home, 'greeter.zip');
    writeFileSync(file, 'PK package');
    const bodies: Array<Record<string, unknown>> = [];
    route({ 'GET /api/connector/secrets': { keys: [] } });
    routes[IMPORT] = (b) => { bodies.push(b as Record<string, unknown>); return (b as { dryRun?: boolean }).dryRun ? { json: { ok: true, ...VIEW, template: T1.template, publisher: 'Helpers Inc' } } : { status: 201, json: { ok: true, agent: 'greeter-2', project: 'default', written: ['agents/greeter-2.md'] } }; };
    const t = await run(['gallery', 'import', file, '--agent', 'greeter-2'], [IMPORT, 'GET /api/connector/secrets', IMPORT], { answers: ['y'] });
    for (const s of ['Create “Greeter” in this project', 'Published by Helpers Inc', '✓ Created greeter-2 in project default']) expect(t.stdout).toContain(s);
    expect(bodies).toEqual([{ package: Buffer.from('PK package').toString('base64'), names: { agent: 'greeter-2' }, dryRun: true }, { package: Buffer.from('PK package').toString('base64'), names: { agent: 'greeter-2' } }]);
  });
  it('import: an unsigned or changed package is the server\'s refusal, before anything is asked; a missing file is a usage error', async () => {
    const file = path.join(home, 'bad.zip');
    writeFileSync(file, 'PK');
    routes[IMPORT] = () => ({ status: 400, json: { error: 'This package is not signed. Import only a package downloaded from a Gallery; a changed or unsigned package cannot be created here.', reason: 'unsigned' } });
    const t = await run(['gallery', 'import', file], [IMPORT], { code: 1 });
    expect(t.stderr).toContain('This package is not signed');
    expect(t.asked).toHaveLength(0);
    seen = [];
    expect(await main(['gallery', 'import', path.join(home, 'nope.zip')], io())).toBe(2);
    expect(await main(['gallery', 'import'], io())).toBe(2);
    expect(seen).toHaveLength(0);
  });
});
