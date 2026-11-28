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
    ask: async () => (answers.length ? answers.shift()! : null),
    open: () => undefined, onInterrupt: () => () => undefined,
    env: { AGENTKUBEAPP_HOME: home } as NodeJS.ProcessEnv,
    docker, sleep: async () => undefined, waitMs: 2_000, hostname: 'mac-studio.local',
  };
  return o;
}

describe('aka gateway install', () => {
  it('checks Docker, asks for the image, pulls it, pairs with a one-time code and starts it sealed, then shows online', async () => {
    signIn();
    let paired = false;
    routes['GET /api/connector'] = () => ({ json: { available: true, max: 10, connectors: paired ? [gw({ id: 'acme.other', state: 'online', lastSeen: '2020-01-01T00:00:00Z' }), gw({ tools: 23 })] : [gw({ id: 'acme.other', lastSeen: '2020-01-01T00:00:00Z' })] } });
    routes['POST /api/connector/pairing'] = () => ({ json: { code: 'acme.CODE123', expiresAt: now(), docker: 'docker run …', podman: 'podman run …' } });
    const d = fakeDocker({ 'run -d': (args) => { paired = true; return { code: 0, out: 'cid', err: '' }; } });
    const t = io(d.docker, ['1']);
    expect(await main(['gateway', 'install'], t)).toBe(0);
    expect(t.stdout).toContain('Docker 27.3 found');
    expect(t.stdout).toContain('Which image?');
    expect(t.stdout).toContain('Pulled agentkubeapp/connector:latest');
    expect(t.stdout).toContain('Paired as mac-studio');
    expect(t.stdout).toContain('Running, sealed sandbox');
    expect(t.stdout).toContain('online · 23 tools · your keys stay on this machine');
    // The console's own pairing route, signed with the CLI's token.
    const pair = seen.find((s) => s.key === 'POST /api/connector/pairing')!;
    expect(pair).toMatchObject({ signed: true, body: { image: 'standard' } });
    // Sealed: the image's seccomp profile saved in the gateway folder, the named volume, no --user, the code once.
    const run = d.calls.find((a) => a[0] === 'run' && a[1] === '-d')!;
    const seccomp = path.join(home, 'gateway', 'seccomp.json');
    expect(run).toEqual(['run', '-d', '--name', 'agentkubeapp-connector', '--restart', 'unless-stopped', '--hostname', 'mac-studio', '--security-opt', `seccomp=${seccomp}`, '-e', `AGENTKUBEAPP_URL=${new URL(base).origin}`, '-e', 'AGENTKUBEAPP_PAIR=acme.CODE123', '-v', 'agentkubeapp-connector:/data', 'agentkubeapp/connector:latest']);
    expect(readFileSync(seccomp, 'utf8')).toContain('SCMP_ACT_ERRNO');
    expect(d.calls).toContainEqual(['run', '--rm', '--entrypoint', 'cat', 'agentkubeapp/connector:latest', '/usr/share/agentkubeapp/seccomp.json']);
    const saved = JSON.parse(readFileSync(path.join(home, 'gateway', 'gateway.json'), 'utf8'));
    expect(saved).toMatchObject({ name: 'agentkubeapp-connector', volume: 'agentkubeapp-connector', image: 'standard', connectorId: 'acme.c1' });
    expect(JSON.stringify(saved)).not.toContain('CODE123');
  });

  it('--image skips the question; --image-tag uses a local image without pulling; --name, --volume and --network go to docker run', async () => {
    signIn();
    let paired = false;
    routes['GET /api/connector'] = () => ({ json: { available: true, max: 10, connectors: paired ? [gw()] : [] } });
    routes['POST /api/connector/pairing'] = () => ({ json: { code: 'acme.C2', expiresAt: now() } });
    const d = fakeDocker({ 'run -d': () => { paired = true; return { code: 0, out: 'cid', err: '' }; } });
    const t = io(d.docker);
    expect(await main(['gateway', 'install', '--image', 'dev', '--image-tag', 'agentkubeapp/connector:v3', '--name', 'gw2', '--volume', 'gw2-data', '--network', 'container:fe'], t)).toBe(0);
    expect(t.stdout).not.toContain('Which image?');
    expect(t.stdout).toContain('Using the local image agentkubeapp/connector:v3');
    expect(d.calls.some((a) => a[0] === 'pull')).toBe(false);
    expect(seen.find((s) => s.key === 'POST /api/connector/pairing')!.body).toEqual({ image: 'dev' });
    const run = d.calls.find((a) => a[0] === 'run' && a[1] === '-d')!;
    expect(run).toContain('gw2'); expect(run).toContain('gw2-data:/data'); expect(run.join(' ')).toContain('--network container:fe');
    expect(run).not.toContain('--hostname'); // a shared network namespace has the other container's name
    expect(run[run.length - 1]).toBe('agentkubeapp/connector:v3');
  });

  it('without Docker it stops at step 1 and calls nothing', async () => {
    signIn();
    const d = fakeDocker({ version: { code: 127, out: '', err: 'not found' } });
    const t = io(d.docker);
    expect(await main(['gateway', 'install', '--image', 'standard'], t)).toBe(1);
    expect(t.stderr).toContain("Docker isn't installed or isn't running");
    expect(seen).toHaveLength(0);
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

  it('status shows wire and last work when the API sends them, and offline with last seen', async () => {
    signIn();
    routes['GET /api/connector'] = () => ({ json: { available: true, max: 10, connectors: [{ ...gw({ state: 'offline', lastSeen: new Date(Date.now() - 5 * 60_000).toISOString() }), wire: 2, lastWork: new Date(Date.now() - 2 * 60_000).toISOString() }] } });
    const t = io(fakeDocker().docker);
    expect(await main(['gateway', 'status'], t)).toBe(0);
    expect(t.stdout).toContain('● offline  mac-studio  connector 2026.11 · wire 2 · standard image');
    expect(t.stdout).toContain('Last work 2 min ago');
    expect(t.stdout).toContain('Last seen 5 min ago');
    expect(t.stdout).toContain('not on this machine');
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
    expect(COMMANDS.filter((c) => c.name.startsWith('gateway ')).map((c) => c.name)).toEqual(['gateway install', 'gateway status', 'gateway start', 'gateway stop', 'gateway logs', 'gateway update']);
    const g = io(fakeDocker().docker);
    expect(await main(['gateway'], g)).toBe(0);
    expect(g.stdout).toContain('aka gateway update');
  });

  it('runArgs without seccomp (an image without the profile) and without a code', () => {
    expect(runArgs({ name: 'n', volume: 'v', image: 'slim', ref: 'agentkubeapp/connector:slim', url: 'https://agentkube.app' })).toEqual(['run', '-d', '--name', 'n', '--restart', 'unless-stopped', '-e', 'AGENTKUBEAPP_URL=https://agentkube.app', '-v', 'v:/data', 'agentkubeapp/connector:slim']);
    expect(existsSync(path.join(home, 'gateway'))).toBe(false);
  });
});
