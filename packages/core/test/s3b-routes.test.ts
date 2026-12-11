// Step 3B: the SDK's conversation reset, builder archive, Inbox item files and add a skill call the shared routes
// (http/routes.ts, block s3b) with the requests the console sends.
import { describe, expect, it } from 'vitest';
import { AgentKubeApp, addSkill, archiveBuilderSession, inboxFiles, resetConversation } from '../src/index.js';
import * as fetchEntry from '../src/fetch.js';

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

describe('step 3B SDK functions', () => {
  it('resetConversation: POST /api/sessions/:id/reset, the step only when given', async () => {
    const { f, sent } = stub({ 'POST /api/sessions/s%201/reset': { id: 's 1', step: 1, status: 'active', transcript: [] } });
    const c = new AgentKubeApp({ base: BASE, token: 'aka_key', fetch: f }).client;
    expect((await resetConversation(c, 's 1')).step).toBe(1);
    await resetConversation(c, 's 1', { step: 3 });
    expect(sent).toEqual([
      { method: 'POST', path: '/api/sessions/s%201/reset', body: {} },
      { method: 'POST', path: '/api/sessions/s%201/reset', body: { step: 3 } },
    ]);
  });

  it('archiveBuilderSession: POST /api/builder/sessions/:id/archive, from the SDK or its client', async () => {
    const { f, sent } = stub({ 'POST /api/builder/sessions/b1/archive': { ok: true, path: '.agentkubeapp/chats/b1.json' } });
    const aka = new AgentKubeApp({ base: BASE, token: 'aka_key', fetch: f });
    expect(await archiveBuilderSession(aka, 'b1')).toEqual({ ok: true, path: '.agentkubeapp/chats/b1.json' });
    expect(await archiveBuilderSession(aka.client, 'b1')).toEqual({ ok: true, path: '.agentkubeapp/chats/b1.json' });
    expect(sent.map((s) => `${s.method} ${s.path}`)).toEqual(['POST /api/builder/sessions/b1/archive', 'POST /api/builder/sessions/b1/archive']);
  });

  it('inboxFiles: GET /api/inbox/:id/files?as=, the list as the server answers it (or its files)', async () => {
    const files = [{ name: 'b.pdf', from: 'agent' }, { name: 'a.png', from: 'user' }];
    let answer: unknown = files;
    const { f, sent } = stub({ get 'GET /api/inbox/i%201/files'() { return answer; } });
    const c = new AgentKubeApp({ base: BASE, token: 'aka_key', fetch: f }).client;
    expect(await inboxFiles(c, 'i 1', 'me@x.com')).toEqual(files);
    answer = { files };
    expect(await inboxFiles(c, 'i 1', 'me@x.com')).toEqual(files);
    answer = {};
    expect(await inboxFiles(c, 'i 1', 'me@x.com')).toEqual([]);
    expect(sent[0]).toEqual({ method: 'GET', path: '/api/inbox/i%201/files?as=me%40x.com', body: undefined });
  });

  it('addSkill: POST /api/skills with the form (name, description), the server refusal thrown in its words', async () => {
    const { f, sent } = stub({ 'POST /api/skills': { ok: true, path: 'skills/explain-charge/SKILL.md' } });
    const c = new AgentKubeApp({ base: BASE, token: 'aka_key', fetch: f }).client;
    expect(await addSkill(c, { name: 'explain-charge', description: 'When a customer asks about a charge' })).toEqual({ ok: true, path: 'skills/explain-charge/SKILL.md' });
    expect(sent).toEqual([{ method: 'POST', path: '/api/skills', body: { name: 'explain-charge', description: 'When a customer asks about a charge' } }]);
    const refused = stub({});
    await expect(addSkill(new AgentKubeApp({ base: BASE, token: 'aka_key', fetch: refused.f }).client, { name: 'x', description: 'y' })).rejects.toThrow('no route POST /api/skills');
  });

  it('the edge entry still loads (nothing Node-only added)', () => {
    expect(typeof fetchEntry.AgentKubeApp).toBe('function');
  });
});
