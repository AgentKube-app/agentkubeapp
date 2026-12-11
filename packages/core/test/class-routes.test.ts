// Step 1 G: the AgentKubeApp class methods that share a route with the api-*.ts functions (inbox, pick, decide, schedules,
// setSchedule, knowledge, indexSource, widgetToken) call those functions: one code path per route. Their public names,
// arguments, requests and answers stay as they were.
import { describe, it, expect } from 'vitest';
import { AgentKubeApp, decideInboxItem, inboxList, pickInboxItem } from '../src/index.js';

function stub(routes: Record<string, unknown>) {
  const sent: Array<{ method: string; path: string; body: unknown }> = [];
  const f = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    sent.push({ method, path: url.pathname.replace(/^\/console/, '') + url.search, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    const key = `${method} ${url.pathname.replace(/^\/console/, '')}`;
    const v = key in routes ? routes[key] : { error: `no route ${key}` };
    return Promise.resolve(new Response(JSON.stringify(v), { status: key in routes ? 200 : 404, headers: { 'content-type': 'application/json' } }));
  }) as typeof fetch;
  return { f, sent };
}
const BASE = 'https://agentkube.example/console/';

describe('AgentKubeApp methods call the api-*.ts functions (same requests, same answers)', () => {
  it('inbox, pick, decide: the same requests as inboxList, pickInboxItem, decideInboxItem', async () => {
    const routes = {
      'GET /api/inbox': { items: [{ id: 'i1', state: 'todo' }], counts: { waiting: 1 } },
      'POST /api/inbox/i%201/pick': { item: { id: 'i 1' } },
      'POST /api/inbox/i%201/decision': { item: { id: 'i 1', decision: 'changes' } },
    };
    const a = stub(routes); const b = stub(routes);
    const aka = new AgentKubeApp({ base: BASE, token: 'aka_key', fetch: a.f });
    const c = new AgentKubeApp({ base: BASE, token: 'aka_key', fetch: b.f }).client;
    expect(await aka.inbox('me@x.com')).toEqual(await inboxList(c, 'me@x.com'));
    expect(await aka.pick('i 1', 'me@x.com')).toEqual(await pickInboxItem(c, 'i 1', 'me@x.com'));
    expect(await aka.decide('i 1', 'me@x.com', 'changes', 'Fix it')).toEqual(await decideInboxItem(c, 'i 1', 'me@x.com', 'changes', 'Fix it'));
    expect(await aka.decide('i 1', 'me@x.com', 'approved')).toEqual(await decideInboxItem(c, 'i 1', 'me@x.com', 'approved'));
    expect(a.sent).toEqual(b.sent);
    expect(a.sent).toEqual([
      { method: 'GET', path: '/api/inbox?as=me%40x.com&projects=all', body: undefined },
      { method: 'POST', path: '/api/inbox/i%201/pick', body: { as: 'me@x.com' } },
      { method: 'POST', path: '/api/inbox/i%201/decision', body: { as: 'me@x.com', decision: 'changes', note: 'Fix it' } },
      { method: 'POST', path: '/api/inbox/i%201/decision', body: { as: 'me@x.com', decision: 'approved' } },
    ]);
  });

  it('schedules, setSchedule, knowledge, indexSource, widgetToken: the routes and bodies as before', async () => {
    const routes = {
      'GET /api/agents/faq/schedules': { schedules: [{ id: 'daily' }] },
      'POST /api/agents/faq/schedules/daily/pause': { ok: true, paused: true },
      'GET /api/knowledge': { sources: [{ id: 'docs' }] },
      'POST /api/knowledge/sources/docs/index': { job: { id: 'j1' } },
      'POST /api/widget/tokens': { token: 't', email: 'u@x.com', agents: [], expires: 'e', ttl: 600 },
    };
    const { f, sent } = stub(routes);
    const aka = new AgentKubeApp({ base: BASE, token: 'aka_key', fetch: f });
    expect(await aka.schedules('faq')).toEqual({ schedules: [{ id: 'daily' }] });
    expect(await aka.setSchedule('faq', 'daily', 'pause')).toEqual({ ok: true, paused: true });
    expect(await aka.knowledge()).toEqual({ sources: [{ id: 'docs' }] });
    expect(await aka.indexSource('docs')).toEqual({ job: { id: 'j1' } });
    expect(await aka.widgetToken({ email: 'u@x.com', ttl: 600 })).toEqual({ token: 't', email: 'u@x.com', agents: [], expires: 'e', ttl: 600 });
    expect(sent).toEqual([
      { method: 'GET', path: '/api/agents/faq/schedules', body: undefined },
      { method: 'POST', path: '/api/agents/faq/schedules/daily/pause', body: {} },
      { method: 'GET', path: '/api/knowledge', body: undefined },
      { method: 'POST', path: '/api/knowledge/sources/docs/index', body: undefined },
      { method: 'POST', path: '/api/widget/tokens', body: { email: 'u@x.com', ttl: 600 } },
    ]);
  });
});
