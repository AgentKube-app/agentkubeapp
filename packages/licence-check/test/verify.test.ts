// Verification only: a test key pair stands in for AgentKubeApp's (this package has no signing).
import { describe, it, expect } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
import { decodeLicense, verifyLicense, verifyCheckinReply, configuredPublicKey, DEV_PUBLIC_KEY, TOKEN_PREFIX } from '../src/index.js';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const PUB = (publicKey.export({ type: 'spki', format: 'der' }) as Buffer).subarray(12).toString('base64url');
const b64u = (s: string) => Buffer.from(s).toString('base64url');
const token = (claims: object, key = privateKey) => {
  const head = `${TOKEN_PREFIX}.${b64u(JSON.stringify(claims))}`;
  return `${head}.${sign(null, Buffer.from(head, 'ascii'), key).toString('base64url')}`;
};
const now = 1_700_000_000_000;
const claims = { v: 1, org: 'northwind', iat: now / 1000, exp: now / 1000 + 86400 };

describe('licence-check', () => {
  it('accepts a token signed with the key, refuses another key, expiry and junk', () => {
    expect(verifyLicense(token(claims), PUB, now)).toEqual({ ok: true, claims });
    expect(verifyLicense(token(claims, generateKeyPairSync('ed25519').privateKey), PUB, now)).toMatchObject({ ok: false, error: 'bad signature' });
    expect(verifyLicense(token(claims), PUB, now + 2 * 86400_000)).toMatchObject({ ok: false, error: 'expired' });
    expect(verifyLicense('nope', PUB, now)).toMatchObject({ ok: false, error: 'malformed' });
    expect(verifyLicense('', PUB, now)).toEqual({ ok: false, error: 'missing' });
    expect(decodeLicense(token(claims))).toEqual(claims);
  });

  it('picks the key: the setting, else the development key outside production, none in production', () => {
    expect(configuredPublicKey({ AGENTKUBEAPP_PUBLIC_KEY: PUB })).toBe(PUB);
    expect(configuredPublicKey({ AGENTKUBEAPP_PUBLIC_KEY: 'dev', NODE_ENV: 'production' })).toBe(DEV_PUBLIC_KEY);
    expect(configuredPublicKey({ NODE_ENV: 'production' })).toBe('');
    expect(configuredPublicKey({})).toBe(DEV_PUBLIC_KEY);
  });

  it('check-in replies: only a signed reply opens', () => {
    const reply = b64u(JSON.stringify({ v: 2, rt: 'rt_1' }));
    const sig = sign(null, Buffer.from(`akck1.${reply}`, 'ascii'), privateKey).toString('base64url');
    expect(verifyCheckinReply({ reply, sig }, PUB)).toEqual({ v: 2, rt: 'rt_1' });
    expect(verifyCheckinReply({ reply, sig: 'x' }, PUB)).toBeNull();
  });
});
