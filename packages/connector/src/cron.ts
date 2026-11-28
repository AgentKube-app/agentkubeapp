// Five-field cron and `every` durations for the gateway clock, self-contained: no runtime dependency. Times are
// read in an IANA time zone through Intl. DST: a local time that does not exist that day (spring forward) is skipped; a
// local time that happens twice (fall back) fires once, at its first occurrence.
import { SCHEDULE_LIMITS } from './wire.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

// ---- every ---------------------------------------------------------------------------------------------------------

const UNITS: Record<string, number> = { s: 1, sec: 1, secs: 1, second: 1, seconds: 1, m: 60, min: 60, mins: 60, minute: 60, minutes: 60, h: 3600, hr: 3600, hrs: 3600, hour: 3600, hours: 3600, d: 86_400, day: 86_400, days: 86_400 };

/** `every` in seconds: a number of seconds, or "30s", "5m", "1h30m", "2 hours", "1d". Throws on anything else or below
 *  30 seconds. */
export function parseEvery(v: unknown): number {
  let secs: number;
  if (typeof v === 'number') secs = v;
  else if (typeof v === 'string') {
    const text = v.trim().toLowerCase();
    if (/^\d+$/.test(text)) secs = Number(text);
    else {
      const re = /(\d+(?:\.\d+)?)\s*([a-z]+)\s*/gy;
      secs = 0; let m: RegExpExecArray | null; let end = 0;
      while ((m = re.exec(text))) {
        const unit = UNITS[m[2]];
        if (!unit) throw new Error(`every: unknown unit "${m[2]}"`);
        secs += Number(m[1]) * unit; end = re.lastIndex;
      }
      if (!text || end !== text.length) throw new Error(`every: "${v}" is not a duration like 30s, 5m, 1h or 1d`);
    }
  } else throw new Error('every must be a duration like 30s, 5m, 1h or 1d');
  if (!Number.isFinite(secs) || secs < SCHEDULE_LIMITS.minEverySeconds) throw new Error(`every must be at least ${SCHEDULE_LIMITS.minEverySeconds} seconds`);
  if (secs > SCHEDULE_LIMITS.maxEverySeconds) throw new Error('every must be at most 366 days');
  return Math.round(secs);
}

// ---- time zones ----------------------------------------------------------------------------------------------------

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short' });
    formatters.set(tz, f);
  }
  return f;
}

/** Whether `tz` is an IANA zone this runtime knows. */
export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try { formatter(tz); return true; } catch { return false; }
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
export interface LocalTime { year: number; month: number; day: number; hour: number; minute: number; weekday: number }

/** The wall-clock time in `tz` at instant `ms`. */
export function localTime(ms: number, tz: string): LocalTime {
  const out: Record<string, string> = {};
  for (const p of formatter(tz).formatToParts(ms)) out[p.type] = p.value;
  return { year: +out.year, month: +out.month, day: +out.day, hour: +out.hour % 24, minute: +out.minute, weekday: WEEKDAYS[out.weekday] ?? 0 };
}

// ---- cron ----------------------------------------------------------------------------------------------------------

export interface Cron { minute: Set<number>; hour: Set<number>; dom: Set<number>; month: Set<number>; dow: Set<number>; domAny: boolean; dowAny: boolean }

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MACROS: Record<string, string> = { '@hourly': '0 * * * *', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@weekly': '0 0 * * 0', '@monthly': '0 0 1 * *', '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *' };

function field(text: string, lo: number, hi: number, names: string[] | null, nameBase: number, label: string): Set<number> {
  const out = new Set<number>();
  const num = (t: string): number => {
    const i = names ? names.indexOf(t.toLowerCase()) : -1;
    if (i >= 0) return i + nameBase;
    if (!/^\d+$/.test(t)) throw new Error(`cron ${label}: "${t}" is not a number`);
    return Number(t);
  };
  for (const part of text.split(',')) {
    const [range, stepText, extra] = part.split('/');
    if (extra !== undefined || !range) throw new Error(`cron ${label}: "${part}" is not valid`);
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1) throw new Error(`cron ${label}: step "${stepText}" is not valid`);
    let a: number; let b: number;
    if (range === '*') { a = lo; b = hi; }
    else if (range.includes('-')) { const [x, y] = range.split('-'); a = num(x); b = num(y); }
    else { a = num(range); b = stepText === undefined ? a : hi; }
    if (a < lo || b > hi || a > b) throw new Error(`cron ${label}: "${part}" is out of range ${lo}-${hi}`);
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return out;
}

/** Five fields: minute hour day-of-month month day-of-week (0 or 7 is Sunday; names allowed), or a macro like @daily.
 *  As in Vixie cron, when both day fields are restricted a day matching either runs. */
export function parseCron(expr: unknown): Cron {
  if (typeof expr !== 'string') throw new Error('cron must be text like "0 7 * * *"');
  const text = MACROS[expr.trim().toLowerCase()] ?? expr.trim();
  const f = text.split(/\s+/);
  if (f.length !== 5) throw new Error(`cron needs 5 fields (minute hour day month weekday), got ${f.length}`);
  const dow = field(f[4], 0, 7, DAYS, 0, 'weekday');
  if (dow.has(7)) { dow.delete(7); dow.add(0); }
  return {
    minute: field(f[0], 0, 59, null, 0, 'minute'), hour: field(f[1], 0, 23, null, 0, 'hour'), dom: field(f[2], 1, 31, null, 0, 'day'),
    month: field(f[3], 1, 12, MONTHS, 1, 'month'), dow, domAny: f[2] === '*', dowAny: f[4] === '*',
  };
}

const dayMatches = (c: Cron, t: LocalTime) => {
  if (!c.month.has(t.month)) return false;
  const d = c.dom.has(t.day); const w = c.dow.has(t.weekday);
  if (c.domAny && c.dowAny) return true;
  if (c.domAny) return w;
  if (c.dowAny) return d;
  return d || w;
};
const sameMinute = (a: LocalTime, b: LocalTime) => a.year === b.year && a.month === b.month && a.day === b.day && a.hour === b.hour && a.minute === b.minute;

/** How far ahead a search looks before it gives up (an expression that never matches, like 30 February). */
const HORIZON = 5 * 366 * 24 * HOUR;

/** The first instant strictly after `afterMs` (whole minutes) when `c` matches in `tz`, or null within five years. */
export function nextCron(c: Cron, tz: string, afterMs: number, horizonMs = HORIZON): number | null {
  let t = Math.floor(afterMs / MINUTE) * MINUTE + MINUTE;
  const end = afterMs + horizonMs;
  while (t <= end) {
    const l = localTime(t, tz);
    // Wrong day or hour: on to the next local hour (stepping by hours stays right across DST changes).
    if (!dayMatches(c, l) || !c.hour.has(l.hour)) { t += (60 - l.minute) * MINUTE; continue; }
    if (!c.minute.has(l.minute)) {
      let m = l.minute + 1; while (m < 60 && !c.minute.has(m)) m++;
      t += (m - l.minute) * MINUTE; continue;
    }
    // Fall back: the same local minute an hour earlier means this is its second occurrence; it already fired.
    if (sameMinute(localTime(t - HOUR, tz), l)) { t += MINUTE; continue; }
    return t;
  }
  return null;
}

/** The last instant in (afterMs, uptoMs] when `c` matches, or null. Looks back in growing windows, so a long sleep costs
 *  little. */
export function lastCron(c: Cron, tz: string, afterMs: number, uptoMs: number): number | null {
  if (uptoMs <= afterMs) return null;
  for (const w of [HOUR, 26 * HOUR, 32 * 24 * HOUR, 367 * 24 * HOUR, HORIZON]) {
    const from = Math.max(afterMs, uptoMs - w);
    let s = nextCron(c, tz, from, uptoMs - from);
    if (s !== null && s <= uptoMs) {
      for (;;) { const n = nextCron(c, tz, s, uptoMs - s); if (n === null || n > uptoMs) return s; s = n; }
    }
    if (from === afterMs) return null;
  }
  return null;
}
