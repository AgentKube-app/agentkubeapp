// Node-only half of @agentkubeapp/spec (`@agentkubeapp/spec/node`): checking the roles policy's signature. Public code:
// it can only verify. Signing (and private keys) live in AgentKube.app's private service (policy-sign.ts, policy-cli.ts), next to
// licence signing. The same raw-key approach as the licence (`akl1`, packages/gateway/src/license): 32-byte keys as
// base64url in the fixed DER prefix. Never imported by the browser bundle (index.ts does not re-export it).

import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto';
import { canonicalSignature, parseRolesMd, policySigningPayload, tooLarge, MAX_POLICY_BYTES, type RolesPolicy } from './policy.js';
import { DEFAULT_ROLES_MD } from './policy-default.js';

/** The DER prefix that wraps a raw 32-byte Ed25519 public key (SubjectPublicKeyInfo). */
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export function publicKeyFrom(raw: string): KeyObject {
  return createPublicKey({ key: Buffer.concat([SPKI_PREFIX, Buffer.from(raw.trim(), 'base64url')]), format: 'der', type: 'spki' });
}
// ---- the roles policy's keys ------------------------------------------------------------------------------------------

/** Public half of the development and test policy key (Step 4S). Its private half lives only in git-ignored .env files
 *  (AGENTKUBEAPP_POLICY_SIGNING_KEY); the compiled-in default (policy-default.ts) is signed with it. */
export const POLICY_DEV_PUBLIC_KEY = 'utYRleqbEdeSXN70SK6UatwmCHZ00gVS_tYZJSAHDL0';
/** The production policy key, baked in once the founder runs the runbook AgentKube.app's private service. Empty until
 *  then: production runtimes need AGENTKUBEAPP_POLICY_PUBLIC_KEY, else only the compiled-in default applies. */
export const POLICY_PROD_PUBLIC_KEY = '';

/** The key policies are checked with: AGENTKUBEAPP_POLICY_PUBLIC_KEY (`dev` names the development key), else the baked
 *  production key in production and the development key elsewhere; '' when production has none. */
export function configuredPolicyKey(env: NodeJS.ProcessEnv = process.env): string {
  const set = (env.AGENTKUBEAPP_POLICY_PUBLIC_KEY ?? '').trim();
  if (set === 'dev') return POLICY_DEV_PUBLIC_KEY;
  if (set) return set;
  return env.NODE_ENV === 'production' ? POLICY_PROD_PUBLIC_KEY : POLICY_DEV_PUBLIC_KEY;
}

// ---- checking ---------------------------------------------------------------------------------------------------------

export type PolicyRefusal = 'missing' | 'malformed' | 'unsigned' | 'bad signature' | 'no public key' | 'wrong org' | 'lower version';
export type PolicyCheck = { ok: true; policy: RolesPolicy } | { ok: false; reason: PolicyRefusal; message: string; policy?: RolesPolicy };

/** Results by content and key (round 2): a file is parsed and verified once, however often it is reported. */
const verified = new Map<string, PolicyCheck>();
/** Parse and verify the signature (no org or version rules). */
export function verifyRolesMd(text: string | null | undefined, publicKey: string = configuredPolicyKey()): PolicyCheck {
  if (text === null || text === undefined || !String(text).trim()) return { ok: false, reason: 'missing', message: 'roles.md is missing' };
  if (tooLarge(String(text))) return { ok: false, reason: 'malformed', message: `roles.md is larger than ${MAX_POLICY_BYTES / 1024} KB` };
  const key = `${publicKey}|${createHash('sha256').update(String(text)).digest('hex')}`;
  const hit = verified.get(key);
  if (hit) return hit;
  const out = verifyUncached(String(text), publicKey);
  if (verified.size >= 500) verified.delete(verified.keys().next().value as string);
  verified.set(key, out);
  return out;
}
function verifyUncached(text: string, publicKey: string): PolicyCheck {
  const p = parseRolesMd(text);
  if (!p.ok) return { ok: false, reason: /^unsigned/.test(p.error) ? 'unsigned' : 'malformed', message: `roles.md ${p.error}` };
  if (!publicKey) return { ok: false, reason: 'no public key', message: 'this runtime has no policy public key (AGENTKUBEAPP_POLICY_PUBLIC_KEY)', policy: p.policy };
  let good = false;
  try {
    good = verify(null, Buffer.from(policySigningPayload(p.policy, p.policy.body), 'utf8'), publicKeyFrom(publicKey), Buffer.from(p.policy.signature, 'base64url'));
  } catch { good = false; }
  if (!good) return { ok: false, reason: 'bad signature', message: 'roles.md is not signed by AgentKubeApp (the signature does not match its content)', policy: p.policy };
  return { ok: true, policy: p.policy };
}

/**
 * Whether a policy may replace the one in force: signed by AgentKubeApp, bound to this organization (or `*`), and not
 * older. `current` is the version in force; the same version is accepted only for the very same signed content.
 */
export function checkPolicy(text: string | null | undefined, o: { org?: string | null; current?: Pick<RolesPolicy, 'version' | 'signature'> & { org?: string } | null; publicKey?: string; /** Never below this version (round 2: max of the stored floor, the licence's and the image default's). */ floor?: number }): PolicyCheck {
  const v = verifyRolesMd(text, o.publicKey ?? configuredPolicyKey());
  if (!v.ok) return v;
  const p = v.policy;
  if (p.org !== '*' && (!o.org || p.org !== o.org)) return { ok: false, reason: 'wrong org', message: `roles.md is signed for organization "${p.org}", not ${o.org ? `"${o.org}"` : 'this runtime (no organization id)'}`, policy: p };
  // once the organization's own policy is in force, AgentKubeApp's defaults (*) no longer apply to it, whatever their
  // version; AgentKubeApp re-signs the organization's file when a default change must reach it.
  if (p.org === '*' && o.current?.org && o.current.org !== '*') return { ok: false, reason: 'wrong org', message: `roles.md is AgentKubeApp's default (*), but this organization's own policy (version ${o.current.version}) is in force; defaults no longer apply to it`, policy: p };
  if (o.floor !== undefined && p.version < o.floor) return { ok: false, reason: 'lower version', message: `roles.md version ${p.version} is below version ${o.floor}, the lowest this organization may use`, policy: p };
  if (o.current && (p.version < o.current.version || (p.version === o.current.version && canonicalSignature(p.signature) !== canonicalSignature(o.current.signature)))) {
    return { ok: false, reason: 'lower version', message: `roles.md version ${p.version} is not newer than version ${o.current.version} in force`, policy: p };
  }
  return { ok: true, policy: p };
}

/** The compiled-in default, parsed, and whether it verifies under `publicKey` (it is trusted as part of the image either
 *  way; a production key that does not verify it means the image was built before the founder re-signed it). */
export function imageDefault(publicKey: string = configuredPolicyKey()): { text: string; policy: RolesPolicy; verified: boolean } {
  const v = verifyRolesMd(DEFAULT_ROLES_MD, publicKey);
  const p = parseRolesMd(DEFAULT_ROLES_MD);
  if (!p.ok) throw new Error(`the compiled-in roles policy does not parse: ${p.error}`);
  return { text: DEFAULT_ROLES_MD, policy: p.policy, verified: v.ok };
}

// ---- break-glass recovery tokens -------------------------------------------------------------------------------
// `akr1.<payload>.<signature>` (base64url): payload JSON { v: 1, org, email, iat, exp, nonce }; Ed25519 by AgentKubeApp's
// policy key over the ASCII of `akr1.<payload>` (its prefix keeps it apart from licences and policies). Issued by
// AgentKubeApp staff AgentKube.app's private service to a recovery contact named in the organization's licence; valid at most 24 hours.
export const RECOVERY_PREFIX = 'akr1';
export const RECOVERY_MAX_SECONDS = 24 * 3600;
export interface RecoveryClaims { v: 1; org: string; email: string; iat: number; exp: number; nonce: string; /** Round 4: an offline allowance, bound to one offline licence serial. */ serial?: string }
export type RecoveryCheck = { ok: true; claims: RecoveryClaims } | { ok: false; reason: 'malformed' | 'bad signature' | 'expired' | 'not yet valid' | 'too long-lived' | 'no public key' };
/** Check a recovery token's signature and times (offline). Org, person, contact list and nonce are the caller's checks. */
export function verifyRecoveryToken(token: string | null | undefined, publicKey: string = configuredPolicyKey(), now = Date.now()): RecoveryCheck {
  const parts = String(token ?? '').trim().split('.');
  if (parts.length !== 3 || parts[0] !== RECOVERY_PREFIX || parts[1].length > 2000) return { ok: false, reason: 'malformed' };
  let c: RecoveryClaims;
  try { c = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as RecoveryClaims; } catch { return { ok: false, reason: 'malformed' }; }
  if (!c || c.v !== 1 || typeof c.org !== 'string' || typeof c.email !== 'string' || typeof c.iat !== 'number' || typeof c.exp !== 'number' || typeof c.nonce !== 'string' || !/^[A-Za-z0-9_-]{12,64}$/.test(c.nonce) || (c.serial !== undefined && typeof c.serial !== 'string')) return { ok: false, reason: 'malformed' };
  if (!publicKey) return { ok: false, reason: 'no public key' };
  let good = false;
  try { good = verify(null, Buffer.from(`${parts[0]}.${parts[1]}`, 'ascii'), publicKeyFrom(publicKey), Buffer.from(parts[2], 'base64url')); } catch { good = false; }
  if (!good) return { ok: false, reason: 'bad signature' };
  const sec = Math.floor(now / 1000);
  // An offline allowance (bound to an offline licence serial) lasts as long as that licence: 30 days at most (round 5).
  if (c.exp - c.iat > (c.serial ? OFFLINE_MAX_DAYS * 86400 : RECOVERY_MAX_SECONDS)) return { ok: false, reason: 'too long-lived' };
  if (c.iat > sec + 300) return { ok: false, reason: 'not yet valid' };
  if (c.exp <= sec) return { ok: false, reason: 'expired' };
  return { ok: true, claims: { ...c, email: c.email.toLowerCase() } };
}
/** Round 5: offline licences and offline recovery allowances are short. */
export const OFFLINE_MAX_DAYS = 30;

// ---- runtime identity (round 5, ) ---------------------------------------------------------------------------------
// A self-hosted runtime is an Ed25519 keypair. Its id is derived from its public key, so an id names exactly one key; its
// public half and id sit in the repository (.agentkubeapp/runtime.json), its private half in the operator's secret store.
// Every request a runtime makes to AgentKubeApp as itself (check-in, activation, licence exchange, proxied calls) is signed
// with that key under a domain string, and AgentKubeApp checks it against the key it bound at activation.

/** The runtime id of a raw (base64url) Ed25519 public key: `rt_` and the first 16 hex characters of its SHA-256. */
export function runtimeIdOfKey(publicKey: unknown): string | null {
  if (typeof publicKey !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(publicKey)) return null;
  const raw = Buffer.from(publicKey, 'base64url');
  if (raw.length !== 32 || raw.toString('base64url') !== publicKey) return null;
  return `rt_${createHash('sha256').update(raw).digest('hex').slice(0, 16)}`;
}
export const RUNTIME_ID = /^rt_[a-z0-9]{16}$/;
/** Round 6: the key's fingerprint the Owner confirms at activation: the SHA-256 of the raw key, first 16 bytes, in 8 groups
 *  of 4 hex digits (the runtime id is its first 16 hex digits). */
export function keyFingerprint(publicKey: unknown): string | null {
  if (!runtimeIdOfKey(publicKey)) return null;
  const h = createHash('sha256').update(Buffer.from(publicKey as string, 'base64url')).digest('hex').slice(0, 32);
  return h.match(/.{4}/g)!.join(':');
}
/** The signing domains (one per kind of request, so a signature for one is never good for another). */
export const RUNTIME_DOMAINS = { checkin: 'akrt1.checkin', activation: 'akrt1.activation', exchange: 'akrt1.exchange', request: 'akrt1.request' } as const;
export type RuntimeDomain = keyof typeof RUNTIME_DOMAINS;

/** True when `sig` (base64url) is the runtime key's signature of `<domain>.<payload>`. */
export function verifyRuntimeSignature(publicKey: string, domain: RuntimeDomain, payload: string, sig: string): boolean {
  if (!runtimeIdOfKey(publicKey) || typeof payload !== 'string' || typeof sig !== 'string' || !sig) return false;
  try { return verify(null, Buffer.from(`${RUNTIME_DOMAINS[domain]}.${payload}`, 'utf8'), publicKeyFrom(publicKey), Buffer.from(sig, 'base64url')); } catch { return false; }
}

/**
 * A signed runtime message `{ payload, proof }`: payload is base64url JSON whose `runtime` names `{ id, publicKey }`, proof
 * the runtime key's signature of it. Returns the decoded payload when the id is the key's and the signature holds, else null.
 */
export function openRuntimeMessage<T extends object = Record<string, unknown>>(body: unknown, domain: RuntimeDomain): (T & { runtime: { id: string; publicKey: string } & Record<string, unknown> }) | null {
  const b = body as { payload?: unknown; proof?: unknown } | null;
  if (!b || typeof b.payload !== 'string' || typeof b.proof !== 'string' || b.payload.length > 64 * 1024) return null;
  let p: { runtime?: { id?: unknown; publicKey?: unknown } };
  try { p = JSON.parse(Buffer.from(b.payload, 'base64url').toString('utf8')) as typeof p; } catch { return null; }
  const id = p?.runtime?.id; const key = p?.runtime?.publicKey;
  if (typeof id !== 'string' || typeof key !== 'string' || runtimeIdOfKey(key) !== id) return null;
  if (!verifyRuntimeSignature(key, domain, b.payload, b.proof)) return null;
  return p as T & { runtime: { id: string; publicKey: string } & Record<string, unknown> };
}

/** The proof header on a request a runtime makes as itself (x-agentkubeapp-runtime): `<id>.<unix seconds>.<signature>` over
 *  `<METHOD> <path> <seconds> <sha256 of the body>`. AgentKubeApp checks it against the bound key, within 5 minutes. */
export function runtimeRequestPayload(method: string, pathname: string, seconds: number, body: string): string {
  return `${method.toUpperCase()} ${pathname} ${seconds} ${createHash('sha256').update(body ?? '').digest('base64url')}`;
}
/** The runtime id when the header is that key's signature of this request within 5 minutes, else null. */
export function verifyRuntimeRequest(header: string | undefined, publicKey: string, method: string, pathname: string, body: string, now = Date.now()): string | null {
  const m = /^(rt_[a-z0-9]{16})\.(\d{9,12})\.([A-Za-z0-9_-]{40,120})$/.exec((header ?? '').trim());
  if (!m || runtimeIdOfKey(publicKey) !== m[1]) return null;
  const s = Number(m[2]);
  if (Math.abs(s * 1000 - now) > 5 * 60_000) return null;
  return verifyRuntimeSignature(publicKey, 'request', runtimeRequestPayload(method, pathname, s, body), m[3]) ? m[1] : null;
}
