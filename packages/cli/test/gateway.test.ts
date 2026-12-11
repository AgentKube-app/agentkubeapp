// `aka gateway …` against a mock of the API (the console's gateway routes) and a mocked Docker.
import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkCliRequest, loadOrCreateKey, updateConfig } from '@agentkubeapp/core';
import { main } from '../src/cli.js';
import { COMMANDS } from '../src/commands.js';
import { gateway, runArgs, type DockerResult, type GatewayIo } from '../src/commands/gateway.js';
import { AREA_COMMANDS } from '../src/commands/registry.js';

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
const REFS: Record<string, string> = { standard: 'agentkubeapp/gateway:latest', dev: 'agentkubeapp/gateway:dev', slim: 'agentkubeapp/gateway:slim' };
/** The gateway start command's app preview port and variable (the CLI's own docker run). */
const PREVIEW = ['-p', '127.0.0.1:8800:8800', '-e', 'AGENTKUBEAPP_PREVIEW_LOCAL=http://localhost:8800'];
function serverRun(b: PairBody, code?: string): string[] {
  const sealed = b.image === 'slim' ? false : b.image === 'dev' ? b.sandbox !== false : true;
  const file = sealed ? b.seccompFile ?? 'agentkube-seccomp.json' : null;
  const shared = !!b.network && b.network.startsWith('container:');
  return ['run', '-d', '--name', b.name ?? 'agentkubeapp-gateway', '--restart', 'unless-stopped', ...(b.network ? ['--network', b.network] : []), ...(b.hostname && !shared ? ['--hostname', b.hostname] : []),
    ...(file ? ['--security-opt', `seccomp=${file}`] : []), '-e', `AGENTKUBEAPP_URL=${b.url ?? 'https://agentkube.app'}`, ...(code ? ['-e', `AGENTKUBEAPP_PAIR=${code}`] : []), '-v', `${b.volume ?? 'agentkubeapp-gateway'}:/data`, b.ref ?? REFS[b.image ?? 'standard']];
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
    expect(t.stdout).toContain('Pulled agentkubeapp/gateway:latest');
    expect(t.stdout).toContain('Standard · seccomp sandbox');
    expect(t.stdout).toContain('Paired as mac-studio');
    expect(t.stdout).toContain('Running, sealed sandbox');
    expect(t.stdout).toContain('online · 23 tools · your keys stay on this machine');
    // The console's own pairing route, signed with the CLI's token: what the CLI knows about this machine, for the server.
    const seccomp = path.join(home, 'gateway', 'seccomp.json');
    const pair = seen.find((s) => s.key === 'POST /api/connector/pairing')!;
    expect(pair).toMatchObject({ signed: true, body: { image: 'standard', url: new URL(base).origin, hostname: 'mac-studio', name: 'agentkubeapp-gateway', volume: 'agentkubeapp-gateway', seccompFile: seccomp } });
    // The server's command, run as it came: the image's seccomp profile saved in the gateway folder, the named volume, no
    // --user, the code once (the same argv the CLI built before).
    const run = d.calls.find((a) => a[0] === 'run' && a[1] === '-d')!;
    expect(run).toEqual(['run', '-d', '--name', 'agentkubeapp-gateway', '--restart', 'unless-stopped', '--hostname', 'mac-studio', '--security-opt', `seccomp=${seccomp}`, '-e', `AGENTKUBEAPP_URL=${new URL(base).origin}`, '-e', 'AGENTKUBEAPP_PAIR=acme.CODE123', '-v', 'agentkubeapp-gateway:/data', 'agentkubeapp/gateway:latest']);
    expect(readFileSync(seccomp, 'utf8')).toContain('SCMP_ACT_ERRNO');
    expect(d.calls).toContainEqual(['run', '--rm', '--entrypoint', 'cat', 'agentkubeapp/gateway:latest', '/usr/share/agentkubeapp/seccomp.json']);
    const saved = JSON.parse(readFileSync(path.join(home, 'gateway', 'gateway.json'), 'utf8'));
    expect(saved).toMatchObject({ name: 'agentkubeapp-gateway', volume: 'agentkubeapp-gateway', image: 'standard', connectorId: 'acme.c1', sandbox: true });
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
    expect(await main(['gateway', 'install', '--image', 'dev', '--sandbox', '--image-tag', 'agentkubeapp/gateway:v3', '--name', 'gw2', '--volume', 'gw2-data', '--network', 'container:fe'], t)).toBe(0);
    expect(t.stdout).not.toContain('Which image?');
    expect(t.stdout).not.toContain('Seccomp sandbox?');
    expect(t.stdout).toContain('Using the local image agentkubeapp/gateway:v3');
    expect(d.calls.some((a) => a[0] === 'pull')).toBe(false);
    expect(seen.find((s) => s.key === 'POST /api/connector/pairing')!.body).toEqual({ image: 'dev', sandbox: true, url: new URL(base).origin, hostname: 'mac-studio', name: 'gw2', volume: 'gw2-data', network: 'container:fe', ref: 'agentkubeapp/gateway:v3', seccompFile: path.join(home, 'gateway', 'seccomp.json') });
    const run = d.calls.find((a) => a[0] === 'run' && a[1] === '-d')!;
    expect(run).toContain('gw2'); expect(run).toContain('gw2-data:/data'); expect(run.join(' ')).toContain('--network container:fe');
    expect(run).not.toContain('--hostname'); // a shared network namespace has the other container's name
    expect(run[run.length - 1]).toBe('agentkubeapp/gateway:v3');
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
    expect(run).toEqual(['run', '-d', '--name', 'agentkubeapp-gateway', '--restart', 'unless-stopped', '--hostname', 'mac-studio', '--security-opt', `seccomp=${path.join(home, 'gateway', 'seccomp.json')}`, '-e', `AGENTKUBEAPP_URL=${new URL(base).origin}`, '-e', 'AGENTKUBEAPP_PAIR=acme.OLD', ...PREVIEW, '-v', 'agentkubeapp-gateway:/data', 'agentkubeapp/gateway:latest']);
  });

  it('when the pairing route is refused it says what is missing and points to Settings › Execution & Gateway', async () => {
    signIn();
    routes['GET /api/connector'] = () => ({ json: { available: true, max: 1, connectors: [gw()] } });
    routes['POST /api/connector/pairing'] = () => ({ status: 409, json: { error: 'Your plan includes one connector. Disconnect one first, or upgrade your plan.' } });
    const d = fakeDocker();
    const t = io(d.docker);
    expect(await main(['gateway', 'install', '--image', 'standard'], t)).toBe(1);
    expect(t.stderr).toContain('POST /api/connector/pairing: 409 Your plan includes one connector');
    expect(t.stderr).toContain(`Open Settings › Execution & Gateway to pair: ${base}/settings/engine-and-gateway`);
    expect(d.calls.some((a) => a[0] === 'run' && a[1] === '-d')).toBe(false);
  });

  it('when the gateway is off for the account it does not ask for a code', async () => {
    signIn();
    const t = io(fakeDocker().docker);
    expect(await main(['gateway', 'install', '--image', 'slim'], t)).toBe(1);
    expect(t.stderr).toContain('Open Settings › Execution & Gateway to pair');
    expect(seen.map((s) => s.key)).toEqual(['GET /api/connector']);
  });

  it('an existing container of that name is left alone', async () => {
    signIn();
    const d = fakeDocker({ 'container inspect': { code: 0, out: 'running|agentkubeapp/gateway:latest\n', err: '' } });
    const t = io(d.docker);
    expect(await main(['gateway', 'install', '--image', 'standard'], t)).toBe(1);
    expect(t.stderr).toContain('A container called agentkubeapp-gateway already exists');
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
    const d = fakeDocker({ 'container inspect': { code: 0, out: 'running|agentkubeapp/gateway:latest\n', err: '' } });
    const t = io(d.docker);
    expect(await main(['gateway', 'status'], t)).toBe(0);
    expect(t.stdout).toContain('● online  mac-studio  gateway 2026.11 · standard image · sealed');
    expect(t.stdout).toContain('Tools     23');
    expect(t.stdout).toContain(`Folder ${path.join(home, 'gateway')}`);
    expect(t.stdout).toContain('Container akv3-gw  · running  · agentkubeapp/gateway:latest');
  });

  it('status shows wire when the API sends it (capability 20: the API sends wire; it has no "last work"), and offline with last seen; --json is the API\'s answer', async () => {
    signIn();
    const api = { available: true, max: 10, connectors: [{ ...gw({ state: 'offline', lastSeen: new Date(Date.now() - 5 * 60_000).toISOString() }), wire: 2 }] };
    routes['GET /api/connector'] = () => ({ json: api });
    const t = io(fakeDocker().docker);
    expect(await main(['gateway', 'status'], t)).toBe(0);
    expect(t.stdout).toContain('● offline  mac-studio  gateway 2026.11 · wire 2 · standard image');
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
    expect(run).toEqual(serverRun({ image: 'dev', sandbox: false, url: new URL(base).origin, hostname: 'mac-studio', name: 'gwu', volume: 'agentkubeapp-gateway' }));
    expect(u.calls).toContainEqual(['pull', 'agentkubeapp/gateway:dev']);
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
    expect(t.stdout).toContain('Pulling agentkubeapp/gateway:latest … ✓ new image');
    expect(t.stdout).toContain('Restarting … ✓ online · gateway 2026.11');
    expect(d.calls).toContainEqual(['rm', '-f', 'akv3-gw']);
    const run = d.calls.find((a) => a[0] === 'run' && a[1] === '-d')!;
    expect(run.join(' ')).not.toContain('AGENTKUBEAPP_PAIR');
    expect(run).toContain('agentkubeapp-gateway:/data');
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
    expect(COMMANDS.filter((c) => c.name.startsWith('gateway ')).map((c) => c.name)).toEqual(['gateway install', 'gateway status', 'gateway start', 'gateway stop', 'gateway logs', 'gateway update', 'gateway secrets', 'gateway disconnect', 'gateway switch', 'gateway packages', 'gateway tag', 'gateway sandbox']);
    const g = io(fakeDocker().docker);
    expect(await main(['gateway'], g)).toBe(0);
    expect(g.stdout).toContain('aka gateway update');
  });

  it('packages (2-3a): the Installed list as the console draws it; remove asks first; a waiting set points to the Inbox; the dependencies setting; the SBOM; refused first', async () => {
    signIn();
    const ID = 'a'.repeat(64); const PEND = 'b'.repeat(64);
    const yes = { allowed: true, title: 'x' };
    const list = (can = { remove: yes, setting: yes }) => ({ json: {
      rows: [
        { id: ID, kind: 'project', state: 'installed', packages: [{ ecosystem: 'npm', name: 'vite', version: '5.4.10', direct: true, verified: 'verified' }, { ecosystem: 'npm', name: 'left-pad', version: '1.3.0', direct: true, verified: 'unlisted' }], total: 212, why: [{ tool: 'build-app', agent: 'react-lc', file: 'app/package.json' }], installedAt: '2026-12-02T03:11:00.000Z', how: 'automatically', checkedAt: '2026-12-03T03:11:00.000Z', advisories: [{ id: 'GHSA-x', severity: 'high', package: 'vite@5.4.10' }], size: 48 * 1048576, lastUsed: '2026-12-03T04:00:00.000Z', removable: true },
        { id: PEND, kind: 'project', state: 'pending', packages: [{ ecosystem: 'nuget', name: 'xunit', version: '2.9.2', direct: true, verified: 'verified' }], total: 1, why: [{ tool: 'dotnet-workspace' }], installedAt: null, how: 'waiting for approval in the Inbox', checkedAt: null, advisories: [], size: null, lastUsed: null, removable: true },
        { id: 'image:pypi', kind: 'image', state: 'installed', packages: [{ ecosystem: 'pypi', name: 'requests', version: '2.34.2', direct: true }], total: 1, why: [{ file: 'Python libraries in the image' }], installedAt: null, how: 'in the image', checkedAt: null, advisories: [], size: null, lastUsed: null, removable: false },
        // a held set the Owner approved in the Inbox (the run again installed it): who, and the advisories accepted
        { id: 'c'.repeat(64), kind: 'project', state: 'installed', packages: [{ ecosystem: 'npm', name: 'react-router', version: '6.28.0', direct: true }], total: 3, why: [{ tool: 'build-app' }], installedAt: '2026-12-02T04:00:00.000Z', how: 'approved by owner@example.test (advisories GHSA-y)', checkedAt: '2026-12-02T04:00:00.000Z', advisories: [], size: 1048576, lastUsed: null, removable: true },
      ],
      audit: [], dependencies: { mode: 'approve', label: 'after approval', problems: [] }, can, alerts: 1, alert: '1 package installed on your gateway has a new security advisory. Review them in Settings › Execution & Gateway › Installed (aka gateway packages).', total: 214,
    } });
    routes['GET /api/connector/packages'] = () => list();
    const t = io(fakeDocker().docker);
    expect(await main(['gateway', 'packages'], t)).toBe(0);
    for (const s of ['Installed  Project dependencies: after approval', 'has a new security advisory', 'vite 5.4.10, left-pad 1.3.0 +210 more (npm)', 'project dependency', 'tool build-app, agent react-lc, app/package.json', '2026-12-02 03:11 · automatically', '1 new advisory: GHSA-x (high)', 'no (warned): left-pad', '48 MB', 'waiting for approval in the Inbox', 'image built-in', 'in the image', 'aka inbox', '2026-12-02 04:00 · approved by owner@example.test (advisories GHSA-y)']) expect(t.stdout).toContain(s);
    expect(t.stdout).not.toContain('packages approve');
    // remove: y/N first (nothing on N), then the server's words
    let removed = '';
    routes[`DELETE /api/connector/packages/${ID}`] = () => { removed = ID; return { json: { ok: true, message: 'Removed vite@5.4.10 (212 in all) · the next run that needs it installs it again' } }; };
    const n = io(fakeDocker().docker, ['n']);
    expect(await main(['gateway', 'packages', 'remove', ID.slice(0, 12)], n)).toBe(0);
    expect(n.stdout).toContain('Nothing changed.'); expect(removed).toBe('');
    const y = io(fakeDocker().docker);
    expect(await main(['gateway', 'packages', 'remove', ID.slice(0, 12), '--yes'], y)).toBe(0);
    expect(y.stdout).toContain('Removed vite@5.4.10 (212 in all) · the next run that needs it installs it again');
    const img = io(fakeDocker().docker);
    expect(await main(['gateway', 'packages', 'remove', 'image:pypi', '--yes'], img)).toBe(1);
    expect(img.stderr).toContain('part of the gateway image');
    // a set waiting for approval is decided in the Inbox (aka approve), the run that asked for it then goes on: no approve here
    expect(await main(['gateway', 'packages', 'approve', PEND.slice(0, 12)], io(fakeDocker().docker))).toBe(2);
    // and the conversation's own packages card is gone with it (the Inbox item is the approval)
    expect(await main(['conversation', 'sess_1', 'packages'], io(fakeDocker().docker))).toBe(2);
    routes['PUT /api/connector/packages/policy'] = () => ({ json: { ok: true, message: 'Project dependencies: automatic' } });
    const d = io(fakeDocker().docker);
    expect(await main(['gateway', 'packages', 'dependencies', 'auto'], d)).toBe(0);
    expect(d.stdout).toContain('Project dependencies: automatic');
    expect(await main(['gateway', 'packages', 'dependencies', 'sometimes'], io(fakeDocker().docker))).toBe(2);
    routes['GET /api/connector/packages/sbom'] = () => ({ json: { bomFormat: 'CycloneDX', specVersion: '1.5', components: [] } });
    const s = io(fakeDocker().docker);
    expect(await main(['gateway', 'packages', '--sbom'], s)).toBe(0);
    expect(JSON.parse(s.stdout).bomFormat).toBe('CycloneDX');
    // refused first, with the console's faded title, before any question
    routes['GET /api/connector/packages'] = () => list({ remove: { allowed: false, title: 'Remove · needs delete on Deploy (you are Viewer)' }, setting: { allowed: false, title: 'Change project dependencies · needs write on Deploy (you are Viewer)' } });
    const v = io(fakeDocker().docker);
    expect(await main(['gateway', 'packages', 'remove', ID.slice(0, 12)], v)).toBe(1);
    expect(v.stderr).toContain('Remove · needs delete on Deploy (you are Viewer)');
    // the states exit 1 with the console's line
    routes['GET /api/connector/packages'] = () => ({ status: 503, json: { rows: [], audit: [], reason: 'offline', line: 'The Installed list comes from your gateway, so it needs the gateway online.' } });
    const off = io(fakeDocker().docker);
    expect(await main(['gateway', 'packages'], off)).toBe(1);
    expect(off.stdout).toContain('needs the gateway online');
  });

  it('packages: each row names its gateway (label and short id) and the alert names the gateway, from the same route data', async () => {
    signIn();
    const row = (id: string, gw: { id: string; label: string }, adv: boolean) => ({ id, kind: 'tool', state: 'installed', packages: [{ ecosystem: 'npm', name: 'axios', version: '1.6.0', direct: true, verified: 'verified' }], total: 1, why: [{ tool: 'http-fetch' }], installedAt: null, how: 'automatically', checkedAt: null, advisories: adv ? [{ id: 'GHSA-jr5f-v2jv-69x6', severity: 'HIGH', package: 'axios@1.6.0' }] : [], size: null, lastUsed: null, removable: true, gateway: gw });
    routes['GET /api/connector/packages'] = () => ({ json: { rows: [row('r1', { id: 'gw_3f2a9c1d', label: 'dev-gw' }, true), row('r2', { id: 'gw_77aa0011', label: 'prod-gw' }, false)], audit: [], alerts: 1, alert: '1 package installed on your gateway has a new security advisory. Review them in Settings › Engine and gateway › Installed (aka gateway packages).' } });
    const t = io(fakeDocker().docker);
    expect(await main(['gateway', 'packages'], t)).toBe(0);
    expect(t.stdout).toContain('1 package installed on gateway dev-gw (gw_3f2a…) has a new security advisory. Review them in Settings › Execution & Gateway › Installed (aka gateway packages).');
    expect(t.stdout).not.toContain('Engine and gateway');
    expect(t.stdout).toMatch(/Gateway +dev-gw \(gw_3f2a…\)/);
    expect(t.stdout).toMatch(/Gateway +prod-gw \(gw_77aa…\)/);
    // a name from gateways.yaml (aka gateway tag) is shown in place of the label
    routes['GET /api/files/gateways.yaml'] = () => ({ json: { path: 'gateways.yaml', content: 'gateways:\n  gw_3f2a9c1d:\n    name: cli-dev-gw\n', mtime: now() } });
    const n = io(fakeDocker().docker);
    expect(await main(['gateway', 'packages'], n)).toBe(0);
    expect(n.stdout).toMatch(/Gateway +cli-dev-gw \(gw_3f2a…\)/);
    expect(n.stdout).toMatch(/Gateway +prod-gw \(gw_77aa…\)/);
  });

  describe('tag: the repository\'s gateways.yaml, as Settings › Execution & Gateway › Edit tags saves it', () => {
    const CONN = () => ({ json: { available: true, max: 3, connectors: [{ ...gw({ id: 'gw_3f2a9c1d' }), label: 'mac-studio' }, { ...gw({ id: 'gw_77aa0011', state: 'offline' }), label: 'prod-box' }], placement: { default: 'hosted', tools: {} } } });
    let file: string | null;
    beforeEach(() => {
      file = 'gateways:\n  gw_3f2a9c1d:\n    name: cli-dev-gw\n    tags:\n      environment: dev\n      team: payments\n';
      routes['GET /api/connector'] = CONN;
      routes['GET /api/files/gateways.yaml'] = () => (file === null ? { status: 404, json: { error: 'not found' } } : { json: { path: 'gateways.yaml', content: file, mtime: now() } });
      routes['PUT /api/files/gateways.yaml'] = (b) => { file = (b as { content: string }).content; return { json: { path: 'gateways.yaml', mtime: now(), diagnostics: [] } }; };
    });

    it('lists every paired gateway with its name and tags (--json too)', async () => {
      signIn();
      const t = io(fakeDocker().docker);
      expect(await main(['gateway', 'tag'], t)).toBe(0);
      expect(t.stdout).toMatch(/cli-dev-gw +gw_3f2a9c1d +online/);
      expect(t.stdout).toMatch(/Tags +environment=dev team=payments/);
      expect(t.stdout).toMatch(/prod-box +gw_77aa0011 +offline/);
      expect(t.stdout).toMatch(/Tags +none/);
      expect(t.stdout).toContain('Push to the gateway: coming soon');
      const j = io(fakeDocker().docker);
      expect(await main(['gateway', 'tag', '--json'], j)).toBe(0);
      expect(JSON.parse(j.stdout).gateways.map((g: { id: string; name: string; tags: unknown }) => [g.id, g.name, g.tags])).toEqual([['gw_3f2a9c1d', 'cli-dev-gw', { environment: 'dev', team: 'payments' }], ['gw_77aa0011', 'prod-box', {}]]);
      expect(seen.some((s) => s.key.startsWith('PUT'))).toBe(false);
    });

    it('sets tags on a gateway by name or id, through PUT /api/files/gateways.yaml, keeping the others', async () => {
      signIn();
      const t = io(fakeDocker().docker);
      expect(await main(['gateway', 'tag', 'cli-dev-gw', 'project=cli-a', 'region=eu-west'], t)).toBe(0);
      expect(t.stdout).toContain('Tags saved for cli-dev-gw');
      expect(t.stdout).toMatch(/Tags +environment=dev project=cli-a region=eu-west team=payments/);
      const put = seen.find((s) => s.key === 'PUT /api/files/gateways.yaml')!;
      expect(put.signed).toBe(true);
      expect(put.body).toMatchObject({ message: 'Gateway tags: cli-dev-gw' });
      expect(file).toContain('gw_3f2a9c1d:\n    name: cli-dev-gw\n    tags:\n      environment: dev\n      project: cli-a\n');
      // a new entry by id (the file absent: created), and name= names it
      file = null;
      const n = io(fakeDocker().docker);
      expect(await main(['gateway', 'tag', 'gw_77aa0011', 'environment=prod', 'name=prod-gw'], n)).toBe(0);
      expect(n.stdout).toContain('Tags saved for prod-gw');
      expect(file).toContain('gw_77aa0011:\n    name: prod-gw\n    tags:\n      environment: prod\n');
    });

    it('--remove takes keys away; bad pairs and unknown gateways are refused without a write', async () => {
      signIn();
      const t = io(fakeDocker().docker);
      expect(await main(['gateway', 'tag', 'gw_3f2a9c1d', '--remove', 'team'], t)).toBe(0);
      expect(t.stdout).toMatch(/Tags +environment=dev\n/);
      expect(file).not.toContain('team');
      const before = seen.filter((s) => s.key.startsWith('PUT')).length;
      const bad = io(fakeDocker().docker);
      expect(await main(['gateway', 'tag', 'cli-dev-gw', 'team'], bad)).toBe(2);
      expect(bad.stderr).toContain('"team": write key=value.');
      const none = io(fakeDocker().docker);
      expect(await main(['gateway', 'tag', 'nope', 'team=x'], none)).toBe(1);
      expect(none.stderr).toContain('No paired gateway nope.');
      expect(await main(['gateway', 'tag', '--remove', 'team'], io(fakeDocker().docker))).toBe(2);
      expect(seen.filter((s) => s.key.startsWith('PUT')).length).toBe(before);
    });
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
    expect(runArgs({ name: 'n', volume: 'v', image: 'slim', ref: 'agentkubeapp/gateway:slim', url: 'https://agentkube.app' })).toEqual(['run', '-d', '--name', 'n', '--restart', 'unless-stopped', '-e', 'AGENTKUBEAPP_URL=https://agentkube.app', ...PREVIEW, '-v', 'v:/data', 'agentkubeapp/gateway:slim']);
    expect(existsSync(path.join(home, 'gateway'))).toBe(false);
  });
});

describe('2-5 part 2: install order, Re-pair, status, secrets and switch', () => {
  const save = (s: Record<string, unknown>) => { mkdirSync(path.join(home, 'gateway'), { recursive: true }); writeFileSync(path.join(home, 'gateway', 'gateway.json'), JSON.stringify(s)); };
  const SWITCH = { standard: { allowed: true, title: 'Switch to standard' }, dev: { allowed: true, title: 'Switch to standard + app development' } };
  const IMAGES = { standard: { docker: 'docker run --rm … latest > agentkube-seccomp.json\ndocker rm -f agentkubeapp-gateway && docker run … agentkubeapp/gateway:latest', podman: 'podman … latest' }, dev: { docker: 'docker run --rm … dev > agentkube-seccomp.json\ndocker rm -f agentkubeapp-gateway && docker run … agentkubeapp/gateway:dev', podman: 'podman … dev' } };
  const LINE = { standard: 'Switches the running gateway to Standard, keeping its data (no new pairing):', dev: 'Switches the running gateway to Standard + app development, keeping its data (no new pairing):' };

  it('S2-50: the image is asked before Docker is checked; without Docker it stops after the choice', async () => {
    signIn();
    routes['GET /api/connector'] = () => ({ json: { available: true, max: 10, install: OFFER, can: ALLOWED, connectors: [] } });
    const t = io(fakeDocker({ version: { code: 127, out: '', err: 'no docker' } }).docker, ['1']);
    expect(await main(['gateway', 'install'], t)).toBe(1);
    expect(t.stdout.indexOf('[1/4] Image')).toBeGreaterThan(-1);
    expect(t.stdout.indexOf('Which image?')).toBeLessThan(t.stdout.indexOf('[2/4] Docker'));
    expect(t.stderr).toContain("Docker isn't installed or isn't running here.");
  });

  it('S2-46: installing again on this machine replaces the gateway aka paired here (a Re-pair), so the plan allows it', async () => {
    signIn();
    save({ name: 'agentkubeapp-gateway', volume: 'agentkubeapp-gateway', image: 'standard', ref: REFS.standard, url: 'https://agentkube.app', connectorId: 'acme.c1' });
    let paired = false;
    routes['GET /api/connector'] = () => ({ json: { available: true, max: 1, install: OFFER, can: ALLOWED, connectors: paired ? [gw({ id: 'acme.new' })] : [gw({ id: 'acme.c1' })] } });
    routes['POST /api/connector/pairing'] = pairRoute('acme.CODE9');
    const d = fakeDocker({ 'run -d': () => { paired = true; return { code: 0, out: 'cid', err: '' }; } });
    expect(await main(['gateway', 'install', '--image', 'standard'], io(d.docker))).toBe(0);
    expect(seen.find((s) => s.key === 'POST /api/connector/pairing')?.body).toMatchObject({ image: 'standard', replaces: 'acme.c1' });
  });

  it('S2-51 and S2-45: --json is the whole answer; an older gateway gets the Update line', async () => {
    signIn();
    const answer = { available: true, max: 1, install: OFFER, can: { ...ALLOWED, switch: SWITCH }, connectors: [gw({ version: '0.0.9' })], placement: { default: 'hosted', tools: {} }, demoSwitch: false, images: IMAGES, latest: '0.1.0', latestText: 'Gateway 0.1.0 is available: pull its image again and start it, keeping its pairing and data (aka gateway update does both).', switchText: LINE };
    routes['GET /api/connector'] = () => ({ json: answer });
    routes['GET /api/connector/sandbox'] = () => ({ json: { online: true, paired: true, isolation: 'sealed' } });
    const j = io(fakeDocker().docker);
    expect(await main(['gateway', 'status', '--json'], j)).toBe(0);
    expect(JSON.parse(j.stdout)).toEqual(answer);
    const t = io(fakeDocker().docker);
    expect(await main(['gateway', 'status'], t)).toBe(0);
    expect(t.stdout).toContain(answer.latestText);
    routes['GET /api/connector'] = () => ({ json: { ...answer, connectors: [gw({ version: '0.1.0' })] } });
    const u = io(fakeDocker().docker);
    expect(await main(['gateway', 'status'], u)).toBe(0);
    expect(u.stdout).not.toContain('is available');
  });

  it('S2-49: the Add value guidance only for someone who may; the others see the console\'s faded title', async () => {
    signIn();
    const keys = [{ name: 'K', usedBy: [], status: 'missing', source: null, detail: 'a · not set on your gateway' }];
    routes['GET /api/connector/secrets'] = () => ({ json: { paired: true, online: true, keys, line: { title: 'Local gateway connected', sub: 'found 1 key' }, can: { addValue: { allowed: false, title: 'Add value · needs write on Settings (you are Viewer)' } } } });
    const v = io(fakeDocker().docker);
    expect(await main(['gateway', 'secrets'], v)).toBe(0);
    expect(v.stdout).toContain('Add value · needs write on Settings (you are Viewer)');
    expect(v.stdout).not.toContain('Add a value on your gateway');
    routes['GET /api/connector/secrets'] = () => ({ json: { paired: true, online: true, keys, line: { title: 'Local gateway connected', sub: 'found 1 key' }, can: { addValue: { allowed: true, title: 'Add value' } } } });
    const o = io(fakeDocker().docker);
    expect(await main(['gateway', 'secrets'], o)).toBe(0);
    expect(o.stdout).toContain('Add a value on your gateway (AgentKubeApp never sees it): a line K=…');
  });

  it('switch: refused first with the console\'s title; not installed here: the console\'s line and commands; installed: switched, sealed, same name and volume', async () => {
    signIn();
    const view = (can: unknown, connectors = [gw({ id: 'acme.c1' })]) => ({ json: { available: true, max: 1, install: OFFER, can, connectors, images: IMAGES, switchText: LINE } });
    routes['GET /api/connector'] = () => view({ ...VIEWER, switch: { standard: { allowed: false, title: 'Switch to standard · needs write on Deploy (you are Viewer)' }, dev: { allowed: false, title: 'Switch to standard + app development · needs write on Deploy (you are Viewer)' } } });
    const refused = fakeDocker();
    const r = io(refused.docker);
    expect(await main(['gateway', 'switch', 'dev'], r)).toBe(1);
    expect(r.stderr).toContain('Switch to standard + app development · needs write on Deploy (you are Viewer)');
    expect(refused.calls).toEqual([]);
    expect(await main(['gateway', 'switch', 'slim'], io(fakeDocker().docker))).toBe(2);

    routes['GET /api/connector'] = () => view({ ...ALLOWED, switch: SWITCH });
    const elsewhere = io(fakeDocker().docker);
    expect(await main(['gateway', 'switch', 'dev'], elsewhere)).toBe(0);
    expect(elsewhere.stdout).toContain(LINE.dev);
    expect(elsewhere.stdout).toContain('docker rm -f agentkubeapp-gateway && docker run … agentkubeapp/gateway:dev');

    save({ name: 'agentkubeapp-gateway', volume: 'agentkubeapp-gateway', image: 'standard', ref: REFS.standard, url: 'https://agentkube.app', hostname: 'mac-studio', sandbox: true, connectorId: 'acme.c1', again: ['old'] });
    const d = fakeDocker();
    const t = io(d.docker, ['n']);
    expect(await main(['gateway', 'switch', 'dev'], t)).toBe(0);
    expect(t.stdout).toContain('Nothing changed.');
    expect(d.calls).toEqual([]);
    const yes = fakeDocker();
    const y = io(yes.docker);
    expect(await main(['gateway', 'switch', 'dev', '--yes'], y)).toBe(0);
    const seccomp = path.join(home, 'gateway', 'seccomp.json');
    expect(yes.calls.map((c) => c.join(' '))).toEqual(expect.arrayContaining([
      `pull ${REFS.dev}`, `run --rm --entrypoint cat ${REFS.dev} /usr/share/agentkubeapp/seccomp.json`, 'rm -f agentkubeapp-gateway',
      `run -d --name agentkubeapp-gateway --restart unless-stopped --hostname mac-studio --security-opt seccomp=${seccomp} -e AGENTKUBEAPP_URL=https://agentkube.app ${PREVIEW.join(' ')} -v agentkubeapp-gateway:/data ${REFS.dev}`,
    ]));
    const saved = JSON.parse(readFileSync(path.join(home, 'gateway', 'gateway.json'), 'utf8'));
    expect(saved).toMatchObject({ image: 'dev', ref: REFS.dev, sandbox: true, seccomp, connectorId: 'acme.c1' });
    expect(saved.again).toBeUndefined();
    expect(y.stdout).toContain('online');
    expect(await main(['gateway', 'switch', 'dev', '--yes'], io(fakeDocker().docker))).toBe(0); // already: nothing to do
  });
});

// Step 1 H: `aka gateway` is on main()'s path (parseArgs, the command Ctx, registry.ts), with its own options and help.
describe('aka gateway on the normal command path', () => {
  const noDocker: GatewayIo['docker'] = async () => ({ code: 127, out: '', err: 'no docker' });
  it('its help entries are in registry.ts, in the order aka gateway lists them', async () => {
    expect(AREA_COMMANDS.filter((c) => c.name.startsWith('gateway ')).map((c) => c.name)).toEqual(['gateway install', 'gateway status', 'gateway start', 'gateway stop', 'gateway logs', 'gateway update', 'gateway secrets', 'gateway disconnect', 'gateway switch', 'gateway packages', 'gateway tag', 'gateway sandbox']);
    const o = io(noDocker);
    expect(await main(['gateway'], o)).toBe(0);
    expect(o.stdout.split('\n').filter((l) => l.startsWith('aka gateway ')).map((l) => l.split(' ')[2])).toEqual(['install', 'status', 'start', 'stop', 'logs', 'update', 'secrets', 'disconnect', 'packages', 'switch', 'tag', 'sandbox']);
  });
  it('takes only its own options: another is refused before anything runs (exit 2)', async () => {
    for (const argv of [['gateway', 'status', '--agent', 'x'], ['gateway', '--version'], ['gateway', 'status', '--image']]) {
      const o = io(noDocker);
      expect(await main(argv, o)).toBe(2);
      expect(o.stderr).toMatch(/unknown option --(agent|version)|--image needs a value/);
      expect(o.stdout).toBe('');
    }
  });
  it('a subcommand\'s --help is its own entry with its examples; an unknown one lists them all (exit 2)', async () => {
    const h = io(noDocker);
    expect(await main(['gateway', 'logs', '--help'], h)).toBe(0);
    expect(h.stdout).toBe(`${COMMANDS.find((c) => c.name === 'gateway logs')!.usage}\n  the gateway container's log\n  Examples:\n    aka gateway logs\n    aka gateway logs --tail 100 --follow\n`);
    const u = io(noDocker);
    expect(await main(['gateway', 'pair'], u)).toBe(2);
    expect(u.stderr).toBe('✗ Unknown command: gateway pair\n');
  });
  it('options before the word go with it; signed out is main()\'s line (exit 2)', async () => {
    const o = io(noDocker);
    expect(await main(['--project', 'p', 'gateway', 'status'], o)).toBe(2);
    expect(o.stderr).toBe("✗ You're signed out. Run aka login\n");
  });
  it('gateway(argv, io) still runs it', async () => {
    const o = io(noDocker);
    expect(await gateway(['stop'], o)).toBe(1);
    expect(o.stderr).toMatch(/Docker isn't installed/);
  });
});
