// @agentkubeapp/licence-check: verifies AgentKubeApp licence tokens with the public key only. Signing is AKA's and never
// part of this package. Tokens: `akl1.<payload>.<signature>` (base64url, no padding). The payload is JSON { v: 1, org, iat, exp };
// the signature is Ed25519 over the ASCII of `akl1.<payload>`. The runtime verifies offline with the embedded public
// key (or AGENTKUBEAPP_PUBLIC_KEY). AgentKubeApp verifies the same way before serving a licensed engine bundle. Nothing in a
// token identifies a person; the org id is the tenant identity (`org.id` in runtime.yaml).

import { publicKeyFrom } from '@agentkubeapp/spec/node';
import { verify } from 'node:crypto';

export const TOKEN_PREFIX = 'akl1';
/** Token prefixes from before the renames (Agentfile): still accepted. */
export const LEGACY_TOKEN_PREFIXES = ['afl1'];


/** Public half of the development key pair (AgentKubeApp keeps the private half).
 *  Outside production it is the default. In production (NODE_ENV=production, as the image sets) it is used only when
 *  AGENTKUBEAPP_PUBLIC_KEY=dev says so explicitly (the local compose does); otherwise a real key is required. */
export const DEV_PUBLIC_KEY = 'IZKHJDVeIluQaEJOeRpbUEQ01Mcw8ru9u6EvGJn5eog';
/** The production public key, baked in at release; AgentKubeApp keeps the private half in its secret store. Empty until then: production images need AGENTKUBEAPP_PUBLIC_KEY. */
export const PROD_PUBLIC_KEY = '';

export interface LicenseClaims {
  v: 1;
  /** The tenant: `org.id` in runtime.yaml. */
  org: string;
  /** Issued at and expiry, seconds since the epoch. */
  iat: number;
  exp: number;
  /** The lowest roles policy version this organization may use (step 4S round 2): a floor that wiping the runtime's own
   *  state cannot lower. Absent on older licences. */
  policyMin?: number;
  /** The organization's Owners when it was issued: before any grants apply, only they act on a runtime (bootstrap).
   *  Emails, lowercased; absent on older licences. */
  owners?: string[];
  /** Break-glass recovery contacts an Owner set, 1–2 emails: the only people a recovery token may be issued to. */
  recovery?: string[];
  /** Round 4: the runtime this licence is for (AgentKubeApp binds a licence to one runtime id), its serial, and whether it
   *  is an offline (air-gapped) licence. A runtime refuses a licence for another runtime id. */
  rt?: string;
  serial?: string;
  offline?: boolean;
}

export type LicenseError = 'missing' | 'malformed' | 'bad signature' | 'expired' | 'not yet valid' | 'no public key';
export type LicenseResult = { ok: true; claims: LicenseClaims } | { ok: false; error: LicenseError; claims?: LicenseClaims };

const fromB64u = (s: string): Buffer => Buffer.from(s, 'base64url');

/** Public keys: one implementation, shared with the signed roles policy's verification (@agentkubeapp/spec/node, ). */
export { publicKeyFrom };



/** The public key the runtime verifies with. AGENTKUBEAPP_PUBLIC_KEY wins (`dev` selects the development key by name);
 *  else the baked production key in production, the development key elsewhere; '' when production has no key at all. */
export function configuredPublicKey(env: NodeJS.ProcessEnv = process.env): string {
  const set = (env.AGENTKUBEAPP_PUBLIC_KEY ?? '').trim();
  if (set === 'dev') return DEV_PUBLIC_KEY;
  if (set) return set;
  return env.NODE_ENV === 'production' ? PROD_PUBLIC_KEY : DEV_PUBLIC_KEY;
}


/** Decode without verifying (for messages and logs). */
export function decodeLicense(token: string): LicenseClaims | null {
  const parts = (token ?? '').trim().split('.');
  if (parts.length !== 3 || (parts[0] !== TOKEN_PREFIX && !LEGACY_TOKEN_PREFIXES.includes(parts[0]))) return null;
  try {
    const c = JSON.parse(fromB64u(parts[1]).toString('utf8')) as Partial<LicenseClaims>;
    if (c.v !== 1 || typeof c.org !== 'string' || typeof c.iat !== 'number' || typeof c.exp !== 'number') return null;
    return c as LicenseClaims;
  } catch { return null; }
}

export function verifyLicense(token: string | undefined, publicKey: string = configuredPublicKey(), now = Date.now()): LicenseResult {
  const t = (token ?? '').trim();
  if (!t) return { ok: false, error: 'missing' };
  const claims = decodeLicense(t);
  if (!claims) return { ok: false, error: 'malformed' };
  if (!publicKey) return { ok: false, error: 'no public key', claims };
  const [p, payload, sig] = t.split('.');
  let good = false;
  try { good = verify(null, Buffer.from(`${p}.${payload}`, 'ascii'), publicKeyFrom(publicKey), fromB64u(sig)); } catch { good = false; }
  if (!good) return { ok: false, error: 'bad signature', claims };
  const sec = Math.floor(now / 1000);
  if (claims.exp <= sec) return { ok: false, error: 'expired', claims };
  if (claims.iat > sec + 300) return { ok: false, error: 'not yet valid', claims };
  return { ok: true, claims };
}

/** Round 4: a check-in reply signed by AgentKubeApp (`akck1.<reply>` with its licence key). null: unsigned or forged. */
export function verifyCheckinReply<T extends object = Record<string, unknown>>(body: unknown, publicKey: string = configuredPublicKey()): T | null {
  const b = body as { reply?: unknown; sig?: unknown } | null;
  if (!b || typeof b.reply !== 'string' || typeof b.sig !== 'string' || !publicKey) return null;
  try {
    if (!verify(null, Buffer.from(`akck1.${b.reply}`, 'ascii'), publicKeyFrom(publicKey), Buffer.from(b.sig, 'base64url'))) return null;
    const p = JSON.parse(Buffer.from(b.reply, 'base64url').toString('utf8')) as T;
    return p && typeof p === 'object' ? p : null;
  } catch { return null; }
}
