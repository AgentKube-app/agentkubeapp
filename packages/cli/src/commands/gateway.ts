// `aka gateway add` (the console's Add a gateway: the code and the `docker run` for the gateway's machine, no Docker here) and
// `aka gateway install | status | start | stop | logs | update` (cli-look-and-feel.md §18): the gateway (the connector
// image) in Docker on the machine that runs `aka`; without Docker here, logs, start, stop, update and switch print the
// commands to run on the gateway's machine. Pairing is the console's own: a one-time code from Settings › Engine and
// gateway's route (POST /api/connector/pairing), asked for with the CLI's token; online, tools and version come from the
// route the console reads (GET /api/connector). Everything else is local Docker.
import { jsonText } from '../ui/json.js';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import path from 'node:path';
import {
  ApiError, configDir, gatewayDisconnect, addGateway, gatewaySandbox, gatewaySecrets, gatewayStatus, setGatewaySandbox, type GatewaySandboxConfig,
  gatewayPackages, gatewayPackageRemove, gatewayDependencies, gatewaySbom,
  gatewayTags, saveGatewayTags, changeGatewayTags, parseTagArgs, tagsLine, gatewayDisplayName, GATEWAY_TAGS_WORDS, words, type GatewaysFile,
  type AgentKubeApp, type GatewayAllowed, type GatewayInstallOption, type GatewayPairImage, type GatewayPairParams, type GatewayPairing, type GatewayStatus, type GatewayView,
} from '@agentkubeapp/core';
import {
  DEPS_MODE_LABEL, DEPS_SETTING_LABEL, INSTALLED_COLUMNS, INSTALLED_EMPTY, INSTALLED_NEEDS_GATEWAY, INSTALLED_TITLE, installedRowText, isDepsMode, heldRowText,
  appPreviewRunArgs, appPreviewLocalUrl, gatewayPortOf, gatewayDockerCommands, dockerLine, APP_PREVIEW_PORT, installedAlertTextFor, gatewayNameText, type GatewayManageAction, type GatewayDockerParams,
} from '@agentkubeapp/core';
import { command, exampleLines } from '../commands.js';
import { SYM, type Ui } from '../ui/index.js';
import { UsageError, cliSdk, confirm, plural, type Ctx } from './context.js';
import type { Io } from '../cli.js';
import { GATEWAY_IMAGE, GATEWAY_CONTAINER, GATEWAY_VOLUME } from '@agentkubeapp/core'; // one source for the gateway's names
import { cloudTargetText, installTargetOf, type CloudTarget } from '@agentkubeapp/core'; // TP11: add --target aci|cloudrun
import { secretGatewayName, secretGatewayOf, secretNameProblem, secretSentTo, secretValueProblem, setGatewaySecret, type SecretAddress } from '@agentkubeapp/core'; // secrets set
import { environmentsView } from '@agentkubeapp/core'; // add --via --env all: the environments the organization defines
// TP14–TP18: deploys and changes through an ALM provider
import { almProviders, deployFinished, deployGateway, deployRefusalOf, gatewayDeploy, gatewayDeploys, rollbackGateway, updateGateway, type AlmProviderInfo, type DeployCan, type GatewayDeploy, type GatewayRowDeployFields, type StartedDeploy } from '@agentkubeapp/core';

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
  /** The port on this machine for app previews (absent: 8800). */
  port?: number;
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
    ...appPreviewRunArgs(sharedNet, s.port),
    '-v', `${s.volume}:/data`,
    s.ref,
  ];
}

// ---- the commands -----------------------------------------------------------------------------------------------------

/** The subcommands, in the order `aka gateway` lists them; each one's usage, what it does and examples are its entry in
 *  registry.ts. */
export const SUBS = ['add', 'install', 'status', 'start', 'stop', 'logs', 'update', 'secrets', 'disconnect', 'packages', 'switch', 'tag', 'sandbox', 'deploy', 'deploys', 'rollback'] as const;
const usage = (sub: (typeof SUBS)[number]) => command(`gateway ${sub}`)!.usage;
const isSub = (w: string | undefined): w is (typeof SUBS)[number] => !!w && (SUBS as readonly string[]).includes(w);

/** The options `aka gateway …` takes (main() parses a gateway command line with these; any other is refused). */
export const GATEWAY_FLAGS = {
  value: new Set(['base', 'project', 'image', 'image-tag', 'name', 'volume', 'network', 'tail', 'remove', 'port', 'target', 'out', 'replace-code']),
  bool: new Set(['plain', 'follow', 'help', 'yes', 'json', 'sandbox', 'no-sandbox', 'sbom']),
};
// TP14–TP18: the release subcommands' own options (and `secrets`'), taken by those only (any other subcommand refuses them as before)
const RELEASE_FLAGS: Record<string, { value: string[]; bool: string[] }> = {
  deploy: { value: ['env', 'via', 'to', 'reason'], bool: ['override'] },
  deploys: { value: [], bool: ['watch'] },
  // `aka gateway secrets set <NAME> --confirm-address`
  secrets: { value: [], bool: ['confirm-address'] },
  rollback: { value: ['env', 'via'], bool: [] },
  // `aka gateway update` with --via (the change through a provider); without it, today's Docker update and its options
  'update --via': { value: ['env', 'via', 'to'], bool: [] },
  // `aka gateway add` with --via (Deployment & Pipelines: the pipeline files through a provider, the console's Add a
  // gateway with a provider); without it, today's add
  'add --via': { value: ['via', 'repo', 'branch', 'folder', 'env'], bool: ['no-change'] },
};
/** The options a gateway command line may use (argv after "gateway"): GATEWAY_FLAGS, plus its release subcommand's own. */
export function gatewayFlagsFor(argv: readonly string[]): { value: ReadonlySet<string>; bool: ReadonlySet<string> } {
  let sub: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('-')) { sub = a; break; }
    if (/^--[a-z-]+$/.test(a) && GATEWAY_FLAGS.value.has(a.slice(2))) i++;
  }
  const via = argv.some((a) => a === '--via' || a.startsWith('--via='));
  const key = sub === 'update' ? (via ? 'update --via' : undefined) : sub === 'add' ? (via ? 'add --via' : undefined) : sub;
  const more = key && Object.hasOwn(RELEASE_FLAGS, key) ? RELEASE_FLAGS[key] : undefined;
  if (!more) return GATEWAY_FLAGS;
  return { value: new Set([...GATEWAY_FLAGS.value, ...more.value]), bool: new Set([...GATEWAY_FLAGS.bool, ...more.bool]) };
}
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
    // `gateway update` has two forms: Docker here, and `--via <provider>` (its own entry, `gateway update via`)
    io.out(`${one.flatMap((k) => [command(`gateway ${k}`)!, ...(command(`gateway ${k} via`) ? [command(`gateway ${k} via`)!] : [])]).map((c) => `${ui.blue(c.usage)}\n  ${c.does}${one.length === 1 ? exampleLines(ui, c) : ''}`).join('\n')}\n`);
    return sub && !flags.help && !isSub(sub) ? 2 : 0;
  }
  // the MCP door runs a gateway command in its own process as its caller (`in-process`, set by the door, never typed: main()
  // refuses any option GATEWAY_FLAGS lacks): the caller's SDK (ctx.sdk), and never Docker on the door's machine
  const door = (flags as Record<string, unknown>)['in-process'] === true;
  const c: GatewayCtx = {
    ...ctx, io, door, f: flags as Record<string, string | true>, gdir: gatewayDir(io.env),
    docker: door ? async () => ({ code: 127, out: '', err: NO_DOCKER }) : io.docker ?? dockerRunner,
    sleep: io.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
    waitMs: io.waitMs ?? 120_000,
    api: () => { ctx.needSignIn(); return door ? ctx.sdk() : cliSdk({ dir: ctx.dir, base: ctx.base, cfg: ctx.cfg, project: flags.project, fetch: io.fetch }); },
  };
  try {
    switch (sub) {
      case 'add': return await add(c);
      case 'install': return await install(c);
      case 'status': return await status(c);
      case 'start': return await start(c);
      case 'stop': return await stop(c);
      case 'logs': return await logs(c);
      case 'secrets': return await secrets(c, words.slice(1));
      case 'disconnect': return await disconnect(c, words.slice(1));
      case 'packages': return await packages(c, words.slice(1));
      case 'switch': return await switchImage(c, words.slice(1));
      case 'tag': return await tag(c, words.slice(1));
      case 'sandbox': return await sandboxCommand(c, words.slice(1));
      case 'deploy': return await deployCommand(c, words.slice(1));
      case 'deploys': return await deploysCommand(c, words.slice(1));
      case 'rollback': return await changeCommand(c, 'rollback', words.slice(1));
      default: return c.f.via !== undefined ? await changeCommand(c, 'update', words.slice(1)) : await update(c);
    }
  } catch (e) {
    // a usage mistake is main()'s (exit 2)
    if (e instanceof UsageError) throw e;
    // no Docker here: logs, start, stop and update print the commands to run where the gateway is
    if (e instanceof NoDockerError && (sub === 'logs' || sub === 'start' || sub === 'stop' || sub === 'update')) return manageElsewhere(c, sub);
    // 2-10: a refusal (403, 409, 422) is the server's message alone, as the console shows it
    if (e instanceof ApiError) { io.err(`${ui.fail(e.status === 401 ? `You're signed out. Run ${ui.blue('aka login')}` : e.status === 403 || e.status === 409 || e.status === 422 ? e.message : `Error ${e.status}: ${e.message}`)}\n`); return 1; }
    io.err(`${ui.fail((e as Error).message)}\n`);
    return 1;
  }
}

/** What the gateway's subcommands get: the command's Ctx, its options as typed, the gateway folder, Docker and the clock. */
interface GatewayCtx extends Ctx {
  /** Run by the MCP door for an AI app, never typed by a person. */
  door: boolean;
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

/** Docker isn't here: no `docker` program (127), or one that can't reach its daemon. */
class NoDockerError extends Error { constructor() { super(NO_DOCKER); } }
const noDocker = (r: DockerResult) => r.code === 127 || (r.code !== 0 && /Cannot connect to the Docker daemon|Is the docker daemon running|error during connect/i.test(r.err));

async function dockerOk(c: GatewayCtx, r: DockerResult, what: string): Promise<void> {
  if (noDocker(r)) throw new NoDockerError();
  if (r.code !== 0) throw new Error(`${what}: ${(r.err || r.out).trim().split('\n').pop() ?? 'failed'}`);
}

/** Without Docker here, the commands to run on the gateway's machine (spec: the console and the SDK show the same), exit 1. */
function dockerElsewhere(c: GatewayCtx, action: GatewayManageAction, p: GatewayDockerParams): number {
  const { commands, note } = gatewayDockerCommands(action, p);
  c.io.err(`${c.ui.fail(words('gateway.noDockerHere', 'cli'))}\n`);
  c.io.out(`${commands.map((l) => `    ${l}`).join('\n')}\n${note ? `  ${c.ui.grey(note)}\n` : ''}`);
  return 1;
}
/** TP39: the organization's Docker gateways these commands can be about: the one called --name, else all of them. */
const dockerGateways = (c: GatewayCtx, list: readonly GatewayView[]) => {
  const name = str(c.f.name);
  return list.filter((g) => (!g.deployMethod || g.deployMethod === 'docker' || g.deployMethod === 'podman') && (!name || g.container?.name === name));
};
/** The same for a gateway aka didn't install here: each paired gateway's own container and volume, as its command named them
 *  (signed out, or an older server: the default names). */
async function manageElsewhere(c: GatewayCtx, action: 'logs' | 'start' | 'stop' | 'update'): Promise<number> {
  const p = manageParams(c, action);
  if (current(c)) return dockerElsewhere(c, action, p);
  let list: GatewayView[] = [];
  try { list = dockerGateways(c, (await gatewayStatus(c.api())).connectors ?? []); } catch { /* the default names */ }
  if (!list.some((g) => g.container)) return dockerElsewhere(c, action, p);
  if (list.length === 1) return dockerElsewhere(c, action, { ...p, ...ownNames(list[0]) });
  c.io.err(`${c.ui.fail(words('gateway.noDockerHere', 'cli'))}\n`);
  for (const g of list) {
    const { commands, note } = gatewayDockerCommands(action, { ...p, ...ownNames(g) });
    c.io.out(`  ${c.ui.white(g.label)}\n${commands.map((l) => `    ${l}`).join('\n')}\n${note ? `  ${c.ui.grey(note)}\n` : ''}`);
  }
  return 1;
}
const ownNames = (g: GatewayView) => ({ name: g.container?.name ?? DEFAULT_NAME, volume: g.container?.volume ?? DEFAULT_VOLUME });
/** The commands' values for logs, start, stop and update: the container, its volume, and (update) what install saved. */
function manageParams(c: GatewayCtx, action: GatewayManageAction): GatewayDockerParams {
  const name = containerName(c);
  if (action === 'logs') return { name, tail: str(c.f.tail) ?? '100', follow: c.f.follow === true };
  if (action !== 'update') return { name };
  const s = current(c);
  return s ? { name: s.name, volume: s.volume, ref: s.ref, run: s.again ?? runArgs(s) } : { name, volume: str(c.f.volume) ?? DEFAULT_VOLUME };
}

/** The container's state (running, exited…) and image, or null when there is none. */
async function inspect(c: GatewayCtx, name: string): Promise<{ state: string; image: string } | null> {
  const r = await c.docker(['container', 'inspect', '--format', '{{.State.Status}}|{{.Config.Image}}', name]);
  if (r.code === 127) throw new NoDockerError();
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

/** --port, checked with the one rule (spec gatewayPortOf): the port on the gateway's machine, or undefined for the default. */
function portFlag(c: GatewayCtx): number | undefined {
  const v = c.f.port;
  if (v === undefined) return undefined;
  const p = gatewayPortOf(v === true ? '' : v);
  if (typeof p === 'string') throw new UsageError(`--port: ${p}`);
  return p;
}

/** What add and install share: the server's rule, the images it offers, the image and the sandbox chosen, the port. */
interface AddChoice { api: AgentKubeApp; before: GatewayStatus; image: Offer; sandbox: boolean; port?: number }

/** The steps add and install share, in order: the port and flags checked, the server's rule (Deploy write, as the console
 *  fades Add a gateway / Re-pair: a person who may not is refused before any question, and nothing runs), then the image
 *  and, for dev, the seccomp sandbox. `right` picks the rule; `header` prints the title and the image step's heading. */
async function chooseImage(c: GatewayCtx, right: (st: GatewayStatus) => GatewayAllowed | undefined, header: () => void, quiet = false, cloud = false): Promise<AddChoice | number> {
  const { io, ui, f } = c;
  const port = portFlag(c);
  const api = c.api();
  const before = await gatewayStatus(api);
  const may = right(before);
  if (may && !may.allowed) { io.err(`${ui.fail(may.title)}\n`); return 1; }
  const offer = offerOf(before);
  if (str(f.image) !== undefined && !imageOf(offer.images, str(f.image))) throw new UsageError(`--image is ${offer.images.map((i) => i.id).join(', ')}`);
  if (f.sandbox === true && f['no-sandbox'] === true) throw new UsageError('--sandbox or --no-sandbox, not both');
  const sandboxFlagFor = (i: Offer) => { if (i.sandbox !== 'choice' && (f.sandbox === true || f['no-sandbox'] === true)) throw new UsageError(`--sandbox and --no-sandbox are for the ${offer.images.filter((x) => x.sandbox === 'choice').map((x) => x.id).join(', ')} image`); };
  // a usage mistake is said before anything runs (the image is known from --image)
  if (str(f.image) !== undefined) sandboxFlagFor(imageOf(offer.images, str(f.image))!);

  header();
  // add --json asks nothing (its output is the answer alone): the default image, and dev sealed, unless the options say otherwise
  const json = quiet;
  let image = str(f.image) !== undefined ? imageOf(offer.images, str(f.image)) : json ? offer.images.find((i) => i.id === offer.def) : undefined;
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
  // TP11: a cloud target takes no seccomp profile, so there is no sandbox question (its note says what it gets)
  let sandbox = cloud ? false : image.sandbox === 'always' ? true : image.sandbox === 'none' ? false : f['no-sandbox'] === true ? false : f.sandbox === true ? true : undefined;
  // a choice, not a go-ahead: asked even with --yes
  if (sandbox === undefined) sandbox = json ? true : await confirm(c, 'Seccomp sandbox?', { default: true, loose: true, always: true });
  return { api, before, image, sandbox, ...(port !== undefined ? { port } : {}) };
}

/** The pairing route refused or unavailable: what is missing, and where the console pairs. */
function manualPair(c: GatewayCtx, why: string): number {
  c.io.err(`  ${c.ui.fail(why)}\n  Open Settings › Execution & Gateway to pair: ${c.ui.blue(settingsPage(c.base))}\n`);
  return 1;
}
const NOT_AVAILABLE = "Pairing a gateway isn't available for this account (GET /api/connector says it's off for this organization or plan).";

/** A one-time pairing code and the server's command, through the console's route (POST /api/connector/pairing): what add
 *  prints and install runs. A refusal other than signed out is the manual line (exit 1). */
async function pairOnce(c: GatewayCtx, ch: AddChoice, params: Omit<GatewayPairParams, 'image' | 'sandbox' | 'port'>): Promise<GatewayPairing | number> {
  // TP11: a cloud target takes no seccomp choice (the server refuses Docker-only fields there)
  const cloud = params.target !== undefined && params.target !== 'docker';
  try {
    return await addGateway(ch.api, {
      image: ch.image.id, ...(ch.image.sandbox === 'choice' && !cloud ? { sandbox: ch.sandbox } : {}), ...params, ...(ch.port !== undefined ? { port: ch.port } : {}),
    });
  } catch (e) {
    if (e instanceof ApiError && e.status !== 401) return manualPair(c, `The pairing code wasn't issued (POST /api/connector/pairing: ${e.status} ${e.message}).`);
    // TP11: an older server answered Docker's command for a cloud target (the SDK's refusal, the same words)
    if (cloud && e instanceof Error && e.message === words('install.olderServer', 'console', { target: words(`install.target.${params.target as CloudTarget}`, 'console') })) return manualPair(c, e.message);
    throw e;
  }
}

// ---- add: the console's "Add a gateway" (the code and the command, for the gateway's machine; no Docker here) --------

async function add(c: GatewayCtx): Promise<number> {
  const { io, ui, f } = c;
  const json = f.json === true;
  if (f.via !== undefined) return addVia(c);
  for (const k of ['image-tag', 'network'] as const) if (f[k] !== undefined) throw new UsageError(`--${k} is for aka gateway install (Docker on this machine)`);
  // TP11: where it runs (the console's Where): docker (default), aci or cloudrun, checked with the server's rule
  const target = f.target === undefined ? 'docker' : installTargetOf(f.target === true ? '' : f.target, 'cli');
  if (typeof target !== 'string') throw new UsageError(target.error);
  const cloud = target !== 'docker';
  if (cloud) { for (const k of ['port', 'sandbox', 'no-sandbox'] as const) if (f[k] !== undefined) throw new UsageError(words('install.dockerOnly', 'cli', { field: k })); }
  else if (f.out !== undefined) throw new UsageError('--out is for --target aci or cloudrun');
  if (f.out === true) throw new UsageError('--out needs a folder: --out <dir>');
  // the console's Get a new code: the unused code this one is asked for in place of
  const previousCode = str(f['replace-code']);
  const step = (n: number, title: string) => { if (!json) io.out(`${ui.blue(`[${n}/2]`)} ${ui.white(title)}\n`); };
  // the console's Add a gateway is a new gateway: its rule is Pair's
  const ch = await chooseImage(c, (st) => st.can?.pair, () => {
    if (!json) io.out(`${ui.blue(`${SYM.brand} Gateway`)} ${ui.grey("· runs your agents' tools on the machine you choose, next to your data")}\n\n`);
    step(1, 'Image');
  }, json, cloud);
  if (typeof ch === 'number') return ch;
  if (!json) io.out(`  ${ui.ok(`${ch.image.label}${cloud ? ` · ${words(`install.target.${target}`, 'cli')}` : ch.image.sandbox === 'none' ? '' : ch.sandbox ? ' · seccomp sandbox' : ' · no seccomp sandbox'}`)}\n`);
  if (cloud) return addCloud(c, ch, target, json, previousCode);
  step(2, 'Pair');
  if (!ch.before.available) return manualPair(c, NOT_AVAILABLE);
  // where the gateway runs is another machine: no hostname, profile file or local image from here (the server's text fills
  // the machine's own name and saves the profile there)
  const s: GatewaySettings = { name: str(f.name) ?? DEFAULT_NAME, volume: str(f.volume) ?? DEFAULT_VOLUME, image: ch.image.id, ref: ch.image.ref, url: gatewayUrl(c.base), sandbox: ch.sandbox, ...(ch.port !== undefined ? { port: ch.port } : {}) };
  // TP39: names only when typed; else the server picks ones no other gateway of the organization uses
  const pairing = await pairOnce(c, ch, { url: s.url, ...(str(f.name) ? { name: s.name } : {}), ...(str(f.volume) ? { volume: s.volume } : {}), ...(previousCode ? { previousCode } : {}) });
  if (typeof pairing === 'number') return pairing;
  const command = addCommand(pairing, s);
  if (json) { io.out(jsonText({ ...pairing, command }, io)); return 0; }
  io.out(`  ${ui.ok('One-time pairing code issued')}\n\n  ${words('gateway.addRunThis', 'cli')}\n\n${command.split('\n').map((l) => `    ${l}`).join('\n')}\n\n`);
  const port = pairing.install?.port ?? ch.port ?? APP_PREVIEW_PORT;
  for (const n of pairing.notes ?? []) io.out(`  ${ui.grey(n)}\n`);
  io.out(`  ${ui.grey(`${words('gateway.portLabel', 'cli')}: ${port} · app previews at ${appPreviewLocalUrl(port)}`)}\n  ${ui.grey('Then check it is online:')} ${ui.blue('aka gateway status')}\n`);
  return 0;
}

/** `aka gateway add --via <provider> --repo <owner/repo> [--branch <b>] [--folder <dir>] --env <env>,…|all
 *  [--target docker|aci|cloudrun] [--name <gateway>] [--no-change] [--json]`: the console's Add a gateway through a
 *  provider, on the same route and body (POST /api/connector/pairing with `target`, `via` and `alm`, the SDK's addGateway).
 *  The server opens the change (a pull request; `--no-change`: the files only) and answers the files, the one-time cloud
 *  setup, the checklist and, for an Owner or Admin, why the protection setup line is theirs to run. */
async function addVia(c: GatewayCtx): Promise<number> {
  const { io, ui, f } = c;
  const json = f.json === true;
  const via = str(f.via);
  const repo = str(f.repo);
  const envArg = str(f.env);
  if (!via || !repo || !envArg) throw new UsageError(`Usage: ${command('gateway add via')!.usage}`);
  for (const k of ['port', 'sandbox', 'no-sandbox', 'image-tag', 'network', 'volume', 'out', 'replace-code'] as const) if (f[k] !== undefined) throw new UsageError(`--${k} is not used with --via (the provider's pipeline installs the gateway)`);
  const target = f.target === undefined ? undefined : installTargetOf(f.target === true ? '' : f.target, 'cli');
  if (target !== undefined && typeof target !== 'string') throw new UsageError(target.error);
  const api = c.api();
  // `all`: every environment the organization defines (the console's list of environments to pick from)
  const environments = envArg === 'all'
    ? ((await environmentsView(api.client)).names ?? [])
    : [...new Set(envArg.split(',').map((e) => e.trim()).filter(Boolean))];
  if (!environments.length) throw new UsageError(`--env names one or more environments (or all). Usage: ${command('gateway add via')!.usage}`);
  const body: GatewayPairParams = {
    // the image the console preselects: the server's default (GET /api/connector install.default; dev when absent)
    image: (str(f.image) ?? (await gatewayStatus(api).then((s) => s.install?.default, () => undefined)) ?? 'dev') as GatewayPairImage, via,
    ...(target ? { target } : {}), ...(str(f.name) ? { name: str(f.name) } : {}),
    alm: { repo, ...(str(f.branch) ? { branch: str(f.branch) } : {}), ...(str(f.folder) ? { folder: str(f.folder) } : {}), environments, openChange: f['no-change'] !== true },
  };
  const a = await addGateway(api, body);
  if (json) { io.out(jsonText(a, io)); return 0; }
  const p = await providerOf(c, via);
  const change = p?.words.change ?? 'change';
  const pname = p?.name ?? via;
  io.out(`${ui.blue(`${SYM.brand} Add a gateway`)}${ui.grey(` · ${pname} · ${repo} · ${environments.join(', ')}`)}\n`);
  if (a.change) io.out(`  ${ui.ok(`${change} #${a.change.id}`)}  ${ui.blue(a.change.url)}\n  ${ui.grey(words('alm.pendingNote', 'cli', { change }))}\n`);
  else if (a.downloadWhy) io.out(`  ${ui.amber(a.downloadWhy)}\n`);
  if (a.files?.length) io.out(`  ${words('alm.filesLead', 'cli', { repo, change })}\n${a.files.map((x) => `    ${x.path}`).join('\n')}\n`);
  if (a.setupCommands?.length) io.out(`\n  ${ui.white(words('alm.setupOnce', 'cli'))} · ${words('alm.setupOnceNote', 'cli')}\n${a.setupCommands.map((l) => `    ${l}`).join('\n')}\n`);
  // the server's why (Owner, Admin only: the server decides), the console's words
  if (a.why) io.out(`  ${ui.grey(a.why)}\n`);
  // the server's commands, one per line with nothing around them (copyable)
  if (a.commands?.length) io.out(`\n${a.commands.map((l) => `    ${l}`).join('\n')}\n`);
  const vars = [...(a.variables ?? []), ...(a.secrets ?? [])];
  if (vars.length) io.out(`\n  ${ui.white(words('alm.onProvider', 'cli', { provider: pname }))}\n${vars.map((v) => `    ${v.name}${v.value ? `=${v.value}` : ''}${v.note ? `  ${ui.grey(v.note)}` : ''}`).join('\n')}\n`);
  if (a.deployId) io.out(`\n  ${ui.grey('Then:')} ${ui.blue(`aka gateway deploy <gateway> --env ${environments[0]}`)}\n`);
  return 0;
}

/** TP11: add for Azure Container Instances or Google Cloud Run: the server builds that target's commands with the code
 *  (POST /api/connector/pairing with `target`); printed, and with --out saved as the files the console downloads. */
async function addCloud(c: GatewayCtx, ch: AddChoice, target: CloudTarget, json: boolean, previousCode?: string): Promise<number> {
  const { io, ui, f } = c;
  if (!json) io.out(`${ui.blue('[2/2]')} ${ui.white('Pair')}\n`);
  if (!ch.before.available) return manualPair(c, NOT_AVAILABLE);
  const pairing = await pairOnce(c, ch, { target, url: gatewayUrl(c.base), name: str(f.name) ?? DEFAULT_NAME, volume: str(f.volume) ?? DEFAULT_VOLUME, ...(previousCode ? { previousCode } : {}) });
  if (typeof pairing === 'number') return pairing;
  const saved: string[] = [];
  const out = str(f.out);
  if (out) {
    const dir = path.resolve(out);
    // the folder is created owner-only; each script is owner-only even when a file of that name was there (writeFileSync's
    // mode applies only to a new file)
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const file of pairing.files ?? []) {
      const to = path.join(dir, path.basename(file.path));
      writeFileSync(to, file.content, { mode: 0o700 });
      chmodSync(to, 0o700);
      saved.push(to);
    }
  }
  if (json) { io.out(jsonText({ ...pairing, ...(saved.length ? { saved } : {}) }, io)); return 0; }
  // the code is not in the commands (they ask for it): shown once here, as the console's Pairing code row
  io.out(`  ${ui.ok('One-time pairing code issued')}\n  ${words('install.codeLine', 'cli', { code: pairing.code })}\n\n${cloudTargetText(pairing, 'cli').split('\n').map((l) => (l ? `  ${l}` : l)).join('\n')}\n`);
  if (saved.length) io.out(`\n${saved.map((s) => `  ${ui.ok(`Saved ${s}`)}`).join('\n')}\n`);
  io.out(`\n  ${ui.grey('Then check it is online:')} ${ui.blue('aka gateway status')}\n`);
  return 0;
}

/** The command add prints: the server's text when it sends one (as the console shows it: the profile saved first when
 *  sealed, the machine's own name), else the server's argv, else (an older server) the CLI's own docker run. */
export function addCommand(pairing: GatewayPairing, s: GatewaySettings): string {
  if (pairing.docker) return pairing.docker;
  const i = pairing.install;
  if (i) return [...(i.prepare && i.seccompFile ? [`${dockerLine(i.prepare)} > ${i.seccompFile}`] : []), dockerLine(i.args)].join('\n');
  return dockerLine(runArgs(s, pairing.code));
}

// ---- install (§18.1) --------------------------------------------------------------------------------------------------

async function install(c: GatewayCtx): Promise<number> {
  const { io, ui, f } = c;
  // TP11: install is Docker on this machine; a cloud target is aka gateway add --target
  for (const k of ['target', 'out', 'replace-code'] as const) if (f[k] !== undefined) throw new UsageError(`--${k} is for aka gateway add (install runs Docker on this machine)`);
  const step = (n: number, title: string) => io.out(`${ui.blue(`[${n}/4]`)} ${ui.white(title)}\n`);
  // 1. Image (the server's images, dev preselected) and, for dev, the seccomp sandbox when selected. S2-50: the choice comes
  // first, as the console's Pair options card asks it before anything else; Docker is checked next.
  const ch = await chooseImage(c, (st) => (st.connectors.length ? st.can?.repair : st.can?.pair), () => {
    io.out(`${ui.blue(`${SYM.brand} Gateway`)} ${ui.grey("· runs your agents' tools on this machine, next to your data")}\n\n`);
    step(1, 'Image');
  });
  if (typeof ch === 'number') return ch;
  const { before, image } = ch;
  let sandbox = ch.sandbox;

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
  if (!before.available) return manualPair(c, NOT_AVAILABLE);
  const s: GatewaySettings = {
    name, volume: str(f.volume) ?? DEFAULT_VOLUME, image: image.id, ref, ...(local ? { local: true } : {}),
    ...(str(f.network) ? { network: str(f.network) } : {}), url: gatewayUrl(c.base), hostname: safeHost(io.hostname ?? hostname()),
    ...(seccomp ? { seccomp } : {}), sandbox: !!sandbox, ...(ch.port !== undefined ? { port: ch.port } : {}),
  };
  // S2-46: installing again on this machine is a Re-pair of the gateway aka paired here before (still paired): it replaces
  // that one, so the plan's limit allows it (the console's Re-pair does the same for the paired gateway)
  const was = readSettings(c.gdir)?.connectorId;
  const replaces = was && before.connectors.some((x) => x.id === was) ? was : undefined;
  // the same request as aka gateway add, with this machine's name, its profile file and its own names
  const pairing = await pairOnce(c, { ...ch, sandbox: !!sandbox }, {
    // TP39: --name without --volume: the server picks the volume, so two gateways never share one
    url: s.url, hostname: s.hostname, name: s.name, ...(str(f.volume) || !str(f.name) ? { volume: s.volume } : {}),
    ...(s.network ? { network: s.network } : {}), ...(local ? { ref: local } : {}), ...(seccomp ? { seccompFile: seccomp } : {}), ...(replaces ? { replaces } : {}),
  });
  if (typeof pairing === 'number') return pairing;
  io.out(`  ${ui.ok('One-time pairing code issued')} ${ui.grey('(from your account, no copy and paste)')}\n`);

  // 4. Start: the server's command (an older server sends none: the CLI's own, as before).
  step(4, 'Start');
  const args = pairing.install?.args ?? runArgs(s, pairing.code);
  if (pairing.install) { s.again = pairing.install.again; s.volume = pairing.install.volume ?? s.volume; if (pairing.install.port) s.port = pairing.install.port; }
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
  const st = await gatewayStatus(api);
  // --json: the server's half only (nothing read from this machine, no Docker)
  if (c.f.json === true) { io.out(jsonText(st, io)); return 0; }
  const saved = current(c);
  // no --name and none installed by aka here: the paired gateway's own container, when there is one and its name is known
  const only = !str(c.f.name) && !saved && st.connectors.length === 1 ? st.connectors[0].container?.name : undefined;
  const name = only ?? containerName(c);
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
    deployLines(c, g as typeof g & GatewayRowDeployFields);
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
  if (!s) {
    // no Docker here either: the gateway runs elsewhere, so the commands for its machine
    if (noDocker(await c.docker(['version', '--format', '{{.Server.Version}}']))) return manageElsewhere(c, 'update');
    throw new UsageError(`No gateway installed by aka here${str(c.f.name) ? ` called ${str(c.f.name)}` : ''}. Run ${ui.blue('aka gateway install')}`);
  }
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
    io.out(`  ${line}\n`);
    // TP39: each gateway's own commands (its names and port); the same text once
    const all = dockerGateways(c, st.connectors).map((g) => ({ label: g.label, cmds: (g.images ?? st.images)?.[to] }));
    const each = all.filter((x, i) => x.cmds && all.findIndex((y) => y.cmds?.docker === x.cmds!.docker) === i);
    if (!each.length && st.images) each.push({ label: '', cmds: st.images[to] });
    for (const { label, cmds } of each) if (cmds) io.out(`${each.length > 1 ? `\n  ${ui.white(label)}` : ''}\n${cmds.docker.split('\n').map((l) => `    ${l}`).join('\n')}\n\n  ${ui.grey('Podman:')}\n${cmds.podman.split('\n').map((l) => `    ${l}`).join('\n')}\n`);
    io.out(`\n  ${ui.grey(`No gateway installed by aka here: run these where your gateway runs.`)}\n`);
    return 0;
  }
  if (s.image === to) { io.out(`  ${ui.grey(`${s.name} already runs the ${offer.label} image.`)}\n`); return 0; }
  if (s.local) throw new UsageError(`${s.name} runs a local image (${s.ref}). Install it again: aka gateway install --image ${to}`);
  io.out(`  ${line}\n`);
  if (!(await confirm(c, `Switch ${s.name} to ${offer.label}?`, { loose: true, no: 'Nothing changed.' }))) return 0;
  // Sealed as installed: standard always; dev as it was chosen (a gateway that was standard was sealed)
  const sandbox = offer.sandbox === 'always' ? true : offer.sandbox === 'none' ? false : s.sandbox !== false;
  const next: GatewaySettings = { ...s, image: to, ref: offer.ref, sandbox };
  delete next.again; delete next.seccomp;
  const profileArgs = ['run', '--rm', '--entrypoint', 'cat', offer.ref, st.install?.profile ?? SECCOMP_IN_IMAGE];
  io.out(`  ${ui.blue(SYM.tool)} Pulling ${offer.ref} …`);
  const p = await c.docker(['pull', offer.ref]);
  if (p.code !== 0) io.out('\n');
  if (noDocker(p)) {
    // no Docker here: the same steps as commands for the gateway's machine
    const file = path.join(c.gdir, 'seccomp.json');
    return dockerElsewhere(c, 'switch', { name: s.name, volume: s.volume, ref: offer.ref, ...(sandbox ? { prepare: { args: profileArgs, file } } : {}), run: runArgs(sandbox ? { ...next, seccomp: file } : next) });
  }
  await dockerOk(c, p, `Could not pull ${offer.ref}`);
  io.out(` ${ui.green(SYM.ok)}\n`);
  if (sandbox) {
    const prof = await c.docker(profileArgs);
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
async function secrets(c: GatewayCtx, rest: string[] = []): Promise<number> {
  const { io, ui } = c;
  if (rest.length || c.f['confirm-address']) return setSecret(c, rest);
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
      const a = k.address;
      if (a?.confirm) io.out(addressLines(ui, a).map((l) => `  ${l}\n`).join('') + `  ${ui.grey(words('gateway.secretAddress.how', 'cli', { name: k.name }))}\n`);
      else if (a?.several) io.out(`  ${ui.amber(words('gateway.secretBox.sentToSeveral', 'cli', { name: k.name }))}\n`);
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

/** The console's lines of an address that waits for a person: what happened, then the old and the new one. */
const addressLines = (ui: GatewayCtx['ui'], a: SecretAddress): string[] => [
  ui.amber(words(a.kept ? 'gateway.secretAddress.changed' : 'gateway.secretAddress.first', 'cli', { server: a.server })),
  ...(a.kept ? [ui.grey(words('gateway.secretAddress.old', 'cli', { address: a.kept })), ui.white(words('gateway.secretAddress.new', 'cli', { address: a.address }))] : [ui.white(words('gateway.secretAddress.only', 'cli', { address: a.address }))]),
];

/** `aka gateway secrets set <NAME>`: the console's Save to gateway. The value is typed hidden or piped on stdin, never an
 *  argument; it is locked on this machine (core setGatewaySecret) and never printed. With several gateways: --name, or a
 *  question. Never for an AI app: the MCP door refuses it. */
async function setSecret(c: GatewayCtx, rest: string[]): Promise<number> {
  const { io, ui, f } = c;
  // the words are never repeated: one of them may be a value typed by mistake
  if (rest[0] !== 'set' || rest.length !== 2) throw new UsageError(`Usage: ${usage('secrets')}`);
  if (c.door || !io.askHidden) { io.err(`${ui.fail(words('gateway.secretNotForApps', 'cli'))}\n`); return 1; }
  const name = rest[1];
  const bad = secretNameProblem(name);
  if (bad) throw new UsageError(bad);
  const no = (m: string) => { io.err(`${ui.fail(m)}\n`); return 1; };
  const r = await gatewaySecrets(c.api());
  if (r.status !== 200) return no(r.error ?? words('gateway.secretsUnavailable', 'cli'));
  const add = r.can?.addValue;
  if (add && !add.allowed) return no(add.title);
  if (!r.keys.some((k) => k.name === name)) return no(words('gateway.secretNotListed', 'cli', { name }));
  let at = r.keys.find((k) => k.name === name)?.address;
  // the console's Confirm address: the old and the new one, then the person's own yes (--yes does not answer it)
  while (f['confirm-address']) {
    if (at?.several) return no(words('gateway.secretBox.sentToSeveral', 'cli', { name }));
    if (!at?.confirm) return no(words('gateway.secretAddress.nothing', 'cli', { name }));
    if (io.interactive === false) return no(words('gateway.secretAddress.person', 'cli', { name }));
    if (f.json !== true) io.out(addressLines(ui, at).map((l) => `  ${l}\n`).join(''));
    if (!(await confirm(c, words('gateway.secretAddress.question', 'cli', { name, address: at.address }), { always: true, no: 'Nothing changed.' }))) return 1;
    let done;
    try { done = await setGatewaySecret(c.api(), { name, confirmAddress: at.address }); } catch (e) {
      // it changed meanwhile: said, then asked again with the address it has now
      if (!(e instanceof ApiError) || (e.body as { reason?: unknown } | null)?.reason !== 'address') throw e;
      const now = await gatewaySecrets(c.api()); const next = now.keys?.find((k) => k.name === name)?.address;
      if (now.status !== 200 || !next?.confirm || next.address === at.address) throw e;
      io.err(`${ui.fail(e.message)}\n`); at = next;
      // an extra press of the last yes is no answer to an address not shown yet
      await io.drain?.('early');
      continue;
    }
    io.out(f.json === true ? jsonText(done, io) : `  ${ui.green(SYM.agent)} ${done.message}\n`);
    return 0;
  }
  let gateway = str(f.name);
  const all = r.gateways ?? [];
  if (gateway === undefined && all.length > 1 && io.interactive !== false && f.json !== true) {
    io.out(`  ${ui.needs('Which gateway?')}\n${all.map((g, i) => `    ${ui.blue(String(i + 1))} ${secretGatewayName(g, all)}`).join('\n')}\n`);
    gateway = all[Number(((await io.ask(`  ${ui.blue(SYM.prompt)} `)) ?? '').trim()) - 1]?.id;
  }
  const g = secretGatewayOf(r, gateway, 'cli');
  if (typeof g === 'string') return no(g);
  if (io.interactive !== false && f.json !== true) io.out(`  ${ui.grey(`${words('gateway.secretBox.locked', 'cli')} ${words('gateway.secretBox.savesTo', 'cli', { gateway: g.label })}`)}\n`);
  const to = secretSentTo(at);
  if (to && io.interactive !== false && f.json !== true) io.out(`  ${ui.grey(words('gateway.secretBox.sentTo', 'cli', { address: to }))}\n`);
  const value = await io.askHidden(io.interactive === false ? '' : `  ${ui.needs(words('gateway.secretBox.label', 'cli', { name }))} `);
  if (!value) return no(secretValueProblem('')!);
  const saved = await setGatewaySecret(c.api(), { name, value, gateway: g.id, secrets: r });
  if (f.json === true) { io.out(jsonText(saved, io)); return 0; }
  io.out(`  ${ui.green(SYM.agent)} ${saved.message}\n`);
  if (saved.note) io.out(`  ${ui.amber(saved.note)}\n`);
  return 0;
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

// ---- TP14–TP18, R1–R9: `aka gateway deploy | deploys | update --via | rollback` ------------------------------------------
// Through the shared routes (POST /api/connector/:id/deploy, GET …/deploys, POST …/change). Who may start, the
// builder-is-not-the-deployer rule and the override are the server's; a refusal is its words (exit 1), a usage mistake
// exit 2. The provider's name and words come from GET /api/alm/providers, never hard-coded.
type WordKey = Parameters<typeof words>[0];

/** The provider a deploy or change went through, from the server's list (undefined: unknown, or the list can't be read). */
async function providerOf(c: GatewayCtx, id: string | undefined): Promise<AlmProviderInfo | undefined> {
  if (!id) return undefined;
  try { return (await almProviders(c.api())).providers.find((p) => p.id === id); } catch { return undefined; }
}

/** A deploy's state as the console's card says it (Waiting for approval in GitHub, Online, …), coloured. */
function deployStateText(ui: Ui, d: GatewayDeploy, providerName: string): string {
  const t = words(`deploy.status.${d.status}` as WordKey, 'cli', { provider: providerName });
  return d.status === 'online' ? ui.green(t) : d.status === 'failed' || d.status === 'refused' ? ui.red(t) : d.status === 'waiting_for_approval' ? ui.amber(t) : t;
}

/** TP14–TP18: a gateway row's deploy fields, as the console's row shows them (each only when the server sends it). */
function deployLines(c: GatewayCtx, g: { label: string; id: string } & GatewayRowDeployFields): void {
  const { io, ui } = c;
  if (g.updatedOutside?.version) io.out(`  ${ui.amber(`${words('change.updatedOutside', 'cli')} (${g.updatedOutside.version.replace(/^v/, '')})`)}\n`);
  const waiting = (g.pendingDeploys ?? []).length;
  if (waiting) io.out(`  ${ui.amber(words('deploy.pending', 'cli', { deploys: `${waiting} deploy${waiting === 1 ? '' : 's'}` }))}  ${ui.grey(`aka gateway deploys ${g.label}`)}\n`);
  if (g.deployMethod) {
    const via = g.deployMethod === 'alm' ? g.via : undefined;
    io.out(`  ${ui.grey(words('deploy.method', 'cli'))} ${g.deployMethod}${via ? ` (${via})` : ''}${g.deployMethod === 'alm' ? `  ${ui.grey('· update it with')} ${ui.blue(`aka gateway update ${g.label} --via ${via ?? '<provider>'}`)}` : ''}\n`);
  }
  const d = g.deployCan;
  if (d?.environment) {
    const why = d.canStart ? '' : d.reason ?? (d.refusal ? refusalText(d.refusal, { environment: d.environment }) : '');
    io.out(`  ${ui.grey(`${words('deploy.canStart', 'cli')}:`)} ${d.environment} ${d.canStart ? ui.green(SYM.ok) : ui.red('✗')}${why ? ` ${ui.grey(`(${why})`)}` : ''}\n`);
  }
}

/** A refusal code's words with the values known here; one that still needs a value this side doesn't know ({you},
 *  {permission}) falls back to "Deploy refused (<code>)". */
function refusalText(code: string, vars: Record<string, string>): string {
  const t = words(`deploy.refusal.${code}` as WordKey, 'cli', Object.fromEntries(Object.entries(vars).filter(([, v]) => v)));
  return /\{[A-Za-z_]+\}/.test(t) ? `${words('deploy.status.refused', 'cli')} (${code})` : t;
}

/** A refusal: the server's words (else the words for its code), and for the builder rule the override's hint. */
function refused(c: GatewayCtx, e: unknown, vars: Record<string, string>): number | undefined {
  const code = deployRefusalOf(e);
  if (!code || !(e instanceof ApiError)) return undefined;
  c.io.err(`${c.ui.fail(e.message || refusalText(code, vars))}\n`);
  if (code === 'builder_cannot_deploy') c.io.err(`  ${c.ui.grey(words('deploy.overrideHint', 'cli'))}\n`);
  return 1;
}

/** `aka gateway deploy <gateway> --env <env> [--via <provider>] [--to <version>] [--override --reason "<text>"] [--json]`. */
async function deployCommand(c: GatewayCtx, rest: string[]): Promise<number> {
  const { io, ui, f } = c;
  const [name, ...extra] = rest;
  const env = str(f.env);
  if (!name || extra.length || !env) throw new UsageError(`Usage: ${usage('deploy')}`);
  const reason = str(f.reason)?.trim();
  if (f.override === true && !reason) throw new UsageError(words('deploy.refusal.override_needs_reason', 'cli'));
  if (f.reason !== undefined && f.override !== true) throw new UsageError(`--reason goes with --override. Usage: ${usage('deploy')}`);
  const api = c.api();
  let d: StartedDeploy;
  try {
    d = await deployGateway(api, name, { env, ...(str(f.via) ? { via: str(f.via) } : {}), ...(str(f.to) ? { to: str(f.to) } : {}), ...(f.override === true ? { override: { reason: reason! } } : {}) });
  } catch (e) {
    const p = await providerOf(c, str(f.via));
    const code = refused(c, e, { environment: env, provider: p?.name ?? str(f.via) ?? '', id: p?.id ?? str(f.via) ?? '' });
    if (code !== undefined) return code;
    throw e;
  }
  if (c.f.json === true) { io.out(jsonText(d, io)); return d.status === 'failed' || d.status === 'refused' ? 1 : 0; }
  const p = await providerOf(c, d.via ?? str(f.via));
  const pname = p?.name ?? d.via ?? '';
  if (d.override) io.out(`${ui.amber(`! ${words('deploy.overrideDone', 'cli')}`)}\n`);
  io.out(`${ui.blue(`${SYM.brand} Deploy ${name} to ${d.environment}`)}${ui.grey([pname, d.to && `image ${d.to}`].filter(Boolean).map((x) => ` · ${x}`).join(''))}\n`);
  if (d.runId) io.out(`  ${ui.ok(`${p?.words.pipeline ?? 'Run'} started · run #${d.runId}`)}\n`);
  if (d.change) io.out(`  ${ui.grey(`${p?.words.change ?? 'Change'} ${d.change.id}: ${d.change.url}`)}\n`);
  io.out(`  ${d.status === 'failed' || d.status === 'refused' ? ui.red(SYM.fail) : ui.amber(SYM.agent)} ${deployStateText(ui, d, pname)}${d.error ? ui.grey(` · ${d.error}`) : ''}\n`);
  if (d.url) io.out(`  ${ui.blue(d.url)}\n`);
  // TP14: the lines the person runs (in order), as the console shows them: the by-hand note for the secret or the
  // run (never a run line on a protected environment, the server's rule), and for an Owner or Admin why the protection
  // setup line is theirs to run
  if (d.commands?.length) {
    if (!d.why || d.commands.length > 1) io.out(`  ${words('deploy.byHandNote', 'cli', { environment: d.environment, provider: pname })}\n`);
    if (d.why) io.out(`  ${ui.grey(d.why)}\n`);
    io.out(`${d.commands.map((l) => `    ${l}`).join('\n')}\n`);
  }
  if (d.status !== 'failed' && d.status !== 'refused' && d.status !== 'online') io.out(`  ${ui.grey(words('deploy.onlineHint', 'cli'))}\n`);
  return d.status === 'failed' || d.status === 'refused' ? 1 : 0;
}

/** `--watch`: follow one deploy until it is online, failed or refused, a line each time its state changes (exit 1 when it
 *  did not come online). */
async function watchDeploy(c: GatewayCtx, name: string, first: GatewayDeploy): Promise<number> {
  const { io, ui } = c;
  const names = new Map<string, string>();
  const pname = async (v?: string) => { if (!v) return ''; if (!names.has(v)) names.set(v, (await providerOf(c, v))?.name ?? v); return names.get(v)!; };
  const until = Date.now() + (c.io.waitMs ?? 3_600_000);
  let d = first; let last = '';
  for (;;) {
    if (d.status !== last) { last = d.status; io.out(c.f.json === true ? jsonText(d, io) : `  ${d.environment} · ${deployStateText(ui, d, await pname(d.via))}${d.url ? `  ${ui.blue(d.url)}` : ''}${d.error ? ui.grey(` · ${d.error}`) : ''}\n`); }
    if (deployFinished(d)) return d.status === 'online' ? 0 : 1;
    if (Date.now() >= until) return 1;
    await c.sleep(5000);
    d = await gatewayDeploy(c.api(), name, d.id);
  }
}

/** `aka gateway deploys <gateway> [<deployId>] [--watch] [--json]`: newest first, or one deploy; --watch follows it (the
 *  newest without an id). */
async function deploysCommand(c: GatewayCtx, rest: string[]): Promise<number> {
  const { io, ui } = c;
  const [name, deployId, ...extra] = rest;
  if (!name || extra.length) throw new UsageError(`Usage: ${usage('deploys')}`);
  if (deployId) {
    const d = await gatewayDeploy(c.api(), name, deployId);
    if (c.f.watch === true) return await watchDeploy(c, name, d);
    if (c.f.json === true) { io.out(jsonText(d, io)); return 0; }
    const p = await providerOf(c, d.via);
    io.out(`${ui.blue(`${SYM.brand} Deploy ${d.id}`)}${ui.grey(` · ${name} · ${d.environment}`)}\n  ${deployStateText(ui, d, p?.name ?? d.via ?? '')}${d.url ? `  ${ui.blue(d.url)}` : ''}\n`);
    io.out(`  ${ui.grey([`by ${d.requestedBy}`, d.startedAt, d.runId && `run #${d.runId}`, d.to && `image ${d.to}`, d.override && `override by ${d.override.by}: ${d.override.reason}`, d.error].filter(Boolean).join(' · '))}\n`);
    return 0;
  }
  const list = await gatewayDeploys(c.api(), name);
  if (c.f.watch === true && list[0]) return await watchDeploy(c, name, list[0]);
  if (c.f.json === true) { io.out(jsonText({ deploys: list }, io)); return 0; }
  if (!list.length) { io.out(`  ${ui.grey(words('deploy.none', 'cli', { gateway: name }))}\n`); return 0; }
  const names = new Map<string, string>();
  for (const v of new Set(list.map((d) => d.via).filter((x): x is string => !!x))) names.set(v, (await providerOf(c, v))?.name ?? v);
  const { table } = await import('../ui/layout.js');
  io.out(`${table(ui, [{ head: 'ENVIRONMENT', style: ui.white }, { head: 'STATE' }, { head: 'STARTED', style: ui.grey }, { head: 'BY' }, { head: 'RUN', style: ui.grey }, { head: 'NOTE', style: ui.grey }],
    list.map((d) => [d.environment, deployStateText(ui, d, names.get(d.via ?? '') ?? d.via ?? ''), d.startedAt.replace('T', ' ').replace(/(:\d\d)(\.\d+)?Z$/, '$1'), d.requestedBy,
      d.runId ? `#${d.runId}` : '—', [d.override && `override by ${d.override.by}: ${d.override.reason}`, d.refusal && refusalText(d.refusal, { environment: d.environment }), d.error].filter(Boolean).join(' · ')])).join('\n')}\n`);
  return 0;
}

/** `aka gateway update <gateway> --via <provider> [--to <version>]` and `aka gateway rollback <gateway>`: the change the way
 *  the gateway was deployed (a provider's change, else the commands to run), U1's role rule the server's. */
async function changeCommand(c: GatewayCtx, action: 'update' | 'rollback', rest: string[]): Promise<number> {
  const { io, ui, f } = c;
  const [name, ...extra] = rest;
  const via = str(f.via);
  if (!name || extra.length || (action === 'update' && !via) || (action === 'rollback' && f.to !== undefined)) throw new UsageError(`Usage: ${command(action === 'update' ? 'gateway update via' : 'gateway rollback')!.usage}`);
  const env = str(f.env);
  let a: Awaited<ReturnType<typeof updateGateway>>;
  try {
    const o = { ...(via ? { via } : {}), ...(env ? { environment: env } : {}) };
    a = action === 'update' ? await updateGateway(c.api(), name, { ...o, ...(str(f.to) ? { to: str(f.to) } : {}) }) : await rollbackGateway(c.api(), name, o);
  } catch (e) {
    const code = refused(c, e, { environment: env ?? '', provider: via ?? '', id: via ?? '' });
    if (code !== undefined) return code;
    throw e;
  }
  if (c.f.json === true) { io.out(jsonText(a, io)); return 0; }
  const p = await providerOf(c, via ?? a.deploy?.via);
  if (a.change) {
    io.out(`  ${ui.ok(action === 'update'
      ? words('change.openedUpdate', 'cli', { change: p?.words.change ?? 'change', gateway: name, version: str(f.to) ?? 'the latest' })
      : `${words('change.rollback', 'cli')} · ${name}: ${p?.words.change ?? 'change'} ${a.change.id}`)}\n  ${ui.blue(a.change.url)}\n`);
  }
  if (a.commands?.length) io.out(`  ${words('install.how.commands', 'cli')}:\n${a.commands.map((l) => `    ${l}`).join('\n')}\n`);
  if (a.deploy) io.out(`  ${ui.amber(SYM.agent)} ${deployStateText(ui, a.deploy, p?.name ?? a.deploy.via ?? '')}${a.deploy.url ? `  ${ui.blue(a.deploy.url)}` : ''}\n`);
  return 0;
}
