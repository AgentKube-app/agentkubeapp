// Conversations say where they were started, so the console shows it: an app or script on the SDK sends `channel: 'api'`
// ("API"), the CLI sends `channel: 'cli'` ("CLI").
import { describe, expect, it } from 'vitest';
import { AgentKubeApp, createConversation } from '../src/index.js';

function recorder() {
  const bodies: unknown[] = [];
  const fetch = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ id: 's1' }), { status: 201, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof globalThis.fetch;
  return { bodies, fetch };
}

describe('the conversation channel', () => {
  it('the SDK: createSession (run) and createConversation (chat) send channel api by default', async () => {
    const { bodies, fetch } = recorder();
    const api = new AgentKubeApp({ base: 'http://localhost:1', fetch });
    await api.createSession('faq');
    await createConversation(api, 'faq', { test: true });
    expect(bodies).toEqual([{ agent: 'faq', source: 'use', channel: 'api' }, { agent: 'faq', source: 'use', channel: 'api', test: true }]);
  });

  it('the CLI: a client made with channel cli sends cli', async () => {
    const { bodies, fetch } = recorder();
    const api = new AgentKubeApp({ base: 'http://localhost:1', fetch, channel: 'cli' });
    await api.createSession('faq');
    await createConversation(api, 'faq', {});
    expect(bodies).toEqual([{ agent: 'faq', source: 'use', channel: 'cli' }, { agent: 'faq', source: 'use', channel: 'cli' }]);
  });
});
