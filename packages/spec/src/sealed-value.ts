// Saving a key's value to the customer's gateway: the lock. The value is locked on the person's side (the console in the
// browser, `aka gateway secrets set`, the SDK) with the gateway's public locking key, and only that gateway can open it:
// AgentKubeApp passes on a sealed value it cannot read. One implementation for every side, on WebCrypto (browsers, Node 20+).
//
// An ephemeral P-256 key, HKDF-SHA-256 and AES-256-GCM. The organization, the gateway's id, the name, the address the value
// may be sent to and the gateway's own time at the scan are part of the key and of the authenticated data: a sealed value
// opens under that name on that gateway only, for the address the person saw, and an old one can't be sent again.
import { SECRET_NAME, reservedSecretName } from './secrets.js';

/** A locked value, base64url: the ephemeral public key (a raw P-256 point), the nonce, and the ciphertext with its tag; `at`:
 *  the gateway's time at the scan the lock was made with. */
export interface SealedValue { key: string; iv: string; data: string; at: number }
/** What a sealed value is for. `address`: the one address an MCP server's key may be sent to (scheme://host:port). */
export interface SealedFor { org: string; gateway: string; name: string; address?: string }
/** The gateway's own pair: `publicKey` a raw P-256 point, `privateKey` PKCS#8, both base64url. */
export interface SealKeyPair { publicKey: string; privateKey: string }

/** The longest value a gateway saves, in bytes. */
export const SECRET_VALUE_MAX_BYTES = 8 * 1024;

const B64U = /^[A-Za-z0-9_-]+$/;
/** A raw P-256 point (65 bytes: 87 characters, the first byte 4). */
const POINT = /^B[A-Za-z0-9_-]{86}$/;
export const isSealKey = (v: unknown): v is string => typeof v === 'string' && POINT.test(v);

/** A gateway's time, in milliseconds. */
export const isSealTime = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
/** An address a key may be kept for: scheme, host and port only, as a URL's origin writes it. */
export function isKeyAddress(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > 300) return false;
  try { const u = new URL(v); return (u.protocol === 'https:' || u.protocol === 'http:') && u.origin === v; } catch { return false; }
}

/** Whether this is a sealed value by its shape and size (only the gateway can say more). */
export function isSealedValue(v: unknown): v is SealedValue {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const s = v as Record<string, unknown>;
  return Object.keys(s).length === 4 && isSealKey(s.key) && isSealTime(s.at) && typeof s.iv === 'string' && /^[A-Za-z0-9_-]{16}$/.test(s.iv)
    && typeof s.data === 'string' && B64U.test(s.data) && s.data.length <= Math.ceil(((SECRET_VALUE_MAX_BYTES + 16) * 4) / 3);
}

/** Why a name can't be saved, or null. */
export function secretNameProblem(name: unknown): string | null {
  if (typeof name !== 'string' || !SECRET_NAME.test(name)) return 'That is not a key\'s name: letters, digits and _, not starting with a digit.';
  if (reservedSecretName(name)) return `${name} is a setting of the gateway or its system, not a key. Use another name.`;
  return null;
}
/** Why a value can't be saved, or null. The words never hold the value. */
export function secretValueProblem(value: unknown): string | null {
  if (typeof value !== 'string' || value === '') return 'Type the value first.';
  // line breaks, control characters, the two Unicode line separators, and text that is not valid Unicode
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(value) || /\p{Surrogate}/u.test(value)) return "The value can't have line breaks or control characters.";
  if (new TextEncoder().encode(value).length > SECRET_VALUE_MAX_BYTES) return 'The value is too long: at most 8 KB.';
  return null;
}

type Bytes = Uint8Array<ArrayBuffer>;
const toB64u = (b: ArrayBuffer | Uint8Array): string => {
  let s = '';
  for (const x of b instanceof Uint8Array ? b : new Uint8Array(b)) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64u = (s: string): Bytes => {
  const t = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(t.length);
  for (let i = 0; i < t.length; i++) out[i] = t.charCodeAt(i);
  return out;
};
const P256 = { name: 'ECDH', namedCurve: 'P-256' } as const;
const text = (s: string): Bytes => new Uint8Array(new TextEncoder().encode(s));

/** WebCrypto, or a plain refusal: a browser has it only on https (and on this machine). */
function subtle() {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('This page can\'t lock a value: open the console over https.');
  return s;
}
const context = (f: SealedFor, at: number): Bytes => text(JSON.stringify(['akc-secret', 2, f.org, f.gateway, f.name, f.address ?? null, at]));

/** The AES key of one sealed value: from the shared secret, both public keys and what the value is for. */
async function aesKey(shared: ArrayBuffer, ephemeral: string, gatewayKey: string, info: Bytes, use: 'encrypt' | 'decrypt') {
  const base = await subtle().importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: text(`${ephemeral}.${gatewayKey}`), info }, base, { name: 'AES-GCM', length: 256 }, false, [use]);
}

/** Locks a value for one name on one gateway, with the public locking key and the time (`at`) that gateway's scan answered. */
export async function sealValue(value: string, sealKey: string, f: SealedFor, at: number): Promise<SealedValue> {
  const bad = secretNameProblem(f.name) ?? secretValueProblem(value);
  if (bad) throw new Error(bad);
  if (!isSealKey(sealKey) || !isSealTime(at)) throw new Error('The gateway sent no key to lock the value with.');
  const s = subtle();
  const to = await s.importKey('raw', fromB64u(sealKey), P256, false, []);
  const own = await s.generateKey(P256, false, ['deriveBits']);
  const key = toB64u(await s.exportKey('raw', own.publicKey));
  const shared = await s.deriveBits({ name: 'ECDH', public: to }, own.privateKey, 256);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const data = await s.encrypt({ name: 'AES-GCM', iv, additionalData: context(f, at) }, await aesKey(shared, key, sealKey, context(f, at), 'encrypt'), text(value));
  return { key, iv: toB64u(iv), data: toB64u(data), at };
}

/** The gateway's side: a new locking pair. */
export async function newSealKeyPair(): Promise<SealKeyPair> {
  const k = await subtle().generateKey(P256, true, ['deriveBits']);
  return { publicKey: toB64u(await subtle().exportKey('raw', k.publicKey)), privateKey: toB64u(await subtle().exportKey('pkcs8', k.privateKey)) };
}

/** The gateway's side: opens a value sealed for exactly this organization, gateway, name and address; throws for any other. */
export async function openSealedValue(sealed: SealedValue, pair: SealKeyPair, f: SealedFor): Promise<string> {
  const s = subtle();
  const mine = await s.importKey('pkcs8', fromB64u(pair.privateKey), P256, false, ['deriveBits']);
  const from = await s.importKey('raw', fromB64u(sealed.key), P256, false, []);
  const shared = await s.deriveBits({ name: 'ECDH', public: from }, mine, 256);
  const out = await s.decrypt({ name: 'AES-GCM', iv: fromB64u(sealed.iv), additionalData: context(f, sealed.at) }, await aesKey(shared, sealed.key, pair.publicKey, context(f, sealed.at), 'decrypt'), fromB64u(sealed.data));
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(out);
}
