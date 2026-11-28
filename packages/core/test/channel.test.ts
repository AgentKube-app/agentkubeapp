// Conversations the CLI starts say so (`channel: 'cli'`), so the console shows "CLI" instead of "harness".
import { describe, expect, it } from 'vitest';
import { AgentKubeApp, createConversation } from '../src/index.js';

describe('the CLI channel', () => {
  it('createSession (run) and createConversation (chat) send channel cli', async () => {
    const bodies: unknown[] = [];
    const fetch = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ id: 's1' }), { status: 201, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof globalThis.fetch;
    const api = new AgentKubeApp({ base: 'http://localhost:1', fetch });
    await api.createSession('faq');
    await createConversation(api, 'faq', { test: true });
    expect(bodies).toEqual([{ agent: 'faq', source: 'use', channel: 'cli' }, { agent: 'faq', source: 'use', channel: 'cli', test: true }]);
  });
});
