// The CLI's signature is the connector's scheme: the connector's own helpers verify it.
import { describe, expect, it } from 'vitest';
import { checkRequest, requestText as connectorRequestText, verifyText as connectorVerify, HEADERS } from '../../connector/src/wire.js';
import { CLI_HEADERS, checkCliRequest, newCliKey, privateKeyFromPem, publicKeyFromRaw, rawPublicKey, requestText, signCliRequest } from '../src/sign.js';

const key = () => { const k = newCliKey(); return { ...k, privateKey: privateKeyFromPem(k.privateKeyPem) }; };

describe('CLI request signature', () => {
  it('makes the same signed text as the connector', () => {
    expect(requestText('post', '/api/sessions', '{"agent":"a"}', 1700000000000, 'n1')).toBe(connectorRequestText('post', '/api/sessions', '{"agent":"a"}', 1700000000000, 'n1'));
  });

  it('is verified by the connector\'s verify helper and checkRequest', () => {
    const k = key();
    const body = JSON.stringify({ text: 'hello' });
    const h = signCliRequest({ privateKey: k.privateKey, method: 'POST', path: '/api/sessions/s1/messages', body });
    expect(Object.keys(h).sort()).toEqual(Object.values(CLI_HEADERS).sort());
    expect(Object.values(CLI_HEADERS).every((n) => n.startsWith('x-agentkubeapp-cli-'))).toBe(true);
    const pub = publicKeyFromRaw(k.publicKey);
    const text = connectorRequestText('POST', '/api/sessions/s1/messages', body, Number(h[CLI_HEADERS.time]), h[CLI_HEADERS.nonce]);
    expect(connectorVerify(text, h[CLI_HEADERS.signature], pub)).toBe(true);
    // the connector's whole check, with its header names mapped to the CLI's
    const map: Record<string, string> = { [HEADERS.connector]: CLI_HEADERS.key, [HEADERS.time]: CLI_HEADERS.time, [HEADERS.nonce]: CLI_HEADERS.nonce, [HEADERS.signature]: CLI_HEADERS.signature };
    const r = checkRequest({ headers: (n) => h[map[n]], method: 'POST', path: '/api/sessions/s1/messages', body, publicKey: pub, seen: () => false });
    expect(r.ok).toBe(true);
    // another body, path or method does not verify
    expect(connectorVerify(connectorRequestText('POST', '/api/sessions/s1/messages', '{}', Number(h[CLI_HEADERS.time]), h[CLI_HEADERS.nonce]), h[CLI_HEADERS.signature], pub)).toBe(false);
    expect(connectorVerify(connectorRequestText('POST', '/api/sessions/s2/messages', body, Number(h[CLI_HEADERS.time]), h[CLI_HEADERS.nonce]), h[CLI_HEADERS.signature], pub)).toBe(false);
    expect(connectorVerify(connectorRequestText('PUT', '/api/sessions/s1/messages', body, Number(h[CLI_HEADERS.time]), h[CLI_HEADERS.nonce]), h[CLI_HEADERS.signature], pub)).toBe(false);
  });

  it('sends the raw 32-byte public key', () => {
    const k = key();
    expect(Buffer.from(k.publicKey, 'base64url')).toHaveLength(32);
    expect(rawPublicKey(k.privateKey)).toBe(k.publicKey);
    expect(signCliRequest({ privateKey: k.privateKey, method: 'GET', path: '/api/agents', body: '' })[CLI_HEADERS.key]).toBe(k.publicKey);
  });

  it('checkCliRequest refuses another key, stale, tampered and replayed requests', () => {
    const k = key(); const other = key();
    const now = Date.now();
    const h = signCliRequest({ privateKey: k.privateKey, method: 'GET', path: '/api/agents', body: '', now });
    const base = { headers: (n: string) => h[n], method: 'GET', path: '/api/agents', body: '', publicKey: k.publicKey, seen: () => false, now };
    expect(checkCliRequest(base)).toEqual({ ok: true });
    expect(checkCliRequest({ ...base, publicKey: other.publicKey })).toEqual({ ok: false, error: 'signed with another key' });
    expect(checkCliRequest({ ...base, now: now + 6 * 60_000 })).toEqual({ ok: false, error: 'stale request' });
    expect(checkCliRequest({ ...base, path: '/api/agents?x=1' })).toEqual({ ok: false, error: 'bad signature' });
    expect(checkCliRequest({ ...base, seen: () => true })).toEqual({ ok: false, error: 'replayed request' });
    expect(checkCliRequest({ ...base, headers: () => undefined })).toEqual({ ok: false, error: 'unsigned request' });
  });
});
