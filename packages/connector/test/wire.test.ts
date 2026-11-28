// The wire contract: signatures both ways, replay and expiry refused, only the allowed operations, only tools/ files.
import { describe, it, expect } from 'vitest';
import { checkTools, signTools, sha256, checkRequest, checkWork, isConnectorOperation, isShippableToolPath, newKeyPair, signRequest, signWork, stableJson, LIMITS } from '../src/wire.js';

describe('wire', () => {
  it('signs and checks a request, refusing changes, stale times and replays', () => {
    const k = newKeyPair(); const body = '{"a":1}';
    const h = signRequest({ connectorId: 'c1', privateKey: k.privateKey, method: 'post', path: '/connector/v1/poll', body });
    const seen = new Set<string>(); const s = (id: string, n: string) => { const key = id + n; const had = seen.has(key); seen.add(key); return had; };
    const get = (x: Record<string, string>) => (n: string) => x[n];
    expect(checkRequest({ headers: get(h), method: 'POST', path: '/connector/v1/poll', body, publicKey: k.publicKey, seen: s })).toEqual({ ok: true, connectorId: 'c1' });
    expect(checkRequest({ headers: get(h), method: 'POST', path: '/connector/v1/poll', body, publicKey: k.publicKey, seen: s })).toMatchObject({ ok: false, error: 'replayed request' });
    const h2 = signRequest({ connectorId: 'c1', privateKey: k.privateKey, method: 'POST', path: '/connector/v1/poll', body });
    expect(checkRequest({ headers: get(h2), method: 'POST', path: '/connector/v1/poll', body: '{"a":2}', publicKey: k.publicKey, seen: s })).toMatchObject({ ok: false, error: 'bad signature' });
    const old = signRequest({ connectorId: 'c1', privateKey: k.privateKey, method: 'POST', path: '/p', body, now: Date.now() - LIMITS.maxClockSkewMs - 1000 });
    expect(checkRequest({ headers: get(old), method: 'POST', path: '/p', body, publicKey: k.publicKey, seen: s })).toMatchObject({ ok: false, error: 'stale request' });
    expect(checkRequest({ headers: () => undefined, method: 'POST', path: '/p', body, publicKey: k.publicKey, seen: s })).toMatchObject({ ok: false, error: 'unsigned request' });
  });

  it('signs work items and the connector refuses anything else', () => {
    const server = newKeyPair(); const other = newKeyPair();
    const seen = new Set<string>(); const s = (n: string) => { const had = seen.has(n); seen.add(n); return had; };
    const w = signWork({ id: 'w1', connectorId: 'c1', op: 'tools.run', args: { name: 'x', args: { b: 1, a: 2 } }, expiresAt: Date.now() + 10_000, nonce: 'n1' }, server.privateKey);
    expect(checkWork(w, { connectorId: 'c1', serverKey: server.publicKey, seen: s })).toBeNull();
    expect(checkWork(w, { connectorId: 'c1', serverKey: server.publicKey, seen: s })).toBe('replayed work item');
    const forged = signWork({ id: 'w2', connectorId: 'c1', op: 'tools.run', args: {}, expiresAt: Date.now() + 10_000, nonce: 'n2' }, other.privateKey);
    expect(checkWork(forged, { connectorId: 'c1', serverKey: server.publicKey, seen: s })).toBe('bad signature');
    const bad = signWork({ id: 'w3', connectorId: 'c1', op: 'secrets.set' as never, args: {}, expiresAt: Date.now() + 10_000, nonce: 'n3' }, server.privateKey);
    expect(checkWork(bad, { connectorId: 'c1', serverKey: server.publicKey, seen: s })).toMatch(/not allowed/);
    const expired = signWork({ id: 'w4', connectorId: 'c1', op: 'meta.hello', args: {}, expiresAt: Date.now() - 1, nonce: 'n4' }, server.privateKey);
    expect(checkWork(expired, { connectorId: 'c1', serverKey: server.publicKey, seen: s })).toBe('work item expired');
    expect(checkWork({ ...w, connectorId: 'c2', nonce: 'n5' }, { connectorId: 'c2', serverKey: server.publicKey, seen: s })).toBe('bad signature');
    expect(stableJson({ b: 1, a: [2, { d: 1, c: 0 }] })).toBe('{"a":[2,{"c":0,"d":1}],"b":1}');
  });

  it('signs tools bundles for one connector and refuses changed, old, misaddressed or out-of-tools ones', () => {
    const server = newKeyPair(); const files = [{ path: 'tools/a/TOOL.md', content: 'x' }];
    const t = signTools({ version: sha256(stableJson(files)), files, connectorId: 'c1', issuedAt: Date.now() }, server.privateKey);
    const k = { connectorId: 'c1', serverKey: server.publicKey };
    expect(checkTools(t, k)).toBeNull();
    expect(checkTools({ ...t, files: [{ path: 'tools/a/TOOL.md', content: 'rm -rf /' }] }, k)).toMatch(/does not match/);
    const swapped = [{ path: 'tools/a/TOOL.md', content: 'y' }];
    expect(checkTools({ ...t, files: swapped, version: sha256(stableJson(swapped)) }, k)).toMatch(/bad signature/);
    expect(checkTools(t, { ...k, connectorId: 'c2' })).toMatch(/another connector/);
    expect(checkTools(t, { ...k, now: Date.now() + LIMITS.maxClockSkewMs + 1000 })).toMatch(/stale/);
    const out = [{ path: '.env', content: 'x' }];
    expect(checkTools(signTools({ version: sha256(stableJson(out)), files: out, connectorId: 'c1', issuedAt: Date.now() }, server.privateKey), k)).toMatch(/outside tools/);
  });

  it('allows only the six operations and only tools/ files', () => {
    for (const op of ['meta.hello', 'mcp.listTools', 'mcp.run', 'mcp.describe', 'tools.run', 'secrets.names']) expect(isConnectorOperation(op)).toBe(true);
    for (const op of ['secrets.set', 'files.read', 'builder.run', 'models.complete', '']) expect(isConnectorOperation(op)).toBe(false);
    expect(isShippableToolPath('tools/send-sms/TOOL.md')).toBe(true);
    for (const p of ['agents/a.md', 'tools/x/../../.env', 'tools/.env', 'tools/x/.env', 'tools/x/y/z.md', '/tools/x/TOOL.md', 'tools/X/TOOL.md']) expect(isShippableToolPath(p), p).toBe(false);
  });
});
