// Node-only half of @agentkubeapp/spec (`@agentkubeapp/spec/node`): Ed25519 public keys as raw base64url (32 bytes in the
// fixed DER prefix), as licences (packages/licence-check) use them. Never imported by the browser bundle (index.ts does
// not re-export it). Policy, recovery-token and runtime-key checks are private (@agentkubeapp/spec-cloud/node).

import { createPublicKey, type KeyObject } from 'node:crypto';

/** The DER prefix that wraps a raw 32-byte Ed25519 public key (SubjectPublicKeyInfo). */
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export function publicKeyFrom(raw: string): KeyObject {
  return createPublicKey({ key: Buffer.concat([SPKI_PREFIX, Buffer.from(raw.trim(), 'base64url')]), format: 'der', type: 'spki' });
}
