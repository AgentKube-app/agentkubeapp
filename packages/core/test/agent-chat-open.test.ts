// startAgentChat with `ifOpen: 'ask'`: the open chat instead of a new one; without it, and with an older server, as before.
import { describe, expect, expectTypeOf, it } from 'vitest';
import { Client, startAgentChat, type AgentChatNotStarted, type AgentChatStart } from '../src/index.js';

const START = { id: 'c1', conversation: 'c1', agent: 'support', setup: { title: 'S', type: 'custom', steps: 'Go.', skills: [], tools: [], knowledge: [] }, note: 'n' };
const site = (answer: unknown, status = 200) => {
  const bodies: unknown[] = [];
  const client = new Client({ base: 'http://x', token: 't', fetch: (async (_u: string, i?: RequestInit) => { bodies.push(JSON.parse(String(i?.body))); return new Response(JSON.stringify(answer), { status, headers: { 'content-type': 'application/json' } }); }) as typeof fetch });
  return { client, bodies };
};
const body = { agent: 'support', settings: { model: 'caller' } };

describe('startAgentChat ifOpen', () => {
  it('an open chat, or the open chat of its team\'s lead: the server\'s answer, nothing started', async () => {
    const open = { created: false, open: { conversation: 'c9', app: 'Codex', updated: '2026-01-01T10:00:00Z', last: 'Make it blue' } };
    const s = site(open);
    expect(await startAgentChat(s.client, 'support', { ifOpen: 'ask' })).toEqual(open);
    expect(s.bodies).toEqual([{ ...body, ifOpen: 'ask' }]);
    const lead = { created: false, lead: { conversation: 'c8', agent: 'boss', app: 'Codex', updated: '2026-01-01T10:00:00Z' } };
    expect(await startAgentChat(site(lead).client, 'support', { ifOpen: 'ask' })).toEqual(lead);
  });
  it('nothing open, or an older server that ignores the field: the started conversation', async () => {
    const r = await startAgentChat(site(START, 201).client, 'support', { ifOpen: 'ask' });
    expect(r).toMatchObject({ conversation: 'c1', agent: { name: 'support' } });
    expect('created' in r).toBe(false);
  });
  it('without it: the same bodies and the same return type as before', async () => {
    const s = site(START, 201);
    const r = await startAgentChat(s.client, 'support');
    await startAgentChat(s.client, 'support', { parent: 'm1' });
    expect(s.bodies).toEqual([body, { ...body, parent: 'm1' }]);
    expectTypeOf(r).toEqualTypeOf<AgentChatStart>();
    expectTypeOf(startAgentChat(s.client, 'support', { ifOpen: 'ask' })).resolves.toEqualTypeOf<AgentChatStart | AgentChatNotStarted>();
  });
});
