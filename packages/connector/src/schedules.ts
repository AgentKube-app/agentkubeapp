// The gateway clock for scheduled runs. The engine syncs the
// organization's schedules (schedules.sync); this clock keeps them in <data>/config/schedules.json with what it fired, and
// sends `schedule.fire { agent, id, slot }` once per due slot over the connector's own signed connection.
//   - A slot is the instant it was due (ISO). `every` slots are whole multiples of the interval since 1970, so two gateways
//     compute the same slots and the engine's (agent, id, slot) de-duplication holds between them.
//   - Never twice: each schedule keeps a watermark (everything up to it is handled), saved BEFORE the fire is sent.
//   - Missed runs (after a stop, a long sleep or a clock jump forward): `once` fires only the latest missed slot, `skip`
//     fires none. A slot is on time when it is less than the grace old.
//   - A clock that goes back fires nothing until it passes the watermark again (unless it is far in the future: then the
//     watermark is reset, and the engine's de-duplication covers it).
//   - Fires that could not be sent are kept (the latest per schedule) and sent again; the engine refusing one drops it.
import { promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';
import { lastCron, nextCron, parseCron, parseEvery, isTimeZone, type Cron } from './cron.js';
import { writePrivate } from './store.js';
import { SCHEDULE_LIMITS, type ScheduleFire, type ScheduleSummary, type SchedulesSyncResult, type SyncedSchedule } from './wire.js';

export const schedulesFile = (dataDir: string) => path.join(dataDir, 'config', 'schedules.json');

export const CLOCK = {
  /** A slot younger than this when the clock sees it is on time; older is missed. Half the interval for `every` below it. */
  graceMs: 30_000,
  /** The longest the clock sleeps between looks, so drift and a host sleep are noticed. */
  maxWaitMs: 15_000,
  minWaitMs: 200,
  /** How long after a failed send the next try is. */
  retryMs: 10_000,
  /** A watermark further in the future than this means the clock was wrong when it was saved. */
  futureResetMs: 10 * 60_000,
} as const;

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** A schedule checked and ready to compute slots. */
export interface Schedule { agent: string; id: string; every?: number; cron?: string; tz: string; missed: 'once' | 'skip'; paused: boolean }
interface Compiled extends Schedule { key: string; c?: Cron }
interface Mark { watermark: number; lastSlot: string | null }
interface FileShape { version: string | null; schedules: Schedule[]; marks: Record<string, Mark>; outbox: ScheduleFire[] }

export const keyOf = (s: { agent: string; id: string }) => `${s.agent}/${s.id}`;

/** The adapter between S1's wire shape and the clock: one entry from schedules.sync, or the problem with it. */
export function checkSchedule(v: unknown, pausedKeys: Set<string> = new Set()): Schedule {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('a schedule must be an object');
  const s = v as SyncedSchedule;
  if (typeof s.agent !== 'string' || !NAME.test(s.agent)) throw new Error('agent must be a name');
  if (typeof s.id !== 'string' || !NAME.test(s.id)) throw new Error('id must be a name');
  const hasEvery = s.every !== undefined && s.every !== null && s.every !== '';
  const hasCron = typeof s.cron === 'string' && s.cron.trim() !== '';
  if (hasEvery === hasCron) throw new Error('a schedule needs exactly one of every and cron');
  const tz = s.tz === undefined || s.tz === null || s.tz === '' ? 'UTC' : s.tz;
  if (!isTimeZone(tz)) throw new Error(`unknown time zone "${String(s.tz)}"`);
  const missed = s.missed === undefined || s.missed === null ? 'once' : s.missed;
  if (missed !== 'once' && missed !== 'skip') throw new Error('missed must be once or skip');
  const out: Schedule = { agent: s.agent, id: s.id, tz, missed, paused: s.paused === true || pausedKeys.has(keyOf(s)) };
  if (hasEvery) out.every = parseEvery(s.every);
  else { parseCron(s.cron); out.cron = s.cron!.trim(); }
  return out;
}

const compile = (s: Schedule): Compiled => ({ ...s, key: keyOf(s), ...(s.cron ? { c: parseCron(s.cron) } : {}) });
const graceOf = (s: Compiled) => (s.every ? Math.min(CLOCK.graceMs, (s.every * 1000) / 2) : CLOCK.graceMs);

/** The first slot strictly after `after`. */
export function nextSlot(s: Schedule & { c?: Cron }, after: number): number | null {
  if (s.every) { const iv = s.every * 1000; return (Math.floor(after / iv) + 1) * iv; }
  return nextCron(s.c ?? parseCron(s.cron), s.tz, after);
}
/** The last slot in (after, upto]. */
export function lastSlot(s: Schedule & { c?: Cron }, after: number, upto: number): number | null {
  if (upto <= after) return null;
  if (s.every) { const iv = s.every * 1000; const l = Math.floor(upto / iv) * iv; return l > after ? l : null; }
  return lastCron(s.c ?? parseCron(s.cron), s.tz, after, upto);
}

export interface ClockOptions {
  dataDir: string;
  /** Sends one fire to the engine (the connector's signed events call). Throws when it could not; an error with a 4xx
   *  `status` (not 429) means the engine refused it for good. */
  send: (f: ScheduleFire) => Promise<void>;
  now?: () => number;
  log?: (m: string) => void;
  /** Test hooks for the timer. */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

export class ScheduleClock {
  private list: Compiled[] = [];
  private marks: Record<string, Mark> = {};
  private outbox: ScheduleFire[] = [];
  private retryAt = 0;
  private timer: unknown = null;
  private running = false;
  private chain: Promise<unknown> = Promise.resolve();
  private sending = false;
  lastFired: string | null = null;
  /** The synced list's version (schedules.sync `version`), reported with each poll; null before the first sync. */
  version: string | null = null;

  constructor(private o: ClockOptions) { this.load(); }

  private now(): number { return (this.o.now ?? Date.now)(); }
  private log(m: string): void { this.o.log?.(m); }
  /** One change at a time: ticks, syncs and saves never interleave. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.chain.then(fn, fn); this.chain = p.catch(() => undefined); return p;
  }

  /** What is on disk; a broken file starts empty. */
  private load(): void {
    let f: Partial<FileShape> = {};
    try { f = JSON.parse(readFileSync(schedulesFile(this.o.dataDir), 'utf8')) as Partial<FileShape>; } catch { /* none yet */ }
    this.list = [];
    for (const s of Array.isArray(f.schedules) ? f.schedules : []) { try { this.list.push(compile(checkSchedule(s))); } catch { /* skip a broken entry */ } }
    this.marks = {};
    for (const [k, m] of Object.entries(f.marks && typeof f.marks === 'object' ? f.marks : {})) {
      if (m && Number.isFinite(m.watermark)) this.marks[k] = { watermark: m.watermark, lastSlot: typeof m.lastSlot === 'string' ? m.lastSlot : null };
    }
    this.version = typeof f.version === 'string' ? f.version : null;
    this.outbox = (Array.isArray(f.outbox) ? f.outbox : []).filter((x) => x && typeof x.agent === 'string' && typeof x.id === 'string' && typeof x.slot === 'string');
    this.lastFired = Object.values(this.marks).map((m) => m.lastSlot).filter((x): x is string => !!x).sort().pop() ?? null;
  }

  private async save(): Promise<void> {
    const f: FileShape = { version: this.version, schedules: this.list.map(({ key: _k, c: _c, ...s }) => s), marks: this.marks, outbox: this.outbox };
    await fs.mkdir(path.dirname(schedulesFile(this.o.dataDir)), { recursive: true, mode: 0o700 });
    await writePrivate(schedulesFile(this.o.dataDir), JSON.stringify(f, null, 2) + '\n');
  }

  /** schedules.sync: replaces the list. A new schedule starts from now (nothing before it fires); a removed one forgets its
   *  marks and unsent fires. Entries that break the rules are left out and named in the answer. */
  sync(args: Record<string, unknown>): Promise<SchedulesSyncResult> {
    return this.serial(async () => {
      if (!Array.isArray(args.schedules)) throw new Error('schedules.sync needs { schedules: [...] }');
      if (args.schedules.length > SCHEDULE_LIMITS.maxSchedules) throw new Error(`at most ${SCHEDULE_LIMITS.maxSchedules} schedules`);
      const pausedKeys = new Set(Array.isArray(args.paused) ? args.paused.filter((x): x is string => typeof x === 'string') : []);
      const next: Compiled[] = []; const refused: SchedulesSyncResult['refused'] = []; const seen = new Set<string>();
      for (const raw of args.schedules) {
        const r = raw as { agent?: unknown; id?: unknown };
        try {
          const s = compile(checkSchedule(raw, pausedKeys));
          if (seen.has(s.key)) throw new Error('the same agent and id twice');
          seen.add(s.key); next.push(s);
        } catch (e) { refused.push({ agent: String(r?.agent ?? '').slice(0, 100), id: String(r?.id ?? '').slice(0, 100), error: (e as Error).message }); }
      }
      const now = this.now();
      const marks: Record<string, Mark> = {};
      for (const s of next) marks[s.key] = this.marks[s.key] ?? { watermark: now, lastSlot: null };
      this.list = next; this.marks = marks;
      this.version = typeof args.version === 'string' ? args.version.slice(0, 200) : null;
      this.outbox = this.outbox.filter((f) => seen.has(keyOf(f)));
      await this.save();
      const active = next.filter((s) => !s.paused).length;
      this.log(`schedules: ${next.length} kept (${active} active)${refused.length ? `, ${refused.length} refused: ${refused.map((x) => `${x.agent}/${x.id}: ${x.error}`).join('; ')}` : ''}`);
      this.arm();
      return { count: next.length, next: this.nextIso(now), refused };
    });
  }

  private nextIso(now: number): string | null {
    let best: number | null = null;
    for (const s of this.list) {
      if (s.paused) continue;
      const n = nextSlot(s, Math.max(now, this.marks[s.key]?.watermark ?? now));
      if (n !== null && (best === null || n < best)) best = n;
    }
    return best === null ? null : new Date(best).toISOString();
  }

  /** For meta.hello. */
  summary(): ScheduleSummary {
    return { count: this.list.length, paused: this.list.filter((s) => s.paused).length, next: this.nextIso(this.now()), lastFired: this.lastFired };
  }
  schedules(): Schedule[] { return this.list.map(({ key: _k, c: _c, ...s }) => s); }

  /** One look at the clock: fires what is due, then sends what is waiting. Returns the fires made. */
  tick(): Promise<ScheduleFire[]> {
    return this.serial(async () => {
      const now = this.now();
      const fired: ScheduleFire[] = [];
      let changed = false;
      for (const s of this.list) {
        const m = this.marks[s.key] ?? (this.marks[s.key] = { watermark: now, lastSlot: null });
        if (m.watermark > now + CLOCK.futureResetMs) { this.log(`schedule ${s.key}: its last look is in the future; the clock was changed, starting from now`); m.watermark = now; changed = true; continue; }
        if (now <= m.watermark) continue;
        const from = m.watermark; m.watermark = now; changed = true;
        if (s.paused) continue;
        const grace = graceOf(s);
        const onTime = lastSlot(s, Math.max(from, now - grace), now);
        const missed = onTime === null && s.missed === 'once' ? lastSlot(s, from, now - grace) : null;
        const slot = onTime ?? missed;
        if (s.missed === 'skip' && lastSlot(s, from, now - grace) !== null) this.log(`schedule ${s.key}: missed run(s) skipped`);
        if (slot === null) continue;
        if (missed !== null) this.log(`schedule ${s.key}: missed run(s); firing the latest (${new Date(slot).toISOString()}) once`);
        const f: ScheduleFire = { agent: s.agent, id: s.id, slot: new Date(slot).toISOString() };
        m.lastSlot = f.slot; this.lastFired = f.slot;
        // The latest fire per schedule supersedes one not sent yet (missed: once).
        this.outbox = [...this.outbox.filter((x) => keyOf(x) !== s.key), f];
        fired.push(f);
      }
      if (changed) await this.save();
      for (const f of fired) this.log(`schedule ${keyOf(f)}: firing slot ${f.slot}`);
      return fired;
    }).then(async (fired) => { await this.flush(); return fired; });
  }

  /** Sends the waiting fires, oldest first; keeps any that fail until CLOCK.retryMs later. */
  async flush(force = false): Promise<void> {
    if (this.sending || !this.outbox.length || (!force && this.now() < this.retryAt)) return;
    this.sending = true;
    try {
      for (const f of [...this.outbox]) {
        let drop = false;
        try { await this.o.send(f); drop = true; } catch (e) {
          const status = (e as { status?: number }).status;
          if (typeof status === 'number' && status >= 400 && status < 500 && status !== 429) { drop = true; this.log(`schedule ${keyOf(f)}: AgentKubeApp refused slot ${f.slot} (${(e as Error).message})`); }
          else { this.retryAt = this.now() + CLOCK.retryMs; this.log(`schedule ${keyOf(f)}: could not send slot ${f.slot} (${(e as Error).message}); trying again shortly`); break; }
        }
        if (drop) await this.serial(async () => { this.outbox = this.outbox.filter((x) => !(keyOf(x) === keyOf(f) && x.slot === f.slot)); await this.save(); });
      }
    } finally { this.sending = false; }
  }

  /** Starts the timer: the first look applies the missed-run rule to the time the gateway was stopped. */
  start(): void {
    if (this.running) return;
    this.running = true;
    if (this.list.length) this.log(`schedules: ${this.list.length} kept; next run ${this.nextIso(this.now()) ?? 'none'}`);
    void this.loop();
  }
  stop(): void {
    this.running = false;
    if (this.timer !== null) (this.o.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>)))(this.timer);
    this.timer = null;
  }

  private async loop(): Promise<void> {
    if (!this.running) return;
    try { await this.tick(); } catch (e) { this.log(`schedules: ${(e as Error).message}`); }
    this.arm();
  }

  /** The next look: at the next slot, but never later than CLOCK.maxWaitMs (drift, host sleep) and sooner for a retry. */
  private arm(): void {
    if (!this.running) return;
    if (this.timer !== null) (this.o.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>)))(this.timer);
    const now = this.now();
    const next = this.nextIso(now);
    let wait: number = CLOCK.maxWaitMs;
    if (next) wait = Math.min(wait, Date.parse(next) - now);
    if (this.outbox.length) wait = Math.min(wait, Math.max(0, this.retryAt - now));
    wait = Math.max(CLOCK.minWaitMs, wait);
    const set = this.o.setTimer ?? ((fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; });
    this.timer = set(() => { this.timer = null; void this.loop(); }, wait);
  }
}
