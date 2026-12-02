// Capability 28, Cloud accounts: the records Deploy reads (GET /api/cloud-accounts), for `aka cloud-accounts`. A record says
// which account a Deploy target would use, as someone typed it; nothing here or on the server contacts a cloud.
import type { Client } from './client.js';

export interface CloudAccountInfo {
  id: string; provider: string; account: string; region?: string; status: string; connectedAt?: string; connectedBy?: string; secretRef?: string; [k: string]: unknown;
}
/** GET /api/cloud-accounts: every record. */
export const cloudAccounts = (c: Client) => c.request<{ accounts: CloudAccountInfo[] }>('GET', '/api/cloud-accounts');
