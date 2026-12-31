// Saving a key's value (http/secrets.ts): locked here for one gateway; the request never holds the value.
import { describe, expect, it } from 'vitest';
import { newSealKeyPair, openSealedValue } from '@agentkubeapp/spec';
import { AgentKubeApp, setGatewaySecret, secretGatewayOf } from '../src/index.js';

const VALUE = 'made up # value';
async function site(gateways: unknown, address?: unknown) {
  const sent: Array<{ method: string; url: string; body: string }> = [];
  const f = (async (url: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ method: init?.method ?? 'GET', url: String(url), body: String(init?.body ?? '') });
    const a = init?.method === 'POST' ? { ok: true, name: 'A_KEY', source: '.env', gateway: { id: 'o.1', label: 'one' }, message: 'A_KEY is set on one.' } : { keys: [{ name: 'A_KEY', status: 'missing', usedBy: [], source: null, ...(address ? { address } : {}) }], connector: { id: 'o.1', label: 'one', version: '4' }, ...(gateways ? { org: 'o', gateways } : {}) };
    return new Response(JSON.stringify(a), { headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { api: new AgentKubeApp({ base: 'http://x', token: 't', privateKey: null, fetch: f }), sent };
}

describe('setGatewaySecret', () => {
  it('locks the value for the gateway and sends only that', async () => {
    const pair = await newSealKeyPair();
    const { api, sent } = await site([{ id: 'o.1', label: 'one', sealKey: pair.publicKey, sealAt: 1_700_000_000_000 }]);
    expect((await setGatewaySecret(api, { name: 'A_KEY', value: VALUE })).message).toBe('A_KEY is set on one.');
    const post = sent.find((s) => s.method === 'POST')!;
    expect(post.url).toBe('http://x/api/connector/secrets');
    expect(JSON.stringify(sent)).not.toContain('made up');
    const body = JSON.parse(post.body);
    expect(Object.keys(body).sort()).toEqual(['gateway', 'name', 'sealed']);
    expect(await openSealedValue(body.sealed, pair, { org: 'o', gateway: 'o.1', name: 'A_KEY' })).toBe(VALUE);
  });
  it('nothing is sent for a bad value, an older gateway or an unclear choice; no error holds the value', async () => {
    const pair = await newSealKeyPair();
    const k = pair.publicKey;
    for (const [gws, i] of [[[{ id: 'o.1', label: 'one', sealKey: k, sealAt: 1_700_000_000_000 }], { value: `${VALUE}\nmore` }], [undefined, {}], [[{ id: 'o.1', label: 'one' }], {}], [[{ id: 'o.1', label: 'one', sealKey: k, sealAt: 1_700_000_000_000 }, { id: 'o.2', label: 'two', sealKey: k, sealAt: 1_700_000_000_000 }], {}]] as Array<[unknown, object]>) {
      const { api, sent } = await site(gws);
      const e = await setGatewaySecret(api, { name: 'A_KEY', value: VALUE, ...i }).then(() => null, (x: Error) => x);
      expect(e?.message).toBeTruthy();
      expect(e!.message).not.toContain('made up');
      expect(sent.filter((s) => s.method === 'POST')).toEqual([]);
    }
  });
  it('an MCP server\'s key is locked for the address the scan showed, the kept one first; a changed one is confirmed without a value', async () => {
    const pair = await newSealKeyPair();
    const gws = [{ id: 'o.1', label: 'one', sealKey: pair.publicKey, sealAt: 1_700_000_000_000 }];
    for (const [address, want] of [[{ server: 'crm', address: 'https://new.example' }, 'https://new.example'], [{ server: 'crm', address: 'https://new.example', kept: 'https://old.example', confirm: true }, 'https://old.example'], [{ server: 'crm', address: 'https://a.example', several: ['https://a.example', 'https://b.example'] }, undefined]] as const) {
      const { api, sent } = await site(gws, address);
      await setGatewaySecret(api, { name: 'A_KEY', value: VALUE });
      const body = JSON.parse(sent.find((s) => s.method === 'POST')!.body);
      expect(body.address).toBe(want);
      expect(await openSealedValue(body.sealed, pair, { org: 'o', gateway: 'o.1', name: 'A_KEY', ...(want ? { address: want } : {}) })).toBe(VALUE);
    }
    const { api, sent } = await site(gws);
    await setGatewaySecret(api, { name: 'A_KEY', confirmAddress: 'https://new.example' });
    expect(sent.map((s) => [s.method, s.body])).toEqual([['POST', '{"name":"A_KEY","address":"https://new.example"}']]);
  });
  it('a gateway by id or name; two of the same name need the id', () => {
    const gateways = [{ id: 'o.1', label: 'gw', sealKey: 'k', sealAt: 1 }, { id: 'o.2', label: 'gw', sealKey: 'k', sealAt: 1 }, { id: 'o.3', label: 'west', offline: true as const }];
    expect(secretGatewayOf({ gateways }, 'o.2', 'cli')).toMatchObject({ id: 'o.2' });
    expect(secretGatewayOf({ gateways }, 'gw', 'cli')).toBe('You have several gateways. Choose where the value goes with --name: gw (o.1), gw (o.2), west.');
    expect(secretGatewayOf({ gateways }, 'west', 'cli')).toBe('west is offline. Start it, then save the value.');
  });
});
