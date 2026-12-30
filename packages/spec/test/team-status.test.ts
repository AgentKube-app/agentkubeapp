// What a team's workers are doing: the state decided in one place, and the words every surface shows.
import { describe, expect, it } from 'vitest';
import { teamActivityText, teamStateText, teamSummaryText, teamWorkerState } from '../src/index.js';

const now = Date.parse('2026-12-28T14:32:00Z');
const ago = (s: number) => new Date(now - s * 1000).toISOString();
const state = (o: Partial<Parameters<typeof teamWorkerState>[0]>) => teamWorkerState({ status: 'running', idleMinutes: 15, now, ...o });

describe('a team\'s status', () => {
  it('working, quiet after 10 minutes, ended after the gateway\'s idle time, working again after an activity', () => {
    expect(state({ at: ago(20) })).toBe('working');
    expect(state({ at: ago(599) })).toBe('working');
    expect(state({ at: ago(600) })).toBe('quiet');
    expect(state({ at: ago(899) })).toBe('quiet');
    expect(state({ at: ago(900) })).toBe('ended');
    expect(state({ at: ago(300), idleMinutes: 5 })).toBe('ended');
    expect(state({ at: ago(1800), idleMinutes: 60 })).toBe('quiet');
  });
  it('a running tool is activity, a worker that waits for a person never ends, a result stays', () => {
    expect(state({ at: ago(3600), running: true })).toBe('working');
    expect(state({ at: ago(3600), waiting: true })).toBe('waiting');
    expect(state({ status: 'done', at: ago(3600) })).toBe('done');
    expect(state({ status: 'failed', at: ago(3600), waiting: true })).toBe('failed');
    expect(state({})).toBe('working');
  });
  it('the words', () => {
    const w = { status: 'running', activity: { at: ago(720), kind: 'tool' as const, text: 'Ran pulse-docs-links' } };
    expect(teamStateText({ ...w, state: 'quiet' }, now, 'console')).toBe('No activity for 12 minutes');
    expect(teamStateText({ ...w, state: 'ended' }, now, 'cli')).toBe('Ended, no activity for 12 minutes');
    expect(teamStateText({ status: 'waiting', state: 'waiting', waiting: { title: 'x', who: 'You', you: true } }, now, 'console')).toBe('Waiting for you');
    expect(teamStateText({ status: 'running' }, now, 'console')).toBe('Working');
    expect(teamActivityText({ ...w, state: 'working', activity: { ...w.activity, at: ago(20) } }, now, 'console')).toBe('Ran pulse-docs-links, 20 seconds ago');
    expect(teamActivityText({ ...w, state: 'quiet' }, now, 'console')).toBe('Ran pulse-docs-links');
    expect(teamActivityText({ ...w, status: 'failed', state: 'failed', error: 'it stopped' }, now, 'console')).toBe('it stopped');
  });
  it('the summary', () => {
    const list = [{ status: 'done' }, { status: 'running', state: 'working' as const }, { status: 'running', state: 'working' as const }, { status: 'running', state: 'waiting' as const, waiting: { title: 'x', who: 'Owner', inboxItem: 'h_1' } }, { status: 'running', state: 'quiet' as const }, { status: 'failed' }];
    expect(teamSummaryText(list, 'console')).toBe('6 workers: 1 done, 2 working, 1 waiting for approval, 1 with no activity, 1 failed');
    expect(teamSummaryText([{ status: 'running', state: 'ended' }], 'cli')).toBe('1 worker: 1 ended');
  });
});
