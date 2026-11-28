// `aka gateway install | status | start | stop | logs | update` (cli-look-and-feel.md §18): the gateway (the connector
// image) in Docker on the machine that runs `aka`. Pairing is the console's own: a one-time code from Settings › Engine and
// gateway's route (POST /api/connector/pairing), asked for with the CLI's token; online, tools and version come from the
// route the console reads (GET /api/connector). Everything else is local Docker.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import path from 'node:path';
import {
  AgentKubeApp, ApiError, configDir, gatewayPairing, gatewaySandbox, gatewayStatus, loadKey, readConfig, resolveBase,
  type GatewayPairImage, type GatewayStatus, type GatewayView,
} from '@agentkubeapp/core';
import { COMMANDS } from '../commands.js';
import { SYM, cliVersion, headerLine, makeUi, type Ui } from '../ui/index.js';
import type { Io } from '../cli.js';

// ---- Docker -----------------------------------------------------------------------------------------------------------

export interface DockerResult { code: number; out: string; err: string }
/** Runs `docker <args>`. `onOut` gets the output as it comes (logs); `signal` stops it. Code 127: no docker. */
export type DockerRunner = (args: string[], o?: { onOut?: (text: string) => void; signal?: AbortSignal }) => Promise<DockerResult>;

export const dockerRunner: DockerRunner = (args, o = {}) => new Promise((resolve) => {
  let out = ''; let err = '';
  const p = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'], signal: o.signal });
  p.stdout.on('data', (d: Buffer) => { const s = d.toString(); out += s; o.onOut?.(s); });
  p.stderr.on('data', (d: Buffer) => { const s = d.toString(); err += s; o.onOut?.(s); });
  p.on('error', (e: NodeJS.ErrnoException) => resolve({ code: e.code === 'ENOENT' ? 127 : e.name === 'AbortError' ? 0 : 1, out, err: err || e.message }));
  p.on('close', (code) => resolve({ code: code ?? 0, out, err }));
});

/** What the gateway commands need besides the CLI's Io; tests replace Docker and the clock. */
export interface GatewayIo extends Io {
  docker?: DockerRunner;
  sleep?: (ms: number) => Promise<void>;
  /** How long install, start and update wait for the gateway to come online. Default 120 s. */
  waitMs?: number;
  /** This machine's name, given to the container so the gateway pairs under it. */
  hostname?: string;
}

// ---- the images (§18.1) and the saved settings ------------------------------------------------------------------------

export const GATEWAY_IMAGES = {
  standard: { n: '1', label: 'Standard', note: 'Node, Python, Chromium, document tools', ref: 'agentkubeapp/connector:latest', pair: 'standard' },
  dev: { n: '2', label: 'App development', note: 'adds npm, dotnet, cloud CLIs', ref: 'agentkubeapp/connector:dev', pair: 'dev' },
  slim: { n: '3', label: 'Slim', note: 'Node only', ref: 'agentkubeapp/connector:slim', pair: 'standard' },
} as const satisfies Record<string, { n: string; label: string; note: string; ref: string; pair: GatewayPairImage }>;
export type GatewayImage = keyof typeof GATEWAY_IMAGES;
const imageOf = (s: string | null | undefined): GatewayImage | undefined => {
  const v = (s ?? '').trim().toLowerCase();
  return (Object.keys(GATEWAY_IMAGES) as GatewayImage[]).find((k) => k === v || GATEWAY_IMAGES[k].n === v || GATEWAY_IMAGES[k].label.toLowerCase() === v);
};

/** The console's own names (its Docker commands and Switch image use them), so both manage the same gateway. */
export const DEFAULT_NAME = 'agentkubeapp-connector';
export const DEFAULT_VOLUME = 'agentkubeapp-connector';
/** Where the image keeps the seccomp profile (connect-gateway.md, Run it sealed). */
export const SECCOMP_IN_IMAGE = '/usr/share/agentkubeapp/seccomp.json';

/** How the CLI started the gateway, kept in the gateway folder so start, update and status find it again. */
export interface GatewaySettings {
  name: string; volume: string; image: GatewayImage; ref: string;
  /** True for a local tag (--image-tag): update doesn't pull it. */
  local?: boolean;
  network?: string; url: string; hostname?: string;
  /** The seccomp profile on this machine; none when the image has none (weak mode). */
  seccomp?: string;
  connectorId?: string;
}

/** The gateway folder: ~/.agentkubeapp/gateway (it moves with AGENTKUBEAPP_HOME). */
export const gatewayDir = (env: NodeJS.ProcessEnv) => path.join(configDir(env), 'gateway');
const settingsFile = (dir: string) => path.join(dir, 'gateway.json');
function readSettings(dir: string): GatewaySettings | null {
  try { const j = JSON.parse(readFileSync(settingsFile(dir), 'utf8')) as GatewaySettings; return j && typeof j.name === 'string' ? j : null; } catch { return null; }
}
function writeSettings(dir: string, s: GatewaySettings): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(settingsFile(dir), JSON.stringify(s, null, 2) + '\n', { mode: 0o600 });
}
const tilde = (p: string) => { const h = homedir(); return h && (p === h || p.startsWith(h + path.sep)) ? `~${p.slice(h.length)}` : p; };

/** The `docker run` that starts the gateway sealed: the image's seccomp profile, its own unprivileged user (the image runs as
 *  1001; no --user), one named volume for /data, restarted unless stopped. The pairing code only on the first start. */
export function runArgs(s: GatewaySettings, pairCode?: string): string[] {
  const sharedNet = !!s.network && s.network.startsWith('container:');
  return [
    'run', '-d', '--name', s.name, '--restart', 'unless-stopped',
    ...(s.network ? ['--network', s.network] : []),
    ...(s.hostname && !sharedNet ? ['--hostname', s.hostname] : []),
    ...(s.seccomp ? ['--security-opt', `seccomp=${s.seccomp}`] : []),
    '-e', `AGENTKUBEAPP_URL=${s.url}`,
    ...(pairCode ? ['-e', `AGENTKUBEAPP_PAIR=${pairCode}`] : []),
    '-v', `${s.volume}:/data`,
    s.ref,
  ];
}

// ---- the commands -----------------------------------------------------------------------------------------------------

const USAGE = {
  install: 'aka gateway install [--image standard|dev|slim] [--image-tag <local image>] [--name <container>] [--volume <name>] [--network <docker network>]',
  status: 'aka gateway status',
  start: 'aka gateway start',
  stop: 'aka gateway stop',
  logs: 'aka gateway logs [--tail <lines>] [--follow]',
  update: 'aka gateway update',
} as const;
COMMANDS.push(
  { name: 'gateway install', usage: USAGE.install, does: 'run your gateway in Docker on this machine, paired with your account', operation: 'POST /api/connector/pairing; GET /api/connector; docker pull, run' },
  { name: 'gateway status', usage: USAGE.status, does: 'online or offline, version, image, sandbox, tools, and the local container', operation: 'GET /api/connector, /api/connector/sandbox; docker inspect' },
  { name: 'gateway start', usage: USAGE.start, does: 'start the gateway container', operation: 'docker start; GET /api/connector' },
  { name: 'gateway stop', usage: USAGE.stop, does: 'stop the gateway container', operation: 'docker stop' },
  { name: 'gateway logs', usage: USAGE.logs, does: "the gateway container's log", operation: 'docker logs' },
  { name: 'gateway update', usage: USAGE.update, does: 'pull the image again and restart the gateway', operation: 'docker pull, rm, run; GET /api/connector' },
);

const VALUE = new Set(['base', 'project', 'image', 'image-tag', 'name', 'volume', 'network', 'tail']);
const BOOL = new Set(['plain', 'follow', 'help', 'yes', 'json']);
class UsageError extends Error {}
function parse(argv: string[]): { words: string[]; f: Record<string, string | true> } {
  const words: string[] = []; const f: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h') { f.help = true; continue; }
    if (a === '-y') { f.yes = true; continue; }
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a);
    if (!m) { words.push(a); continue; }
    if (VALUE.has(m[1])) { const v = m[2] ?? argv[++i]; if (v === undefined) throw new UsageError(`--${m[1]} needs a value`); f[m[1]] = v; }
    else if (BOOL.has(m[1])) f[m[1]] = true;
    else throw new UsageError(`unknown option --${m[1]}`);
  }
  return { words, f };
}
const str = (v: string | true | undefined) => (typeof v === 'string' ? v : undefined);

const NO_DOCKER = "Docker isn't installed or isn't running here. Install Docker Desktop or Docker Engine, start it, then run aka gateway install again.";

/** `aka gateway …` (argv after "gateway"). Resolves with the exit code. */
export async function gateway(argv: string[], io: GatewayIo): Promise<number> {
  const ui = makeUi({ tty: io.tty === true, env: io.env, plain: argv.includes('--plain') || argv.includes('--json'), columns: io.columns });
  let parsed: ReturnType<typeof parse>;
  try { parsed = parse(argv); } catch (e) { io.err(`${ui.fail((e as Error).message)}\n`); return 2; }
  const { words, f } = parsed;
  const dir = configDir(io.env);
  const cfg = readConfig(dir);
  const base = resolveBase({ flag: str(f.base), env: io.env, config: cfg });
  const sub = words[0];
  if (!ui.plain && !io.inApp && sub && !f.help) io.out(`${headerLine(ui, cliVersion(), cfg.token ? cfg.org : undefined)}\n\n`);
  if (!sub || f.help || !(sub in USAGE)) {
    if (sub && !f.help && !(sub in USAGE)) { io.err(`${ui.fail(`Unknown command: gateway ${words.join(' ')}`)}\n`); }
    io.out(`${Object.entries(USAGE).map(([k, u]) => `${ui.blue(u)}\n  ${COMMANDS.find((c) => c.name === `gateway ${k}`)!.does}`).join('\n')}\n`);
    return sub && !f.help && !(sub in USAGE) ? 2 : 0;
  }
  const c: Ctx = {
    io, ui, f, base, gdir: gatewayDir(io.env),
    docker: io.docker ?? dockerRunner,
    sleep: io.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
    waitMs: io.waitMs ?? 120_000,
    api: () => { if (!cfg.token) throw new UsageError(`You're signed out. Run ${ui.blue('aka login')}`); return new AgentKubeApp({ base, token: cfg.token, privateKey: loadKey(dir), project: str(f.project), fetch: io.fetch }); },
  };
  try {
    switch (sub) {
      case 'install': return await install(c);
      case 'status': return await status(c);
      case 'start': return await start(c);
      case 'stop': return await stop(c);
      case 'logs': return await logs(c);
      default: return await update(c);
    }
  } catch (e) {
    if (e instanceof UsageError) { io.err(`${ui.fail(e.message)}\n`); return 2; }
    if (e instanceof ApiError) { io.err(`${ui.fail(e.status === 401 ? `You're signed out. Run ${ui.blue('aka login')}` : `Error ${e.status}: ${e.message}`)}\n`); return 1; }
    io.err(`${ui.fail((e as Error).message)}\n`);
    return 1;
  }
}

interface Ctx {
  io: GatewayIo; ui: Ui; f: Record<string, string | true>; base: string; gdir: string;
  docker: DockerRunner; sleep: (ms: number) => Promise<void>; waitMs: number;
  api: () => AgentKubeApp;
}

const settingsPage = (base: string) => `${base}/settings/engine-and-gateway`;
/** The gateway reaches AgentKubeApp at the API's origin (https://agentkube.app for https://agentkube.app/console). */
const gatewayUrl = (base: string) => new URL(base).origin;

/** The container this command acts on: --name, else the one install saved, else the console's name. */
function current(c: Ctx): GatewaySettings | null {
  const saved = readSettings(c.gdir);
  const name = str(c.f.name);
  if (name && saved?.name !== name) return null;
  return saved;
}
const containerName = (c: Ctx) => str(c.f.name) ?? readSettings(c.gdir)?.name ?? DEFAULT_NAME;

async function dockerOk(c: Ctx, r: DockerResult, what: string): Promise<void> {
  if (r.code === 127) throw new Error(NO_DOCKER);
  if (r.code !== 0) throw new Error(`${what}: ${(r.err || r.out).trim().split('\n').pop() ?? 'failed'}`);
}

/** The container's state (running, exited…) and image, or null when there is none. */
async function inspect(c: Ctx, name: string): Promise<{ state: string; image: string } | null> {
  const r = await c.docker(['container', 'inspect', '--format', '{{.State.Status}}|{{.Config.Image}}', name]);
  if (r.code === 127) throw new Error(NO_DOCKER);
  if (r.code !== 0) return null;
  const [state, image] = r.out.trim().split('|');
  return { state, image };
}

/** The gateway's own last word on its sandbox, from its log: sealed, weak, off, or unknown. */
async function sandboxFromLog(c: Ctx, name: string): Promise<'sealed' | 'weak' | 'off' | null> {
  const r = await c.docker(['logs', '--tail', '400', name]);
  const lines = `${r.out}\n${r.err}`.split('\n').filter((l) => / sandbox: /.test(l));
  const last = lines[lines.length - 1] ?? '';
  return /sandbox: sealed/.test(last) ? 'sealed' : /sandbox: weak/.test(last) ? 'weak' : /sandbox: off/.test(last) ? 'off' : null;
}

/** Waits until a gateway is online on the API: `pick` chooses it from the list. Stops early when the container exits. */
async function waitOnline(c: Ctx, name: string, pick: (s: GatewayStatus) => GatewayView | undefined): Promise<GatewayView | null> {
  const api = c.api();
  const until = Date.now() + c.waitMs;
  for (;;) {
    const found = pick(await gatewayStatus(api));
    if (found && found.state === 'online') return found;
    const st = await inspect(c, name);
    if (st && st.state !== 'running' && st.state !== 'restarting' && st.state !== 'created') {
      const tail = await c.docker(['logs', '--tail', '5', name]);
      throw new Error(`The gateway container stopped (${st.state}). Its last log lines:\n${`${tail.out}${tail.err}`.trimEnd().split('\n').map((l) => `    ${l}`).join('\n')}`);
    }
    if (Date.now() >= until) return null;
    await c.sleep(2_000);
  }
}
const seenSince = (v: GatewayView, since: number) => !!v.lastSeen && Date.parse(v.lastSeen) >= since - 5_000;

function onlineLine(ui: Ui, v: GatewayView, extra: string[] = []): string {
  return `  ${ui.green(`${SYM.agent} online`)} ${ui.grey(`· ${[`${v.tools.length} tool${v.tools.length === 1 ? '' : 's'}`, ...extra].join(' · ')}`)}`;
}

// ---- install (§18.1) --------------------------------------------------------------------------------------------------

async function install(c: Ctx): Promise<number> {
  const { io, ui, f } = c;
  const step = (n: number, title: string) => io.out(`${ui.blue(`[${n}/4]`)} ${ui.white(title)}\n`);
  const api = c.api();
  io.out(`${ui.blue(`${SYM.brand} Gateway`)} ${ui.grey("· runs your agents' tools on this machine, next to your data")}\n\n`);

  // 1. Docker
  step(1, 'Docker');
  const v = await c.docker(['version', '--format', '{{.Server.Version}}']);
  if (v.code !== 0) { io.err(`  ${ui.fail(NO_DOCKER)}\n`); return 1; }
  io.out(`  ${ui.ok(`Docker ${v.out.trim().split('.').slice(0, 2).join('.')} found`)}\n`);
  const name = str(f.name) ?? DEFAULT_NAME;
  if (await inspect(c, name)) {
    io.err(`  ${ui.fail(`A container called ${name} already exists here.`)} ${ui.grey(`Start it: aka gateway start · or choose another --name`)}\n`);
    return 1;
  }

  // 2. Image
  step(2, 'Image');
  let image = str(f.image) !== undefined ? imageOf(str(f.image)) : undefined;
  if (str(f.image) !== undefined && !image) throw new UsageError(`--image is standard, dev or slim`);
  if (!image) {
    io.out(`  ${ui.needs('Which image?')}\n${(Object.values(GATEWAY_IMAGES)).map((i) => `    ${ui.blue(i.n)} ${i.label} ${ui.grey(`(${i.note})`)}`).join('\n')}\n`);
    for (;;) {
      const a = await io.ask(`  ${ui.blue(SYM.prompt)} `);
      image = a === null || !a.trim() ? 'standard' : imageOf(a);
      if (image) break;
      io.out(`  ${ui.grey('Type 1, 2 or 3.')}\n`);
    }
  }
  const local = str(f['image-tag']);
  const ref = local ?? GATEWAY_IMAGES[image].ref;
  if (local) {
    const has = await c.docker(['image', 'inspect', '--format', '{{.Id}}', local]);
    await dockerOk(c, has, `No local image ${local}`);
    io.out(`  ${ui.ok(`Using the local image ${local}`)}\n`);
  } else {
    const p = await c.docker(['pull', ref]);
    await dockerOk(c, p, `Could not pull ${ref}`);
    io.out(`  ${ui.ok(`Pulled ${ref}`)}\n`);
  }

  // 3. Pair: the console's one-time code, through its own route.
  step(3, 'Pair');
  const before = await gatewayStatus(api);
  const manual = (why: string) => {
    io.err(`  ${ui.fail(why)}\n  Open Settings › Engine and gateway to pair: ${ui.blue(settingsPage(c.base))}\n`);
    return 1;
  };
  if (!before.available) return manual("Pairing a gateway isn't available for this account (GET /api/connector says it's off for this organization or plan).");
  let code: string;
  try { code = (await gatewayPairing(api, GATEWAY_IMAGES[image].pair)).code; } catch (e) {
    if (e instanceof ApiError && e.status !== 401) return manual(`The pairing code wasn't issued (POST /api/connector/pairing: ${e.status} ${e.message}).`);
    throw e;
  }
  io.out(`  ${ui.ok('One-time pairing code issued')} ${ui.grey('(from your account, no copy and paste)')}\n`);

  // 4. Start, sealed.
  step(4, 'Start');
  mkdirSync(c.gdir, { recursive: true, mode: 0o700 });
  const s: GatewaySettings = {
    name, volume: str(f.volume) ?? DEFAULT_VOLUME, image, ref, ...(local ? { local: true } : {}),
    ...(str(f.network) ? { network: str(f.network) } : {}), url: gatewayUrl(c.base), hostname: safeHost(io.hostname ?? hostname()),
  };
  const prof = await c.docker(['run', '--rm', '--entrypoint', 'cat', ref, SECCOMP_IN_IMAGE]);
  if (prof.code === 0 && prof.out.trim().startsWith('{')) {
    s.seccomp = path.join(c.gdir, 'seccomp.json');
    writeFileSync(s.seccomp, prof.out, { mode: 0o600 });
  }
  const started = Date.now();
  const run = await c.docker(runArgs(s, code));
  await dockerOk(c, run, 'Could not start the gateway');
  writeSettings(c.gdir, s);
  const known = new Set(before.connectors.map((x) => x.id));
  const on = await waitOnline(c, name, (st) => st.connectors.find((x) => !known.has(x.id) && seenSince(x, started)));
  if (!on) { io.err(`  ${ui.fail('The gateway started but is not online yet.')} ${ui.grey('Check: aka gateway logs · aka gateway status')}\n`); return 1; }
  writeSettings(c.gdir, { ...s, connectorId: on.id });
  io.out(`  ${ui.ok(`Paired as ${ui.white(on.label)}`)}\n`);
  const sandbox = await sandboxFromLog(c, name);
  io.out(`  ${ui.ok(`Running, ${sandbox === 'sealed' ? 'sealed sandbox' : sandbox ? `${sandbox} sandbox` : 'sandbox not reported yet'}`)} ${ui.grey(`· data in the ${s.volume} volume · settings in ${tilde(c.gdir)}`)}\n`);
  if (!s.seccomp) io.out(`  ${ui.grey(`This image has no seccomp profile, so its sandbox can't be sealed.`)}\n`);
  io.out(`\n${onlineLine(ui, on, ['your keys stay on this machine'])}\n`);
  return 0;
}
/** A container hostname: letters, digits and dashes. */
const safeHost = (h: string) => h.split('.')[0].replace(/[^A-Za-z0-9-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 63) || 'gateway';

// ---- status (§18.2) ---------------------------------------------------------------------------------------------------

function ago(iso: string | null | undefined): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return '–';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86_400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86_400)} days ago`;
}

async function status(c: Ctx): Promise<number> {
  const { io, ui } = c;
  const api = c.api();
  const saved = current(c);
  const name = containerName(c);
  const st = await gatewayStatus(api);
  const local = await inspect(c, name).catch((e: Error) => ({ state: e.message === NO_DOCKER ? 'no Docker here' : 'unknown', image: '' }));
  if (!st.available) {
    io.out(`  ${ui.grey(`The gateway isn't available for this account. See ${settingsPage(c.base)}`)}\n`);
  } else if (!st.connectors.length) {
    io.out(`  ${ui.grey('No gateway paired yet.')} Install one: ${ui.blue('aka gateway install')}\n`);
  }
  const mine = saved?.connectorId ? st.connectors.filter((x) => x.id === saved.connectorId) : st.connectors;
  if (saved?.connectorId && !mine.length && st.available) io.out(`  ${ui.grey(`This machine's gateway (${saved.connectorId.slice(0, 12)}) is no longer paired.`)} ${ui.blue('aka gateway install')}\n`);
  const sealed = local && local.state === 'running' ? await sandboxFromLog(c, name) : null;
  // The API's sandbox answer is about its first online gateway: used only when that can only be this one.
  let apiIsolation: string | null = null;
  if (!sealed && mine.length === 1 && st.connectors.filter((x) => x.state === 'online').length === 1 && mine[0].state === 'online') {
    apiIsolation = (await gatewaySandbox(api).catch(() => null))?.isolation ?? null;
  }
  for (const g of mine) {
    const dot = g.state === 'online' ? ui.green(`${SYM.agent} online`) : ui.red(`${SYM.agent} offline`);
    const flavour = g.capabilities?.flavour;
    const isThis = !!saved?.connectorId && g.id === saved.connectorId;
    const iso = isThis ? sealed ?? apiIsolation : mine.length === 1 ? apiIsolation : null;
    const meta = [`connector ${g.version.replace(/^v/, '')}`, ...(g.wire ? [`wire ${g.wire}`] : []), ...(flavour ? [`${flavour} image`] : []), ...(iso ? [iso] : [])];
    io.out(`  ${dot}  ${ui.white(g.label)}  ${ui.grey(meta.join(' · '))}\n`);
    const facts = [`${ui.grey('Tools')}     ${g.tools.length}`, ...(g.lastWork !== undefined ? [`${ui.grey('Last work')} ${ago(g.lastWork)}`] : []), ...(g.state !== 'online' ? [`${ui.grey('Last seen')} ${ago(g.lastSeen)}`] : []), ...(isThis ? [`${ui.grey('Folder')} ${tilde(c.gdir)}`] : [])];
    io.out(`  ${facts.join('  ·  ')}\n`);
  }
  io.out(`  ${ui.grey('Container')} ${name}  ${ui.grey('·')} ${local ? `${local.state === 'running' ? ui.green(local.state) : local.state}${local.image ? `  ${ui.grey('·')} ${local.image}` : ''}` : ui.grey('not on this machine')}\n`);
  return 0;
}

// ---- start, stop, logs, update (§18.3) --------------------------------------------------------------------------------

async function start(c: Ctx): Promise<number> {
  const { io, ui } = c;
  const name = containerName(c);
  const startedAt = Date.now();
  io.out(`  ${ui.blue(SYM.tool)} Starting ${name} …`);
  const r = await c.docker(['start', name]);
  if (r.code !== 0) io.out('\n');
  await dockerOk(c, r, `Could not start ${name}`);
  const id = current(c)?.connectorId;
  const on = await waitOnline(c, name, (st) => (id ? st.connectors.find((x) => x.id === id && seenSince(x, startedAt)) : st.connectors.find((x) => seenSince(x, startedAt))));
  if (!on) { io.out(` ${ui.amber('started, not online yet')}\n  ${ui.grey('Check: aka gateway logs')}\n`); return 1; }
  io.out(` ${ui.green(`${SYM.ok} online`)}\n`);
  return 0;
}

async function stop(c: Ctx): Promise<number> {
  const { io, ui } = c;
  const name = containerName(c);
  const r = await c.docker(['stop', name]);
  await dockerOk(c, r, `Could not stop ${name}`);
  io.out(`  ${ui.ok(`Stopped ${name}`)} ${ui.grey('· its data stays in its volume · start it again: aka gateway start')}\n`);
  return 0;
}

async function logs(c: Ctx): Promise<number> {
  const { io } = c;
  const name = containerName(c);
  const tail = str(c.f.tail) ?? '100';
  if (!/^\d+$|^all$/.test(tail)) throw new UsageError('--tail is a number of lines');
  const follow = c.f.follow === true;
  const ac = new AbortController();
  const off = follow ? io.onInterrupt(() => ac.abort()) : () => undefined;
  try {
    const r = await c.docker(['logs', '--tail', tail, ...(follow ? ['--follow'] : []), name], { onOut: (t) => io.out(t), signal: ac.signal });
    await dockerOk(c, r, `No log for ${name}`);
  } finally { off(); }
  return 0;
}

async function update(c: Ctx): Promise<number> {
  const { io, ui } = c;
  const s = current(c);
  if (!s) throw new UsageError(`No gateway installed by aka here${str(c.f.name) ? ` called ${str(c.f.name)}` : ''}. Run ${ui.blue('aka gateway install')}`);
  if (s.local) io.out(`  ${ui.blue(SYM.tool)} ${s.ref} is a local image, nothing to pull ${ui.grey('· rebuild it to change it')}\n`);
  else {
    io.out(`  ${ui.blue(SYM.tool)} Pulling ${s.ref} …`);
    const before = await c.docker(['image', 'inspect', '--format', '{{.Id}}', s.ref]);
    const p = await c.docker(['pull', s.ref]);
    if (p.code !== 0) io.out('\n');
    await dockerOk(c, p, `Could not pull ${s.ref}`);
    const after = await c.docker(['image', 'inspect', '--format', '{{.Id}}', s.ref]);
    io.out(` ${ui.green(`${SYM.ok} ${before.out.trim() && before.out.trim() === after.out.trim() ? 'already the newest' : 'new image'}`)}\n`);
  }
  io.out(`  ${ui.blue(SYM.tool)} Restarting …`);
  const startedAt = Date.now();
  // Same name, same /data volume: it reconnects as itself, no new pairing (as the console's Switch image).
  await c.docker(['rm', '-f', s.name]);
  if (s.seccomp && !existsSync(s.seccomp)) delete s.seccomp;
  const r = await c.docker(runArgs(s));
  if (r.code !== 0) io.out('\n');
  await dockerOk(c, r, 'Could not start the gateway again');
  const on = await waitOnline(c, s.name, (st) => st.connectors.find((x) => (s.connectorId ? x.id === s.connectorId : true) && seenSince(x, startedAt)));
  if (!on) { io.out(` ${ui.amber('started, not online yet')}\n  ${ui.grey('Check: aka gateway logs')}\n`); return 1; }
  io.out(` ${ui.green(`${SYM.ok} online`)} ${ui.grey(`· connector ${on.version.replace(/^v/, '')}`)}\n`);
  return 0;
}
