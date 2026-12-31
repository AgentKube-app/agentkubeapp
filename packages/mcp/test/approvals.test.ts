// The door's approval gate (spec approval-rules.ts, channel ai-app): every rule names a command of the aka registry; a
// tool whose command needs approval from AI apps never runs directly: it is parked in the Inbox (POST /api/inbox),
// and after Approve the door picks it up at the start of the next tool call and runs it as the current caller.
import { describe, expect, it } from 'vitest';
import { z } from 'zod/v3';
import { APPROVAL_RULES, approvalLineOf, approvalStoredCommand } from '@agentkubeapp/spec';
import { command } from 'agentkubeapp/dist/commands.js';
import { approvalHold, runTool, tool, TOOLS } from '../src/index.js';

const BASE = 'http://site.test/console';
type Call = { method: string; path: string; query: URLSearchParams; body: unknown; auth: string | null };
type Action = { action: string; command: string; title: string; note?: string; state: 'approved' | 'changes' | 'done' };

/** A stub site with the Inbox's AI-app contract: actions by state, results recorded; every other route answers 200 {}. */
function site(o: { actions?: Action[]; park?: { status: number; body: unknown }; resultStatus?: number } = {}) {
  const calls: Call[] = [];
  const actions = o.actions ?? [];
  const results: Array<{ id: string; body: unknown }> = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    const path = u.pathname.slice(new URL(BASE).pathname.length);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : undefined;
    calls.push({ method, path, query: u.searchParams, body, auth: new Headers(init?.headers).get('authorization') });
    const answer = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
    if (method === 'POST' && path === '/api/inbox') return answer(o.park?.status ?? 201, o.park?.body ?? { action: 'a1', conversation: 'c1', inboxItem: 'a1' });
    if (method === 'GET' && path === '/api/inbox' && u.searchParams.get('asked') === '1') return answer(200, actions.filter((a) => a.state === u.searchParams.get('state')).map(({ state: _s, ...a }) => a));
    const one = /^\/api\/inbox\/([^/]+)(\/result)?$/.exec(path);
    if (one) {
      const a = actions.find((x) => x.action === decodeURIComponent(one[1]));
      if (!a) return answer(404, { error: 'not found' });
      if (method === 'GET') return answer(200, { item: { id: a.action }, action: { state: a.state } });
      if (o.resultStatus && o.resultStatus >= 400) return answer(o.resultStatus, { error: 'down' });
      results.push({ id: a.action, body });
      a.state = 'done';
      return answer(200, { ok: true });
    }
    if (method === 'GET' && path === '/api/agents') return answer(200, [{ name: 'short-video-maker', project: 'support' }]);
    return answer(200, {});
  }) as typeof globalThis.fetch;
  return { fetch, calls, results, ran: () => calls.filter((c) => c.method !== 'GET' && c.path !== '/api/inbox' && !/^\/api\/inbox\/[^/]+\/result$/.test(c.path)) };
}

const deleteAgent = tool<{ name: string }>({ name: 'delete_agent', command: 'delete', scope: 'agents:write', hint: 'destructive', yes: true, project: true,
  input: { name: z.string() }, names: { name: 'agent' }, line: (i) => ({ words: ['agent', i.name, 'delete'] }) });
const setProject = tool<{ project: string; approval?: string; name?: string }>({ name: 'set_project', command: 'project set', scope: 'agents:write', hint: 'destructive',
  input: { project: z.string(), approval: z.string().optional(), name: z.string().optional() }, line: (i) => ({ words: ['project', i.project, 'set'], flags: { approval: i.approval, name: i.name } }) });
const whoami = TOOLS.find((t) => t.name === 'whoami')!;
const checkApprovals = TOOLS.find((t) => t.name === 'check_approvals')!;
const STORED = 'aka agent short-video-maker delete --project support';
const TITLE = 'delete agent short-video-maker';
const textOf = (r: { result: { content: unknown[] } }, i = 0) => (r.result.content[i] as { text: string }).text;

describe('approval rules and the door', () => {
  it('every rule names a command of the aka registry', () => {
    for (const r of APPROVAL_RULES) expect(command(r.command), r.command).toBeDefined();
  });

  it('the stored command line reads back as the very same words and options', () => {
    const line = { words: ['groups', 'release managers', 'add', '-x'], flags: { project: 'support', yes: true, note: 'a "b"' } };
    expect(approvalLineOf(approvalStoredCommand(line))).toEqual({ words: line.words, flags: { project: 'support', yes: true, note: 'a "b"' } });
    expect(approvalStoredCommand({ words: ['agent', 'x', 'delete'], flags: { project: 'support' } })).toBe('aka agent x delete --project support');
  });

  it('park: an approval-required command is parked in the Inbox, nothing runs, nothing is asked, the result says it waits', async () => {
    const s = site();
    let asked = 0;
    const run = await runTool(deleteAgent, { name: 'short-video-maker', project: 'support' }, 'tok', { base: BASE, secret: 's', fetch: s.fetch }, async () => { asked++; return 'accept'; }, { app: 'Claude', id: 'conn1' });
    expect(s.ran().length).toBe(0);
    expect(asked).toBe(0);
    expect(run.result.isError).toBeFalsy();
    expect(textOf(run)).toBe(`Waiting for approval in the Inbox on AgentKube.app: ${TITLE}. It runs after approval; ask me to check, or I'll run it next time we talk.\n{"action":"a1","conversation":"c1","inboxItem":"a1"}`);
    const parked = s.calls.find((c) => c.method === 'POST' && c.path === '/api/inbox')!;
    expect(parked.auth).toBe('Bearer tok');
    expect(parked.body).toEqual({ app: 'Claude', connection: 'conn1', project: 'support', command: STORED, title: TITLE, gate: 'agent.delete',
      facts: { Command: STORED, Project: 'support', 'Asked from': 'Claude' } });
  });

  it('park fails: the old refusal, nothing runs', async () => {
    const s = site({ park: { status: 500, body: { error: 'down' } } });
    const run = await runTool(deleteAgent, { name: 'short-video-maker', project: 'support' }, 'tok', { base: BASE, secret: 's', fetch: s.fetch });
    expect(s.ran().length).toBe(0);
    expect(run.result.isError).toBe(true);
    expect(run.result.content).toEqual([{ type: 'text', text: `Needs approval in the Inbox on AgentKube.app: not available yet (${TITLE}).` }]);
  });

  it('approved: the next tool call runs it once, with the current caller\'s token, and posts the result', async () => {
    const s = site({ actions: [{ action: 'a1', command: STORED, title: TITLE, state: 'approved' }] });
    const calls = { base: BASE, secret: 's', fetch: s.fetch };
    const run = await runTool(whoami, {}, 'tok-now', calls, undefined, { id: 'conn1' });
    expect(textOf(run)).toBe(`Approved and done: ${TITLE}`);
    const listed = s.calls.find((c) => c.method === 'GET' && c.path === '/api/inbox')!;
    expect([listed.query.get('asked'), listed.query.get('connection'), listed.query.get('state')]).toEqual(['1', 'conn1', 'approved']);
    const ran = s.ran();
    expect(ran.length).toBeGreaterThan(0);
    expect(ran.every((c) => c.auth === 'Bearer tok-now')).toBe(true);
    expect(s.results).toEqual([{ id: 'a1', body: expect.objectContaining({ ok: true }) }]);
    // once: the next call finds nothing approved and runs nothing
    const before = s.ran().length;
    const again = await runTool(whoami, {}, 'tok-now', calls, undefined, { id: 'conn1' });
    expect(s.ran().length).toBe(before);
    expect(JSON.stringify(again.result.content)).not.toContain('Approved and done');
  });

  it('changes requested: the note is told, nothing runs', async () => {
    const s = site({ actions: [{ action: 'a2', command: STORED, title: TITLE, note: 'use staging first', state: 'changes' }] });
    const run = await runTool(whoami, {}, 'tok', { base: BASE, secret: 's', fetch: s.fetch }, undefined, { id: 'conn1' });
    expect(textOf(run)).toBe(`Changes requested: ${TITLE}: use staging first`);
    expect(s.ran().length).toBe(0);
  });

  it('a stored command that no longer matches what was parked is never run', async () => {
    const s = site({ actions: [
      { action: 'a3', command: 'aka agent short-video-maker show --project support', title: TITLE, state: 'approved' },
      { action: 'a4', command: 'aka agent other delete --project support', title: TITLE, state: 'approved' },
    ] });
    const run = await runTool(whoami, {}, 'tok', { base: BASE, secret: 's', fetch: s.fetch }, undefined, { id: 'conn1' });
    expect(s.ran().length).toBe(0);
    expect(textOf(run)).toBe(`Approved but not run: ${TITLE}: the command no longer matches what was parked\nApproved but not run: ${TITLE}: the command no longer matches what was parked`);
    expect(s.results.map((r) => (r.body as { ok: boolean }).ok)).toEqual([false, false]);
  });

  it('the result cannot be saved: reported, and never run again', async () => {
    const s = site({ actions: [{ action: 'a5', command: STORED, title: TITLE, state: 'approved' }], resultStatus: 500 });
    const calls = { base: BASE, secret: 's', fetch: s.fetch };
    const first = await runTool(whoami, {}, 'tok', calls, undefined, { id: 'conn1' });
    expect(textOf(first)).toBe(`Ran after approval, but the result could not be saved (it will not run again): ${TITLE}`);
    const ranOnce = s.ran().length;
    expect(ranOnce).toBeGreaterThan(0);
    await runTool(whoami, {}, 'tok', calls, undefined, { id: 'conn1' });
    expect(s.ran().length).toBe(ranOnce);
  });

  it('check_approvals: not read only, open-world: it runs the pick-up and says what was decided', async () => {
    expect(checkApprovals).toMatchObject({ scope: 'account:read', hint: 'write', world: true });
    const none = site();
    const empty = await runTool(checkApprovals, {}, 'tok', { base: BASE, secret: 's', fetch: none.fetch });
    expect(textOf(empty)).toBe('Nothing approved is waiting to run.');
    const s = site({ actions: [{ action: 'a6', command: STORED, title: TITLE, state: 'approved' }] });
    const run = await runTool(checkApprovals, {}, 'tok', { base: BASE, secret: 's', fetch: s.fetch });
    expect(run.result.content).toEqual([{ type: 'text', text: `Approved and done: ${TITLE}` }]);
    expect(run.result.structuredContent).toEqual({ approvals: [`Approved and done: ${TITLE}`] });
  });

  it('a when-rule holds only its lines (project set --approval off)', () => {
    expect(approvalHold(setProject, { project: 'support', approval: 'off' })).toBe('Needs approval in the Inbox on AgentKube.app: not available yet (turn approval off for the support project).');
    expect(approvalHold(setProject, { project: 'support', approval: 'on' })).toBeUndefined();
    expect(approvalHold(setProject, { project: 'support', name: 'Help desk' })).toBeUndefined();
  });

  it('every tool whose command asks y/N (its usage has --yes) and that is not run with --yes is read-only or in the rules', () => {
    const open: string[] = [];
    for (const t of TOOLS) {
      if (t.yes || t.core || t.hint === 'read') continue;
      const c = command(t.command);
      if (!c || !/\[--yes\]/.test(c.usage)) continue;
      if (!APPROVAL_RULES.some((r) => r.command === t.command && r.channels['ai-app'])) open.push(`${t.name} (${t.command})`);
    }
    expect(open).toEqual([]);
  });

  it('commands not in the rules are unchanged', () => {
    for (const t of TOOLS) {
      if (APPROVAL_RULES.some((r) => r.command === t.command)) continue;
      expect(approvalHold(t, {}), t.name).toBeUndefined();
    }
  });
});
