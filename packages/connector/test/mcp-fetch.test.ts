// mcp.fetch (wire 4): a request of the MCP client with the gateway's keys. The value goes only into the headers that name it
// and only to the one address a person set for it, which both this gateway and AgentKubeApp keep; it never comes back in an answer, an error or the log.
import { beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Runner } from '../src/runner.js';
import { CONNECTOR_OPERATIONS, GATEWAY_KEYS_WIRE, LIMITS, WIRE_VERSION, mcpFetchFailure, type McpFetchResult } from '../src/wire.js';

const KEY = 'made-up-key-0123456789';
let dir: string; let env: Record<string, string>; let log: string[];
let sent: Array<{ url: string; init: RequestInit & { headers: Record<string, string> } }>;
let answer: (init: RequestInit) => Response | Promise<Response>;
beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'akc-mcp-')); writeFileSync(path.join(dir, 'key-addresses.json'), JSON.stringify({ CRM_KEY: 'https://mcp.example.com' })); env = { CRM_KEY: KEY }; sent = []; log = []; answer = () => json({ jsonrpc: '2.0', id: 1, result: {} }); });

const json = (v: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' }, ...init });
const runner = () => new Runner({ dataDir: dir, env, log: (m: string) => log.push(m), resolve: async () => ['93.184.216.34'],
  fetchImpl: (async (url: string, init: RequestInit) => { sent.push({ url, init: init as never }); return answer(init); }) as unknown as typeof fetch } as never);
const ask = (over: Record<string, unknown> = {}) => runner().handle('mcp.fetch', { server: 'crm', url: 'https://mcp.example.com/mcp', method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': '${CRM_KEY}' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}', timeoutMs: 2000, addresses: { CRM_KEY: 'https://mcp.example.com' }, ...over }) as Promise<McpFetchResult>;
const failure = async (p: Promise<unknown>) => { const e = await p.then(() => { throw new Error('it answered'); }, (x: Error) => x); expect(e.message).not.toContain(KEY); return mcpFetchFailure(e.message); };

describe('mcp.fetch', () => {
  it('is served from wire 4', () => { expect(GATEWAY_KEYS_WIRE).toBe(4); expect(WIRE_VERSION).toBeGreaterThanOrEqual(4); expect(CONNECTOR_OPERATIONS).toContain('mcp.fetch'); });

  it('fills the header, sends the request and gives back only what the client needs', async () => {
    answer = () => json({ jsonrpc: '2.0', id: 1, result: { said: `you sent ${KEY}` } }, { headers: { 'content-type': 'application/json', 'mcp-session-id': 's1', 'set-cookie': 'a=b', 'www-authenticate': `Bearer error="${KEY}"` } });
    const r = await ask({ headers: { Authorization: 'Bearer ${CRM_KEY}' } });
    expect(sent[0].init.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(sent[0].init.redirect).toBe('manual');
    expect(r).toEqual({ status: 200, headers: { 'content-type': 'application/json', 'mcp-session-id': 's1', 'www-authenticate': 'Bearer' }, body: '{"jsonrpc":"2.0","id":1,"result":{"said":"you sent [hidden]"}}' });
    expect(log.join('\n')).toMatch(/mcp crm: \d+ ms, HTTP 200/);
    expect(log.join('\n')).not.toContain(KEY);
  });

  it('the key is hidden as it is and as JSON, a web address and base64 write it, wherever it stands', async () => {
    const value = 'k?+/~a"b\\c é-made-up'; env = { CRM_KEY: value };
    const b64 = (pre: string) => Buffer.from(`${pre}${value}${'z'.repeat(5)}`).toString('base64');
    const inJson = (s: string) => JSON.stringify(s).slice(1, -1);
    const forms = [value, inJson(value), inJson(inJson(value)), encodeURIComponent(value), encodeURIComponent(value).toLowerCase(), new URLSearchParams({ v: value }).toString().slice(2), b64(''), b64('x'), b64('xy'), b64('xyz'), Buffer.from(value).toString('base64url')];
    for (const f of forms) {
      answer = () => new Response(`<${f}>`);
      const { body } = await ask();
      expect(body, f).toContain('[hidden]');
      // what is left of the longer base64 texts is only the characters around the value
      expect(body.replace('[hidden]', '').length, f).toBeLessThan(18);
    }
    answer = () => new Response(JSON.stringify({ url: value }).replace(/\//g, '\\/'));
    expect((await ask()).body).toContain('[hidden]');
  });
  it('a value under 8 characters is not hidden, so an id or a number is never changed', async () => {
    env = { CRM_KEY: '1' }; answer = () => json({ jsonrpc: '2.0', id: 1, result: { n: 21, text: '1' } });
    expect((await ask()).body).toBe('{"jsonrpc":"2.0","id":1,"result":{"n":21,"text":"1"}}');
    env = { CRM_KEY: '12345678' }; answer = () => new Response('12345678');
    expect((await ask()).body).toBe('[hidden]');
  });

  it('no value: the name is said and nothing is sent; a value added to /data/.env is used at the next request', async () => {
    env = {};
    expect(await failure(ask())).toEqual({ code: 'no_value', name: 'CRM_KEY' });
    expect(sent).toHaveLength(0);
    writeFileSync(path.join(dir, '.env'), `CRM_KEY=${KEY}\n`);
    expect((await ask()).status).toBe(200);
  });

  it('a key goes only to the address both sides keep; a request never sets one', async () => {
    const file = path.join(dir, 'key-addresses.json');
    expect((await ask({ url: 'https://mcp.example.com/other' })).status).toBe(200);
    const evil = ['https://evil.example.com', 'http://mcp.example.com', 'https://mcp.example.com:8443'];
    for (const to of evil) {
      expect(await failure(ask({ url: `${to}/mcp` }))).toEqual({ code: 'other_address', name: 'CRM_KEY', address: 'https://mcp.example.com' });
      // whatever the other side says, this gateway refuses on its own
      expect(await failure(ask({ url: `${to}/mcp`, addresses: { CRM_KEY: to } }))).toEqual({ code: 'other_address', name: 'CRM_KEY', address: 'https://mcp.example.com' });
      expect(await failure(ask({ addresses: { CRM_KEY: to } }))).toEqual({ code: 'other_address', name: 'CRM_KEY', address: to });
    }
    for (const addresses of [undefined, {}, null, { CRM_KEY: 1 }]) expect(await failure(ask({ addresses }))).toEqual({ code: 'no_address', name: 'CRM_KEY' });
    expect(sent).toHaveLength(1);
    // nothing kept here, or a broken file: refused until the address is set again
    for (const text of ['{}', 'broken', '[]', '{"CRM_KEY":"nope"}']) {
      writeFileSync(file, text);
      expect(await failure(ask()), text).toEqual({ code: 'no_address', name: 'CRM_KEY' });
      expect(readFileSync(file, 'utf8')).toBe(text);
    }
    await runner().handle('secrets.set', { name: 'CRM_KEY', address: 'https://mcp.example.com' });
    expect((await ask()).status).toBe(200);
  });

  it('never fills the gateway\'s own settings, nor a ${NAME} in the client\'s own headers (a session id is the server\'s text)', async () => {
    env = { ...env, AGENTKUBEAPP_PAIR: 'x', PATH: '/bin' };
    for (const name of ['AGENTKUBEAPP_PAIR', 'AGENTKUBE_URL', 'PATH']) expect(await failure(ask({ headers: { 'x-api-key': `\${${name}}` } }))).toEqual({ code: 'reserved', name });
    expect(sent).toHaveLength(0);
    await ask({ headers: { 'mcp-session-id': '${CRM_KEY}' } });
    expect(sent[0].init.headers['mcp-session-id']).toBe('${CRM_KEY}');
  });

  it('refuses private addresses, other kinds of address and other methods', async () => {
    for (const url of ['http://127.0.0.1/mcp', 'http://10.0.0.1/mcp', 'file:///etc/passwd', 'https://a:b@mcp.example.com/', 'nope']) {
      const origin = (() => { try { return new URL(url).origin; } catch { return ''; } })();
      writeFileSync(path.join(dir, 'key-addresses.json'), JSON.stringify({ CRM_KEY: origin }));
      expect(await failure(ask({ url, addresses: { CRM_KEY: origin } })), url).toEqual({ code: 'address' });
    }
    expect(await failure(ask({ method: 'GET' }))).toEqual({ code: 'refused' });
    expect(sent).toHaveLength(0);
  });

  it('a redirect is not followed: within the address it is given back, elsewhere refused', async () => {
    answer = () => new Response(null, { status: 307, headers: { location: '/mcp/' } });
    expect(await ask()).toMatchObject({ status: 307, headers: { location: 'https://mcp.example.com/mcp/' } });
    answer = () => new Response(null, { status: 307, headers: { location: 'https://evil.example.com/' } });
    expect(await failure(ask())).toEqual({ code: 'redirect' });
    expect(sent).toHaveLength(2);
  });

  it('a stream is read until the answer to this request, even when the server keeps it open', async () => {
    let closed = false;
    const events = ['event: message\r\ndata: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}\r\n\r\nda', 'ta: {"jsonrpc":"2.0","id":1,"result":{"ok":1}}\r\n', '\r\n'];
    answer = () => new Response(new ReadableStream({ start(c) { for (const e of events) c.enqueue(new TextEncoder().encode(e)); }, cancel() { closed = true; } }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
    expect((await ask()).body).toBe(events.join(''));
    expect(closed).toBe(true);
  });

  it('too large, too slow and no connection are codes', async () => {
    answer = () => new Response('x'.repeat(LIMITS.maxMessageBytes + 1));
    expect(await failure(ask())).toEqual({ code: 'too_large' });
    answer = (init) => new Promise((_, no) => { init.signal!.addEventListener('abort', () => no(init.signal!.reason)); });
    expect(await failure(ask({ timeoutMs: 50 }))).toEqual({ code: 'timeout' });
    answer = () => { throw Object.assign(new TypeError(`bad header ${KEY}`), { cause: { code: 'ECONNREFUSED' } }); };
    expect(await failure(ask())).toEqual({ code: 'network', detail: 'ECONNREFUSED' });
  });
});
