// The signed roles policy (capability 4, Policy): the console's Roles and permissions screen and its Roles policy panel.
// The same routes on hosted (accounts keeps the policy) and self-hosted (the runtime, from the repository's files); every
// check and refusal is the server's.
import type { Client } from './client.js';
import * as R from './http/routes.js';

/** GET /api/policy: the policy in force. `statusLabel` / `sourceLabel` are the words the console shows (capability 4). */
export interface PolicyView {
  version: number; issued: string; org: string;
  status: 'ok' | 'default' | 'tampered'; source: 'repo' | 'image' | 'licence';
  statusLabel?: string; sourceLabel?: string;
  alert?: string;
  matrix: { sections: string[]; roles: Array<{ id: string; label: string; description: string; cells: string[] }> };
  rules: string[];
  enforced?: boolean;
  [k: string]: unknown;
}
/** A grants.yaml change made outside AgentKubeApp, waiting for an Owner. */
export interface PendingGrantChange { id: string; scope: 'org' | 'project'; project?: string; file: string; detected: string; source?: string; diff: { added: string[]; removed: string[] }; error?: string; ignored?: string[] }
/** An Owner removal or demotion made during a recovery, waiting 24 hours. */
export interface ScheduledOwnerChange { id: string; due: string; by: string; email?: string; roles?: string[] | null; removes?: string[]; /** What it does, in the server's words (capability 4). */ change?: string; [k: string]: unknown }

/** GET /api/policy (any member). */
export const policyView = (c: Client) => R.policy<PolicyView>(c);
/** POST /api/policy/sync (Owner, Admin): the latest signed policy from AgentKubeApp; offline: 503 `{ error: 'offline' }`. */
export const syncPolicy = (c: Client) => R.syncPolicy<PolicyView>(c);
/** POST /api/policy/import (Owner): the signed roles.md, sent as it is (text/markdown), as the console sends it. */
export const importPolicy = (c: Client, text: string) => R.importPolicy<PolicyView>(c, text);
/** GET /api/policy/pending (Owner, Admin). */
export const pendingGrants = (c: Client) => R.pendingGrants<{ items: PendingGrantChange[] }>(c);
/** POST /api/policy/pending/:id/approve (Owner): applied, the grant rules running against you. */
export const approvePendingGrants = (c: Client, id: string) => R.approvePendingGrants<{ ok: boolean; items: PendingGrantChange[] }>(c, id);
/** POST /api/policy/pending/:id/reject (Owner): the last applied file is written back. */
export const rejectPendingGrants = (c: Client, id: string) => R.rejectPendingGrants<{ ok: boolean; items: PendingGrantChange[] }>(c, id);
/** GET /api/policy/scheduled (Owner, Admin). */
export const scheduledChanges = (c: Client) => R.scheduledChanges<{ items: ScheduledOwnerChange[] }>(c);
/** POST /api/policy/scheduled/:id/cancel (Owner, not the recovering person). */
export const cancelScheduledChange = (c: Client, id: string) => R.cancelScheduledChange<{ ok: boolean }>(c, id);

// Step 3C: break-glass recovery, as the console's client calls it (every check and refusal is the server's).
/** POST /api/policy/recover: a recovery contact's AgentKubeApp-signed token makes them a temporary Owner for team and owner
 *  management until it expires (once per token). */
export const recoverOwner = (c: Client, token: string) => R.recoverOwner<{ ok: boolean; until: string }>(c, token);
/** POST /api/policy/recover/end: end the recovery early (the temporary Owner, or an Owner). */
export const endRecovery = (c: Client) => R.endRecovery<{ ok: boolean }>(c);
/** GET /api/account/orgs/:org/recovery (hosted, Owner only): the organization's 1–2 recovery contacts. */
export const recoveryContacts = (c: Client, org: string) => R.recoveryContacts<{ contacts: string[] }>(c, org);
/** PUT /api/account/orgs/:org/recovery (hosted, Owner only): up to 2 emails; an empty list removes them. */
export const setRecoveryContacts = (c: Client, org: string, contacts: string[]) => R.setRecoveryContacts<{ contacts: string[] }>(c, org, contacts);
