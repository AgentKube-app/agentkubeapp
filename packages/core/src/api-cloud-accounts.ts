// Capability 28, Cloud accounts: the records Deploy reads (GET /api/cloud-accounts), for `aka cloud-accounts`. A record says
// which account a Deploy target would use, as someone typed it; nothing here or on the server contacts a cloud.
import type { Client } from './client.js';
import * as R from './http/routes.js';

export interface CloudAccountInfo {
  id: string; provider: string; account: string; region?: string; status: string; connectedAt?: string; connectedBy?: string; secretRef?: string; [k: string]: unknown;
}
/** GET /api/cloud-accounts: every record. */
export const cloudAccounts = (c: Client) => R.cloudAccounts<{ accounts: CloudAccountInfo[] }>(c);

// Step 3C: add and remove, as the console's client calls them (Deploy write / delete; the server checks the record and
// refuses a credential, the same provider + account + region twice, and an unknown id).
/** What a record says (never a credential: `secretRef` names one, such as ${AZURE_CLIENT_SECRET}). */
export interface CloudAccountInput { provider: string; account: string; region?: string; status?: string; secretRef?: string }
/** POST /api/cloud-accounts: the new record and every record. */
export const addCloudAccount = (c: Client, body: CloudAccountInput) => R.addCloudAccount<{ account: CloudAccountInfo; accounts: CloudAccountInfo[] }>(c, body);
/** DELETE /api/cloud-accounts/:id: every record left. */
export const removeCloudAccount = (c: Client, id: string) => R.removeCloudAccount<{ ok: true; accounts: CloudAccountInfo[] }>(c, id);
