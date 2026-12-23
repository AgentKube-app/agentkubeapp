// Building in your chat through the SDK: createBuilderSession(agent, { caller: 'ai-app' }) gives the build guide; builderSend
// carries the AI app's files (and whose words the text is); applyProposals passes the next list through. Same routes as the
// builder's.
import { describe, it, expect } from 'vitest';
import { AgentKubeApp, AI_APP_CALLER } from '../src/index.js';

function stub(routes: Record<string, unknown>) {
  const sent: Array<{ method: string; path: string; body: unknown }> = [];
  const f = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const path = url.pathname.replace(/^\/console/, '');
    sent.push({ method, path, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    const v = routes[`${method} ${path}`];
    if (typeof v === 'string') return Promise.resolve(new Response(v, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    return Promise.resolve(new Response(JSON.stringify(v ?? { error: 'no route' }), { status: v ? 200 : 404, headers: { 'content-type': 'application/json' } }));
  }) as typeof fetch;
  return { f, sent };
}
const BASE = 'https://agentkube.example/console/';
const NEXT = [{ kind: 'tool', name: 'read-website', agent: 'marketing', text: 'build tool read-website: step 1 of marketing (Draft) uses it; then test it with test_tool' }];

describe('the SDK builds in your chat on the builder\'s routes', () => {
  it('createBuilderSession with caller ai-app: the guide back; builderSend sends files and role; applyProposals keeps next', async () => {
    const s = stub({
      'POST /api/builder/sessions': { id: 'c1', caller: 'ai-app', guide: 'How to build …', next: [], text: 'Ready' },
      'POST /api/builder/sessions/c1/messages': `data: ${JSON.stringify({ type: 'block', block: { type: 'next', items: NEXT, ready: false, text: 'Still to build:' } })}\n\n`,
      'POST /api/builder/sessions/c1/apply': { written: [], results: [], agents: [], broken: [], held: [], failed: [], notices: [], maxAutoRounds: 0, ready: false, next: NEXT, text: 'Still to build:' },
    });
    const aka = new AgentKubeApp({ base: BASE, token: 'aka_key', fetch: s.f });
    const made = await aka.createBuilderSession('marketing', { caller: AI_APP_CALLER });
    expect(made).toEqual({ id: 'c1', caller: 'ai-app', guide: 'How to build …', next: [], text: 'Ready' });
    const events: unknown[] = [];
    await aka.builderSend('c1', 'A marketing team', (e) => events.push(e), undefined, { role: 'user', files: [{ path: 'agents/marketing.md', content: 'x' }] });
    expect(events).toEqual([{ type: 'block', block: { type: 'next', items: NEXT, ready: false, text: 'Still to build:' } }]);
    const a = await aka.applyProposals('c1', [{ type: 'source', path: 'agents/marketing.md', content: 'x' }]);
    expect(a).toMatchObject({ written: [], ready: false, next: NEXT, text: 'Still to build:' });
    expect(s.sent.map((x) => [x.path, x.body])).toEqual([
      ['/api/builder/sessions', { agent: 'marketing', caller: 'ai-app' }],
      ['/api/builder/sessions/c1/messages', { text: 'A marketing team', role: 'user', files: [{ path: 'agents/marketing.md', content: 'x' }] }],
      ['/api/builder/sessions/c1/apply', expect.objectContaining({ mode: 'all' })],
    ]);
  });
  it('without the option: the body as before', async () => {
    const s = stub({ 'POST /api/builder/sessions': { id: 'b1' } });
    const aka = new AgentKubeApp({ base: BASE, token: 'aka_key', fetch: s.f });
    await aka.createBuilderSession('support', { surface: 'cli' });
    expect(s.sent[0].body).toEqual({ agent: 'support', surface: 'cli' });
  });
});
