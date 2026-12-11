// The shared API layer (@agentkubeapp/core/http): the console's client and this SDK send every route they share through it.
// It bundles with no Node.js module (the console runs it in the browser), and its fetch transport and route functions send
// what each side sent before.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build, type Plugin } from 'esbuild';
import { ApiError, createFetchTransport, follow, parseFrame, parseFrameData, readEvents, routes as R, type StreamEvent } from '../src/http/index.js';
import { Client } from '../src/client.js';

const ENTRY = fileURLToPath(new URL('../src/http/index.ts', import.meta.url));
const BUILTINS = new Set(builtinModules);
const noNode: Plugin = {
  name: 'no-node',
  setup(b) {
    b.onResolve({ filter: /.*/ }, (a) => {
      const bare = a.path.replace(/^node:/, '').split('/')[0];
      if (a.path.startsWith('node:') || BUILTINS.has(a.path) || BUILTINS.has(bare) && !a.path.startsWith('.')) {
        return { errors: [{ text: `Node.js module "${a.path}" imported by ${a.importer}` }] };
      }
      return undefined;
    });
  },
};

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
afterEach(() => { vi.unstubAllGlobals(); });

describe('@agentkubeapp/core/http', () => {
  it('bundles for the browser with no Node.js module', async () => {
    const r = await build({ entryPoints: [ENTRY], bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022', logLevel: 'silent', plugins: [noNode] });
    expect(r.errors).toEqual([]);
    expect(r.outputFiles[0].text).toContain('/api/sessions');
  });

  it('the fetch transport: base, headers, JSON body, error words, the 401 hook and the organization-list retry', async () => {
    const sent: Array<{ url: string; method: string; headers: Headers; body?: string }> = [];
    const answers: Response[] = [json({ ok: true }), json({ error: 'nope' }, 401), json({ need: { area: 'x' }, message: 'no' }, 403), json({ agents: [] })];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
      sent.push({ url, method: init.method ?? 'GET', headers: new Headers(init.headers), body: typeof init.body === 'string' ? init.body : undefined });
      return answers.shift()!;
    }));
    let project: string | undefined = 'p1';
    const onUnauthorized = vi.fn();
    const t = createFetchTransport({ base: () => '/console', headers: () => (project ? { 'x-agentkubeapp-project': project } : {}), onUnauthorized });
    await R.putRequirements(t, 'my proj', 'text', 'Requirements edited');
    await expect(R.agents(t)).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    const list = await R.agents(t, { allProjects: true });
    expect(list).toEqual({ agents: [] });
    expect(sent.map((s) => `${s.method} ${s.url}${s.body ? ` ${s.body}` : ''}`)).toEqual([
      'PUT /console/api/projects/my%20proj/requirements {"text":"text","message":"Requirements edited"}',
      'GET /console/api/agents',
      'GET /console/api/agents',
      'GET /console/api/agents',
    ]);
    expect(sent[0].headers.get('content-type')).toBe('application/json');
    // the organization-wide try goes without the project header; refused for want of access, it asks again with it
    expect(sent[2].headers.get('x-agentkubeapp-project')).toBeNull();
    expect(sent[3].headers.get('x-agentkubeapp-project')).toBe('p1');
    project = undefined;
  });

  it('the SDK client is a transport: its route calls go on the wire as before', async () => {
    const sent: string[] = [];
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = new URL(String(input));
      sent.push(`${init?.method ?? 'GET'} ${u.pathname}${u.search}${typeof init?.body === 'string' ? ` ${init.body}` : ''}`);
      return json({});
    }) as typeof globalThis.fetch;
    const c = new Client({ base: 'https://aka.example', fetch });
    await R.inbox(c, 'me@x.io', { q: ' hi ', state: ['todo'], tag: ['a b'], projects: 'all' });
    await R.session(c, 'a/b', { view: true });
    await R.saveTeam(c, 't1', { name: 'T' }, { isNew: true, scope: 'project' });
    await R.importPolicy(c, '# policy');
    expect(sent).toEqual([
      'GET /api/inbox?as=me%40x.io&q=hi&state=todo&tag=a%20b&projects=all',
      'GET /api/sessions/a%2Fb?view=1',
      'PUT /api/teams/t1?scope=project {"team":{"name":"T"},"new":true}',
      'POST /api/policy/import # policy',
    ]);
  });

  it('frames: the SDK needs a typed event, the console takes any JSON frame', () => {
    expect(parseFrame('data: {"type":"text","text":"hi"}')).toEqual({ type: 'text', text: 'hi' });
    expect(parseFrame('data: {"text":"hi"}')).toBeNull();
    expect(parseFrameData('data: {"text":"hi"}')).toEqual({ text: 'hi' });
  });

  it('reads an event stream cut anywhere, with CRLF line ends', async () => {
    const text = 'data: {"type":"a"}\r\n\r\n: keep-alive\r\n\r\ndata: {"type":"b"}\r\n\r\n';
    const bytes = new TextEncoder().encode(text);
    const res = new Response(new ReadableStream<Uint8Array>({ start(c) { for (let i = 0; i < bytes.length; i += 5) c.enqueue(bytes.slice(i, i + 5)); c.close(); } }));
    const got: StreamEvent[] = [];
    await readEvents(res, (e) => got.push(e), { parse: parseFrame });
    expect(got.map((e) => e.type)).toEqual(['a', 'b']);
  });

  it('follow: opens again after a drop, until the signal stops it', async () => {
    const ac = new AbortController();
    let opens = 0;
    let reconnects = 0;
    await follow(async (onOpen) => { opens++; onOpen(); if (opens === 3) ac.abort(); }, ac.signal, { retryMs: [0], onReconnect: () => { reconnects++; } });
    expect(opens).toBe(3);
    expect(reconnects).toBe(2);
  });
});
