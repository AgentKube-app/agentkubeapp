// The edge-safe entry (@agentkubeapp/core/fetch): it bundles for a Workers-like target with no Node.js module, runs where
// only web globals exist, and covers the API-key calls a server integration makes, with a stubbed fetch.
import { describe, it, expect } from 'vitest';
import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build, type Plugin } from 'esbuild';
import {
  AgentKubeApp, ApiError, Client, agentDetail, conversation, conversationFileList, conversations, getFile, inboxItem, inboxList,
  type StreamEvent,
} from '../src/fetch.js';

const ENTRY = fileURLToPath(new URL('../src/fetch.ts', import.meta.url));
const BUILTINS = new Set(builtinModules);

/** Fails the build on any Node.js module, as a Worker without nodejs_compat would. */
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
const bundle = (format: 'esm' | 'iife') => build({
  entryPoints: [ENTRY], bundle: true, write: false, format, platform: 'neutral', target: 'es2022', logLevel: 'silent',
  conditions: ['workerd', 'worker', 'browser', 'import'], mainFields: ['browser', 'module', 'main'],
  ...(format === 'iife' ? { globalName: 'AKA' } : {}), plugins: [noNode],
});

/** A fetch that answers each call from `routes` (by "METHOD path") and records what was sent. */
function stub(routes: Record<string, (body: unknown) => Response>) {
  const sent: Array<{ method: string; path: string; headers: Headers; body: unknown; self: unknown }> = [];
  const f = function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    sent.push({ method, path: url.pathname + url.search, headers: new Headers(init?.headers), body, self: this });
    const key = `${method} ${url.pathname.replace(/^\/console/, '')}`;
    const r = routes[key];
    return Promise.resolve(r ? r(body) : json({ error: `no route ${key}` }, 404));
  } as typeof fetch;
  return { f, sent };
}
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
/** An SSE answer delivered in small chunks that cut frames and lines apart, as a network does. */
function sse(events: StreamEvent[]): Response {
  const text = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + ': keep-alive\n\n';
  const bytes = new TextEncoder().encode(text);
  return new Response(new ReadableStream<Uint8Array>({
    start(c) { for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7)); c.close(); },
  }), { headers: { 'content-type': 'text/event-stream' } });
}
const BASE = 'https://agentkube.example/console/';

describe('the edge entry bundles for a Workers target', () => {
  it('has no Node.js import anywhere it reaches', async () => {
    const r = await bundle('esm');
    expect(r.errors).toEqual([]);
    const code = r.outputFiles[0].text;
    expect(code).not.toMatch(/\bfrom\s*["']node:|\brequire\(\s*["']node:|\bimport\(\s*["']node:/);
    expect(code).toContain('AgentKubeApp');
  });

  it('a Node import is caught (the check itself works)', async () => {
    const r = await build({
      stdin: { contents: "import { createHash } from 'node:crypto'; export const h = createHash;", resolveDir: process.cwd(), loader: 'ts' },
      bundle: true, write: false, platform: 'neutral', logLevel: 'silent', plugins: [noNode],
    }).catch((e: { errors?: Array<{ text: string }> }) => ({ errors: e.errors ?? [] }));
    expect(r.errors.map((e) => e.text).join('\n')).toMatch(/node:crypto/);
  });

  it('loads and runs a turn where only web globals exist (no process, Buffer or require)', async () => {
    const code = (await bundle('iife')).outputFiles[0].text;
    const { f, sent } = stub({
      'POST /api/sessions': () => json({ id: 's1' }),
      'POST /api/sessions/s1/messages': () => sse([{ type: 'text', delta: 'Hel' }, { type: 'text', delta: 'lo' }, { type: 'done' }]),
    });
    const ctx = vm.createContext({
      fetch: f, Response, Request, Headers, URL, URLSearchParams, TextDecoder, TextEncoder, ReadableStream, AbortController, AbortSignal,
      setTimeout, clearTimeout, console,
    });
    vm.runInContext(`${code}\nglobalThis.AKA = AKA;`, ctx);
    const turn = await vm.runInContext(`new AKA.AgentKubeApp({ base: ${JSON.stringify(BASE)}, token: 'aka_key' }).run('support', 'Hi')`, ctx) as { text: string; session: string };
    expect(turn).toMatchObject({ session: 's1', text: 'Hello' });
    expect(sent.map((s) => s.headers.get('authorization'))).toEqual(['Bearer aka_key', 'Bearer aka_key']);
  });
});

describe('the edge entry: the API-key calls, with a stubbed fetch', () => {
  it('is the same client interface as the Node entry', async () => {
    const node = await import('../src/index.js');
    expect(AgentKubeApp).toBe(node.AgentKubeApp);
    expect(Client).toBe(node.Client);
    expect(ApiError).toBe(node.ApiError);
  });

  it('starts a conversation and collects the streamed reply (text, files), with the key and no signature', async () => {
    const { f, sent } = stub({
      'POST /api/sessions': () => json({ id: 's1' }),
      'POST /api/sessions/s1/messages': () => sse([
        { type: 'status', text: 'thinking' }, { type: 'text', delta: 'Order 1042 ' }, { type: 'text', delta: 'shipped.' },
        { type: 'files', files: [{ name: 'label.pdf' }] }, { type: 'done' },
      ]),
    });
    const aka = new AgentKubeApp({ base: BASE, token: 'aka_key', project: 'desk', fetch: f });
    const { id } = await aka.createSession('support');
    const seen: string[] = [];
    const turn = await aka.chat(id).send('Where is order 1042?', { onEvent: (ev) => seen.push(ev.type) });
    expect(turn).toEqual({ session: 's1', text: 'Order 1042 shipped.', files: [{ name: 'label.pdf' }], errors: [], stopped: false });
    expect(seen).toEqual(['status', 'text', 'text', 'files', 'done']);
    expect(sent[0]).toMatchObject({ method: 'POST', path: '/console/api/sessions', body: { agent: 'support', source: 'use', channel: 'api' } });
    expect(sent[1]).toMatchObject({ method: 'POST', path: '/console/api/sessions/s1/messages', body: { text: 'Where is order 1042?' } });
    expect(sent[1].headers.get('accept')).toBe('text/event-stream');
    for (const s of sent) {
      expect(s.headers.get('authorization')).toBe('Bearer aka_key');
      expect(s.headers.get('x-agentkubeapp-project')).toBe('desk');
      expect([...s.headers.keys()].some((k) => k.startsWith('x-agentkubeapp-cli-'))).toBe(false);
      expect(s.self).toBeUndefined(); // fetch is called as a plain function (Workers refuse another `this`)
    }
  });

  it('reads a conversation (transcript), lists conversations, lists and downloads files', async () => {
    const { f, sent } = stub({
      'GET /api/sessions/s1': () => json({ id: 's1', status: 'idle', transcript: [{ role: 'user', text: 'Hi' }, { role: 'assistant', text: 'Hello' }] }),
      'GET /api/sessions': () => json({ sessions: [{ id: 's1', agent: 'support' }] }),
      'GET /api/sessions/s1/files': () => json({ files: [{ name: 'a b.txt', save: { offered: false, path: '' } }] }),
      'GET /api/sessions/s1/files/a%20b.txt': () => new Response(new Uint8Array([104, 105])),
    });
    const aka = new AgentKubeApp({ base: BASE, token: 'aka_key', fetch: f });
    expect((await conversation(aka.client, 's1')).transcript?.map((m) => m.text)).toEqual(['Hi', 'Hello']);
    expect((await conversations(aka.client, { agent: 'support' })).sessions?.[0].id).toBe('s1');
    expect(sent[1].path).toBe('/console/api/sessions?source=use&agent=support');
    const { files } = await conversationFileList(aka.client, 's1');
    expect(files[0].name).toBe('a b.txt');
    expect(Array.from(await getFile(aka, 's1', files[0].name))).toEqual([104, 105]);
    expect(sent[3].headers.get('authorization')).toBe('Bearer aka_key');
  });

  it('lists, reads and decides Inbox items as a person (`as`), and lists agents', async () => {
    const { f, sent } = stub({
      'GET /api/inbox': () => json({ as: 'me@x.com', name: 'Me', teams: [], items: [{ id: 'i1' }] }),
      'GET /api/inbox/i1': () => json({ item: { id: 'i1' }, session: null }),
      'POST /api/inbox/i1/decision': () => json({ item: { id: 'i1', decision: 'approved' } }),
      'GET /api/agents': () => json([{ name: 'support' }]),
      'GET /api/agents/support': () => json({ raw: '# support' }),
    });
    const aka = new AgentKubeApp({ base: BASE, token: 'aka_key', fetch: f });
    expect((await inboxList(aka.client, 'me@x.com')).items[0].id).toBe('i1');
    expect(sent[0].path).toBe('/console/api/inbox?as=me%40x.com&projects=all');
    expect((await inboxItem(aka.client, 'i1', 'me@x.com')).item.id).toBe('i1');
    expect(sent[1].path).toBe('/console/api/inbox/i1?as=me%40x.com');
    await aka.decide('i1', 'me@x.com', 'approved', 'Checked.');
    expect(sent[2].body).toEqual({ as: 'me@x.com', decision: 'approved', note: 'Checked.' });
    expect(await aka.agents()).toEqual([{ name: 'support' }]);
    expect((await agentDetail(aka.client, 'support')).raw).toBe('# support');
  });

  it("throws ApiError with the server's message and status", async () => {
    const { f } = stub({ 'GET /api/agents': () => json({ error: 'forbidden', message: 'This key may not do that.' }, 403) });
    const err = await new AgentKubeApp({ base: BASE, token: 'aka_key', fetch: f }).agents().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 403, message: 'This key may not do that.' });
  });
});
