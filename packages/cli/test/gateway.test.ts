// `aka gateway …` against a mock of the API (the console's gateway routes) and a mocked Docker.
import { createServer, type Server } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkCliRequest, loadOrCreateKey, updateConfig } from '@agentkubeapp/core';
import { main } from '../src/cli.js';
import { COMMANDS } from '../src/commands.js';
import { runArgs, type DockerResult, type GatewayIo } from '../src/commands/gateway.js';

type Reply = { status?: number; json?: unknown };
let server: Server; let base: string; let home: string; let publicKey: string;
let routes: Record<string, (body: unknown) => Reply>;
let seen: Array<{ key: string; body: unknown; signed: boolean }>;

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-gw-'));
  publicKey = loadOrCreateKey(home).publicKey;
  routes = {}; seen = [];
  server = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d)); req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const p = url.pathname.replace(/^\/console/, '');
      const signed = checkCliRequest({ headers: (n) => req.headers[n] as string | undefined, method: req.method ?? '', path: p + url.search, body: raw, publicKey, seen: () => false }).ok;
      const key = `${req.method} ${p}`;
      seen.push({ key, body: raw ? JSON.parse(raw) : undefined, signed });
      const r = routes[key] ? routes[key](raw ? JSON.parse(raw) : undefined) : { status: 404, json: { error: 'not found' } };
      res.writeHead(r.status ?? 200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r.json ?? {}));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/console`;
});
afterEach(() => { server.close(); rmSync(home, { recursive: true, force: true }); });

const signIn = () => updateConfig({ base, token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
const now = () => new Date().toISOString();
const gw = (o: Partial<{ id: string; state: string; tools: number; lastSeen: string; version: string }> = {}) => ({
  id: o.id ?? 'acme.c1', label: 'mac-studio', version: o.version ?? '2026.11', state: o.state ?? 'online', lastSeen: o.lastSeen ?? now(), created: now(),
  tools: Array.from({ length: o.tools ?? 3 }, (_, i) => ({ name: `t${i}`, secrets: [] })), capabilities: { flavour: 'standard', commands: ['node'] },
});

/** Capability 20: the server's install command as the API sends it (saas gateways.ts installSpec, the same order and
 *  rules), so the tests check that the CLI runs exactly the server's argv. */
type PairBody = { image?: string; sandbox?: boolean; url?: string; hostname?: string; name?: string; volume?: string; network?: string; ref?: string; seccompFile?: string };
const REFS: Record<string, string> = { standard: 'agentkubeapp/connector:latest', dev: 'agentkubeapp/connector:dev', slim: 'agentkubeapp/connector:slim' };
function serverRun(b: PairBody, code?: string): string[] {
  const sealed = b.image === 'slim' ? false : b.image === 'dev' ? b.sandbox !== false : true;
  const file = sealed ? b.seccompFile ?? 'agentkube-seccomp.json' : null;
  const shared = !!b.network && b.network.startsWith('container:');
  return ['run', '-d', '--name', b.name ?? 'agentkubeapp-connector', '--restart', 'unless-stopped', ...(b.network ? ['--network', b.network] : []), ...(b.hostname && !shared ? ['--hostname', b.hostname] : []),
    ...(file ? ['--security-opt', `seccomp=${file}`] : []), '-e', `AGENTKUBEAPP_URL=${b.url ?? 'https://agentkube.app'}`, ...(code ? ['-e', `AGENTKUBEAPP_PAIR=${code}`] : []), '-v', `${b.volume ?? 'agentkubeapp-connector'}:/data`, b.ref ?? REFS[b.image ?? 'standard']];
}
const pairRoute = (code: string) => (body: unknown) => { const b = body as PairBody; return { json: { code, expiresAt: now(), image: b.image, install: { image: b.image, args: serverRun(b, code), again: serverRun(b) } } }; };
const OFFER = { default: 'dev', profile: '/usr/share/agentkubeapp/seccomp.json', images: [
  { id: 'standard', label: 'Standard', note: 'Node, Python, Chromium, document tools', ref: REFS.standard, sandbox: 'always' },
  { id: 'dev', label: 'Standard + app development', note: 'adds npm, dotnet, cloud CLIs', ref: REFS.dev, sandbox: 'choice' },
  { id: 'slim', label: 'Slim', note: 'Node only', ref: REFS.slim, sandbox: 'none' },
] };
const ALLOWED = { pair: { allowed: true, title: 'Pair a gateway' }, repair: { allowed: true, title: 'Re-pair' }, disconnect: { allowed: true, title: 'Disconnect' } };
const VIEWER = {
  pair: { allowed: false, title: 'Pair a gateway · needs write on Deploy (you are Viewer)' }, repair: { allowed: false, title: 'Re-pair · needs write on Deploy (you are Viewer)' },
  disconnect: { allowed: false, title: 'Disconnect · needs delete on Deploy (you are Viewer)' },
};

/** A Docker that answers each command by its first words; every call is recorded. */
function fakeDocker(answers: Record<string, DockerResult | ((args: string[]) => DockerResult)> = {}) {
  const calls: string[][] = [];
  const ok = (out = ''): DockerResult => ({ code: 0, out, err: '' });
  const defaults: Record<string, DockerResult> = {
    'version': ok('27.3.1\n'),
    'container inspect': { code: 1, out: '', err: 'No such container' },
    'pull': ok(), 'image inspect': ok('sha256:abc\n'),
    'run --rm': ok('{"defaultAction":"SCMP_ACT_ERRNO"}\n'),
    'run -d': ok('cid\n'), 'logs': ok('2026-11-28T10:00:00Z sandbox: sealed (bubblewrap, tools user)\n'),
    'start': ok(), 'stop': ok(), 'rm': ok(),
  };
  const docker = async (args: string[], o: { onOut?: (t: string) => void } = {}) => {
    calls.push(args);
    const key = [`${args[0]} ${args[1]}`, args[0]].find((k) => k in answers || k in defaults)!;
    const a = answers[key] ?? defaults[key];
    const r = typeof a === 'function' ? a(args) : a;
    if (r.out) o.onOut?.(r.out);
    return r;
  };
  return { docker, calls };
}

function io(docker: GatewayIo['docker'], answers: Array<string | null> = []): GatewayIo & { stdout: string; stderr: string } {
  const o = {
    stdout: '', stderr: '',
    out: (t: string) => { o.stdout += t; }, err: (t: string) => { o.stderr += t; },
    // the question is shown as a terminal shows it (capability 20's tests read it)
    ask: async (q: string) => { o.stdout += q; return answers.length ? answers.shift()! : null; },
    open: () => undefined, onInterrupt: () => () => undefined,
    env: { AGENTKUBEAPP_HOME: home } as NodeJS.ProcessEnv,
    docker, sleep: async () => undefined, waitMs: 2_000, hostname: 'mac-studio.local',
  };
  return o;
}

describe('aka gateway install', () => {
  it('checks Docker, asks for the image, pulls it, pairs with a one-time code and starts it sealed with the server\'s command, then shows online', async () => {
    signIn();
    let paired = false;
    routes['GET /api/connector'] = () => ({ json: { available: true, max: 10, install: OFFER, can: ALLOWED, connectors: paired ? [gw({ id: 'acme.other', state: 'online', lastSeen: '2020-01-01T00:00:00Z' }), gw({ tools: 23 })] : [gw({ id: 'acme.other', lastSeen: '2020-01-01T00:00:00Z' })] } });
    routes['POST /api/connector/pairing'] = pairRoute('acme.CODE123');
    const d = fakeDocker({ 'run -d': () => { paired = true; return { code: 0, out: 'cid', err: '' }; } });
    const t = io(d.docker, ['1']);
    expect(await main(['gateway', 'install'], t)).toBe(0);
    expect(t.stdout).toContain('Docker 27.3 found');
    expect(t.stdout).toContain('Which image? (Enter: 2)');
    expect(t.stdout).toContain('2 Standard + app development (adds npm, dotnet, cloud CLIs)');
    expect(t.stdout).toContain('Pulled agentkubeapp/connector:latest');
    expect(t.stdout).toContain('Standard · seccomp sandbox');
    expect(t.stdout).toContain('Paired as mac-studio');
    expect(t.stdout).toContain('Running, sealed sandbox');
    expect(t.stdout).toContain('online · 23 tools · your keys stay on this machine');
    // The console's own pairing route, signed with the CLI's token: what the CLI knows about this machine, for the server.
    const seccomp = path.join(home, 'gateway', 'seccomp.json');
    const pair = seen.find((s) => s.key === 'POST /api/connector/pairing')!;
    expect(pair).toMatchObject({ signed: true, body: { image: 'standard', url: new URL(base).origin, hostname: 'mac-studio', name: 'agentkubeapp-connector', volume: 'agentkubeapp-connector', seccompFile: seccomp } });
    // The server's command, run as it came: the image's seccomp profile saved in the gateway folder, the named volume, no
    // --user, the code once (the same argv the CLI built before).
    const run = d.calls.find((a) => a[0] === 'run' && a[1] === '-d')!;
    expect(run).toEqual(['run', '-d', '--name', 'agentkubeapp-connector', '--restart', 'unless-stopped', '--hostname', 'mac-studio', '--security-opt', `seccomp=${seccomp}`, '-e', `AGENTKUBEAPP_URL=${new URL(base).origin}`, '-e', 'AGENTKUBEAPP_PAIR=acme.CODE123', '-v', 'agentkubeapp-connector:/data', 'agentkubeapp/connector:latest']);
    expect(readFileSync(seccomp, 'utf8')).toContain('SCMP_ACT_ERRNO');
    expect(d.calls).toContainEqual(['run', '--rm', '--entrypoint', 'cat', 'agentkubeapp/connector:latest', '/usr/share/agentkubeapp/seccomp.json']);
    const saved = JSON.parse(readFileSync(path.join(home, 'gateway', 'gateway.json'), 'utf8'));
    expect(saved).toMatchObject({ name: 'agentkubeapp-connector', volume: 'agentkubeapp-connector', image: 'standard', connectorId: 'acme.c1', sandbox: true });
    const again = [...run]; again.splice(again.indexOf('AGENTKUBEAPP_PAIR=acme.CODE123') - 1, 2);
    expect(saved.again).toEqual(again); // what update starts again: the server's command without the code
    expect(JSON.stringify(saved)).not.toContain('CODE123');
    expect(t.stdout + t.stderr).not.toContain('CODE123');
  });

  it('Enter takes dev (the default) and asks for the seccomp sandbox (Enter: yes); --no-sandbox runs dev without it', async () => {
    signIn();
    let paired = false;
    routes['GET /api/connector'] = () => ({ json: { available: true, max: 10, install: OFFER, can: ALLOWED, connectors: paired ? [gw()] : [] } });
    routes['POST /api/connector/pairing'] = pairRoute('acme.D1');
    const d = fakeDocker({ 'run -d': () => { paired = true; return { code: 0, out: 'cid', err: '' }; } });
    const t = io(d.docker, ['', '']);
    expect(await main(['gateway', 'install'], t)).toBe(0);
    expect(t.stdout).toContain('Seccomp sandbox? [Y/n]');
    expect(t.stdout).toContain('Standard + app development · seccomp sandbox');
    expect(seen.find((s) => s.key === 'POST /api/connector/pairing')!.body).toMatchObject({ image: 'dev', sandbox: true });
    expect(d.calls.find((a) => a[0] === 'run' && a[1] === '-d')!.join(' ')).toContain('--security-opt seccomp=');
    // again, without the sandbox (as the console's unticked box)
    seen = []; paired = false; rmSync(path.join(home, 'gateway'), { recursive: true, force: true });
    const d2 = fakeDocker({ 'run -d': () => { paired = true; return { code: 0, out: 'cid', err: '' }; } });
    const t2 = io(d2.docker);
    expect(await main(['gateway', 'install', '--image', 'dev', '--no-sandbox'], t2)).toBe(0);
    expect(t2.stdout).not.toContain('Seccomp sandbox?');
    expect(t2.stdout).toContain('Standard + app development · no seccomp sandbox');
    expect(seen.find((s) => s.key === 'POST /api/connector/pairing')!.body).toMatchObject({ image: 'dev', sandbox: false });
    expect(seen.find((s) => s.key === 'POST /api/connector/pairing')!.body).not.toHaveProperty('seccompFile');
    expect(d2.calls.some((a) => a[0] === 'run' && a[1] === '--rm')).toBe(false);
    expect(d2.calls.find((a) => a[0] === 'run' && a[1] === '-d')!.join(' ')).not.toContain('seccomp');
    // the sandbox flags are for dev only
    const d3 = fakeDocker();
    const t3 = io(d3.docker);
    expect(await main(['gateway', 'install', '--image', 'slim', '--no-sandbox'], t3)).toBe(2);
    expect(t3.stderr).toContain('--sandbox and --no-sandbox are for the dev image');
    expect(d3.calls).toHaveLength(0); // said before anything runs (found in the Podman box run)
  });

  it('a person who may not pair is refused first, with the console\'s faded title: no question, no Docker, no code', async () => {
    signIn();
    routes['GET /api/connector'] = () => ({ json: { available: true, max: 1, install: OFFER, can: VIEWER, connectors: [gw()] } });
    const d = fakeDocker();
    const t = io(d.docker, ['1']);
    expect(await main(['gateway', 'install'], t)).toBe(1);
    expect(t.stderr).toContain('✗ Re-pair · needs write on Deploy (you are Viewer)');
    expect(t.stdout).not.toContain('Which image?');
    expect(d.calls).toHaveLength(0);
    expect(seen.map((s) => s.key)).toEqual(['GET /api/connector']);
  });

  it('--image skips the question; --image-tag uses a local image without pulling; --name, --volume and --network go to the server\'s command', async () => {
    signIn();
    let paired = false;
    routes['GET /api/connector'] = () => ({ json: { available: true, max: 10, install: OFFER, can: ALLOWED, connectors: paired ? [gw()] : [] } });
    routes['POST /api/connector/pairing'] = pairRoute('acme.C2');
    const d = fakeDocker({ 'run -d': () => { paired = true; return { code: 0, out: 'cid', err: '' }; } });
    const t = io(d.docker);
    expect(await main(['gateway', 'install', '--image', 'dev', '--sandbox', '--image-tag', 'agentkubeapp/connector:v3', '--name', 'gw2', '--volume', 'gw2-data', '--network', 'container:fe'], t)).toBe(0);
    expect(t.stdout).not.toContain('Which image?');
    expect(t.stdout).not.toContain('Seccomp sandbox?');
    expect(t.stdout).toContain('Using the local image agentkubeapp/connector:v3');
    expect(d.calls.some((a) => a[0] === 'pull')).toBe(false);
    expect(seen.find((s) => s.key === 'POST /api/connector/pairing')!.body).toEqual({ image: 'dev', sandbox: true, url: new URL(base).origin, hostname: 'mac-studio', name: 'gw2', volume: 'gw2-data', network: 'container:fe', ref: 'agentkubeapp/connector:v3', seccompFile: path.join(home, 'gateway', 'seccomp.json') });
    const run = d.calls.find((a) => a[0] === 'run' && a[1] === '-d')!;
    expect(run).toContain('gw2'); expect(run).toContain('gw2-data:/data'); expect(run.join(' ')).toContain('--network container:fe');
    expect(run).not.toContain('--hostname'); // a shared network namespace has the other container's name
    expect(run[run.length - 1]).toBe('agentkubeapp/connector:v3');
  });

  it('without Docker it stops at step 1: only the status read (for the rule and the images), no code', async () => {
    signIn();
    routes['GET /api/connector'] = () => ({ json: { available: true, max: 1, install: OFFER, can: ALLOWED, connectors: [] } });
    const d = fakeDocker({ version: { code: 127, out: '', err: 'not found' } });
    const t = io(d.docker);
    expect(await main(['gateway', 'install', '--image', 'standard'], t)).toBe(1);
    expect(t.stderr).toContain("Docker isn't installed or isn't running");
    expect(seen.map((s) => s.key)).toEqual(['GET /api/connector']);
  });

  it('an older server (no images, no command): the CLI\'s own list and docker run, as before', async () => {
    signIn();
    let paired = false;
    routes['GET /api/connector'] = () => ({ json: { available: true, max: 10, connectors: paired ? [gw()] : [] } });
    routes['POST /api/connector/pairing'] = () => ({ json: { code: 'acme.OLD', expiresAt: now() } });
    const d = fakeDocker({ 'run -d': () => { paired = true; return { code: 0, out: 'cid', err: '' }; } });
    const t = io(d.docker);
    expect(await main(['gateway', 'install', '--image', 'standard'], t)).toBe(0);
    const run = d.calls.find((a) => a[0] === 'run' && a[1] === '-d')!;
    expect(run).toEqual(['run', '-d', '--name', 'agentkubeapp-connector', '--restart', 'unless-stopped', '--hostname', 'mac-studio', '--security-opt', `seccomp=${path.join(home, 'gateway', 'seccomp.json')}`, '-e', `AGENTKUBEAPP_URL=${new URL(base).origin}`, '-e', 'AGENTKUBEAPP_PAIR=acme.OLD', '-v', 'agentkubeapp-connector:/data', 'agentkubeapp/connector:latest']);
  });

  it('when the pairing route is refused it says what is missing and points to Settings › Engine and gateway', async () => {
    signIn();
    routes['GET /api/connector'] = () => ({ json: { available: true, max: 1, connectors: [gw()] } });
    routes['POST /api/connector/pairing'] = () => ({ status: 409, json: { error: 'Your plan includes one connector. Disconnect one first, or upgrade your plan.' } });
    const d = fakeDocker();
    const t = io(d.docker);
    expect(await main(['gateway', 'install', '--image', 'standard'], t)).toBe(1);
    expect(t.stderr).toContain('POST /api/connector/pairing: 409 Your plan includes one connector');
    expect(t.stderr).toContain(`Open Settings › Engine and gateway to pair: ${base}/settings/engine-and-gateway`);
    expect(d.calls.some((a) => a[0] === 'run' && a[1] === '-d')).toBe(false);
  });

  it('when the gateway is off for the account it does not ask for a code', async () => {
    signIn();
    const t = io(fakeDocker().docker);
    expect(await main(['gateway', 'install', '--image', 'slim'], t)).toBe(1);
    expect(t.stderr).toContain('Open Settings › Engine and gateway to pair');
    expect(seen.map((s) => s.key)).toEqual(['GET /api/connector']);
  });

  it('an existing container of that name is left alone', async () => {
    signIn();
    const d = fakeDocker({ 'container inspect': { code: 0, out: 'running|agentkubeapp/connector:latest\n', err: '' } });
    const t = io(d.docker);
    expect(await main(['gateway', 'install', '--image', 'standard'], t)).toBe(1);
    expect(t.stderr).toContain('A container called agentkubeapp-connector already exists');
    expect(d.calls.some((a) => a[0] === 'rm' || (a[0] === 'run' && a[1] === '-d'))).toBe(false);
  });

  it('a container that exits while waiting shows its last log lines', async () => {
    signIn();
    routes['GET /api/connector'] = () => ({ json: { available: true, max: 10, connectors: [] } });
    routes['POST /api/connector/pairing'] = () => ({ json: { code: 'acme.C3', expiresAt: now() } });
    let ran = false;
    const d = fakeDocker({
      'run -d': () => { ran = true; return { code: 0, out: 'cid', err: '' }; },
      'container inspect': () => (ran ? { code: 0, out: 'exited|x\n', err: '' } : { code: 1, out: '', err: 'none' }),
      logs: { code: 0, out: 'pairing refused (403): the code may be used or expired\n', err: '' },
    });
    const t = io(d.docker);
    expect(await main(['gateway', 'install', '--image', 'standard'], t)).toBe(1);
    expect(t.stderr).toContain('The gateway container stopped (exited)');
    expect(t.stderr).toContain('pairing refused');
  });
});

describe('aka gateway status, start, stop, logs, update', () => {
  const saved = async () => {
    signIn();
    let paired = false;
    routes['GET /api/connector'] = () => ({ json: { available: true, max: 10, connectors: paired ? [gw({ tools: 23 })] : [] } });
    routes['POST /api/connector/pairing'] = () => ({ json: { code: 'acme.C', expiresAt: now() } });
    const d = fakeDocker({ 'run -d': () => { paired = true; return { code: 0, out: 'cid', err: '' }; } });
    expect(await main(['gateway', 'install', '--image', 'standard', '--name', 'akv3-gw'], io(d.docker))).toBe(0);
  };

  it('status: online, name, version, image, sealed, tools, folder, from the API, and the local container', async () => {
    await saved();
    const d = fakeDocker({ 'container inspect': { code: 0, out: 'running|agentkubeapp/connector:latest\n', err: '' } });
    const t = io(d.docker);
    expect(await main(['gateway', 'status'], t)).toBe(0);
    expect(t.stdout).toContain('● online  mac-studio  connector 2026.11 · standard image · sealed');
    expect(t.stdout).toContain('Tools     23');
    expect(t.stdout).toContain(`Folder ${path.join(home, 'gateway')}`);
    expect(t.stdout).toContain('Container akv3-gw  · running  · agentkubeapp/connector:latest');
  });

  it('status shows wire when the API sends it (capability 20: the API sends wire; it has no "last work"), and offline with last seen; --json is the API\'s answer', async () => {
    signIn();
    const api = { available: true, max: 10, connectors: [{ ...gw({ state: 'offline', lastSeen: new Date(Date.now() - 5 * 60_000).toISOString() }), wire: 2 }] };
    routes['GET /api/connector'] = () => ({ json: api });
    const t = io(fakeDocker().docker);
    expect(await main(['gateway', 'status'], t)).toBe(0);
    expect(t.stdout).toContain('● offline  mac-studio  connector 2026.11 · wire 2 · standard image');
    expect(t.stdout).not.toContain('Last work');
    expect(t.stdout).toContain('Last seen 5 min ago');
    expect(t.stdout).toContain('not on this machine');
    const j = io(fakeDocker().docker);
    expect(await main(['gateway', 'status', '--json'], j)).toBe(0);
    expect(JSON.parse(j.stdout)).toEqual(api);
  });

  it('update starts the server\'s command again (saved at install, without the code)', async () => {
    signIn();
    let paired = false;
    routes['GET /api/connector'] = () => ({ json: { available: true, max: 10, install: OFFER, can: ALLOWED, connectors: paired ? [gw()] : [] } });
    routes['POST /api/connector/pairing'] = pairRoute('acme.U1');
    const d = fakeDocker({ 'run -d': () => { paired = true; return { code: 0, out: 'cid', err: '' }; } });
    expect(await main(['gateway', 'install', '--image', 'dev', '--no-sandbox', '--name', 'gwu'], io(d.docker))).toBe(0);
    const u = fakeDocker();
    expect(await main(['gateway', 'update'], io(u.docker))).toBe(0);
    const run = u.calls.find((a) => a[0] === 'run' && a[1] === '-d')!;
    expect(run).toEqual(serverRun({ image: 'dev', sandbox: false, url: new URL(base).origin, hostname: 'mac-studio', name: 'gwu', volume: 'agentkubeapp-connector' }));
    expect(u.calls).toContainEqual(['pull', 'agentkubeapp/connector:dev']);
  });

  it('status with nothing paired says how to install', async () => {
    signIn();
    routes['GET /api/connector'] = () => ({ json: { available: true, max: 1, connectors: [] } });
    const t = io(fakeDocker().docker);
    expect(await main(['gateway', 'status'], t)).toBe(0);
    expect(t.stdout).toContain('No gateway paired yet. Install one: aka gateway install');
  });

  it('start, stop and logs are local Docker operations on the saved container', async () => {
    await saved();
    const d = fakeDocker();
    const t = io(d.docker);
    expect(await main(['gateway', 'stop'], t)).toBe(0);
    expect(t.stdout).toContain('Stopped akv3-gw');
    expect(await main(['gateway', 'start'], t)).toBe(0);
    expect(t.stdout).toContain('Starting akv3-gw … ✓ online');
    expect(await main(['gateway', 'logs', '--tail', '20'], t)).toBe(0);
    expect(t.stdout).toContain('sandbox: sealed');
    expect(d.calls).toContainEqual(['stop', 'akv3-gw']);
    expect(d.calls).toContainEqual(['start', 'akv3-gw']);
    expect(d.calls).toContainEqual(['logs', '--tail', '20', 'akv3-gw']);
  });

  it('update pulls, then starts the same name and volume again without a pairing code', async () => {
    await saved();
    let id = 'sha256:old';
    const d = fakeDocker({ pull: () => { id = 'sha256:new'; return { code: 0, out: '', err: '' }; }, 'image inspect': () => ({ code: 0, out: `${id}\n`, err: '' }) });
    const t = io(d.docker);
    expect(await main(['gateway', 'update'], t)).toBe(0);
    expect(t.stdout).toContain('Pulling agentkubeapp/connector:latest … ✓ new image');
    expect(t.stdout).toContain('Restarting … ✓ online · connector 2026.11');
    expect(d.calls).toContainEqual(['rm', '-f', 'akv3-gw']);
    const run = d.calls.find((a) => a[0] === 'run' && a[1] === '-d')!;
    expect(run.join(' ')).not.toContain('AGENTKUBEAPP_PAIR');
    expect(run).toContain('agentkubeapp-connector:/data');
  });

  it('update without an installed gateway says so', async () => {
    signIn();
    const t = io(fakeDocker().docker);
    expect(await main(['gateway', 'update'], t)).toBe(2);
    expect(t.stderr).toContain('aka gateway install');
  });
});

describe('aka gateway, the rest', () => {
  it('needs a sign-in for the API, and lists its commands in help', async () => {
    const t = io(fakeDocker().docker);
    expect(await main(['gateway', 'status'], t)).toBe(2);
    expect(t.stderr).toContain('aka login');
    const h = io(fakeDocker().docker);
    expect(await main(['help'], h)).toBe(0);
    expect(h.stdout).toContain('gateway install');
    expect(COMMANDS.filter((c) => c.name.startsWith('gateway ')).map((c) => c.name)).toEqual(['gateway install', 'gateway status', 'gateway start', 'gateway stop', 'gateway logs', 'gateway update', 'gateway secrets', 'gateway disconnect']);
    const g = io(fakeDocker().docker);
    expect(await main(['gateway'], g)).toBe(0);
    expect(g.stdout).toContain('aka gateway update');
  });

  it('secrets: the console\'s gateway line and rows (the server\'s words), the hint for a missing value; the states exit 1', async () => {
    signIn();
    routes['GET /api/connector/secrets'] = () => ({ json: { paired: true, online: true, connector: { id: 'acme.c1', label: 'mac-studio', version: '2' }, scanned: 3, sources: ['env'], line: { title: 'Local gateway connected', sub: 'found 2 keys in your agent files' },
      keys: [{ name: 'WORKDAY_TOKEN', status: 'set', source: 'env', usedBy: [], detail: 'open-enrollment · gateway environment' }, { name: 'TWILIO', status: 'missing', source: null, usedBy: [], detail: 'channels · sms · not set on your gateway' }] } });
    const t = io(fakeDocker().docker);
    expect(await main(['gateway', 'secrets'], t)).toBe(0);
    expect(t.stdout).toContain('● Local gateway connected  found 2 keys in your agent files');
    expect(t.stdout).toContain('WORKDAY_TOKEN  set');
    expect(t.stdout).toContain('open-enrollment · gateway environment');
    expect(t.stdout).toContain('TWILIO         missing');
    expect(t.stdout).toContain('a line TWILIO=… in /data/.env on its volume, or -e TWILIO=… when it starts');
    routes['GET /api/connector/secrets'] = () => ({ status: 409, json: { keys: [], paired: false, online: false, reason: 'no-connector', error: 'none is connected', line: { title: 'No gateway connected', sub: 'none is connected' } } });
    const n = io(fakeDocker().docker);
    expect(await main(['gateway', 'secrets'], n)).toBe(1);
    expect(n.stdout).toContain('● No gateway connected  none is connected');
    expect(n.stdout).toContain('The scan runs on your own gateway, so it needs the gateway online.');
    const j = io(fakeDocker().docker);
    expect(await main(['gateway', 'secrets', '--json'], j)).toBe(1);
    expect(JSON.parse(j.stdout)).toMatchObject({ status: 409, reason: 'no-connector' });
  });

  it('disconnect: refused first for a person who may not; asks y/N; this machine\'s gateway, the only one, or the id; several: the list and the usage', async () => {
    signIn();
    routes['GET /api/connector'] = () => ({ json: { available: true, max: 10, can: VIEWER, connectors: [gw()] } });
    const v = io(fakeDocker().docker, ['y']);
    expect(await main(['gateway', 'disconnect'], v)).toBe(1);
    expect(v.stderr).toContain('✗ Disconnect · needs delete on Deploy (you are Viewer)');
    expect(v.stdout).not.toContain('Disconnect mac-studio');
    expect(seen.map((s) => s.key)).toEqual(['GET /api/connector']);
    // the console's confirm and done line, as the server sends them
    const confirm = 'Disconnect mac-studio? It stops at once; to use it again you pair it with a new code.';
    routes['GET /api/connector'] = () => ({ json: { available: true, max: 10, can: ALLOWED, connectors: [{ ...gw(), confirm }] } });
    routes['DELETE /api/connector/acme.c1'] = () => ({ json: { ok: true, message: 'Disconnected mac-studio' } });
    const no = io(fakeDocker().docker, ['n']);
    expect(await main(['gateway', 'disconnect'], no)).toBe(0);
    expect(no.stdout).toContain(`${confirm} (acme.c1) [y/N]`);
    expect(no.stdout).toContain('Nothing changed.');
    expect(seen.some((s) => s.key.startsWith('DELETE'))).toBe(false);
    const yes = io(fakeDocker().docker);
    expect(await main(['gateway', 'disconnect', 'acme.c1', '--yes'], yes)).toBe(0);
    expect(yes.stdout).toContain('✓ Disconnected mac-studio');
    expect(seen.filter((s) => s.key === 'DELETE /api/connector/acme.c1')).toHaveLength(1);
    routes['GET /api/connector'] = () => ({ json: { available: true, max: 10, can: ALLOWED, connectors: [gw(), gw({ id: 'acme.c2' })] } });
    const two = io(fakeDocker().docker);
    expect(await main(['gateway', 'disconnect'], two)).toBe(2);
    expect(two.stdout).toContain('acme.c2');
    expect(two.stderr).toContain('Usage: aka gateway disconnect [<id>] [--yes]');
    const unknown = io(fakeDocker().docker);
    expect(await main(['gateway', 'disconnect', 'acme.zz', '--yes'], unknown)).toBe(1);
    expect(unknown.stderr).toContain('No paired gateway acme.zz.');
  });

  it('runArgs without seccomp (an image without the profile) and without a code', () => {
    expect(runArgs({ name: 'n', volume: 'v', image: 'slim', ref: 'agentkubeapp/connector:slim', url: 'https://agentkube.app' })).toEqual(['run', '-d', '--name', 'n', '--restart', 'unless-stopped', '-e', 'AGENTKUBEAPP_URL=https://agentkube.app', '-v', 'v:/data', 'agentkubeapp/connector:slim']);
    expect(existsSync(path.join(home, 'gateway'))).toBe(false);
  });
});
