// The org group (src/tools/org.ts): the Inbox's acting commands and the organization's settings, read only. Each tool's
// scope and hint, its arguments as its `aka` command line, the route calls that command makes against a stub site, that a
// read tool never writes, and that no answer carries a secret (key, token, client secret, webhook secret, pairing code).
import { describe, expect, it } from 'vitest';
import { createDoor, runTool, TOOLS, type ToolEntry } from '../src/index.js';
import { ORG_TOOLS } from '../src/tools/org.js';

const BASE = 'http://site.test/console';
const PUBLIC = 'https://agentkube.app';
const SECRET = 'door-secret-for-tests';
const ME = { user: { email: 'ana@acme.test', org: 'acme' }, can: { labels: ['Owner'] }, access: { labels: ['Owner'] } };

// secret values a site could hold; none may ever come back from a tool
const KEY_VALUE = 'ak_live_9f8e7d6c5b4a3210SECRETKEY';
const WEBHOOK_SECRET = 'whsec_SECRETSIGNINGVALUE';
const CLIENT_SECRET = 'entra-client-SECRET-value';
const APP_PASSWORD = 'teams-app-SECRET-password';
const PAIRING = 'PAIR-SECRET-123456';
const SECRETS = [KEY_VALUE, WEBHOOK_SECRET, CLIENT_SECRET, APP_PASSWORD, PAIRING, 'SECRET'];
const PK = 'pk_live_publicembedkey';

type Answer = { status?: number; body: unknown };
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
const textOf = (r: Awaited<ReturnType<typeof run>>) => (r.result.content[0] as { text: string }).text;
const everything = (r: Awaited<ReturnType<typeof run>>) => `${textOf(r)}\n${JSON.stringify(r.result.structuredContent ?? null)}`;

// The site's answers, as its routes give them (realistic shapes; a widget-only key's value is in GET /api/access, as the
// server sends it, and must not come back).
const ACCESS = {
  org: { id: 'acme', name: 'Acme' }, files_keep_days: 30,
  keys: [{ id: 'k_1', masked: 'ak_…3210', key: KEY_VALUE, label: 'website', scopes: ['widget'], agents: [], created: '2026-12-01' }],
  allowed_origins: ['https://www.acme.test'], enforce_origins: true, origins_added: { 'https://www.acme.test': '2026-12-01' },
  embed_builder: true, embed_key: PK, embed_base: 'https://agentkube.app/builder/acme',
};
const ROUTES: Record<string, Answer> = {
  'GET /api/inbox/42/files': { body: [{ name: 'invoice.pdf', from: 'customer', type: 'pdf' }] },
  'GET /api/access': { body: ACCESS },
  'GET /api/org/ai-apps': { body: { allowed: true, scopes_allowed: ['account:read', 'inbox:read'], org: { name: 'Acme' } } },
  'GET /api/oauth/apps': { body: { allowed: true, scopes_allowed: ['account:read'], apps: [{ id: 'oac_1', app: 'Claude', email: 'ana@acme.test', scopes: ['account:read'], connected: '2026-12-01' }] } },
  'GET /api/org/members': { body: { members: [{ email: 'ana@acme.test', role: 'owner', labels: ['Owner'] }], invites: [{ email: 'bo@acme.test', role: 'viewer' }] } },
  'GET /api/org/groups': { body: { groups: [{ id: 'g1', name: 'Approvers', members: ['ana@acme.test'], roles: ['approver'] }] } },
  'GET /api/access/roles-table': { body: { sections: ['Agents'], roles: [{ id: 'owner', label: 'Owner', description: '', cells: ['rwd'] }] } },
  'GET /api/org/projects/support/roles': { body: { project: 'support', roles: [{ subject: 'ana@acme.test', subjectType: 'person', roles: ['reviewer'] }] } },
  'GET /api/policy': { body: { version: 3, issued: '2026-12-01', status: 'ok', source: 'agentkubeapp', matrix: { sections: ['Agents'], roles: [] } } },
  'GET /api/policy/pending': { body: { items: [] } },
  'GET /api/policy/scheduled': { body: { items: [] } },
  'GET /api/account/orgs/acme/recovery': { body: { contacts: ['ana@acme.test'] } },
  'GET /api/teams': { body: { teams: [{ id: 'tier1', name: 'Tier 1', members: ['ana@acme.test'], channels: ['chat'], pick: 'queue' }], usedBy: { tier1: ['support'] } } },
  'GET /api/teams/tier1/members': { body: { team: 'tier1', name: 'Tier 1', members: ['ana@acme.test'] } },
  'GET /api/channels/teams': { body: { kind: 'teams', connected: true, account: '00000000-0000-0000-0000-000000000000' } },
  'GET /api/org/sso': { body: { configured: true, provider: 'entra', clientId: 'cid', tenant: 't1', domains: ['acme.test'], secret: { set: true, at: '2026-12-01' } } },
  'GET /api/org/sso/groups': { body: { directory: 'entra', groups: [{ id: 'x', ref: 'entra:x', added: '2026-12-01', by: 'ana@acme.test' }] } },
  'GET /api/org/sso/groups/search': { body: { directory: 'entra', groups: [{ id: 'x', ref: 'entra:x', name: 'Approvers', listed: true }] } },
  'GET /api/org/sso/trusted-apps': { body: { apps: [{ app: '6f1c2a9e-1111-4222-8333-944455556666', added: '2026-12-01', by: 'ana@acme.test' }], sso: true } },
  'GET /api/webhooks': { body: { events: [{ type: 'inbox.decided', text: 'An Inbox item was decided' }], endpoints: [{ id: 'whe_1', url: 'https://portal.acme.test/hooks', events: ['*'], enabled: true, created: '2026-12-01', updated: '2026-12-01' }] } },
  'GET /api/cloud-accounts': { body: { accounts: [{ id: 'ca_1', provider: 'azure', account: 'Contoso', region: 'westeurope', status: 'connected' }] } },
  'GET /api/alm/providers': { body: { providers: [{ id: 'github', name: 'GitHub', connected: true, identity: true, account: 'acme' }] } },
  'GET /api/alm/github/identity': { body: { provider: 'github', member: 'ana@acme.test', linked: true, login: 'ana' } },
};

describe('org tools: command, scope and hint', () => {
  const contract: Array<[string, string, string, 'read' | 'write' | 'destructive']> = [
    ['list_inbox_files', 'inbox files', 'inbox:read', 'read'],
    ['pick_inbox_item', 'pick', 'inbox:decide', 'write'],
    ['reply_inbox_item', 'inbox reply', 'inbox:decide', 'destructive'],
    ['hand_back_inbox_item', 'inbox handback', 'inbox:decide', 'destructive'],
    ['close_inbox_item', 'inbox close', 'inbox:decide', 'destructive'],
    ['show_org', 'org', 'org:settings:read', 'read'],
    ['list_connected_apps', 'org apps', 'account:read', 'read'],
    ['list_all_connected_apps', 'org apps', 'org:settings:read', 'read'],
    ['show_ai_apps_allowed', 'org apps allowed', 'org:settings:read', 'read'],
    ['list_members', 'members', 'org:settings:read', 'read'],
    ['list_groups', 'groups', 'org:settings:read', 'read'],
    ['roles_table', 'roles', 'org:settings:read', 'read'],
    ['show_project_team', 'project team', 'org:settings:read', 'read'],
    ['show_policy', 'policy', 'org:settings:read', 'read'],
    ['list_pending_policy_changes', 'policy pending', 'org:settings:read', 'read'],
    ['list_scheduled_policy_changes', 'policy scheduled', 'org:settings:read', 'read'],
    ['show_recovery_contacts', 'policy recovery-contacts', 'org:settings:read', 'read'],
    ['list_teams', 'teams', 'org:settings:read', 'read'],
    ['list_team_members', 'teams members', 'org:settings:read', 'read'],
    ['show_teams_bot', 'teams bot', 'org:settings:read', 'read'],
    ['show_sso', 'sso', 'org:settings:read', 'read'],
    ['list_sso_groups', 'sso groups', 'org:settings:read', 'read'],
    ['search_sso_groups', 'sso groups search', 'org:settings:read', 'read'],
    ['list_sso_trusted_apps', 'sso trusted-apps', 'org:settings:read', 'read'],
    ['list_api_keys', 'keys', 'org:settings:read', 'read'],
    ['list_allowed_origins', 'keys origins', 'org:settings:read', 'read'],
    ['show_builder_embed', 'keys embed', 'org:settings:read', 'read'],
    ['builder_embed_snippet', 'keys embed snippet', 'org:settings:read', 'read'],
    ['list_webhooks', 'webhooks', 'org:settings:read', 'read'],
    ['list_cloud_accounts', 'cloud-accounts', 'org:settings:read', 'read'],
    ['list_alm_providers', 'alm', 'org:settings:read', 'read'],
    ['github_status', 'github status', 'account:read', 'read'],
    ['github_member_status', 'github status', 'org:settings:read', 'read'],
  ];
  it.each(contract)('%s runs "%s" under %s, hint %s', (name, command, scope, hint) => {
    expect(byName(name)).toMatchObject({ command, scope, hint });
  });
  it('every org tool is in the contract above', () => {
    expect(ORG_TOOLS.map((t) => t.name).sort()).toEqual(contract.map(([n]) => n).sort());
  });
  it('no org tool runs a command that sets, adds, removes, rotates, creates, revokes, invites, links or syncs', () => {
    const CHANGING = /\b(set|add|remove|rotate|create|revoke|invite|link|unlink|sync|import|approve|reject|cancel|recover|notify|enforce|on|off|clear|token|keep-days|delete|connect|disconnect|update|enable|disable|redeliver|test|builder-signin)\b/;
    for (const t of ORG_TOOLS) {
      if (t.scope.startsWith('inbox:')) continue;
      expect(t.command, t.name).not.toMatch(CHANGING);
      const sample = t.line(Object.fromEntries(Object.keys(t.input).map((k) => [k, k === 'member' ? 'sam@acme.test' : `v${k}`])));
      expect(sample.words.join(' '), t.name).not.toMatch(CHANGING);
      expect(t.yes, t.name).toBeFalsy();
    }
  });
});

describe('inputs → the aka command line', () => {
  const cases: Array<[string, Record<string, unknown>, string[], Record<string, unknown>]> = [
    ['list_inbox_files', { id: '42' }, ['inbox', 'files', '42'], {}],
    ['pick_inbox_item', { id: '42' }, ['inbox', 'pick', '42'], {}],
    ['reply_inbox_item', { id: '42', text: ' Your refund is on its way. ' }, ['inbox', 'reply', '42', 'Your refund is on its way.'], {}],
    ['hand_back_inbox_item', { id: '42', note: 'Address confirmed' }, ['inbox', 'handback', '42', 'Address confirmed'], { step: undefined }],
    ['hand_back_inbox_item', { id: '42', step: 2 }, ['inbox', 'handback', '42'], { step: '2' }],
    ['close_inbox_item', { id: '42' }, ['inbox', 'close', '42'], {}],
    ['list_all_connected_apps', {}, ['org', 'apps'], { all: true }],
    ['show_ai_apps_allowed', {}, ['org', 'apps', 'allowed'], {}],
    ['show_project_team', { project: 'support' }, ['project', 'support', 'team'], {}],
    ['show_recovery_contacts', {}, ['policy', 'recovery-contacts'], {}],
    ['list_team_members', { id: 'tier1' }, ['teams', 'members', 'tier1'], {}],
    ['show_teams_bot', {}, ['teams', 'bot', 'show'], {}],
    ['search_sso_groups', { name: 'approvers' }, ['sso', 'groups', 'search', 'approvers'], {}],
    ['builder_embed_snippet', { agent: 'intake-desk' }, ['keys', 'embed', 'snippet'], { agent: 'intake-desk' }],
    ['github_member_status', { member: 'sam@acme.test' }, ['github', 'status'], { member: 'sam@acme.test' }],
  ];
  it.each(cases)('%s %j', (name, input, words, flags) => {
    const l = byName(name).line(input);
    expect(l.words).toEqual(words);
    expect(l.flags ?? {}).toEqual(flags);
  });
  it('hand back with both a note and a step is refused, nothing sent', async () => {
    const site = stubSite({});
    const r = await run('hand_back_inbox_item', { id: '42', note: 'x', step: 2 }, site);
    expect(r.result.isError).toBe(true);
    expect(textOf(r)).toContain('not both');
    expect(site.calls).toEqual([]);
  });
  it('an id or a name the CLI would read as an option is refused, nothing sent', async () => {
    const site = stubSite({});
    for (const [name, input] of [['pick_inbox_item', { id: '--yes' }], ['reply_inbox_item', { id: '-x', text: 'hi' }], ['close_inbox_item', { id: '--json' }], ['list_inbox_files', { id: '-h' }],
      ['list_team_members', { id: '--yes' }], ['search_sso_groups', { name: '--json' }], ['show_project_team', { project: '../x' }], ['show_project_team', { project: '--yes' }]] as const) {
      expect((await run(name, input, site)).result.isError, name).toBe(true);
    }
    expect(site.calls).toEqual([]);
  });
});

describe('the Inbox acting tools call the console\'s routes', () => {
  it('list_inbox_files: GET /api/inbox/<id>/files, nothing written', async () => {
    const site = stubSite(ROUTES);
    const r = await run('list_inbox_files', { id: '42' }, site);
    expect(r.result.isError).toBeFalsy();
    expect(r.result.structuredContent).toEqual({ files: [{ name: 'invoice.pdf', from: 'customer', type: 'pdf' }] });
    expect(writes(site)).toEqual([]);
  });
  it('pick_inbox_item: POST /api/inbox/<id>/pick', async () => {
    const site = stubSite({ 'POST /api/inbox/42/pick': { body: { item: { id: '42', status: 'picked' } } } });
    const r = await run('pick_inbox_item', { id: '42' }, site);
    expect(r.result.isError).toBeFalsy();
    expect(writes(site).map((c) => c.path)).toEqual(['/api/inbox/42/pick']);
  });
  it('reply_inbox_item: picks the item up first, then POST …/messages with the text', async () => {
    const answer = { message: { id: 'm1', text: 'On its way' } };
    const site = stubSite({ 'POST /api/inbox/42/pick': { body: { item: { id: '42' } } }, 'POST /api/inbox/42/messages': { body: answer } });
    const r = await run('reply_inbox_item', { id: '42', text: 'On its way' }, site);
    expect(r.result.structuredContent).toEqual(answer);
    expect(writes(site).map((c) => c.path)).toEqual(['/api/inbox/42/pick', '/api/inbox/42/messages']);
    expect(writes(site)[1].body).toMatchObject({ text: 'On its way' });
  });
  it('hand_back_inbox_item: POST …/handback with the note, or with the step', async () => {
    const answer = { item: { id: '42', agent: 'support' }, session: { step: 2 } };
    const a = stubSite({ 'POST /api/inbox/42/handback': { body: answer } });
    expect((await run('hand_back_inbox_item', { id: '42', note: 'Address confirmed' }, a)).result.structuredContent).toEqual(answer);
    expect(writes(a)[0].body).toMatchObject({ note: 'Address confirmed' });
    expect(writes(a)[0].body).not.toHaveProperty('step');
    const b = stubSite({ 'POST /api/inbox/42/handback': { body: answer } });
    await run('hand_back_inbox_item', { id: '42', step: 2 }, b);
    expect(writes(b)[0].body).toMatchObject({ step: 2 });
    expect(writes(b)[0].body).not.toHaveProperty('note');
  });
  it('close_inbox_item: POST …/close', async () => {
    const site = stubSite({ 'POST /api/inbox/42/close': { body: { item: { id: '42', state: 'closed' } } } });
    const r = await run('close_inbox_item', { id: '42' }, site);
    expect(r.result.structuredContent).toEqual({ item: { id: '42', state: 'closed' } });
    expect(writes(site).map((c) => c.path)).toEqual(['/api/inbox/42/close']);
  });
  it('a done item is refused in the site\'s words', async () => {
    const site = stubSite({ 'POST /api/inbox/42/close': { status: 409, body: { error: 'This item is done' } } });
    const r = await run('close_inbox_item', { id: '42' }, site);
    expect(r.result.isError).toBe(true);
    expect(textOf(r)).toContain('This item is done');
  });
});

describe('the settings tools read only, the routes the commands use', () => {
  // tool, input, the routes it reads (method path; the query aside)
  const reads: Array<[string, Record<string, unknown>, string[]]> = [
    ['show_org', {}, ['GET /api/access']],
    ['list_connected_apps', {}, ['GET /api/oauth/apps']],
    ['list_all_connected_apps', {}, ['GET /api/oauth/apps']],
    ['show_ai_apps_allowed', {}, ['GET /api/org/ai-apps']],
    ['list_members', {}, ['GET /api/org/members']],
    ['list_groups', {}, ['GET /api/org/groups']],
    ['roles_table', {}, ['GET /api/access/roles-table']],
    ['show_project_team', { project: 'support' }, ['GET /api/org/projects/support/roles']],
    ['show_policy', {}, ['GET /api/policy']],
    ['list_pending_policy_changes', {}, ['GET /api/policy/pending']],
    ['list_scheduled_policy_changes', {}, ['GET /api/policy/scheduled']],
    ['show_recovery_contacts', {}, ['GET /api/auth/me', 'GET /api/account/orgs/acme/recovery']],
    ['list_teams', {}, ['GET /api/teams']],
    ['list_team_members', { id: 'tier1' }, ['GET /api/teams/tier1/members']],
    ['show_teams_bot', {}, ['GET /api/channels/teams']],
    ['show_sso', {}, ['GET /api/org/sso']],
    ['list_sso_groups', {}, ['GET /api/org/sso/groups']],
    ['search_sso_groups', { name: 'approvers' }, ['GET /api/org/sso/groups/search']],
    ['list_sso_trusted_apps', {}, ['GET /api/org/sso/trusted-apps']],
    ['list_api_keys', {}, ['GET /api/access']],
    ['list_allowed_origins', {}, ['GET /api/access']],
    ['show_builder_embed', {}, ['GET /api/access']],
    ['builder_embed_snippet', {}, ['GET /api/access']],
    ['list_webhooks', {}, ['GET /api/webhooks']],
    ['list_cloud_accounts', {}, ['GET /api/cloud-accounts']],
    ['list_alm_providers', {}, ['GET /api/alm/providers']],
    ['github_status', {}, ['GET /api/alm/providers', 'GET /api/alm/github/identity']],
    ['github_member_status', { member: 'sam@acme.test' }, ['GET /api/alm/providers', 'GET /api/alm/github/identity']],
  ];
  it.each(reads)('%s: %j reads only, no secret in the answer', async (name, input, routes) => {
    const site = stubSite(ROUTES);
    const r = await run(name, input, site);
    expect(r.result.isError, textOf(r)).toBeFalsy();
    expect(site.calls.map((c) => `${c.method} ${c.path}`)).toEqual(routes);
    expect(writes(site)).toEqual([]);
    const all = everything(r);
    for (const s of SECRETS) expect(all, `${name} carries ${s}`).not.toContain(s);
  });
  it('list_all_connected_apps asks for everyone\'s (?all=1); list_connected_apps for your own', async () => {
    const all = stubSite(ROUTES);
    await run('list_all_connected_apps', {}, all);
    expect(all.calls[0].query.get('all')).toBe('1');
    const own = stubSite(ROUTES);
    await run('list_connected_apps', {}, own);
    expect(own.calls[0].query.get('all')).toBeNull();
  });
  it('github_member_status names the member (?member=)', async () => {
    const site = stubSite(ROUTES);
    await run('github_member_status', { member: 'sam@acme.test' }, site);
    expect(site.calls[1].query.get('member')).toBe('sam@acme.test');
  });
  it('show_org: the name, id and keep-days', async () => {
    const r = await run('show_org', {}, stubSite(ROUTES));
    expect(r.result.structuredContent).toEqual({ org: { id: 'acme', name: 'Acme' }, files_keep_days: 30 });
  });
  it('show_org: Re-check agent access every, read from the same view (no tool of its own, nothing written)', async () => {
    const site = stubSite({ ...ROUTES, 'GET /api/access': { body: { ...ACCESS, access_check_minutes: 5 } } });
    const r = await run('show_org', {}, site);
    expect(r.result.structuredContent).toEqual({ org: { id: 'acme', name: 'Acme' }, files_keep_days: 30, access_check_minutes: 5 });
    expect(writes(site)).toEqual([]);
  });
  it('list_api_keys: the masked form and id, never a value (even a widget key\'s the site sends)', async () => {
    const r = await run('list_api_keys', {}, stubSite(ROUTES));
    expect(r.result.structuredContent).toEqual({ keys: [{ id: 'k_1', masked: 'ak_…3210', label: 'website', scopes: ['widget'], agents: [], created: '2026-12-01' }] });
    expect(everything(r)).not.toContain(KEY_VALUE);
  });
  it('show_builder_embed and builder_embed_snippet: the public pk_ key only', async () => {
    for (const name of ['show_builder_embed', 'builder_embed_snippet']) {
      const r = await run(name, name === 'builder_embed_snippet' ? { agent: 'intake-desk' } : {}, stubSite(ROUTES));
      const all = everything(r);
      expect(all).toContain(PK);
      expect(all).not.toMatch(/\bak_/);
      expect(all).not.toContain(KEY_VALUE);
    }
  });
  it('show_sso: whether a client secret is set, never the secret', async () => {
    const r = await run('show_sso', {}, stubSite(ROUTES));
    expect((r.result.structuredContent as { secret: unknown }).secret).toEqual({ set: true, at: '2026-12-01' });
    expect(everything(r)).not.toMatch(/clientSecret|client_secret/);
  });
});

describe('scope refusal: 403 naming the tool\'s scope, nothing run', () => {
  const cases: Array<[string, Record<string, unknown>, string, string]> = [
    ['list_inbox_files', { id: '42' }, 'inbox:decide', 'inbox:read'],
    ['reply_inbox_item', { id: '42', text: 'hi' }, 'inbox:read', 'inbox:decide'],
    ['close_inbox_item', { id: '42' }, 'inbox:read', 'inbox:decide'],
    ['show_org', {}, 'account:read', 'org:settings:read'],
    ['list_api_keys', {}, 'agents:read', 'org:settings:read'],
    ['list_all_connected_apps', {}, 'account:read', 'org:settings:read'],
    ['list_connected_apps', {}, 'org:settings:read', 'account:read'],
    ['github_member_status', { member: 'sam@acme.test' }, 'account:read', 'org:settings:read'],
  ];
  it.each(cases)('%s without its scope', async (name, args, given, needed) => {
    const site = stubSite({ 'GET /api/auth/me': { body: { ...ME, oauth: { scopes: [given], app: 'Claude' } } } });
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: site.fetch });
    const res = await door.fetch(new Request(`${PUBLIC}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer narrow' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } }) }));
    expect(res.status).toBe(403);
    expect(res.headers.get('www-authenticate')).toContain(`error="insufficient_scope", scope="${needed}"`);
    expect(site.calls.map((c) => c.path)).toEqual(['/api/auth/me']);
  });
  it('tools/list: settings tools read only, reply / hand back / close destructive, open-world only when it reaches outside AgentKube.app', async () => {
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: stubSite({}).fetch });
    const res = await door.fetch(new Request(`${PUBLIC}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer live' }, body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }) }));
    const tools = ((await res.json()) as { result: { tools: Array<{ name: string; annotations: Record<string, unknown> }> } }).result.tools;
    for (const t of ORG_TOOLS) {
      const listed = tools.find((x) => x.name === t.name)!;
      expect(listed, t.name).toBeDefined();
      expect(listed.annotations).toMatchObject({ readOnlyHint: t.hint === 'read', destructiveHint: t.hint === 'destructive', openWorldHint: t.world === true });
    }
    for (const n of ['reply_inbox_item', 'hand_back_inbox_item', 'close_inbox_item']) expect(tools.find((x) => x.name === n)!.annotations).toMatchObject({ destructiveHint: true });
  });
});
