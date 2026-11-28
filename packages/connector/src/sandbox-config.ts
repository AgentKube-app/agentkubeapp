// The conversation sandbox's settings (item 6a, sandbox.config): kept in <data>/config/sandbox.json, reported by meta.hello.
// Also the memory budget's arithmetic and eviction order, as pure functions the sandbox manager calls (and tests check).
import { promises as fs, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SANDBOX_DEFAULTS, SANDBOX_LIMITS, type SandboxConfig } from './wire.js';
import { writePrivate } from './store.js';

export const sandboxConfigFile = (dataDir: string) => path.join(dataDir, 'config', 'sandbox.json');

/** A whole setting object from untrusted input, or the problem with it. Missing keys take the current (or default) value. */
export function checkSandboxConfig(v: unknown, base: SandboxConfig = SANDBOX_DEFAULTS): SandboxConfig {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('sandbox settings must be an object');
  const src = v as Record<string, unknown>;
  const out = { ...base };
  for (const k of Object.keys(SANDBOX_LIMITS) as Array<keyof SandboxConfig>) {
    if (src[k] === undefined) continue;
    const [lo, hi] = SANDBOX_LIMITS[k];
    const n = src[k];
    if (typeof n !== 'number' || !Number.isInteger(n) || n < lo || n > hi) throw new Error(`${k} must be a whole number from ${lo} to ${hi}`);
    out[k] = n;
  }
  return out;
}

/** The stored settings, or the defaults (a broken file is ignored). */
export function loadSandboxConfig(dataDir: string): SandboxConfig {
  try { return checkSandboxConfig(JSON.parse(readFileSync(sandboxConfigFile(dataDir), 'utf8'))); } catch { return { ...SANDBOX_DEFAULTS }; }
}

export async function saveSandboxConfig(dataDir: string, cfg: SandboxConfig): Promise<void> {
  await fs.mkdir(path.dirname(sandboxConfigFile(dataDir)), { recursive: true, mode: 0o700 });
  await writePrivate(sandboxConfigFile(dataDir), JSON.stringify(cfg, null, 2) + '\n');
}

/** The container's memory limit in MB: cgroup v2 memory.max (v1 limit_in_bytes), else the machine's RAM. */
export function memoryLimitMb(read: (f: string) => string = (f) => readFileSync(f, 'utf8'), total = os.totalmem()): number {
  for (const f of ['/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes']) {
    try {
      const t = read(f).trim();
      const n = Number(t);
      if (t !== 'max' && Number.isFinite(n) && n > 0 && n < total) return Math.floor(n / 1048576);
    } catch { /* not there */ }
  }
  return Math.floor(total / 1048576);
}

// ---- the memory budget -------------------------------------------------------------------------------------------

/** Memory a new sandbox is expected to take before its first call settles (supervisor, shell, a small tool). */
export const NEW_SANDBOX_MB = 256;
/** A sandbox idle this long may be closed to make room. */
export const EVICT_IDLE_MS = 2 * 60_000;
/** A warm extra (a process an earlier call left running) unused this long may be stopped. */
export const EXTRA_IDLE_MS = 10 * 60_000;
/** Above this share of the container's memory, new sandboxes wait (cold ones too). */
export const HARD_PCT = 90;

export interface SandboxUse {
  id: string;
  rssMb: number;
  /** ms since its last call ended; 0 while a call runs. */
  idleMs: number;
  running: number;
  /** Processes earlier calls left running. */
  extras: Array<{ id: string; rssMb: number; idleMs: number }>;
}

export type BudgetPlan =
  | { action: 'open'; close: string[]; stopExtras: Array<{ sandbox: string; id: string }>; cold: boolean }
  | { action: 'queue'; close: string[]; stopExtras: Array<{ sandbox: string; id: string }> };

export const BUSY_MESSAGE = 'The gateway is busy, starting in a moment';

/** What to do before opening a new sandbox needing `needMb`, given the open ones, the budget and the hard limit:
 *  1. close sandboxes idle at least 2 minutes, longest idle first, until it fits;
 *  2. then stop warm extras unused 10 minutes inside the others;
 *  3. still over the budget but under the hard limit: open it cold (no warm processes kept);
 *  4. at the hard limit: queue (BUSY_MESSAGE). */
export function planBudget(open: SandboxUse[], needMb: number, budgetMb: number, hardMb: number): BudgetPlan {
  let used = open.reduce((n, s) => n + s.rssMb, 0);
  const close: string[] = [];
  const stopExtras: Array<{ sandbox: string; id: string }> = [];
  const fits = () => used + needMb <= budgetMb;
  if (fits()) return { action: 'open', close, stopExtras, cold: false };
  for (const s of [...open].filter((x) => x.running === 0 && x.idleMs >= EVICT_IDLE_MS).sort((a, b) => b.idleMs - a.idleMs)) {
    close.push(s.id); used -= s.rssMb;
    if (fits()) return { action: 'open', close, stopExtras, cold: false };
  }
  const extras = open.filter((s) => !close.includes(s.id)).flatMap((s) => s.extras.filter((e) => e.idleMs >= EXTRA_IDLE_MS).map((e) => ({ sandbox: s.id, ...e })));
  for (const e of extras.sort((a, b) => b.idleMs - a.idleMs)) {
    stopExtras.push({ sandbox: e.sandbox, id: e.id }); used -= e.rssMb;
    if (fits()) return { action: 'open', close, stopExtras, cold: false };
  }
  if (used + needMb <= hardMb) return { action: 'open', close, stopExtras, cold: true };
  return { action: 'queue', close, stopExtras };
}
