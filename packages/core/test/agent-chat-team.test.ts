// A team's work in the SDK: what a worker is started with, the workers that have not reported back, and the team's fields on
// the setup and the conversation (an older server's answer stays as it was).
import { describe, expect, it } from 'vitest';
import { AgentKubeApp, agentChatSetup, conversation, saveChatTurn, startAgentChat, teamStateText } from '../src/index.js';

const SETUP = { agent: 'writer', setup: { title: 'Writes', type: 'custom', steps: '# Step 1', skills: [], tools: [], knowledge: [] }, note: 'n' };
const LINKED = [{ conversation: 'w1', agent: 'writer', status: 'running', state: 'quiet', toolRuns: 2, activity: { at: '2026-12-20T14:00:00.000Z', kind: 'tool', text: 'Ran scan' } }];
const HANDOVERS = [{ at: '2026-12-20T13:50:00.000Z', from: 'lead', to: 'writer', kind: 'task', text: 'Task: write the post' }];
function sdk(answers: Record<string, unknown>) {
  const seen: Array<{ call: string; body?: unknown }> = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const call = `${init?.method ?? 'GET'} ${new URL(String(input)).pathname}`;
    seen.push({ call, ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) } : {}) });
    return new Response(JSON.stringify(answers[call] ?? { error: `no ${call}` }), { status: call in answers ? 200 : 404, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  return { client: new AgentKubeApp({ base: 'http://localhost', token: 'test', fetch }).client, seen };
}

describe('a team in the SDK', () => {
  it('startAgentChat sends the worker\'s task; without one the body is as before', async () => {
    const { client, seen } = sdk({ 'POST /api/sessions': { id: 'w1', conversation: 'w1', ...SETUP } });
    await startAgentChat(client, 'writer', { parent: 'm1', task: 'write the post' });
    await startAgentChat(client, 'writer', { parent: 'm1' });
    expect(seen.map((s) => s.body)).toEqual([{ agent: 'writer', settings: { model: 'caller' }, parent: 'm1', task: 'write the post' }, { agent: 'writer', settings: { model: 'caller' }, parent: 'm1' }]);
  });

  it('the setup and the conversation carry the workers, the hand-overs and where it was asked from; absent from an older server', async () => {
    const team = { linked: LINKED, handovers: HANDOVERS, askedFrom: 'ChatGPT' };
    const { client } = sdk({ 'GET /api/sessions/m1/context': { ...SETUP, ...team }, 'GET /api/sessions/m1': { id: 'm1', agent: 'lead', ...team }, 'GET /api/sessions/m2/context': SETUP });
    expect(await agentChatSetup(client, 'm1')).toMatchObject(team);
    const c = await conversation(client, 'm1');
    expect(c).toMatchObject(team);
    expect(teamStateText(c.linked![0], Date.parse('2026-12-20T14:12:00Z'), 'sdk')).toContain('12 minutes');
    const old = await agentChatSetup(client, 'm2');
    expect('handovers' in old || 'askedFrom' in old).toBe(false);
  });

  it('a saved answer names the workers that have not reported back', async () => {
    const { client } = sdk({ 'POST /api/sessions/m1/messages': { ok: true, notReported: LINKED } });
    expect((await saveChatTurn(client, 'm1', { role: 'assistant', text: 'Done' })).notReported).toEqual(LINKED);
  });
});
