// `schedules:` in the frontmatter, and the slot arithmetic the gateway and the engine share.
import { describe, expect, it } from 'vitest';
import { checkSchedules, everySeconds, nextSlot, parseAgent, parseCron, serializeAgent, slotsBetween } from '../src/index.js';

const file = (schedules: string) => `---
name: poster
description: Makes the daily post
${schedules}
---

# Step 1: Make
Make the post.
- else -> resolve
`;

describe('schedules in the frontmatter', () => {
  it('parses every and cron entries and round-trips', () => {
    const r = parseAgent(file(`schedules:
  - id: morning-post
    cron: "0  7 * * *"
    tz: America/Chicago
    say: "Make today's prayer-times post."
    deliver: inbox
  - id: quick
    every: 30s
    say: Ping
    missed: skip`));
    expect(r.diagnostics.filter((d) => d.level === 'error')).toEqual([]);
    expect(r.agent!.frontmatter.schedules).toEqual([
      { id: 'morning-post', cron: '0 7 * * *', tz: 'America/Chicago', say: "Make today's prayer-times post.", deliver: 'inbox' },
      { id: 'quick', every: '30s', say: 'Ping', missed: 'skip' },
    ]);
    const again = parseAgent(serializeAgent(r.agent!));
    expect(again.agent!.frontmatter.schedules).toEqual(r.agent!.frontmatter.schedules);
  });

  it('reports every problem', () => {
    const errs = checkSchedules([
      { id: 'a', every: '10s', say: 'x' },
      { id: 'a', every: '1m', say: 'x' },
      { id: 'b', every: '1m', cron: '* * * * *', say: 'x' },
      { id: 'c', say: 'x' },
      { id: 'd', cron: '* * *', say: 'x' },
      { id: 'e', cron: '0 7 * * *', tz: 'Mars/Olympus', say: 'x' },
      { id: 'f', every: '1m' },
      { id: 'g', every: '1m', say: 'x', deliver: 'email', missed: 'all' },
      { id: 'bad id!', every: '1m', say: 'x' },
      { id: 'h', every: 'soon', say: 'x', colour: 'red' },
    ]).errors;
    expect(errs).toEqual([
      'schedule "a": every must be at least 30s',
      'schedule "a": the id is used twice',
      'schedule "b" needs exactly one of every or cron',
      'schedule "c" needs exactly one of every or cron',
      'schedule "d": cron must be five fields (minute hour day month weekday), for example "0 7 * * *"',
      'schedule "e": tz must be a time zone name like America/Chicago',
      'schedule "f" needs say: the message the scheduled run starts with',
      'schedule "g": deliver must be files or inbox',
      'schedule "g": missed must be once or skip',
      'schedules[9] needs an id of letters, digits, - and _ (up to 64)',
      'schedules[10]: unknown key "colour" (id, every, cron, tz, say, deliver, team, missed)',
      'schedule "h": every must be a duration like 30s, 5m, 2h or 1d',
    ]);
    expect(checkSchedules({ id: 'x' }).errors[0]).toMatch(/must be a list/);
    expect(parseAgent(file('schedules:\n  - { id: x, every: 5s, say: hi }')).agent).toBeNull();
  });

  it('durations', () => {
    expect(everySeconds('30s')).toBe(30);
    expect(everySeconds('1h30m')).toBe(5400);
    expect(everySeconds('2d')).toBe(172800);
    expect(everySeconds(45)).toBe(45);
    expect(everySeconds('1 h')).toBe(3600);
    expect(everySeconds('1w')).toBeNull();
  });
});

describe('slots', () => {
  it('every: whole multiples of the period since the epoch', () => {
    const t = Date.parse('2026-11-19T10:00:10Z');
    expect(new Date(nextSlot({ every: '30s' }, t)!).toISOString()).toBe('2026-11-19T10:00:30.000Z');
    expect(new Date(nextSlot({ every: '30s' }, Date.parse('2026-11-19T10:00:30Z'))!).toISOString()).toBe('2026-11-19T10:01:00.000Z');
    expect(slotsBetween({ every: '1m' }, Date.parse('2026-11-19T10:00:00Z'), Date.parse('2026-11-19T10:03:30Z')).map((x) => new Date(x).toISOString().slice(11, 16))).toEqual(['10:01', '10:02', '10:03']);
  });

  it('cron in a time zone, with day-of-week and day-of-month', () => {
    const t = Date.parse('2026-11-19T12:00:00Z'); // 06:00 in Chicago (CST, UTC-6)
    expect(new Date(nextSlot({ cron: '0 7 * * *', tz: 'America/Chicago' }, t)!).toISOString()).toBe('2026-11-19T13:00:00.000Z');
    expect(new Date(nextSlot({ cron: '0 7 * * *' }, t)!).toISOString()).toBe('2026-11-20T07:00:00.000Z');
    expect(new Date(nextSlot({ cron: '*/15 * * * *' }, t)!).toISOString()).toBe('2026-11-19T12:15:00.000Z');
    // 2026-11-19 is a Thursday: the next Monday 09:30 UTC is the 23rd.
    expect(new Date(nextSlot({ cron: '30 9 * * mon' }, t)!).toISOString()).toBe('2026-11-23T09:30:00.000Z');
    expect(new Date(nextSlot({ cron: '0 0 1 jan *' }, t)!).toISOString()).toBe('2027-01-01T00:00:00.000Z');
    // A half-hour zone: 07:00 in Kolkata (UTC+5:30) is 01:30 UTC.
    expect(new Date(nextSlot({ cron: '0 7 * * *', tz: 'Asia/Kolkata' }, t)!).toISOString()).toBe('2026-11-20T01:30:00.000Z');
    expect(nextSlot({ cron: '0 0 30 2 *' }, t)).toBeNull();
  });

  it('parseCron', () => {
    expect(parseCron('0 7 * * 7')!.dow.has(0)).toBe(true);
    expect(parseCron('1-5/2 * * * *')!.minute).toEqual(new Set([1, 3, 5]));
    expect(parseCron('60 * * * *')).toBeNull();
    expect(parseCron('* * * *')).toBeNull();
  });
});
