// The agents group's tools: each runs its aka command as the caller against a stub site (arguments → command line, the
// site's JSON back), scope refusals, hints, the spec check before save_agent_file, and names aka would read as a command.
import { describe, expect, it } from 'vitest';
import { words } from '@agentkubeapp/core';
import { createDoor, runTool, TOOLS, annotationsOf } from '../src/index.js';

const BASE = 'http://site.test/console';
const PUBLIC = 'https://agentkube.app';
const SECRET = 'door-secret-for-tests';
const ME = { user: { email: 'ana@acme.test', org: 'acme' }, can: { labels: ['Owner'] }, access: { labels: ['Owner'] } };

const GOOD = `---
name: support
description: Answers order questions
---

# Step 1: Ask for the order number
Ask the customer for their order number.
- else -> resolve
`;
const BAD = `---
name: support
---

No steps here.
`;

const STEPS = { agent: 'support', path: 'agents/support.md', file: { name: 'support' }, steps: [], guardrails: [], diagnostics: [], save: { allowed: true, title: '' } };
const FILE = { path: 'agents/support.md', mtime: '2026-12-14T10:00:00Z', content: GOOD, view: { save: { offered: true, allowed: true, message: 'Edited in file view' } } };

type Answer = { status: number; body: unknown };
interface Call { method: string; path: string; body?: unknown; project?: string | null }
/** A stub of the site: answers by "METHOD /path?query" (then "METHOD /path"); every call is recorded. */
function stubSite(routes: Record<string, Answer>) {
  const calls: Call[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = url.pathname.replace(/^\/console/, '');
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: `${path}${url.search}`, body, project: new Headers(init?.headers).get('x-agentkubeapp-project') });
    const all: Record<string, Answer> = { 'GET /api/auth/me': { status: 200, body: ME }, ...routes };
    const r = all[`${method} ${path}${url.search}`] ?? all[`${method} ${path}`] ?? { status: 404, body: { error: 'not found' } };
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  return { fetch, calls, sent: () => calls.filter((c) => c.path !== '/api/auth/me') };
}

const tool = (name: string) => { const t = TOOLS.find((x) => x.name === name); if (!t) throw new Error(`no tool ${name}`); return t; };
const run = (name: string, input: Record<string, unknown>, site: ReturnType<typeof stubSite>) => runTool(tool(name), input, 'live', { base: BASE, secret: SECRET, fetch: site.fetch });
const textOf = (r: Awaited<ReturnType<typeof run>>) => (r.result.content[0] as { text: string }).text;

describe('the agents group: entries', () => {
  it('scopes and hints as the contract: reads read-only, saves and the tool run destructive, open-world only test_tool', () => {
    const want: Record<string, [string, string]> = {
      list_projects: ['account:read', 'read'], list_agents: ['agents:read', 'read'], show_agent: ['agents:read', 'read'],
      agent_type_rules: ['agents:read', 'read'], get_agent_file: ['agents:read', 'read'], save_agent_file: ['agents:write', 'destructive'],
      save_skill: ['agents:write', 'destructive'], save_tool: ['agents:write', 'destructive'], test_tool: ['agents:write', 'destructive'],
    };
    for (const [name, [scope, hint]] of Object.entries(want)) {
      const t = tool(name);
      expect([t.scope, t.hint], name).toEqual([scope, hint]);
      expect(annotationsOf(t).openWorldHint, t.name).toBe(t.name === 'test_tool');
    }
    expect(annotationsOf(tool('save_agent_file').hint)).toEqual({ readOnlyHint: false, destructiveHint: true, openWorldHint: false });
  });
  it('tools/list shows them with their registry titles and hints', async () => {
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: stubSite({}).fetch });
    const res = await door.fetch(new Request(`${PUBLIC}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer live' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }));
    const list = (await res.json()) as { result: { tools: Array<{ name: string; title: string; annotations: Record<string, unknown> }> } };
    const by = Object.fromEntries(list.result.tools.map((t) => [t.name, t]));
    expect(by.show_agent.title).toBe('aka agent <name> show');
    expect(by.save_agent_file.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, openWorldHint: false });
    expect(by.list_projects.annotations).toMatchObject({ readOnlyHint: true });
  });
});

describe('the agents group: arguments → the command line', () => {
  it('builds each command as typed after aka', () => {
    expect(tool('list_projects').line({})).toEqual({ words: ['projects'] });
    expect(tool('show_agent').line({ name: 'support' })).toEqual({ words: ['agent', 'support', 'show'] });
    expect(tool('agent_type_rules').line({})).toEqual({ words: ['agent-types'] });
    expect(tool('agent_type_rules').line({ type: 'support' })).toEqual({ words: ['agent-types', 'support'] });
    expect(tool('save_agent_file').line({ name: 'support', markdown: GOOD })).toEqual({ words: ['agent', 'support', 'steps', 'set'] });
    expect(tool('save_skill').line({ name: 'explain-charge', content: 'x' })).toEqual({ words: ['files', 'save', 'skills/explain-charge/SKILL.md'] });
    expect(tool('test_tool').line({ tool: 'lookup-order', args: { orderId: 'A1001' } })).toEqual({ words: ['tools', 'test', 'lookup-order'], flags: { args: '{"orderId":"A1001"}' } });
    const save = tool('save_tool').line({ name: 'lookup-order', description: 'Look up an order', kind: 'http', url: 'https://api.acme.test/orders', inputs: [{ name: 'orderId', type: 'string', required: true }] });
    expect(save.words).toEqual(['tools', 'save', 'lookup-order']);
    expect(save.flags).toMatchObject({ description: 'Look up an order', kind: 'http', url: 'https://api.acme.test/orders', inputs: '[{"name":"orderId","type":"string","required":true}]' });
  });
  it('new agent and skill files: `aka files save <path> --new --file … --yes` (the --new flag of run/mcp-p2b)', () => {
    expect(tool('save_agent_file').line({ name: 'triage', markdown: GOOD, new: true })).toEqual({ words: ['files', 'save', 'agents/triage.md'], flags: { new: true } });
    // a new skill: + New skill first (`aka skills add <name> --description …`), then its SKILL.md saved
    expect(tool('save_skill').line({ name: 'explain-charge', description: 'When a charge is unclear', content: 'x', new: true })).toEqual({ words: ['skills', 'add', 'explain-charge'], flags: { description: 'When a charge is unclear' } });
    expect(tool('save_skill').then!({ name: 'explain-charge', description: 'd', content: 'x', new: true })).toEqual([{ line: { words: ['files', 'save', 'skills/explain-charge/SKILL.md'] }, files: { file: { name: 'SKILL.md', text: 'x' } } }]);
    expect(tool('save_agent_file').files!({ name: 'triage', markdown: GOOD })).toEqual({ file: { name: 'agent.md', text: GOOD } });
    expect(tool('save_skill').files!({ name: 'x', content: 'body' })).toEqual({ file: { name: 'SKILL.md', text: 'body' } });
    expect(tool('save_agent_file').yes && tool('save_skill').yes).toBe(true);
  });
});

describe('the agents group: run as the caller against the stub site', () => {
  it('list_projects: GET /api/projects, its JSON back', async () => {
    const body = { projects: [{ slug: 'support', type: 'steps', agents: ['support'] }], default: 'support' };
    const site = stubSite({ 'GET /api/projects': { status: 200, body } });
    const r = await run('list_projects', {}, site);
    expect(r.result.isError).toBeFalsy();
    expect(r.result.structuredContent).toEqual(body);
    expect(site.sent().map((c) => `${c.method} ${c.path}`)).toEqual(['GET /api/projects']);
  });
  it('list_agents: the core call `aka agents` makes (GET /api/agents)', async () => {
    const rows = [{ name: 'support', project: 'support', file: 'agents/support.md', access: 'public' }];
    const site = stubSite({ 'GET /api/agents': { status: 200, body: rows } });
    const r = await run('list_agents', {}, site);
    expect(r.result.structuredContent).toEqual({ result: rows });
  });
  it('show_agent: GET /api/agents then /api/agents/support', async () => {
    const detail = { name: 'support', parsed: { frontmatter: { description: 'x' } } };
    const site = stubSite({ 'GET /api/agents': { status: 200, body: [{ name: 'support' }] }, 'GET /api/agents/support': { status: 200, body: detail } });
    const r = await run('show_agent', { name: 'support' }, site);
    expect(r.result.structuredContent).toEqual(detail);
    expect(site.sent().map((c) => c.path)).toEqual(['/api/agents', '/api/agents/support']);
  });
  it('agent_type_rules: the list, or one type', async () => {
    const site = stubSite({ 'GET /api/agent-types': { status: 200, body: { types: [{ type: 'support' }], problems: [] } }, 'GET /api/agent-types/support': { status: 200, body: { type: 'support', title: 'Support', sections: {} } } });
    expect((await run('agent_type_rules', {}, site)).result.structuredContent).toEqual({ types: [{ type: 'support' }], problems: [] });
    expect((await run('agent_type_rules', { type: 'support' }, site)).result.structuredContent).toMatchObject({ type: 'support' });
  });
  it('get_agent_file: by name (the steps view names the path) or by path', async () => {
    const site = stubSite({ 'GET /api/agents/support/steps': { status: 200, body: STEPS }, 'GET /api/files/agents/support.md?view=1': { status: 200, body: FILE } });
    const byName = await run('get_agent_file', { name: 'support' }, site);
    expect(byName.result.structuredContent).toMatchObject({ path: 'agents/support.md', content: GOOD, steps: { path: 'agents/support.md' } });
    const byPath = await run('get_agent_file', { path: 'agents/support.md' }, site);
    expect(byPath.result.structuredContent).toEqual(FILE);
    const neither = await run('get_agent_file', {}, site);
    expect(neither.result.isError).toBe(true);
    expect(textOf(neither)).toBe(words('account.aiAppNameOrPath', 'sdk'));
  });
  it('save_agent_file: a good file is sent as `steps set --file agent.md --yes`, the server\'s JSON back', async () => {
    const saved = { path: 'agents/support.md', mtime: '2026-12-14T10:01:00Z', diagnostics: [], message: 'Saved' };
    const site = stubSite({ 'GET /api/agents': { status: 200, body: [{ name: 'support' }] }, 'GET /api/agents/support/steps': { status: 200, body: STEPS }, 'PUT /api/agents/support/steps': { status: 200, body: saved } });
    const r = await run('save_agent_file', { name: 'support', markdown: GOOD }, site);
    expect(r.result.isError).toBeFalsy();
    expect(r.result.structuredContent).toEqual(saved);
    const put = site.sent().find((c) => c.method === 'PUT')!;
    expect(put.path).toBe('/api/agents/support/steps');
    expect(put.body).toEqual({ markdown: GOOD });
  });
  it('save_agent_file: a bad file → the spec\'s errors back, nothing sent', async () => {
    const site = stubSite({});
    const r = await run('save_agent_file', { name: 'support', markdown: BAD }, site);
    expect(r.result.isError).toBe(true);
    expect(textOf(r)).toContain(words('account.aiAppAgentFileErrors', 'sdk'));
    expect(textOf(r)).toContain('frontmatter needs "description"');
    expect(site.calls).toHaveLength(0);
  });
  it('save_agent_file: the server\'s refusal comes back as is', async () => {
    const site = stubSite({ 'GET /api/agents': { status: 200, body: [{ name: 'support' }] }, 'GET /api/agents/support/steps': { status: 200, body: { ...STEPS, save: { allowed: false, title: 'Only a Builder can save the steps.' } } } });
    const r = await run('save_agent_file', { name: 'support', markdown: GOOD }, site);
    expect(r.result.isError).toBe(true);
    expect(textOf(r)).toContain('Only a Builder can save the steps.');
    expect(site.sent().some((c) => c.method === 'PUT')).toBe(false);
  });
  it('a 403 insufficient_scope with no scope (a route AI apps may not call) → a plain tool error in the site\'s words, no re-auth', async () => {
    const site = stubSite({ 'GET /api/features': { status: 403, body: { error: 'insufficient_scope', error_description: 'AI apps cannot use this.' } } });
    const r = await run('save_agent_file', { name: 'support', markdown: GOOD, new: true }, site);
    expect(r.result.isError).toBe(true);
    expect(textOf(r)).toBe('AI apps cannot use this.');
    expect(r.refusal).toBeUndefined();
    expect(site.sent().some((c) => c.method !== 'GET')).toBe(false);
  });
  it('a 403 insufficient_scope naming a scope → the re-auth refusal with that scope (as today)', async () => {
    const site = stubSite({ 'GET /api/features': { status: 403, body: { error: 'insufficient_scope', error_description: 'This needs the agents:read scope.', scope: 'agents:read' } } });
    const r = await run('save_agent_file', { name: 'support', markdown: GOOD, new: true }, site);
    expect(r.result.isError).toBe(true);
    expect(textOf(r)).toBe(words('account.aiAppNeedsScope', 'sdk', { label: 'See agents' }));
    expect(r.refusal).toEqual({ status: 403, scope: 'agents:read' });
  });
  it('a 403 insufficient_scope the site says is off in the organization (reason org) → the tool error in its words, no re-auth', async () => {
    const said = 'Change agents is off for AI apps in your organization. An Owner turns it on in Settings › Models and providers › Connected apps › What apps may ask for (CLI: aka org apps allowed on --scopes account:read,agents:read,agents:write). Then sign in again from this app.';
    const site = stubSite({ 'GET /api/features': { status: 403, body: { error: 'insufficient_scope', error_description: said, scope: 'agents:write', reason: 'org' } } });
    const r = await run('save_agent_file', { name: 'support', markdown: GOOD, new: true }, site);
    expect(r.result.isError).toBe(true);
    expect(textOf(r)).toBe(said);
    expect(r.refusal).toBeUndefined();
  });
  it('save_skill: an existing SKILL.md saved with the editor\'s message', async () => {
    const skill = { path: 'skills/explain-charge/SKILL.md', mtime: '2026-12-14T10:00:00Z', content: 'old\n', view: { save: { offered: true, allowed: true, message: 'Edited in file view' } } };
    const site = stubSite({ 'GET /api/files/skills/explain-charge/SKILL.md?view=1': { status: 200, body: skill }, 'PUT /api/files/skills/explain-charge/SKILL.md': { status: 200, body: { path: skill.path, mtime: 'now', diagnostics: [] } } });
    const r = await run('save_skill', { name: 'explain-charge', content: 'new\n' }, site);
    expect(r.result.isError).toBeFalsy();
    const put = site.sent().find((c) => c.method === 'PUT')!;
    expect(put.body).toMatchObject({ content: 'new\n' });
    expect(textOf(r)).toContain('"path":"skills/explain-charge/SKILL.md"');
  });
  it('save_tool: POST /api/tools with the form', async () => {
    const answer = { ok: true, path: 'tools/lookup-order/TOOL.md', content: '…', diagnostics: [], message: 'Saved' };
    const site = stubSite({ 'GET /api/tools?view=1': { status: 200, body: { tools: [], can: { newTool: { allowed: true }, testTool: { allowed: true } } } }, 'POST /api/tools': { status: 200, body: answer } });
    const r = await run('save_tool', { name: 'lookup-order', description: 'Look up an order', kind: 'http', method: 'get', url: 'https://api.acme.test/orders' }, site);
    expect(r.result.structuredContent).toEqual(answer);
    const post = site.sent().find((c) => c.method === 'POST')!;
    expect(post.body).toMatchObject({ name: 'lookup-order', description: 'Look up an order', kind: 'http', http: { method: 'GET', url: 'https://api.acme.test/orders' } });
  });
  it('test_tool: POST /api/tools/lookup-order/test with the args', async () => {
    const answer = { ok: true, result: { status: 'shipped' }, ms: 12 };
    const site = stubSite({ 'GET /api/tools?view=1': { status: 200, body: { tools: [], can: { newTool: { allowed: true }, testTool: { allowed: true } } } }, 'POST /api/tools/lookup-order/test': { status: 200, body: answer } });
    const r = await run('test_tool', { tool: 'lookup-order', args: { orderId: 'A1001' } }, site);
    expect(r.result.structuredContent).toEqual(answer);
    expect(site.sent().find((c) => c.method === 'POST')!.body).toEqual({ args: { orderId: 'A1001' } });
  });
});

describe('save_tool: the tool\'s script files (G2), as save_skill saves SKILL.md', () => {
  const TOOLS_VIEW = { 'GET /api/tools?view=1': { status: 200, body: { tools: [], can: { newTool: { allowed: true }, testTool: { allowed: true } } } } };
  const FORM = { name: 'lookup-order', description: 'Look up an order', kind: 'command', command: 'python3 run.py' };
  it('each script: `aka files save tools/<name>/<path> --file <path> --yes` (a new one with --new), after the form', () => {
    const more = tool('save_tool').then!({ ...FORM, scripts: [{ path: 'run.py', content: 'print(1)\n', new: true }, { path: 'lib/util.py', content: 'x = 1\n' }] });
    expect(more).toEqual([
      { line: { words: ['files', 'save', 'tools/lookup-order/run.py'], flags: { new: true } }, files: { file: { name: 'run.py', text: 'print(1)\n' } } },
      { line: { words: ['files', 'save', 'tools/lookup-order/lib/util.py'] }, files: { file: { name: 'lib/util.py', text: 'x = 1\n' } } },
    ]);
    expect(tool('save_tool').then!(FORM)).toEqual([]);
  });
  it('saves the form, then a new script through PUT /api/files (create-only); both answers back', async () => {
    const answer = { ok: true, path: 'tools/lookup-order/TOOL.md', content: '…', diagnostics: [], message: 'Saved' };
    const script = { path: 'tools/lookup-order/run.py', mtime: '2026-12-14T10:02:00Z', diagnostics: [] };
    const site = stubSite({ ...TOOLS_VIEW, 'POST /api/tools': { status: 200, body: answer }, 'GET /api/features': { status: 200, body: { effective: { 'repository.editor': 'on' } } }, 'PUT /api/files/tools/lookup-order/run.py': { status: 200, body: script } });
    const r = await run('save_tool', { ...FORM, scripts: [{ path: 'run.py', content: 'print(1)\n', new: true }] }, site);
    expect(r.result.isError).toBeFalsy();
    expect(r.result.structuredContent).toEqual({ ...answer, then: [script] });
    const writes = site.sent().filter((c) => c.method !== 'GET');
    expect(writes.map((c) => `${c.method} ${c.path}`)).toEqual(['POST /api/tools', 'PUT /api/files/tools/lookup-order/run.py']);
    expect(writes[1].body).toMatchObject({ content: 'print(1)\n', ifAbsent: true });
  });
  it('a script the server refuses: its words back as the tool\'s error', async () => {
    const site = stubSite({ ...TOOLS_VIEW, 'POST /api/tools': { status: 200, body: { ok: true } }, 'GET /api/features': { status: 200, body: { effective: { 'repository.editor': 'off' } } } });
    const r = await run('save_tool', { ...FORM, scripts: [{ path: 'run.py', content: 'x', new: true }] }, site);
    expect(r.result.isError).toBe(true);
    expect(textOf(r)).toContain(words('repository.newEditorOff', 'cli'));
  });
  it('a script path that is an option, absolute or leaves the tool\'s folder is refused, nothing sent', async () => {
    for (const path of ['--yes', '/etc/passwd', '../agents/support.md', 'a/../../b', '']) {
      const site = stubSite({});
      const r = await run('save_tool', { ...FORM, scripts: [{ path, content: 'x' }] }, site);
      expect(r.result.isError, path).toBe(true);
      expect(site.calls, path).toHaveLength(0);
    }
  });
});

describe('save_agent_file new: the agent joins its project as the builder\'s new agents do', () => {
  it('PUT /api/files/agents/<name>.md carries the project (the route lists a new agent in that project\'s project.yaml)', async () => {
    const saved = { path: 'agents/triage.md', mtime: '2026-12-14T10:03:00Z', diagnostics: [] };
    const site = stubSite({ 'GET /api/features': { status: 200, body: { effective: { 'repository.editor': 'on' } } }, 'PUT /api/files/agents/triage.md': { status: 200, body: saved } });
    const r = await run('save_agent_file', { name: 'triage', markdown: GOOD.replace('name: support', 'name: triage'), new: true, project: 'billing' }, site);
    expect(r.result.isError).toBeFalsy();
    expect(r.result.structuredContent).toEqual(saved);
    const put = site.sent().find((c) => c.method === 'PUT')!;
    expect(put.path).toBe('/api/files/agents/triage.md');
    expect(put.body).toMatchObject({ ifAbsent: true });
    expect(put.project).toBe('billing');
    // every call of the save names the project, as the console's and the builder's do
    expect(site.sent().every((c) => c.project === 'billing')).toBe(true);
  });
});

describe('the agents group: names aka would read as a command or an option', () => {
  it('an agent called approve, publish, pick, files or -x is refused, nothing sent', async () => {
    for (const name of ['approve', 'changes', 'publish', 'pick', 'files', 'whoami', 'Approve', '-x', '--yes', '../secrets', 'a/b', '']) {
      for (const t of ['show_agent', 'save_agent_file', 'get_agent_file'] as const) {
        const site = stubSite({});
        const r = await run(t, t === 'save_agent_file' ? { name, markdown: GOOD } : { name }, site);
        expect(r.result.isError, `${t} ${name}`).toBe(true);
        if (name) expect(textOf(r)).toBe(words('account.aiAppNameIsCommand', 'sdk', { name }));
        expect(site.calls, `${t} ${name}`).toHaveLength(0);
      }
    }
  });
  it('skill, tool and type names starting with - or holding a path are refused, nothing sent', async () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ['save_skill', { name: '--yes', content: 'x' }], ['save_skill', { name: '../agents/support', content: 'x' }],
      ['save_tool', { name: '-x', description: 'd' }], ['test_tool', { tool: '--json' }], ['agent_type_rules', { type: '-h' }],
      ['get_agent_file', { path: '--yes' }],
    ];
    for (const [t, input] of cases) {
      const site = stubSite({});
      const r = await run(t, input, site);
      expect(r.result.isError, t).toBe(true);
      expect(site.calls, t).toHaveLength(0);
    }
  });
  it('an ordinary agent name passes', async () => {
    const site = stubSite({ 'GET /api/agents': { status: 200, body: [{ name: 'support' }] }, 'GET /api/agents/support': { status: 200, body: { name: 'support' } } });
    expect((await run('show_agent', { name: 'support' }, site)).result.isError).toBeFalsy();
  });
});

describe('the agents group: scopes', () => {
  const door = (scopes: string[], site = stubSite({ 'GET /api/auth/me': { status: 200, body: { ...ME, oauth: { scopes, app: 'Claude' } } } })) => ({ site, door: createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: site.fetch }) });
  const callReq = (name: string, args: Record<string, unknown>) => new Request(`${PUBLIC}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer narrow' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } }) });
  it('a save without agents:write: 403 naming it, nothing run', async () => {
    const { site, door: d } = door(['agents:read']);
    const res = await d.fetch(callReq('save_agent_file', { name: 'support', markdown: GOOD }));
    expect(res.status).toBe(403);
    expect(res.headers.get('www-authenticate')).toContain('scope="agents:write"');
    expect(site.calls).toHaveLength(1); // the sign-in check only
  });
  it('a read without agents:read, and list_projects without account:read: 403', async () => {
    const { door: d } = door(['account:read']);
    expect((await d.fetch(callReq('show_agent', { name: 'support' }))).status).toBe(403);
    const { door: d2 } = door(['agents:read', 'agents:write']);
    const res = await d2.fetch(callReq('list_projects', {}));
    expect(res.status).toBe(403);
    expect(res.headers.get('www-authenticate')).toContain('scope="account:read"');
  });
});
