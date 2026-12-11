// Step 3A: `aka env delete | names | runtimes`, `aka monitor --by-environment | --stats` and `aka features`, each against a
// mock of AgentKubeApp's API: the operation it calls, the console's words, the refusals and --json. Every request is checked
// for the bearer token and a valid CLI signature.
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkCliRequest, loadOrCreateKey, updateConfig, words, NO_ENVIRONMENTS_YET_CLI, environmentsErrorText } from '@agentkubeapp/core';
import { main, type Io } from '../src/cli.js';
import { command } from '../src/commands.js';

type Reply = { status?: number; json?: unknown };
type Seen = { method: string; path: string; query: string; signed: boolean; bearer: string | undefined };

let server: Server; let base: string; let home: string; let publicKey: string;
let routes: Record<string, (url: URL) => Reply>;
let seen: Seen[];

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-s3a-'));
  publicKey = loadOrCreateKey(home).publicKey;
  routes = {}; seen = [];
  server = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d)); req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const p = url.pathname.replace(/^\/console/, '');
      const signed = checkCliRequest({ headers: (n) => req.headers[n] as string | undefined, method: req.method ?? '', path: p + url.search, body: raw, publicKey, seen: () => false }).ok;
      seen.push({ method: req.method ?? '', path: p, query: url.search, signed, bearer: req.headers.authorization });
      const h = routes[`${req.method} ${p}`];
      const r: Reply = h ? h(url) : { status: 404, json: { error: `no route ${req.method} ${p}` } };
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
    open: () => undefined,
    onInterrupt: () => () => undefined,
    env: { AGENTKUBEAPP_HOME: home, NO_COLOR: '1' } as NodeJS.ProcessEnv,
  };
  return o;
}
const route = (r: Record<string, unknown>) => { for (const [k, v] of Object.entries(r)) routes[k] = () => ({ json: v }); };
async function run(argv: string[], want: string[], o: { code?: number; answers?: string[] } = {}) {
  updateConfig({ base, token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
  const t = io(o.answers);
  const code = await main([...argv, '--plain'], t);
  expect(code, t.stderr).toBe(o.code ?? 0);
  expect(seen.map((s) => `${s.method} ${s.path}`)).toEqual(want);
  expect(seen.every((s) => s.signed && s.bearer === 'Bearer tok')).toBe(true);
  return t;
}

const RT = (id: string, environment: string, o: Record<string, unknown> = {}) => ({ id, name: id, environment, lastHeartbeat: new Date(Date.now() - 120_000).toISOString(), counts: { agents: 1 }, ...o });
const DEF = (name: string, runtimes: unknown[] = []) => ({ org: 'acme', name, tags: {}, target: 'docker', components: ['runtime'], urls: {}, created: '', by: '', updated: '', runtimes });
const ROW = (name: string, implicit = false) => ({ name, where: 'Docker', version: '—', conn: 'waiting', target: 'docker', components: ['runtime'], implicit, branchless: true });
const ALLOW = { allowed: true, title: '+ Define environment' };
const VIEW = {
  current: 'local', environments: [], defined: { environments: [DEF('dev'), DEF('qa2')], unassigned: [RT('laptop', 'local')] }, names: ['dev', 'qa2', 'local'],
  rows: [ROW('dev'), ROW('qa2'), ROW('local', true)], choices: { local: ['local'], cloud: ['dev', 'qa2'] }, prod: [],
  can: { define: ALLOW, defineProd: ALLOW, deploy: { allowed: true, reason: '' }, deployProd: { allowed: true, reason: '' } },
};

describe('aka env delete (Deploy › Environments › Delete)', () => {
  it('asks the console\'s confirm, then DELETE /api/org/environments/:name', async () => {
    route({ 'GET /api/environments': VIEW, 'DELETE /api/org/environments/qa2': { ok: true } });
    const t = await run(['env', 'delete', 'qa2'], ['GET /api/environments', 'DELETE /api/org/environments/qa2'], { answers: ['y'] });
    expect(t.asked[0]).toContain('Delete the environment qa2? Its runtime keeps running; only the definition goes.');
    expect(t.stdout).toContain(words('env.delete.done', 'cli', { name: 'qa2' }));
    expect(seen[0].query).toBe('?view=1');
  });

  it('no: nothing is deleted; --yes does not ask; --json prints the answer', async () => {
    route({ 'GET /api/environments': VIEW, 'DELETE /api/org/environments/qa2': { ok: true } });
    let t = await run(['env', 'delete', 'qa2'], ['GET /api/environments'], { answers: ['n'], code: 1 });
    expect(t.stdout).toContain('Not deleted.');
    seen = [];
    t = await run(['env', 'delete', 'qa2', '--yes', '--json'], ['GET /api/environments', 'DELETE /api/org/environments/qa2']);
    expect(t.asked).toEqual([]);
    expect(JSON.parse(t.stdout.trim())).toEqual({ ok: true });
  });

  it('refuses an environment only reported by its runtime (the console offers no Delete there), and an unknown one', async () => {
    route({ 'GET /api/environments': VIEW });
    let t = await run(['env', 'delete', 'local'], ['GET /api/environments'], { code: 1 });
    expect(t.stderr).toContain(words('env.delete.implicit', 'cli', { name: 'local' }));
    seen = [];
    t = await run(['env', 'delete', 'nope'], ['GET /api/environments'], { code: 2 });
    expect(t.stderr).toContain('No environment named nope.');
  });

  it('prints the server\'s refusal as it words it', async () => {
    route({ 'GET /api/environments': VIEW });
    routes['DELETE /api/org/environments/dev'] = () => ({ status: 403, json: { error: 'forbidden', message: 'This · needs delete on Deploy (you are Viewer)' } });
    const t = await run(['env', 'delete', 'dev', '--yes'], ['GET /api/environments', 'DELETE /api/org/environments/dev'], { code: 1 });
    expect(t.stderr).toContain('This · needs delete on Deploy (you are Viewer)');
  });

  it('says why when the definitions cannot be read (no control plane)', async () => {
    route({ 'GET /api/environments': { ...VIEW, defined: null, definedError: 'no control plane configured (AGENTKUBEAPP_CONTROL_URL)' } });
    const t = await run(['env', 'delete', 'dev'], ['GET /api/environments'], { code: 1 });
    expect(t.stderr).toContain('no control plane configured');
  });
});

describe('aka env names (Settings › Organization › Environments)', () => {
  it('each name, declared or not, and its runtimes (the chip count)', async () => {
    route({ 'GET /api/org/environments': { environments: ['dev', 'local', 'qa2'], declared: ['dev', 'qa2'] }, 'GET /api/org/runtimes': { runtimes: [RT('a', 'local'), RT('b', 'local'), RT('c', 'dev')], environments: [] } });
    const t = await run(['env', 'names'], ['GET /api/environments', 'GET /api/org/environments', 'GET /api/org/runtimes']);
    expect(t.stdout).toMatch(/ENVIRONMENT\s+DECLARED\s+RUNTIMES/);
    expect(t.stdout).toMatch(/dev\s+yes\s+1/);
    expect(t.stdout).toMatch(/local\s+—\s+2/);
  });

  it('none yet: the CLI\'s line; --json: the answer', async () => {
    route({ 'GET /api/org/environments': { environments: [], declared: [] }, 'GET /api/org/runtimes': { runtimes: [], environments: [] } });
    const t = await run(['env', 'names'], ['GET /api/environments', 'GET /api/org/environments', 'GET /api/org/runtimes']);
    expect(t.stdout).toContain(NO_ENVIRONMENTS_YET_CLI);
    seen = [];
    const j = await run(['env', 'names', '--json'], ['GET /api/environments', 'GET /api/org/environments', 'GET /api/org/runtimes']);
    expect(JSON.parse(j.stdout.trim())).toEqual({ environments: [], declared: [], runtimes: [] });
  });
});

describe('aka env <name> still shows an environment named delete, names or runtimes', () => {
  it('the environment comes first; the words run their command only when none is called so', async () => {
    route({ 'GET /api/environments': { ...VIEW, defined: { ...VIEW.defined, environments: [DEF('names'), DEF('runtimes')] }, rows: [ROW('names'), ROW('runtimes'), ROW('delete', true)] } });
    for (const n of ['names', 'runtimes', 'delete']) {
      seen = [];
      const t = await run(['env', n, '--json'], ['GET /api/environments', 'GET /api/environments']);
      expect(JSON.parse(t.stdout.trim())).toMatchObject({ name: n });
    }
    seen = [];
    route({ 'GET /api/environments': VIEW });
    const u = await run(['env', 'delete'], ['GET /api/environments'], { code: 2 });
    expect(u.stderr).toContain(command('env delete')!.usage);
  });

  it('a usage mistake lists every env command', async () => {
    const u = await run(['env', 'a', 'b'], [], { code: 2 });
    for (const n of ['env', 'env define', 'env delete', 'env names', 'env runtimes']) expect(u.stderr).toContain(command(n)!.usage);
  });
});

describe('aka env runtimes (Settings › Engine\'s gateway rows)', () => {
  it('the definitions\' runtimes with their environment, those of none with —', async () => {
    route({ 'GET /api/org/environments/defined': { environments: [DEF('dev', [RT('rt-dev', 'dev', { version: '1.4.0', host: 'vm1' })])], unassigned: [RT('rt-lap', 'local')] } });
    const t = await run(['env', 'runtimes'], ['GET /api/environments', 'GET /api/connector', 'GET /api/org/environments/defined']);
    expect(t.stdout).toMatch(/NAME\s+ENVIRONMENT\s+VERSION\s+HEARTBEAT\s+HOST/);
    expect(t.stdout).toMatch(/rt-dev\s+dev\s+1\.4\.0\s+.+\s+vm1/);
    expect(t.stdout).toMatch(/rt-lap\s+—\s+—/);
  });

  it('falls back to GET /api/org/runtimes as the console does, and says when none has checked in', async () => {
    routes['GET /api/org/environments/defined'] = () => ({ status: 400, json: { error: 'not here' } });
    route({ 'GET /api/org/runtimes': { runtimes: [RT('rt-x', 'qa')], environments: ['qa'] } });
    let t = await run(['env', 'runtimes', '--json'], ['GET /api/environments', 'GET /api/connector', 'GET /api/org/environments/defined', 'GET /api/org/runtimes']);
    expect(JSON.parse(t.stdout.trim()).runtimes[0]).toMatchObject({ id: 'rt-x', environment: 'qa' });
    seen = [];
    route({ 'GET /api/org/runtimes': { runtimes: [], environments: [] } });
    t = await run(['env', 'runtimes'], ['GET /api/environments', 'GET /api/connector', 'GET /api/org/environments/defined', 'GET /api/org/runtimes']);
    expect(t.stdout).toContain(words('env.runtimes.none', 'cli'));
  });

  it('when neither can be read: the paired gateways, as Engine lists them (no error); a paired gateway no runtime names is listed too', async () => {
    const GW = (id: string, label: string, version: string) => ({ id, label, version, state: 'online', lastSeen: new Date().toISOString(), created: '', tools: [] });
    route({ 'GET /api/connector': { available: true, max: 3, connectors: [GW('gw-1', 'mac-mini', 'v1.2.0')] } });
    routes['GET /api/org/environments/defined'] = () => ({ status: 400, json: { error: 'not here' } });
    routes['GET /api/org/runtimes'] = () => ({ status: 500, json: { error: 'down' } });
    let t = await run(['env', 'runtimes'], ['GET /api/environments', 'GET /api/connector', 'GET /api/files/gateways.yaml', 'GET /api/org/environments/defined', 'GET /api/org/runtimes']);
    expect(t.stdout).toMatch(/mac-mini\s+—\s+1\.2\.0/);
    seen = [];
    route({ 'GET /api/org/environments/defined': { environments: [DEF('dev', [RT('rt-dev', 'dev')])], unassigned: [] } });
    t = await run(['env', 'runtimes', '--json'], ['GET /api/environments', 'GET /api/connector', 'GET /api/files/gateways.yaml', 'GET /api/org/environments/defined']);
    expect(JSON.parse(t.stdout.trim()).runtimes.map((r: { id: string }) => r.id)).toEqual(['rt-dev', 'gw-1']);
  });

  // step 3A fix: a paired gateway's name and environment from gateways.yaml, as Settings › Execution & Gateway shows them
  const GWS = (id: string, label: string) => ({ id, label, version: 'v0.1.0', state: 'online', lastSeen: new Date().toISOString(), created: '', tools: [] });
  const TAGS = 'gateways:\n  gw-1:\n    name: e2e-gw\n    tags:\n      environment: dev\n      project: default\n';
  it('a paired gateway\'s row takes its name and environment tag from gateways.yaml', async () => {
    route({ 'GET /api/connector': { available: true, max: 3, connectors: [GWS('gw-1', 'f78bbd121973')] }, 'GET /api/files/gateways.yaml': { content: TAGS } });
    routes['GET /api/org/environments/defined'] = () => ({ status: 400, json: { error: 'no control plane configured (AGENTKUBEAPP_CONTROL_URL)' } });
    routes['GET /api/org/runtimes'] = () => ({ status: 400, json: { error: 'no control plane configured (AGENTKUBEAPP_CONTROL_URL)' } });
    const want = ['GET /api/environments', 'GET /api/connector', 'GET /api/files/gateways.yaml', 'GET /api/org/environments/defined', 'GET /api/org/runtimes'];
    let t = await run(['env', 'runtimes'], want);
    expect(t.stdout).toMatch(/e2e-gw\s+dev\s+0\.1\.0/);
    expect(t.stdout).not.toContain('f78bbd121973');
    seen = [];
    t = await run(['env', 'runtimes', '--json'], want);
    expect(JSON.parse(t.stdout.trim()).runtimes).toEqual([expect.objectContaining({ id: 'gw-1', name: 'e2e-gw', environment: 'dev', version: '0.1.0' })]);
  });

  it('a runtime row whose id is a paired gateway takes the same; other runtimes keep theirs', async () => {
    route({
      'GET /api/connector': { available: true, max: 3, connectors: [GWS('gw-1', 'mac-mini')] }, 'GET /api/files/gateways.yaml': { content: TAGS },
      'GET /api/org/environments/defined': { environments: [DEF('qa', [RT('gw-1', 'qa'), RT('rt-qa', 'qa')])], unassigned: [] },
    });
    const t = await run(['env', 'runtimes', '--json'], ['GET /api/environments', 'GET /api/connector', 'GET /api/files/gateways.yaml', 'GET /api/org/environments/defined']);
    const rs = JSON.parse(t.stdout.trim()).runtimes;
    expect(rs).toEqual([expect.objectContaining({ id: 'gw-1', name: 'e2e-gw', environment: 'dev' }), expect.objectContaining({ id: 'rt-qa', name: 'rt-qa', environment: 'qa' })]);
  });

  it('gateways.yaml can\'t be read: quietly the rows as before', async () => {
    route({ 'GET /api/connector': { available: true, max: 3, connectors: [GWS('gw-1', 'mac-mini')] } });
    routes['GET /api/files/gateways.yaml'] = () => ({ status: 500, json: { error: 'down' } });
    routes['GET /api/org/environments/defined'] = () => ({ status: 400, json: { error: 'not here' } });
    routes['GET /api/org/runtimes'] = () => ({ status: 400, json: { error: 'not here' } });
    const t = await run(['env', 'runtimes'], ['GET /api/environments', 'GET /api/connector', 'GET /api/files/gateways.yaml', 'GET /api/org/environments/defined', 'GET /api/org/runtimes']);
    expect(t.stdout).toMatch(/mac-mini\s+—\s+0\.1\.0/);
    expect(t.stderr).toBe('');
  });
});

describe('aka env names when the names can\'t be read (step 3A fix)', () => {
  const NO_CP = 'no control plane configured (AGENTKUBEAPP_CONTROL_URL)';
  // the two reads go out together; the first refusal answers, so wait for both before the next run
  const names = async (argv: string[]) => {
    updateConfig({ base, token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
    const t = io();
    const code = await main([...argv, '--plain'], t).catch((e: Error) => e);
    for (let i = 0; i < 100 && seen.length < 3; i++) await new Promise((r) => setTimeout(r, 10));
    expect(seen.map((s) => `${s.method} ${s.path}`).sort()).toEqual(['GET /api/environments', 'GET /api/org/environments', 'GET /api/org/runtimes']);
    expect(seen.every((s) => s.signed && s.bearer === 'Bearer tok')).toBe(true);
    seen = [];
    return { t, code };
  };
  it('prints the console\'s line on stderr (as aka env does), exit 1; --json: the error', async () => {
    routes['GET /api/org/environments'] = () => ({ status: 400, json: { error: NO_CP } });
    routes['GET /api/org/runtimes'] = () => ({ status: 400, json: { error: NO_CP } });
    const { t, code } = await names(['env', 'names']);
    expect(code).toBe(1);
    expect(t.stderr).toContain(environmentsErrorText(NO_CP));
    expect(t.stderr).not.toContain('Error 400');
    expect(t.stdout).toBe('');
    const j = await names(['env', 'names', '--json']);
    expect(j.code).toBe(1);
    expect(JSON.parse(j.t.stdout.trim())).toEqual({ error: NO_CP });
  });

  it('a sign-in that ran out still says so (not the environments line)', async () => {
    routes['GET /api/org/environments'] = () => ({ status: 401, json: { error: 'unauthorized' } });
    route({ 'GET /api/org/runtimes': { runtimes: [], environments: [] } });
    const { t, code } = await names(['env', 'names']);
    expect(code).not.toBe(0);
    expect(t.stderr).not.toContain('Environments live in your AgentKubeApp account');
  });
});

describe('aka monitor --by-environment and --stats (Monitor\'s other numbers)', () => {
  const ENVS = { current: 'local', environments: [
    { environment: 'dev', conversations: 4, byTag: {}, cost: 0.1234, costByTag: {}, calls: 9, unpriced: 0, lastActivity: new Date().toISOString() },
    { environment: null, conversations: 2, byTag: {}, cost: 0, costByTag: {}, calls: 3, unpriced: 3 },
  ] };
  it('per environment: GET /api/stats/environments, the console\'s cost words, the unrecorded row', async () => {
    route({ 'GET /api/stats/environments': ENVS });
    const t = await run(['monitor', '--by-environment'], ['GET /api/stats/environments']);
    expect(seen[0].query).toBe('');
    expect(t.stdout).toContain(`Monitor · ${words('monitor.environments', 'cli')} · this runtime: local`);
    expect(t.stdout).toContain('this runtime: local');
    expect(t.stdout).toMatch(/Env\s+Conversations\s+Calls\s+Cost\s+Last activity/);
    expect(t.stdout).toMatch(/dev\s+4\s+9\s+\$0\.12/);
    expect(t.stdout).toMatch(/not recorded\s+2\s+3\s+no price/);
  });

  it('with an agent: ?agent= (as Go live asks); --json: the answer; a window or --stats with it is a usage mistake', async () => {
    route({ 'GET /api/stats/environments': ENVS });
    const t = await run(['monitor', 'support', '--by-environment', '--json'], ['GET /api/stats/environments']);
    expect(seen[0].query).toBe('?agent=support');
    expect(JSON.parse(t.stdout.trim())).toEqual(ENVS);
    seen = [];
    let u = await run(['monitor', '--by-environment', '--window', '7d'], [], { code: 2 });
    expect(u.stderr).toContain(command('monitor environments')!.usage);
    u = await run(['monitor', '--by-environment', '--stats'], [], { code: 2 });
    expect(u.stderr).toContain(command('monitor stats')!.usage);
  });

  it('--stats: GET /api/stats, per agent: conversations, the last one, by source', async () => {
    route({ 'GET /api/stats': { agents: { support: { sessions: 5, lastSessionAt: new Date().toISOString(), sources: { widget: 3, cli: 2 } }, faq: { sessions: 0, lastSessionAt: '' } } } });
    const t = await run(['monitor', '--stats'], ['GET /api/stats']);
    expect(t.stdout).toContain('Conversations per agent');
    expect(t.stdout).toMatch(/Agent\s+Conversations\s+Last conversation\s+Sources/);
    expect(t.stdout).toMatch(/support\s+5\s+.+widget 3 · cli 2/);
    expect(t.stdout).toMatch(/faq\s+0\s+—\s+—/);
    seen = [];
    route({ 'GET /api/stats': { agents: {} } });
    expect((await run(['monitor', '--stats'], ['GET /api/stats'])).stdout).toContain('No conversations yet.');
    seen = [];
    await run(['monitor', 'support', '--stats'], [], { code: 2 });
  });
});

describe('aka features (the feature flags the console reads)', () => {
  it('the flags in force (effective first), sorted; --json: the answer', async () => {
    const body = { features: { monitor: 'on', gallery: 'on' }, effective: { monitor: 'off', gallery: 'on', alm: 'preview' } };
    route({ 'GET /api/features': body });
    const t = await run(['features'], ['GET /api/features']);
    expect(t.stdout).toContain('Feature flags');
    expect(t.stdout).toMatch(/FEATURE\s+STATE/);
    expect(t.stdout.indexOf('alm')).toBeLessThan(t.stdout.indexOf('gallery'));
    expect(t.stdout).toMatch(/monitor\s+off/);
    seen = [];
    const j = await run(['features', '--json'], ['GET /api/features']);
    expect(JSON.parse(j.stdout.trim())).toEqual(body);
  });

  it('without effective: the code\'s states; a runtime without the route: the console keeps its defaults', async () => {
    route({ 'GET /api/features': { features: { monitor: 'on' } } });
    expect((await run(['features'], ['GET /api/features'])).stdout).toMatch(/monitor\s+on/);
    seen = [];
    delete routes['GET /api/features'];
    const t = await run(['features'], ['GET /api/features'], { code: 1 });
    expect(t.stderr).toContain(words('features.missing', 'cli'));
  });
});
