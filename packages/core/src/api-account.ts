// Who am I, the organization's members, groups and roles, and API keys (api-operations.md §1, §2). Functions that take the
// client. Organization and members (capability 3): the one route shape `/api/org/…`, the same on hosted and self-hosted.
import type { Client } from './client.js';

export interface Me {
  user?: { email?: string; org?: string; role?: string; labels?: string[]; [k: string]: unknown };
  access?: { project?: string; labels?: string[]; [k: string]: unknown };
  /** Access (capability 2): what the signed-in person can do, as the server works it out; `labels` are their roles'. */
  can?: { labels?: string[]; [k: string]: unknown };
  [k: string]: unknown;
}
/** A group's roles that reach a person (the server's answer). */
export interface ViaGroup { id: string; group: string; roles: string[]; labels: string[] }
/** A member; capability 3 adds, for the project the call names, their own roles there, the roles they hold there themselves
 *  (`direct`, labels `directLabels`) and the roles their groups give them (`viaGroups`). */
export interface OrgMember { email: string; role: string; roles?: string[]; labels?: string[]; added?: string; name?: string | null; projectRoles?: string[]; direct?: string[]; directLabels?: string[]; viaGroups?: ViaGroup[]; [k: string]: unknown }
export interface OrgInvite { email: string; role: string; roles?: string[]; labels?: string[]; by?: string; at?: string; [k: string]: unknown }
/** One row of Role assignments, merged by the server. */
export interface RoleAssignment { type: 'group' | 'person'; id: string; orgRoles: string[]; orgLabels: string[]; projectRoles: string[]; projectLabels: string[]; roles: string[]; labels: string[] }
export interface OrgMembers { members?: OrgMember[]; invites?: OrgInvite[]; project?: string; assignments?: RoleAssignment[]; roleChoices?: Array<{ id: string; label: string }> }
export interface OrgGroup { id: string; name: string; source?: string; externalId?: string | null; members: string[]; roles: string[]; labels?: string[]; [k: string]: unknown }
/** The roles table (GET /api/access/roles-table): the sections and every role's cells in that order. */
export interface RolesTableView { sections: string[]; roles: Array<{ id: string; label: string; description: string; cells: string[] }> }
export interface ApiKeyInfo { key: string; label?: string; scopes?: string[]; agents?: string[]; created?: string; [k: string]: unknown }

/** GET /api/auth/me: the signed-in person, their role and permissions. */
export const whoAmI = (c: Client) => c.request<Me>('GET', '/api/auth/me');
const member = (email: string) => `/api/org/members/${encodeURIComponent(email)}`;
const group = (id: string) => `/api/org/groups/${encodeURIComponent(id)}`;
/** GET /api/org/members: members and open invitations, with the server's team answers for the client's project. */
export const orgMembers = (c: Client) => c.request<OrgMembers>('GET', '/api/org/members');
/** POST /api/org/members: invite someone with a role. */
export const inviteMember = (c: Client, email: string, role: string) => c.request<{ ok: boolean }>('POST', '/api/org/members', { email, role });
/** DELETE /api/org/members/:email: remove a member, or withdraw an invitation. */
export const removeMember = (c: Client, email: string) => c.request<{ ok: boolean; removed?: string }>('DELETE', member(email));
/** PATCH /api/org/members/:email { roles }: a member's (or an invitation's) organization roles, as the console's Edit roles. */
export const setMemberRoles = (c: Client, email: string, roles: string[]) => c.request<{ ok: boolean; member?: OrgMember; invite?: OrgInvite }>('PATCH', member(email), { roles });
/** GET /api/org/groups: the organization's groups. */
export const orgGroups = (c: Client) => c.request<{ groups?: OrgGroup[] }>('GET', '/api/org/groups');
/** GET /api/org/groups/:id: one group. */
export const orgGroup = (c: Client, id: string) => c.request<{ group: OrgGroup }>('GET', group(id));
/** POST /api/org/groups: a local group with members and default roles, as the console's New group. */
export const createGroup = (c: Client, body: { name: string; members: string[]; roles: string[] }) => c.request<{ ok: boolean; group: OrgGroup }>('POST', '/api/org/groups', { name: body.name, source: 'local', members: body.members, roles: body.roles });
/** PATCH /api/org/groups/:id: change a group (its members, here). */
export const updateGroup = (c: Client, id: string, patch: { name?: string; members?: string[]; roles?: string[] }) => c.request<{ ok: boolean; group: OrgGroup }>('PATCH', group(id), patch);
/** DELETE /api/org/groups/:id. */
export const deleteGroup = (c: Client, id: string) => c.request<{ ok: boolean }>('DELETE', group(id));
/** GET /api/access/roles-table: what every role can do. */
export const rolesTable = (c: Client) => c.request<RolesTableView>('GET', '/api/access/roles-table');
/** GET /api/access: the organization's access settings, with its API keys. */
export const accessView = (c: Client) => c.request<{ keys?: ApiKeyInfo[]; [k: string]: unknown }>('GET', '/api/access');
