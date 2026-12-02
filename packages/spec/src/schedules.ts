// Scheduled runs: the `schedules:` list in an agent file's
// frontmatter, its checks, and the time arithmetic both ends use (the gateway's clock and the engine's "next run").
// Pure: no Node APIs, so the console, the connector bundle and the runtime can all import it.

/** One entry of `schedules:` as the agent file holds it. Exactly one of `every` and `cron`. */
export interface Schedule {
  /** Unique within the agent: letters, digits, - and _. */
  id: string;
  /** A duration, 30 s at least: "30s", "5m", "2h", "1d", or combined ("1h30m"). */
  every?: string;
  /** Standard five fields: minute hour day-of-month month day-of-week, read in `tz`. */
  cron?: string;
  /** IANA time zone for `cron` (default UTC). */
  tz?: string;
  /** The first message of the scheduled conversation. */
  say: string;
  /** Where the result is announced: saved to files (default) or an Inbox item. */
  deliver?: 'files' | 'inbox';
  /** X4 (2-4): with `deliver: inbox`, the hand-off team that gets the item (a team id; default: the agent's hand-off team). */
  team?: string;
  /** After the gateway was down: fire the last missed slot once (default), or skip it. */
  missed?: 'once' | 'skip';
}

export const SCHEDULE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
export const MIN_EVERY_SECONDS = 30;
export const MAX_EVERY_SECONDS = 366 * 86_400;
export const MAX_SCHEDULES_PER_AGENT = 20;
export const MAX_SAY_LENGTH = 4000;

const UNIT: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86_400 };

/** Seconds of an `every` value ("30s", "1h30m", or a bare number of seconds), or null when it is not one. */
export function everySeconds(v: unknown): number | null {
  if (typeof v === 'number') return Number.isInteger(v) && v > 0 ? v : null;
  if (typeof v !== 'string') return null;
  const t = v.trim().toLowerCase().replace(/\s+/g, '');
  if (/^\d+$/.test(t)) return Number(t) || null;
  if (!/^(\d+[smhd])+$/.test(t)) return null;
  let total = 0;
  for (const m of t.matchAll(/(\d+)([smhd])/g)) total += Number(m[1]) * UNIT[m[2]];
  return total || null;
}

// ---- cron ----------------------------------------------------------------------------------------------------------

export interface CronFields { minute: Set<number>; hour: Set<number>; dom: Set<number>; month: Set<number>; dow: Set<number>; domAny: boolean; dowAny: boolean }

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function field(src: string, lo: number, hi: number, names?: string[], nameBase = 0): Set<number> | null {
  const out = new Set<number>();
  const num = (s: string): number | null => {
    const n = names?.indexOf(s.toLowerCase()) ?? -1;
    if (n >= 0) return n + nameBase;
    return /^\d+$/.test(s) ? Number(s) : null;
  };
  for (const part of src.split(',')) {
    const m = /^(\*|[A-Za-z0-9]+(?:-[A-Za-z0-9]+)?)(?:\/(\d+))?$/.exec(part);
    if (!m) return null;
    const step = m[2] !== undefined ? Number(m[2]) : 1;
    if (!step) return null;
    let a: number | null; let b: number | null;
    if (m[1] === '*') { a = lo; b = hi; }
    else if (m[1].includes('-')) { const [x, y] = m[1].split('-'); a = num(x); b = num(y); }
    else { a = num(m[1]); b = m[2] !== undefined ? hi : a; }
    if (a === null || b === null || a < lo || b > hi || a > b) return null;
    for (let i = a; i <= b; i += step) out.add(i);
  }
  return out.size ? out : null;
}

/** A standard five-field cron expression, or null. Day of week 0-7 (0 and 7 are Sunday); names (jan, mon) are allowed. */
export function parseCron(expr: unknown): CronFields | null {
  if (typeof expr !== 'string') return null;
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const minute = field(parts[0], 0, 59);
  const hour = field(parts[1], 0, 23);
  const dom = field(parts[2], 1, 31);
  const month = field(parts[3], 1, 12, MONTHS, 1);
  const dow0 = field(parts[4], 0, 7, DAYS);
  if (!minute || !hour || !dom || !month || !dow0) return null;
  const dow = new Set([...dow0].map((d) => (d === 7 ? 0 : d)));
  return { minute, hour, dom, month, dow, domAny: parts[2] === '*', dowAny: parts[4] === '*' };
}

/** An IANA time zone name the platform knows (UTC included). */
export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz.trim() || tz.length > 64) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
/** Wall-clock parts of an instant in a time zone. */
function wall(ms: number, tz: string): { month: number; day: number; hour: number; minute: number; dow: number } {
  let f = fmtCache.get(tz);
  if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short' }); fmtCache.set(tz, f); }
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(new Date(ms))) p[x.type] = x.value;
  return { month: Number(p.month), day: Number(p.day), hour: Number(p.hour) % 24, minute: Number(p.minute), dow: DAYS.indexOf((p.weekday ?? '').slice(0, 3).toLowerCase()) };
}

const MINUTE = 60_000;

/** The first cron slot strictly after `after` (ms), or null when none comes within five years. */
export function nextCron(c: CronFields, tz: string, after: number): number | null {
  let t = Math.floor(after / MINUTE) * MINUTE + MINUTE;
  const end = after + 5 * 366 * 86_400_000;
  while (t <= end) {
    const w = wall(t, tz);
    const dayOk = c.domAny && c.dowAny ? true : c.domAny ? c.dow.has(w.dow) : c.dowAny ? c.dom.has(w.day) : c.dom.has(w.day) || c.dow.has(w.dow);
    if (!c.month.has(w.month) || !dayOk || !c.hour.has(w.hour)) { t += (60 - w.minute) * MINUTE; continue; } // the next local hour
    if (c.minute.has(w.minute)) return t;
    t += MINUTE;
  }
  return null;
}

/** The first slot of a schedule strictly after `after` (ms since the epoch), or null. `every` slots are whole multiples of
 *  the period since the Unix epoch, so every gateway and the engine agree on them. */
export function nextSlot(s: Pick<Schedule, 'every' | 'cron' | 'tz'>, after: number | Date): number | null {
  const at = typeof after === 'number' ? after : after.getTime();
  if (s.every !== undefined) {
    const sec = everySeconds(s.every);
    if (!sec) return null;
    const p = sec * 1000;
    return Math.floor(at / p) * p + p;
  }
  const c = parseCron(s.cron);
  return c ? nextCron(c, s.tz || 'UTC', at) : null;
}

/** The slots in (from, to], oldest first, at most `max` (the newest ones are kept when there are more). */
export function slotsBetween(s: Pick<Schedule, 'every' | 'cron' | 'tz'>, from: number, to: number, max = 1000): number[] {
  const out: number[] = [];
  let t = from;
  for (let i = 0; i < 100_000; i++) {
    const n = nextSlot(s, t);
    if (n === null || n > to) break;
    out.push(n); if (out.length > max) out.shift();
    t = n;
  }
  return out;
}

/** A slot as it travels (ISO 8601, UTC, milliseconds). */
export const slotText = (ms: number) => new Date(ms).toISOString();

// ---- the frontmatter list ------------------------------------------------------------------------------------------

/** The `schedules:` value checked: the clean list and one message per problem. */
export function checkSchedules(v: unknown): { schedules: Schedule[]; errors: string[] } {
  const errors: string[] = [];
  if (v === undefined || v === null) return { schedules: [], errors };
  if (!Array.isArray(v)) return { schedules: [], errors: ['frontmatter "schedules" must be a list, for example - { id: morning, every: 1h, say: "…" }'] };
  if (v.length > MAX_SCHEDULES_PER_AGENT) errors.push(`schedules: at most ${MAX_SCHEDULES_PER_AGENT} per agent`);
  const out: Schedule[] = [];
  const ids = new Set<string>();
  v.slice(0, MAX_SCHEDULES_PER_AGENT).forEach((raw, i) => {
    const where = `schedules[${i + 1}]`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { errors.push(`${where} must be a mapping with id, every or cron, and say`); return; }
    const r = raw as Record<string, unknown>;
    const known = ['id', 'every', 'cron', 'tz', 'say', 'deliver', 'team', 'missed'];
    for (const k of Object.keys(r)) if (!known.includes(k)) errors.push(`${where}: unknown key "${k}" (${known.join(', ')})`);
    const id = typeof r.id === 'string' ? r.id.trim() : typeof r.id === 'number' ? String(r.id) : '';
    const name = id ? `schedule "${id}"` : where;
    let ok = true;
    if (!SCHEDULE_ID.test(id)) { errors.push(`${where} needs an id of letters, digits, - and _ (up to 64)`); ok = false; }
    else if (ids.has(id)) { errors.push(`${name}: the id is used twice`); ok = false; }
    else ids.add(id);
    const hasEvery = r.every !== undefined && r.every !== null && r.every !== '';
    const hasCron = r.cron !== undefined && r.cron !== null && r.cron !== '';
    if (hasEvery === hasCron) { errors.push(`${name} needs exactly one of every or cron`); ok = false; }
    let every: string | undefined;
    if (hasEvery) {
      const sec = everySeconds(r.every);
      if (!sec) { errors.push(`${name}: every must be a duration like 30s, 5m, 2h or 1d`); ok = false; }
      else if (sec < MIN_EVERY_SECONDS) { errors.push(`${name}: every must be at least ${MIN_EVERY_SECONDS}s`); ok = false; }
      else if (sec > MAX_EVERY_SECONDS) { errors.push(`${name}: every must be at most 366d`); ok = false; }
      else every = typeof r.every === 'number' ? `${r.every}s` : String(r.every).trim();
    }
    let cron: string | undefined;
    if (hasCron) {
      if (!parseCron(r.cron)) { errors.push(`${name}: cron must be five fields (minute hour day month weekday), for example "0 7 * * *"`); ok = false; }
      else cron = String(r.cron).trim().split(/\s+/).join(' ');
    }
    let tz: string | undefined;
    if (r.tz !== undefined && r.tz !== null && r.tz !== '') {
      if (!isTimeZone(r.tz)) { errors.push(`${name}: tz must be a time zone name like America/Chicago`); ok = false; }
      else tz = String(r.tz);
    }
    const say = typeof r.say === 'string' ? r.say.trim() : '';
    if (!say) { errors.push(`${name} needs say: the message the scheduled run starts with`); ok = false; }
    else if (say.length > MAX_SAY_LENGTH) { errors.push(`${name}: say is longer than ${MAX_SAY_LENGTH} characters`); ok = false; }
    if (r.deliver !== undefined && r.deliver !== 'files' && r.deliver !== 'inbox') { errors.push(`${name}: deliver must be files or inbox`); ok = false; }
    if (r.missed !== undefined && r.missed !== 'once' && r.missed !== 'skip') { errors.push(`${name}: missed must be once or skip`); ok = false; }
    // X4 (2-4): the hand-off team that gets a `deliver: inbox` run's item
    let team: string | undefined;
    if (r.team !== undefined && r.team !== null && r.team !== '') {
      if (typeof r.team !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(r.team.trim())) { errors.push(`${name}: team must be a team id (letters, digits and dashes)`); ok = false; }
      else if (r.deliver !== 'inbox') { errors.push(`${name}: team goes with deliver: inbox`); ok = false; }
      else team = r.team.trim();
    }
    if (!ok) return;
    out.push({
      id, ...(every ? { every } : {}), ...(cron ? { cron } : {}), ...(tz ? { tz } : {}), say,
      ...(r.deliver ? { deliver: r.deliver as Schedule['deliver'] } : {}), ...(team ? { team } : {}), ...(r.missed ? { missed: r.missed as Schedule['missed'] } : {}),
    });
  });
  return { schedules: out, errors };
}

// ---- the wire between the engine and the gateway -------------------------------------------------------------------
// The shapes of packages/connector/src/wire.ts (SyncedSchedule, SchedulesSyncArgs, ScheduleFire, EventsRequest), kept here
// too so the engine does not depend on the connector's build.

/** The work operation that hands the gateway the organization's whole schedule list. */
export const SCHEDULES_SYNC_OP = 'schedules.sync';
/** The connector's own signed POST for events (schedule.fire). */
export const EVENTS_PATH = '/connector/v1/events';

/** One schedule as the engine syncs it. `paused`: kept, never fired. */
export interface SyncedScheduleEntry { agent: string; id: string; every?: string; cron?: string; tz?: string; missed: 'once' | 'skip'; paused?: boolean }
/** schedules.sync's args. `version` is what the gateway reports back (PollRequest.schedulesVersion) so the engine knows it
 *  holds the current list. */
export interface SchedulesSyncPayload { org: string; version: string; schedules: SyncedScheduleEntry[] }
/** gateway → engine: a slot came due. `slot` is the ISO time it was due at. */
export interface ScheduleFireEvent { type: 'schedule.fire'; agent: string; id: string; slot: string }
