// The conversation sandbox's supervisor (item 6a): one small process per conversation, started inside bubblewrap (or, with
// weak isolation, as the tools user), taking run requests from the connector over a unix socket. Each tool call is a child
// in its own process group with its limits (prlimit: data size, file size, processes, CPU time) and a watch on the resident
// memory of its whole process tree; a call over its memory or time is killed. The memory limit (callMemoryMb) is the resident
// watch; the data size is only a backstop against runaway allocation (dataLimitMb): it counts reserved address space, which
// multi-threaded encoders and browsers reserve far beyond what they use (x264 at 1080x1920 failed under a 1 GB data size, FX-RT). Started as `node connector.mjs
// --akc-supervisor <socket>`; it uses Node's own modules only.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, readlinkSync, rmSync } from 'node:fs';
import net from 'node:net';

export interface RunRequest {
  op: 'run';
  cmd: string;
  env: Record<string, string>;
  cwd: string;
  stdin: string;
  timeoutMs: number;
  memMb: number;
  fsizeMb: number;
  nproc: number;
  /** Kill whatever the call leaves running when it ends (a cold sandbox keeps nothing warm). */
  cold: boolean;
  /** Sealed: bridge 127.0.0.1:<port> inside to the connector's proxy socket with socat. */
  bridge?: { sock: string; port: number };
}
/** App preview: keep what a call left running (`id`, the run's `extra`) for `ms` under its own memory limit, reached through
 *  a unix socket (`sock`, in the supervisor's folder) forwarded by socat to 127.0.0.1:`port` inside the sandbox. */
export interface KeepRequest { op: 'keep'; id: string; port: number; sock: string; memMb: number; ms: number }
export type SupervisorRequest = RunRequest | KeepRequest | { op: 'unkeep'; id: string } | { op: 'extras' } | { op: 'stopExtras'; ids: string[] } | { op: 'ping' } | { op: 'shutdown' };
/** `extra`: the id of what the call left running (a server it started), kept warm until the sandbox closes or `keep` times it. */
export interface RunReply { done: true; code: number | null; signal: string | null; stdout: string; stderr: string; reason?: 'memory' | 'timeout' | 'output'; extra?: string }
/** How often a kept app's memory is looked at. */
const KEEP_WATCH_MS = 2_000;

/** Most a call may print, standard output and error together. */
export const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const WATCH_MS = 400;
/** The data size (RLIMIT_DATA, reserved address space) a call may have: 4 times its resident limit, at least 4 GB, at most
 *  32 GB. The resident watch (memMb) is the real limit; this only stops a runaway allocation before the watch's next look. */
export function dataLimitMb(memMb: number): number { return Math.min(32768, Math.max(4096, memMb * 4)); }

interface Proc { pid: number; ppid: number; pgrp: number; nspid: number[]; rssKb: number }

/** Every process this /proc shows (pids as /proc numbers them). */
export function procTable(root = '/proc'): Proc[] {
  const out: Proc[] = [];
  for (const d of readdirSync(root)) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const st = readFileSync(`${root}/${d}/stat`, 'utf8');
      const rest = st.slice(st.lastIndexOf(')') + 2).split(' ');
      const status = readFileSync(`${root}/${d}/status`, 'utf8');
      const ns = /^NSpid:\s*(.+)$/m.exec(status)?.[1].trim().split(/\s+/).map(Number) ?? [Number(d)];
      const rss = Number(/^VmRSS:\s*(\d+)/m.exec(status)?.[1] ?? 0);
      out.push({ pid: Number(d), ppid: Number(rest[1]), pgrp: Number(rest[2]), nspid: ns, rssKb: rss });
    } catch { /* gone */ }
  }
  return out;
}

/** The processes of one call: its process group and every descendant of its leader. `leader` is the /proc pid. */
export function treeOf(table: Proc[], leader: number): Proc[] {
  const set = new Set<number>([leader]);
  for (const p of table) if (p.pgrp === leader) set.add(p.pid);
  let grew = true;
  while (grew) { grew = false; for (const p of table) if (!set.has(p.pid) && set.has(p.ppid)) { set.add(p.pid); grew = true; } }
  return table.filter((p) => set.has(p.pid));
}

/** A child's pid as /proc numbers it (the supervisor may sit in its own pid namespace while /proc is the container's). */
function procPid(table: Proc[], child: number, self: number): number | null {
  const mine = new Set<number>([self]);
  let grew = true;
  while (grew) { grew = false; for (const p of table) if (!mine.has(p.pid) && mine.has(p.ppid)) { mine.add(p.pid); grew = true; } }
  return table.find((p) => mine.has(p.pid) && p.nspid[p.nspid.length - 1] === child)?.pid ?? null;
}

/** The per-conversation user ids of weak mode (F5 D); akc-drop accepts only these (and the shared tools user). */
export const UID_POOL = { first: 20000, last: 20999 } as const;

const kill = (pgid: number) => { try { process.kill(-pgid, 'SIGKILL'); } catch { /* gone */ } };

export async function runSupervisor(sock: string): Promise<void> {
  process.umask(0o007);
  const self = (() => { try { return Number(readlinkSync('/proc/self')); } catch { return process.pid; } })();
  /** Process groups earlier calls left running: id → { pgid, ended }. */
  const extras = new Map<string, { pgid: number; leader: number | null; ended: number }>();
  /** Calls running now: their process groups. */
  const running = new Set<number>();
  /** App preview: kept extras, each with its socat forwarder, its timer and its memory watch. */
  const kept = new Map<string, { socat: ChildProcess; timer: ReturnType<typeof setTimeout>; watch: ReturnType<typeof setInterval> }>();
  /** Stops a kept extra's forwarder, timer and watch (never the app). */
  const dropForwarder = (id: string) => {
    const k = kept.get(id); if (k) { clearTimeout(k.timer); clearInterval(k.watch); if (k.socat.pid) kill(k.socat.pid); kept.delete(id); }
  };
  /** Ends a kept extra: its forwarder and the app's whole process group. */
  const unkeep = (id: string) => {
    dropForwarder(id);
    const e = extras.get(id); if (e) { kill(e.pgid); extras.delete(id); }
  };
  /** Ends every call and everything they left, then the supervisor (the sandbox closes with it). */
  const shutdown = () => {
    for (const id of [...kept.keys()]) unkeep(id);
    for (const g of running) kill(g);
    for (const e of extras.values()) kill(e.pgid);
    // A conversation's own user (weak mode, F5 D): nothing else runs as it, so everything it can signal is this
    // conversation's (daemons a call started in a new session included); none of it outlives the sandbox.
    const uid = process.getuid?.() ?? 0;
    if (uid >= UID_POOL.first && uid <= UID_POOL.last) { try { process.kill(-1, 'SIGKILL'); } catch { /* nothing left */ } }
    process.exit(0);
  };
  // The connector closes standard input to close the sandbox (it may not signal the tools user's processes).
  process.stdin.on('end', shutdown); process.stdin.on('error', shutdown); process.stdin.resume();

  const freePort = () => new Promise<number>((resolve, reject) => {
    const s = net.createServer(); s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
  });
  const waitPort = async (port: number) => {
    for (let i = 0; i < 50; i++) {
      const ok = await new Promise<boolean>((r) => { const c = net.connect(port, '127.0.0.1', () => { c.destroy(); r(true); }); c.on('error', () => r(false)); });
      if (ok) return;
      await new Promise((r) => setTimeout(r, 40));
    }
  };

  async function run(req: RunRequest, reply: (o: unknown) => void, closed: Promise<void>): Promise<void> {
    let bridge: ChildProcess | undefined;
    const env = { ...req.env };
    if (req.bridge) {
      const port = req.bridge.port || await freePort();
      bridge = spawn('socat', [`TCP-LISTEN:${port},bind=127.0.0.1,reuseaddr,fork`, `UNIX-CONNECT:${req.bridge.sock}`], { stdio: 'ignore', detached: true });
      await waitPort(port);
      const u = `http://127.0.0.1:${port}`;
      for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'npm_config_proxy', 'npm_config_https_proxy']) env[k] = u;
    }
    const mb = (n: number) => String(Math.max(1, n) * 1048576);
    const args = [`--data=${mb(dataLimitMb(req.memMb))}`, `--fsize=${mb(req.fsizeMb)}`, `--nproc=${req.nproc}`, `--cpu=${Math.ceil(req.timeoutMs / 1000) + 5}`, '--core=0', '--', '/bin/sh', '-c', req.cmd];
    const child = spawn('prlimit', args, { cwd: req.cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    if (child.pid) running.add(child.pid);
    const out: Buffer[] = []; const err: Buffer[] = []; let bytes = 0;
    let reason: RunReply['reason'];
    let leader: number | null = null;
    const stop = (why: RunReply['reason']) => { if (!reason) reason = why; if (child.pid) kill(child.pid); };
    const take = (into: Buffer[]) => (d: Buffer) => { bytes += d.length; if (bytes > MAX_OUTPUT_BYTES) stop('output'); else into.push(d); };
    child.stdout!.on('data', take(out)); child.stderr!.on('data', take(err));
    child.stdin!.on('error', () => undefined); child.stdin!.end(req.stdin);
    const timer = setTimeout(() => stop('timeout'), req.timeoutMs);
    const watch = setInterval(() => {
      if (!child.pid) return;
      try {
        const t = procTable();
        if (leader === null) leader = procPid(t, child.pid, self);
        if (leader === null) return;
        const kb = treeOf(t, leader).reduce((n, p) => n + p.rssKb, 0);
        if (kb > req.memMb * 1024) stop('memory');
      } catch { /* /proc unreadable: the data limit still holds */ }
    }, WATCH_MS);
    let finished = false;
    // The connector hung up (Stop, its own timeout): the call ends with everything it started.
    void closed.then(() => { if (!finished && child.pid) kill(child.pid); });
    const [code, signal] = await new Promise<[number | null, NodeJS.Signals | null]>((resolve) => {
      child.on('error', (e) => { err.push(Buffer.from(e.message)); resolve([127, null]); });
      child.on('close', (c, s) => resolve([c, s]));
    });
    finished = true;
    if (child.pid) running.delete(child.pid);
    clearTimeout(timer); clearInterval(watch);
    if (bridge?.pid) kill(bridge.pid);
    // What the call left running stays warm (a server it started), unless the sandbox is cold or the call was stopped.
    let extra: string | undefined;
    if (child.pid) {
      let left = false;
      try { left = leader !== null && treeOf(procTable(), leader).some((p) => p.pid !== leader); } catch { /* none */ }
      if (left && !req.cold && !reason) { extra = String(child.pid); extras.set(extra, { pgid: child.pid, leader, ended: Date.now() }); }
      else kill(child.pid);
    }
    reply({ done: true, code, signal, stdout: Buffer.concat(out).toString('base64'), stderr: Buffer.concat(err).toString('base64'), ...(reason ? { reason } : {}), ...(extra ? { extra } : {}) });
  }

  /** App preview: the extra stays until its timer or its memory limit ends it, reached through its socket. */
  async function keep(req: KeepRequest): Promise<{ ok: true }> {
    const e = extras.get(req.id);
    if (!e || !Number.isInteger(req.port) || req.port < 1 || req.port > 65535) throw new Error('nothing the tool started is still running');
    dropForwarder(req.id);
    try { rmSync(req.sock, { force: true }); } catch { /* none */ }
    const socat = spawn('socat', [`UNIX-LISTEN:${req.sock},fork,mode=660`, `TCP:127.0.0.1:${req.port}`], { stdio: 'ignore', detached: true });
    const end = () => unkeep(req.id);
    const timer = setTimeout(end, Math.max(1_000, req.ms));
    const watch = setInterval(() => {
      if (e.leader === null) return;
      try { const procs = treeOf(procTable(), e.leader); if (!procs.length || procs.reduce((n, p) => n + p.rssKb, 0) > req.memMb * 1024) end(); } catch { /* /proc unreadable */ }
    }, KEEP_WATCH_MS);
    kept.set(req.id, { socat, timer, watch });
    for (let i = 0; i < 50 && !existsSync(req.sock); i++) await new Promise((r) => setTimeout(r, 40));
    if (!existsSync(req.sock)) { end(); throw new Error('the preview forwarder did not start'); }
    return { ok: true };
  }

  const server = net.createServer((c) => {
    let buf = '';
    let handled = false;
    let onClose: () => void = () => undefined;
    const closed = new Promise<void>((r) => { onClose = r; });
    c.on('close', () => onClose());
    c.on('error', () => onClose());
    const reply = (o: unknown) => { if (!c.destroyed) c.end(JSON.stringify(o) + '\n'); };
    c.on('data', (d: Buffer) => {
      if (handled) return;
      buf += d.toString();
      const nl = buf.indexOf('\n');
      if (nl < 0) return;
      handled = true;
      let req: SupervisorRequest;
      try { req = JSON.parse(buf.slice(0, nl)) as SupervisorRequest; } catch { reply({ error: 'bad request' }); return; }
      if (req.op === 'ping') reply({ ok: true, pid: self });
      else if (req.op === 'extras') {
        let t: Proc[] = []; try { t = procTable(); } catch { /* none */ }
        const now = Date.now(); const list = [];
        for (const [id, e] of extras) {
          const procs = e.leader === null ? [] : treeOf(t, e.leader);
          if (!procs.length) { extras.delete(id); continue; }
          list.push({ id, rssMb: Math.round(procs.reduce((n, p) => n + p.rssKb, 0) / 1024), idleMs: now - e.ended });
        }
        reply({ extras: list });
      } else if (req.op === 'stopExtras') {
        for (const id of req.ids) { const e = extras.get(id); if (e) { kill(e.pgid); extras.delete(id); } }
        reply({ ok: true });
      } else if (req.op === 'keep') void keep(req).then(reply, (e) => reply({ error: (e as Error).message }));
      else if (req.op === 'unkeep') { unkeep(req.id); reply({ ok: true }); }
      else if (req.op === 'run') void run(req, reply, closed).catch((e) => reply({ error: (e as Error).message }));
      else reply({ error: 'unknown op' });
    });
  });
  try { rmSync(sock, { force: true }); } catch { /* none */ }
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(sock, () => resolve()); });
  process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
}
