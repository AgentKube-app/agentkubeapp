// The one client-side telemetry sender (src/http/telemetry.ts): listed ids only, batched, no client time, best effort.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TELEMETRY_COMMANDS, TELEMETRY_EVENT_COUNT_MAX, TELEMETRY_FLUSH_MS, TELEMETRY_SCREENS, telemetryEventsOf } from '@agentkubeapp/spec';
import { ApiError, createTelemetryTracker, type Transport } from '../src/http/index.js';
import { Client } from '../src/client.js';

type Call = { method: string; path: string; body: unknown; signal?: AbortSignal };
function recorder(answer: (c: Call) => Promise<unknown> = async () => null) {
  const calls: Call[] = [];
  const t: Transport = { call: async <T>(method: string, path: string, body?: unknown, o: { signal?: AbortSignal } = {}) => { const c = { method, path, body, signal: o.signal }; calls.push(c); return (await answer(c)) as T; } };
  return { t, calls };
}

afterEach(() => { vi.useRealTimers(); });

describe('createTelemetryTracker', () => {
  it('posts the queued listed ids to POST /api/telemetry in one batch, counts summed, no time or other field', async () => {
    const { t, calls } = recorder();
    const tr = createTelemetryTracker(t);
    tr.track('cmd:help'); tr.track('cmd:help'); tr.track('screen:knowledge', 3); tr.track('cmd:version');
    await tr.flush();
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].path).toBe('/api/telemetry');
    expect(calls[0].body).toEqual({ events: [{ feature: 'cmd:help', count: 2 }, { feature: 'screen:knowledge', count: 3 }, { feature: 'cmd:version' }] });
    // the server's own reader keeps every event as sent
    expect(telemetryEventsOf(calls[0].body)).toEqual([{ feature: 'cmd:help', count: 2 }, { feature: 'screen:knowledge', count: 3 }, { feature: 'cmd:version', count: 1 }]);
    expect(JSON.stringify(calls[0].body)).not.toMatch(/time|at"|day|date/);
  });

  it('ignores ids not on the lists: route ids, free-form values, bad counts', async () => {
    const { t, calls } = recorder();
    const tr = createTelemetryTracker(t);
    for (const id of ['agents.list', 'cmd:agent.my-secret-agent', 'screen:agent.chat.acme', 'cmd:HELP', '', 'telemetry.events']) tr.track(id);
    tr.track(undefined as unknown as string); tr.track(42 as unknown as string);
    tr.track('cmd:help', 0); tr.track('cmd:help', -3); tr.track('cmd:help', Number.NaN); tr.track('cmd:help', Number.POSITIVE_INFINITY);
    await tr.flush();
    expect(calls).toEqual([]);
  });

  it('caps a count at the route\'s maximum and keeps whole numbers', async () => {
    const { t, calls } = recorder();
    const tr = createTelemetryTracker(t);
    tr.track('cmd:config', 2.7);
    tr.track('screen:inbox', 900); tr.track('screen:inbox', 900);
    await tr.flush();
    expect(calls[0].body).toEqual({ events: [{ feature: 'cmd:config', count: 2 }, { feature: 'screen:inbox', count: TELEMETRY_EVENT_COUNT_MAX }] });
  });

  it('sends at most 50 events per call (every listed id at once still fits the route)', async () => {
    const { t, calls } = recorder();
    const tr = createTelemetryTracker(t);
    const ids = [...TELEMETRY_SCREENS, ...TELEMETRY_COMMANDS].map((x) => x.id);
    for (const id of ids) tr.track(id);
    await tr.flush();
    const sent = calls.flatMap((c) => (c.body as { events: unknown[] }).events);
    expect(sent).toHaveLength(ids.length);
    for (const c of calls) expect((c.body as { events: unknown[] }).events.length).toBeLessThanOrEqual(50);
    for (const c of calls) expect(JSON.stringify(c.body).length).toBeLessThan(16_384);
  });

  it('flush with nothing queued sends nothing; a second flush does not resend', async () => {
    const { t, calls } = recorder();
    const tr = createTelemetryTracker(t);
    await tr.flush();
    tr.track('cmd:help');
    await tr.flush(); await tr.flush();
    expect(calls).toHaveLength(1);
  });

  it('flushes by itself after flushMs (default 30 s)', async () => {
    vi.useFakeTimers();
    const { t, calls } = recorder();
    const tr = createTelemetryTracker(t);
    tr.track('cmd:help');
    await vi.advanceTimersByTimeAsync(TELEMETRY_FLUSH_MS - 1);
    expect(calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(1);
    const fast = recorder();
    const tr2 = createTelemetryTracker(fast.t, { flushMs: 50 });
    tr2.track('screen:knowledge');
    await vi.advanceTimersByTimeAsync(50);
    expect(fast.calls).toHaveLength(1);
  });

  it('off: track keeps nothing; switched off before a flush: the queue is dropped, nothing sent', async () => {
    const { t, calls } = recorder();
    let on = false;
    const tr = createTelemetryTracker(t, { enabled: () => on });
    tr.track('cmd:help');
    on = true; await tr.flush();
    expect(calls).toHaveLength(0);
    tr.track('cmd:help');
    on = false; await tr.flush();
    on = true; await tr.flush();
    expect(calls).toHaveLength(0);
    // an enabled() that throws counts as off
    const tr2 = createTelemetryTracker(t, { enabled: () => { throw new Error('x'); } });
    tr2.track('cmd:help'); await tr2.flush();
    expect(calls).toHaveLength(0);
  });

  it('best effort: a refused, failed or thrown send never rejects and is dropped, never retried', async () => {
    for (const fail of [() => Promise.reject(new ApiError(403, 'forbidden')), () => Promise.reject(new TypeError('fetch failed')), () => { throw new Error('sync'); }]) {
      const { t, calls } = recorder(fail as () => Promise<unknown>);
      const tr = createTelemetryTracker(t);
      tr.track('cmd:help');
      await expect(tr.flush()).resolves.toBeUndefined();
      await tr.flush();
      expect(calls).toHaveLength(1);
    }
  });

  it('never waits on a server that does not answer: the call is aborted and flush resolves', async () => {
    vi.useFakeTimers();
    const { t, calls } = recorder((c) => new Promise((_r, reject) => c.signal?.addEventListener('abort', () => reject(new Error('aborted')))));
    const tr = createTelemetryTracker(t);
    tr.track('cmd:help');
    let done = false;
    void tr.flush().then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(1500);
    expect(done).toBe(true);
    expect(calls[0].signal?.aborted).toBe(true);
    // a transport that ignores the signal is let go all the same
    const deaf = recorder(() => new Promise(() => undefined));
    const tr2 = createTelemetryTracker(deaf.t);
    tr2.track('cmd:help');
    let done2 = false;
    void tr2.flush().then(() => { done2 = true; });
    await vi.advanceTimersByTimeAsync(1500);
    expect(done2).toBe(true);
  });

  it('works over core\'s Client: one signed-in POST with the JSON body', async () => {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = (async (url: string, init: RequestInit) => { seen.push({ url, init }); return new Response(null, { status: 204 }); }) as unknown as typeof fetch;
    const tr = createTelemetryTracker(new Client({ base: 'https://x.test', token: 'tok', fetch: fetchImpl }));
    tr.track('cmd:completion');
    await tr.flush();
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe('https://x.test/api/telemetry');
    expect(seen[0].init.method).toBe('POST');
    expect(JSON.parse(String(seen[0].init.body))).toEqual({ events: [{ feature: 'cmd:completion' }] });
    expect((seen[0].init.headers as Record<string, string>).authorization).toBe('Bearer tok');
  });
});
