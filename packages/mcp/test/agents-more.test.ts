// More of the agents group (src/tools/agents-more.ts): each tool's contract (command, scope, hint), its arguments as the
// `aka` command's route calls against a stub site, the command's JSON back, scope refusals and the name guard.
import { describe, expect, it } from 'vitest';
import { inboxApprovalWaitText, words } from '@agentkubeapp/core';
import { createDoor, runTool, TOOLS, type ToolEntry } from '../src/index.js';

const BASE = 'http://site.test/console';
const PUBLIC = 'https://agentkube.app';
const SECRET = 'door-secret-for-tests';
const ME = { user: { email: 'ana@acme.test', org: 'acme' }, can: { labels: ['Owner'] }, access: { labels: ['Owner'] } };
const AGENTS = { body: [{ name: 'support' }] };

type Answer = { status?: number; body?: unknown; sse?: string };
/** A stub site: answers by "METHOD /path" (the query cut off), records every call with its query, body and project. */
function stubSite(routes: Record<string, Answer>) {
  const calls: Array<{ method: string; path: string; query: URLSearchParams; body: unknown; project: string | null }> = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    const path = u.pathname.slice(new URL(BASE).pathname.length);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : undefined;
    calls.push({ method, path, query: u.searchParams, body, project: new Headers(init?.headers).get('x-agentkubeapp-project') });
    const a = routes[`${method} ${path}`] ?? (path === '/api/auth/me' ? { body: ME } : { status: 404, body: { error: 'not found' } });
    if (a.sse !== undefined) return new Response(a.sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}
const byName = (n: string): ToolEntry => { const t = TOOLS.find((x) => x.name === n); if (!t) throw new Error(`no tool ${n}`); return t; };
const run = (n: string, input: Record<string, unknown>, site: ReturnType<typeof stubSite>) => runTool(byName(n), input, 'live', { base: BASE, secret: SECRET, fetch: site.fetch });
const writes = (site: ReturnType<typeof stubSite>) => site.calls.filter((c) => c.method !== 'GET');
const textOf = (r: Awaited<ReturnType<typeof run>>) => (r.result.content[0] as { text: string }).text;
const frames = (...evs: unknown[]) => evs.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');

describe('agents-more: the command, scope and hint of each tool', () => {
  const contract: Array<[string, string, string, 'read' | 'write' | 'destructive']> = [
    ['agent_steps', 'steps', 'agents:read', 'read'],
    ['check_agent', 'check', 'agents:read', 'read'],
    ['agent_packages', 'packages', 'agents:read', 'read'],
    ['list_schedules', 'schedules', 'agents:read', 'read'],
    ['pause_schedule', 'schedule', 'agents:write', 'write'],
    ['resume_schedule', 'schedule', 'agents:write', 'write'],
    ['list_agent_memory', 'memory', 'agents:read', 'read'],
    ['decide_agent_memory', 'memory', 'agents:write', 'destructive'],
    ['list_all_memory', 'memory all', 'agents:read', 'read'],
    ['decide_all_memory', 'memory all', 'agents:write', 'destructive'],
    ['list_copies', 'copies', 'agents:read', 'read'],
    ['copy_changes', 'copies changes', 'agents:read', 'read'],
    ['copy_into_project', 'copies copy', 'agents:write', 'write'],
    ['take_org_update', 'copies take', 'agents:write', 'destructive'],
    ['keep_my_copy', 'copies keep', 'agents:write', 'write'],
    ['show_project', 'project', 'account:read', 'read'],
    ['new_project', 'new project', 'agents:write', 'write'],
    ['project_repo', 'project repo', 'agents:read', 'read'],
    ['project_requirements', 'project requirements', 'agents:read', 'read'],
    ['update_requirements', 'project requirements update', 'agents:write', 'destructive'],
    ['status', 'status', 'monitor:read', 'read'],
    ['run_agent', 'run', 'agents:run', 'write'],
    ['list_tests', 'tests', 'agents:read', 'read'],
    ['show_test', 'tests case', 'agents:read', 'read'],
    ['rerun_test', 'test', 'agents:run', 'destructive'],
    ['list_conversation_files', 'conversation files', 'agents:read', 'read'],
    ['save_conversation_file', 'conversation files', 'agents:write', 'write'],
    ['list_environments', 'env', 'agents:read', 'read'],
  ];
  it.each(contract)('%s runs "%s" under %s, hint %s', (name, command, scope, hint) => {
    expect(byName(name)).toMatchObject({ command, scope, hint });
  });
  it('tools/list: reads read-only, decisions destructive, open-world only when it reaches outside AgentKube.app', async () => {
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: stubSite({}).fetch });
    const res = await door.fetch(new Request(`${PUBLIC}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer live' }, body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }) }));
    const tools = ((await res.json()) as { result: { tools: Array<{ name: string; annotations: Record<string, unknown> }> } }).result.tools;
    for (const [name, , , hint] of contract) {
      expect(tools.find((t) => t.name === name)!.annotations, name).toMatchObject({ readOnlyHint: hint === 'read', destructiveHint: hint === 'destructive', openWorldHint: byName(name).world === true });
    }
  });
  it('only rerun_test asks y/N (run with --yes, destructive); run_agent never answers an approval', () => {
    expect(contract.filter(([n]) => byName(n).yes).map(([n]) => n)).toEqual(['rerun_test']);
  });
});

describe('scope refusal: 403 naming the tool\'s scope, nothing run', () => {
  const cases: Array<[string, Record<string, unknown>, string, string]> = [
    ['run_agent', { name: 'support', message: 'hi' }, 'agents:write', 'agents:run'],
    ['rerun_test', { name: 'support' }, 'agents:write', 'agents:run'],
    ['status', {}, 'agents:read', 'monitor:read'],
    ['pause_schedule', { name: 'support' }, 'agents:read', 'agents:write'],
    ['decide_all_memory', { action: 'accept' }, 'agents:read', 'agents:write'],
    ['show_project', { name: 'support' }, 'agents:read', 'account:read'],
  ];
  it.each(cases)('%s without its scope', async (name, args, given, needed) => {
    const site = stubSite({ 'GET /api/auth/me': { body: { ...ME, oauth: { scopes: [given], app: 'Claude' } } } });
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: site.fetch });
    const res = await door.fetch(new Request(`${PUBLIC}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer narrow' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } }) }));
    expect(res.status).toBe(403);
    expect(res.headers.get('www-authenticate')).toContain(`error="insufficient_scope", scope="${needed}"`);
    expect(site.calls.map((c) => c.path)).toEqual(['/api/auth/me']);
  });
});

describe('an agent\'s steps, packages and schedules', () => {
  it('agent_steps: aka agent <name> steps --json (GET …/steps), in the project given', async () => {
    const v = { agent: 'support', path: 'agents/support.md', file: { name: 'support' }, steps: [], guardrails: [], diagnostics: [] };
    const site = stubSite({ 'GET /api/agents': AGENTS, 'GET /api/agents/support/steps': { body: v } });
    const r = await run('agent_steps', { name: 'support', project: 'billing' }, site);
    expect(r.result.structuredContent).toEqual(v);
    expect(site.calls.every((c) => c.project === 'billing')).toBe(true);
    expect(writes(site)).toEqual([]);
  });
  it('check_agent: aka agent <name> check --json, read only: what the steps use but does not exist', async () => {
    const raw = '---\nname: support\ndescription: Helps\nskills: [explain-charge, tone]\ntools: [lookup_order, save_files]\nknowledge: [faq]\n---\n\n# Step 1: Ask\nAsk.\n- do refund_order(id=?)\n- else -> resolve\n';
    const site = stubSite({
      'GET /api/agents': AGENTS, 'GET /api/agents/support': { body: { raw } },
      'GET /api/skills': { body: { skills: [{ name: 'tone' }] } }, 'GET /api/tools': { body: { tools: [{ name: 'lookup_order' }] } },
      'GET /api/actions': { body: { servers: [] } }, 'GET /api/knowledge': { body: { sources: [{ id: 'faq' }] } },
    });
    const r = await run('check_agent', { name: 'support' }, site);
    expect(r.result.isError).toBeFalsy();
    expect(r.result.structuredContent).toEqual({ agent: 'support', ok: false, missing: { skills: ['explain-charge'], tools: ['refund_order'], knowledge: [], mcp: [] } });
    expect(writes(site)).toEqual([]);
  });
  it('agent_packages: GET …/packages', async () => {
    const v = { packages: [] };
    const site = stubSite({ 'GET /api/agents': AGENTS, 'GET /api/agents/support/packages': { body: v } });
    expect((await run('agent_packages', { name: 'support' }, site)).result.structuredContent).toEqual(v);
  });
  const VIEW = { agent: 'support', schedules: [{ id: '3', when: 'daily', state: 'Active', paused: false, say: 'x' }], can: { pause: { allowed: true, title: '' }, resume: { allowed: true, title: '' } } };
  it('list_schedules: GET …/schedules', async () => {
    const site = stubSite({ 'GET /api/agents': AGENTS, 'GET /api/agents/support/schedules': { body: VIEW } });
    expect((await run('list_schedules', { name: 'support' }, site)).result.structuredContent).toEqual(VIEW);
  });
  it('pause_schedule / resume_schedule: POST …/schedules/<id>/pause|resume (the only one without an id)', async () => {
    const answer = { ok: true, changed: true, paused: true, message: 'Paused' };
    const site = stubSite({ 'GET /api/agents': AGENTS, 'GET /api/agents/support/schedules': { body: VIEW }, 'POST /api/agents/support/schedules/3/pause': { body: answer }, 'POST /api/agents/support/schedules/3/resume': { body: answer } });
    expect((await run('pause_schedule', { name: 'support' }, site)).result.isError).toBeFalsy();
    expect((await run('resume_schedule', { name: 'support', id: '3' }, site)).result.isError).toBeFalsy();
    expect(writes(site).map((c) => c.path)).toEqual(['/api/agents/support/schedules/3/pause', '/api/agents/support/schedules/3/resume']);
  });
  it('who may not pause: the server\'s title back as the error, nothing sent', async () => {
    const site = stubSite({ 'GET /api/agents': AGENTS, 'GET /api/agents/support/schedules': { body: { ...VIEW, can: { ...VIEW.can, pause: { allowed: false, title: 'Only builders pause schedules' } } } } });
    const r = await run('pause_schedule', { name: 'support' }, site);
    expect(r.result.isError).toBe(true);
    expect(textOf(r)).toContain('Only builders pause schedules');
    expect(writes(site)).toEqual([]);
  });
});

describe('memory', () => {
  it('list_agent_memory: GET /api/memory/<agent>', async () => {
    const m = { files: [], proposed: [{ id: 'm7', text: 'Prefers email' }] };
    const site = stubSite({ 'GET /api/memory/support': { body: m } });
    expect((await run('list_agent_memory', { name: 'support' }, site)).result.structuredContent).toEqual(m);
    expect(writes(site)).toEqual([]);
  });
  it('decide_agent_memory: POST /api/memory/<agent>/proposals/<id> with the action', async () => {
    const site = stubSite({ 'POST /api/memory/support/proposals/m7': { body: { ok: true } } });
    const r = await run('decide_agent_memory', { name: 'support', id: 'm7', action: 'dismiss' }, site);
    expect(r.result.isError).toBeFalsy();
    expect(writes(site)).toEqual([expect.objectContaining({ path: '/api/memory/support/proposals/m7', body: { action: 'dismiss' } })]);
  });
  it('list_all_memory: GET /api/memory', async () => {
    const v = { pending: [], agents: [] };
    const site = stubSite({ 'GET /api/memory': { body: v } });
    expect((await run('list_all_memory', {}, site)).result.structuredContent).toEqual(v);
  });
  it('decide_all_memory: aka memory accept --all → POST /api/memory {action}', async () => {
    const answer = { action: 'accept', done: 2, failed: 0, results: [] };
    const site = stubSite({ 'POST /api/memory': { body: answer } });
    const r = await run('decide_all_memory', { action: 'accept' }, site);
    expect(r.result.structuredContent).toEqual(answer);
    expect(writes(site)).toEqual([expect.objectContaining({ path: '/api/memory', body: { action: 'accept' } })]);
  });
});

describe('copies', () => {
  it('list_copies: GET /api/shared?agent=', async () => {
    const v = { project: 'support', copies: [] };
    const site = stubSite({ 'GET /api/shared': { body: v } });
    expect((await run('list_copies', { agent: 'support' }, site)).result.structuredContent).toEqual(v);
    expect(site.calls.find((c) => c.path === '/api/shared')!.query.get('agent')).toBe('support');
  });
  it('copy_changes: GET /api/shared/<kind>/<name>/changes', async () => {
    const v = { mode: 'both', conflicts: 0, files: [] };
    const site = stubSite({ 'GET /api/shared/skill/refunds/changes': { body: v } });
    expect((await run('copy_changes', { kind: 'skill', name: 'refunds' }, site)).result.structuredContent).toEqual(v);
  });
  it('copy_into_project, keep_my_copy: POST …/copy and …/keep', async () => {
    const copy = { kind: 'tool', name: 'lookup-order', edited: false };
    const site = stubSite({ 'POST /api/shared/tool/lookup-order/copy': { body: { copied: true, copy } }, 'POST /api/shared/tool/lookup-order/keep': { body: { copy } } });
    expect((await run('copy_into_project', { kind: 'tool', name: 'lookup-order' }, site)).result.isError).toBeFalsy();
    expect((await run('keep_my_copy', { kind: 'tool', name: 'lookup-order' }, site)).result.isError).toBeFalsy();
    expect(writes(site).map((c) => c.path)).toEqual(['/api/shared/tool/lookup-order/copy', '/api/shared/tool/lookup-order/keep']);
  });
  it('take_org_update: the conflicts\' picks as --resolve, POST …/take', async () => {
    const site = stubSite({ 'POST /api/shared/skill/refunds/take': { body: { copy: { kind: 'skill', name: 'refunds' } } } });
    const r = await run('take_org_update', { kind: 'skill', name: 'refunds', resolve: [{ file: 'SKILL.md', conflict: 1, pick: 'org' }] }, site);
    expect(r.result.isError).toBeFalsy();
    expect(JSON.stringify(writes(site)[0].body)).toContain('"SKILL.md":{"1":"org"}');
  });
  it('a kind that is not skill, tool or step is refused by the input schema, a pick file holding a comma by the check', async () => {
    expect(byName('copy_changes').input.kind.safeParse('agent').success).toBe(false);
    const site = stubSite({});
    expect((await run('take_org_update', { kind: 'skill', name: 'refunds', resolve: [{ file: 'a,b', conflict: 0, pick: 'org' }] }, site)).result.isError).toBe(true);
    expect(site.calls).toEqual([]);
  });
});

describe('projects (core calls, never switching the local project)', () => {
  it('show_project: GET /api/projects/<name>, the project back', async () => {
    const p = { slug: 'support', name: 'Support', type: 'steps' };
    const site = stubSite({ 'GET /api/projects/support': { body: { project: p } } });
    expect((await run('show_project', { name: 'support' }, site)).result.structuredContent).toEqual(p);
    expect(writes(site)).toEqual([]);
  });
  it('new_project: POST /api/projects, the first agent named as the CLI suggests it', async () => {
    const answer = { project: { slug: 'support-desk' }, files: ['projects/support-desk/project.yaml'] };
    const site = stubSite({ 'POST /api/projects': { body: answer } });
    const r = await run('new_project', { name: 'Support Desk' }, site);
    expect(r.result.structuredContent).toEqual(answer);
    expect(writes(site)[0].body).toEqual({ name: 'Support Desk', type: 'steps', agent: 'support-desk', agentFile: false, start: 'empty' });
    await run('new_project', { name: 'Ops', type: 'workflow', noAgent: true, requireApproval: true, example: true }, site);
    expect(writes(site)[1].body).toEqual({ name: 'Ops', type: 'workflow', start: 'example', requireApproval: true });
  });
  it('new_project: approval needs a Workflow; agent and noAgent together refused; nothing sent', async () => {
    const site = stubSite({});
    expect((await run('new_project', { name: 'Ops', requireApproval: true }, site)).result.isError).toBe(true);
    expect((await run('new_project', { name: 'Ops', agent: 'a', noAgent: true }, site)).result.isError).toBe(true);
    expect(site.calls).toEqual([]);
  });
  it('project_repo and project_requirements: GET …/repo and …/requirements', async () => {
    const repo = { project: 'support', stored: 'org', where: 'the organization repository' };
    const req = { project: 'support', name: 'Support', path: 'projects/support/requirements.md', exists: true, text: '# Goals\n', edit: { allowed: true, title: '' } };
    const site = stubSite({ 'GET /api/projects/support/repo': { body: repo }, 'GET /api/projects/support/requirements': { body: req } });
    expect((await run('project_repo', { name: 'support' }, site)).result.structuredContent).toEqual(repo);
    // the last commit of the repository, as the server says it
    const own = { ...repo, line: { state: 'connected', kind: 'github', title: 'Connected to GitHub', repository: { label: 'acme/support@main', lastCommit: { sha: '3f2a91c0b7d64e5f8a9012345678901234567890', url: 'https://github.com/acme/support/commit/3f2a91c0b7d64e5f8a9012345678901234567890' } } } };
    expect((await run('project_repo', { name: 'support' }, stubSite({ 'GET /api/projects/support/repo': { body: own } }))).result.structuredContent).toEqual(own);
    expect((await run('project_requirements', { name: 'support' }, site)).result.structuredContent).toEqual(req);
    expect(writes(site)).toEqual([]);
  });
  const REQ = { project: 'support', name: 'Support', path: 'projects/support/requirements.md', exists: true, text: '# Goals\n', edit: { allowed: true, title: '' } };
  it('update_requirements: GET then PUT …/requirements with the whole text', async () => {
    const saved = { ok: true, project: 'support', path: REQ.path, mtime: '2026-12-16T10:00:00Z' };
    const site = stubSite({ 'GET /api/projects/support/requirements': { body: REQ }, 'PUT /api/projects/support/requirements': { body: saved } });
    const r = await run('update_requirements', { name: 'support', text: '# Goals\nAnswer within 2 minutes\n' }, site);
    expect(r.result.structuredContent).toEqual(saved);
    expect(writes(site)).toEqual([expect.objectContaining({ method: 'PUT', body: expect.objectContaining({ text: '# Goals\nAnswer within 2 minutes\n' }) })]);
  });
  it('update_requirements: who may not gets the console\'s title; unchanged text saves nothing', async () => {
    const no = stubSite({ 'GET /api/projects/support/requirements': { body: { ...REQ, edit: { allowed: false, title: 'Only project builders edit requirements' } } } });
    const r = await run('update_requirements', { name: 'support', text: 'x' }, no);
    expect(r.result.isError).toBe(true);
    expect(textOf(r)).toContain('Only project builders edit requirements');
    expect(writes(no)).toEqual([]);
    const same = stubSite({ 'GET /api/projects/support/requirements': { body: REQ } });
    expect((await run('update_requirements', { name: 'support', text: REQ.text }, same)).result.structuredContent).toMatchObject({ unchanged: true });
    expect(writes(same)).toEqual([]);
  });
});

describe('status and one run', () => {
  it('status: aka status --json → GET /api/health?view=1; hosted adds the services report', async () => {
    const h = { mode: 'self-hosted', connection: { ok: true, label: 'Connected' } };
    const site = stubSite({ 'GET /api/health': { body: h } });
    expect((await run('status', {}, site)).result.structuredContent).toEqual(h);
    expect(site.calls.find((c) => c.path === '/api/health')!.query.get('view')).toBe('1');
    expect(site.calls.some((c) => c.path === '/api/inbox')).toBe(false);
    const hosted = stubSite({ 'GET /api/health': { body: { ...h, mode: 'hosted' } }, 'GET /api/services': { body: { place: 'x', services: [{ id: 'db' }] } } });
    expect((await run('status', {}, hosted)).result.structuredContent).toEqual({ ...h, mode: 'hosted', services: [{ id: 'db' }] });
  });
  it('run_agent: a new conversation, the message, the reply and cost back', async () => {
    const site = stubSite({
      'POST /api/sessions': { body: { id: 's1' } },
      'POST /api/sessions/s1/messages': { sse: frames({ type: 'text', delta: 'Order 1042 ' }, { type: 'text', delta: 'ships today.' }) },
      'GET /api/sessions/s1/context': { body: { usage: { totals: { cost: 0.002 } } } },
    });
    const r = await run('run_agent', { name: 'support', message: 'Where is my order 1042?' }, site);
    expect(r.result.isError).toBeFalsy();
    expect(r.result.structuredContent).toEqual({ agent: 'support', conversation: 's1', reply: 'Order 1042 ships today.', files: [], cost: 0.002 });
    expect(writes(site).map((c) => c.path)).toEqual(['/api/sessions', '/api/sessions/s1/messages']);
    expect(writes(site)[1].body).toEqual({ text: 'Where is my order 1042?' });
  });
  it('run_agent: an approval is never answered; the run stops and says it waits in the Inbox', async () => {
    const approval = { id: 'a1', kind: 'tool', step: 1, items: [{ skill: 'refund', args: {} }], request: { title: 'Refund $40' } };
    const site = stubSite({
      'POST /api/sessions': { body: { id: 's2' } },
      'POST /api/sessions/s2/messages': { sse: frames({ type: 'text', delta: 'Asking for approval.' }, { type: 'approval_needed', approval }) },
      'GET /api/sessions/s2/context': { body: {} },
    });
    const r = await run('run_agent', { name: 'support', message: 'Refund order 1042' }, site);
    expect(r.result.structuredContent).toMatchObject({ conversation: 's2', waiting: inboxApprovalWaitText('Refund $40') });
    expect(site.calls.some((c) => c.path.endsWith('/approval'))).toBe(false);
  });
});

describe('tests', () => {
  const CASES = { enabled: true, cases: [{ name: 'refund-request' }], runs: [] };
  it('list_tests: GET /api/tests, the cases with their last run', async () => {
    const site = stubSite({ 'GET /api/tests': { body: CASES } });
    expect((await run('list_tests', {}, site)).result.structuredContent).toEqual({ enabled: true, cases: [{ name: 'refund-request', lastRun: null }] });
  });
  it('show_test: GET /api/tests/cases/<case>, or with a run GET /api/tests/runs/<id>', async () => {
    const c = { file: 'title: x\n', runs: [] };
    const runV = { id: '3', case: 'refund-request', run: 1, checks: [] };
    const site = stubSite({ 'GET /api/tests': { body: CASES }, 'GET /api/tests/cases/refund-request': { body: c }, 'GET /api/tests/runs/3': { body: runV } });
    expect((await run('show_test', { case: 'refund-request' }, site)).result.structuredContent).toEqual(c);
    expect((await run('show_test', { case: 'refund-request', run: '3' }, site)).result.structuredContent).toEqual(runV);
    expect(writes(site)).toEqual([]);
  });
  it('rerun_test: aka agent <name> test <case> --yes --json → the estimate, POST /api/tests/run, the job back', async () => {
    const job = { id: 'j1', status: 'done', runs: [{ id: '4', case: 'refund-request', verdict: 'pass' }], errors: [] };
    const site = stubSite({ 'GET /api/tests/run': { body: { cases: ['refund-request'], confirm: 'About $0.01' } }, 'POST /api/tests/run': { body: { job } } });
    const r = await run('rerun_test', { name: 'support', case: 'refund-request' }, site);
    expect(r.result.structuredContent).toEqual({ job });
    expect(site.calls.find((c) => c.path === '/api/tests/run' && c.method === 'GET')!.query.get('agent')).toBe('support');
    expect(writes(site)).toEqual([expect.objectContaining({ path: '/api/tests/run', body: { agent: 'support', case: 'refund-request', confirm: true } })]);
  });
});

describe('a conversation\'s files, environments', () => {
  const FILES = { files: [{ name: 'report.pdf', from: 'agent', save: { offered: true } }] };
  it('list_conversation_files: GET /api/sessions/<id>/files', async () => {
    const site = stubSite({ 'GET /api/sessions/s1/files': { body: FILES } });
    expect((await run('list_conversation_files', { id: 's1' }, site)).result.structuredContent).toEqual(FILES);
    expect(writes(site)).toEqual([]);
  });
  it('save_conversation_file: POST …/files/<name>/save with the path', async () => {
    const saved = { path: 'docs/report.pdf' };
    const site = stubSite({ 'GET /api/sessions/s1/files': { body: FILES }, 'POST /api/sessions/s1/files/report.pdf/save': { body: saved } });
    const r = await run('save_conversation_file', { id: 's1', file: 'report.pdf', path: 'docs/report.pdf' }, site);
    expect(r.result.structuredContent).toEqual(saved);
    expect(writes(site)).toEqual([expect.objectContaining({ path: '/api/sessions/s1/files/report.pdf/save', body: expect.objectContaining({ path: 'docs/report.pdf' }) })]);
  });
  it('list_environments: GET /api/environments?view=1, one by name', async () => {
    const def = { name: 'staging', runtimes: [], tags: {}, urls: {} };
    const v = { defined: { environments: [def] }, rows: [{ name: 'staging', where: 'docker', components: [], version: '1', conn: 'connected' }] };
    const site = stubSite({ 'GET /api/environments': { body: v } });
    expect((await run('list_environments', {}, site)).result.structuredContent).toEqual({ environments: [{ ...def, protected: false }] });
    expect((await run('list_environments', { name: 'staging' }, site)).result.structuredContent).toEqual(def);
    expect(writes(site)).toEqual([]);
  });
});

describe('the name guard', () => {
  it('names aka would read as another command, an option or a path are refused, nothing sent', async () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ['run_agent', { name: 'approve', message: 'hi' }], ['agent_steps', { name: '--yes' }], ['pause_schedule', { name: 'support', id: '--all' }],
      ['decide_agent_memory', { name: 'support', id: '--yes', action: 'accept' }], ['show_project', { name: '../x' }], ['project_repo', { name: '-h' }],
      ['show_test', { case: '--json' }], ['rerun_test', { name: 'publish' }], ['save_conversation_file', { id: 's1', file: '--yes' }],
      ['list_environments', { name: 'define' }], ['list_environments', { name: 'delete' }], ['copy_into_project', { kind: 'skill', name: '../x' }],
    ];
    for (const [t, input] of cases) {
      const site = stubSite({});
      const r = await run(t, input, site);
      expect(r.result.isError, t).toBe(true);
      expect(site.calls, t).toEqual([]);
    }
    expect(textOf(await run('list_environments', { name: 'define' }, stubSite({})))).toBe(words('account.aiAppNameIsCommand', 'sdk', { name: 'define' }));
  });
});
