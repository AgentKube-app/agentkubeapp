// The build-more group (src/tools/build-more.ts) and save_skill's new skill: each tool's scope and hint, its input → the
// command line, and a run of the command against a stub site (the routes it calls), plus the refusals made before anything
// is sent (a folder as a knowledge source, an unverified template, a scope the connection lacks).
import { describe, expect, it } from 'vitest';
import { createDoor, runTool, TOOLS, annotationsOf, type ToolEntry } from '../src/index.js';

const BASE = 'http://site.test/console';
const PUBLIC = 'https://agentkube.app';
const SECRET = 'door-secret-for-tests';
const ME = { user: { email: 'ana@acme.test', org: 'acme' }, can: { owner: true, labels: ['Owner'] }, access: { labels: ['Owner'] } };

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
  // the project-name lookup before a change (branding.ts, GET /api/projects) is not the command's own call
  return { fetch, calls, sent: () => calls.filter((c) => c.path !== '/api/auth/me' && !(c.method === 'GET' && c.path === '/api/projects')).map((c) => `${c.method} ${c.path}`) };
}
const byName = (n: string): ToolEntry => { const t = TOOLS.find((x) => x.name === n); if (!t) throw new Error(`no tool ${n}`); return t; };
const run = (n: string, input: Record<string, unknown>, site: ReturnType<typeof stubSite>) => runTool(byName(n), input, 'live', { base: BASE, secret: SECRET, fetch: site.fetch });
const textOf = (r: Awaited<ReturnType<typeof run>>) => (r.result.content[0] as { text: string }).text;

describe('list_mcp_servers: what a server needs first', () => {
  const list = async (more: object) => textOf(await runTool(byName('list_mcp_servers'), {}, 'live', { base: BASE, publicUrl: PUBLIC, secret: SECRET, fetch: stubSite({ 'GET /api/actions': { body: { servers: [{ name: 'crm', target: 'https://crm.example/mcp', status: 'error', tools: [], ...more }] } } }).fetch }));
  const signIn = { state: 'needed', label: 'Sign-in needed', text: 'Some of its tools need you to sign in to Crm.', company: 'Crm', can: { allowed: true, title: 'Sign in' } };
  const keyNeeded = { label: 'Key needed', text: 'crm needs a key.', name: 'CRM_KEY', can: { allowed: true, title: 'Add key' } };
  it('the sentence and the link, or who may; nothing for a public server', async () => {
    expect(await list({ signIn })).toContain(`${signIn.text}\n[Sign in to Crm](${PUBLIC}/mcp/sign-in?server=crm)`);
    expect(await list({ keyNeeded })).toContain(`crm needs a key.\n[Add key](${PUBLIC}/console/settings/mcp)`);
    const no = await list({ keyNeeded: { ...keyNeeded, can: { allowed: false, title: 'Add value · needs Owner or Admin (you are Builder)' } } }); expect(no).toContain('crm needs a key.\nAdd value · needs Owner or Admin'); expect(no).not.toContain('](');
    expect(await list({ status: 'ok' })).not.toContain('](');
  });
});

describe('build-more: each tool\'s command, scope and hint', () => {
  const want: Array<[string, string, string, 'read' | 'write' | 'destructive']> = [
    ['list_knowledge_sources', 'knowledge', 'agents:read', 'read'],
    ['detach_knowledge', 'agent knowledge detach', 'agents:write', 'write'],
    ['test_org_knowledge', 'knowledge test', 'agents:read', 'read'],
    ['add_knowledge_source', 'knowledge add-source', 'agents:write', 'write'],
    ['refresh_knowledge_source', 'knowledge refresh', 'agents:write', 'write'],
    ['refresh_all_knowledge', 'knowledge refresh', 'agents:write', 'write'],
    ['set_knowledge_refresh', 'knowledge refresh-schedule', 'agents:write', 'write'],
    ['check_knowledge', 'knowledge check', 'agents:write', 'write'],
    ['list_tools', 'tools', 'agents:read', 'read'],
    ['import_official_tool', 'tools import', 'agents:write', 'destructive'],
    ['list_skills', 'skills', 'agents:read', 'read'],
    ['list_skill_sources', 'skills sources', 'agents:read', 'read'],
    ['browse_skills', 'skills browse', 'agents:read', 'read'],
    ['add_skill', 'skills add', 'agents:write', 'write'],
    ['list_files', 'files', 'agents:read', 'read'],
    ['file_history', 'files history', 'agents:read', 'read'],
    ['list_mcp_servers', 'mcp', 'agents:read', 'read'],
    ['reconnect_mcp', 'mcp reconnect', 'agents:write', 'write'],
    ['list_models', 'models', 'org:settings:read', 'read'],
    ['model_provider_registry', 'models registry', 'org:settings:read', 'read'],
    ['test_model', 'models test', 'agents:run', 'write'],
    ['list_gallery', 'gallery', 'agents:read', 'read'],
    ['preview_gallery_template', 'gallery preview', 'agents:read', 'read'],
    ['create_from_gallery', 'gallery create', 'agents:write', 'destructive'],
    ['list_gallery_submissions', 'gallery submissions', 'org:settings:read', 'read'],
    ['review_gallery_submission', 'gallery review', 'org:settings:read', 'read'],
    ['list_features', 'features', 'account:read', 'read'],
    ['engine_settings', 'engine settings', 'monitor:read', 'read'],
    ['engine_runtime', 'engine runtime', 'monitor:read', 'read'],
  ];
  it.each(want)('%s runs "%s" under %s, hint %s', (name, command, scope, hint) => {
    expect(byName(name)).toMatchObject({ command, scope, hint });
    expect(annotationsOf(byName(name)).readOnlyHint).toBe(hint === 'read');
  });
  it('tools/list lists every one with its hint', async () => {
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: stubSite({}).fetch });
    const res = await door.fetch(new Request(`${PUBLIC}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer live' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }));
    const tools = ((await res.json()) as { result: { tools: Array<{ name: string; annotations: Record<string, unknown> }> } }).result.tools;
    for (const [name, , , hint] of want) expect(tools.find((t) => t.name === name)?.annotations, name).toMatchObject(annotationsOf({ hint, world: byName(name).world }));
  });
  it('no local files, and never --accept-unverified, --accept-responsibility or --yes but where the command asks', () => {
    for (const [name] of want) {
      const t = byName(name);
      expect(t.files, name).toBeUndefined();
      const line = t.line({ template: 'support-desk', url: 'https://x.test', name: 'support', source: 's', question: 'q', path: 'agents', every: 'daily', model: 'openai', submission: 's1', description: 'd' });
      for (const f of ['accept-unverified', 'accept-responsibility', 'yes', 'file', 'out', 'open']) expect(line.flags?.[f], `${name} --${f}`).toBeUndefined();
      expect(!!t.yes, name).toBe(name === 'create_from_gallery');
    }
  });
});

describe('build-more: input → the command line', () => {
  it('builds each command as typed after aka', () => {
    expect(byName('detach_knowledge').line({ name: 'support', source: 'faq' })).toEqual({ words: ['agent', 'support', 'knowledge', 'detach', 'faq'] });
    expect(byName('test_org_knowledge').line({ question: 'How do I reset?' })).toEqual({ words: ['knowledge', 'test', 'How do I reset?'] });
    expect(byName('add_knowledge_source').line({ url: 'https://help.acme.test', refresh: 'daily' })).toEqual({ words: ['knowledge', 'add-source', 'https://help.acme.test'], flags: { id: undefined, include: undefined, refresh: 'daily' } });
    expect(byName('refresh_knowledge_source').line({ source: 'help-center' })).toEqual({ words: ['knowledge', 'refresh', 'help-center'] });
    expect(byName('refresh_all_knowledge').line({})).toEqual({ words: ['knowledge', 'refresh'], flags: { all: true } });
    expect(byName('set_knowledge_refresh').line({ source: 'help-center', every: 'weekly' })).toEqual({ words: ['knowledge', 'refresh-schedule', 'help-center', 'weekly'] });
    expect(byName('import_official_tool').line({ url: 'https://github.com/agentkubeapp/skills', tool: 'lookup-order', version: 'v1.2.0' }).flags).toEqual({ tool: 'lookup-order', version: 'v1.2.0', name: undefined });
    expect(byName('browse_skills').line({ url: 'anthropics/skills', search: 'pdf' })).toEqual({ words: ['skills', 'browse', 'anthropics/skills'], flags: { search: 'pdf' } });
    expect(byName('add_skill').line({ name: 'explain-charge', description: 'When a charge is unclear' })).toEqual({ words: ['skills', 'add', 'explain-charge'], flags: { description: 'When a charge is unclear' } });
    expect(byName('list_files').line({})).toEqual({ words: ['files'] });
    expect(byName('list_files').line({ path: 'agents/support' })).toEqual({ words: ['files', 'agents/support'] });
    expect(byName('file_history').line({ path: 'agents/support.md' })).toEqual({ words: ['files', 'history', 'agents/support.md'] });
    expect(byName('reconnect_mcp').line({})).toEqual({ words: ['mcp', 'reconnect'] });
    expect(byName('reconnect_mcp').line({ server: 'github' })).toEqual({ words: ['mcp', 'reconnect', 'github'] });
    expect(byName('test_model').line({ model: 'openai/gpt-4o-mini' })).toEqual({ words: ['models', 'test', 'openai/gpt-4o-mini'] });
    expect(byName('preview_gallery_template').line({ template: 'support-desk' })).toEqual({ words: ['gallery', 'support-desk'] });
    expect(byName('create_from_gallery').line({ template: 'support-desk', agent: 'support', tools: { 'lookup-order': 'find-order' }, skills: { a: 'b', c: 'd' } }))
      .toEqual({ words: ['gallery', 'create', 'support-desk'], flags: { agent: 'support', tool: 'lookup-order=find-order', skill: 'a=b,c=d' } });
    expect(byName('review_gallery_submission').line({ submission: 'sub_1' })).toEqual({ words: ['gallery', 'review', 'sub_1'] });
    expect(byName('engine_runtime').line({})).toEqual({ words: ['engine', 'runtime'] });
  });
});

const KNOWLEDGE = { sources: [{ id: 'help-center', name: 'help-center', kind: 'website', status: 'indexed' }] };
const AGENT_KNOWLEDGE = { agent: 'support', sources: [{ id: 'faq', name: 'faq', sub: '', chunks: '', missing: false, detachable: true }], available: [], attach: { allowed: true, title: '' }, detach: { allowed: true, title: '' } };
const TEMPLATE = { id: 'support-desk', check: { ok: true }, template: { body: { agent: 'support', title: 'Support Desk', category: 'support', publisher: 'AgentKubeApp', description: 'd', tools: [], builtinTools: [], secrets: [], files: [], published: '2026-12-01' } } };
const CREATE_VIEW = { project: 'default', plan: { agent: 'support', tools: {}, skills: {} }, state: { agent: 'new', tools: {}, skills: {}, ok: true }, builtinTools: [] };

describe('build-more: each runs its command against the stub site', () => {
  const cases: Array<[string, Record<string, unknown>, Record<string, Answer>, string[]]> = [
    ['list_knowledge_sources', {}, { 'GET /api/knowledge': { body: KNOWLEDGE } }, ['GET /api/knowledge']],
    ['detach_knowledge', { name: 'support', source: 'faq' }, { 'GET /api/agents': { body: [{ name: 'support' }] }, 'GET /api/agents/support/knowledge': { body: AGENT_KNOWLEDGE }, 'POST /api/agents/support/knowledge/detach': { body: { path: 'agents/support.md', diagnostics: [], message: 'Detached faq' } } },
      ['GET /api/agents', 'GET /api/agents/support/knowledge', 'POST /api/agents/support/knowledge/detach']],
    ['test_org_knowledge', { question: 'How do I reset?' }, { 'POST /api/knowledge/test': { body: { passages: [{ source: 'help-center', text: 'x' }] } } }, ['POST /api/knowledge/test']],
    ['add_knowledge_source', { url: 'https://help.acme.test' }, { 'POST /api/knowledge/sources': { body: { source: { id: 'help-acme' }, message: 'Added' } } }, ['POST /api/knowledge/sources']],
    ['refresh_knowledge_source', { source: 'help-center' }, { 'GET /api/knowledge': { body: KNOWLEDGE }, 'POST /api/knowledge/sources/help-center/index': { body: { job: { id: 'j1', status: 'running' } } } }, ['GET /api/knowledge', 'POST /api/knowledge/sources/help-center/index']],
    ['refresh_all_knowledge', {}, { 'POST /api/knowledge/index': { body: { started: 1, message: 'Indexing 1 source' } } }, ['POST /api/knowledge/index']],
    ['set_knowledge_refresh', { source: 'help-center', every: 'daily' }, { 'GET /api/knowledge': { body: KNOWLEDGE }, 'PUT /api/knowledge/sources/help-center': { body: { source: { id: 'help-center', refresh: 'daily' } } } }, ['GET /api/knowledge', 'PUT /api/knowledge/sources/help-center']],
    ['check_knowledge', {}, { 'POST /api/knowledge/check': { body: { checks: [{ id: 'embed', ok: true, detail: '' }] } } }, ['POST /api/knowledge/check']],
    ['list_tools', {}, { 'GET /api/tools': { body: { tools: [] } } }, ['GET /api/tools']],
    ['import_official_tool', { url: 'https://github.com/agentkubeapp/skills/tree/main/tools/lookup-order' }, { 'POST /api/skills/import': { body: { accept: { needed: false }, version: { sha: 'abc1234', short: 'abc1234' }, name: 'lookup-order' } } }, ['POST /api/skills/import', 'POST /api/skills/import']],
    ['list_skills', {}, { 'GET /api/skills': { body: { skills: [{ name: 'refunds', body: '…' }] } } }, ['GET /api/skills']],
    ['list_skill_sources', {}, { 'GET /api/skills/sources': { body: { count: 0, thirdParty: [] } } }, ['GET /api/skills/sources']],
    ['browse_skills', { url: 'https://github.com/anthropics/skills' }, { 'POST /api/skills/browse': { body: { repo: 'anthropics/skills', skills: [] } } }, ['POST /api/skills/browse']],
    ['add_skill', { name: 'explain-charge', description: 'When a charge is unclear' }, { 'POST /api/skills': { body: { path: 'skills/explain-charge/SKILL.md' } } }, ['POST /api/skills']],
    ['list_files', {}, { 'GET /api/folder': { body: { view: { groups: [{ label: 'Agents', files: ['agents/support.md'] }], binary: [] } } } }, ['GET /api/folder']],
    ['file_history', { path: 'agents/support.md' }, { 'GET /api/files/agents/support.md': { body: { path: 'agents/support.md', view: { history: { text: 'One change' } } } } }, ['GET /api/files/agents/support.md']],
    ['list_mcp_servers', {}, { 'GET /api/actions': { body: { servers: [] } } }, ['GET /api/actions']],
    ['reconnect_mcp', {}, { 'GET /api/actions': { body: { servers: [], can: { reconnectAll: { allowed: true } } } }, 'POST /api/actions/reconnect': { body: { servers: [{ name: 'github', status: 'ok' }] } } }, ['GET /api/actions', 'POST /api/actions/reconnect']],
    ['list_models', {}, { 'GET /api/providers': { body: { providers: [] } } }, ['GET /api/providers']],
    ['model_provider_registry', {}, { 'GET /api/providers': { body: { providers: [] } }, 'GET /api/providers/registry': { body: { entries: [] } }, 'GET /api/providers/schemas': { body: { schemas: [] } } }, ['GET /api/providers', 'GET /api/providers/registry', 'GET /api/providers/schemas']],
    ['test_model', { model: 'openai/gpt-4o-mini' }, { 'GET /api/providers': { body: { providers: [{ id: 'openai' }], can: { test: { allowed: true } } } }, 'POST /api/providers/test': { body: { ok: true, latencyMs: 5 } } }, ['GET /api/providers', 'POST /api/providers/test']],
    ['list_gallery', {}, { 'GET /api/catalog/templates': { body: { templates: [TEMPLATE] } } }, ['GET /api/catalog/templates']],
    ['preview_gallery_template', { template: 'support-desk' }, { 'GET /api/catalog/templates': { body: { templates: [TEMPLATE] } } }, ['GET /api/catalog/templates']],
    ['list_gallery_submissions', {}, { 'GET /api/account/orgs/acme/catalog/submissions': { body: { submissions: [], approver: true } } }, ['GET /api/account/orgs/acme/catalog/submissions']],
    ['review_gallery_submission', { submission: 'sub_1' }, { 'GET /api/account/orgs/acme/catalog/submissions/sub_1': { body: { submission: { id: 'sub_1', title: 'Support Desk', agent: 'support', status: 'pending' } } } }, ['GET /api/account/orgs/acme/catalog/submissions/sub_1']],
    ['list_features', {}, { 'GET /api/features': { body: { effective: { 'repository.editor': 'on' } } } }, ['GET /api/features']],
    ['engine_settings', {}, { 'GET /api/engine-settings': { body: { rows: [], orchestration: { max_workers_at_once: 2 }, diagnostics: [] } } }, ['GET /api/engine-settings']],
    ['engine_runtime', {}, { 'GET /api/engine/runtime': { body: { available: true, rows: [], can: { set: { allowed: false, title: '' } } } } }, ['GET /api/engine/runtime']],
  ];
  it.each(cases)('%s', async (name, input, routes, sent) => {
    const site = stubSite(routes);
    const r = await run(name, input, site);
    expect(r.result.isError, textOf(r)).toBeFalsy();
    expect(r.result.structuredContent).toBeDefined();
    expect(site.sent()).toEqual(sent);
  });
  it('add_knowledge_source sends a website with the form\'s defaults', async () => {
    const site = stubSite({ 'POST /api/knowledge/sources': { body: { source: { id: 'help-acme' } } } });
    await run('add_knowledge_source', { url: 'https://help.acme.test', refresh: 'weekly', include: '/guides' }, site);
    expect(site.calls.find((c) => c.method === 'POST')!.body).toEqual({ kind: 'website', refresh: 'weekly', url: 'https://help.acme.test', include: '/guides', formDefaults: true });
  });
  it('add_knowledge_source: a folder or anything not a website is refused, nothing sent', async () => {
    for (const url of ['./docs', '/etc', 'docs', 'ftp://x.test', '--yes']) {
      const site = stubSite({});
      const r = await run('add_knowledge_source', { url }, site);
      expect(r.result.isError, url).toBe(true);
      expect(site.calls, url).toHaveLength(0);
    }
  });
  it('import_official_tool: the check first (dryRun), then the import of the checked commit, never accepting responsibility', async () => {
    const site = stubSite({ 'POST /api/skills/import': { body: { accept: { needed: false }, version: { sha: 'abc1234', short: 'abc1234' } } } });
    await run('import_official_tool', { url: 'https://github.com/agentkubeapp/skills', tool: 'lookup-order' }, site);
    const posts = site.calls.filter((c) => c.method === 'POST').map((c) => c.body);
    expect(posts).toEqual([{ url: 'https://github.com/agentkubeapp/skills', skill: 'lookup-order', kind: 'tool', dryRun: true }, { url: 'https://github.com/agentkubeapp/skills', skill: 'lookup-order', kind: 'tool', version: 'abc1234' }]);
  });
  it('import_official_tool: a source that needs acceptance (third party) stops after the check', async () => {
    const site = stubSite({ 'POST /api/skills/import': { body: { accept: { needed: true }, version: { sha: 'abc1234', short: 'abc1234' } } } });
    const r = await run('import_official_tool', { url: 'https://github.com/acme/tools' }, site);
    expect(r.result.isError).toBe(true);
    expect(site.calls.filter((c) => c.method === 'POST').map((c) => (c.body as { dryRun?: boolean }).dryRun)).toEqual([true]);
  });
  it('create_from_gallery: the dry run, then Create (asked with --yes), into the project named', async () => {
    const site = stubSite({ 'GET /api/catalog/templates': { body: { templates: [TEMPLATE] } }, 'POST /api/catalog/create': { body: { ...CREATE_VIEW, agent: 'support', written: ['agents/support.md'] } } });
    const r = await run('create_from_gallery', { template: 'support-desk', agent: 'support', project: 'billing' }, site);
    expect(r.result.isError, textOf(r)).toBeFalsy();
    const posts = site.calls.filter((c) => c.method === 'POST').map((c) => c.body);
    expect(posts).toEqual([{ template: 'support-desk', names: { agent: 'support' }, dryRun: true }, { template: 'support-desk', names: { agent: 'support' } }]);
  });
  it('create_from_gallery: an unverified template is refused after the dry run (--yes never accepts it)', async () => {
    const unverified = { ...TEMPLATE, unverified: true };
    const site = stubSite({ 'GET /api/catalog/templates': { body: { templates: [unverified] } }, 'POST /api/catalog/create': { body: { ...CREATE_VIEW, unverified: true } } });
    const r = await run('create_from_gallery', { template: 'support-desk' }, site);
    expect(r.result.isError).toBe(true);
    expect(textOf(r)).toContain('--accept-unverified');
    expect(site.calls.filter((c) => c.method === 'POST').map((c) => (c.body as { dryRun?: boolean }).dryRun)).toEqual([true]);
  });
  it('preview_gallery_template: a template named like a gallery command is refused, nothing sent', async () => {
    for (const template of ['create', 'submissions', 'approve', '--json']) {
      const site = stubSite({});
      expect((await run('preview_gallery_template', { template }, site)).result.isError, template).toBe(true);
      expect(site.calls, template).toHaveLength(0);
    }
  });
});

describe('save_skill: a new skill takes a description (+ New skill), then its SKILL.md', () => {
  const starter = { path: 'skills/explain-charge/SKILL.md', mtime: '2026-12-16T10:00:00Z', content: '---\nname: explain-charge\n---\nstarter\n', view: { save: { offered: true, allowed: true, message: 'Edited in file view' } } };
  it('POST /api/skills with the name and description, then PUT the content; both answers back', async () => {
    const site = stubSite({
      'POST /api/skills': { body: { path: 'skills/explain-charge/SKILL.md' } },
      'GET /api/files/skills/explain-charge/SKILL.md': { body: starter },
      'PUT /api/files/skills/explain-charge/SKILL.md': { body: { path: 'skills/explain-charge/SKILL.md', mtime: 'now', diagnostics: [] } },
    });
    const content = '---\nname: explain-charge\ndescription: When a charge is unclear\n---\nExplain the charge.\n';
    const r = await run('save_skill', { name: 'explain-charge', description: 'When a charge is unclear', content, new: true }, site);
    expect(r.result.isError, textOf(r)).toBeFalsy();
    expect(site.sent()).toEqual(['POST /api/skills', 'GET /api/files/skills/explain-charge/SKILL.md', 'PUT /api/files/skills/explain-charge/SKILL.md']);
    expect(site.calls.find((c) => c.method === 'POST')!.body).toEqual({ name: 'explain-charge', description: 'When a charge is unclear' });
    expect(site.calls.find((c) => c.method === 'PUT')!.body).toMatchObject({ content });
    expect(r.result.structuredContent).toEqual({ path: 'skills/explain-charge/SKILL.md', then: [{ path: 'skills/explain-charge/SKILL.md', mtime: 'now', diagnostics: [] }] });
  });
  it('a new skill without a description is refused, nothing sent', async () => {
    const site = stubSite({});
    const r = await run('save_skill', { name: 'explain-charge', content: 'x', new: true }, site);
    expect(r.result.isError).toBe(true);
    expect(site.calls).toHaveLength(0);
  });
});

describe('the new scopes: a connection without them gets 403 naming the scope, nothing run', () => {
  const cases: Array<[string, Record<string, unknown>, string]> = [
    ['list_models', {}, 'org:settings:read'], ['list_gallery_submissions', {}, 'org:settings:read'],
    ['engine_settings', {}, 'monitor:read'], ['engine_runtime', {}, 'monitor:read'],
    ['test_model', { model: 'openai' }, 'agents:run'], ['create_from_gallery', { template: 'support-desk' }, 'agents:write'],
  ];
  it.each(cases)('%s needs %s', async (name, args, needed) => {
    const site = stubSite({ 'GET /api/auth/me': { body: { ...ME, oauth: { scopes: ['account:read', 'agents:read'], app: 'Claude' } } } });
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: site.fetch });
    const res = await door.fetch(new Request(`${PUBLIC}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer narrow' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } }) }));
    expect(res.status).toBe(403);
    expect(res.headers.get('www-authenticate')).toContain(`scope="${needed}"`);
    expect(site.calls.map((c) => c.path)).toEqual(['/api/auth/me']);
  });
});
