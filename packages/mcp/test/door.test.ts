// The door: metadata, 401 without a live token, 403 for a missing scope, and whoami run as the caller against a stub site.
import { describe, expect, it } from 'vitest';
import { CLI_HEADERS, words } from '@agentkubeapp/core';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SIGNIN_UNAVAILABLE } from '@agentkubeapp/spec';
import { command } from 'agentkubeapp/dist/commands.js';
import { createDoor, descriptionOf, DOOR_CLIENT, DOOR_HEADER, MCP_DOCS_URL, METADATA_PATHS, runTool, titleOf, TOOLS } from '../src/index.js';

const BASE = 'http://site.test/console';
const PUBLIC = 'https://agentkube.app';
const SECRET = 'door-secret-for-tests';
const ME = { user: { email: 'ana@acme.test', org: 'acme' }, can: { labels: ['Owner'] }, access: { labels: ['Owner'] } };

/** A stub of the site: GET /api/auth/me answers per token; every call is recorded. */
function stubSite(answers: Record<string, { status: number; body: unknown }>) {
  const calls: Array<{ url: string; headers: Headers }> = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    calls.push({ url: String(input), headers });
    const token = (headers.get('authorization') ?? '').replace(/^Bearer /, '');
    const a = String(input) === `${BASE}/api/auth/me` ? answers[token] : undefined;
    const r = a ?? { status: 404, body: { error: 'not found' } };
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const rpc = (body: unknown, token?: string, path = '/mcp') => new Request(`${PUBLIC}${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify(body),
});
const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } };
const call = (name: string, args: Record<string, unknown> = {}) => ({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } });

describe('protected-resource metadata', () => {
  it('is served at every metadata path, naming the resource and the sign-in server', async () => {
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: stubSite({}).fetch });
    for (const p of METADATA_PATHS) {
      const res = await door.fetch(new Request(`${PUBLIC}${p}`));
      expect(res.status).toBe(200);
      const j = await res.json() as Record<string, unknown>;
      expect(j.resource).toBe('https://agentkube.app/mcp');
      expect(j.authorization_servers).toEqual(['https://agentkube.app']);
      expect(j.scopes_supported).toEqual(['account:read', 'agents:read', 'agents:write', 'agents:run', 'inbox:read', 'inbox:decide', 'monitor:read', 'gateways:write', 'members:write', 'org:settings:read']);
      expect(j.bearer_methods_supported).toEqual(['header']);
    }
  });
  it('follows the configured address (the akv5 stack)', async () => {
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: 'http://localhost:15620/', fetch: stubSite({}).fetch });
    const j = await (await door.fetch(new Request('http://localhost:15620/.well-known/oauth-protected-resource'))).json() as Record<string, unknown>;
    expect(j.resource).toBe('http://localhost:15620/mcp');
  });
});

describe('the slashes at the end of the path', () => {
  const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: stubSite({}).fetch });
  const status = async (p: string) => (await door.fetch(new Request(`${PUBLIC}${p}`))).status;
  it('are left out, and only those', async () => {
    for (const end of ['', '/', '///']) {
      expect(await status(`${METADATA_PATHS[0]}${end}`)).toBe(200);
      expect(await status(`/mcp${end}`)).toBe(401);
      expect(await status(`/mcp${end}x`)).toBe(404);
      expect(await status(`/${end}`)).toBe(404);
      expect(await status(`/${end}/mcp`)).toBe(404);
    }
  });
  it('a long path of slashes is answered at once, without a sign-in', async () => {
    const from = performance.now();
    expect(await status(`${'/'.repeat(100_000)}x`)).toBe(404);
    expect(performance.now() - from).toBeLessThan(2_000); // the regular expression took 15 s
  });
});

describe('sign-in check', () => {
  it('no token: 401 with WWW-Authenticate naming the metadata and the scopes', async () => {
    const site = stubSite({});
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: site.fetch });
    const res = await door.fetch(rpc(init));
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toBe('Bearer resource_metadata="https://agentkube.app/mcp/.well-known/oauth-protected-resource", scope="account:read agents:read agents:write agents:run inbox:read inbox:decide monitor:read gateways:write members:write org:settings:read"');
    expect(((await res.json()) as { error_description: string }).error_description).toBe(words('account.aiAppSignIn', 'sdk'));
    expect(site.calls).toHaveLength(0);
  });
  it('a token the site refuses: 401 with error="invalid_token"', async () => {
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: stubSite({ dead: { status: 401, body: { error: 'not a valid token' } } }).fetch });
    const res = await door.fetch(rpc(init, 'dead'));
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain('error="invalid_token"');
  });
  it('a token in the address is refused (400) and never sent on', async () => {
    const site = stubSite({});
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: site.fetch });
    const res = await door.fetch(rpc(init, undefined, '/mcp?access_token=abc'));
    expect(res.status).toBe(400);
    expect(site.calls).toHaveLength(0);
  });
  it('a live token: initialize and tools/list answer, with the hints on whoami', async () => {
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: stubSite({ live: { status: 200, body: ME } }).fetch });
    const res = await door.fetch(rpc(init, 'live'));
    expect(res.status).toBe(200);
    const answer = ((await res.json()) as { result: { instructions?: string; serverInfo: { name: string; title: string; websiteUrl: string; icons: unknown } } }).result;
    // how to work with AgentKube.app: the builder first, check_agent after, start_agent_chat, the Inbox
    expect(answer.instructions).toBe(words('account.aiAppInstructions', 'sdk'));
    for (const name of ['new_agent', 'builder_message', 'show_build_proposal', 'apply_build_proposal', 'save_agent_file', 'check_agent', 'start_agent_chat', 'check_approvals']) expect(answer.instructions, name).toContain(name);
    const info = answer.serverInfo;
    expect(info.name).toBe('agentkubeapp');
    expect(info.title).toBe('AgentKube.app');
    expect(info.websiteUrl).toBe('https://agentkube.app');
    expect(info.icons).toEqual([{ src: 'https://agentkube.app/mcp/logo.svg', mimeType: 'image/svg+xml', sizes: ['any'] }]);
    const list = await (await door.fetch(rpc({ jsonrpc: '2.0', id: 3, method: 'tools/list' }, 'live'))).json() as { result: { tools: Array<{ name: string; title: string; description: string; annotations: Record<string, unknown> }> } };
    const w = list.result.tools.find((t) => t.name === 'whoami')!;
    expect(w.title).toBe('aka whoami');
    expect(w.description).toBe('who and where you are: email, workspace, role, server.\nRead only. Same as `aka whoami` in the CLI. Docs: https://github.com/AgentKube-app/agentkubeapp/blob/main/docs/mcp.md#whoami');
    expect(w.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
    const a = list.result.tools.find((t) => t.name === 'approve_inbox_item')!;
    expect(a.description).toContain(`approve an Inbox item (--json: the server's answer, the item as decided).\nChanges things; asks first. Same as \`${a.title}\` in the CLI.`);
    // the registry's whole does-line, not its first clause
    expect(list.result.tools.find((t) => t.name === 'agent_type_rules')!.description).toContain('what each must have; with a type, what it is, its default steps and what the builder asks.');
    expect(a.description).toContain(' in the CLI. Docs: https://github.com/AgentKube-app/agentkubeapp/blob/main/docs/mcp.md#approve_inbox_item');
  });

  it('every tool\'s published input is closed, and a wrong input is named (zod/v3 of the zod 4 package)', async () => {
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: stubSite({ live: { status: 200, body: ME } }).fetch });
    const list = await (await door.fetch(rpc({ jsonrpc: '2.0', id: 3, method: 'tools/list' }, 'live'))).json() as { result: { tools: Array<{ name: string; inputSchema: { properties?: Record<string, unknown>; additionalProperties?: unknown } }> } };
    expect(list.result.tools).toHaveLength(TOOLS.length);
    for (const t of list.result.tools) if (Object.keys(t.inputSchema.properties ?? {}).length) expect(t.inputSchema.additionalProperties, t.name).toBe(false);
    const bad = await (await door.fetch(rpc(call('show_agent', {}), 'live'))).json() as { result: { content: Array<{ text: string }>; isError?: boolean } };
    expect(bad.result.isError).toBe(true);
    expect(bad.result.content[0].text).toContain('Required at name');
  });

  it('every tool: the registry\'s does-line, read only or changes things, the CLI form and its docs anchor; at most 1024 characters', () => {
    const docs = readFileSync(fileURLToPath(new URL('../../../docs/mcp.md', import.meta.url)), 'utf8');
    for (const t of TOOLS) {
      const d = descriptionOf(t);
      const c = command(t.command)!;
      const first = d.split('\n')[0];
      expect(first.length, t.name).toBeGreaterThan(5);
      expect((t.does ?? c.does).startsWith(first.replace(/[.…]$/, '')), t.name).toBe(true);
      expect(d, t.name).toContain(t.hint === 'read' ? '\nRead only. ' : '\nChanges things; asks first. ');
      expect(d, t.name).toContain(` Same as \`${titleOf(t)}\` in the CLI.`);
      expect(d.endsWith(` Docs: ${MCP_DOCS_URL}#${t.name}`), t.name).toBe(true);
      expect(d.length, t.name).toBeLessThanOrEqual(1024);
      expect(docs, t.name).toContain(`<a id="${t.name}"></a>`);
    }
  });
});

describe('revoke takes effect on the next request', () => {
  const LIVE = { status: 200, body: ME };
  const GONE = { status: 401, body: { error: 'This token is not valid. Run aka login.' } };
  const list = { jsonrpc: '2.0', id: 3, method: 'tools/list' };
  it('an open session (initialize, tools/list answered): the next request after the revoke is 401, and so is every method', async () => {
    const answers: Record<string, { status: number; body: unknown }> = { t: LIVE };
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: stubSite(answers).fetch });
    expect((await door.fetch(rpc(init, 't'))).status).toBe(200);
    expect((await door.fetch(rpc(list, 't'))).status).toBe(200);
    answers.t = GONE;
    for (const body of [list, init, call('whoami')]) {
      const res = await door.fetch(rpc(body, 't'));
      expect(res.status).toBe(401);
      expect(res.headers.get('www-authenticate')).toContain('error="invalid_token"');
    }
    // opening a stream (GET) with it is refused as signed out, too; a live token has no stream to open
    const open = (token: string) => door.fetch(new Request(`${PUBLIC}/mcp`, { headers: { accept: 'text/event-stream', authorization: `Bearer ${token}` } }));
    expect((await open('t')).status).toBe(401);
    answers.t = LIVE;
    expect((await open('t')).status).toBe(405);
  });
  it('a request that arrives after the revoke never shares the check of one still waiting from before it', async () => {
    let release = () => undefined as void;
    const held = new Promise<void>((r) => { release = r; });
    let n = 0;
    const fetch = (async () => {
      if (n++ === 0) { await held; return new Response(JSON.stringify(ME), { status: 200 }); }
      return new Response(JSON.stringify(GONE.body), { status: 401 });
    }) as typeof globalThis.fetch;
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch });
    const before = door.fetch(rpc(list, 't'));
    const after = await door.fetch(rpc(list, 't'));
    expect(after.status).toBe(401);
    release();
    expect((await before).status).toBe(200);
    expect((await door.fetch(rpc(list, 't'))).status).toBe(401); // the late answer from before is not kept
  });
  it('revoked while a tool call runs: the call itself ends 401', async () => {
    let n = 0;
    const fetch = (async () => (n++ === 0 ? new Response(JSON.stringify(ME), { status: 200 }) : new Response(JSON.stringify(GONE.body), { status: 401 }))) as typeof globalThis.fetch;
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch });
    expect((await door.fetch(rpc(call('whoami'), 't'))).status).toBe(401);
  });
  it('the site unreachable, failing or not answering: 503 saying so, never let in on an earlier answer, never a sign-out', async () => {
    let how: 'up' | 'refused' | 'failing' | 'silent' = 'up';
    const fetch = (async (_u: RequestInfo | URL, i?: RequestInit) => {
      if (how === 'refused') throw new TypeError('fetch failed');
      if (how === 'failing') return new Response('bad gateway', { status: 502 });
      if (how === 'silent') return new Promise<Response>((_r, no) => { i?.signal?.addEventListener('abort', () => no(i.signal!.reason as Error)); });
      return new Response(JSON.stringify(ME), { status: 200 });
    }) as typeof globalThis.fetch;
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch, checkTimeoutMs: 50 });
    expect((await door.fetch(rpc(list, 't'))).status).toBe(200);
    for (how of ['refused', 'failing', 'silent'] as const) {
      const res = await door.fetch(rpc(list, 't'));
      expect(res.status, how).toBe(503);
      expect(res.headers.get('retry-after')).toBe('5');
      expect(res.headers.get('www-authenticate')).toBeNull();
      expect(await res.json()).toEqual({ error: 'temporarily_unavailable', error_description: SIGNIN_UNAVAILABLE });
    }
    how = 'up';
    expect((await door.fetch(rpc(list, 't'))).status).toBe(200);
  });
});

describe('scopes', () => {
  it('a tool whose scope the connection lacks: 403 naming the scope, nothing run', async () => {
    const site = stubSite({ narrow: { status: 200, body: { ...ME, oauth: { scopes: ['agents:read'], app: 'Claude' } } } });
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: site.fetch });
    const res = await door.fetch(rpc(call('whoami'), 'narrow'));
    expect(res.status).toBe(403);
    expect(res.headers.get('www-authenticate')).toContain('error="insufficient_scope", scope="account:read"');
    expect(((await res.json()) as { error_description: string }).error_description).toBe(words('account.aiAppNeedsScope', 'sdk', { label: 'Who you are' }));
    expect(site.calls).toHaveLength(1); // the sign-in check only
  });
  it('a scope the organization keeps off for AI apps: the tool\'s error saying who turns it on, nothing run, no re-auth', async () => {
    const site = stubSite({ off: { status: 200, body: { ...ME, oauth: { scopes: ['account:read', 'agents:read'], orgScopes: ['account:read', 'agents:read', 'agents:write'], app: 'Claude' } } } });
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: site.fetch });
    const res = await door.fetch(rpc(call('run_agent', { name: 'support', message: 'hi' }), 'off'));
    expect(res.status).toBe(200);
    const r = ((await res.json()) as { result: { isError: boolean; content: Array<{ text: string }> } }).result;
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toBe('Run your agents (uses model credits) is off for AI apps in your organization. An Owner turns it on in Settings › Models and providers › Connected apps › What apps may ask for (CLI: aka org apps allowed on --scopes account:read,agents:read,agents:write,agents:run). Then sign in again from this app.');
    expect(site.calls).toHaveLength(1); // the sign-in check only
  });
  it('the same, by organization: without the console, who turns it on; with it, today\'s words', async () => {
    const said = async (access: string[]) => {
      const site = stubSite({ off: { status: 200, body: { ...ME, oauth: { scopes: ['account:read'], orgScopes: ['account:read'], app: 'Claude', access } } } });
      const res = await createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: site.fetch }).fetch(rpc(call('run_agent', { name: 'support', message: 'hi' }), 'off'));
      return ((await res.json()) as { result: { content: Array<{ text: string }> } }).result.content[0].text;
    };
    expect(await said([])).toBe('Run your agents (uses model credits) is off for AI apps in your organization. This needs the console. Ask us to turn it on: hello@agentkube.app');
    expect(await said(['console'])).toBe('Run your agents (uses model credits) is off for AI apps in your organization. An Owner turns it on in Settings › Models and providers › Connected apps › What apps may ask for (CLI: aka org apps allowed on --scopes account:read,agents:run). Then sign in again from this app.');
  });
  it('a scope the organization allows but the sign-in did not give: 403, sign in again', async () => {
    const site = stubSite({ narrow: { status: 200, body: { ...ME, oauth: { scopes: ['account:read'], orgScopes: ['account:read', 'agents:read', 'agents:run'], app: 'Claude' } } } });
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: site.fetch });
    const res = await door.fetch(rpc(call('run_agent', { name: 'support', message: 'hi' }), 'narrow'));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error_description: string }).error_description).toBe('Run your agents (uses model credits) was not allowed when this app signed in. Sign in again from this app and allow it.');
  });
  it('the site refuses a scope during the call: 403 naming it', async () => {
    let n = 0;
    const fetch = (async () => {
      n++;
      return n === 1 ? new Response(JSON.stringify(ME), { status: 200 }) : new Response(JSON.stringify({ error: 'insufficient_scope', scope: 'account:read' }), { status: 403 });
    }) as typeof globalThis.fetch;
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch });
    const res = await door.fetch(rpc(call('whoami'), 'live'));
    expect(res.status).toBe(403);
    expect(res.headers.get('www-authenticate')).toContain('scope="account:read"');
  });
});

describe('adapter: whoami runs `aka whoami --json` as the caller', () => {
  it('returns the site\'s JSON as structuredContent, with the client tag and the door secret, unsigned', async () => {
    const site = stubSite({ live: { status: 200, body: ME } });
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: site.fetch });
    const res = await door.fetch(rpc(call('whoami'), 'live'));
    expect(res.status).toBe(200);
    const j = await res.json() as { result: { structuredContent: unknown; content: Array<{ text: string }>; isError?: boolean } };
    expect(j.result.isError).toBeFalsy();
    expect(j.result.structuredContent).toEqual(ME);
    const [head, out] = j.result.content[0].text.split('\n\n');
    expect(head.startsWith('AgentKube.app · Whoami\nRead only · Same as `aka whoami`')).toBe(true);
    expect(JSON.parse(out)).toEqual(ME);
    expect(site.calls.length).toBeGreaterThanOrEqual(2);
    // the call starts with the pick-up of approved AI-app actions (adapter.ts), as the same caller
    for (const c of site.calls) {
      expect([`${BASE}/api/auth/me`, `${BASE}/api/inbox?asked=1&state=approved`, `${BASE}/api/inbox?asked=1&state=changes`]).toContain(c.url);
      expect(c.headers.get('authorization')).toBe('Bearer live');
      expect(c.headers.get('x-agentkubeapp-client')).toBe(DOOR_CLIENT);
      expect(c.headers.get(DOOR_HEADER)).toBe(SECRET);
      expect(c.headers.get(CLI_HEADERS.signature)).toBeNull();
      expect(c.headers.get(CLI_HEADERS.key)).toBeNull();
    }
    expect(DOOR_CLIENT).toMatch(/^mcp\/\d+\.\d+\.\d+/);
  });
  it('a refusal comes back as a tool error in the site\'s words', async () => {
    const site = stubSite({ viewer: { status: 500, body: { error: 'the workspace is not reachable' } } });
    const run = await runTool(TOOLS.find((t) => t.name === 'whoami')!, {}, 'viewer', { base: BASE, secret: SECRET, fetch: site.fetch });
    expect(run.result.isError).toBe(true);
    expect((run.result.content[0] as { text: string }).text).toContain('the workspace is not reachable');
  });
});
