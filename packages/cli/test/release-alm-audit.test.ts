// Release (TP14–TP18, R6, R7, R10): `aka alm`, `aka alm connect | disconnect`, `aka gateway deploy | deploys | update --via
// | rollback`, `aka audit [export]`, `aka env protect | unprotect`, `--env` on roles, against a stand-in of the API:
// the routes called, the bodies sent, the words printed and the exit codes (0 done, 1 refused, 2 usage).
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadOrCreateKey, updateConfig, words } from '@agentkubeapp/core';
import { main, type Io } from '../src/cli.js';

let server: Server; let base: string; let home: string;
/** The stand-in's answers by "METHOD /path" (a function gets the query and body); status other than 200 in `codes`. */
let routes: Record<string, unknown>;
let codes: Record<string, number>;
let seen: string[]; let bodies: Record<string, unknown>; let queries: Record<string, string>;

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-a13-'));
  loadOrCreateKey(home);
  routes = {}; codes = {}; seen = []; bodies = {}; queries = {};
  server = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d)); req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const k = `${req.method} ${url.pathname.replace(/^\/console/, '')}`;
      seen.push(k); queries[k] = url.search;
      if (raw) bodies[k] = JSON.parse(raw);
      let r = routes[k];
      if (typeof r === 'function') r = (r as () => unknown)();
      if (r instanceof Uint8Array) { res.writeHead(200, { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }); res.end(Buffer.from(r)); return; }
      res.writeHead(r === undefined ? 404 : codes[k] ?? 200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r ?? { error: 'no route' }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/console`;
});
afterEach(() => { server.close(); rmSync(home, { recursive: true, force: true }); });

function io(answers: Array<string | null> = []) {
  const o = {
    stdout: '', stderr: '', asked: [] as string[], opened: [] as string[],
    out: (t: string) => { o.stdout += t; }, err: (t: string) => { o.stderr += t; },
    ask: async (q: string) => { o.asked.push(q); return answers.length ? answers.shift()! : null; },
    open: (u: string) => { o.opened.push(u); }, onInterrupt: () => () => undefined,
    env: { AGENTKUBEAPP_HOME: home, NO_COLOR: '1' } as NodeJS.ProcessEnv,
    cwd: home, sleep: async () => undefined, waitMs: 50,
  };
  return o;
}
async function run(argv: string[], answers: Array<string | null> = []) {
  updateConfig({ base, token: 'tok', org: 'acme', email: 'priya@acme.test' }, home);
  seen = [];
  const t = io(answers);
  const code = await main(argv, t as unknown as Io);
  return { ...t, code };
}

const GITHUB = { id: 'github', name: 'GitHub', words: { change: 'pull request', pipeline: 'workflow', environment: 'GitHub environment' }, connected: true, permissions: { needed: ['Workflows', 'Environments'], granted: ['Workflows', 'Environments'] }, deployTargets: ['aci', 'cloudrun'], account: 'acme' };
const GW = { id: 'gw-1234567890abcdef', label: 'acme-prod', version: '0.2.1', state: 'online', lastSeen: null, created: '2026-12-01T00:00:00Z', tools: [] };
const gateways = () => { routes['GET /api/connector'] = { available: true, max: 3, connectors: [GW] }; routes['GET /api/alm/providers'] = { providers: [GITHUB] }; };
const DEPLOY = { id: 'dep_1', gateway: GW.id, environment: 'prod', status: 'waiting_for_approval', runId: '121', url: 'https://github.com/acme/platform-infra/actions/runs/121', requestedBy: 'priya@acme.test', via: 'github', to: '0.2.1', startedAt: '2026-12-13T10:00:00Z' };

describe('aka alm', () => {
  it('lists the providers with their state, account and permissions; --json is the answer', async () => {
    routes['GET /api/alm/providers'] = { providers: [GITHUB, { ...GITHUB, id: 'other', name: 'Other', connected: false, account: undefined, permissions: { needed: [], granted: [] } }] };
    const t = await run(['alm']);
    expect(t.code).toBe(0);
    for (const s of ['ALM providers', 'organization acme', 'GitHub connected', '· acme', 'Permissions: Workflows, Environments', 'Other is not connected. Connect it with aka alm connect other.', 'Azure Container Instances']) expect(t.stdout).toContain(s);
    const j = await run(['alm', '--json']);
    expect(JSON.parse(j.stdout).providers[0].id).toBe('github');
  });

  it('connect opens the provider\'s page and waits until it is connected', async () => {
    let calls = 0;
    routes['POST /api/alm/github/connect'] = { url: 'https://github.com/apps/agentkubeapp/installations/new' };
    routes['GET /api/alm/providers'] = () => ({ providers: [{ ...GITHUB, connected: ++calls > 2 }] });
    const t = await run(['alm', 'connect', 'github']);
    expect(t.code).toBe(0);
    expect(t.opened).toEqual(['https://github.com/apps/agentkubeapp/installations/new']);
    expect(t.stdout).toContain(words('alm.connectOpening', 'cli', { provider: 'GitHub' }));
    expect(t.stdout).toContain('✓ GitHub connected');
    expect(seen.filter((s) => s === 'GET /api/alm/providers').length).toBe(3);
    expect(t.stdout).not.toContain('admin rights');
  });

  it('connect prints the server\'s why when the answer has it (Owner, Admin), in the same words', async () => {
    const why = words('alm.protectionWhy', 'console', { provider: 'GitHub', settingsPath: 'Settings › Environments › <environment> › Deployment protection rules' });
    routes['POST /api/alm/github/connect'] = { url: 'https://github.com/apps/agentkubeapp/installations/new', why };
    routes['GET /api/alm/providers'] = { providers: [{ ...GITHUB, connected: true }] };
    const t = await run(['alm', 'connect', 'github']);
    expect(t.code).toBe(0);
    expect(t.stdout).toContain(why);
  });

  it('gateway add --via: the image is the server\'s default (as the console preselects); dev when it names none', async () => {
    gateways();
    routes['GET /api/connector'] = { available: true, max: 3, connectors: [GW], install: { default: 'slim', images: [], profile: '' } };
    routes['POST /api/connector/pairing'] = { code: 'c', expiresAt: 1 };
    expect((await run(['gateway', 'add', '--via', 'github', '--repo', 'acme/infra', '--env', 'dev'])).code).toBe(0);
    expect((bodies['POST /api/connector/pairing'] as { image: string }).image).toBe('slim');
    expect((await run(['gateway', 'add', '--via', 'github', '--repo', 'acme/infra', '--env', 'dev', '--image', 'standard'])).code).toBe(0);
    expect((bodies['POST /api/connector/pairing'] as { image: string }).image).toBe('standard');
  });

  it('connect --json: the progress lines go to stderr, stdout is only the JSON', async () => {
    routes['POST /api/alm/github/connect'] = { url: 'https://github.com/x' };
    routes['GET /api/alm/providers'] = { providers: [GITHUB] };
    const t = await run(['alm', 'connect', 'github', '--json']);
    expect(t.code).toBe(0);
    expect(JSON.parse(t.stdout).id).toBe('github');
    expect(t.stderr).toContain(words('alm.connectOpening', 'cli', { provider: 'GitHub' }));
    expect(t.stderr).toContain(words('alm.connectWaiting', 'cli', { provider: 'GitHub' }));
  });

  it('connect gives up when the wait ends (exit 1), an unknown provider is a usage mistake (exit 2)', async () => {
    routes['POST /api/alm/github/connect'] = { url: 'https://github.com/x' };
    routes['GET /api/alm/providers'] = { providers: [{ ...GITHUB, connected: false }] };
    const t = await run(['alm', 'connect', 'github']);
    expect(t.code).toBe(1);
    expect(t.stderr).toContain(words('alm.connectTimeout', 'cli', { provider: 'GitHub' }));
    const u = await run(['alm', 'connect', 'gitlab']);
    expect(u.code).toBe(2);
    expect(u.stderr).toContain('No ALM provider gitlab. The server offers: github.');
    expect(seen).not.toContain('POST /api/alm/gitlab/connect');
  });

  it('disconnect asks first; --yes sends DELETE', async () => {
    routes['GET /api/alm/providers'] = { providers: [GITHUB] };
    routes['DELETE /api/alm/github'] = { ok: true };
    const no = await run(['alm', 'disconnect', 'github'], ['n']);
    expect(no.code).toBe(1);
    expect(no.asked[0]).toContain('Disconnect GitHub?');
    expect(seen).not.toContain('DELETE /api/alm/github');
    const yes = await run(['alm', 'disconnect', 'github', '--yes']);
    expect(yes.code).toBe(0);
    expect(seen).toContain('DELETE /api/alm/github');
    expect(yes.stdout).toContain('GitHub disconnected');
  });
});

describe('aka github link | unlink | status (Profile › Link GitHub)', () => {
  const LINKABLE = { ...GITHUB, identity: true };
  const ME = { provider: 'github', member: 'priya@acme.test', linked: false };
  const LINKED = { ...ME, linked: true, login: 'priya-gh', providerUserId: '501', linkedAt: '2026-12-13T10:01:00Z' };
  beforeEach(() => { routes['GET /api/alm/providers'] = { providers: [LINKABLE] }; });

  it('status: your linked account, or how to link it and why; --json is the answer', async () => {
    routes['GET /api/alm/github/identity'] = ME;
    let t = await run(['github', 'status']);
    expect(t.code).toBe(0);
    expect(t.stdout).toContain(words('alm.identity.notLinked', 'cli', { provider: 'GitHub', id: 'github' }));
    expect(t.stdout).toContain(words('alm.identity.why', 'cli', { provider: 'GitHub', id: 'github' }));
    expect(t.stdout).toContain('Identity only: AgentKube.app reads your GitHub user id and username, then discards the token.');
    routes['GET /api/alm/github/identity'] = LINKED;
    t = await run(['github', 'status']);
    expect(t.stdout).toContain('✓ GitHub account linked: priya-gh');
    t = await run(['github', 'status', '--json']);
    expect(JSON.parse(t.stdout)).toEqual(LINKED);
    // --member: a member's (Owner, Admin; the server checks), as Settings › Users & Groups shows it
    routes['GET /api/alm/github/identity'] = { provider: 'github', member: 'sam@acme.test', linked: true, login: 'sam-gh', providerUserId: '7', linkedAt: '2026-12-13T10:01:00Z' };
    t = await run(['github', 'status', '--member', 'Sam@acme.test']);
    expect(queries['GET /api/alm/github/identity']).toBe('?member=sam%40acme.test');
    expect(t.stdout).toContain('sam@acme.test');
    expect(t.stdout).toContain('✓ GitHub account linked: sam-gh');
    routes['GET /api/alm/github/identity'] = { provider: 'github', member: 'sam@acme.test', linked: false };
    t = await run(['github', 'status', '--member', 'sam@acme.test']);
    expect(t.stdout).toContain('No GitHub account was linked to sam@acme.test');
  });

  it('link opens GitHub\'s sign-in and waits until the server says linked', async () => {
    let calls = 0;
    routes['POST /api/alm/github/identity'] = { url: 'https://github.com/login/oauth/authorize?client_id=Iv1.x&state=s1', expiresAt: new Date(Date.now() + 600_000).toISOString() };
    routes['GET /api/alm/github/identity'] = () => (++calls > 2 ? LINKED : ME);
    const t = await run(['github', 'link']);
    expect(t.code).toBe(0);
    expect(t.opened).toEqual(['https://github.com/login/oauth/authorize?client_id=Iv1.x&state=s1']);
    expect(t.stdout).toContain(words('alm.identity.opening', 'cli', { provider: 'GitHub', member: 'priya@acme.test' }));
    expect(t.stdout).toContain('✓ GitHub account linked: priya-gh');
    expect(seen).toContain('POST /api/alm/github/identity');
  });

  it('link: the page not used in time exits 1 with how to start again', async () => {
    routes['POST /api/alm/github/identity'] = { url: 'https://github.com/login/oauth/authorize?state=s1', expiresAt: new Date(Date.now() + 600_000).toISOString() };
    routes['GET /api/alm/github/identity'] = ME;
    const t = await run(['github', 'link']);
    expect(t.code).toBe(1);
    expect(t.stderr).toContain(words('alm.identity.timeout', 'cli', { provider: 'GitHub', id: 'github' }));
  });

  it('unlink asks first; --member removes a member\'s (the server checks Owner, Admin); refusals print the server\'s words', async () => {
    routes['DELETE /api/alm/github/identity'] = { ok: true, removed: true, member: 'priya@acme.test' };
    let t = await run(['github', 'unlink'], ['n']);
    expect(t.code).toBe(1);
    expect(seen).not.toContain('DELETE /api/alm/github/identity');
    t = await run(['github', 'unlink', '--yes']);
    expect(t.code).toBe(0);
    expect(t.stdout).toContain('✓ GitHub account unlinked');
    routes['DELETE /api/alm/github/identity'] = { ok: true, removed: true, member: 'sam@acme.test' };
    t = await run(['github', 'unlink', '--member', 'Sam@acme.test', '--yes']);
    expect(queries['DELETE /api/alm/github/identity']).toBe('?member=sam%40acme.test');
    expect(t.stdout).toContain('✓ Removed the GitHub account linked to sam@acme.test');
    routes['DELETE /api/alm/github/identity'] = { error: 'forbidden', message: 'Remove a member’s linked account · needs Owner or Admin (you are Release manager)' };
    codes['DELETE /api/alm/github/identity'] = 403;
    t = await run(['github', 'unlink', '--member', 'sam@acme.test', '--yes']);
    expect(t.code).toBe(1);
    expect(t.stderr).toContain('Remove a member’s linked account · needs Owner or Admin');
  });

  it('usage: an unknown subcommand, --member outside unlink', async () => {
    expect((await run(['github'])).code).toBe(2);
    expect((await run(['github', 'login'])).code).toBe(2);
    expect((await run(['github', 'link', '--member', 'x@y.z'])).code).toBe(2);
  });
});

describe('aka gateway deploy', () => {
  it('starts a deploy by the gateway\'s name: the body, the run, the state in the provider\'s words, the link', async () => {
    gateways();
    routes[`POST /api/connector/${GW.id}/deploy`] = { deploy: DEPLOY };
    const t = await run(['gateway', 'deploy', 'acme-prod', '--env', 'prod']);
    expect(t.code).toBe(0);
    expect(bodies[`POST /api/connector/${GW.id}/deploy`]).toEqual({ environment: 'prod' });
    for (const s of ['Deploy acme-prod to prod · GitHub · image 0.2.1', 'workflow started · run #121', 'Waiting for approval in GitHub', DEPLOY.url, words('deploy.onlineHint', 'cli')]) expect(t.stdout).toContain(s);
  });

  it('a refusal prints the server\'s words (exit 1); the builder rule adds the override hint', async () => {
    gateways();
    const text = words('deploy.refusal.builder_cannot_deploy', 'cli', { environment: 'prod' });
    routes[`POST /api/connector/${GW.id}/deploy`] = { error: text, refusal: 'builder_cannot_deploy' };
    codes[`POST /api/connector/${GW.id}/deploy`] = 403;
    const t = await run(['gateway', 'deploy', 'acme-prod', '--env', 'prod']);
    expect(t.code).toBe(1);
    expect(t.stderr).toContain(text);
    expect(t.stderr).toContain(words('deploy.overrideHint', 'cli'));
    routes[`POST /api/connector/${GW.id}/deploy`] = { error: 'Start deploy · needs Owner, Admin or Release manager in prod (you are Builder)', refusal: 'not_release_manager' };
    const r = await run(['gateway', 'deploy', 'acme-prod', '--env', 'prod']);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('needs Owner, Admin or Release manager in prod (you are Builder)');
    expect(r.stderr).not.toContain('--override');
  });

  it('--override sends the reason and says it is recorded; without --reason it is refused before any call (exit 2)', async () => {
    gateways();
    routes[`POST /api/connector/${GW.id}/deploy`] = { deploy: { ...DEPLOY, runId: '122', override: { by: 'alex@acme.test', reason: 'Hotfix OPS-311' } } };
    const t = await run(['gateway', 'deploy', 'acme-prod', '--env', 'prod', '--override', '--reason', 'Hotfix OPS-311']);
    expect(t.code).toBe(0);
    expect(bodies[`POST /api/connector/${GW.id}/deploy`]).toEqual({ environment: 'prod', override: { reason: 'Hotfix OPS-311' } });
    expect(t.stdout).toContain(words('deploy.overrideDone', 'cli'));
    const u = await run(['gateway', 'deploy', 'acme-prod', '--env', 'prod', '--override']);
    expect(u.code).toBe(2);
    expect(u.stderr).toContain(words('deploy.refusal.override_needs_reason', 'cli'));
    expect(seen).toEqual([]);
    expect((await run(['gateway', 'deploy', 'acme-prod'])).code).toBe(2);
    expect((await run(['gateway', 'deploy', 'acme-prod', '--env', 'prod', '--reason', 'x'])).code).toBe(2);
  });

  it('an unknown gateway is said so (exit 1); --json prints the deploy', async () => {
    gateways();
    const t = await run(['gateway', 'deploy', 'nope', '--env', 'prod']);
    expect(t.code).toBe(1);
    expect(t.stderr).toContain('No paired gateway nope.');
    routes[`POST /api/connector/${GW.id}/deploy`] = { deploy: DEPLOY };
    const j = await run(['gateway', 'deploy', GW.id.slice(0, 12), '--env', 'prod', '--via', 'github', '--to', '0.2.1', '--json']);
    expect(j.code).toBe(0);
    expect(JSON.parse(j.stdout).runId).toBe('121');
    expect(bodies[`POST /api/connector/${GW.id}/deploy`]).toEqual({ environment: 'prod', via: 'github', to: '0.2.1' });
  });
});

describe('the server\'s commands and why (console parity)', () => {
  const why = 'AgentKube can\'t add its check to a protected environment itself: an Owner or Admin runs this line once.';
  const line = 'gh api -X POST repos/acme/infra/environments/prod/deployment_protection_rules -f integration_id=1';
  it('gateway deploy prints why and the commands, one per line; without why the by-hand note', async () => {
    gateways();
    routes[`POST /api/connector/${GW.id}/deploy`] = { deploy: { ...DEPLOY, status: 'waiting_for_approval' }, commands: [line], why };
    const t = await run(['gateway', 'deploy', 'acme-prod', '--env', 'prod']);
    expect(t.code).toBe(0);
    expect(t.stdout).toContain(why);
    expect(t.stdout).toContain(`\n    ${line}\n`);
    expect(t.stdout).not.toContain(words('deploy.byHandNote', 'cli', { environment: 'prod', provider: 'GitHub' }));
    routes[`POST /api/connector/${GW.id}/deploy`] = { deploy: { ...DEPLOY, environment: 'dev', status: 'waiting_for_approval' }, commands: ['gh workflow run agentkubeapp-gateway.yml -f environment=dev'] };
    const u = await run(['gateway', 'deploy', 'acme-prod', '--env', 'dev']);
    expect(u.stdout).toContain(words('deploy.byHandNote', 'cli', { environment: 'dev', provider: 'GitHub' }));
    expect(u.stdout).not.toContain(why);
  });
});

describe('aka gateway add --via (the console\'s Add a gateway through a provider)', () => {
  const why = 'AgentKube can\'t add its check to a protected environment itself: an Owner or Admin runs this line once.';
  const ANSWER = { code: 'c1', expiresAt: 1, target: 'aci', files: [{ path: '.github/workflows/agentkubeapp-gateway.yml', content: 'x' }], setupCommands: ['az ad app create --display-name agentkubeapp'], commands: ['gh secret set AGENTKUBEAPP_PAIRING_CODE --env prod'], why, deployId: 'dep_1', change: { id: '7', url: 'https://github.com/acme/infra/pull/7' } };
  it('sends the console\'s body on the pairing route and prints the change, files, setup, why and commands', async () => {
    gateways();
    routes['POST /api/connector/pairing'] = ANSWER;
    const t = await run(['gateway', 'add', '--via', 'github', '--repo', 'acme/infra', '--branch', 'main', '--env', 'dev,prod', '--target', 'aci', '--name', 'acme-prod']);
    expect(t.code).toBe(0);
    expect(bodies['POST /api/connector/pairing']).toEqual({ image: 'dev', via: 'github', target: 'aci', name: 'acme-prod', alm: { repo: 'acme/infra', branch: 'main', environments: ['dev', 'prod'], openChange: true } });
    for (const s of ['pull request #7', 'https://github.com/acme/infra/pull/7', '.github/workflows/agentkubeapp-gateway.yml', words('alm.setupOnce', 'cli'), 'az ad app create --display-name agentkubeapp', why, '    gh secret set AGENTKUBEAPP_PAIRING_CODE --env prod']) expect(t.stdout).toContain(s);
    const j = await run(['gateway', 'add', '--via', 'github', '--repo', 'acme/infra', '--env', 'prod', '--no-change', '--json']);
    expect(bodies['POST /api/connector/pairing']).toEqual({ image: 'dev', via: 'github', alm: { repo: 'acme/infra', environments: ['prod'], openChange: false } });
    expect(JSON.parse(j.stdout)).toMatchObject({ commands: ANSWER.commands, why });
  });
  it('--env all: every environment the organization defines', async () => {
    gateways();
    routes['GET /api/environments'] = { current: 'local', environments: [], defined: null, names: ['dev', 'qa1', 'prod'], rows: [], choices: { local: [], cloud: [] }, prod: ['prod'] };
    routes['POST /api/connector/pairing'] = ANSWER;
    expect((await run(['gateway', 'add', '--via', 'github', '--repo', 'acme/infra', '--env', 'all'])).code).toBe(0);
    expect((bodies['POST /api/connector/pairing'] as { alm: { environments: string[] } }).alm.environments).toEqual(['dev', 'qa1', 'prod']);
  });
  it('a usage mistake: no --repo or --env, or a Docker-only option, exits 2 with the usage', async () => {
    gateways();
    const a = await run(['gateway', 'add', '--via', 'github', '--env', 'prod']);
    expect(a.code).toBe(2);
    expect(a.stderr).toContain('aka gateway add --via <provider> --repo <owner/repo> --env <env>,…|all');
    expect((await run(['gateway', 'add', '--via', 'github', '--repo', 'acme/infra'])).code).toBe(2);
    expect((await run(['gateway', 'add', '--via', 'github', '--repo', 'acme/infra', '--env', 'prod', '--port', '18003'])).code).toBe(2);
    expect((await run(['gateway', 'add', '--repo', 'acme/infra'])).code).toBe(2); // --repo is add --via's only
    expect(seen).not.toContain('POST /api/connector/pairing');
  });
  it('help lists the form, and the audit export main form', async () => {
    const h = await run(['gateway', 'add', '--help']);
    expect(h.stdout).toContain('aka gateway add --via <provider> --repo <owner/repo>');
    const a = await run(['help', 'audit']);
    expect(a.stdout + a.stderr).toContain('aka audit export');
  });
});

describe('aka gateway deploys | update --via | rollback', () => {
  it('deploys lists newest first with state, who and the override; none yet', async () => {
    gateways();
    routes[`GET /api/connector/${GW.id}/deploys`] = { deploys: [{ ...DEPLOY, status: 'online', override: { by: 'alex@acme.test', reason: 'Hotfix' } }, { ...DEPLOY, id: 'dep_0', environment: 'dev', status: 'refused', refusal: 'not_release_manager', runId: undefined }] };
    const t = await run(['gateway', 'deploys', 'acme-prod']);
    expect(t.code).toBe(0);
    for (const s of ['ENVIRONMENT', 'Online', 'override by alex@acme.test: Hotfix', 'Deploy refused', '#121', 'priya@acme.test']) expect(t.stdout).toContain(s);
    // a refusal's words that need a value the list doesn't carry ({you}) fall back to the code, never a bare placeholder
    expect(t.stdout).toContain('Deploy refused (not_release_manager)');
    expect(t.stdout).not.toMatch(/\{[a-z]+\}/);
    routes[`GET /api/connector/${GW.id}/deploys`] = { deploys: [] };
    expect((await run(['gateway', 'deploys', 'acme-prod'])).stdout).toContain(words('deploy.none', 'cli', { gateway: 'acme-prod' }));
  });

  it('update --via opens the change (the provider\'s word) with the version; without --via it stays the Docker update', async () => {
    gateways();
    routes[`POST /api/connector/${GW.id}/change`] = { change: { id: '43', url: 'https://github.com/acme/platform-infra/pull/43' } };
    const t = await run(['gateway', 'update', 'acme-prod', '--via', 'github', '--to', '0.2.2']);
    expect(t.code).toBe(0);
    expect(bodies[`POST /api/connector/${GW.id}/change`]).toEqual({ action: 'update', via: 'github', to: '0.2.2' });
    expect(t.stdout).toContain('Opened pull request to update acme-prod to 0.2.2');
    expect(t.stdout).toContain('https://github.com/acme/platform-infra/pull/43');
    // U1: the lock is the server's refusal, printed as it is
    routes[`POST /api/connector/${GW.id}/change`] = { error: 'Update · needs Owner, Admin or Release manager in prod (you are Builder)' };
    codes[`POST /api/connector/${GW.id}/change`] = 403;
    const r = await run(['gateway', 'update', 'acme-prod', '--via', 'github']);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('Update · needs Owner, Admin or Release manager');
  });

  it('rollback sends action rollback and prints the change or the commands; --to is a usage mistake', async () => {
    gateways();
    routes[`POST /api/connector/${GW.id}/change`] = { commands: ['az container restart -g rg -n acme-prod'] };
    const t = await run(['gateway', 'rollback', 'acme-prod']);
    expect(t.code).toBe(0);
    expect(bodies[`POST /api/connector/${GW.id}/change`]).toEqual({ action: 'rollback' });
    expect(t.stdout).toContain('    az container restart -g rg -n acme-prod');
    expect((await run(['gateway', 'rollback', 'acme-prod', '--to', '0.2.0'])).code).toBe(2);
    expect((await run(['gateway', 'rollback'])).code).toBe(2);
  });
});

describe('aka gateway deploys <deploy> | --watch', () => {
  it('one deploy by id; --watch follows it until online (exit 0) or failed (exit 1)', async () => {
    gateways();
    const steps = ['waiting_for_approval', 'deploying', 'online'];
    let i = 0;
    routes[`GET /api/connector/${GW.id}/deploys/dep_1`] = () => ({ deploy: { ...DEPLOY, status: steps[Math.min(i++, steps.length - 1)] } });
    const one = await run(['gateway', 'deploys', 'acme-prod', 'dep_1']);
    expect(one.code).toBe(0);
    expect(one.stdout).toContain('Deploy dep_1');
    expect(one.stdout).toContain('Waiting for approval in GitHub');
    i = 0;
    const w = await run(['gateway', 'deploys', 'acme-prod', 'dep_1', '--watch']);
    expect(w.code).toBe(0);
    for (const s of ['Waiting for approval in GitHub', 'Deploying', 'Online']) expect(w.stdout).toContain(s);
    routes[`GET /api/connector/${GW.id}/deploys`] = { deploys: [{ ...DEPLOY, status: 'failed', error: 'image pull failed' }] };
    const f = await run(['gateway', 'deploys', 'acme-prod', '--watch']);
    expect(f.code).toBe(1);
    expect(f.stdout).toContain('Deploy failed');
  });
});

describe('roles per environment (--env)', () => {
  it('aka members role … --env sends environments; all sends none (every environment); absent sends nothing', async () => {
    routes['PATCH /api/org/members/priya%40acme.test'] = { ok: true, member: { email: 'priya@acme.test', role: 'release-manager', labels: ['Release manager'] } };
    const k = 'PATCH /api/org/members/priya%40acme.test';
    expect((await run(['members', 'role', 'priya@acme.test', 'release-manager', '--env', 'prod,staging'])).code).toBe(0);
    expect(bodies[k]).toEqual({ roles: ['release-manager'], environments: ['prod', 'staging'] });
    await run(['members', 'role', 'priya@acme.test', 'release-manager', '--env', 'all']);
    expect(bodies[k]).toEqual({ roles: ['release-manager'], environments: [] });
    await run(['members', 'role', 'priya@acme.test', 'builder']);
    expect(bodies[k]).toEqual({ roles: ['builder'] });
  });

  it('aka groups role <id> <roles> --env and aka groups create --env', async () => {
    routes['PATCH /api/org/groups/g1'] = { ok: true, group: { id: 'g1', name: 'approvers', members: [], roles: ['release-manager'], labels: ['Release manager'], environments: ['prod'] } };
    const t = await run(['groups', 'role', 'g1', 'release-manager', '--env', 'prod']);
    expect(t.code).toBe(0);
    expect(bodies['PATCH /api/org/groups/g1']).toEqual({ roles: ['release-manager'], environments: ['prod'] });
    expect(t.stdout).toContain('Release manager · prod');
    routes['POST /api/org/groups'] = { ok: true, group: { id: 'g2', name: 'ops', members: [], roles: ['builder'] } };
    await run(['groups', 'create', 'ops', '--role', 'builder', '--env', 'dev']);
    expect(bodies['POST /api/org/groups']).toEqual({ name: 'ops', source: 'local', members: [], roles: ['builder'], environments: ['dev'] });
    expect((await run(['groups', 'role', 'g1'])).code).toBe(2);
  });
});

describe('aka audit', () => {
  it('a GitHub change names its commit: the first 7 characters in the list, the whole hash in --json; none, nothing', async () => {
    const commit = '1a2b3c4'.padEnd(40, '0');
    routes['GET /api/audit'] = { records: [
      { id: 'c1', at: '2026-12-10T09:00:00Z', actor: 'priya@acme.test', action: 'gateway.deploy.started', surface: 'cli', detail: { commit } },
      { id: 'c2', at: '2026-12-10T08:00:00Z', actor: 'priya@acme.test', action: 'alm.disconnected', surface: 'alm', provider: 'github' },
    ] };
    const t = await run(['audit']);
    expect(t.stdout).toContain('gateway.deploy.started · commit 1a2b3c4');
    expect(t.stdout).not.toContain(commit);
    expect(t.stdout.split('\n').find((l) => l.includes('alm.disconnected'))).not.toContain('commit');
    expect((JSON.parse((await run(['audit', '--json'])).stdout) as { records: Array<{ detail?: { commit?: string } }> }).records[0]!.detail!.commit).toBe(commit);
  });
  const REC = { id: 'a1', at: '2026-12-13T10:01:02Z', actor: 'alex@acme.test', roles: ['Admin'], action: 'gateway.deploy.override', surface: 'cli', gateway: 'acme-prod', environment: 'prod', reason: 'Hotfix OPS-311' };
  it('lists the records with the filters as the query; a next page\'s cursor; none', async () => {
    routes['GET /api/audit'] = { records: [REC], cursor: 'c2' };
    const t = await run(['audit', '20', '--action', 'gateway.deploy.override', '--from', '2026-12-01']);
    expect(t.code).toBe(0);
    expect(new URLSearchParams(queries['GET /api/audit'])).toEqual(new URLSearchParams({ from: '2026-12-01', action: 'gateway.deploy.override', limit: '20' }));
    for (const s of ['Audit log', 'alex@acme.test (Admin)', 'gateway.deploy.override', 'CLI', 'gateway acme-prod · env prod', 'Hotfix OPS-311', 'More: aka audit 20 --cursor c2']) expect(t.stdout).toContain(s);
    routes['GET /api/audit'] = { records: [] };
    expect((await run(['audit'])).stdout).toContain(words('audit.none', 'cli'));
    expect((await run(['audit', 'x'])).code).toBe(2);
  });

  it('one line per row, no blank lines between rows; a reason stays under its row; What carries the server\'s subject', async () => {
    routes['GET /api/audit'] = { records: [
      { id: 'a2', at: '2026-12-14T16:45:19Z', actor: 'owner@acme.test', action: 'member.invited', subject: 'viewer@acme.test as viewer', surface: 'cli', detail: { email: 'viewer@acme.test', roles: ['viewer'] } },
      { id: 'a3', at: '2026-12-14T16:44:30Z', actor: 'priya@acme.test', action: 'gateway.deploy.refused', surface: 'console', environment: 'prod', reason: 'sso required' },
      { id: 'a4', at: '2026-12-14T16:44:08Z', actor: 'owner@acme.test', action: 'cli.token.issued', surface: 'cli' },
    ] };
    const t = await run(['audit']);
    expect(t.code).toBe(0);
    expect(t.stdout).not.toMatch(/\n\s*\n/);
    const lines = t.stdout.split('\n');
    const invited = lines.findIndex((l) => l.includes('member.invited · viewer@acme.test as viewer'));
    expect(invited).toBeGreaterThan(0);
    // the actor with no role of their own: no brackets (the invited role is not theirs)
    expect(lines[invited]).toContain('owner@acme.test');
    expect(lines[invited]).not.toContain('(viewer)');
    expect(lines[invited]).toContain('CLI');
    const refused = lines.findIndex((l) => l.includes('gateway.deploy.refused'));
    expect(lines[refused]).toContain('Console');
    expect(lines.slice(refused + 1).find((l) => l.includes('sso required'))).toBeDefined();
    expect(lines.indexOf(lines.find((l) => l.includes('sso required'))!)).toBeLessThan(lines.findIndex((l) => l.includes('cli.token.issued')));
  });

  it('Who: the actor with their own role the server recorded; What: the invited person with theirs', async () => {
    routes['GET /api/audit'] = { records: [
      { id: 'a5', at: '2026-12-14T16:45:19Z', actor: 'e2e-owner@example.test', roles: ['Owner'], action: 'member.invited', subject: 'e2e-gap3-viewer@example.test as viewer', surface: 'console', detail: { email: 'e2e-gap3-viewer@example.test', roles: ['viewer'] } },
    ] };
    const t = await run(['audit']);
    expect(t.code).toBe(0);
    const line = t.stdout.split('\n').find((l) => l.includes('member.invited'))!;
    expect(line).toContain('e2e-owner@example.test (Owner)');
    expect(line).toContain('member.invited · e2e-gap3-viewer@example.test as viewer');
    expect(line).toContain('Console');
  });

  it('From: a row with no surface (written before From was recorded) shows "—", never blank', async () => {
    routes['GET /api/audit'] = { records: [{ id: 'a6', at: '2026-12-10T09:00:00Z', actor: 'old@example.test', action: 'gateway.updated', gateway: 'gw-old' }] };
    const t = await run(['audit']);
    expect(t.code).toBe(0);
    const line = t.stdout.split('\n').find((l) => l.includes('gateway.updated'))!;
    // the gateway fills WHERE, so the one "—" is FROM's
    expect(line).toContain('gateway gw-old');
    expect(line.split('—').length - 1).toBe(1);
    expect(words('audit.from.none', 'cli')).toBe('—');
  });

  it('From for an AI app (surface mcp): the app\'s own name; "AI app" when the record has none', async () => {
    routes['GET /api/audit'] = { records: [
      { id: 'a7', at: '2026-12-15T09:00:00Z', actor: 'ana@example.test', action: 'agent.saved', surface: 'mcp', app: 'Claude Code' },
      { id: 'a8', at: '2026-12-15T08:00:00Z', actor: 'ana@example.test', action: 'inbox.decided', surface: 'mcp' },
    ] };
    const t = await run(['audit']);
    expect(t.code).toBe(0);
    expect(t.stdout.split('\n').find((l) => l.includes('agent.saved'))).toContain('Claude Code');
    expect(t.stdout.split('\n').find((l) => l.includes('inbox.decided'))).toContain(words('audit.from.aiApp', 'cli'));
  });

  it('a refusal (not Owner or Admin) is the server\'s words, exit 1', async () => {
    routes['GET /api/audit'] = { error: 'Audit log · needs Owner or Admin (you are Builder)' };
    codes['GET /api/audit'] = 403;
    const t = await run(['audit']);
    expect(t.code).toBe(1);
    expect(t.stderr).toContain('Audit log · needs Owner or Admin');
  });

  it('export saves the Excel file, both forms; --out is needed', async () => {
    const bytes = new Uint8Array([0x50, 0x4b, 3, 4, 9]);
    routes['GET /api/audit/export'] = bytes;
    const t = await run(['audit', 'export', '--out', 'a.xlsx', '--gateway', 'acme-prod']);
    expect(t.code).toBe(0);
    expect(new URLSearchParams(queries['GET /api/audit/export'])).toEqual(new URLSearchParams({ format: 'xlsx', gateway: 'acme-prod' }));
    expect([...readFileSync(path.join(home, 'a.xlsx'))]).toEqual([...bytes]);
    expect(t.stdout).toContain(words('audit.exported', 'cli', { file: 'a.xlsx' }));
    const f = await run(['audit', '--export', 'xlsx', '--out', 'b.xlsx']);
    expect(f.code).toBe(0);
    expect(readFileSync(path.join(home, 'b.xlsx')).length).toBe(5);
    expect((await run(['audit', 'export'])).code).toBe(2);
    expect((await run(['audit', '--export', 'csv', '--out', 'c.csv'])).code).toBe(2);
  });
});

describe('aka env protect | unprotect', () => {
  it('protect sends protected: true; unprotect asks first, then false', async () => {
    routes['PUT /api/org/environments/staging/protected'] = () => ({ name: 'staging', protected: (bodies['PUT /api/org/environments/staging/protected'] as { protected: boolean }).protected });
    const t = await run(['env', 'protect', 'staging']);
    expect(t.code).toBe(0);
    expect(bodies['PUT /api/org/environments/staging/protected']).toEqual({ protected: true });
    expect(t.stdout).toContain(words('environment.protectedOn', 'cli', { name: 'staging' }));
    const no = await run(['env', 'unprotect', 'staging'], ['n']);
    expect(no.asked[0]).toContain('Turn off Protected for staging?');
    expect(seen).not.toContain('PUT /api/org/environments/staging/protected');
    const yes = await run(['env', 'unprotect', 'staging', '--yes']);
    expect(yes.code).toBe(0);
    expect(bodies['PUT /api/org/environments/staging/protected']).toEqual({ protected: false });
    expect(yes.stdout).toContain(words('environment.protectedOff', 'cli', { name: 'staging' }));
  });

  it('the Owner-only refusal is printed as it is (exit 1); a missing name is a usage mistake', async () => {
    routes['PUT /api/org/environments/prod/protected'] = { error: 'Turn off Protected · needs Owner (you are Admin)' };
    codes['PUT /api/org/environments/prod/protected'] = 403;
    const t = await run(['env', 'unprotect', 'prod', '--yes']);
    expect(t.code).toBe(1);
    expect(t.stderr).toContain('Turn off Protected · needs Owner (you are Admin)');
    routes['GET /api/environments'] = { rows: [], defined: { environments: [] } };
    expect((await run(['env', 'protect'])).code).toBe(2);
  });
});

describe('the console\'s release fields in the CLI\'s lists', () => {
  const DEF = (name: string, more: Record<string, unknown> = {}) => ({ org: 'acme', name, tags: {}, target: 'docker', components: ['runtime'], urls: {}, created: '', by: '', updated: '', runtimes: [], ...more });
  const ROW = (name: string) => ({ name, where: 'Docker', version: 'v1', conn: 'connected', target: 'docker', components: ['runtime'], implicit: false, branchless: true });

  it('aka env shows a PROTECTED column (unset: the production rule); --json carries protected', async () => {
    routes['GET /api/environments'] = { current: 'local', environments: [], scope: 'organization', names: ['dev', 'staging', 'prod'], defined: { environments: [DEF('dev'), DEF('staging', { protected: true }), DEF('prod')], unassigned: [] }, rows: [ROW('dev'), ROW('staging'), ROW('prod')] };
    const t = await run(['env']);
    expect(t.code).toBe(0);
    expect(t.stdout).toContain('PROTECTED');
    expect(t.stdout).toMatch(/dev +Docker +v1 +no\s+● connected/);
    expect(t.stdout).toMatch(/staging +Docker +v1 +yes\s+● connected/);
    expect(t.stdout).toMatch(/prod +Docker +v1 +yes\s+● connected/);
    const j = await run(['env', '--json']);
    expect(JSON.parse(j.stdout).environments.map((e: { name: string; protected: boolean }) => [e.name, e.protected])).toEqual([['dev', false], ['staging', true], ['prod', true]]);
  });

  it('aka gateway status shows updated outside, deploys waiting, the deploy method and whether you can start deploy', async () => {
    routes['GET /api/connector'] = { available: true, max: 3, connectors: [{ ...GW, updatedOutside: { version: 'v0.2.3', seenAt: '2026-12-13T09:00:00Z' }, pendingDeploys: [DEPLOY], deployMethod: 'alm', via: 'github', deployCan: { environment: 'prod', canStart: true } }] };
    updateConfig({ base, token: 'tok', org: 'acme', email: 'priya@acme.test' }, home);
    const t = io();
    const code = await main(['gateway', 'status'], { ...t, docker: async () => ({ code: 127, out: '', err: 'no docker' }) } as unknown as Io);
    expect(code).toBe(0);
    for (const s of [`${words('change.updatedOutside', 'cli')} (0.2.3)`, '1 deploy waiting for approval', 'aka gateway deploys acme-prod', 'Deploy method alm (github)', 'aka gateway update acme-prod --via github', 'Can start deploy: prod ✓']) expect(t.stdout).toContain(s);
    routes['GET /api/connector'] = { available: true, max: 3, connectors: [{ ...GW, deployMethod: 'docker', deployCan: { environment: 'staging', canStart: false, reason: 'needs Owner, Admin or Release manager in staging (you are Builder)' } }] };
    const u = io();
    await main(['gateway', 'status'], { ...u, docker: async () => ({ code: 127, out: '', err: 'no docker' }) } as unknown as Io);
    expect(u.stdout).toContain('Can start deploy: staging ✗ (needs Owner, Admin or Release manager in staging (you are Builder))');
    expect(u.stdout).toContain('Deploy method docker');
    expect(u.stdout).not.toContain('--via');
    expect(u.stdout).not.toContain('waiting for approval');
  });

  it('aka members and aka groups show each grant\'s environments (none shown: every environment)', async () => {
    routes['GET /api/org/members'] = { members: [{ email: 'priya@acme.test', role: 'release-manager', labels: ['Release manager'], environments: ['prod'] }, { email: 'bo@acme.test', role: 'builder', labels: ['Builder'] }], invites: [] };
    const m = await run(['members']);
    expect(m.code).toBe(0);
    expect(m.stdout).toMatch(/priya@acme\.test +Release manager · prod/);
    expect(m.stdout).toMatch(/bo@acme\.test +Builder +member/);
    routes['GET /api/org/groups'] = { groups: [{ id: 'g1', name: 'approvers', members: [], roles: ['release-manager'], labels: ['Release manager'], environments: ['prod', 'staging'] }] };
    const g = await run(['groups']);
    expect(g.code).toBe(0);
    expect(g.stdout).toContain('Release manager · prod, staging');
  });

  it('aka groups create\'s usage names --env …|all', async () => {
    const t = await run(['groups', 'create', 'ops']);
    expect(t.code).toBe(2);
    expect(t.stderr).toContain('[--env <env>,…|all]');
  });
});
