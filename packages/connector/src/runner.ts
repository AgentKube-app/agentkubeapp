// The tool runner: the customer's tool files (tools/<name>/TOOL.md, shipped from their own repository) and, for example
// workspaces, the Northwind demo tools with their in-memory data. It serves only CONNECTOR_OPERATIONS.
// The runtime's code is imported by deep source path, so only these three files of the runtime enter the bundle.
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseToolFile, type ToolFile } from '@agentkubeapp/tools/toolfile';
import { runTool, shellQuote, STOPPED, type RunContext } from '@agentkubeapp/tools/run';
import { keepErrorEnd } from '@agentkubeapp/tools/error-text';
import { MemoryDemo } from '@agentkubeapp/tools/demo/data';
import { isConnectorOperation, isShippableToolPath, LIMITS, projectToolPath, WIRE_VERSION, type ConnectorOperation, type HelloResult, type PollRequest, type SandboxConfig, type ToolsResponse } from './wire.js';
import { isPackageHash, libraryEnv, PackageStore, writable } from './packages.js';
import { allowList, type Allow } from './proxy.js';
import type { SandboxManager } from './sandbox.js';
import { checkSandboxConfig, loadSandboxConfig, saveSandboxConfig } from './sandbox-config.js';
import type { ScheduleClock } from './schedules.js';
import { readDotEnv } from './store.js';
import { withOldSettingNames } from '@agentkubeapp/spec';
import { readPage, type WebDeps } from './web.js';
import { checkSession, SessionStore, type FileRef } from './files.js';
import { VERSION } from './version.js';
import { envSources, inventory, type SecretSource } from './inventory.js';

/** The Northwind demo tools, put in by the bundle (scripts/bundle.mjs); from the tools package's folder when run from source. */
declare const __AKC_DEMO_TOOLS__: Record<string, string> | undefined;

async function demoSources(): Promise<Record<string, string>> {
  if (typeof __AKC_DEMO_TOOLS__ !== 'undefined') return __AKC_DEMO_TOOLS__;
  const dir = fileURLToPath(new URL('../../tools/demo/tools/', import.meta.url));
  const out: Record<string, string> = {};
  for (const d of (await fs.readdir(dir).catch(() => [] as string[])).sort()) {
    try { out[d] = await fs.readFile(path.join(dir, d, 'TOOL.md'), 'utf8'); } catch { /* not a tool */ }
  }
  return out;
}

export interface RunnerOptions {
  dataDir: string;
  /** The environment the tools read ${VAR} from, before /data/.env. Default process.env. */
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  log?: (m: string) => void;
  /** read_page (web.read): host resolution and the page renderer (Chromium in the image); tests stub them. */
  resolve?: WebDeps['resolve'];
  /** What this connector can run (D3), reported in meta.hello. */
  capabilities?: import('./wire.js').Capabilities;
  render?: WebDeps['render'];
  /** Item 6a: the conversation sandbox command tools run in (Linux, the image). None: they run directly, as before. */
  sandbox?: SandboxManager | null;
  /** Scheduled runs: the gateway clock schedules.sync feeds, reported in meta.hello. */
  schedules?: ScheduleClock | null;
  /** Keys and secrets: where secrets.inventory looks for values. Default: the environment, then /data/.env. */
  secretSources?: SecretSource[];
}

/** The runtime's answer for a run whose package set this gateway has not installed (packages/gateway/src/tools/packages.ts). */
export const PACKAGES_NOT_INSTALLED = "This tool's packages are not installed yet; the owner must run it once.";
/** A session id for runs that come without one (older AgentKubeApp, mcp.run): they get a sandbox and folder of their own. */
export const NO_SESSION = '_nosession';

const VAR = /\$\{([A-Za-z0-9_]+)\}/g;

/** How much of a failed command's standard error the answer keeps: the end, where a traceback names the exception (r5a F-D 4). */
export const ERROR_TAIL_CHARS = 1500;
/** The file a command tool's standard error goes to while it runs (the runner reads its end when the tool fails). */
const STDERR_ENV = 'AGENTKUBEAPP_STDERR_FILE';

/** A command tool's command line in a subshell whose standard error goes to $AGENTKUBEAPP_STDERR_FILE and whose exit code goes
 *  to the same name + ".code", so a failure can report the END of its error output and its exit code (the runtime's command
 *  runner keeps only the first 500 characters). The command itself, its arguments and standard input are unchanged. */
export function captureStderr(command: string): string {
  return `( ${command}\n) 2>"$${STDERR_ENV}"; __akc_rc=$?; printf '%s' "$__akc_rc" > "$${STDERR_ENV}.code"; exit $__akc_rc`;
}

/** The last `n` characters of a text, marked with … when cut. */
export const tailOf = (text: string, n = ERROR_TAIL_CHARS) => (text.length > n ? `…${text.slice(-n)}` : text);

/** A failed tool's error, with the command's exit code when it ran (for the run log line). */
export class ToolError extends Error {
  constructor(message: string, readonly exitCode?: number) { super(message); }
}

/** The secret names a tool reads: ${VAR} in its http request or command, and a sql tool's connection variable. */
export function secretNames(t: ToolFile): string[] {
  const names = new Set<string>();
  const scan = (s: string | undefined) => { for (const m of (s ?? '').matchAll(VAR)) names.add(m[1]); };
  if (t.kind === 'sql') names.add(t.connection ?? 'DATA_DATABASE_URL');
  if (t.http) { scan(t.http.url); scan(t.http.body); for (const v of Object.values(t.http.headers ?? {})) scan(v); }
  scan(t.command);
  return [...names].sort();
}

/** Where a project's copies of tools are kept, inside tools/ (no tool can be named so): _projects/<slug>/<name>/. */
const PROJECT_COPIES = '_projects';
/** `tools.run` named a project whose copy of the tool this gateway does not have (yet): never the organization's. */
export const projectCopyMissing = (name: string, project: string) =>
  `This gateway does not have project ${project}'s version of ${name} yet (its tools are updating). Try again in a minute; it never runs the organization's version instead.`;

export class Runner {
  private own = new Map<string, ToolFile>();
  /** Each project's own copies of tools (the bundle's projects/<slug>/tools/), by project, then tool name. */
  private copies = new Map<string, Map<string, ToolFile>>();
  private demoTools = new Map<string, ToolFile>();
  private memory: MemoryDemo | null = null;
  /** Tool runs in progress for each session, so work.cancel can end them. */
  private running = new Map<string, Set<AbortController>>();
  demo = false;
  /** The sessions' files: <data>/sessions/<session>/. */
  readonly sessions: SessionStore;
  /** Item 6a: tool packages, in <data>/tools/<hash>/. */
  readonly packages: PackageStore;
  /** Item 6a: the sandbox settings (sandbox.config), read once and kept current. */
  sandboxConfig: SandboxConfig;

  constructor(private o: RunnerOptions) {
    this.sessions = new SessionStore(o.dataDir, (m) => this.log(m));
    this.sandboxConfig = loadSandboxConfig(o.dataDir);
    this.packages = new PackageStore({ root: path.join(o.dataDir, 'tools'), env: o.env, fetchImpl: o.fetchImpl, log: (m) => this.log(m), ...(o.sandbox ? { exec: o.sandbox.installExec() } : {}) });
    // Runs as the tools user share the conversation's folder through its group.
    if (o.sandbox) void o.sandbox.ready.then(() => { if (o.sandbox!.separateUser) { this.sessions.shared = true; process.umask(0o007); } }, () => undefined);
  }

  get toolsDir(): string { return path.join(this.o.dataDir, 'tools'); }
  private log(m: string) { this.o.log?.(m); }

  /** The environment for one run: the container's own, then /data/.env for anything it does not set. */
  env(): Record<string, string | undefined> {
    return { ...readDotEnv(path.join(this.o.dataDir, '.env')), ...(this.o.env ?? process.env) };
  }

  /** Every tool this connector serves; the customer's own win over a demo tool of the same name. */
  list(): ToolFile[] {
    const all = new Map(this.demo ? this.demoTools : []);
    for (const [n, t] of this.own) all.set(n, t);
    return [...all.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  private isDemo(t: ToolFile): boolean { return this.demo && !this.own.has(t.name) && this.demoTools.get(t.name) === t; }

  /** Re-read tools/ in the data folder. */
  async load(): Promise<void> {
    this.own = await parseDir(this.toolsDir, (m) => this.log(m));
    const copies = new Map<string, Map<string, ToolFile>>();
    const root = path.join(this.toolsDir, PROJECT_COPIES);
    for (const p of (await fs.readdir(root).catch(() => [] as string[])).sort()) {
      if (!PROJECT_SLUG.test(p)) continue;
      const tools = await parseDir(path.join(root, p), (m) => this.log(`${PROJECT_COPIES}/${p}/${m}`));
      if (tools.size) copies.set(p, tools);
    }
    this.copies = copies;
  }

  /** The folder of a tool's files: project `project`'s copy (tools.run toolProject), else the organization's. */
  private toolDirOf(name: string, project?: string): string {
    return project ? path.join(this.toolsDir, PROJECT_COPIES, project, name) : path.join(this.toolsDir, name);
  }

  async setDemo(on: boolean): Promise<void> {
    this.demo = on;
    if (on && !this.demoTools.size) {
      for (const [d, src] of Object.entries(await demoSources())) {
        const { tool } = parseToolFile(src, d);
        if (tool) this.demoTools.set(tool.name, tool);
      }
    }
    if (on && !this.memory) this.memory = new MemoryDemo();
  }

  /** Replace tools/ with a bundle from AgentKubeApp: only tools/<name>/<file> paths, within the size limits, or nothing. */
  async install(bundle: Pick<ToolsResponse, 'version' | 'files'>): Promise<void> {
    if (!bundle || !Array.isArray(bundle.files)) throw new Error('malformed tools bundle');
    let total = 0;
    for (const f of bundle.files) {
      if (!f || typeof f.path !== 'string' || typeof f.content !== 'string' || !isShippableToolPath(f.path)) throw new Error(`refused tools bundle: path not allowed: ${String(f?.path).slice(0, 120)}`);
      const n = Buffer.byteLength(f.content);
      if (n > LIMITS.maxToolFileBytes) throw new Error(`refused tools bundle: ${f.path} is too large`);
      total += n;
    }
    if (total > LIMITS.maxToolBundleBytes) throw new Error('refused tools bundle: too large');
    const next = `${this.toolsDir}.next`; const old = `${this.toolsDir}.old`;
    await fs.rm(next, { recursive: true, force: true });
    await fs.mkdir(next, { recursive: true, mode: 0o700 });
    for (const f of bundle.files) {
      // A project's copy goes to _projects/<slug>/<name>/<file>; the organization's to <name>/<file>
      const copy = projectToolPath(f.path);
      const dest = copy ? path.join(next, PROJECT_COPIES, copy.project, copy.name, copy.file) : path.join(next, f.path.slice('tools/'.length));
      await fs.mkdir(path.dirname(dest), { recursive: true, mode: 0o700 });
      // Tool files are the owner's only; helper scripts a command tool calls stay executable for that owner.
      await fs.writeFile(dest, f.content, { mode: f.path.endsWith('.md') ? 0o600 : 0o700 });
    }
    await fs.rm(old, { recursive: true, force: true });
    // Installed package sets (item 6a, <data>/tools/<hash>/) are not part of the bundle: they move to the new folder.
    for (const e of await fs.readdir(this.toolsDir).catch(() => [] as string[])) {
      if (!isPackageHash(e) || await fs.lstat(path.join(next, e)).then(() => true, () => false)) continue;
      const from = path.join(this.toolsDir, e);
      await fs.chmod(from, 0o755).catch(() => undefined);
      await fs.rename(from, path.join(next, e)).catch(() => undefined);
      await fs.chmod(path.join(next, e), 0o555).catch(() => undefined);
    }
    const mode = await fs.stat(this.toolsDir).then((st) => st.mode & 0o777, () => 0o700);
    await fs.chmod(next, mode | 0o700).catch(() => undefined);
    await fs.rename(this.toolsDir, old).catch(() => undefined);
    await fs.rename(next, this.toolsDir);
    await writable(old);
    await fs.rm(old, { recursive: true, force: true });
    await this.load();
  }

  /** Names and whether this machine has a value for each. Never the values. */
  secrets(tools: ToolFile[] = this.list()): Array<{ name: string; present: boolean }> {
    const env = this.env(); const names = new Set<string>();
    for (const t of tools) if (!this.isDemo(t)) for (const n of secretNames(t)) names.add(n);
    return [...names].sort().map((name) => ({ name, present: !!env[name] }));
  }

  /** What each poll reports: names, descriptions and secret names only. */
  summary(): NonNullable<PollRequest['tools']> {
    return this.list().map((t) => ({ name: t.name, description: t.description, secrets: this.secrets([t]) }));
  }

  hello(): HelloResult {
    return {
      version: VERSION, wire: WIRE_VERSION, tools: this.list().length, demo: this.demo, ...(this.o.capabilities ? { capabilities: this.o.capabilities } : {}),
      sandbox: { ...this.sandboxConfig }, isolation: this.o.sandbox?.isolation ?? 'weak',
      ...(this.o.schedules ? { schedules: this.o.schedules.summary() } : {}),
    };
  }

  /** sandbox.config: checks, stores and applies the settings; answers them. */
  async setSandboxConfig(args: unknown): Promise<{ config: SandboxConfig }> {
    const cfg = checkSandboxConfig(args, this.sandboxConfig);
    await saveSandboxConfig(this.o.dataDir, cfg);
    this.sandboxConfig = cfg;
    this.log(`sandbox settings: budget ${cfg.budgetPct}%, idle ${cfg.idleMinutes} min, ${cfg.callMemoryMb} MB and ${cfg.callSeconds} s a call`);
    return { config: cfg };
  }

  /** tools.run / mcp.run. With `session`: the tool reads the session's files from AGENTKUBEAPP_SESSION_DIR, works in
   *  AGENTKUBEAPP_WORK_DIR (<session>/<folder>, "files" by default, where the conversation's files are reachable by name), writes
   *  what it makes to AGENTKUBEAPP_OUT_DIR or the top of the work folder, and the answer is { result, files } with those files
   *  kept as numbered drafts; work.cancel ends it. Without: exactly as before. Each run logs one line: the tool, how long,
   *  whether it worked and how many files it made; never its arguments. */
  private async run(name: unknown, args: unknown, session?: unknown, folder?: unknown, net: NetArgs = {}, agent?: unknown, project?: unknown, toolProject?: unknown): Promise<unknown> {
    const started = Date.now();
    let ok = false; let made = 0; let exitCode: number | undefined;
    let work: string | undefined;
    try {
      const n = { ...this.checkNet(net), ...this.checkCopy(name, toolProject) };
      if (session === undefined || session === null) {
        // Without a session (older AgentKubeApp, mcp.run): directly as before, or, sandboxed, in a folder of its own.
        if (!this.o.sandbox) { const r = await this.runTool(name, args, {}, undefined, n); ok = true; return r; }
        const own = await this.sessions.open(NO_SESSION);
        const r = await this.runTool(name, args, { extraEnv: {} }, path.join(own, '.tmp'), { ...n, session: NO_SESSION, sessionDir: own, cwd: own });
        ok = true; return r;
      }
      const s = checkSession(session);
      const dir = await this.sessions.open(s);
      work = await this.sessions.workDir(s, folder);
      const out = await this.sessions.outDir(s);
      const ac = new AbortController();
      let set = this.running.get(s); if (!set) { set = new Set(); this.running.set(s, set); }
      set.add(ac);
      let result: unknown;
      try {
        // FX-RT (problem 15): the agent's state folder, kept across its conversations (counters, ledgers).
        const state = await this.stateDir(agent, project);
        // FX-RT (FX-BLD note, problem 16): the tool's own helper files (tools/<name>/render.py), as installed now, in
        // AGENTKUBEAPP_TOOL_DIR for this run, so a tool can call them by that path from its work folder.
        const toolDir = await this.toolFiles(name, work, n.copyOf);
        result = await this.runTool(name, args, { signal: ac.signal, extraEnv: withOldSettingNames({ AGENTKUBEAPP_SESSION_DIR: dir, AGENTKUBEAPP_WORK_DIR: work, AGENTKUBEAPP_OUT_DIR: out, ...(state ? { AGENTKUBEAPP_STATE_DIR: state } : {}), ...(toolDir ? { AGENTKUBEAPP_TOOL_DIR: toolDir } : {}) }) }, path.join(work, '.tmp'), { ...n, session: s, sessionDir: dir, cwd: work, ...(state ? { stateDir: state } : {}) });
      } catch (e) {
        // A stopped or failed run leaves no drafts.
        await fs.rm(out, { recursive: true, force: true });
        throw e;
      } finally {
        set.delete(ac); if (!set.size && this.running.get(s) === set) this.running.delete(s);
      }
      await this.sessions.collect(work, out);
      const files: FileRef[] = await this.sessions.adopt(s, out);
      await this.sessions.link(s, work);
      ok = true; made = files.length;
      return { result, files };
    } catch (e) {
      if (e instanceof ToolError) exitCode = e.exitCode;
      throw e;
    } finally {
      // Temporary files under the work folder's .tmp/ (blocks and tools may use it) never outlive the run (r5a F-D 3).
      if (work) await fs.rm(path.join(work, '.tmp'), { recursive: true, force: true }).catch(() => undefined);
      this.log(`tool ${typeof name === 'string' ? name.slice(0, 80) : '?'}: ${Date.now() - started} ms, ${ok ? 'ok' : `failed${exitCode === undefined ? '' : ` (exit ${exitCode})`}`}, ${made} file${made === 1 ? '' : 's'}`);
    }
  }

  /** FX-RT (problem 15): <data>/state/<project>/<agent>, the agent's state that outlives a conversation (a bookings ledger, a
   *  counter for booking numbers). Tools find it in AGENTKUBEAPP_STATE_DIR and change it with `agentkube-block state` (atomic).
   *  keyed by project too ("default" when AgentKubeApp names none), so agents of the same name in two projects
   *  never share state. Undefined when AgentKubeApp did not say which agent runs the tool (an older engine), or sent a name
   *  that is not a plain slug. */
  private async stateDir(agent: unknown, project?: unknown): Promise<string | undefined> {
    const key = stateKey(agent, project);
    if (!key) return undefined;
    if (this.o.sandbox) return this.o.sandbox.stateDir(key.project, key.agent);
    const dir = path.join(this.o.dataDir, 'state', key.project, key.agent);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  /** A copy of the tool's helper files (everything in tools/<name>/ but TOOL.md) under the work folder's .tmp/, which the run
   *  can read in every sandbox mode and which is removed when the run ends. Undefined when the tool has none. */
  private async toolFiles(name: unknown, work: string, project?: string): Promise<string | undefined> {
    if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(name)) return undefined;
    const src = this.toolDirOf(name, project);
    const files = (await fs.readdir(src, { withFileTypes: true }).catch(() => [])).filter((e) => e.isFile() && e.name !== 'TOOL.md' && !e.name.startsWith('.'));
    if (!files.length) return undefined;
    // the work folder is the sandbox's to write, so a path there is never trusted: .tmp must be a real folder, the
    // copy goes to a new folder of its own (mkdtemp), and no file is overwritten, so a planted link cannot make the connector
    // write or chmod anything outside it.
    const tmp = path.join(work, '.tmp');
    await fs.mkdir(tmp, { recursive: true, mode: this.sessions.shared ? 0o770 : 0o700 });
    const st = await fs.lstat(tmp).catch(() => null);
    if (!st || st.isSymbolicLink() || !st.isDirectory()) return undefined;
    const dest = await fs.mkdtemp(path.join(tmp, 'tool-'));
    // Keep the setgid bit mkdtemp took from .tmp (the conversation's folder is group tools and setgid while its sandbox
    // is open): 0o770 alone cleared it, so the copies got the connector's own group and, in a sandbox already open (the
    // second run of a conversation, sealed or weak), the tools user could not read them ("Permission denied").
    await fs.chmod(dest, this.sessions.shared ? 0o2770 : 0o700);
    // Written anew (O_CREAT|O_EXCL: never through a link, never over a file), not copyFile, which also copied the
    // installed file's group (the connector's own), so the file takes the folder's group (tools) and the sandbox can read it.
    const mode = this.sessions.shared ? 0o770 : 0o700;
    for (const f of files) await fs.readFile(path.join(src, f.name)).then((b) => fs.writeFile(path.join(dest, f.name), b, { flag: 'wx', mode })).then(() => fs.chmod(path.join(dest, f.name), mode)).catch(() => undefined);
    return dest;
  }

  /** work.cancel: every tool process running for the session ends, with its whole process group. */
  cancel(session: unknown): { cancelled: number } {
    const s = checkSession(session);
    const set = this.running.get(s);
    let n = 0;
    for (const ac of set ?? []) { if (!ac.signal.aborted) { ac.abort(); n++; } }
    this.running.delete(s);
    if (n) this.log(`stopped ${n} tool run${n === 1 ? '' : 's'}`);
    return { cancelled: n };
  }

  /** `tools.run`'s `toolProject`: the project whose own copy of the tool runs. Its copy must be here; a run never
   *  falls back to the organization's version. Absent: the organization's tool, as before. */
  private checkCopy(name: unknown, toolProject: unknown): { copyOf?: string } {
    if (toolProject === undefined || toolProject === null || toolProject === '') return {};
    if (typeof toolProject !== 'string' || !PROJECT_SLUG.test(toolProject)) throw new Error('toolProject must be a project slug');
    if (typeof name !== 'string' || !this.copies.get(toolProject)?.has(name)) throw new Error(projectCopyMissing(String(name).slice(0, 80), toolProject));
    return { copyOf: toolProject };
  }

  /** tools.run's item 6a arguments: the package set (installed by tools.prepare) and the hosts the run may reach. */
  private checkNet(n: NetArgs): { pkg?: string; allow: Allow } {
    let pkg: string | undefined;
    if (n.packages !== undefined && n.packages !== null) {
      if (!isPackageHash(n.packages)) throw new Error('packages must be the package set\'s hash');
      pkg = n.packages;
    }
    return { pkg, allow: allowList(n.hosts, n.sites) };
  }

  private async runTool(name: unknown, args: unknown, extra: Pick<RunContext, 'signal' | 'extraEnv'> = {}, tmpDir = path.join(this.o.dataDir, '.tmp'), net: RunNet = { allow: null }): Promise<unknown> {
    if (typeof name !== 'string' || !name) throw new Error('a tool name is required');
    const found = net.copyOf ? this.copies.get(net.copyOf)?.get(name) : this.list().find((x) => x.name === name);
    if (!found) throw new Error(`no tool named "${name}" on this connector`);
    let t = found;
    let errFile: string | undefined;
    let pkgDir: string | null = null;
    if (net.pkg) {
      if (!await this.packages.has(net.pkg)) throw new Error(PACKAGES_NOT_INSTALLED);
      await this.packages.touch(net.pkg);
      pkgDir = this.packages.dir(net.pkg);
    }
    if (t.kind === 'command' && t.command) {
      await fs.mkdir(tmpDir, { recursive: true, mode: this.sessions.shared ? 0o770 : 0o700 });
      errFile = path.join(tmpDir, `stderr-${randomBytes(6).toString('hex')}`);
      t = { ...t, command: captureStderr(t.command) };
      extra = { ...extra, extraEnv: { ...(extra.extraEnv ?? {}), [STDERR_ENV]: errFile } };
    }
    if (args !== undefined && (args === null || typeof args !== 'object' || Array.isArray(args))) throw new Error('args must be an object');
    const demo = this.isDemo(t);
    const env = this.env();
    if (pkgDir) extra = { ...extra, extraEnv: { ...(extra.extraEnv ?? {}), ...libraryEnv(env, pkgDir) } };
    const sandbox = this.o.sandbox;
    if (sandbox && t.kind === 'command' && t.command && net.session && net.sessionDir) {
      try {
        return await this.runSandboxed(sandbox, t, (args ?? {}) as Record<string, unknown>, env, extra, { ...net, session: net.session, sessionDir: net.sessionDir }, pkgDir, errFile);
      } finally {
        if (errFile) await Promise.all([fs.rm(errFile, { force: true }), fs.rm(`${errFile}.code`, { force: true })]);
      }
    }
    const ctx: RunContext = {
      env,
      cwd: this.o.dataDir,
      // It is the customer's own machine: command tools run (they are refused only on AgentKubeApp's hosted side).
      allowCommand: true,
      // Arguments come from a model, maybe steered by a website visitor: never shell syntax.
      quoteCommandArgs: true,
      htmlAsText: true,
      fetchImpl: this.o.fetchImpl,
      timeoutMs: this.o.timeoutMs ?? LIMITS.toolRunMs,
      ...extra,
      ...(demo && this.memory && !env[t.connection ?? ''] ? { fallback: demoFallback(this.memory) } : {}),
    };
    try {
      const r = await runTool(t, (args ?? {}) as Record<string, unknown>, ctx);
      if (r.ok) return r.result;
      if (!errFile) throw new Error(r.error);
      const stderr = (await fs.readFile(errFile, 'utf8').catch(() => '')).trim();
      const code = Number.parseInt(await fs.readFile(`${errFile}.code`, 'utf8').catch(() => ''), 10);
      throw new ToolError(stderr ? tailOf(stderr) : r.error, Number.isNaN(code) ? undefined : code);
    } finally {
      if (errFile) await Promise.all([fs.rm(errFile, { force: true }), fs.rm(`${errFile}.code`, { force: true })]);
    }
  }

  /** A command tool in the conversation's sandbox (item 6a): the same arguments, quoting, ${VAR} values, standard input and
   *  answers as the runtime's command runner, with the call started by the sandbox's supervisor instead of here. */
  private async runSandboxed(sandbox: SandboxManager, t: ToolFile, rawArgs: Record<string, unknown>, env: Record<string, string | undefined>, extra: Pick<RunContext, 'signal' | 'extraEnv'>,
    net: RunNet & { session: string; sessionDir: string }, pkgDir: string | null, errFile: string | undefined): Promise<unknown> {
    const args = commandArgs(t, rawArgs);
    if (extra.signal?.aborted) throw new Error(STOPPED);
    const all = { ...env, ...(extra.extraEnv ?? {}) };
    const quoted = Object.fromEntries(Object.entries(args).map(([k, v]) => [k, shellQuote(v === undefined || v === null ? '' : String(v))]));
    const cmd = (t.command ?? '').replace(/\$\{([A-Z0-9_]+)\}/gi, (_, k: string) => all[k] ?? '').replace(/\{([a-zA-Z0-9_-]+)\}/g, (_, k: string) => quoted[k] ?? '');
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(all)) if (typeof v === 'string') clean[k] = v;
    const r = await sandbox.run({
      session: net.session, sessionDir: net.sessionDir, cmd, env: clean, cwd: net.cwd ?? net.sessionDir, stdin: JSON.stringify(args),
      timeoutMs: this.o.timeoutMs ?? LIMITS.toolRunMs, allow: net.allow, signal: extra.signal, ...(net.stateDir ? { stateDir: net.stateDir } : {}),
      ...(net.pkg && pkgDir ? { pkg: { hash: net.pkg, dir: pkgDir } } : {}),
    }).catch((e: Error) => { if (extra.signal?.aborted) throw new Error(STOPPED); throw e; });
    if (r.reason === 'memory') throw new ToolError(`the tool used more than ${this.sandboxConfig.callMemoryMb} MB of memory and was stopped`, r.code ?? undefined);
    if (r.reason === 'timeout') throw new ToolError('command timed out', r.code ?? undefined);
    if (r.reason === 'output') throw new ToolError('the tool printed more than 64 MB and was stopped', r.code ?? undefined);
    if (r.code !== 0) {
      const stderr = errFile ? (await fs.readFile(errFile, 'utf8').catch(() => '')).trim() : '';
      const code = errFile ? Number.parseInt(await fs.readFile(`${errFile}.code`, 'utf8').catch(() => ''), 10) : Number.NaN;
      throw new ToolError(stderr ? tailOf(stderr) : keepErrorEnd((r.stderr || r.stdout || `exit ${r.code}`).trim()), Number.isNaN(code) ? r.code ?? undefined : code);
    }
    try { return JSON.parse(r.stdout); } catch { return r.stdout.trim(); }
  }

  /** One allowed operation. Anything outside CONNECTOR_OPERATIONS is refused here too, not only by checkWork. */
  async handle(op: string, args: Record<string, unknown>): Promise<unknown> {
    if (!isConnectorOperation(op)) throw new Error(`operation not allowed: ${op}`);
    const ops: Record<ConnectorOperation, () => Promise<unknown> | unknown> = {
      'meta.hello': async () => { await this.o.sandbox?.ready.catch(() => undefined); return this.hello(); },
      'mcp.listTools': () => this.list().map((t) => t.name),
      'mcp.describe': () => this.list().map((t) => ({ name: t.name, description: t.description })),
      'tools.run': () => this.run(args.name, args.args, args.session, args.folder, args as NetArgs, args.agent, args.project, args.toolProject),
      'mcp.run': () => this.run(args.skill, args.args, args.session, args.folder, args as NetArgs, args.agent, args.project),
      'secrets.names': () => this.secrets(),
      'secrets.inventory': () => inventory({ files: args.files, installed: [...this.own.values()], sources: this.o.secretSources ?? envSources(this.o.env ?? process.env, this.o.dataDir) }),
      'web.read': () => readPage(args as { url?: unknown; allow?: unknown }, { fetchImpl: this.o.fetchImpl, resolve: this.o.resolve, render: this.o.render ?? null }),
      'files.put': () => this.sessions.put(args),
      'files.get': () => this.sessions.get(args),
      'files.drop': () => this.sessions.drop(args.session),
      'files.remove': () => this.sessions.remove(args.session, args.names),
      'work.cancel': () => this.cancel(args.session),
      'tools.prepare': () => this.packages.prepare(args),
      'sandbox.config': () => this.setSandboxConfig(args),
      'schedules.sync': () => { if (!this.o.schedules) throw new Error('scheduled runs are not available on this gateway'); return this.o.schedules.sync(args); },
    };
    return ops[op]();
  }
}

interface NetArgs { packages?: unknown; hosts?: unknown; sites?: unknown }
/** An agent's name as AgentKubeApp sends it with a run: its state folder's name. */
const AGENT_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
/** A project's slug as AgentKubeApp sends it with a run (spec PROJECT_SLUG). */
const PROJECT_SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** the state folder's key: <project>/<agent>, both plain slugs (no dots, slashes or traversal). A run without a
 *  project is the default project's; a project or agent that is not a slug gets no state folder. */
export function stateKey(agent: unknown, project?: unknown): { project: string; agent: string } | null {
  if (typeof agent !== 'string' || !AGENT_NAME.test(agent)) return null;
  const p = project === undefined || project === null || project === '' ? 'default' : project;
  if (typeof p !== 'string' || !PROJECT_SLUG.test(p)) return null;
  return { project: p, agent };
}
interface RunNet { pkg?: string; allow: Allow; /** The project whose copy of the tool runs. */ copyOf?: string; session?: string; sessionDir?: string; cwd?: string; stateDir?: string }

/** A command tool's arguments as the runtime's runner reads them: required ones present, numbers and booleans typed. */
export function commandArgs(t: ToolFile, raw: Record<string, unknown>): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const a of t.args) {
    const v = raw[a.name];
    if (v === undefined || v === null || v === '') { if (a.required) throw new Error(`missing argument "${a.name}"`); continue; }
    const cleaned = typeof v === 'string' ? v.replace(/[^0-9.-]/g, '') : v;
    args[a.name] = a.type === 'number' ? (cleaned === '' ? NaN : Number(cleaned)) : a.type === 'boolean' ? (v === true || v === 'true') : String(v);
    if (a.type === 'number' && Number.isNaN(args[a.name])) throw new Error(`argument "${a.name}" must be a number`);
  }
  return args;
}

async function parseDir(dir: string, log: (m: string) => void): Promise<Map<string, ToolFile>> {
  const out = new Map<string, ToolFile>();
  let names: string[] = [];
  try { names = (await fs.readdir(dir)).sort(); } catch { return out; }
  for (const d of names) {
    let raw: string;
    try { raw = await fs.readFile(path.join(dir, d, 'TOOL.md'), 'utf8'); } catch { continue; }
    const { tool, diagnostics } = parseToolFile(raw, d);
    for (const x of diagnostics) log(`tools/${d}/TOOL.md: ${x.message}`);
    if (tool) out.set(tool.name, tool);
  }
  return out;
}

/** The same answers `agentkube mcp` gives the demo tools without a database. */
function demoFallback(mem: MemoryDemo): NonNullable<RunContext['fallback']> {
  return async (name, a) => {
    if (name === 'find-patient') return mem.findPatient(String(a.name ?? ''), a.date_of_birth ? String(a.date_of_birth) : undefined);
    if (name === 'lookup-invoice') return (await mem.lookupInvoice(String(a.invoice ?? ''), a.name ? String(a.name) : undefined)) ?? [];
    if (name === 'list-appointments') return mem.listAppointments(String(a.name ?? ''));
    if (name === 'book-appointment') return mem.bookAppointment(String(a.name ?? ''), String(a.at ?? ''), String(a.reason ?? ''), a.provider ? String(a.provider) : undefined);
    if (name === 'apply-refund') return (await mem.applyRefund(String(a.invoice ?? ''), Number(a.amount ?? 0), a.reason ? String(a.reason) : undefined)) ?? [];
    throw new Error(`no demo data for ${name}`);
  };
}
