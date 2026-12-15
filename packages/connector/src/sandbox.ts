// The conversation sandbox (item 6a, AgentKubeApp's internal notes): one per conversation, opened on its
// first tool run, closed after `idleMinutes` without one (never during a run). Inside: a supervisor (supervisor.ts) that
// starts each call as its own process group with its limits. Sealed: bubblewrap with every namespace unshared, run as the
// `tools` user (uid 1002) through akc-drop, seeing only the system's read-only folders, its own conversation's folder and
// its packages; the network only through the connector's proxy (proxy.ts), bridged in by socat. Weak, when this host
// allows no user namespaces: the supervisor runs without namespaces, with the same limits and proxy variables, as a user
// of its own from the pool 20000-20999 (F5 D; the shared tools user where the file system takes no ACLs); its folder is
// open to that user alone (an ACL) while its sandbox is open, and folders of conversations without one stay closed to all.
// Where akc-drop cannot switch users (no-new-privileges, every capability dropped), sealed still works if the host allows
// user namespaces: the gateway starts bubblewrap itself, as uid 1002 inside the sandbox's user namespace (TP13). Otherwise
// every tool run is refused, never run as the gateway's own user, unless AGENTKUBEAPP_SANDBOX_SAME_UID=1 (TP12).
// docs/connector/sandbox.md has the modes and how to run the gateway sealed (containers/gateway/seccomp.json).
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, promises as fs, readdirSync, readFileSync, readlinkSync, statSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { procTable, treeOf, UID_POOL, type RunReply, type RunRequest, type SupervisorRequest } from './supervisor.js';
import { startProxy, type Allow, type ProxyHandle, proxyEnv } from './proxy.js';
import { BUSY_MESSAGE, NEW_SANDBOX_MB, HARD_PCT, memoryLimitMb, planBudget, type SandboxUse } from './sandbox-config.js';
import type { InstallExec } from './packages.js';
import { frontEnv, newFrontRun, type FrontRun, type RegistryGate } from './registry-gate.js';
import type { Isolation, SandboxConfig } from './wire.js';

export const SANDBOX = {
  /** The helper that runs a command as the tools user (file capabilities setuid/setgid, only ever to 1002). */
  drop: '/usr/local/bin/akc-drop',
  bwrap: '/usr/bin/bwrap',
  toolsUid: 1002,
  toolsGroup: 'tools',
  /** Weak mode: each open sandbox's own user (akc-drop --uid=N takes only these). */
  uidPool: UID_POOL,
  setfacl: '/usr/bin/setfacl',
  /** Per-call file size and process limits. */
  fsizeMb: 200,
  nproc: 256,
  /** Where packages appear inside a sealed sandbox. */
  pkgsMount: '/pkgs',
  /** The supervisor's folder inside a sealed sandbox (its socket and the proxy sockets). */
  runMount: '/run/akc',
  tickMs: 30_000,
  queueRetryMs: 2_000,
} as const;

/** The /etc a sealed sandbox sees: names, users, certificates, fonts, the dynamic linker and timezone. */
const ETC = ['passwd', 'group', 'hosts', 'nsswitch.conf', 'host.conf', 'gai.conf', 'resolv.conf', 'ssl', 'ca-certificates', 'ca-certificates.conf', 'fonts', 'alternatives',
  'localtime', 'timezone', 'ld.so.cache', 'ld.so.conf', 'ld.so.conf.d', 'os-release', 'debian_version', 'mime.types', 'python3', 'python3.13', 'mailcap'];

export interface SandboxCall {
  session: string;
  /** The session's folder (read-write inside). */
  sessionDir: string;
  cmd: string;
  env: Record<string, string>;
  cwd: string;
  stdin: string;
  timeoutMs: number;
  /** The package set's hash and folder, when the tool brings packages. */
  pkg?: { hash: string; dir: string };
  /** 2-3a: the work folder's project dependency sets (the automatic installer), mounted like the tool's own. */
  extraPkgs?: Array<{ hash: string; dir: string }>;
  /** 2-3a (P2): the tool needs dotnet (TOOL.md needs: [dotnet]). Sealed, its sandbox keeps the container's PID namespace (the
   *  .NET CLI reads /proc/<its own pid>, and /proc is the container's) and runs as a user of its own from the pool, so it
   *  cannot signal another conversation's sandbox; every other namespace, the network and the limits are as for any tool. */
  dotnet?: boolean;
  allow: Allow;
  signal?: AbortSignal;
  /** the running agent's own state folder (<data>/state/<project>/<agent>); a sealed sandbox binds only it. */
  stateDir?: string;
  /** The package checkpoint's view of this run (registry-gate.ts): what it held and refused is read after the run. */
  front?: FrontRun;
}
/** `extra`: what the call left running (a server it started), for `keep`. */
export interface SandboxResult { code: number | null; stdout: string; stderr: string; reason?: RunReply['reason']; extra?: string }

interface Box {
  id: string;
  session: string;
  /** Weak mode with per-conversation users: this sandbox's own user id. */
  uid?: number;
  sessionDir: string;
  /** the one agent state folder this sealed sandbox binds (none: no state folder). */
  stateDir?: string;
  dir: string;
  sock: string;
  proc: ChildProcess;
  hashes: Set<string>;
  /** 2-3a: opened for a dotnet tool (sealed: no PID namespace of its own, a pool user). */
  dotnet: boolean;
  running: number;
  lastEnd: number;
  /** App preview: the sandbox stays open (not idle) until then, for the apps it keeps. */
  keptUntil?: number;
  cold: boolean;
  closing?: Promise<void>;
  idleWaiters: Array<() => void>;
}

export interface SandboxManagerOptions {
  dataDir: string;
  config: () => SandboxConfig;
  log?: (m: string) => void;
  /** The connector's script (started again as `--akc-supervisor`). */
  script?: string;
  node?: string;
  runDir?: string;
  tickMs?: number;
  memoryLimitMb?: number;
  /** a gateway running as a user id outside the group tools runs tools as its own user (which can read the
   *  connector's keys under /data) only when this is true (AGENTKUBEAPP_SANDBOX_SAME_UID=1); otherwise every tool run is
   *  refused with a message that says why. Default: process.env.AGENTKUBEAPP_SANDBOX_SAME_UID. */
  sameUid?: boolean;
  /** The package checkpoint every run's and every install's package downloads go through (registry-gate.ts). */
  gate?: RegistryGate;
}

const exists = (p: string) => { try { lstatSync(p); return true; } catch { return false; } };

/** How tool runs are isolated here, as the probe found it (TP12, TP13):
 *  - `sealed`: bubblewrap started through akc-drop, as the tools user (1002) on the host too;
 *  - `sealed-userns`: akc-drop cannot switch users (no-new-privileges, every capability dropped, no helper), but the host
 *    allows user namespaces: bubblewrap started directly by the gateway, as uid 1002 inside its own user namespace (on the
 *    host still the gateway's uid, so nothing of the gateway's is mounted in), the same namespaces and network as sealed;
 *  - `weak`: akc-drop works, bubblewrap cannot start: a user of its own per conversation (or the tools user), no namespaces;
 *  - `same-uid`: tools run as the gateway's own user, only with AGENTKUBEAPP_SANDBOX_SAME_UID=1 (they can read /data);
 *  - `refused`: none of the above and no opt-in: every tool run is refused with `refusal`. */
export type SandboxMode = 'sealed' | 'sealed-userns' | 'weak' | 'same-uid' | 'refused';

/** What the probe measured (pure input of sandboxMode, for tests). */
export interface ProbeFacts {
  /** akc-drop exists. */
  drop: boolean;
  /** akc-drop ran a command as the tools user; else why not (its error, or the spawn error, e.g. EPERM). */
  dropOk: boolean;
  dropError?: string;
  /** This process is in the group tools (the image's own user is; an arbitrary uid is not). */
  inToolsGroup: boolean;
  /** bubblewrap through akc-drop made a sandbox (only probed when dropOk and inToolsGroup). */
  bwrapDrop?: boolean;
  /** bubblewrap run directly made a sandbox as uid 1002 in a user namespace (only probed when akc-drop cannot be used). */
  bwrapDirect?: boolean;
  bwrapError?: string;
  /** AGENTKUBEAPP_SANDBOX_SAME_UID=1. */
  sameUid: boolean;
  uid?: number;
}

/** Why akc-drop could not switch users, in words an operator can act on. */
export function dropReason(f: Pick<ProbeFacts, 'drop' | 'dropError'>): string {
  if (!f.drop) return `the user-switch helper (${SANDBOX.drop}) is not in this image`;
  const e = (f.dropError ?? '').trim();
  if (/\bEPERM\b/.test(e)) return `the user-switch helper cannot start (${e.slice(0, 80)}): the container's capabilities do not include the setuid/setgid ones it carries (for example --cap-drop ALL), so the gateway cannot switch tool runs to the tools user`;
  if (/Operation not permitted|cannot switch/i.test(e)) return `the user-switch helper cannot switch to the tools user (${e.slice(0, 120)}): its setuid/setgid capabilities do not apply, for example because the container runs with no-new-privileges (Cloud Run always does)`;
  return `the user-switch helper cannot switch to the tools user${e ? ` (${e.slice(0, 160)})` : ''}`;
}

/** The mode, and the refusal message when tools cannot run, from what the probe measured (pure, for tests). */
export function sandboxMode(f: ProbeFacts): { mode: SandboxMode; refusal: string | null; why: string | null } {
  const sameUidLine = 'or set AGENTKUBEAPP_SANDBOX_SAME_UID=1 to run tools as the gateway\'s own user (they can then read the gateway\'s keys and secrets under /data)';
  if (f.dropOk && f.inToolsGroup) return { mode: f.bwrapDrop ? 'sealed' : 'weak', refusal: null, why: null };
  if (f.dropOk) {
    // FX-RT: an arbitrary user id (docker --user 12345:0, OpenShift) is not in the group tools: unchanged.
    const why = `this gateway runs as user id ${f.uid ?? '?'}, which is not in the group tools`;
    if (f.sameUid) return { mode: 'same-uid', refusal: null, why };
    return { mode: 'refused', why, refusal: `tools cannot run: ${why}, so it cannot run tools as a separate user. Run the image's own user, ${sameUidLine}` };
  }
  // TP13: akc-drop cannot be used; bubblewrap straight from the gateway, in a user namespace, when the host allows it.
  const why = dropReason(f);
  if (f.bwrapDirect) return { mode: 'sealed-userns', refusal: null, why };
  // TP12: never silently as the gateway's own user.
  const bw = f.bwrapError ? `; bubblewrap cannot make a user namespace either (${f.bwrapError.trim().slice(0, 120)})` : '; bubblewrap cannot make a user namespace either';
  if (f.sameUid) return { mode: 'same-uid', refusal: null, why: `${why}${bw}` };
  return { mode: 'refused', why: `${why}${bw}`, refusal: `tools cannot run: ${why}${bw}. Run the gateway with AgentKubeApp's seccomp profile so it can make user namespaces (docs/connector/sandbox.md), allow privilege escalation and the setuid/setgid capabilities, ${sameUidLine}` };
}

/** The probe's log line for each mode (`aka gateway status` reads the last `sandbox:` line: sealed, weak or off). */
export function modeLine(mode: SandboxMode, o: { perConversationUser?: boolean; why?: string | null } = {}): string {
  switch (mode) {
    case 'sealed': return 'sandbox: sealed (bubblewrap, tools user)';
    case 'sealed-userns': return `sandbox: sealed (bubblewrap in a user namespace, uid 1002 inside; ${o.why ?? 'no user-switch helper'})`;
    case 'weak': return `sandbox: ${o.perConversationUser ? 'weak (a user of its own for each conversation, no namespaces)' : 'weak (tools user, no namespaces)'}`;
    case 'same-uid': return `sandbox: weak (the gateway's own user, AGENTKUBEAPP_SANDBOX_SAME_UID=1: tools can read /data and the gateway's keys; ${o.why ?? ''})`;
    case 'refused': return `sandbox: weak (tool runs refused: ${o.why ?? ''})`;
  }
}

/** The group id of `name` from /etc/group. */
export function groupId(name: string, file = '/etc/group'): number | null {
  try {
    for (const line of readFileSync(file, 'utf8').split('\n')) { const f = line.split(':'); if (f[0] === name && /^\d+$/.test(f[2] ?? '')) return Number(f[2]); }
  } catch { /* none */ }
  return null;
}

/** User ids that have a process now (the owner of /proc/<pid>). */
export function uidsRunning(proc = '/proc'): Set<number> {
  const out = new Set<number>();
  let names: string[] = [];
  try { names = readdirSync(proc); } catch { return out; }
  for (const n of names) if (/^\d+$/.test(n)) { try { out.add(statSync(`${proc}/${n}`).uid); } catch { /* gone */ } }
  return out;
}

/** The next free id of the pool after `last` (round robin, so an id is reused as late as possible), skipping ids open
 *  sandboxes hold and ids any process still runs as; null when all are taken. */
export function nextPoolUid(last: number, taken: Set<number>, running: Set<number>, pool: { first: number; last: number } = UID_POOL): number | null {
  const size = pool.last - pool.first + 1;
  for (let i = 1; i <= size; i++) {
    const uid = pool.first + ((last - pool.first + i) % size + size) % size;
    if (!taken.has(uid) && !running.has(uid)) return uid;
  }
  return null;
}

/** setfacl's arguments that open a folder to one user alone: the user rwx, the owning group (tools, which every
 *  sandbox's user is in) nothing; inside, the group tools keeps the connector's access to what the sandbox makes. */
export function aclOpen(uid: number, dir: string): string[] { return ['-m', `u:${uid}:rwx,g::---,m::rwx`, dir]; }

/** bubblewrap's arguments for one conversation's sandbox (pure, for tests). */
/** 2-3a: a sealed dotnet sandbox shares the PID namespace only as a user of its own; without one, the run is refused. */
export const DOTNET_NEEDS_OWN_USER = 'This tool needs .NET, which runs only with separate sandbox users on a sealed gateway (this gateway cannot run tools as their own user).';
/** Why a sandbox cannot open (null: it can): a sealed dotnet sandbox without a pool user of its own. */
/** TP13: the same refusal in the sealed user-namespace mode, saying why: only akc-drop gives a sandbox a user of its own. */
export const DOTNET_NEEDS_DROP = 'This tool needs .NET, which this gateway cannot run: it is sealed in a user namespace because its user-switch helper (akc-drop) cannot work here (no-new-privileges or dropped capabilities), and a .NET sandbox shares the container\'s processes, which is safe only as a user of its own that only that helper can switch to. Run the gateway where privilege escalation is allowed to use .NET tools.';
export function dotnetSandboxRefusal(o: { isolation: Isolation; dotnet: boolean; uid: number | undefined; userns?: boolean }): string | null {
  return o.isolation === 'sealed' && o.dotnet && o.uid === undefined ? (o.userns ? DOTNET_NEEDS_DROP : DOTNET_NEEDS_OWN_USER) : null;
}

/** Every namespace bubblewrap unshares but the PID one (2-3a: a dotnet tool's sandbox). */
export const ALL_BUT_PID = ['--unshare-user', '--unshare-ipc', '--unshare-net', '--unshare-uts', '--unshare-cgroup-try'] as const;

export function bwrapArgs(o: { sessionDir: string; boxDir: string; pkgs: Array<{ hash: string; dir: string }>; node: string; script: string; exists?: (p: string) => boolean; link?: (p: string) => string | null; /** the running agent's own state folder (read-write), never <data>/state itself. */ stateDir?: string; /** 2-3a: keep the container's PID namespace (a dotnet tool). */ sharePid?: boolean }): string[] {
  const ex = o.exists ?? exists;
  const link = o.link ?? ((p: string) => { try { return lstatSync(p).isSymbolicLink() ? readlinkSync(p) : null; } catch { return null; } });
  const a = [...(o.sharePid ? ALL_BUT_PID : ['--unshare-all']), '--die-with-parent', '--new-session', '--ro-bind', '/usr', '/usr'];
  for (const d of ['/bin', '/sbin', '/lib', '/lib64', '/lib32']) {
    const l = link(d);
    if (l) a.push('--symlink', l, d); else if (ex(d)) a.push('--ro-bind', d, d);
  }
  for (const e of ETC) if (ex(`/etc/${e}`)) a.push('--ro-bind', `/etc/${e}`, `/etc/${e}`);
  for (const d of ['/opt', '/app']) if (ex(d)) a.push('--ro-bind', d, d);
  a.push('--bind', '/proc', '/proc', '--dev', '/dev', '--tmpfs', '/dev/shm', '--tmpfs', '/tmp');
  a.push('--bind', o.sessionDir, o.sessionDir);
  if (o.stateDir) a.push('--bind', o.stateDir, o.stateDir);
  for (const p of o.pkgs) a.push('--ro-bind', p.dir, `${SANDBOX.pkgsMount}/${p.hash}`);
  a.push('--bind', o.boxDir, SANDBOX.runMount);
  a.push('--clearenv', '--setenv', 'PATH', '/usr/local/bin:/usr/bin:/bin', '--setenv', 'HOME', '/tmp', '--chdir', '/tmp');
  a.push('--', o.node, o.script, '--akc-supervisor', `${SANDBOX.runMount}/sup.sock`);
  return a;
}

/** TP13: bubblewrap's extra arguments when the gateway starts it itself (no akc-drop): uid and gid 1002 inside the sandbox's
 *  user namespace (`--unshare-all` makes one); on the host the sandbox stays the gateway's uid, with nothing of the gateway's
 *  mounted in and no capabilities over the gateway's processes (another user namespace). */
export function usernsArgs(): string[] { return ['--uid', String(SANDBOX.toolsUid), '--gid', String(SANDBOX.toolsUid)]; }

/** One line of JSON to the supervisor and its one-line answer. `signal` hangs up (the supervisor then ends the call). */
function ask<T>(sock: string, req: SupervisorRequest, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const c = net.connect(sock);
    let buf = '';
    const abort = () => { c.destroy(); reject(new Error('stopped')); };
    signal?.addEventListener('abort', abort, { once: true });
    c.on('connect', () => c.write(JSON.stringify(req) + '\n'));
    c.on('data', (d: Buffer) => { buf += d.toString(); });
    c.on('error', (e) => { signal?.removeEventListener('abort', abort); reject(e); });
    c.on('end', () => {
      signal?.removeEventListener('abort', abort);
      try { const j = JSON.parse(buf) as T & { error?: string }; if (j && typeof j === 'object' && 'error' in j && j.error) reject(new Error(j.error)); else resolve(j); } catch { reject(new Error('the sandbox closed during the run')); }
    });
  });
}

export class SandboxManager {
  private boxes = new Map<string, Box>();
  private opening = new Map<string, Promise<Box>>();
  private timer: ReturnType<typeof setInterval> | undefined;
  /** sealed: bwrap + the tools user; weak: the tools user only (or, without akc-drop, the connector's own user). */
  isolation: Isolation = 'weak';
  /** Runs go as the tools user. */
  separateUser = false;
  /** Weak mode: each open sandbox runs as its own user from the pool (akc-drop --uid, folders opened by ACL). */
  perConversationUser = false;
  private lastUid: number = UID_POOL.last;
  private uidsHeld = new Set<number>();
  private toolsGid: number | null = null;
  /** why tools cannot run here (TP12: no way to run them apart from the gateway, without AGENTKUBEAPP_SANDBOX_SAME_UID=1). */
  refusal: string | null = null;
  /** The mode the probe chose (TP12, TP13); `isolation` is what meta.hello reports of it (sealed or weak). */
  mode: SandboxMode = 'weak';
  /** TP13: sealed without akc-drop: bubblewrap started by the gateway itself, as uid 1002 in its own user namespace. */
  userns = false;
  readonly ready: Promise<void>;

  constructor(private o: SandboxManagerOptions) {
    this.ready = this.probe();
    this.timer = setInterval(() => void this.tick(), o.tickMs ?? SANDBOX.tickMs);
    this.timer.unref?.();
  }

  private log(m: string) { this.o.log?.(m); }
  private get runDir() { return this.o.runDir ?? '/tmp/akc-sandbox'; }
  private get node() { return this.o.node ?? process.execPath; }
  private get script() { return this.o.script ?? process.argv[1]; }

  /** Whether runs can go as the tools user, and whether bubblewrap can make a sandbox here. */
  private async probe(): Promise<void> {
    // TP12: a spawn that fails with EPERM (akc-drop's file capabilities under --cap-drop ALL) throws at once in Node; it used
    // to reject the whole probe, and every tool run then failed with a bare "spawn EPERM".
    const run = (argv: string[]) => new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
      let c: ChildProcess;
      try { c = spawn(argv[0], argv.slice(1), { stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { resolve({ code: 127, out: '', err: (e as Error).message }); return; }
      let out = ''; let err = '';
      c.stdout!.on('data', (d: Buffer) => { out += d.toString(); }); c.stderr!.on('data', (d: Buffer) => { err += d.toString(); });
      c.on('error', (e) => resolve({ code: 127, out, err: e.message })); c.on('close', (code) => resolve({ code, out, err }));
    });
    const sandboxProbe = ['--unshare-all', '--die-with-parent', '--new-session', '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib',
      ...(exists('/lib64') ? ['--symlink', 'usr/lib64', '/lib64'] : []), '--bind', '/proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp'];
    this.toolsGid = groupId(SANDBOX.toolsGroup);
    const facts: ProbeFacts = { drop: existsSync(SANDBOX.drop), dropOk: false, inToolsGroup: this.toolsGid === null || (process.getgroups?.() ?? []).includes(this.toolsGid) || process.getgid?.() === this.toolsGid,
      sameUid: this.o.sameUid ?? process.env.AGENTKUBEAPP_SANDBOX_SAME_UID === '1', ...(process.getuid ? { uid: process.getuid() } : {}) };
    if (facts.drop) {
      const r = await run([SANDBOX.drop, '/usr/bin/id', '-u']);
      facts.dropOk = r.code === 0 && r.out.trim() === String(SANDBOX.toolsUid);
      if (!facts.dropOk) facts.dropError = (r.err || r.out).trim();
    }
    // FX-RT: an arbitrary user id (docker --user 12345:0, OpenShift) is not in the group tools, so it cannot hand a
    // conversation's folder (or the sandbox's socket folder) to the tools user: refused unless AGENTKUBEAPP_SANDBOX_SAME_UID=1.
    if (facts.dropOk && facts.inToolsGroup && existsSync(SANDBOX.bwrap)) {
      const r = await run([SANDBOX.drop, SANDBOX.bwrap, ...sandboxProbe, '--', '/bin/true']);
      facts.bwrapDrop = r.code === 0;
      if (!facts.bwrapDrop) this.log(`sandbox: bubblewrap cannot start here (${r.err.trim().slice(0, 200)}); weaker isolation: tools run as a separate user without namespaces`);
    }
    // TP13: akc-drop cannot switch users here: bubblewrap straight from the gateway, as uid 1002 in a user namespace.
    if (!facts.dropOk && existsSync(SANDBOX.bwrap)) {
      const r = await run([SANDBOX.bwrap, ...usernsArgs(), ...sandboxProbe, '--', '/usr/bin/id', '-u']);
      facts.bwrapDirect = r.code === 0 && r.out.trim() === String(SANDBOX.toolsUid);
      if (!facts.bwrapDirect) facts.bwrapError = (r.err || r.out).trim();
    }
    const chosen = sandboxMode(facts);
    this.mode = chosen.mode;
    this.refusal = chosen.refusal;
    this.separateUser = chosen.mode === 'sealed' || chosen.mode === 'weak';
    this.userns = chosen.mode === 'sealed-userns';
    if (chosen.mode === 'sealed' || chosen.mode === 'sealed-userns') this.isolation = 'sealed';
    if (chosen.refusal) this.log(`sandbox: ${chosen.refusal}`);
    // Weak: a user of its own for each open sandbox, when akc-drop takes a pool id and /data takes ACLs.
    if (this.separateUser && this.isolation === 'weak' && existsSync(SANDBOX.setfacl)) {
      const first = SANDBOX.uidPool.first;
      const who = await run([SANDBOX.drop, `--uid=${first}`, '/usr/bin/id', '-u']);
      const probeDir = path.join(this.o.dataDir, 'sessions', `.acl-probe-${randomBytes(4).toString('hex')}`);
      await fs.mkdir(probeDir, { recursive: true, mode: 0o700 }).catch(() => undefined);
      const acl = await run([SANDBOX.setfacl, ...aclOpen(first, probeDir)]);
      await fs.rm(probeDir, { recursive: true, force: true }).catch(() => undefined);
      this.perConversationUser = who.code === 0 && who.out.trim() === String(first) && acl.code === 0;
      if (!this.perConversationUser) this.log(`sandbox: no per-conversation users (${(who.code ? who.err : acl.err).trim().slice(0, 200)}); open sandboxes share the tools user`);
    }
    // The tools user must be able to reach the folders it is given: /data and its sessions and tools folders are passable
    // (not listable) by others; every folder inside stays the connector's own until a sandbox opens it.
    if (this.separateUser) {
      for (const d of [this.o.dataDir, path.join(this.o.dataDir, 'sessions'), path.join(this.o.dataDir, 'tools')]) {
        await fs.mkdir(d, { recursive: true, mode: 0o700 }).catch(() => undefined);
        const st = await fs.stat(d).catch(() => null);
        if (st) await fs.chmod(d, (st.mode & 0o770) | 0o001).catch(() => undefined);
      }
      // /data/.env holds secrets: never readable by others.
      await fs.chmod(path.join(this.o.dataDir, '.env'), 0o600).catch(() => undefined);
    }
    await fs.mkdir(this.runDir, { recursive: true, mode: 0o711 });
    await fs.chmod(this.runDir, 0o711).catch(() => undefined);
    this.log(modeLine(this.mode, { perConversationUser: this.perConversationUser, why: chosen.why }));
  }

  /** Open sandboxes by session (for meta and tests). */
  sessions(): string[] { return [...this.boxes.keys()]; }

  /** FX-RT (problem 15): <data>/state, where each agent keeps state that outlives a conversation (counters, ledgers). */
  get stateRoot(): string { return path.join(this.o.dataDir, 'state'); }

  /** The agent's state folder <data>/state/<project>/<agent> (keyed by project too, so agents of the same name in
   *  two projects never share one), made on first use. Every conversation of that agent may write there (group tools,
   *  setgid, and a default ACL so what one sandbox user writes the next can change): it is shared on purpose, across that
   *  agent's conversations; a sealed sandbox binds this folder only. Updates that must not collide go through
   *  `agentkube-block state` (a lock per file). `project` and `agent` are checked slugs (runner.ts stateKey). */
  async stateDir(project: string, agent: string): Promise<string> {
    await this.ready;
    const root = this.stateRoot; const proj = path.join(root, project); const dir = path.join(proj, agent);
    if (path.dirname(dir) !== proj || path.dirname(proj) !== root) throw new Error('invalid state folder');
    for (const d of [root, proj, dir]) {
      const made = await fs.mkdir(d, { recursive: true, mode: 0o700 }).then((x) => x !== undefined, () => false);
      if (!this.separateUser || this.toolsGid === null) continue;
      const st = await fs.stat(d).catch(() => null);
      if (!st || st.uid !== process.getuid?.()) continue;
      if (d !== dir) { await fs.chmod(d, 0o711).catch(() => undefined); continue; }
      await fs.chown(d, st.uid, this.toolsGid).catch(() => undefined);
      await fs.chmod(d, 0o2770).catch(() => undefined);
      if (made && existsSync(SANDBOX.setfacl)) await this.setfacl(['-d', '-m', 'g::rwx,m::rwx', d]);
    }
    return dir;
  }
  /** Package hashes mounted in open sandboxes (kept by the package sweep). */
  hashesInUse(): Set<string> { return new Set([...this.boxes.values()].flatMap((b) => [...b.hashes])); }

  /** setfacl, true when it worked. */
  private setfacl(args: string[]): Promise<boolean> {
    return new Promise((resolve) => {
      const c = spawn(SANDBOX.setfacl, args, { stdio: ['ignore', 'ignore', 'pipe'] });
      let err = ''; c.stderr.on('data', (d: Buffer) => { err += d.toString(); });
      c.on('error', () => resolve(false));
      c.on('close', (code) => { if (code) this.log(`sandbox: setfacl ${args.join(' ')}: ${err.trim().slice(0, 200)}`); resolve(code === 0); });
    });
  }

  /** Opens a folder (a conversation's, or its sandbox's own) to one sandbox user alone, or closes the ACL again. */
  private async gate(dir: string, uid: number | undefined, on: boolean): Promise<void> {
    if (uid === undefined) return;
    if (on) { if (!(await this.setfacl(aclOpen(uid, dir)))) throw new Error('the conversation sandbox could not open its folder to its own user'); }
    else await this.setfacl(['-b', dir]);
  }

  /** Lets the tools user into a conversation's folder while its sandbox is open: group tools, read-write, new files too.
   *  With per-conversation users, the folder itself is open to that sandbox's user alone (an ACL; the group tools,
   *  which every sandbox user is in, gets nothing on it), and the group tools inside keeps the connector's access. */
  private async share(dir: string, on: boolean, boxUid?: number): Promise<void> {
    if (!this.separateUser || this.toolsGid === null) return;
    if (!on) { await this.gate(dir, boxUid, false); await fs.chmod(dir, 0o700).catch(() => undefined); return; }
    const uid = process.getuid?.();
    const walk = async (p: string) => {
      const st = await fs.lstat(p).catch(() => null);
      if (!st || st.isSymbolicLink() || st.uid !== uid) return;
      await fs.chown(p, uid!, this.toolsGid!).catch(() => undefined);
      if (st.isDirectory()) {
        await fs.chmod(p, 0o2770).catch(() => undefined);
        for (const e of await fs.readdir(p).catch(() => [] as string[])) await walk(path.join(p, e));
      } else await fs.chmod(p, (st.mode & 0o700) | ((st.mode & 0o700) >> 3)).catch(() => undefined);
    };
    await walk(dir);
    await this.gate(dir, boxUid, true);
  }

  /** A pool id for a new weak sandbox (none when sealed or without per-conversation users). */
  private takeUid(dotnet = false): number | undefined {
    // 2-3a (P2): a sealed dotnet sandbox shares the PID namespace, so it runs as a pool user of its own
    const sealedDotnet = dotnet && this.isolation === 'sealed' && this.separateUser;
    if (!sealedDotnet && (!this.perConversationUser || this.isolation !== 'weak')) return undefined;
    const uid = nextPoolUid(this.lastUid, this.uidsHeld, uidsRunning());
    if (uid === null) throw new Error('every sandbox user is in use; try again when a conversation\'s sandbox has closed');
    this.lastUid = uid; this.uidsHeld.add(uid);
    return uid;
  }

  private async open(c: SandboxCall, hashes: Set<string>): Promise<Box> {
    await this.makeRoom(c);
    const id = `${c.session}-${randomBytes(4).toString('hex')}`;
    const dir = path.join(this.runDir, id);
    const uid = this.takeUid(!!c.dotnet);
    const refused = dotnetSandboxRefusal({ isolation: this.isolation, dotnet: !!c.dotnet, uid, userns: this.userns });
    if (refused) throw new Error(refused);
    const box: Box = { id, session: c.session, uid, sessionDir: c.sessionDir, ...(c.stateDir ? { stateDir: c.stateDir } : {}), dir, sock: path.join(dir, 'sup.sock'), proc: undefined as unknown as ChildProcess, hashes, dotnet: !!c.dotnet, running: 0, lastEnd: Date.now(), cold: false, idleWaiters: [] };
    try {
      await fs.mkdir(dir, { mode: 0o770 });
      if (this.separateUser && this.toolsGid !== null) { await fs.chown(dir, process.getuid!(), this.toolsGid).catch(() => undefined); await fs.chmod(dir, 0o2770); }
      await this.gate(dir, uid, true);
      await this.share(c.sessionDir, true, uid);
    } catch (e) { await this.cleanup(box); throw e; }
    const pkgs = [...hashes].map((h) => ({ hash: h, dir: path.join(this.o.dataDir, 'tools', h) }));
    let argv: string[];
    // TP13: without akc-drop, the gateway starts bubblewrap itself; the sandbox's user is 1002 inside its own user namespace.
    if (this.isolation === 'sealed' && this.userns) argv = [SANDBOX.bwrap, ...usernsArgs(), ...bwrapArgs({ sessionDir: c.sessionDir, boxDir: dir, pkgs, node: this.node, script: this.script, ...(c.stateDir ? { stateDir: c.stateDir } : {}) })];
    else if (this.isolation === 'sealed') argv = [SANDBOX.drop, ...(uid !== undefined ? [`--uid=${uid}`] : []), SANDBOX.bwrap, ...bwrapArgs({ sessionDir: c.sessionDir, boxDir: dir, pkgs, node: this.node, script: this.script, ...(c.stateDir ? { stateDir: c.stateDir } : {}), ...(c.dotnet ? { sharePid: true } : {}) })];
    else argv = [...(this.separateUser ? [SANDBOX.drop, ...(uid !== undefined ? [`--uid=${uid}`] : [])] : []), this.node, this.script, '--akc-supervisor', path.join(dir, 'sup.sock')];
    const proc = spawn(argv[0], argv.slice(1), { cwd: dir, detached: true, stdio: ['pipe', 'ignore', 'pipe'], env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: dir, LANG: 'C.UTF-8' } });
    let err = '';
    proc.stderr!.on('data', (d: Buffer) => { if (err.length < 4000) err += d.toString(); });
    proc.stdin!.on('error', () => undefined);
    box.proc = proc;
    proc.on('exit', () => { if (this.boxes.get(c.session) === box) { this.boxes.delete(c.session); void this.cleanup(box); } });
    for (let i = 0; i < 150; i++) {
      if (proc.exitCode !== null || proc.signalCode !== null) break;
      try { await ask(box.sock, { op: 'ping' }); this.log(`sandbox opened for a conversation (${this.isolation})`); return box; } catch { await new Promise((r) => setTimeout(r, 40)); }
    }
    proc.stdin!.end();
    await this.cleanup(box);
    throw new Error(`the conversation sandbox did not start${err.trim() ? `: ${err.trim().slice(-300)}` : ''}`);
  }

  private async cleanup(b: Box): Promise<void> {
    await fs.rm(b.dir, { recursive: true, force: true }).catch(() => undefined);
    if (![...this.boxes.values()].some((x) => x.sessionDir === b.sessionDir)) await this.share(b.sessionDir, false, b.uid);
    if (b.uid !== undefined) this.uidsHeld.delete(b.uid);
  }

  /** Closes a sandbox: the supervisor ends every call and exits, and with it the sandbox. Never while a call runs. */
  async close(session: string, why = 'idle'): Promise<void> {
    const b = this.boxes.get(session);
    if (!b || b.running) return;
    this.boxes.delete(session);
    b.closing = (async () => {
      await ask(b.sock, { op: 'shutdown' }).catch(() => undefined);
      b.proc.stdin!.end();
      await new Promise<void>((r) => { if (b.proc.exitCode !== null || b.proc.signalCode !== null) r(); else { b.proc.once('exit', () => r()); setTimeout(r, 3000).unref?.(); } });
      if (b.proc.exitCode === null && b.proc.signalCode === null && b.proc.pid) { try { process.kill(-b.proc.pid, 'SIGKILL'); } catch { /* not ours to signal */ } }
      await this.cleanup(b);
      this.log(`sandbox closed (${why})`);
    })();
    await b.closing;
  }

  async closeAll(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await Promise.all([...this.boxes.keys()].map((s) => { const b = this.boxes.get(s)!; b.running = 0; return this.close(s, 'stopping'); }));
  }

  /** Idle sandboxes close. */
  async tick(now = Date.now()): Promise<void> {
    const idleMs = this.o.config().idleMinutes * 60_000;
    for (const b of [...this.boxes.values()]) if (!b.running && now - b.lastEnd >= idleMs && !((b.keptUntil ?? 0) > now)) await this.close(b.session, 'idle');
  }

  /** App preview: keeps what a call left running (`extra`, from its result) for `ms` with the call memory limit, forwarded
   *  from a unix socket in the sandbox's own folder to 127.0.0.1:`port` inside it (the mirror of the outbound bridge: sealed
   *  sandboxes have their own network). Answers the socket's path as the connector sees it. */
  async keep(session: string, extra: string, port: number, ms: number): Promise<string> {
    const b = this.boxes.get(session);
    if (!b) throw new Error('the conversation sandbox has closed');
    const name = `app-${randomBytes(6).toString('hex')}.sock`;
    const inner = this.isolation === 'sealed' ? `${SANDBOX.runMount}/${name}` : path.join(b.dir, name);
    await ask(b.sock, { op: 'keep', id: extra, port, sock: inner, memMb: this.o.config().callMemoryMb, ms });
    b.keptUntil = Math.max(b.keptUntil ?? 0, Date.now() + ms);
    return path.join(b.dir, name);
  }

  /** App preview: ends a kept app (its timer ran out, or a newer preview replaced it). */
  async unkeep(session: string, extra: string): Promise<void> {
    const b = this.boxes.get(session);
    if (b) await ask(b.sock, { op: 'unkeep', id: extra }).catch(() => undefined);
  }

  /** Memory each open sandbox uses (RSS of its process tree) and the extras its calls left running. */
  private async usage(): Promise<SandboxUse[]> {
    let table: ReturnType<typeof procTable> = [];
    try { table = procTable(); } catch { /* not Linux */ }
    const now = Date.now();
    const out: SandboxUse[] = [];
    for (const b of this.boxes.values()) {
      const rssMb = b.proc.pid ? Math.round(treeOf(table, b.proc.pid).reduce((n, p) => n + p.rssKb, 0) / 1024) : 0;
      const extras = await ask<{ extras: SandboxUse['extras'] }>(b.sock, { op: 'extras' }).then((r) => r.extras, () => []);
      out.push({ id: b.session, rssMb, idleMs: b.running ? 0 : now - b.lastEnd, running: b.running, extras });
    }
    return out;
  }

  /** The memory budget before a new sandbox opens (sandbox-config.ts planBudget): close, trim, open cold, or wait. */
  private async makeRoom(c: SandboxCall): Promise<void> {
    const limit = this.o.memoryLimitMb ?? memoryLimitMb();
    const cfg = this.o.config();
    const budget = limit * cfg.budgetPct / 100; const hard = limit * HARD_PCT / 100;
    let told = false;
    for (;;) {
      const plan = planBudget(await this.usage(), NEW_SANDBOX_MB, budget, hard);
      for (const s of plan.close) await this.close(s, 'memory budget');
      for (const e of plan.stopExtras) { const b = this.boxes.get(e.sandbox); if (b) await ask(b.sock, { op: 'stopExtras', ids: [e.id] }).catch(() => undefined); }
      if (plan.action === 'open') { if (plan.cold) { this.log('sandbox: memory budget reached; this conversation\'s sandbox opens cold'); this.coldNext = true; } return; }
      if (!told) { this.log(BUSY_MESSAGE); told = true; }
      if (c.signal?.aborted) throw new Error('stopped');
      await new Promise((r) => setTimeout(r, SANDBOX.queueRetryMs));
    }
  }
  private coldNext = false;

  private async boxFor(c: SandboxCall): Promise<Box> {
    for (;;) {
      const pending = this.opening.get(c.session);
      if (pending) { await pending.catch(() => undefined); continue; }
      const b = this.boxes.get(c.session);
      // a sealed sandbox binds one agent's state folder; a call for another agent (a transfer) reopens it.
      // 2-3a: a dotnet tool's sandbox and any other tool's are never the same one when sealed
      const sameState = this.isolation !== 'sealed' || (b?.stateDir === c.stateDir && b?.dotnet === !!c.dotnet);
      const want = [...(c.pkg ? [c.pkg.hash] : []), ...(c.extraPkgs ?? []).map((p) => p.hash)];
      if (b && sameState && (want.every((h) => b.hashes.has(h)) || this.isolation !== 'sealed')) {
        for (const h of want) b.hashes.add(h);
        return b;
      }
      if (b) {
        // A sealed sandbox mounts its packages (and its agent's state folder) when it opens: a new package set reopens it
        // once its calls are done.
        if (b.running) { await new Promise<void>((r) => b.idleWaiters.push(r)); continue; }
        await this.close(c.session, sameState ? 'new packages' : 'another agent');
      }
      const hashes = new Set([...(b?.hashes ?? []), ...want]);
      const p = this.open(c, hashes);
      this.opening.set(c.session, p);
      try {
        const nb = await p;
        nb.cold = this.coldNext; this.coldNext = false;
        this.boxes.set(c.session, nb);
        return nb;
      } finally { this.opening.delete(c.session); }
    }
  }

  /** One tool call in the conversation's sandbox. */
  async run(c: SandboxCall): Promise<SandboxResult> {
    await this.ready;
    if (this.refusal) throw new Error(this.refusal);
    const b = await this.boxFor(c);
    b.running++;
    let proxy: ProxyHandle | undefined;
    try {
      const cfg = this.o.config();
      // 2-3a (P2): .NET's W^X double mapping pre-sizes a memory file far beyond any file-size limit, so every dotnet
      // process died with "File size limit exceeded" (exit 153) under fsizeMb. Off for tool runs (the tool may set it): the
      // 200 MB limit stays; only .NET processes are affected, and only inside the sandbox.
      const env: Record<string, string> = { DOTNET_EnableWriteXorExecute: '0', ...c.env };
      // A tool installs packages as on a developer's machine (devDependencies too): the image's NODE_ENV=production is the
      // connector's own, never a tool run's.
      delete env.NODE_ENV;
      // Every package download goes through the package checkpoint (the registry front): npm, pip and friends point at it.
      const front = this.o.gate ? { gate: this.o.gate, run: c.front ?? newFrontRun() } : undefined;
      if (front) Object.assign(env, frontEnv());
      let bridge: RunRequest['bridge'];
      if (this.isolation === 'sealed') {
        const name = `proxy-${randomBytes(6).toString('hex')}.sock`;
        proxy = await startProxy(c.allow, path.join(b.dir, name), (m) => this.log(m), front);
        bridge = { sock: `${SANDBOX.runMount}/${name}`, port: 0 };
        Object.assign(env, proxyEnv(0), { HOME: '/tmp', TMPDIR: '/tmp' });
        if (c.pkg) Object.assign(env, remapLibs(env, c.pkg.dir, `${SANDBOX.pkgsMount}/${c.pkg.hash}`));
      } else {
        proxy = await startProxy(c.allow, 'tcp', (m) => this.log(m), front);
        const home = path.join(b.dir, 'home');
        await fs.mkdir(home, { recursive: true, mode: 0o2770 }).catch(() => undefined);
        Object.assign(env, proxyEnv(proxy.port!), { HOME: home, TMPDIR: home });
      }
      // 2-3a (P2): the dev image points the .NET CLI's and npm's homes at /data/work, which a sandbox cannot write (sealed: not
      // even there); the .NET CLI then dies on its first-run setup ("NuGet-Migrations"). They follow the run's own home.
      if (env.DOTNET_CLI_HOME) env.DOTNET_CLI_HOME = env.HOME;
      if (env.NPM_CONFIG_CACHE) env.NPM_CONFIG_CACHE = `${env.HOME}/.npm`;
      // NuGet runs its one-time migration under a named mutex, which cannot be opened in bubblewrap ("NuGet-Migrations"), and
      // only when <XDG_DATA_HOME>/NuGet/Migrations/1 is missing (the migration only tidies caches a fresh sandbox has not):
      // a dotnet run gets that marker in its sandbox's own folder.
      if (c.dotnet) {
        await fs.mkdir(path.join(b.dir, 'xdg', 'NuGet', 'Migrations'), { recursive: true }).then(() => fs.writeFile(path.join(b.dir, 'xdg', 'NuGet', 'Migrations', '1'), '')).catch(() => undefined);
        env.XDG_DATA_HOME = this.isolation === 'sealed' ? `${SANDBOX.runMount}/xdg` : path.join(b.dir, 'xdg');
      }
      const req: RunRequest = { op: 'run', cmd: c.cmd, env, cwd: c.cwd, stdin: c.stdin, timeoutMs: Math.min(c.timeoutMs, cfg.callSeconds * 1000), memMb: cfg.callMemoryMb, fsizeMb: SANDBOX.fsizeMb, nproc: SANDBOX.nproc, cold: b.cold, ...(bridge ? { bridge } : {}) };
      const r = await ask<RunReply>(b.sock, req, c.signal);
      return { code: r.code, stdout: Buffer.from(r.stdout, 'base64').toString(), stderr: Buffer.from(r.stderr, 'base64').toString(), ...(r.reason ? { reason: r.reason } : {}), ...(r.extra ? { extra: r.extra } : {}) };
    } finally {
      await proxy?.close().catch(() => undefined);
      b.running--; b.lastEnd = Date.now();
      if (!b.running) for (const w of b.idleWaiters.splice(0)) w();
    }
  }

  /** The package checkpoint every run's and every install's downloads go through (the Runner owns it). */
  useGate(g: RegistryGate): void { this.o.gate = g; }

  /** tools.prepare's installer: in a sealed host, a one-off bubblewrap sandbox (as the connector's user, so the files are
   *  its own to make read-only) whose only network is the proxy to the registries; otherwise the proxy variables only. */
  installExec(): InstallExec {
    return async (argv, o) => {
      await this.ready;
      const box = path.join(this.runDir, `install-${randomBytes(6).toString('hex')}`);
      await fs.mkdir(box, { mode: 0o700 });
      const sealed = this.isolation === 'sealed';
      // the installers' downloads go through the same package checkpoint as a tool's (one set of rules)
      const proxy = await startProxy(o.allow, sealed ? path.join(box, 'proxy.sock') : 'tcp', (m) => this.log(m), this.o.gate ? { gate: this.o.gate, run: o.front ?? newFrontRun() } : undefined);
      try {
        const port = 18_080;
        const env = { ...o.env, ...proxyEnv(sealed ? port : proxy.port!) };
        let cmd = argv;
        if (sealed) {
          const a = bwrapArgs({ sessionDir: o.rw, boxDir: box, pkgs: [], node: this.node, script: this.script }).slice(0, -5);
          const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
          // 2-3a: without its own PID namespace (sharePid) nothing ends the bridge with the sandbox, so the bridge is stopped
          // when the command ends (it would hold the output open); with one, as before.
          const inner = o.sharePid
            ? `socat TCP-LISTEN:${port},bind=127.0.0.1,reuseaddr,fork UNIX-CONNECT:${SANDBOX.runMount}/proxy.sock </dev/null >/dev/null 2>&1 & akc_bridge=$!; sleep 0.3; cd ${q(o.cwd)} && ${argv.map(q).join(' ')}; akc_rc=$?; kill $akc_bridge 2>/dev/null; exit $akc_rc`
            : `socat TCP-LISTEN:${port},bind=127.0.0.1,reuseaddr,fork UNIX-CONNECT:${SANDBOX.runMount}/proxy.sock & sleep 0.3; cd ${q(o.cwd)} && exec ${argv.map(q).join(' ')}`;
          // 2-3a: the installer's own NuGet restore (a project it wrote itself, no package code runs) keeps the PID namespace:
          // the .NET CLI reads /proc/<its pid>, and /proc here is the container's. Every other namespace stays unshared.
          const ns = o.sharePid ? a.flatMap((x) => (x === '--unshare-all' ? [...ALL_BUT_PID] : [x])) : a;
          cmd = [SANDBOX.bwrap, ...ns.filter((x) => x !== '--clearenv'), '--', '/bin/sh', '-c', inner];
        }
        const { plainExec } = await import('./packages.js');
        return await plainExec(cmd, { ...o, env });
      } finally {
        await proxy.close();
        await fs.rm(box, { recursive: true, force: true }).catch(() => undefined);
      }
    };
  }
}

/** NODE_PATH / PYTHONPATH entries under the package folder, as the sealed sandbox mounts it. */
function remapLibs(env: Record<string, string>, from: string, to: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of ['NODE_PATH', 'PYTHONPATH']) if (env[k]) out[k] = env[k].split(path.delimiter).map((p) => (p.startsWith(from) ? to + p.slice(from.length) : p)).join(path.delimiter);
  return out;
}
