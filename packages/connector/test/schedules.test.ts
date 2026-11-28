// The gateway clock with a fake clock: every-30s fires once per slot, a restart never fires a slot twice, the
// missed-run rule (once vs skip), cron in a time zone across both DST changes, pause, clock drift and sending.
import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lastCron, nextCron, parseCron, parseEvery } from '../src/cron.js';
import { CLOCK, ScheduleClock, checkSchedule, schedulesFile } from '../src/schedules.js';
import { Runner } from '../src/runner.js';
import type { ScheduleFire } from '../src/wire.js';

const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'akc-sched-'));
const T0 = Date.UTC(2026, 10, 19, 12, 0, 0); // a whole multiple of 30 s

function clock(dataDir = tmp(), start = T0, send?: (f: ScheduleFire) => Promise<void>) {
  const t = { now: start };
  const sent: ScheduleFire[] = [];
  const logs: string[] = [];
  const c = new ScheduleClock({ dataDir, now: () => t.now, log: (m) => logs.push(m), send: send ?? (async (f) => { sent.push(f); }) });
  /** Advances the fake clock second by second, looking each `stepMs`. */
  const run = async (ms: number, stepMs = 1000) => { const end = t.now + ms; while (t.now < end) { t.now = Math.min(end, t.now + stepMs); await c.tick(); } };
  return { c, t, sent, logs, run, dataDir };
}
const every30 = { agent: 'poster', id: 'morning', every: '30s' };

describe('every and cron parsing', () => {
  it('reads durations and refuses below 30 s', () => {
    expect(parseEvery('30s')).toBe(30);
    expect(parseEvery('5m')).toBe(300);
    expect(parseEvery('1h30m')).toBe(5400);
    expect(parseEvery('2 hours')).toBe(7200);
    expect(parseEvery(60)).toBe(60);
    expect(() => parseEvery('10s')).toThrow(/at least 30/);
    expect(() => parseEvery('soon')).toThrow();
    expect(() => parseCron('0 7 * *')).toThrow(/5 fields/);
    expect(() => parseCron('60 * * * *')).toThrow(/range/);
    expect(parseCron('0 7 * * mon-fri').dow).toEqual(new Set([1, 2, 3, 4, 5]));
    expect(parseCron('*/15 * * * 7').dow).toEqual(new Set([0]));
  });

  it('checks a synced entry: one of every/cron, a known zone, missed once by default', () => {
    expect(checkSchedule(every30)).toMatchObject({ every: 30, tz: 'UTC', missed: 'once', paused: false });
    expect(checkSchedule({ agent: 'a', id: 'b', cron: '0 7 * * *', tz: 'America/Chicago', missed: 'skip' })).toMatchObject({ cron: '0 7 * * *', missed: 'skip' });
    expect(() => checkSchedule({ agent: 'a', id: 'b' })).toThrow(/exactly one/);
    expect(() => checkSchedule({ agent: 'a', id: 'b', every: '1m', cron: '* * * * *' })).toThrow(/exactly one/);
    expect(() => checkSchedule({ agent: 'a', id: 'b', cron: '0 7 * * *', tz: 'Mars/Base' })).toThrow(/time zone/);
    expect(checkSchedule(every30, new Set(['poster/morning'])).paused).toBe(true);
  });

  it('cron in a time zone: daily 7:00 in Chicago, across both DST changes', () => {
    const c = parseCron('0 7 * * *');
    // 2026-03-08 is spring forward in Chicago (CST -6 to CDT -5); 7:00 CDT is 12:00 UTC.
    expect(new Date(nextCron(c, 'America/Chicago', Date.UTC(2026, 2, 7, 14))!).toISOString()).toBe('2026-03-08T12:00:00.000Z');
    expect(new Date(nextCron(c, 'America/Chicago', Date.UTC(2026, 2, 6, 14))!).toISOString()).toBe('2026-03-07T13:00:00.000Z');
    // 2:30 does not exist on 2026-03-08: that day is skipped.
    const c230 = parseCron('30 2 * * *');
    expect(new Date(nextCron(c230, 'America/Chicago', Date.UTC(2026, 2, 7, 12))!).toISOString()).toBe('2026-03-09T07:30:00.000Z');
    // 2026-11-01 fall back: 1:30 happens twice; it fires once, at the first (CDT, 06:30 UTC).
    const c130 = parseCron('30 1 * * *');
    const first = nextCron(c130, 'America/Chicago', Date.UTC(2026, 10, 1, 0))!;
    expect(new Date(first).toISOString()).toBe('2026-11-01T06:30:00.000Z');
    expect(new Date(nextCron(c130, 'America/Chicago', first)!).toISOString()).toBe('2026-11-02T07:30:00.000Z');
    // A zone with a half-hour offset, weekdays only.
    expect(new Date(nextCron(parseCron('0 9 * * mon-fri'), 'Asia/Kolkata', Date.UTC(2026, 10, 20, 4))!).toISOString()).toBe('2026-11-23T03:30:00.000Z');
    // Never matches: null, quickly.
    expect(nextCron(parseCron('0 0 30 2 *'), 'UTC', T0)).toBeNull();
    // The latest slot over a long gap.
    expect(new Date(lastCron(c, 'America/Chicago', Date.UTC(2026, 0, 1), Date.UTC(2026, 5, 1))!).toISOString()).toBe('2026-05-31T12:00:00.000Z');
  });
});

describe('ScheduleClock', () => {
  it('every 30 s fires 3 times in 90 s, once per slot, and saves owner-only', async () => {
    const k = clock();
    const r = await k.c.sync({ schedules: [every30] });
    expect(r).toMatchObject({ count: 1, refused: [], next: new Date(T0 + 30_000).toISOString() });
    await k.run(90_000);
    expect(k.sent.map((f) => f.slot)).toEqual([1, 2, 3].map((i) => new Date(T0 + i * 30_000).toISOString()));
    expect(k.sent[0]).toEqual({ agent: 'poster', id: 'morning', slot: new Date(T0 + 30_000).toISOString() });
    expect(statSync(schedulesFile(k.dataDir)).mode & 0o777).toBe(0o600);
    expect(k.c.summary()).toMatchObject({ count: 1, paused: 0, next: new Date(T0 + 120_000).toISOString(), lastFired: new Date(T0 + 90_000).toISOString() });
  });

  it('a restart never fires a slot twice', async () => {
    const k = clock();
    await k.c.sync({ schedules: [every30] });
    await k.run(60_000);
    expect(k.sent).toHaveLength(2);
    // Started again 5 s later, from the same file: the slot at 60 s is not fired again.
    const k2 = clock(k.dataDir, k.t.now + 5_000);
    await k2.c.tick();
    expect(k2.sent).toEqual([]);
    await k2.run(30_000);
    expect(k2.sent.map((f) => f.slot)).toEqual([new Date(T0 + 90_000).toISOString()]);
    // Even when the clock is set back a little, nothing fires twice.
    k2.t.now -= 40_000; await k2.run(35_000);
    expect(k2.sent).toHaveLength(1);
  });

  it('missed runs after a stop: once fires only the latest missed slot, skip fires none', async () => {
    const d = tmp();
    const k = clock(d);
    await k.c.sync({ schedules: [every30, { agent: 'poster', id: 'quiet', every: '30s', missed: 'skip' }] });
    await k.run(30_000);
    expect(k.sent).toHaveLength(2);
    // Off for ten minutes, back 20 s after a slot (past the grace: half of 30 s).
    const k2 = clock(d, T0 + 30_000 + 600_000 + 20_000);
    await k2.c.tick();
    expect(k2.sent).toEqual([{ agent: 'poster', id: 'morning', slot: new Date(T0 + 630_000).toISOString() }]);
    expect(k2.logs.join('\n')).toMatch(/missed run\(s\) skipped/);
    // Then both carry on normally.
    await k2.run(30_000);
    expect(k2.sent.slice(1).map((f) => f.id).sort()).toEqual(['morning', 'quiet']);
  });

  it('a long host sleep is handled like a stop; a slot seen late but within the grace is on time', async () => {
    const k = clock();
    await k.c.sync({ schedules: [{ agent: 'a', id: 'skip', every: '30s', missed: 'skip' }] });
    k.t.now += 30_000 + 10_000; await k.c.tick(); // 10 s late, under half the interval
    expect(k.sent).toHaveLength(1);
    k.t.now += 3_600_000 + 10_000; await k.c.tick(); // an hour asleep, waking 20 s after a slot
    expect(k.sent).toHaveLength(1);
  });

  it('a new schedule starts from now; a removed one is forgotten', async () => {
    const k = clock();
    await k.c.sync({ schedules: [every30] });
    k.t.now += 3_600_000;
    await k.c.sync({ schedules: [every30, { agent: 'b', id: 'new', every: '1m' }] });
    await k.c.tick();
    // The old one fires its latest missed slot once; the new one has nothing before it was added.
    expect(k.sent.map((f) => f.agent)).toEqual(['poster']);
    await k.c.sync({ schedules: [] });
    expect(JSON.parse(readFileSync(schedulesFile(k.dataDir), 'utf8'))).toMatchObject({ schedules: [], marks: {} });
  });

  it('pause stops fires, and resuming does not fire what was paused over', async () => {
    const k = clock();
    await k.c.sync({ schedules: [every30] });
    await k.run(30_000);
    await k.c.sync({ schedules: [{ ...every30, paused: true }] });
    await k.run(120_000);
    expect(k.sent).toHaveLength(1);
    expect(k.c.summary()).toMatchObject({ paused: 1, next: null });
    await k.c.sync({ schedules: [every30], paused: [] });
    await k.run(30_000);
    expect(k.sent.map((f) => f.slot)).toEqual([T0 + 30_000, T0 + 180_000].map((x) => new Date(x).toISOString()));
    // The list form of paused works too.
    await k.c.sync({ schedules: [every30], paused: ['poster/morning'] });
    expect(k.c.schedules()[0].paused).toBe(true);
  });

  it('cron with a time zone fires at the local time', async () => {
    const start = Date.UTC(2026, 10, 19, 12, 59, 30); // 6:59:30 CST
    const k = clock(tmp(), start);
    await k.c.sync({ schedules: [{ agent: 'a', id: 'daily', cron: '0 7 * * *', tz: 'America/Chicago' }] });
    await k.run(60_000);
    expect(k.sent.map((f) => f.slot)).toEqual(['2026-11-19T13:00:00.000Z']);
  });

  it('keeps fires it could not send and sends them again; drops the ones AgentKubeApp refuses', async () => {
    let fail: number | 'net' | null = 'net';
    const sent: ScheduleFire[] = [];
    const k = clock(tmp(), T0, async (f) => {
      if (fail === 'net') throw new Error('offline');
      if (typeof fail === 'number') throw Object.assign(new Error('unknown schedule'), { status: fail });
      sent.push(f);
    });
    await k.c.sync({ schedules: [every30] });
    await k.run(60_000);
    expect(sent).toEqual([]);
    // Only the latest unsent fire is kept (missed: once).
    expect(JSON.parse(readFileSync(schedulesFile(k.dataDir), 'utf8')).outbox).toHaveLength(1);
    fail = null; k.t.now += CLOCK.retryMs; await k.c.tick();
    expect(sent.map((f) => f.slot)).toEqual([new Date(T0 + 60_000).toISOString()]);
    fail = 404; await k.run(30_000);
    expect(JSON.parse(readFileSync(schedulesFile(k.dataDir), 'utf8')).outbox).toEqual([]);
  });

  it('refuses broken entries but keeps the rest', async () => {
    const k = clock();
    const r = await k.c.sync({ schedules: [every30, { agent: 'x', id: 'fast', every: '5s' }, every30] });
    expect(r.count).toBe(1);
    expect(r.refused.map((x) => x.error)).toEqual([expect.stringMatching(/at least 30/), 'the same agent and id twice']);
    await expect(k.c.sync({})).rejects.toThrow(/schedules/);
  });

  it('the timer looks again at the next slot, never later than the cap', async () => {
    const t = { now: T0 };
    const waits: number[] = [];
    const c = new ScheduleClock({ dataDir: tmp(), now: () => t.now, send: async () => undefined, setTimer: (_f, ms) => { waits.push(ms); return 1; }, clearTimer: () => undefined });
    c.start();
    await c.sync({ schedules: [every30] });
    await new Promise((r) => setTimeout(r, 10));
    expect(waits.at(-1)).toBe(CLOCK.maxWaitMs);
    t.now = T0 + 25_000; await c.sync({ schedules: [every30] });
    expect(waits.at(-1)).toBe(5_000);
    c.stop();
  });

  it('schedules.sync through the runner, and meta.hello reports the count and next run', async () => {
    const dataDir = tmp();
    const k = clock(dataDir);
    const runner = new Runner({ dataDir, schedules: k.c });
    expect(k.c.version).toBeNull();
    expect(await runner.handle('schedules.sync', { org: 'o1', version: 'v7', schedules: [every30] })).toMatchObject({ count: 1 });
    expect(k.c.version).toBe('v7');
    expect(clock(dataDir).c.version).toBe('v7'); // kept on disk, reported with each poll
    expect(await runner.handle('meta.hello', {})).toMatchObject({ schedules: { count: 1, paused: 0, next: new Date(T0 + 30_000).toISOString() } });
    await expect(new Runner({ dataDir: tmp() }).handle('schedules.sync', { schedules: [] })).rejects.toThrow(/not available/);
  });
});
