// The CLI's request signature (open-source-cli.md §5, the P2 auth contract): the connector's scheme
// (packages/connector/src/wire.ts signRequest), the same signed text over method, path, body hash, time and nonce, with
// Ed25519. The headers are the connector's, renamed with the x-agentkubeapp-cli- prefix. The CLI's key is identified by its
// raw 32-byte public key (base64url), the one it registered with POST /api/cli/token. This module is the one copy of the
// CLI's signing: the CLI signs with it and AgentKubeApp's side can check with it (checkCliRequest).
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify, type KeyObject } from 'node:crypto';

/** The version in every signed text: the connector's, so one text format serves both. */
const SIGNED_WIRE = 1;
/** Signed requests older or newer than this are refused (the connector's LIMITS.maxClockSkewMs). */
export const MAX_CLOCK_SKEW_MS = 5 * 60_000;

/** The connector's HEADERS (x-akc-connector, -time, -nonce, -signature) with the CLI prefix; `key` carries what
 *  `connector` carries there: who signed, here the CLI's raw public key. */
export const CLI_HEADERS = { key: 'x-agentkubeapp-cli-key', time: 'x-agentkubeapp-cli-time', nonce: 'x-agentkubeapp-cli-nonce', signature: 'x-agentkubeapp-cli-signature' } as const;

const b64u = (b: Buffer) => b.toString('base64url');
export const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('base64url');
export const nonce = () => b64u(randomBytes(16));

/** The signed text: identical to the connector's requestText, so the connector's verify helper checks it. */
export const requestText = (method: string, path: string, body: string, time: number, n: string) => JSON.stringify(['akc-req', SIGNED_WIRE, method.toUpperCase(), path, sha256(body), time, n]);

/** A new Ed25519 key pair: the private key as PKCS#8 PEM (for ~/.agentkubeapp/key), the public key raw (32 bytes, base64url). */
export function newCliKey(): { privateKeyPem: string; publicKey: string } {
  const k = generateKeyPairSync('ed25519');
  return { privateKeyPem: k.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), publicKey: rawPublicKey(k.publicKey) };
}
export const privateKeyFromPem = (pem: string): KeyObject => createPrivateKey(pem);
/** The raw 32-byte Ed25519 public key, base64url (what POST /api/cli/token takes). */
export function rawPublicKey(key: KeyObject): string {
  const pub = key.type === 'private' ? createPublicKey(key) : key;
  const x = pub.export({ format: 'jwk' }).x;
  if (!x) throw new Error('not an Ed25519 key');
  return x;
}
/** A public KeyObject from the raw 32-byte form. */
export function publicKeyFromRaw(raw: string): KeyObject {
  if (Buffer.from(raw, 'base64url').length !== 32) throw new Error('an Ed25519 public key is 32 bytes');
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: raw }, format: 'jwk' });
}

export const signText = (text: string, privateKey: KeyObject) => b64u(sign(null, Buffer.from(text), privateKey));
export function verifyText(text: string, signature: string, publicKey: KeyObject): boolean {
  try { return verify(null, Buffer.from(text), publicKey, Buffer.from(signature, 'base64url')); } catch { return false; }
}

/** The signature headers of one CLI request. `path` is the API path the request names after the base URL (e.g.
 *  `/api/agents?x=1`), as the connector signs its path after its base. */
export function signCliRequest(o: { privateKey: KeyObject; method: string; path: string; body: string; now?: number }): Record<string, string> {
  const time = o.now ?? Date.now(); const n = nonce();
  return { [CLI_HEADERS.key]: rawPublicKey(o.privateKey), [CLI_HEADERS.time]: String(time), [CLI_HEADERS.nonce]: n, [CLI_HEADERS.signature]: signText(requestText(o.method, o.path, o.body, time, n), o.privateKey) };
}

/** Check a signed CLI request (the connector's checkRequest, for the CLI's headers). `publicKey` is the key registered for
 *  the token; `seen` refuses a replayed nonce. */
export function checkCliRequest(o: { headers: (name: string) => string | undefined; method: string; path: string; body: string; publicKey: string; seen: (key: string, nonce: string) => boolean; now?: number }): { ok: true } | { ok: false; error: string } {
  const key = o.headers(CLI_HEADERS.key); const t = Number(o.headers(CLI_HEADERS.time)); const n = o.headers(CLI_HEADERS.nonce); const s = o.headers(CLI_HEADERS.signature);
  if (!key || !n || !s || !Number.isFinite(t)) return { ok: false, error: 'unsigned request' };
  if (key !== o.publicKey) return { ok: false, error: 'signed with another key' };
  if (Math.abs((o.now ?? Date.now()) - t) > MAX_CLOCK_SKEW_MS) return { ok: false, error: 'stale request' };
  let pub: KeyObject;
  try { pub = publicKeyFromRaw(o.publicKey); } catch { return { ok: false, error: 'bad public key' }; }
  if (!verifyText(requestText(o.method, o.path, o.body, t, n), s, pub)) return { ok: false, error: 'bad signature' };
  if (o.seen(key, n)) return { ok: false, error: 'replayed request' };
  return { ok: true };
}
