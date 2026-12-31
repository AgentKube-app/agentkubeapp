// The monitor group (src/tools/monitor.ts): each tool's command, scope and hint; its input as the command line; a sample run
// calling the command's routes as the caller (the door's header on every call); gateway status never runs Docker here.
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Docker on the door's machine: every spawn is recorded (none may happen)
const spawned = vi.hoisted(() => [] as string[][]);
vi.mock('node:child_process', async (orig) => {
  const real = await orig<typeof import('node:child_process')>();
  return {
    ...real,
    spawn: (cmd: string, args: string[]) => { spawned.push([cmd, ...args]); throw new Error(`spawn ${cmd} in a test`); },
  };
});

import { createDoor, runTool, TOOLS, type ToolEntry } from '../src/index.js';

const BASE = 'http://site.test/console';
const PUBLIC = 'https://agentkube.app';
const SECRET = 'door-secret-for-tests';
const ME = { user: { email: 'ana@acme.test', org: 'acme' }, can: { labels: ['Owner'] }, access: { labels: ['Owner'] } };

type Answer = { status?: number; body: unknown };
/** A stub site: answers by "METHOD /path" (the query cut off), records every call with its query, body and door header. */
function stubSite(routes: Record<string, Answer>) {
  const calls: Array<{ method: string; path: string; query: URLSearchParams; body: unknown; door: string | null }> = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    const path = u.pathname.slice(new URL(BASE).pathname.length);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : undefined;
    calls.push({ method, path, query: u.searchParams, body, door: new Headers(init?.headers).get('x-agentkubeapp-door') });
    const a = routes[`${method} ${path}`] ?? (path === '/api/auth/me' ? { body: ME } : { status: 404, body: { error: 'not found' } });
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}
const byName = (n: string): ToolEntry => TOOLS.find((t) => t.name === n)!;
const run = (n: string, input: Record<string, unknown>, site: ReturnType<typeof stubSite>) => runTool(byName(n), input, 'live', { base: BASE, secret: SECRET, fetch: site.fetch });
const paths = (site: ReturnType<typeof stubSite>) => site.calls.map((c) => `${c.method} ${c.path}`);

beforeEach(() => { spawned.length = 0; });

describe('monitor tools: command, scope and hint', () => {
  const contract: Array<[string, string, string, 'read' | 'write' | 'destructive']> = [
    ['monitor', 'monitor', 'monitor:read', 'read'],
    ['monitor_org', 'monitor org', 'monitor:read', 'read'],
    ['monitor_environments', 'monitor environments', 'monitor:read', 'read'],
    ['monitor_stats', 'monitor stats', 'monitor:read', 'read'],
    ['audit_log', 'audit', 'monitor:read', 'read'],
    ['list_webhook_deliveries', 'webhooks deliveries', 'monitor:read', 'read'],
    ['show_webhook_delivery', 'webhooks delivery', 'monitor:read', 'read'],
    ['gateway_status', 'gateway status', 'monitor:read', 'read'],
    ['gateway_secrets', 'gateway secrets', 'monitor:read', 'read'],
    ['gateway_packages', 'gateway packages', 'monitor:read', 'read'],
    ['gateway_sbom', 'gateway packages', 'monitor:read', 'read'],
    ['remove_gateway_package', 'gateway packages', 'gateways:write', 'destructive'],
    ['remove_agent_packages', 'packages remove', 'gateways:write', 'destructive'],
    ['gateway_sandbox', 'gateway sandbox', 'monitor:read', 'read'],
    ['set_gateway_sandbox', 'gateway sandbox', 'gateways:write', 'write'],
    ['gateway_tags', 'gateway tag', 'monitor:read', 'read'],
    ['set_gateway_tags', 'gateway tag', 'gateways:write', 'write'],
    ['list_gateway_deploys', 'gateway deploys', 'monitor:read', 'read'],
    ['show_gateway_deploy', 'gateway deploys', 'monitor:read', 'read'],
    ['tool_runs_on', 'tools runs-on', 'agents:read', 'read'],
    ['set_tool_runs_on', 'tools runs-on', 'gateways:write', 'write'],
    ['env_runtimes', 'env runtimes', 'monitor:read', 'read'],
    ['env_names', 'env names', 'monitor:read', 'read'],
    ['sso_test', 'sso test', 'monitor:read', 'read'],
  ];
  it.each(contract)('%s runs "%s" under %s, hint %s', (name, command, scope, hint) => {
    expect(byName(name)).toMatchObject({ command, scope, hint });
  });
  it('no tool of the group passes --override, --watch or a local file; only remove_gateway_package asks y/N (--yes, destructive)', () => {
    for (const [name] of contract) {
      const t = byName(name);
      expect(t.files, name).toBeUndefined();
      expect(t.yes ?? false, name).toBe(name === 'remove_gateway_package');
    }
    const all = contract.flatMap(([name]) => Object.keys(byName(name).line({ gateway: 'gw', deploy: 'd', id: 'x', name: 'support', tool: 't', place: 'agentkubeapp' } as never).flags ?? {}));
    for (const f of ['override', 'watch', 'out', 'export', 'yes', 'follow']) expect(all).not.toContain(f);
  });
});

describe('inputs become the command line', () => {
  const cases: Array<[string, Record<string, unknown>, { words: string[]; flags?: Record<string, unknown> }]> = [
    ['monitor', { agent: 'support', window: '7d', byModel: true }, { words: ['monitor', 'support'], flags: { window: '7d', 'by-model': true } }],
    ['monitor', {}, { words: ['monitor'], flags: { window: undefined, 'by-model': undefined } }],
    ['monitor_org', { window: 'all' }, { words: ['monitor'], flags: { org: true, window: 'all' } }],
    ['monitor_environments', { agent: 'support' }, { words: ['monitor', 'support'], flags: { 'by-environment': true } }],
    ['monitor_stats', {}, { words: ['monitor'], flags: { stats: true } }],
    ['audit_log', { limit: 50, action: 'gateway.deploy.override', from: '2026-12-01', project: 'support' }, { words: ['audit', '50'], flags: { from: '2026-12-01', to: undefined, actor: undefined, action: 'gateway.deploy.override', gateway: undefined, project: 'support', cursor: undefined } }],
    ['list_webhook_deliveries', { state: 'failed', endpoint: 'whe_1', limit: 20 }, { words: ['webhooks', 'deliveries'], flags: { endpoint: 'whe_1', state: 'failed', event: undefined, limit: '20' } }],
    ['show_webhook_delivery', { id: 'dlv_1' }, { words: ['webhooks', 'delivery', 'dlv_1'] }],
    ['gateway_status', {}, { words: ['gateway', 'status'], flags: { 'in-process': true } }],
    ['gateway_secrets', {}, { words: ['gateway', 'secrets'], flags: { 'in-process': true } }],
    ['gateway_packages', {}, { words: ['gateway', 'packages'], flags: { 'in-process': true } }],
    ['gateway_sbom', {}, { words: ['gateway', 'packages'], flags: { sbom: true, 'in-process': true } }],
    ['remove_gateway_package', { id: 'pkg-12' }, { words: ['gateway', 'packages', 'remove', 'pkg-12'], flags: { 'in-process': true } }],
    ['remove_agent_packages', { name: 'support', tool: 'lookup' }, { words: ['agent', 'support', 'packages', 'remove', 'lookup'] }],
    ['gateway_sandbox', {}, { words: ['gateway', 'sandbox'], flags: { 'in-process': true } }],
    ['set_gateway_sandbox', { budgetPct: 60, idleMinutes: 30 }, { words: ['gateway', 'sandbox', 'set', 'budget-pct=60', 'idle-minutes=30'], flags: { 'in-process': true } }],
    ['gateway_tags', {}, { words: ['gateway', 'tag'], flags: { 'in-process': true } }],
    ['set_gateway_tags', { gateway: 'gw-1', tags: { environment: 'dev', team: 'payments' }, remove: ['old', 'older'] }, { words: ['gateway', 'tag', 'gw-1', 'environment=dev', 'team=payments'], flags: { remove: 'old,older', 'in-process': true } }],
    ['list_gateway_deploys', { gateway: 'acme-prod' }, { words: ['gateway', 'deploys', 'acme-prod'], flags: { 'in-process': true } }],
    ['show_gateway_deploy', { gateway: 'acme-prod', deploy: 'dep_1' }, { words: ['gateway', 'deploys', 'acme-prod', 'dep_1'], flags: { 'in-process': true } }],
    ['tool_runs_on', {}, { words: ['tools', 'runs-on'] }],
    ['set_tool_runs_on', { tool: 'lookup', place: 'my-server' }, { words: ['tools', 'runs-on', 'lookup', 'my-server'] }],
    ['env_runtimes', {}, { words: ['env', 'runtimes'] }],
    ['env_names', {}, { words: ['env', 'names'] }],
    ['sso_test', {}, { words: ['sso', 'test'] }],
  ];
  it.each(cases)('%s %j', (name, input, line) => {
    expect(byName(name).line(input)).toEqual(line);
  });
  it('an id, a gateway or an agent the CLI would read as an option or a command is refused, nothing sent', async () => {
    const site = stubSite({});
    for (const [name, input] of [['show_webhook_delivery', { id: '--json' }], ['remove_gateway_package', { id: '-y' }], ['list_gateway_deploys', { gateway: '--watch' }], ['show_gateway_deploy', { gateway: 'gw', deploy: '--watch' }], ['remove_agent_packages', { name: 'inbox', tool: 'x' }], ['set_tool_runs_on', { tool: 'a/b', place: 'agentkubeapp' }], ['monitor', { agent: '--org' }]] as const) {
      expect((await run(name, input, site)).result.isError, name).toBe(true);
    }
    expect(site.calls).toEqual([]);
  });
});

describe('scope refusal: 403 naming the tool\'s scope, nothing run', () => {
  const cases: Array<[string, Record<string, unknown>, string, string]> = [
    ['monitor', {}, 'agents:read', 'monitor:read'],
    ['gateway_status', {}, 'agents:read', 'monitor:read'],
    ['set_gateway_sandbox', { budgetPct: 60 }, 'monitor:read', 'gateways:write'],
    ['remove_gateway_package', { id: 'pkg-12' }, 'monitor:read', 'gateways:write'],
    ['tool_runs_on', {}, 'monitor:read', 'agents:read'],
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

// one gateway, online, serving one tool
const CONNECTOR = { available: true, max: 1, connectors: [{ id: 'gw-1234567890ab', label: 'acme-prod', state: 'online', version: '0.3.0', tools: [{ name: 'lookup' }], isolation: 'sealed', capabilities: { flavour: 'standard' } }], placement: { default: 'hosted', tools: {} } };
const SANDBOX = { online: true, isolation: 'sealed', config: { budgetPct: 50, idleMinutes: 20, callMemoryMb: 512, callSeconds: 60 }, defaults: { budgetPct: 50, idleMinutes: 20, callMemoryMb: 512, callSeconds: 60 }, limits: { budgetPct: [10, 90], idleMinutes: [5, 120], callMemoryMb: [128, 2048], callSeconds: [5, 600] } };
const DEPLOY = { id: 'dep_1', environment: 'prod', status: 'online', requestedBy: 'ana@acme.test', startedAt: '2026-12-01T10:00:00Z', via: 'github' };

describe('sample runs: the command\'s routes, as the caller', () => {
  const samples: Array<[string, Record<string, unknown>, Record<string, Answer>, string[]]> = [
    ['monitor', { window: '7d' }, { 'GET /api/stats/summary': { body: { agents: [], byAgent: [], days: [], view: { tiles: [] }, environments: { rows: [] } } } }, ['GET /api/stats/summary']],
    ['monitor_org', {}, { 'GET /api/stats/organization': { body: { projects: [], models: [] } } }, ['GET /api/stats/organization']],
    ['monitor_environments', {}, { 'GET /api/stats/environments': { body: { current: 'prod', environments: [] } } }, ['GET /api/stats/environments']],
    ['monitor_stats', {}, { 'GET /api/stats': { body: { agents: {} } } }, ['GET /api/stats']],
    ['audit_log', { limit: 5, action: 'gateway.deploy.started' }, { 'GET /api/audit': { body: { records: [] } } }, ['GET /api/audit']],
    ['list_webhook_deliveries', { state: 'failed' }, { 'GET /api/webhooks/deliveries': { body: { deliveries: [] } } }, ['GET /api/webhooks/deliveries']],
    ['show_webhook_delivery', { id: 'dlv_1' }, { 'GET /api/webhooks/deliveries/dlv_1': { body: { delivery: { id: 'dlv_1', attempts: [] } } } }, ['GET /api/webhooks/deliveries/dlv_1']],
    ['gateway_secrets', {}, { 'GET /api/connector/secrets': { body: { keys: [{ name: 'DATABASE_URL', status: 'set' }] } } }, ['GET /api/connector/secrets']],
    ['gateway_packages', {}, { 'GET /api/connector/packages': { body: { rows: [], audit: [] } } }, ['GET /api/connector/packages']],
    ['gateway_sbom', {}, { 'GET /api/connector/packages/sbom': { body: { bomFormat: 'CycloneDX', components: [] } } }, ['GET /api/connector/packages/sbom']],
    ['gateway_sandbox', {}, { 'GET /api/connector/sandbox': { body: SANDBOX } }, ['GET /api/connector/sandbox']],
    ['gateway_tags', {}, { 'GET /api/connector': { body: CONNECTOR } }, ['GET /api/connector', 'GET /api/files/gateways.yaml']],
    ['list_gateway_deploys', { gateway: 'gw-1234567890ab' }, { 'GET /api/connector': { body: CONNECTOR }, 'GET /api/connector/gw-1234567890ab/deploys': { body: { deploys: [DEPLOY] } } }, ['GET /api/connector', 'GET /api/connector/gw-1234567890ab/deploys']],
    ['show_gateway_deploy', { gateway: 'gw-1234567890ab', deploy: 'dep_1' }, { 'GET /api/connector': { body: CONNECTOR }, 'GET /api/connector/gw-1234567890ab/deploys/dep_1': { body: DEPLOY } }, ['GET /api/connector', 'GET /api/connector/gw-1234567890ab/deploys/dep_1']],
    ['tool_runs_on', {}, { 'GET /api/connector': { body: CONNECTOR } }, ['GET /api/connector']],
    ['env_names', {}, { 'GET /api/org/environments': { body: { environments: ['dev', 'prod'], declared: ['prod'] } }, 'GET /api/org/runtimes': { body: { runtimes: [] } } }, ['GET /api/org/environments', 'GET /api/org/runtimes']],
    ['env_runtimes', {}, { 'GET /api/connector': { body: CONNECTOR }, 'GET /api/org/environments/defined': { body: { environments: [], unassigned: [] } }, 'GET /api/org/runtimes': { body: { runtimes: [] } } }, ['GET /api/connector']],
    ['sso_test', {}, { 'POST /api/org/sso/test': { body: { ok: true, checks: [{ check: 'discovery', ok: true }] } } }, ['POST /api/org/sso/test']],
  ];
  it.each(samples)('%s', async (name, input, routes, expected) => {
    const site = stubSite(routes);
    const r = await run(name, input, site);
    expect(r.result.isError, JSON.stringify(r.result.content)).toBeFalsy();
    for (const p of expected) expect(paths(site), name).toContain(p);
    expect(site.calls.filter((c) => c.method !== 'GET' && !(name === 'sso_test' && c.path === '/api/org/sso/test')), name).toEqual([]);
    expect(site.calls.every((c) => c.door === SECRET), `${name}: every call is the door's`).toBe(true);
    expect(spawned, name).toEqual([]);
  });
  it('monitor: the window as the route\'s query; audit_log: the filters as its query', async () => {
    let site = stubSite({ 'GET /api/stats/summary': { body: { agents: [], byAgent: [], days: [], view: { tiles: [] }, environments: { rows: [] } } } });
    await run('monitor', { window: '7d' }, site);
    expect(site.calls.find((c) => c.path === '/api/stats/summary')!.query.get('window')).toBe('7d');
    site = stubSite({ 'GET /api/audit': { body: { records: [] } } });
    const r = await run('audit_log', { limit: 5, action: 'gateway.deploy.started', project: 'support' }, site);
    expect(r.result.structuredContent).toEqual({ records: [] });
    const q = Object.fromEntries(site.calls.find((c) => c.path === '/api/audit')!.query);
    expect(q).toMatchObject({ limit: '5', action: 'gateway.deploy.started', project: 'support' });
  });
  it('list_webhook_deliveries: the filters as the route\'s query', async () => {
    const site = stubSite({ 'GET /api/webhooks/deliveries': { body: { deliveries: [] } } });
    await run('list_webhook_deliveries', { state: 'failed', endpoint: 'whe_1', limit: 20 }, site);
    expect(Object.fromEntries(site.calls[0].query)).toMatchObject({ state: 'failed', endpoint: 'whe_1', limit: '20' });
  });
});

describe('gateway status: the server\'s half only, never Docker here', () => {
  it('GET /api/connector as the caller, its answer back; no docker, nothing else read', async () => {
    const site = stubSite({ 'GET /api/connector': { body: CONNECTOR } });
    const r = await run('gateway_status', {}, site);
    expect(r.result.isError).toBeFalsy();
    expect(r.result.structuredContent).toMatchObject({ available: true, connectors: [expect.objectContaining({ id: 'gw-1234567890ab', state: 'online', version: '0.3.0', isolation: 'sealed' })] });
    expect(paths(site)).toEqual(['GET /api/connector']);
    expect(site.calls[0].door).toBe(SECRET);
    expect(spawned).toEqual([]);
  });
  it('the spawn spy sees the CLI\'s own Docker runner (so the check above means something)', async () => {
    const { dockerRunner } = await import('agentkubeapp/dist/commands/gateway.js');
    await dockerRunner(['version']).catch(() => undefined);
    expect(spawned).toEqual([['docker', 'version']]);
  });
});

describe('changes', () => {
  it('set_gateway_sandbox: the settings named, the others kept, PUT /api/connector/sandbox', async () => {
    const site = stubSite({ 'GET /api/connector/sandbox': { body: SANDBOX }, 'PUT /api/connector/sandbox': { body: { ok: true, config: { ...SANDBOX.config, budgetPct: 60 } } } });
    const r = await run('set_gateway_sandbox', { budgetPct: 60 }, site);
    expect(r.result.isError).toBeFalsy();
    expect(site.calls.find((c) => c.method === 'PUT')!.body).toEqual({ ...SANDBOX.config, budgetPct: 60 });
  });
  it('set_gateway_sandbox: a value outside its limits is refused, nothing saved', async () => {
    const site = stubSite({ 'GET /api/connector/sandbox': { body: SANDBOX } });
    const r = await run('set_gateway_sandbox', { budgetPct: 99 }, site);
    expect(r.result.isError).toBe(true);
    expect(site.calls.filter((c) => c.method !== 'GET')).toEqual([]);
  });
  it('set_gateway_tags: gateways.yaml saved with the tags', async () => {
    const site = stubSite({ 'GET /api/connector': { body: CONNECTOR }, 'PUT /api/files/gateways.yaml': { body: { ok: true } } });
    const r = await run('set_gateway_tags', { gateway: 'gw-1234567890ab', tags: { environment: 'dev' } }, site);
    expect(r.result.isError, JSON.stringify(r.result.content)).toBeFalsy();
    const put = site.calls.find((c) => c.method === 'PUT')!;
    expect(put.path).toBe('/api/files/gateways.yaml');
    expect(String((put.body as { content: string }).content)).toContain('environment: dev');
  });
  it('set_tool_runs_on: PUT /api/connector/placement with that tool changed', async () => {
    const site = stubSite({ 'GET /api/connector': { body: CONNECTOR }, 'PUT /api/connector/placement': { body: { default: 'hosted', tools: { lookup: 'connector' } } } });
    const r = await run('set_tool_runs_on', { tool: 'lookup', place: 'my-server' }, site);
    expect(r.result.isError).toBeFalsy();
    expect(site.calls.find((c) => c.method === 'PUT')).toMatchObject({ path: '/api/connector/placement', body: { default: 'hosted', tools: { lookup: 'connector' } } });
  });
  it('remove_gateway_package: the row by its id, DELETE /api/connector/packages/<id> (run with --yes: the chat app asked)', async () => {
    const rows = [{ id: 'pkg-12', kind: 'tool', removable: true, state: 'installed', advisories: [], packages: [{ name: 'left-pad', version: '1.3.0', ecosystem: 'npm', verified: 'yes' }], total: 1, why: [{ tool: 'lookup' }] }];
    const site = stubSite({ 'GET /api/connector/packages': { body: { rows, audit: [] } }, 'DELETE /api/connector/packages/pkg-12': { body: { message: 'Removed' } } });
    const r = await run('remove_gateway_package', { id: 'pkg-12' }, site);
    expect(r.result.isError, JSON.stringify(r.result.content)).toBeFalsy();
    expect(site.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`)).toEqual(['DELETE /api/connector/packages/pkg-12']);
    expect(spawned).toEqual([]);
  });
  it('remove_agent_packages: DELETE /api/agents/<name>/packages/<tool>', async () => {
    const site = stubSite({
      'GET /api/agents': { body: [{ name: 'support' }] },
      'GET /api/agents/support/packages': { body: { packages: [{ tool: 'lookup', npm: ['left-pad@1.3.0'], pip: [], installed: true }] } },
      'DELETE /api/agents/support/packages/lookup': { body: { removed: 'lookup' } },
    });
    const r = await run('remove_agent_packages', { name: 'support', tool: 'lookup' }, site);
    expect(r.result.isError, JSON.stringify(r.result.content)).toBeFalsy();
    expect(r.result.structuredContent).toEqual({ removed: 'lookup' });
    expect(site.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`)).toEqual(['DELETE /api/agents/support/packages/lookup']);
  });
});

describe('a key\'s value never comes through an AI app', () => {
  const keys = { body: { keys: [{ name: 'STRIPE_KEY', usedBy: [], status: 'missing', source: null }, { name: 'SET_KEY', usedBy: [], status: 'set', source: '.env' }] } };
  const said = async (o: { consoleOpen?: boolean } = {}) => {
    const site = stubSite({ 'GET /api/connector/secrets': keys });
    const r = await runTool(byName('gateway_secrets'), {}, 'live', { base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: site.fetch }, undefined, o);
    return (r.result.content as Array<{ text: string }>).map((c) => c.text).join('\n');
  };
  it('gateway_secrets names the missing key and links to the page a person adds it on; no console: how, without a link', async () => {
    expect((await said()).split('\n')).toContain('Not set on the gateway: STRIPE_KEY. Never ask for a value in the chat. A person adds it here: https://agentkube.app/console/settings/keys-and-secrets');
    const none = (await said({ consoleOpen: false })).split('\n').find((l) => l.startsWith('Not set on the gateway'))!;
    expect(none).toContain('/data/.env');
    expect(none).not.toContain('http');
  });
  it('it takes no input, and no tool runs `gateway secrets` with more words', () => {
    expect(Object.keys(byName('gateway_secrets').input ?? {})).toEqual([]);
    expect(byName('gateway_secrets').line({ name: 'STRIPE_KEY', value: 'x', set: 'x' }).words).toEqual(['gateway', 'secrets']);
    expect(TOOLS.filter((t) => t.command === 'gateway secrets').map((t) => t.name)).toEqual(['gateway_secrets']);
  });
});
