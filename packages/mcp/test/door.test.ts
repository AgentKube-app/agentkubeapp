// The door: metadata, 401 without a live token, 403 for a missing scope, and whoami run as the caller against a stub site.
import { describe, expect, it } from 'vitest';
import { CLI_HEADERS, words } from '@agentkubeapp/core';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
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
    const info = ((await res.json()) as { result: { serverInfo: { name: string; title: string; websiteUrl: string; icons: unknown } } }).result.serverInfo;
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
    expect(a.description).toContain(`approve an Inbox item.\nChanges things; asks first. Same as \`${a.title}\` in the CLI.`);
    expect(a.description).toContain(' in the CLI. Docs: https://github.com/AgentKube-app/agentkubeapp/blob/main/docs/mcp.md#approve_inbox_item');
  });

  it('every tool: the registry\'s does-line, read only or changes things, the CLI form and its docs anchor; at most 300 characters', () => {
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
      expect(d.length, t.name).toBeLessThanOrEqual(300);
      expect(docs, t.name).toContain(`<a id="${t.name}"></a>`);
    }
  });
});

describe('scopes', () => {
  it('a tool whose scope the connection lacks: 403 naming the scope, nothing run', async () => {
    const site = stubSite({ narrow: { status: 200, body: { ...ME, oauth: { scopes: ['agents:read'], app: 'Claude' } } } });
    const door = createDoor({ base: BASE, secret: SECRET, publicUrl: PUBLIC, fetch: site.fetch });
    const res = await door.fetch(rpc(call('whoami'), 'narrow'));
    expect(res.status).toBe(403);
    expect(res.headers.get('www-authenticate')).toContain('error="insufficient_scope", scope="account:read"');
    expect(((await res.json()) as { error_description: string }).error_description).toBe(words('account.aiAppNeedsScope', 'sdk', { scope: 'account:read' }));
    expect(site.calls).toHaveLength(1); // the sign-in check only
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
      expect([`${BASE}/api/auth/me`, `${BASE}/api/app-actions?state=approved`, `${BASE}/api/app-actions?state=changes`]).toContain(c.url);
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
