// The more group (src/tools/more.ts): each tool's command, scope and hint; its input as the command's route calls against a
// stub site; no tool passes --yes (a command that asks first is refused here, nothing sent); contents come back in the
// answer, never as files on the door's machine; publish refuses everyone and unverified.
import { words } from '@agentkubeapp/spec';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createDoor, runTool, TOOLS, type ToolEntry } from '../src/index.js';

/** While on (runPastGate only), the approval rules are empty for the door: the gate is approvals.test.ts's. */
let gateOff = false;
vi.mock('@agentkubeapp/spec', async (orig) => {
  const spec = await orig<typeof import('@agentkubeapp/spec')>();
  const rules = spec.APPROVAL_RULES;
  return { ...spec, get APPROVAL_RULES() { return gateOff ? [] : rules; }, approvalRuleFor: (...a: Parameters<typeof spec.approvalRuleFor>) => (gateOff ? undefined : spec.approvalRuleFor(...a)) };
});
import { MORE_TOOLS } from '../src/tools/more.js';

const BASE = 'http://site.test/console';
const PUBLIC = 'https://agentkube.app';
const SECRET = 'door-secret-for-tests';
const ME = { user: { email: 'ana@acme.test', org: 'acme' }, can: { labels: ['Owner'] }, access: { labels: ['Owner'] } };

type Answer = { status?: number; body?: unknown; raw?: string | Uint8Array; type?: string };
type Route = Answer | ((query: URLSearchParams, body: unknown) => Answer);
/** A stub site: answers by "METHOD /path" (the query cut off), JSON or raw bytes or an event stream; records every call. */
function stubSite(routes: Record<string, Route>) {
  const calls: Array<{ method: string; path: string; query: URLSearchParams; body: unknown }> = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    const p = decodeURIComponent(u.pathname.slice(new URL(BASE).pathname.length));
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' && init.body ? JSON.parse(init.body) as unknown : undefined;
    calls.push({ method, path: p, query: u.searchParams, body });
    const r = routes[`${method} ${p}`];
    const a: Answer = typeof r === 'function' ? r(u.searchParams, body) : r ?? (p === '/api/auth/me' ? { body: ME } : { status: 404, body: { error: 'not found' } });
    if (a.raw !== undefined) return new Response(a.raw, { status: a.status ?? 200, headers: { 'content-type': a.type ?? 'application/octet-stream' } });
    return new Response(JSON.stringify(a.body ?? {}), { status: a.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}
const byName = (n: string): ToolEntry => TOOLS.find((t) => t.name === n)!;
const run = (n: string, input: Record<string, unknown>, site: ReturnType<typeof stubSite>) => runTool(byName(n), input, 'live', { base: BASE, secret: SECRET, fetch: site.fetch });
/** The same tool past the door's approval gate (approval-rules.ts holds it from AI apps): only its line → route mapping is
 *  checked here; the gate itself is approvals.test.ts's. */
const runPastGate = async (n: string, input: Record<string, unknown>, site: ReturnType<typeof stubSite>) => {
  gateOff = true;
  try { return await run(n, input, site); } finally { gateOff = false; }
};
const writes = (site: ReturnType<typeof stubSite>) => site.calls.filter((c) => c.method !== 'GET');
const textOf = (r: Awaited<ReturnType<typeof run>>) => (r.result.content[0] as { text: string }).text;
const sse = (events: unknown[]) => ({ raw: events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), type: 'text/event-stream' });

describe('more tools: command, scope, hint; none passes --yes', () => {
  const contract: Array<[string, string, string, 'read' | 'write' | 'destructive']> = [
    ['new_agent', 'build agent', 'agents:write', 'write'],
    ['edit_agent', 'build', 'agents:write', 'write'],
    ['builder_message', 'build', 'agents:write', 'write'],
    ['show_build_proposal', 'build', 'agents:write', 'read'],
    ['apply_build_proposal', 'build', 'agents:write', 'destructive'],
    ['reject_build_proposal', 'build', 'agents:write', 'write'],
    ['stop_build', 'build', 'agents:write', 'write'],
    ['delete_agent', 'delete', 'agents:write', 'destructive'],
    ['publish_agent', 'publish', 'agents:write', 'destructive'],
    ['deploy_agent', 'deploy', 'agents:read', 'read'],
    ['deploy_all', 'deploy', 'agents:read', 'read'],
    ['set_project', 'project set', 'agents:write', 'destructive'],
    ['connect_project_github', 'project connect github', 'agents:write', 'destructive'],
    ['disconnect_project', 'project disconnect', 'agents:write', 'destructive'],
    ['add_project_member', 'project team add', 'members:write', 'write'],
    ['remove_project_member', 'project team remove', 'members:write', 'destructive'],
    ['reset_conversation', 'conversation reset', 'agents:write', 'destructive'],
    ['delete_conversation', 'conversation delete', 'agents:write', 'destructive'],
    ['delete_unsaved_conversation_files', 'conversation files', 'agents:write', 'destructive'],
    ['send_conversation_file', 'conversation files', 'agents:write', 'write'],
    ['view_conversation_file', 'conversation files', 'agents:read', 'read'],
    ['download_conversation_files', 'conversation files', 'agents:read', 'read'],
    ['view_repository_file', 'files view', 'agents:read', 'read'],
    ['export_audit', 'audit export', 'monitor:read', 'read'],
    ['invite_member', 'members invite', 'members:write', 'write'],
    ['set_member_roles', 'members role', 'members:write', 'destructive'],
    ['remove_member', 'members remove', 'members:write', 'destructive'],
    ['create_group', 'groups create', 'members:write', 'write'],
    ['delete_group', 'groups delete', 'members:write', 'destructive'],
    ['add_group_member', 'groups add', 'members:write', 'write'],
    ['remove_group_member', 'groups remove', 'members:write', 'destructive'],
    ['set_group_roles', 'groups role', 'members:write', 'destructive'],
  ];
  it.each(contract)('%s runs "%s" under %s, hint %s', (name, command, scope, hint) => {
    expect(byName(name)).toMatchObject({ command, scope, hint });
  });
  it('every tool of the group is in the table, and none runs with --yes or adds it to its line', () => {
    expect(MORE_TOOLS.map((t) => t.name).sort()).toEqual(contract.map(([n]) => n).sort());
    for (const t of MORE_TOOLS) {
      expect(t.yes, t.name).toBeFalsy();
      const sample = Object.fromEntries(Object.keys(t.input).map((k) => [k, k === 'step' ? 2 : k === 'keep_memory' || k === 'unverified' ? false : k === 'approval' ? 'off' : `v-${k}`]));
      const line = t.line(sample);
      expect(line.flags?.yes, t.name).toBeUndefined();
      expect(line.words, t.name).not.toContain('--yes');
    }
  });
  it('a members tool without members:write: 403 naming it, nothing run', async () => {
    const site = stubSite({ 'GET /api/auth/me': { body: { ...ME, oauth: { scopes: ['account:read', 'agents:write'], app: 'Claude' } } } });
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: site.fetch });
    const res = await door.fetch(new Request(`${PUBLIC}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer narrow' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'invite_member', arguments: { email: 'bo@acme.test', role: 'viewer' } } }) }));
    expect(res.status).toBe(403);
    expect(res.headers.get('www-authenticate')).toContain('scope="members:write"');
    expect(site.calls.map((c) => c.path)).toEqual(['/api/auth/me']);
  });
});

describe('the builder: one step per tool, never applied by itself', () => {
  const turn = sse([{ type: 'message_start' }, { type: 'text', delta: 'Here is the agent.' }, { type: 'block', block: { type: 'question', text: 'Which tone?', options: ['Friendly', 'Formal'] } }, { type: 'block', block: { type: 'source', path: 'agents/triage.md', content: '---\nname: triage\n---\n' } }]);
  it('there is no builder to choose: a call that still names one builds in this chat; AgentKube.app\'s builder is never started or asked about', async () => {
    const site = stubSite({ 'GET /api/agents': { body: [{ name: 'support' }] }, 'POST /api/builder/sessions': { body: { id: 'c1', caller: 'ai-app', guide: 'g' } }, 'POST /api/builder/sessions/c1/messages': turn });
    for (const [tool, name] of [['new_agent', 'triage'], ['edit_agent', 'support']]) expect((await run(tool, { name, message: 'Sort incoming tickets', builder: 'agentkube' }, site)).result.isError, tool).toBeFalsy();
    expect(site.calls.filter((c) => c.path === '/api/builder/sessions').map((c) => c.body)).toEqual([{ agent: 'triage', caller: 'ai-app' }, { agent: 'support', caller: 'ai-app' }]);
    expect(site.calls.some((c) => c.path === '/api/health')).toBe(false);
  });
  it('edit_agent: an agent that is not there is refused, nothing started', async () => {
    const none = stubSite({ 'GET /api/agents': { body: [] } });
    expect((await run('edit_agent', { name: 'ghost', message: 'x' }, none)).result.isError).toBe(true);
    expect(writes(none)).toEqual([]);
  });
  it('what the AI app reads is never cut: the session, the rule and the next list before a long guide, the guide whole; the next list after big files; every file of a proposal', async () => {
    const guide = `# Guide\n${'long guide line\n'.repeat(900)}END OF GUIDE`;
    const big = `${'x = 1\n'.repeat(1500)}# END OF FILE`;
    const next = { type: 'block', block: { type: 'next', items: [{ kind: 'tool', name: 'cut', agent: 'editor', text: 'build tool cut' }], ready: false, text: 'Still to build:\n- build tool cut' } };
    const refused = { type: 'block', block: { type: 'notice', text: 'tools/bad/TOOL.md was not taken: no kind', tone: 'warn' } };
    const sent = { type: 'block', block: { type: 'source', path: 'tools/cut/cut.py', content: big } };
    for (const [tool, name] of [['new_agent', 'editor'], ['edit_agent', 'support']] as const) {
      const site = stubSite({ 'GET /api/agents': { body: [{ name: 'support' }] }, 'POST /api/builder/sessions': { body: { id: 'bs_123', caller: 'ai-app', guide } }, 'POST /api/builder/sessions/bs_123/messages': sse([next]) });
      const r = await run(tool, { name, message: 'Edit videos' }, site);
      const said = textOf(r);
      for (const s of ['Session: bs_123', words('buildInChat.onlyHere', 'sdk'), '- build tool cut']) { expect(said, tool).toContain(s); expect(said.indexOf(s), `${tool}: ${s}`).toBeLessThan(1500); expect(said.indexOf(s)).toBeLessThan(said.indexOf('# Guide')); }
      expect(said).toContain('END OF GUIDE');
      expect(r.result.structuredContent).toMatchObject({ session: 'bs_123', guide });
    }
    const site = stubSite({ 'GET /api/builder/sessions/bs_123': { body: { id: 'bs_123', caller: 'ai-app', status: 'idle', transcript: [], pending: [{ type: 'source', path: 'tools/cut/cut.py', content: big }, { type: 'diff', path: 'agents/editor.md', diff: '@@ LAST' }] } }, 'POST /api/builder/sessions/bs_123/messages': sse([sent, refused, next]) });
    const m = textOf(await run('builder_message', { session: 'bs_123', files: [{ path: 'tools/cut/cut.py', content: big }] }, site));
    for (const s of ['Session: bs_123', 'Taken: tools/cut/cut.py', 'tools/bad/TOOL.md was not taken: no kind', '- build tool cut']) expect(m).toContain(s);
    expect(m).not.toContain('# END OF FILE');
    const p = textOf(await run('show_build_proposal', { session: 'bs_123' }, site));
    for (const s of ['Waiting to be applied: tools/cut/cut.py, agents/editor.md', '# END OF FILE', '@@ LAST']) expect(p).toContain(s);
  });
  it('builder_message on a build of the console or the CLI: refused with what to do instead, nothing sent', async () => {
    const site = stubSite({ 'GET /api/builder/sessions/b7': { body: { id: 'b7', transcript: [], pending: [] } }, 'POST /api/builder/sessions/b7/messages': turn });
    const r = await run('builder_message', { session: 'b7', message: 'go ahead' }, site);
    expect(r.result.isError).toBe(true);
    expect(textOf(r)).toContain('This build was not started from an AI app. Start one here with new_agent or edit_agent.');
    expect(writes(site)).toEqual([]);
  });
  it('new_agent and edit_agent build in this chat: caller ai-app, the build guide and the next list back; AgentKube.app\'s builder not asked for', async () => {
    const inChat = sse([{ type: 'message_start' }, { type: 'block', block: { type: 'notice', text: 'Still to build:\n- build tool read_website: step 2 of marketing (Approve) uses it; then test it with test_tool', tone: 'info' } }, { type: 'block', block: { type: 'next', items: [{ kind: 'tool', name: 'read_website', agent: 'marketing', text: 'build tool read_website: step 2 of marketing (Approve) uses it; then test it with test_tool' }], ready: false, text: 'Still to build:\n- build tool read_website: step 2 of marketing (Approve) uses it; then test it with test_tool' } }, { type: 'done' }]);
    const site = stubSite({ 'GET /api/agents': { body: [{ name: 'support' }] }, 'POST /api/builder/sessions': { body: { id: 'c1', caller: 'ai-app', guide: 'How to build agents in this chat …', next: [], text: 'x' } }, 'POST /api/builder/sessions/c1/messages': inChat });
    const r = await run('new_agent', { name: 'marketing', message: 'A marketing team' }, site);
    expect(r.result.isError, textOf(r)).toBeFalsy();
    expect(r.result.structuredContent).toMatchObject({ agent: 'marketing', session: 'c1', guide: 'How to build agents in this chat …', next: ['build tool read_website: step 2 of marketing (Approve) uses it; then test it with test_tool'], ready: false, notices: [] });
    // the guide is in what the AI app reads
    expect(textOf(r)).toContain('How to build agents in this chat');
    expect(site.calls.find((c) => c.path === '/api/builder/sessions')!.body).toEqual({ agent: 'marketing', caller: 'ai-app' });
    expect(site.calls.find((c) => c.path === '/api/builder/sessions/c1/messages')!.body).toEqual({ text: 'A marketing team', role: 'user' });
    // no builder health asked: the AI app builds, AgentKube.app\'s builder agents need not be installed
    expect(site.calls.some((c) => c.path === '/api/health')).toBe(false);
    const e = stubSite({ 'GET /api/agents': { body: [{ name: 'support' }] }, 'POST /api/builder/sessions': { body: { id: 'c2', caller: 'ai-app', guide: 'g' } }, 'POST /api/builder/sessions/c2/messages': inChat });
    expect((await run('edit_agent', { name: 'support', message: 'Also refunds' }, e)).result.isError).toBeFalsy();
    expect(e.calls.find((c) => c.path === '/api/builder/sessions')!.body).toEqual({ agent: 'support', caller: 'ai-app' });
  });
  it('builder_message sends the AI app\'s files (whole or a diff) and gives the next list; a file both or neither, or nothing at all, is refused before anything is sent', async () => {
    const ready = sse([{ type: 'block', block: { type: 'source', path: 'tools/read_website/TOOL.md', content: 'x' } }, { type: 'block', block: { type: 'next', items: [], ready: true, text: 'Ready: show the proposal and apply it when the person agrees.' } }]);
    const site = stubSite({ 'GET /api/builder/sessions/c1': { body: { id: 'c1', caller: 'ai-app', transcript: [] } }, 'POST /api/builder/sessions/c1/messages': ready });
    const r = await run('builder_message', { session: 'c1', files: [{ path: 'tools/read_website/TOOL.md', content: 'x' }, { path: 'agents/marketing.md', diff: '@@' }] }, site);
    expect(r.result.structuredContent).toMatchObject({ session: 'c1', proposals: [{ type: 'source', path: 'tools/read_website/TOOL.md' }], next: [], ready: true, then: 'Ready: show the proposal and apply it when the person agrees.' });
    expect(site.calls.find((c) => c.method === 'POST')!.body).toEqual({ text: '', files: [{ path: 'tools/read_website/TOOL.md', content: 'x' }, { path: 'agents/marketing.md', diff: '@@' }] });
    for (const bad of [{ session: 'c1' }, { session: 'c1', files: [{ path: 'a.md' }] }, { session: 'c1', files: [{ path: 'a.md', content: 'x', diff: '@@' }] }]) {
      const none = stubSite({});
      expect((await run('builder_message', bad, none)).result.isError, JSON.stringify(bad)).toBe(true);
      expect(writes(none)).toEqual([]);
    }
  });
  it('builder_message continues; show, apply, reject and stop act on the pending proposals', async () => {
    const pending = { id: 'b1', caller: 'ai-app', status: 'idle', transcript: [], pending: [{ type: 'source', path: 'agents/triage.md', content: 'x' }, { type: 'diff', path: 'agents/support.md', diff: '@@' }] };
    const applied = { written: ['agents/triage.md'], results: [{ path: 'agents/triage.md', kind: 'file', state: 'created' }], agents: ['triage'], broken: [], held: [], failed: [], notices: [], maxAutoRounds: 5 };
    const site = stubSite({ 'POST /api/builder/sessions/b1/messages': turn, 'GET /api/builder/sessions/b1': { body: pending }, 'POST /api/builder/sessions/b1/apply': { body: applied }, 'POST /api/builder/sessions/b1/reject': { body: { ok: true } }, 'POST /api/builder/sessions/b1/stop': { body: { ok: true, wasRunning: true } } });
    expect((await run('builder_message', { session: 'b1', message: 'go ahead' }, site)).result.structuredContent).toMatchObject({ session: 'b1' });
    expect((await run('show_build_proposal', { session: 'b1' }, site)).result.structuredContent).toEqual({ session: 'b1', status: 'idle', pending: pending.pending });
    const a = await run('apply_build_proposal', { session: 'b1' }, site);
    expect(a.result.structuredContent).toMatchObject({ session: 'b1', created: ['agents/triage.md'], agents: ['triage'] });
    expect(site.calls.find((c) => c.path.endsWith('/apply'))!.body).toEqual({ mode: 'all', files: [{ path: 'agents/triage.md', content: 'x' }], diffs: [{ path: 'agents/support.md', diff: '@@' }] });
    await run('reject_build_proposal', { session: 'b1', reason: 'not now' }, site);
    expect(site.calls.filter((c) => c.path.endsWith('/reject')).map((c) => c.body)).toEqual([{ blockType: 'source', path: 'agents/triage.md', reason: 'not now' }, { blockType: 'diff', path: 'agents/support.md', reason: 'not now' }]);
    expect((await run('stop_build', { session: 'b1' }, site)).result.structuredContent).toEqual({ ok: true, wasRunning: true });
    // nothing pending: apply says so, nothing sent
    const empty = stubSite({ 'GET /api/builder/sessions/b9': { body: { id: 'b9', transcript: [], pending: [] } } });
    expect((await run('apply_build_proposal', { session: 'b9' }, empty)).result.isError).toBe(true);
    expect(writes(empty)).toEqual([]);
  });
});

describe('approval-gated tools: the command asks first, no --yes is given, so nothing is changed here', () => {
  const DEL = { delete: { allowed: true, title: '', question: 'Delete support?', keepMemoryDefault: true, keepMemoryLabel: 'Keep memory', text: { keepMemory: 'k', everything: 'e' }, confirm: { keepMemory: 'Delete', everything: 'Delete all' } } };
  const cases: Array<[string, Record<string, unknown>, Record<string, Route>]> = [
    ['delete_agent', { name: 'support' }, { 'GET /api/agents': { body: [{ name: 'support' }] }, 'GET /api/agents/support': { body: DEL } }],
    ['reset_conversation', { id: 's1', step: 2 }, {}],
    ['delete_conversation', { id: 's1' }, { 'GET /api/sessions/s1': { body: { id: 's1', view: { delete: { offered: true, allowed: true, title: '', question: 'Delete this conversation?' } } } } }],
    ['delete_unsaved_conversation_files', { id: 's1' }, { 'GET /api/sessions/s1/files': { body: { files: [{ name: 'a.txt' }], deleteUnsaved: { offered: true, allowed: true, names: ['a.txt'], question: 'Delete 1 unsaved file?', title: '' } } } }],
    ['disconnect_project', { project: 'support' }, { 'GET /api/projects/support/repo': { body: { project: 'support', stored: 'own', label: 'acme/support', where: 'GitHub', line: { state: 'connected', kind: 'github', title: 'In its own repository', disconnect: { allowed: true, title: '', question: 'Move the files back?' } } } } }],
    ['connect_project_github', { project: 'support', repository: 'acme/support' }, { 'GET /api/projects/support/repo': { body: { project: 'support', stored: 'organization', where: 'org', line: { state: 'not-connected', kind: 'github', title: 'Stored in the organization repository', connect: { allowed: true } } } }, 'GET /api/projects/support/repo/choices': { body: { project: 'support', choices: [{ id: 'acme/support', label: 'acme/support', owner: 'acme', repo: 'support' }] } } }],
    ['remove_project_member', { project: 'support', who: 'bo@acme.test' }, {}],
    ['remove_member', { email: 'bo@acme.test' }, { 'GET /api/org/members': { body: { members: [{ email: 'bo@acme.test', role: 'viewer' }], invites: [] } } }],
    ['delete_group', { id: 'g1' }, { 'GET /api/org/groups/g1': { body: { group: { id: 'g1', name: 'Reviewers', members: [], roles: [] } } } }],
  ];
  it.each(cases)('%s: refused by its own question, no write sent', async (name, input, routes) => {
    const site = stubSite(routes);
    const r = await run(name, input, site);
    expect(r.result.isError, textOf(r)).toBe(true);
    // the only call sent is the Inbox park (POST /api/inbox, its gated line); the command itself never ran
    const sent = writes(site);
    expect(sent.filter((c) => c.path !== '/api/inbox')).toEqual([]);
    expect(sent.every((c) => (c.body as { gate?: string }).gate)).toBe(true);
  });
  it('connect_project_github without a repository: the list and GitHub\'s links, nothing parked or sent', async () => {
    const other = { label: 'Use another GitHub organization', url: '/github/connect?project=support', allowed: true, title: 'x' };
    const list = { project: 'support', choices: [{ id: 'acme/agents', label: 'acme/agents', owner: 'acme', repo: 'agents', account: 'acme', inUse: 'the organization' }], github: { organization: 'Acme', accounts: [{ account: 'acme' }], note: 'Only acme/agents is shared.', add: { label: 'Add a repository on GitHub', url: 'https://github.com/organizations/acme/settings/installations/1', note: 'Make it on GitHub first.' }, other } };
    const site = stubSite({ 'GET /api/projects/support/repo': { body: { project: 'support', stored: 'organization', where: 'org', line: { state: 'not-connected', kind: 'github', title: 'Stored in the organization repository', connect: { allowed: true } } } }, 'GET /api/projects/support/repo/choices': { body: list } });
    const r = await run('connect_project_github', { project: 'support' }, site);
    expect(r.result.isError, textOf(r)).toBeFalsy();
    for (const x of ['acme/agents (the organization)', 'Only acme/agents is shared.', 'Add a repository on GitHub: https://github.com/organizations/acme/settings/installations/1', '/github/connect?project=support', 'Make it on GitHub first.']) expect(JSON.stringify(r.result.content)).toContain(x);
    expect(r.result.structuredContent).toEqual(list);
    expect(writes(site)).toEqual([]);
  });
  it('delete_agent keeps memory unless keep_memory is false', () => {
    expect(byName('delete_agent').line({ name: 'support' }).flags).toEqual({ 'keep-memory': true });
    expect(byName('delete_agent').line({ name: 'support', keep_memory: false }).flags).toEqual({ 'remove-memory': true });
  });
});

describe('inputs become the command\'s routes', () => {
  it('set_project: PATCH /api/projects/<slug> with only what is named', async () => {
    const site = stubSite({ 'PATCH /api/projects/support': { body: { project: { slug: 'support' } } } });
    const r = await runPastGate('set_project', { project: 'support', approval: 'off', agents: 'support,triage' }, site);
    expect(r.result.isError, textOf(r)).toBeFalsy();
    expect(writes(site)).toEqual([expect.objectContaining({ method: 'PATCH', path: '/api/projects/support', body: { requireApproval: false, agents: ['support', 'triage'] } })]);
  });
  it('add_project_member: PUT …/projects/<slug>/roles', async () => {
    const site = stubSite({ 'PUT /api/org/projects/support/roles': { body: { ok: true, role: { subject: 'bo@acme.test', subjectType: 'person', roles: ['reviewer'] } } } });
    const r = await runPastGate('add_project_member', { project: 'support', who: 'bo@acme.test', roles: 'reviewer', env: 'prod' }, site);
    expect(r.result.isError, textOf(r)).toBeFalsy();
    expect(writes(site)[0]).toMatchObject({ method: 'PUT', path: '/api/org/projects/support/roles', body: { subjectType: 'person', subject: 'bo@acme.test', roles: ['reviewer'], environments: ['prod'] } });
  });
  it('a project name the CLI reads as a command (new) is refused, nothing sent', async () => {
    const site = stubSite({});
    expect((await run('set_project', { project: 'new', name: 'x' }, site)).result.isError).toBe(true);
    expect(site.calls).toEqual([]);
  });
  it('members and groups: invite, role, create, add, remove, role', async () => {
    const group = { group: { id: 'g1', name: 'Reviewers', members: ['ana@acme.test', 'bo@acme.test'], roles: ['reviewer'] } };
    const site = stubSite({ 'POST /api/org/members': { body: { ok: true, emailed: true } }, 'PATCH /api/org/members/bo@acme.test': { body: { ok: true, member: { email: 'bo@acme.test', labels: ['Builder'] } } }, 'POST /api/org/groups': { body: { ok: true, group: { ...group.group, members: [] } } }, 'GET /api/org/groups/g1': { body: group }, 'PATCH /api/org/groups/g1': { body: group } });
    for (const [n, i] of [['invite_member', { email: 'bo@acme.test', role: 'builder' }], ['set_member_roles', { email: 'bo@acme.test', roles: 'builder,reviewer', env: 'all' }], ['create_group', { name: 'Reviewers', roles: 'reviewer', members: 'ana@acme.test' }], ['add_group_member', { id: 'g1', email: 'cy@acme.test' }], ['remove_group_member', { id: 'g1', email: 'bo@acme.test' }], ['set_group_roles', { id: 'g1', roles: 'release-manager', env: 'prod' }]] as const) {
      const r = await runPastGate(n, i, site);
      expect(r.result.isError, `${n}: ${textOf(r)}`).toBeFalsy();
    }
    expect(writes(site).map((c) => [c.method, c.path, c.body])).toEqual([
      ['POST', '/api/org/members', { email: 'bo@acme.test', role: 'builder' }],
      ['PATCH', '/api/org/members/bo@acme.test', { roles: ['builder', 'reviewer'], environments: [] }],
      ['POST', '/api/org/groups', expect.objectContaining({ name: 'Reviewers', roles: ['reviewer'], members: ['ana@acme.test'] })],
      ['PATCH', '/api/org/groups/g1', { members: ['ana@acme.test', 'bo@acme.test', 'cy@acme.test'] }],
      ['PATCH', '/api/org/groups/g1', { members: ['ana@acme.test'] }],
      ['PATCH', '/api/org/groups/g1', { roles: ['release-manager'], environments: ['prod'] }],
    ]);
  });
  it('invite_member takes one email only', async () => {
    const site = stubSite({});
    for (const email of ['a@acme.test,b@acme.test', 'a@acme.test b@acme.test', 'nobody']) expect((await run('invite_member', { email, role: 'viewer' }, site)).result.isError, email).toBe(true);
    expect(site.calls).toEqual([]);
  });
});

describe('publish: this organization only', () => {
  it('everyone (global) and unverified are refused, nothing sent', async () => {
    const site = stubSite({});
    for (const input of [{ name: 'support', scope: 'global' }, { name: 'support', unverified: true }, { name: 'support', scope: 'global', unverified: true }]) {
      const r = await run('publish_agent', input, site);
      expect(r.result.isError).toBe(true);
    }
    expect(site.calls).toEqual([]);
  });
  it('the line always says --scope org; the command asks first, so nothing is submitted here', async () => {
    expect(byName('publish_agent').line({ name: 'support', title: 'Support Desk' }).flags).toMatchObject({ scope: 'org', title: 'Support Desk' });
    const site = stubSite({ 'POST /api/catalog/snapshot': { body: { project: 'default', readmeFrom: null, snapshot: { agent: 'support', files: [{ path: 'agents/support.md', content: '---\nname: support\n---\n' }], builtinTools: [], secrets: [], handoffs: null } } } });
    const r = await run('publish_agent', { name: 'support', scope: 'org' }, site);
    expect(r.result.isError).toBe(true);
    expect(site.calls.some((c) => c.path === '/api/catalog/submissions')).toBe(false);
  });
});

describe('contents in the answer, never files on this machine', () => {
  const ENV_VIEW = { current: 'local', environments: [], scope: 'organization', defined: { environments: [], unassigned: [] }, names: [], rows: [], choices: { local: ['local'], cloud: ['staging'] }, prod: [], can: { define: { allowed: true, title: '' }, defineProd: { allowed: true, title: '' }, deploy: { allowed: true, reason: '' }, deployProd: { allowed: true, reason: '' } } };
  const deployRoutes = {
    'GET /api/environments': { body: ENV_VIEW }, 'GET /api/deploy/targets': { body: [{ id: 'docker', name: 'Docker', note: '', status: 'ready' }] }, 'GET /api/deploy/latest': { body: { version: '1.4' } }, 'GET /api/agents': { body: [{ name: 'support' }] },
    'GET /api/deploy/docker': { body: { target: { id: 'docker' }, components: ['runtime'], files: [{ name: 'compose.yaml', content: 'services: {}\n' }, { name: 'start.sh', content: '#!/bin/sh\n' }], commands: ['docker compose up -d'], steps: [], envKeys: [] } },
  };
  it('deploy_agent and deploy_all: the rendered files\' contents back, ./out never written', async () => {
    const out = path.resolve(process.cwd(), 'out');
    const before = existsSync(out);
    for (const [n, input] of [['deploy_agent', { name: 'support', env: 'local' }], ['deploy_all', { env: 'local' }]] as const) {
      const site = stubSite(deployRoutes);
      const r = await run(n, input, site);
      expect(r.result.isError, textOf(r)).toBeFalsy();
      expect(r.result.structuredContent).toMatchObject({ target: 'docker', environment: 'local', saved: false, deployed: false, files: [{ name: 'compose.yaml', content: 'services: {}\n' }, { name: 'start.sh', content: '#!/bin/sh\n' }], commands: ['docker compose up -d'] });
      expect(writes(site)).toEqual([]);
    }
    expect(existsSync(out)).toBe(before);
    expect(existsSync(path.join(out, 'deploy-docker-local'))).toBe(false);
    expect(byName('deploy_agent').line({ name: 'support', env: 'local' }).flags).toMatchObject({ 'files-inline': true });
  });
  it('view_conversation_file: a text kind as text; any other kind its original bytes as base64', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]);
    const site = stubSite({
      'GET /api/sessions/s1/files/notes.md/view': { body: { name: 'notes.md', kind: 'markdown', type: 'text/markdown', link: '/api/sessions/s1/files/notes.md', download: '/api/sessions/s1/files/notes.md', note: '', renderer: 'md', mode: 'inline', size: 7 } },
      'GET /api/sessions/s1/files/notes.md': { raw: '# Hello' },
      'GET /api/sessions/s1/files/chart.png/view': { body: { name: 'chart.png', kind: 'image', type: 'image/png', link: '/api/sessions/s1/files/chart.png?preview', download: '/api/sessions/s1/files/chart.png', note: '', renderer: 'image', mode: 'inline', size: png.length } },
      'GET /api/sessions/s1/files/chart.png': { raw: png },
    });
    expect((await run('view_conversation_file', { id: 's1', name: 'notes.md' }, site)).result.structuredContent).toMatchObject({ name: 'notes.md', kind: 'markdown', encoding: 'utf8', content: '# Hello' });
    expect((await run('view_conversation_file', { id: 's1', name: 'chart.png' }, site)).result.structuredContent).toMatchObject({ name: 'chart.png', kind: 'image', encoding: 'base64', content: Buffer.from(png).toString('base64') });
    expect(writes(site)).toEqual([]);
  });
  it('view_conversation_file: a website in a zip a person sent: its files and "ask the person first"; the link only with open_site', async () => {
    const head = { name: 'app.zip', type: 'application/x-site+zip', download: '/d', note: '', renderer: 'zip', mode: 'as-is', size: 9 };
    const VIEW = '/api/sessions/s1/files/app.zip/view';
    const no = stubSite({ [`GET ${VIEW}`]: { body: { ...head, kind: 'tree', link: '/d', entries: [{ name: 'index.html', size: 6, dir: false }], siteOffer: { title: 'Open it?', text: 'Anyone can.', open: 'o', files: 'f' } } } });
    const r = await run('view_conversation_file', { id: 's1', name: 'app.zip' }, no);
    expect(r.result.structuredContent).toMatchObject({ kind: 'tree', entries: [{ name: 'index.html' }], next: words('files.site.askFirst', 'sdk', { title: 'Open it?', text: 'Anyone can.' }) });
    expect(textOf(r)).toContain('Ask the person first');
    expect(r.result.structuredContent).not.toHaveProperty('link');
    expect(no.calls.map((c) => c.query.toString())).toEqual(['']);
    const yes = stubSite({ [`GET ${VIEW}`]: { body: { ...head, kind: 'site', link: 'http://h/preview/o/t/' } } });
    expect((await run('view_conversation_file', { id: 's1', name: 'app.zip', open_site: true }, yes)).result.structuredContent).toMatchObject({ kind: 'site', link: 'http://h/preview/o/t/' });
    expect(yes.calls.map((c) => c.query.toString())).toEqual(['openSite=1']);
  });
  it('a file past the size limit: its size only', async () => {
    const site = stubSite({ 'GET /api/sessions/s1/files/big.zip/view': { body: { name: 'big.zip', kind: 'download', type: 'application/zip', link: '/x', download: '/y', note: '', renderer: 'download', mode: 'inline', size: 5 * 1024 * 1024 } } });
    expect((await run('view_conversation_file', { id: 's1', name: 'big.zip' }, site)).result.structuredContent).toMatchObject({ omitted: true, size: 5 * 1024 * 1024 });
    expect(site.calls.map((c) => c.path)).toEqual(['/api/sessions/s1/files/big.zip/view']);
  });
  it('download_conversation_files: every file of the conversation, contents in the answer', async () => {
    const site = stubSite({ 'GET /api/sessions/s1/files': { body: { files: [{ name: 'a.txt' }, { name: 'b.bin' }] } }, 'GET /api/sessions/s1/files/a.txt': { raw: 'alpha' }, 'GET /api/sessions/s1/files/b.bin': { raw: new Uint8Array([0, 255]) } });
    expect((await run('download_conversation_files', { id: 's1' }, site)).result.structuredContent).toEqual({ conversation: 's1', files: [{ name: 'a.txt', size: 5, encoding: 'utf8', content: 'alpha' }, { name: 'b.bin', size: 2, encoding: 'base64', content: 'AP8=' }] });
  });
  it('download_conversation_files: a large file is named with its size, never fetched', async () => {
    const site = stubSite({ 'GET /api/sessions/s1/files': { body: { files: [{ name: 'clip.mp4', size: 84_000_000 }] } } });
    expect((await run('download_conversation_files', { id: 's1' }, site)).result.structuredContent).toMatchObject({ files: [{ name: 'clip.mp4', size: 84_000_000, omitted: true }] });
    expect(site.calls.map((c) => c.path)).toEqual(['/api/sessions/s1/files']);
  });
  it('send_conversation_file: asks with the size and answers the command that sends the parts', async () => {
    const site = stubSite({ 'PUT /api/sessions/s1/files/my clip.mp4': { body: { name: 'my clip.mp4', size: 9_000_000, upload: 'acme.SECRET', partBytes: 4194304, parts: 3, until: '2026-12-25T10:00:00.000Z' } } });
    const r = await run('send_conversation_file', { id: 's1', name: 'my clip.mp4', size: 9_000_000 }, site);
    expect(r.result.isError, textOf(r)).toBeFalsy();
    expect(writes(site)).toMatchObject([{ method: 'PUT', body: { size: 9_000_000, raise: true } }]);
    const said = textOf(r);
    expect(said).toContain("while [ $i -lt 3 ]; do dd if=\"$f\" bs=4194304 skip=$i count=1");
    expect(said).toContain("-H 'x-agentkubeapp-upload: acme.SECRET'");
    expect(said).toContain('/console/api/sessions/s1/files/my%20clip.mp4?part=$i');
  });
  it('view_repository_file: the Repository\'s Viewer, with the contents', async () => {
    const site = stubSite({ 'GET /api/files/reports/q4.csv': (q) => (q.get('preview') === '1' ? { body: { name: 'reports/q4.csv', kind: 'table', type: 'text/csv', link: '/api/files/reports/q4.csv?preview=content', download: '/api/files/reports/q4.csv', note: '', renderer: 'table', mode: 'inline', size: 7 } } : { raw: 'a,b\n1,2' }) });
    expect((await run('view_repository_file', { path: 'reports/q4.csv' }, site)).result.structuredContent).toMatchObject({ kind: 'table', encoding: 'utf8', content: 'a,b\n1,2' });
  });
  it('export_audit: the records as CSV text, every page, the filters as the query', async () => {
    const SHA = '1a2b3c4'.padEnd(40, '0');
    const rec = (n: number) => ({ id: `r${n}`, at: `2026-12-0${n}T10:00:00Z`, actor: 'ana@acme.test', roles: ['Owner'], action: 'agent.deleted', subject: 'support, "old"', surface: 'mcp', ...(n === 1 ? { app: 'Claude', detail: { commit: SHA } } : {}), project: 'default' });
    const site = stubSite({ 'GET /api/audit': (q) => (q.get('cursor') ? { body: { records: [rec(2)] } } : { body: { records: [rec(1)], cursor: 'c2' } }) });
    const r = await run('export_audit', { action: 'agent.deleted', from: '2026-12-01' }, site);
    expect(r.result.isError, textOf(r)).toBeFalsy();
    const j = r.result.structuredContent as { csv: string; rows: number; truncated: boolean; format: string };
    expect(j).toMatchObject({ format: 'csv', rows: 2, truncated: false });
    expect(j.csv.split('\n')).toEqual([
      'time,actor,roles,action,subject,from,gateway,environment,project,reason,commit',
      '2026-12-01T10:00:00Z,ana@acme.test,Owner,agent.deleted,"support, ""old""",Claude,,,default,,' + SHA,
      // an app the record does not name: its words, never the raw code
      '2026-12-02T10:00:00Z,ana@acme.test,Owner,agent.deleted,"support, ""old""",AI app,,,default,,',
    ]);
    expect(site.calls[0].query.get('action')).toBe('agent.deleted');
    expect(site.calls[0].query.get('from')).toBe('2026-12-01');
    expect(site.calls[1].query.get('cursor')).toBe('c2');
  });
});
