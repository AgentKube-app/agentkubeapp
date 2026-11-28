// Who am I, the organization's members and API keys (api-operations.md §1, §2). Functions that take the client.
import type { Client } from './client.js';

export interface Me {
  user?: { email?: string; org?: string; role?: string; labels?: string[]; [k: string]: unknown };
  access?: { project?: string; labels?: string[]; [k: string]: unknown };
  [k: string]: unknown;
}
export interface OrgMember { email: string; role: string; roles?: string[]; labels?: string[]; added?: string; name?: string | null; [k: string]: unknown }
export interface OrgInvite { email: string; role: string; by?: string; at?: string; [k: string]: unknown }
export interface ApiKeyInfo { key: string; label?: string; scopes?: string[]; agents?: string[]; created?: string; [k: string]: unknown }

/** GET /api/auth/me: the signed-in person, their role and permissions. */
export const whoAmI = (c: Client) => c.request<Me>('GET', '/api/auth/me');
/** GET /api/org/members: members and open invitations. */
export const orgMembers = (c: Client) => c.request<{ members?: OrgMember[]; invites?: OrgInvite[] }>('GET', '/api/org/members');
/** POST /api/org/members: invite someone with a role. */
export const inviteMember = (c: Client, email: string, role: string) => c.request<{ ok: boolean }>('POST', '/api/org/members', { email, role });
/** GET /api/access: the organization's access settings, with its API keys. */
export const accessView = (c: Client) => c.request<{ keys?: ApiKeyInfo[]; [k: string]: unknown }>('GET', '/api/access');
