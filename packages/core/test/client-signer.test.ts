// The shared client has no Node.js imports: without the Node entry a client with a private key refuses to send unsigned,
// and once the Node entry is loaded it signs every call with the CLI's key, as before.
import { describe, it, expect } from 'vitest';
import { Client } from '../src/client.js';

const BASE = 'http://x/console';
const capture = () => {
  const sent: Headers[] = [];
  const f = (async (_u: string, init?: RequestInit) => { sent.push(new Headers(init?.headers)); return new Response('{}'); }) as typeof fetch;
  return { f, sent };
};

describe('signing with the CLI key', () => {
  it('without the Node entry: a private key is refused, not sent unsigned', async () => {
    const { f, sent } = capture();
    const c = new Client({ base: BASE, token: 't', privateKey: {}, fetch: f });
    await expect(c.request('GET', '/api/agents')).rejects.toThrow(/Node\.js entry/);
    expect(sent).toEqual([]);
  });

  it('with the Node entry loaded: every call carries the signature headers', async () => {
    const { CLI_HEADERS, newCliKey, privateKeyFromPem, rawPublicKey } = await import('../src/index.js');
    const k = newCliKey();
    const key = privateKeyFromPem(k.privateKeyPem);
    const { f, sent } = capture();
    const c = new Client({ base: BASE, token: 't', privateKey: key, fetch: f });
    await c.request('POST', '/api/sessions', { agent: 'a' });
    await c.withProject('p').request('GET', '/api/agents');
    expect(sent.map((h) => h.get(CLI_HEADERS.key))).toEqual([rawPublicKey(key), rawPublicKey(key)]);
    expect(sent.every((h) => h.get(CLI_HEADERS.signature))).toBe(true);
  });
});
