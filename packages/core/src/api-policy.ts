// The signed roles policy (capability 4, Policy): the console's Roles and permissions screen and its Roles policy panel.
// The same routes on hosted (accounts keeps the policy) and self-hosted (the runtime, from the repository's files); every
// check and refusal is the server's.
import type { Client } from './client.js';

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

const enc = encodeURIComponent;
/** GET /api/policy (any member). */
export const policyView = (c: Client) => c.request<PolicyView>('GET', '/api/policy');
/** POST /api/policy/sync (Owner, Admin): the latest signed policy from AgentKubeApp; offline: 503 `{ error: 'offline' }`. */
export const syncPolicy = (c: Client) => c.request<PolicyView>('POST', '/api/policy/sync');
/** POST /api/policy/import (Owner): the signed roles.md, sent as it is (text/markdown), as the console sends it. */
export const importPolicy = (c: Client, text: string) => c.requestText<PolicyView>('POST', '/api/policy/import', text, 'text/markdown');
/** GET /api/policy/pending (Owner, Admin). */
export const pendingGrants = (c: Client) => c.request<{ items: PendingGrantChange[] }>('GET', '/api/policy/pending');
/** POST /api/policy/pending/:id/approve (Owner): applied, the grant rules running against you. */
export const approvePendingGrants = (c: Client, id: string) => c.request<{ ok: boolean; items: PendingGrantChange[] }>('POST', `/api/policy/pending/${enc(id)}/approve`);
/** POST /api/policy/pending/:id/reject (Owner): the last applied file is written back. */
export const rejectPendingGrants = (c: Client, id: string) => c.request<{ ok: boolean; items: PendingGrantChange[] }>('POST', `/api/policy/pending/${enc(id)}/reject`);
/** GET /api/policy/scheduled (Owner, Admin). */
export const scheduledChanges = (c: Client) => c.request<{ items: ScheduledOwnerChange[] }>('GET', '/api/policy/scheduled');
/** POST /api/policy/scheduled/:id/cancel (Owner, not the recovering person). */
export const cancelScheduledChange = (c: Client, id: string) => c.request<{ ok: boolean }>('POST', `/api/policy/scheduled/${enc(id)}/cancel`);
