// The work group (src/tools/work.ts): each tool's arguments become its `aka` command's route calls against a stub site, the
// command's JSON comes back, a connection without the tool's scope gets 403, and the hints are the contract's.
import { describe, expect, it } from 'vitest';
import { createDoor, runTool, TOOLS, type ToolEntry } from '../src/index.js';

const BASE = 'http://site.test/console';
const PUBLIC = 'https://agentkube.app';
const SECRET = 'door-secret-for-tests';
const ME = { user: { email: 'ana@acme.test', org: 'acme' }, can: { labels: ['Owner'] }, access: { labels: ['Owner'] } };
const KNOWLEDGE = { agent: 'support', sources: [{ id: 'help-center', name: 'help-center', sub: '', chunks: '', missing: false }], available: [{ id: 'faq', name: 'faq', sub: '', chunks: '' }], attach: { allowed: true, title: '' }, detach: { allowed: true, title: '' } };
const GOLIVE = { project: 'default', scope: '', environments: [], channels: [], ignored: [], environmentNames: [], agents: [{ agent: 'support', base: 'http://site.test', snippet: '<script src="w.js"></script>', inline: '', link: 'http://site.test/chat/support', state: 'Live', stateText: 'Live', environments: {} }] };

type Answer = { status?: number; body: unknown };
/** A stub site: answers by "METHOD /path" (the query cut off), records every call with its query and body. */
function stubSite(routes: Record<string, Answer>) {
  const calls: Array<{ method: string; path: string; query: URLSearchParams; body: unknown }> = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    const path = u.pathname.slice(new URL(BASE).pathname.length);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : undefined;
    calls.push({ method, path, query: u.searchParams, body });
    const a = routes[`${method} ${path}`] ?? (path === '/api/auth/me' ? { body: ME } : { status: 404, body: { error: 'not found' } });
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}
const byName = (n: string): ToolEntry => TOOLS.find((t) => t.name === n)!;
const run = (n: string, input: Record<string, unknown>, site: ReturnType<typeof stubSite>) => runTool(byName(n), input, 'live', { base: BASE, secret: SECRET, fetch: site.fetch });
const writes = (site: ReturnType<typeof stubSite>) => site.calls.filter((c) => c.method !== 'GET');
/** The command's output: the result text after the AgentKube.app header (branding.ts). */
const output = (r: { result: { content: unknown[] } }) => (r.result.content[0] as { text: string }).text.split('\n\n').slice(1).join('\n\n');

describe('work tools: the contract\'s command, scope and hint', () => {
  const contract: Array<[string, string, string, 'read' | 'write' | 'destructive']> = [
    ['list_knowledge', 'agent knowledge', 'agents:read', 'read'],
    ['test_knowledge', 'agent knowledge test', 'agents:read', 'read'],
    ['attach_knowledge', 'agent knowledge attach', 'agents:write', 'write'],
    ['list_conversations', 'conversations', 'agents:read', 'read'],
    ['show_conversation', 'conversation', 'agents:read', 'read'],
    ['list_inbox', 'inbox', 'inbox:read', 'read'],
    ['show_inbox_item', 'inbox item', 'inbox:read', 'write'],
    ['approve_inbox_item', 'approve', 'inbox:decide', 'destructive'],
    ['request_changes', 'changes', 'inbox:decide', 'destructive'],
    ['golive_snippet', 'golive', 'agents:read', 'read'],
  ];
  it.each(contract)('%s runs "%s" under %s, hint %s', (name, command, scope, hint) => {
    expect(byName(name)).toMatchObject({ command, scope, hint });
  });
  it('tools/list shows approve and request changes as destructive, open-world (the agent resumes)', async () => {
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: stubSite({}).fetch });
    const res = await door.fetch(new Request(`${PUBLIC}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer live' }, body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }) }));
    const tools = ((await res.json()) as { result: { tools: Array<{ name: string; annotations: Record<string, unknown> }> } }).result.tools;
    for (const n of ['approve_inbox_item', 'request_changes']) expect(tools.find((t) => t.name === n)!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, openWorldHint: true });
    expect(tools.find((t) => t.name === 'list_inbox')!.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
    expect(tools.find((t) => t.name === 'show_inbox_item')!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
  });
});

describe('scope refusal: 403 naming the tool\'s scope, nothing run', () => {
  const cases: Array<[string, Record<string, unknown>, string, string]> = [
    ['list_knowledge', { name: 'support' }, 'inbox:read', 'agents:read'],
    ['attach_knowledge', { name: 'support', source: 'faq' }, 'agents:read', 'agents:write'],
    ['list_inbox', {}, 'inbox:decide', 'inbox:read'],
    ['approve_inbox_item', { id: '42' }, 'inbox:read', 'inbox:decide'],
    ['request_changes', { id: '42' }, 'inbox:read', 'inbox:decide'],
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

describe('knowledge', () => {
  it('list_knowledge: aka agent <name> knowledge --json', async () => {
    const site = stubSite({ 'GET /api/agents': { body: [{ name: 'support' }] }, 'GET /api/agents/support/knowledge': { body: KNOWLEDGE } });
    const r = await run('list_knowledge', { name: 'support' }, site);
    expect(r.result.isError).toBeFalsy();
    expect(r.result.structuredContent).toEqual(KNOWLEDGE);
    expect(writes(site)).toEqual([]);
  });
  it('test_knowledge: the question over the agent\'s sources (POST /api/knowledge/test), the passages back', async () => {
    const passages = { passages: [{ source: 'help-center', path: 'reset.md', score: 0.9, text: 'Use Forgot password.' }] };
    const site = stubSite({ 'GET /api/agents': { body: [{ name: 'support' }] }, 'GET /api/agents/support/knowledge': { body: KNOWLEDGE }, 'POST /api/knowledge/test': { body: passages } });
    const r = await run('test_knowledge', { name: 'support', question: 'How do I reset my password?' }, site);
    expect(r.result.structuredContent).toEqual(passages);
    expect(writes(site)).toEqual([expect.objectContaining({ path: '/api/knowledge/test', body: { query: 'How do I reset my password?', sources: ['help-center'] } })]);
  });
  it('attach_knowledge: POST …/knowledge/attach with the source', async () => {
    const w = { path: 'agents/support.md', mtime: 1, diagnostics: [], message: 'Attached faq' };
    const site = stubSite({ 'GET /api/agents': { body: [{ name: 'support' }] }, 'GET /api/agents/support/knowledge': { body: KNOWLEDGE }, 'POST /api/agents/support/knowledge/attach': { body: w } });
    const r = await run('attach_knowledge', { name: 'support', source: 'faq' }, site);
    expect(r.result.structuredContent).toEqual(w);
    expect(writes(site)).toEqual([expect.objectContaining({ path: '/api/agents/support/knowledge/attach', body: { source: 'faq' } })]);
  });
  it('a name the CLI routes as a command is refused, nothing sent', async () => {
    const site = stubSite({});
    for (const name of ['approve', 'inbox', 'publish', 'new', '--yes']) {
      const r = await run('attach_knowledge', { name, source: 'faq' }, site);
      expect(r.result.isError).toBe(true);
    }
    expect(site.calls).toEqual([]);
  });
});

describe('conversations', () => {
  it('list_conversations: the filters as the console\'s query (GET /api/sessions?view=1)', async () => {
    const list = { sessions: [{ id: 's1' }], view: { total: 1 } };
    const site = stubSite({ 'GET /api/sessions': { body: list } });
    const r = await run('list_conversations', { agent: 'support', environment: 'production', date: '7d', status: 'open', search: 'refund' }, site);
    expect(r.result.structuredContent).toEqual(list);
    const q = Object.fromEntries(site.calls[0].query);
    expect(q).toEqual({ view: '1', agent: 'support', env: 'production', status: 'open', q: 'refund', date: '7' });
  });
  it('show_conversation: GET /api/sessions/<id>?view=1', async () => {
    const s = { id: 's1', agent: 'support', transcript: [] };
    const site = stubSite({ 'GET /api/sessions/s1': { body: s } });
    const r = await run('show_conversation', { id: 's1' }, site);
    expect(r.result.structuredContent).toEqual(s);
    expect(site.calls[0].query.get('view')).toBe('1');
  });
});

describe('the Inbox', () => {
  it('list_inbox: the filter and search, organization-wide', async () => {
    const l = { items: [{ id: '42' }], counts: { all: 1, forme: 1, team: 0, done: 0 } };
    const site = stubSite({ 'GET /api/inbox': { body: l } });
    const r = await run('list_inbox', { filter: 'forme', search: 'refund' }, site);
    expect(r.result.structuredContent).toEqual(l);
    expect(site.calls[0].query.get('q')).toBe('refund');
    expect(site.calls[0].query.get('projects')).toBe('all');
  });
  it('show_inbox_item: the item, and it is marked read as the console does', async () => {
    const v = { item: { id: '42', read: false }, session: null, thread: [], files: [] };
    const site = stubSite({ 'GET /api/inbox/42': { body: v }, 'POST /api/inbox/42/read': { body: { item: { id: '42', read: true } } } });
    const r = await run('show_inbox_item', { id: '42' }, site);
    expect(r.result.structuredContent).toEqual(v);
    expect(writes(site).map((c) => c.path)).toEqual(['/api/inbox/42/read']);
  });
  // J1: `aka inbox approve|changes --json` prints the route's answer, which comes back as the tool's JSON
  it('approve_inbox_item: aka inbox approve <id> [note] → POST …/decision approved, the route\'s JSON back', async () => {
    const answer = { item: { id: '42', state: 'approved' } };
    const site = stubSite({ 'POST /api/inbox/42/decision': { body: answer } });
    const r = await run('approve_inbox_item', { id: '42', note: 'Looks good' }, site);
    expect(r.result.isError).toBeFalsy();
    expect(r.result.structuredContent).toEqual(answer);
    expect(JSON.parse(output(r))).toEqual(answer);
    expect(writes(site)).toEqual([expect.objectContaining({ path: '/api/inbox/42/decision', body: expect.objectContaining({ decision: 'approved', note: 'Looks good' }) })]);
  });
  it('request_changes: aka inbox changes <id> [note] → POST …/decision changes, the route\'s JSON back', async () => {
    const answer = { item: { id: '42', state: 'changes' } };
    const site = stubSite({ 'POST /api/inbox/42/decision': { body: answer } });
    const r = await run('request_changes', { id: '42', note: 'Use the first name' }, site);
    expect(r.result.isError).toBeFalsy();
    expect(r.result.structuredContent).toEqual(answer);
    expect(JSON.parse(output(r))).toEqual(answer);
    expect(writes(site)).toEqual([expect.objectContaining({ path: '/api/inbox/42/decision', body: expect.objectContaining({ decision: 'changes', note: 'Use the first name' }) })]);
  });
  it('approve without a note sends none', async () => {
    const site = stubSite({ 'POST /api/inbox/7/decision': { body: { item: { id: '7' } } } });
    await run('approve_inbox_item', { id: '7' }, site);
    expect(writes(site)[0].body).not.toHaveProperty('note');
  });
  it('a refusal comes back as a tool error in the site\'s words', async () => {
    const site = stubSite({ 'POST /api/inbox/42/decision': { status: 409, body: { error: 'This item is done' } } });
    const r = await run('approve_inbox_item', { id: '42' }, site);
    expect(r.result.isError).toBe(true);
    expect((r.result.content[0] as { text: string }).text).toContain('This item is done');
  });
});

describe('the name guard (adapter.ts), for every tool', () => {
  it('each input that becomes a word of the command line is guarded, except free text (a question, a note, a reply\'s text)', () => {
    const FREE = new Set(['question', 'query', 'note', 'message', 'text']);
    for (const t of TOOLS) {
      const keys = Object.keys(t.input);
      const words = t.line(Object.fromEntries(keys.map((k) => [k, `v-${k}`]))).words;
      for (const k of keys) if (!FREE.has(k) && words.includes(`v-${k}`)) expect(t.names?.[k], `${t.name}.${k}`).toBeDefined();
    }
  });
  it('an id or a source the CLI would read as an option is refused, nothing sent', async () => {
    const site = stubSite({});
    for (const [name, input] of [['show_inbox_item', { id: '--yes' }], ['approve_inbox_item', { id: '-x' }], ['request_changes', { id: '--json' }], ['show_conversation', { id: '-h' }], ['attach_knowledge', { name: 'support', source: '--yes' }]] as const) {
      expect((await run(name, input, site)).result.isError, name).toBe(true);
    }
    expect(site.calls).toEqual([]);
  });
});

describe('Go live', () => {
  it('golive_snippet: aka agent <name> golive --json, the snippet back, nothing written', async () => {
    const site = stubSite({ 'GET /api/agents': { body: [{ name: 'support' }] }, 'GET /api/golive': { body: GOLIVE } });
    const r = await run('golive_snippet', { name: 'support' }, site);
    expect(r.result.isError).toBeFalsy();
    const j = r.result.structuredContent as Record<string, unknown>;
    expect(Object.keys(j)).toEqual(['agent', 'file', 'environment', 'environmentSnippet', 'switches', 'environments', 'comingSoon']);
    expect(j.environmentSnippet).toBe(GOLIVE.agents[0].snippet);
    expect(site.calls.find((c) => c.path === '/api/golive')!.query.get('agent')).toBe('support');
    expect(writes(site)).toEqual([]);
  });
});
