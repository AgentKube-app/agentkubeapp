// `aka gateway install | status | start | stop | logs | update` (cli-look-and-feel.md §18): the gateway (the connector
// image) in Docker on the machine that runs `aka`. Pairing is the console's own: a one-time code from Settings › Engine and
// gateway's route (POST /api/connector/pairing), asked for with the CLI's token; online, tools and version come from the
// route the console reads (GET /api/connector). Everything else is local Docker.
import { jsonText } from '../ui/json.js';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import path from 'node:path';
import {
  ApiError, configDir, gatewayDisconnect, gatewayPairing, gatewaySandbox, gatewaySecrets, gatewayStatus, setGatewaySandbox, type GatewaySandboxConfig,
  gatewayPackages, gatewayPackageRemove, gatewayDependencies, gatewaySbom,
  gatewayTags, saveGatewayTags, changeGatewayTags, parseTagArgs, tagsLine, gatewayDisplayName, GATEWAY_TAGS_WORDS, words, type GatewaysFile,
  type AgentKubeApp, type GatewayInstallOption, type GatewayPairImage, type GatewayStatus, type GatewayView,
} from '@agentkubeapp/core';
import {
  DEPS_MODE_LABEL, DEPS_SETTING_LABEL, INSTALLED_COLUMNS, INSTALLED_EMPTY, INSTALLED_NEEDS_GATEWAY, INSTALLED_TITLE, installedRowText, isDepsMode, heldRowText,
  appPreviewRunArgs, installedAlertTextFor, gatewayNameText,
} from '@agentkubeapp/core';
import { command, exampleLines } from '../commands.js';
import { SYM, type Ui } from '../ui/index.js';
import { UsageError, cliSdk, confirm, plural, type Ctx } from './context.js';
import type { Io } from '../cli.js';
import { GATEWAY_IMAGE, GATEWAY_CONTAINER, GATEWAY_VOLUME } from '@agentkubeapp/core'; // one source for the gateway's names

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

/** The images when the server sends none (an older server): the server's own list otherwise (capability 20: the console
 *  and the CLI offer the same three, dev preselected). */
export const GATEWAY_IMAGES = {
  standard: { n: '1', label: words('gateway.image.standard', 'cli'), note: 'Node, Python, Chromium, document tools', ref: `${GATEWAY_IMAGE}:latest`, sandbox: 'always' },
  dev: { n: '2', label: words('gateway.image.dev', 'cli'), note: 'adds npm, dotnet, cloud CLIs', ref: `${GATEWAY_IMAGE}:dev`, sandbox: 'choice' },
  slim: { n: '3', label: words('gateway.image.slim', 'cli'), note: 'Node only', ref: `${GATEWAY_IMAGE}:slim`, sandbox: 'none' },
} as const satisfies Record<GatewayPairImage, { n: string; label: string; note: string; ref: string; sandbox: GatewayInstallOption['sandbox'] }>;
export type GatewayImage = keyof typeof GATEWAY_IMAGES;
export const DEFAULT_IMAGE: GatewayImage = 'dev';
type Offer = { id: GatewayImage; n: string; label: string; note: string; ref: string; sandbox: GatewayInstallOption['sandbox'] };
/** The images offered, numbered in the server's order. */
const offerOf = (st: GatewayStatus): { images: Offer[]; def: GatewayImage } => {
  const list = st.install?.images?.length ? st.install.images : (Object.keys(GATEWAY_IMAGES) as GatewayImage[]).map((id) => ({ id, ...GATEWAY_IMAGES[id] }));
  const images = list.filter((i) => i.id in GATEWAY_IMAGES).map((i, k) => ({ id: i.id, n: String(k + 1), label: i.label, note: i.note, ref: i.ref, sandbox: i.sandbox }));
  return { images, def: st.install?.default && images.some((i) => i.id === st.install!.default) ? st.install.default : DEFAULT_IMAGE };
};
const imageOf = (images: Offer[], s: string | null | undefined): Offer | undefined => {
  const v = (s ?? '').trim().toLowerCase();
  return images.find((i) => i.id === v || i.n === v || i.label.toLowerCase() === v);
};

/** The console's own names (its Docker commands and Switch image use them), so both manage the same gateway. */
export const DEFAULT_NAME = GATEWAY_CONTAINER;
export const DEFAULT_VOLUME = GATEWAY_VOLUME;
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
  /** Capability 20: the server's `docker run` without the code, which update starts again (absent: installed before). */
  again?: string[];
  /** Whether it was installed sealed (the server's command). */
  sandbox?: boolean;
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
    // App preview: the gateway's one local port (this machine only) and the variable that turns its router on
    ...appPreviewRunArgs(sharedNet),
    '-v', `${s.volume}:/data`,
    s.ref,
  ];
}

// ---- the commands -----------------------------------------------------------------------------------------------------

/** The subcommands, in the order `aka gateway` lists them; each one's usage, what it does and examples are its entry in
 *  registry.ts. */
const SUBS = ['install', 'status', 'start', 'stop', 'logs', 'update', 'secrets', 'disconnect', 'packages', 'switch', 'tag', 'sandbox'] as const;
const usage = (sub: (typeof SUBS)[number]) => command(`gateway ${sub}`)!.usage;
const isSub = (w: string | undefined): w is (typeof SUBS)[number] => !!w && (SUBS as readonly string[]).includes(w);

/** The options `aka gateway …` takes (main() parses a gateway command line with these; any other is refused). */
export const GATEWAY_FLAGS = {
  value: new Set(['base', 'project', 'image', 'image-tag', 'name', 'volume', 'network', 'tail', 'remove']),
  bool: new Set(['plain', 'follow', 'help', 'yes', 'json', 'sandbox', 'no-sandbox', 'sbom']),
};
const str = (v: string | true | undefined) => (typeof v === 'string' ? v : undefined);

const NO_DOCKER = "Docker isn't installed or isn't running here. Install Docker Desktop or Docker Engine, start it, then run aka gateway install again.";

/** `aka gateway …` (argv after "gateway"), through main(). Resolves with the exit code. */
export async function gateway(argv: string[], io: GatewayIo): Promise<number> {
  const { main } = await import('../cli.js');
  return main(['gateway', ...argv], io);
}

/** `aka gateway …` on main()'s path: its help (`aka gateway`, `aka gateway <sub> --help`), then the subcommand. */
export async function gatewayCommand(ctx: Ctx): Promise<number> {
  const { ui, flags } = ctx;
  const io = ctx.io as GatewayIo;
  const words = ctx.words.slice(1);
  const sub = words[0];
  if (!sub || flags.help || !isSub(sub)) {
    if (sub && !flags.help && !isSub(sub)) { io.err(`${ui.fail(`Unknown command: gateway ${words.join(' ')}`)}\n`); }
    const one = sub && flags.help && isSub(sub) ? [sub] : [...SUBS]; // `aka gateway logs --help`: that one, with its examples
    io.out(`${one.map((k) => { const c = command(`gateway ${k}`)!; return `${ui.blue(c.usage)}\n  ${c.does}${one.length === 1 ? exampleLines(ui, c) : ''}`; }).join('\n')}\n`);
    return sub && !flags.help && !isSub(sub) ? 2 : 0;
  }
  const c: GatewayCtx = {
    ...ctx, io, f: flags as Record<string, string | true>, gdir: gatewayDir(io.env),
    docker: io.docker ?? dockerRunner,
    sleep: io.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
    waitMs: io.waitMs ?? 120_000,
    api: () => { ctx.needSignIn(); return cliSdk({ dir: ctx.dir, base: ctx.base, cfg: ctx.cfg, project: flags.project, fetch: io.fetch }); },
  };
  try {
    switch (sub) {
      case 'install': return await install(c);
      case 'status': return await status(c);
      case 'start': return await start(c);
      case 'stop': return await stop(c);
      case 'logs': return await logs(c);
      case 'secrets': return await secrets(c);
      case 'disconnect': return await disconnect(c, words.slice(1));
      case 'packages': return await packages(c, words.slice(1));
      case 'switch': return await switchImage(c, words.slice(1));
      case 'tag': return await tag(c, words.slice(1));
      case 'sandbox': return await sandboxCommand(c, words.slice(1));
      default: return await update(c);
    }
  } catch (e) {
    // a usage mistake is main()'s (exit 2)
    if (e instanceof UsageError) throw e;
    // 2-10: a refusal (403, 409, 422) is the server's message alone, as the console shows it
    if (e instanceof ApiError) { io.err(`${ui.fail(e.status === 401 ? `You're signed out. Run ${ui.blue('aka login')}` : e.status === 403 || e.status === 409 || e.status === 422 ? e.message : `Error ${e.status}: ${e.message}`)}\n`); return 1; }
    io.err(`${ui.fail((e as Error).message)}\n`);
    return 1;
  }
}

/** What the gateway's subcommands get: the command's Ctx, its options as typed, the gateway folder, Docker and the clock. */
interface GatewayCtx extends Ctx {
  io: GatewayIo; f: Record<string, string | true>; gdir: string;
  docker: DockerRunner; sleep: (ms: number) => Promise<void>; waitMs: number;
  api: () => AgentKubeApp;
}

const settingsPage = (base: string) => `${base}/settings/engine-and-gateway`;
/** The gateway reaches AgentKubeApp at the API's origin (https://agentkube.app for https://agentkube.app/console). */
const gatewayUrl = (base: string) => new URL(base).origin;

/** The container this command acts on: --name, else the one install saved, else the console's name. */
function current(c: GatewayCtx): GatewaySettings | null {
  const saved = readSettings(c.gdir);
  const name = str(c.f.name);
  if (name && saved?.name !== name) return null;
  return saved;
}
const containerName = (c: GatewayCtx) => str(c.f.name) ?? readSettings(c.gdir)?.name ?? DEFAULT_NAME;

async function dockerOk(c: GatewayCtx, r: DockerResult, what: string): Promise<void> {
  if (r.code === 127) throw new Error(NO_DOCKER);
  if (r.code !== 0) throw new Error(`${what}: ${(r.err || r.out).trim().split('\n').pop() ?? 'failed'}`);
}

/** The container's state (running, exited…) and image, or null when there is none. */
async function inspect(c: GatewayCtx, name: string): Promise<{ state: string; image: string } | null> {
  const r = await c.docker(['container', 'inspect', '--format', '{{.State.Status}}|{{.Config.Image}}', name]);
  if (r.code === 127) throw new Error(NO_DOCKER);
  if (r.code !== 0) return null;
  const [state, image] = r.out.trim().split('|');
  return { state, image };
}

/** The gateway's own last word on its sandbox, from its log: sealed, weak, off, or unknown. */
async function sandboxFromLog(c: GatewayCtx, name: string): Promise<'sealed' | 'weak' | 'off' | null> {
  const r = await c.docker(['logs', '--tail', '400', name]);
  const lines = `${r.out}\n${r.err}`.split('\n').filter((l) => / sandbox: /.test(l));
  const last = lines[lines.length - 1] ?? '';
  return /sandbox: sealed/.test(last) ? 'sealed' : /sandbox: weak/.test(last) ? 'weak' : /sandbox: off/.test(last) ? 'off' : null;
}

/** Waits until a gateway is online on the API: `pick` chooses it from the list. Stops early when the container exits. */
async function waitOnline(c: GatewayCtx, name: string, pick: (s: GatewayStatus) => GatewayView | undefined): Promise<GatewayView | null> {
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
  return `  ${ui.green(`${SYM.agent} ${words('gateway.state.online', 'cli')}`)} ${ui.grey(`· ${[plural(v.tools.length, 'tool'), ...extra].join(' · ')}`)}`;
}

// ---- install (§18.1) --------------------------------------------------------------------------------------------------

async function install(c: GatewayCtx): Promise<number> {
  const { io, ui, f } = c;
  const step = (n: number, title: string) => io.out(`${ui.blue(`[${n}/4]`)} ${ui.white(title)}\n`);
  const api = c.api();

  // Capability 20: the server's rule first (Deploy write, as the console fades Pair a gateway / Re-pair): a person who may
  // not pair is refused before any question, and nothing runs. Then what it offers (the images, the default).
  const before = await gatewayStatus(api);
  const right = before.connectors.length ? before.can?.repair : before.can?.pair;
  if (right && !right.allowed) { io.err(`${ui.fail(right.title)}\n`); return 1; }
  const offer = offerOf(before);
  if (str(f.image) !== undefined && !imageOf(offer.images, str(f.image))) throw new UsageError(`--image is ${offer.images.map((i) => i.id).join(', ')}`);
  if (f.sandbox === true && f['no-sandbox'] === true) throw new UsageError('--sandbox or --no-sandbox, not both');
  const sandboxFlagFor = (i: Offer) => { if (i.sandbox !== 'choice' && (f.sandbox === true || f['no-sandbox'] === true)) throw new UsageError(`--sandbox and --no-sandbox are for the ${offer.images.filter((x) => x.sandbox === 'choice').map((x) => x.id).join(', ')} image`); };
  // a usage mistake is said before anything runs (the image is known from --image)
  if (str(f.image) !== undefined) sandboxFlagFor(imageOf(offer.images, str(f.image))!);

  io.out(`${ui.blue(`${SYM.brand} Gateway`)} ${ui.grey("· runs your agents' tools on this machine, next to your data")}\n\n`);

  // 1. Image (the server's images, dev preselected) and, for dev, the seccomp sandbox when selected. S2-50: the choice comes
  // first, as the console's Pair options card asks it before anything else; Docker is checked next.
  step(1, 'Image');
  let image = str(f.image) !== undefined ? imageOf(offer.images, str(f.image)) : undefined;
  if (!image) {
    const def = offer.images.find((i) => i.id === offer.def)!;
    io.out(`  ${ui.needs('Which image?')} ${ui.grey(`(Enter: ${def.n})`)}\n${offer.images.map((i) => `    ${ui.blue(i.n)} ${i.label} ${ui.grey(`(${i.note})`)}`).join('\n')}\n`);
    for (;;) {
      const a = await io.ask(`  ${ui.blue(SYM.prompt)} `);
      image = a === null || !a.trim() ? def : imageOf(offer.images, a);
      if (image) break;
      io.out(`  ${ui.grey(`Type ${offer.images.map((i) => i.n).join(', ').replace(/, (\d+)$/, ' or $1')}.`)}\n`);
    }
  }
  sandboxFlagFor(image);
  let sandbox = image.sandbox === 'always' ? true : image.sandbox === 'none' ? false : f['no-sandbox'] === true ? false : f.sandbox === true ? true : undefined;
  // a choice, not a go-ahead: asked even with --yes
  if (sandbox === undefined) sandbox = await confirm(c, 'Seccomp sandbox?', { default: true, loose: true, always: true });

  // 2. Docker: found, no container of that name yet, then the image and (sealed) its seccomp profile.
  step(2, 'Docker');
  const v = await c.docker(['version', '--format', '{{.Server.Version}}']);
  if (v.code !== 0) { io.err(`  ${ui.fail(NO_DOCKER)}\n`); return 1; }
  io.out(`  ${ui.ok(`Docker ${v.out.trim().split('.').slice(0, 2).join('.')} found`)}\n`);
  const name = str(f.name) ?? DEFAULT_NAME;
  if (await inspect(c, name)) {
    io.err(`  ${ui.fail(`A container called ${name} already exists here.`)} ${ui.grey(`Start it: aka gateway start · or choose another --name`)}\n`);
    return 1;
  }
  const local = str(f['image-tag']);
  const ref = local ?? image.ref;
  if (local) {
    const has = await c.docker(['image', 'inspect', '--format', '{{.Id}}', local]);
    await dockerOk(c, has, `No local image ${local}`);
    io.out(`  ${ui.ok(`Using the local image ${local}`)}\n`);
  } else {
    const p = await c.docker(['pull', ref]);
    await dockerOk(c, p, `Could not pull ${ref}`);
    io.out(`  ${ui.ok(`Pulled ${ref}`)}\n`);
  }
  // Sealed: the image's own seccomp profile, saved next to the settings before anything is paired.
  mkdirSync(c.gdir, { recursive: true, mode: 0o700 });
  const profile = before.install?.profile ?? SECCOMP_IN_IMAGE;
  let seccomp: string | undefined;
  if (sandbox) {
    const prof = await c.docker(['run', '--rm', '--entrypoint', 'cat', ref, profile]);
    if (prof.code === 0 && prof.out.trim().startsWith('{')) {
      seccomp = path.join(c.gdir, 'seccomp.json');
      writeFileSync(seccomp, prof.out, { mode: 0o600 });
    } else if (image.sandbox === 'choice') {
      sandbox = false;
      io.out(`  ${ui.grey(`This image has no seccomp profile, so its sandbox can't be sealed.`)}\n`);
    } else {
      io.err(`  ${ui.fail(`${ref} has no seccomp profile (${profile}), so it can't run sealed.`)}\n`);
      return 1;
    }
  }
  io.out(`  ${ui.ok(`${image.label}${image.sandbox === 'none' ? '' : sandbox ? ' · seccomp sandbox' : ' · no seccomp sandbox'}`)}\n`);

  // 3. Pair: the console's one-time code and the server's install command, through its own route.
  step(3, 'Pair');
  const manual = (why: string) => {
    io.err(`  ${ui.fail(why)}\n  Open Settings › Execution & Gateway to pair: ${ui.blue(settingsPage(c.base))}\n`);
    return 1;
  };
  if (!before.available) return manual("Pairing a gateway isn't available for this account (GET /api/connector says it's off for this organization or plan).");
  const s: GatewaySettings = {
    name, volume: str(f.volume) ?? DEFAULT_VOLUME, image: image.id, ref, ...(local ? { local: true } : {}),
    ...(str(f.network) ? { network: str(f.network) } : {}), url: gatewayUrl(c.base), hostname: safeHost(io.hostname ?? hostname()),
    ...(seccomp ? { seccomp } : {}), sandbox: !!sandbox,
  };
  let pairing: Awaited<ReturnType<typeof gatewayPairing>>;
  // S2-46: installing again on this machine is a Re-pair of the gateway aka paired here before (still paired): it replaces
  // that one, so the plan's limit allows it (the console's Re-pair does the same for the paired gateway)
  const was = readSettings(c.gdir)?.connectorId;
  const replaces = was && before.connectors.some((x) => x.id === was) ? was : undefined;
  try {
    pairing = await gatewayPairing(api, {
      image: image.id, ...(image.sandbox === 'choice' ? { sandbox: !!sandbox } : {}), url: s.url, hostname: s.hostname, name: s.name, volume: s.volume,
      ...(s.network ? { network: s.network } : {}), ...(local ? { ref: local } : {}), ...(seccomp ? { seccompFile: seccomp } : {}), ...(replaces ? { replaces } : {}),
    });
  } catch (e) {
    if (e instanceof ApiError && e.status !== 401) return manual(`The pairing code wasn't issued (POST /api/connector/pairing: ${e.status} ${e.message}).`);
    throw e;
  }
  io.out(`  ${ui.ok('One-time pairing code issued')} ${ui.grey('(from your account, no copy and paste)')}\n`);

  // 4. Start: the server's command (an older server sends none: the CLI's own, as before).
  step(4, 'Start');
  const args = pairing.install?.args ?? runArgs(s, pairing.code);
  if (pairing.install) s.again = pairing.install.again;
  const started = Date.now();
  const run = await c.docker(args);
  await dockerOk(c, run, 'Could not start the gateway');
  writeSettings(c.gdir, s);
  const known = new Set(before.connectors.map((x) => x.id));
  const on = await waitOnline(c, name, (st) => st.connectors.find((x) => !known.has(x.id) && seenSince(x, started)));
  if (!on) { io.err(`  ${ui.fail('The gateway started but is not online yet.')} ${ui.grey('Check: aka gateway logs · aka gateway status')}\n`); return 1; }
  writeSettings(c.gdir, { ...s, connectorId: on.id });
  io.out(`  ${ui.ok(`Paired as ${ui.white(on.label)}`)}\n`);
  const isolation = await sandboxFromLog(c, name);
  io.out(`  ${ui.ok(`Running, ${isolation === 'sealed' ? 'sealed sandbox' : isolation ? `${isolation} sandbox` : 'sandbox not reported yet'}`)} ${ui.grey(`· data in the ${s.volume} volume · settings in ${tilde(c.gdir)}`)}\n`);
  if (image.sandbox === 'none') io.out(`  ${ui.grey(`This image has no seccomp profile, so its sandbox can't be sealed.`)}\n`);
  io.out(`\n${onlineLine(ui, on, ['your keys stay on this machine'])}\n`);
  return 0;
}
/** A container hostname: letters, digits and dashes. */
const safeHost = (h: string) => h.split('.')[0].replace(/[^A-Za-z0-9-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 63) || 'gateway';

// ---- status (§18.2) ---------------------------------------------------------------------------------------------------

/** True when `a` is a newer x.y.z than `b` (a leading "v" ignored; anything else is not newer). */
export function newerVersion(a: string, b: string): boolean {
  const p = (v: string) => /^v?(\d+)\.(\d+)\.(\d+)/.exec(v.trim())?.slice(1).map(Number);
  const x = p(a); const y = p(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

function ago(iso: string | null | undefined): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return words('time.never', 'cli');
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 60 ? words('time.justNow', 'cli') : s < 3600 ? words('time.minAgo', 'cli', { n: Math.round(s / 60) }) : s < 86_400 ? words('time.hoursAgo', 'cli', { n: Math.round(s / 3600) }) : words('time.otherAgo', 'cli', { n: Math.round(s / 86_400) });
}

async function status(c: GatewayCtx): Promise<number> {
  const { io, ui } = c;
  const api = c.api();
  const saved = current(c);
  const name = containerName(c);
  const st = await gatewayStatus(api);
  if (c.f.json === true) { io.out(jsonText(st, io)); return 0; }
  const local = await inspect(c, name).catch((e: Error) => ({ state: e.message === NO_DOCKER ? 'no Docker here' : 'unknown', image: '' }));
  if (!st.available) {
    io.out(`  ${ui.grey(`${words('gateway.notOnPlan', 'cli')} See ${settingsPage(c.base)}`)}\n`);
  } else if (!st.connectors.length) {
    io.out(`  ${ui.grey(words('gateway.nonePaired', 'cli'))} Install one: ${ui.blue('aka gateway install')}\n`);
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
    const dot = g.state === 'online' ? ui.green(`${SYM.agent} ${words('gateway.state.online', 'cli')}`) : ui.red(`${SYM.agent} ${words('gateway.state.offline', 'cli')}`);
    const flavour = g.capabilities?.flavour;
    const isThis = !!saved?.connectorId && g.id === saved.connectorId;
    // R9: the server now says each gateway's isolation (the console's "Sealed" on its row); the local log and the sandbox
    // route first, as before
    const iso = (isThis ? sealed ?? apiIsolation : mine.length === 1 ? apiIsolation : null) ?? g.isolation ?? null;
    const isoText = iso === 'sealed' || iso === 'weak' ? words(`gateway.isolation.${iso}`, 'cli') : iso;
    const meta = [`gateway ${g.version.replace(/^v/, '')}`, ...(g.wire ? [`wire ${g.wire}`] : []), ...(flavour ? [`${flavour} image`] : []), ...(isoText ? [isoText] : [])];
    io.out(`  ${dot}  ${ui.white(g.label)}  ${ui.grey(meta.join(' · '))}\n`);
    const facts = [`${ui.grey('Tools')}     ${g.tools.length}`, ...(g.state !== 'online' ? [`${ui.grey(words('gateway.lastSeen', 'cli'))} ${ago(g.lastSeen)}`] : []), ...(isThis ? [`${ui.grey('Folder')} ${tilde(c.gdir)}`] : [])];
    io.out(`  ${facts.join('  ·  ')}\n`);
    // S2-45: older than the gateway the server ships: the console's Update row's words
    if (st.latest && newerVersion(st.latest, g.version)) io.out(`  ${ui.amber(st.latestText ?? words('gateway.latestAvailable', 'cli', { latest: st.latest }))}\n`);
  }
  io.out(`  ${ui.grey('Container')} ${name}  ${ui.grey('·')} ${local ? `${local.state === 'running' ? ui.green(local.state) : local.state}${local.image ? `  ${ui.grey('·')} ${local.image}` : ''}` : ui.grey('not on this machine')}\n`);
  return 0;
}

// ---- start, stop, logs, update (§18.3) --------------------------------------------------------------------------------

async function start(c: GatewayCtx): Promise<number> {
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

async function stop(c: GatewayCtx): Promise<number> {
  const { io, ui } = c;
  const name = containerName(c);
  const r = await c.docker(['stop', name]);
  await dockerOk(c, r, `Could not stop ${name}`);
  io.out(`  ${ui.ok(`Stopped ${name}`)} ${ui.grey('· its data stays in its volume · start it again: aka gateway start')}\n`);
  return 0;
}

async function logs(c: GatewayCtx): Promise<number> {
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

async function update(c: GatewayCtx): Promise<number> {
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
  if (s.seccomp && !existsSync(s.seccomp)) { delete s.seccomp; delete s.again; }
  // capability 20: the server's command without the code, as installed; installed before: the CLI's own
  const r = await c.docker(s.again ?? runArgs(s));
  if (r.code !== 0) io.out('\n');
  await dockerOk(c, r, 'Could not start the gateway again');
  const on = await waitOnline(c, s.name, (st) => st.connectors.find((x) => (s.connectorId ? x.id === s.connectorId : true) && seenSince(x, startedAt)));
  if (!on) { io.out(` ${ui.amber('started, not online yet')}\n  ${ui.grey('Check: aka gateway logs')}\n`); return 1; }
  io.out(` ${ui.green(`${SYM.ok} online`)} ${ui.grey(`· gateway ${on.version.replace(/^v/, '')}`)}\n`);
  return 0;
}

// ---- switch (Settings › Engine and gateway › Image › Switch to …) --------------------------------------------------------

/** `aka gateway switch standard|dev`: the console's Switch image. Who may is the server's (`can.switch`, the console's faded
 *  title). A gateway aka installed here is switched for you: the new image pulled, sealed as before (the image's own seccomp
 *  profile), started under the same name on the same volume, so it keeps its pairing. Any other gateway: the console's line
 *  and its commands (the server's, sealed), to run where it lives. */
async function switchImage(c: GatewayCtx, rest: string[]): Promise<number> {
  const { io, ui, f } = c;
  const to = (rest[0] ?? '').toLowerCase();
  if (rest.length !== 1 || (to !== 'standard' && to !== 'dev')) throw new UsageError(`Usage: ${usage('switch')}`);
  const api = c.api();
  const st = await gatewayStatus(api);
  const may = st.can?.switch?.[to];
  if (may && !may.allowed) { io.err(`${ui.fail(may.title)}\n`); return 1; }
  if (!st.available || !st.connectors.length) { io.out(`  ${ui.grey(words('gateway.nonePaired', 'cli'))} Install one: ${ui.blue('aka gateway install')}\n`); return 1; }
  const offer = offerOf(st).images.find((i) => i.id === to)!;
  const line = st.switchText?.[to] ?? words('gateway.switchText', 'cli', { label: offer.label });
  const s = current(c);
  if (!s) {
    const cmds = st.images?.[to];
    io.out(`  ${line}\n`);
    if (cmds) io.out(`\n${cmds.docker.split('\n').map((l) => `    ${l}`).join('\n')}\n\n  ${ui.grey('Podman:')}\n${cmds.podman.split('\n').map((l) => `    ${l}`).join('\n')}\n`);
    io.out(`\n  ${ui.grey(`No gateway installed by aka here: run these where your gateway runs.`)}\n`);
    return 0;
  }
  if (s.image === to) { io.out(`  ${ui.grey(`${s.name} already runs the ${offer.label} image.`)}\n`); return 0; }
  if (s.local) throw new UsageError(`${s.name} runs a local image (${s.ref}). Install it again: aka gateway install --image ${to}`);
  io.out(`  ${line}\n`);
  if (!(await confirm(c, `Switch ${s.name} to ${offer.label}?`, { loose: true, no: 'Nothing changed.' }))) return 0;
  io.out(`  ${ui.blue(SYM.tool)} Pulling ${offer.ref} …`);
  const p = await c.docker(['pull', offer.ref]);
  if (p.code !== 0) io.out('\n');
  await dockerOk(c, p, `Could not pull ${offer.ref}`);
  io.out(` ${ui.green(SYM.ok)}\n`);
  // Sealed as installed: standard always; dev as it was chosen (a gateway that was standard was sealed)
  const sandbox = offer.sandbox === 'always' ? true : offer.sandbox === 'none' ? false : s.sandbox !== false;
  const next: GatewaySettings = { ...s, image: to, ref: offer.ref, sandbox };
  delete next.again; delete next.seccomp;
  if (sandbox) {
    const prof = await c.docker(['run', '--rm', '--entrypoint', 'cat', offer.ref, st.install?.profile ?? SECCOMP_IN_IMAGE]);
    if (prof.code !== 0 || !prof.out.trim().startsWith('{')) { io.err(`  ${ui.fail(`${offer.ref} has no seccomp profile, so it can't run sealed. Nothing changed.`)}\n`); return 1; }
    mkdirSync(c.gdir, { recursive: true, mode: 0o700 });
    next.seccomp = path.join(c.gdir, 'seccomp.json');
    writeFileSync(next.seccomp, prof.out, { mode: 0o600 });
  }
  io.out(`  ${ui.blue(SYM.tool)} Restarting on ${offer.label} …`);
  const startedAt = Date.now();
  await c.docker(['rm', '-f', s.name]);
  const r = await c.docker(runArgs(next));
  if (r.code !== 0) io.out('\n');
  await dockerOk(c, r, 'Could not start the gateway again');
  writeSettings(c.gdir, next);
  const on = await waitOnline(c, s.name, (x) => x.connectors.find((g) => (s.connectorId ? g.id === s.connectorId : true) && seenSince(g, startedAt)));
  if (!on) { io.out(` ${ui.amber('started, not online yet')}\n  ${ui.grey('Check: aka gateway logs')}\n`); return 1; }
  io.out(` ${ui.green(`${SYM.ok} online`)} ${ui.grey(`· ${offer.label}${sandbox ? ' · seccomp sandbox' : ''} · same pairing and data`)}\n`);
  return 0;
}

// ---- secrets and disconnect (capability 20: the console's Keys and secrets page; the API's Disconnect) ------------------

/** Settings › Keys and secrets: the gateway line, then each key with set or missing and the console's second line. The scan
 *  runs on the gateway; values never leave it. The states (no gateway, offline, needs an update, no answer) exit 1. */
async function secrets(c: GatewayCtx): Promise<number> {
  const { io, ui } = c;
  const r = await gatewaySecrets(c.api());
  if (c.f.json === true) { io.out(jsonText(r, io)); return r.status === 200 ? 0 : 1; }
  const ok = r.status === 200;
  const line = r.line ?? (r.status === 404
    ? { title: words('gateway.secretsTitle.unavailable', 'cli'), sub: words('gateway.secretsUnavailable', 'cli') }
    : { title: words(ok ? 'gateway.secretsTitle.ok' : 'gateway.secretsTitle.failed', 'cli'), sub: ok ? words('gateway.secretsFound', 'cli', { keys: plural(r.keys.length, 'key') }) : r.error ?? '' });
  io.out(`  ${ok ? ui.green(SYM.agent) : ui.amber(SYM.agent)} ${ui.white(line.title)}  ${ui.grey(line.sub)}\n`);
  if (ok) {
    if (!r.keys.length) io.out(`  ${ui.grey(words('gateway.secretsNone', 'cli'))}\n`);
    const w = Math.max(0, ...r.keys.map((k) => k.name.length));
    for (const k of r.keys) {
      io.out(`\n  ${ui.white(k.name.padEnd(w))}  ${k.status === 'set' ? ui.green(words('models.keySet', 'cli')) : ui.amber(words('models.keyMissing', 'cli'))}${k.auto ? ui.grey('  auto') : ''}\n  ${ui.grey(k.detail ?? '')}\n`);
    }
    const missing = r.keys.filter((k) => k.status === 'missing');
    // S2-49: the Add value guidance only for someone who may (the console fades Add value on Settings write); the others get
    // the faded title instead (an older server sends no `can`: everyone, as before)
    const add = r.can?.addValue;
    if (missing.length && add && !add.allowed) io.out(`\n  ${ui.grey(add.title)}\n`);
    else if (missing.length) io.out(`\n  ${ui.grey(words('gateway.secretAddHow', 'cli', { name: missing[0].name }))}\n`);
    return 0;
  }
  if (['no-connector', 'offline', 'update', 'timeout'].includes(r.reason ?? '')) io.out(`  ${ui.grey(words('gateway.secretsNeedsOnline', 'cli'))} ${ui.blue(settingsPage(c.base))}\n`);
  return 1;
}

// ---- packages (2-3a): Settings › Engine and gateway › Installed --------------------------------------------------

/** `aka gateway packages …`: the console's Installed list, row for row (the same columns and words, spec installedRowText),
 *  its Remove, Approve, the Project dependencies setting and Export SBOM. A person who may not is refused first, with the
 *  console's faded title, before any question. */
async function packages(c: GatewayCtx, rest: string[]): Promise<number> {
  const { io, ui, f } = c;
  const api = c.api();
  const [verb, arg, ...extra] = rest;
  if (extra.length || (verb && !['remove', 'dependencies'].includes(verb))) throw new UsageError(`Usage: ${usage('packages')}`);
  if (f.sbom === true) {
    if (verb) throw new UsageError(`Usage: ${usage('packages')}`);
    io.out(`${JSON.stringify(await gatewaySbom(api), null, 2)}\n`);
    return 0;
  }
  const r = await gatewayPackages(api);
  if (!verb && f.json === true) { io.out(jsonText(r, io)); return r.status === 200 ? 0 : 1; }
  const pick = (id: string | undefined) => (id ? r.rows.filter((x) => x.id === id || (id.length >= 6 && x.id.startsWith(id))) : []);
  if (verb === 'dependencies') {
    if (!arg) { io.out(`  ${ui.white(DEPS_SETTING_LABEL)}  ${r.dependencies?.label ?? DEPS_MODE_LABEL.auto}\n`); return 0; }
    if (!isDepsMode(arg)) throw new UsageError('aka gateway packages dependencies auto|approve|off');
    if (r.can?.setting && !r.can.setting.allowed) { io.err(`${ui.fail(r.can.setting.title)}\n`); return 1; }
    const out = await gatewayDependencies(api, arg);
    io.out(`  ${ui.ok(out.message ?? `${DEPS_SETTING_LABEL}: ${DEPS_MODE_LABEL[arg]}`)}\n`);
    return 0;
  }
  if (verb === 'remove') {
    if (!arg) throw new UsageError(`Usage: aka gateway packages ${verb} <id>`);
    const right = r.can?.remove;
    if (right && !right.allowed) { io.err(`${ui.fail(right.title)}\n`); return 1; }
    if (r.status !== 200) { io.err(`${ui.fail(r.line ?? r.error ?? `Error ${r.status}`)}\n`); return 1; }
    const found = pick(arg);
    if (found.length !== 1) { io.err(`${ui.fail(found.length ? `${arg} matches ${found.length} rows; give more of the id.` : `Nothing on the Installed list with id ${arg}.`)} ${ui.grey('aka gateway packages')}\n`); return 1; }
    const row = found[0];
    if (!row.removable) { io.err(`${ui.fail(row.kind === 'image' ? 'This is part of the gateway image; it cannot be removed.' : 'An open conversation is using these packages now; try again later.')}\n`); return 1; }
    if (!(await confirm(c, words('packages.removeQuestion', 'cli', { what: installedRowText(row).What }), { loose: true, no: 'Nothing changed.' }))) return 0;
    const out = await gatewayPackageRemove(api, row.id);
    io.out(`  ${ui.ok(out.message ?? 'Removed')}\n`);
    return 0;
  }
  // the list: the console's header line, then one block per row with the columns
  io.out(`  ${ui.white(INSTALLED_TITLE)}  ${ui.grey(`${DEPS_SETTING_LABEL}: ${r.dependencies?.label ?? DEPS_MODE_LABEL.auto}`)}\n`);
  if (r.status !== 200) {
    io.out(`  ${ui.amber(r.line ?? r.error ?? `Error ${r.status}`)}\n`);
    if (['no-connector', 'offline', 'update', 'timeout'].includes(r.reason ?? '')) io.out(`  ${ui.grey(INSTALLED_NEEDS_GATEWAY)} ${ui.blue(settingsPage(c.base))}\n`);
    return 1;
  }
  // the alert names the gateway(s), as the console's Monitor does (the server's own line when the rows carry no advisory)
  const alert = installedAlertTextFor(r.rows) || r.alert;
  if (alert) io.out(`  ${ui.red(alert)}\n`);
  if (!r.rows.length) { io.out(`  ${ui.grey(r.line ?? INSTALLED_EMPTY)}\n`); return 0; }
  // a gateway's name from gateways.yaml (aka gateway tag), in place of its label; quietly none when the file can't be read
  const named: GatewaysFile = r.rows.some((x) => x.gateway?.id) ? await gatewayTags(api).catch(() => ({})) : {};
  for (const row of r.rows) {
    const t = installedRowText(row);
    io.out(`\n  ${ui.white(t.What)}  ${ui.grey(row.id.length > 20 ? row.id.slice(0, 12) : row.id)}${row.state === 'pending' ? `  ${ui.amber(t['When and how'])}` : ''}\n`);
    // each row's gateway (label and short id), from the same route data
    if (row.gateway?.id) io.out(`    ${ui.grey('Gateway'.padEnd(13))} ${gatewayNameText({ id: row.gateway.id, label: gatewayDisplayName(row.gateway, named) })}\n`);
    for (const k of INSTALLED_COLUMNS.slice(1)) {
      const v = t[k];
      const paint = k === 'Checks' && (row.advisories.length || row.held) ? ui.red(v) : k === 'Verified' && v.startsWith('no') ? ui.amber(v) : v;
      io.out(`    ${ui.grey(k.padEnd(13))} ${paint}\n`);
    }
    // a held set's advisories, as the console's row lists them
    for (const a of row.refused ?? []) { const h = heldRowText(a); io.out(`    ${ui.grey(''.padEnd(13))} ${h.Package} ${h.Version}  ${h.Advisory}  ${ui.red(h.Severity)}  ${h.Summary}\n`); }
  }
  const actions = [
    // a set waiting for approval is decided in the Inbox (the run that asked for it goes on after Approve)
    r.rows.some((x) => x.state === 'pending') ? 'aka inbox' : '',
    r.rows.some((x) => x.removable && x.kind !== 'image') ? 'aka gateway packages remove <id>' : '',
    'aka gateway packages --sbom', `aka gateway packages dependencies auto|approve|off`,
  ].filter(Boolean);
  io.out(`\n  ${ui.grey('Also:')} ${actions.map((a) => ui.blue(a)).join(ui.grey(' · '))}\n`);
  return 0;
}

// ---- tag: the repository's gateways.yaml (Settings › Execution & Gateway › Edit tags) --------------------------------

/** `aka gateway tag`: the paired gateways with their tags; `aka gateway tag <id|name> k=v … [--remove k]`: one gateway's
 *  tags set and removed (`name=` its name), saved to gateways.yaml through the files route, as the console's Edit tags. */
async function tag(c: GatewayCtx, rest: string[]): Promise<number> {
  const { io, ui, f } = c;
  const api = c.api();
  const [want, ...pairs] = rest;
  const remove = typeof f.remove === 'string' ? f.remove.split(',').map((k) => k.trim()).filter(Boolean) : [];
  if (!want && remove.length) throw new UsageError(`Usage: ${usage('tag')}`);
  const st = await gatewayStatus(api);
  const file = await gatewayTags(api);
  if (!want) {
    const list = st.connectors.map((g) => ({ id: g.id, name: gatewayDisplayName(g, file), label: g.label, state: g.state, tags: file[g.id]?.tags ?? {} }));
    if (f.json === true) { io.out(jsonText({ gateways: list }, io)); return 0; }
    if (!list.length) { io.out(`  ${ui.grey(words('gateway.nonePaired', 'cli'))}\n`); return 0; }
    for (const g of list) {
      io.out(`  ${ui.white(g.name)}  ${ui.grey(g.id.slice(0, 12))}  ${ui.grey(g.state)}\n`);
      io.out(`    ${ui.grey('Tags'.padEnd(13))} ${tagsLine(g.tags) || ui.grey('none')}\n`);
    }
    io.out(`\n  ${ui.grey(`${GATEWAY_TAGS_WORDS.saved} ${GATEWAY_TAGS_WORDS.pushSoon}.`)}\n  ${ui.grey('Also:')} ${ui.blue('aka gateway tag <id|name> environment=dev project=<project> key=value')}${ui.grey(' · ')}${ui.blue('aka gateway tag <id|name> --remove <key>')}\n`);
    return 0;
  }
  const lc = want.toLowerCase();
  const exact = st.connectors.filter((g) => g.id === want);
  const found = exact.length ? exact : st.connectors.filter((g) => (file[g.id]?.name ?? '').toLowerCase() === lc || (g.label ?? '').toLowerCase() === lc || (want.length >= 6 && g.id.startsWith(want)));
  if (found.length !== 1) {
    io.err(`${ui.fail(found.length ? `${want} matches ${found.length} gateways; give its id.` : `No paired gateway ${want}.`)} ${ui.grey('aka gateway tag')}\n`);
    return 1;
  }
  const g = found[0]!;
  const { set, problems } = parseTagArgs(pairs);
  if (problems.length) throw new UsageError(problems.join(' '));
  if (!Object.keys(set).length && !remove.length) {
    io.out(`  ${ui.white(gatewayDisplayName(g, file))}  ${ui.grey(g.id.slice(0, 12))}\n    ${ui.grey('Tags'.padEnd(13))} ${tagsLine(file[g.id]?.tags) || ui.grey('none')}\n`);
    return 0;
  }
  const next = changeGatewayTags(file, g.id, set, remove);
  const name = gatewayDisplayName(g, next);
  await saveGatewayTags(api, next, `Gateway tags: ${name}`);
  io.out(`  ${ui.ok(`Tags saved for ${name}`)} ${ui.grey(`· ${g.id.slice(0, 12)} · gateways.yaml`)}\n    ${ui.grey('Tags'.padEnd(13))} ${tagsLine(next[g.id]?.tags) || ui.grey('none')}\n`);
  return 0;
}

/** DELETE /api/connector/:id. The id given, else this machine's (install saved it), else the only one; with several, the list
 *  and the usage. A person who may not is refused first, with the console's words, before any question. */
async function disconnect(c: GatewayCtx, rest: string[]): Promise<number> {
  const { io, ui, f } = c;
  if (rest.length > 1) throw new UsageError(`Usage: ${usage('disconnect')}`);
  const api = c.api();
  const st = await gatewayStatus(api);
  if (st.can?.disconnect && !st.can.disconnect.allowed) { io.err(`${ui.fail(st.can.disconnect.title)}\n`); return 1; }
  const saved = readSettings(c.gdir)?.connectorId;
  const want = rest[0];
  const g = want ? st.connectors.find((x) => x.id === want || x.id.slice(0, 12) === want) : st.connectors.find((x) => x.id === saved) ?? (st.connectors.length === 1 ? st.connectors[0] : undefined);
  if (!g) {
    if (want) { io.err(`${ui.fail(`No paired gateway ${want}.`)} ${ui.grey('aka gateway status')}\n`); return 1; }
    if (!st.connectors.length) { io.out(`  ${ui.grey(words('gateway.nonePaired', 'cli'))}\n`); return 0; }
    for (const x of st.connectors) io.out(`  ${x.id}  ${x.label}  ${ui.grey(x.state)}\n`);
    throw new UsageError(`Usage: ${usage('disconnect')}`);
  }
  // The console's confirm and done line (the server's words; an older server: the same words here)
  const q = g.confirm ?? words('gateway.disconnectQuestion', 'cli', { label: g.label || words('gateway.thisConnector', 'cli') });
  if (!(await confirm(c, q, { hint: `(${g.id.slice(0, 12)}) [y/N]`, loose: true, no: 'Nothing changed.' }))) return 0;
  const r = await gatewayDisconnect(api, g.id);
  io.out(`  ${ui.ok(r.message ?? words('gateway.disconnected', 'cli', { label: g.label || words('gateway.yourGateway', 'cli') }))} ${ui.grey(`· ${g.id.slice(0, 12)} · its container keeps running until you stop it (aka gateway stop)`)}\n`);
  return 0;
}

// ---- step 3C: `aka gateway sandbox` (the console's Conversation sandbox: GET, PUT /api/connector/sandbox) --------------
/** The settings in the console's order: the word typed (`budget-pct=60`), the config key, and its label and unit. */
const SANDBOX_SETTINGS = [
  ['budget-pct', 'budgetPct'], ['idle-minutes', 'idleMinutes'], ['call-memory-mb', 'callMemoryMb'], ['call-seconds', 'callSeconds'],
] as const satisfies ReadonlyArray<readonly [string, keyof GatewaySandboxConfig]>;
const sandboxLabel = (k: keyof GatewaySandboxConfig) => words(`sandbox.${k}`, 'cli');
const sandboxUnit = (k: keyof GatewaySandboxConfig) => words(`sandbox.${k}.unit`, 'cli');

/** The isolation and the four settings with their limits; `set name=value …` saves them (each checked against its limits
 *  first, as the console's Save). Shown only for an online gateway, as the console shows it. */
async function sandboxCommand(c: GatewayCtx, args: string[]): Promise<number> {
  const { io, ui } = c;
  const usage = command('gateway sandbox')!.usage;
  if (args.length && args[0] !== 'set') throw new UsageError(`Usage: ${usage}`);
  if (args[0] === 'set' && args.length < 2) throw new UsageError(`Usage: ${usage}`);
  const changes: Partial<Record<keyof GatewaySandboxConfig, string>> = {};
  for (const a of args.slice(1)) {
    const m = /^([a-z-]+)=(.*)$/.exec(a);
    const s = m && SANDBOX_SETTINGS.find(([w]) => w === m[1]);
    if (!m || !s) throw new UsageError(`${a}: the settings are ${SANDBOX_SETTINGS.map(([w]) => `${w}=<n>`).join(', ')}. Usage: ${usage}`);
    changes[s[1]] = m[2].trim();
  }
  const api = c.api();
  const v = await gatewaySandbox(api);
  if (!v.online || !v.limits || !v.defaults) { io.err(`${ui.fail(words('sandbox.offline', 'cli'))}\n`); return 1; }
  const cur = v.config ?? v.defaults;
  const limits = v.limits;
  if (!args.length) {
    if (c.f.json === true) { io.out(jsonText(v, io)); return 0; }
    io.out(`  ${ui.white(words('sandbox.title', 'cli'))}${v.isolation ? `  ${v.isolation === 'sealed' ? ui.green(words('sandbox.sealed', 'cli')) : ui.amber(words('sandbox.weak', 'cli'))}` : ''}\n`);
    const w = Math.max(...SANDBOX_SETTINGS.map(([, k]) => sandboxLabel(k).length)) + 2;
    for (const [word, k] of SANDBOX_SETTINGS) io.out(`  ${ui.grey(sandboxLabel(k).padEnd(w))}${cur[k]} ${sandboxUnit(k)}  ${ui.grey(`${word} · ${limits[k][0]}–${limits[k][1]}`)}\n`);
    io.out(`\n  ${ui.grey('aka gateway sandbox set <setting>=<value> …')}\n`);
    return 0;
  }
  const cfg = Object.fromEntries(SANDBOX_SETTINGS.map(([, k]) => [k, changes[k] !== undefined ? Number(changes[k]) : cur[k]])) as unknown as GatewaySandboxConfig;
  const bad = SANDBOX_SETTINGS.find(([, k]) => { const n = cfg[k]; const [lo, hi] = limits[k]; return !Number.isInteger(n) || n < lo || n > hi || (changes[k] !== undefined && !/^-?\d+$/.test(changes[k]!)); });
  if (bad) { const [lo, hi] = limits[bad[1]]; io.err(`${ui.fail(words('sandbox.bad', 'cli', { label: sandboxLabel(bad[1]), lo, hi }))}\n`); return 1; }
  let r;
  try { r = await setGatewaySandbox(api, cfg); } catch (e) {
    if (e instanceof ApiError && e.status !== 401) { io.err(`${ui.fail(e.message)}\n`); return 1; }
    throw e;
  }
  if (c.f.json === true) { io.out(jsonText(r, io)); return 0; }
  io.out(`  ${ui.ok(words('sandbox.saved', 'cli'))}\n`);
  for (const [, k] of SANDBOX_SETTINGS) io.out(`  ${ui.grey(sandboxLabel(k))}  ${r.config?.[k] ?? cfg[k]} ${sandboxUnit(k)}\n`);
  return 0;
}
