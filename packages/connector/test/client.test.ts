// The connector's client against the fake AgentKubeApp side: pairing, signed polls, and every work item checked before it runs.
import { describe, it, expect, afterEach } from 'vitest';
import { AgentKubeClient, HttpError, checkBaseUrl, pair } from '../src/client.js';
import { LIMITS, newKeyPair, signWork, type WorkItem } from '../src/wire.js';
import type { Paired } from '../src/store.js';
import { FakeAgentKube } from './fake-agentkube.js';

let ak: FakeAgentKube;
afterEach(async () => { await ak?.stop(); });

async function paired(): Promise<{ me: Paired; client: AgentKubeClient; logs: string[] }> {
  ak = await new FakeAgentKube().start();
  const keys = newKeyPair();
  const r = await pair({ url: ak.url, request: { code: 'PAIR-1234', publicKey: keys.publicKey, version: '0.1.0', label: 'test' } });
  const me: Paired = { ...keys, ...r };
  const logs: string[] = [];
  return { me, client: new AgentKubeClient({ url: ak.url, identity: me, log: (m) => logs.push(m) }), logs };
}

describe('client', () => {
  it('pairs once with the code, sending only the public key', async () => {
    const { me } = await paired();
    expect(me.connectorId).toBe('c-1');
    expect(ak.pairs).toHaveLength(1);
    expect(Object.keys(ak.pairs[0]).sort()).toEqual(['code', 'label', 'publicKey', 'version']);
    expect(JSON.stringify(ak.pairs)).not.toContain(me.privateKey);
    // Single use: the same code again is refused.
    await expect(pair({ url: ak.url, request: { code: 'PAIR-1234', publicKey: me.publicKey, version: '0.1.0' } })).rejects.toMatchObject({ status: 400 });
  });

  it('polls with signed requests and gets work, the tools version and the demo switch', async () => {
    const { me, client } = await paired();
    ak.demo = true;
    ak.queue.push(ak.work(me.connectorId, 'meta.hello', {}));
    const r = await client.poll({ version: '0.1.0', toolsVersion: null, tools: [] });
    expect(r.work).toHaveLength(1);
    expect(r.demo).toBe(true);
    expect(r.toolsVersion).toBe(ak.toolsVersion);
    expect(ak.refused).toEqual([]);
    await client.answer({ id: r.work[0].id, result: { ok: 1 } });
    expect(ak.answers).toEqual([{ id: r.work[0].id, result: { ok: 1 } }]);
  });

  it('is refused by AgentKubeApp once disconnected', async () => {
    const { me, client } = await paired();
    ak.connectors.get(me.connectorId)!.revoked = true;
    const e = await client.poll({ version: '0.1.0', toolsVersion: null }).catch((x) => x);
    expect(e).toBeInstanceOf(HttpError);
    expect(e.status).toBe(401);
  });

  it('refuses unsigned, forged, expired, replayed, misaddressed and disallowed work items', async () => {
    const { me, client, logs } = await paired();
    const good = ak.work(me.connectorId, 'tools.run', { name: 'x', args: {} });
    const { signature: _s, ...unsignedBase } = ak.work(me.connectorId, 'meta.hello', {});
    const unsigned = { ...unsignedBase, signature: '' };
    const noSignature = unsignedBase as unknown as WorkItem;
    const forged = signWork({ id: 'w-forged', connectorId: me.connectorId, op: 'tools.run', args: { name: 'x' }, expiresAt: Date.now() + 10_000, nonce: 'n-forged' }, newKeyPair().privateKey);
    const tampered = { ...ak.work(me.connectorId, 'tools.run', { name: 'x' }), args: { name: 'rm-everything' } };
    const expired = ak.work(me.connectorId, 'meta.hello', {}, { expiresAt: Date.now() - 1 });
    const farFuture = ak.work(me.connectorId, 'meta.hello', {}, { expiresAt: Date.now() + 60 * 60_000 });
    const disallowed = ak.work(me.connectorId, 'secrets.get', { name: 'SMS_TOKEN' });
    const other = ak.work('c-other', 'meta.hello', {});
    const accepted = [...client.accept([good, unsigned, noSignature, forged, tampered, expired]), ...client.accept([farFuture, disallowed, other, null, 'junk'])];
    expect(accepted.map((w) => w.id)).toEqual([good.id]);
    // The same item again is a replay.
    expect(client.accept([good])).toEqual([]);
    const text = logs.join('\n');
    for (const why of ['bad signature', 'work item expired', 'operation not allowed: secrets.get', 'work item for another connector', 'malformed work item', 'replayed work item']) expect(text).toContain(why);
  });

  it('loads only a tools bundle AgentKubeApp signed for it', async () => {
    const { client } = await paired();
    ak.files = [{ path: 'tools/hello/TOOL.md', content: '---\nname: hello\n---\n' }];
    expect((await client.tools()).files).toHaveLength(1);
    ak.unsignedTools = true;
    await expect(client.tools()).rejects.toThrow(/bad signature/);
    ak.unsignedTools = false; ak.forgeTools = true;
    await expect(client.tools()).rejects.toThrow(/bad signature/);
  });

  it('takes at most LIMITS.maxItemsPerPoll items from one poll', async () => {
    const { me, client } = await paired();
    const items = Array.from({ length: LIMITS.maxItemsPerPoll + 2 }, () => ak.work(me.connectorId, 'meta.hello', {}));
    expect(client.accept(items)).toHaveLength(LIMITS.maxItemsPerPoll);
  });

  it('talks to AgentKubeApp over https only (plain http only on this machine)', () => {
    expect(checkBaseUrl('https://agentkube.app').host).toBe('agentkube.app');
    expect(checkBaseUrl('http://127.0.0.1:4000').port).toBe('4000');
    expect(() => checkBaseUrl('http://agentkube.app')).toThrow(/https/);
    expect(() => checkBaseUrl('not a url')).toThrow(/not a URL/);
  });
});
