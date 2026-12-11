// Step 3A: the SDK's environments (names, definitions, runtimes, delete), Monitor's counts and the feature flags, on the
// shared routes (@agentkubeapp/core/http), the same requests the console sends.
import { describe, expect, it } from 'vitest';
import { Client, definedEnvironments, deleteEnvironment, environmentStats, featureFlags, featureRows, monitorStats, orgEnvironmentNames, orgRuntimes } from '../src/index.js';
import { routes } from '../src/http/index.js';

type Call = { method: string; url: string };
function server(answers: Record<string, unknown>) {
  const calls: Call[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const method = init.method ?? 'GET';
    calls.push({ method, url: u.pathname + u.search });
    const key = `${method} ${u.pathname}`;
    if (!(key in answers)) return new Response(JSON.stringify({ error: 'not found' }), { status: 404 });
    return new Response(JSON.stringify(answers[key]), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof globalThis.fetch;
  return { calls, c: new Client({ base: 'http://localhost:1', fetch }) };
}

describe('step 3A: the SDK on the shared routes', () => {
  it('environments: names, definitions, runtimes and delete', async () => {
    const { calls, c } = server({
      'GET /api/org/environments': { environments: ['dev'], declared: ['dev'] },
      'GET /api/org/environments/defined': { environments: [], unassigned: [] },
      'GET /api/org/runtimes': { runtimes: [], environments: [] },
      'DELETE /api/org/environments/qa%202': { ok: true },
    });
    expect((await orgEnvironmentNames(c)).declared).toEqual(['dev']);
    expect(await definedEnvironments(c)).toEqual({ environments: [], unassigned: [] });
    expect((await orgRuntimes(c)).runtimes).toEqual([]);
    expect(await deleteEnvironment(c, 'qa 2')).toEqual({ ok: true });
    expect(calls).toEqual([
      { method: 'GET', url: '/api/org/environments' }, { method: 'GET', url: '/api/org/environments/defined' },
      { method: 'GET', url: '/api/org/runtimes' }, { method: 'DELETE', url: '/api/org/environments/qa%202' },
    ]);
  });

  it('Monitor: the counts per agent and per environment (since and agent as the console sends them)', async () => {
    const { calls, c } = server({ 'GET /api/stats': { agents: { a: { sessions: 1 } } }, 'GET /api/stats/environments': { current: 'local', environments: [] } });
    expect((await monitorStats(c)).agents.a.sessions).toBe(1);
    await environmentStats(c);
    await environmentStats(c, { agent: 'support', since: '2026-12-01' });
    expect(calls.map((x) => x.url)).toEqual(['/api/stats', '/api/stats/environments', '/api/stats/environments?since=2026-12-01&agent=support']);
  });

  it('feature flags: GET /api/features; the rows read effective first, else features', async () => {
    const { calls, c } = server({ 'GET /api/features': { features: { b: 'on' }, effective: { b: 'off', a: 'preview' } } });
    const f = await featureFlags(c);
    expect(calls[0]).toEqual({ method: 'GET', url: '/api/features' });
    expect(featureRows(f)).toEqual([{ flag: 'a', state: 'preview' }, { flag: 'b', state: 'off' }]);
    expect(featureRows({ features: { z: 'on' } })).toEqual([{ flag: 'z', state: 'on' }]);
    expect(featureRows({})).toEqual([]);
  });

  it('the routes live once in the shared layer', () => {
    for (const k of ['orgEnvironments', 'definedEnvironments', 'orgRuntimes', 'stats', 'environmentStats', 'features', 'deleteEnvironment'] as const) expect(typeof routes[k]).toBe('function');
  });
});
