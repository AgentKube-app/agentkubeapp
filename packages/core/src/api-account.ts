// Who am I, the organization's members, groups and roles, and API keys (api-operations.md §1, §2). Functions that take the
// client. Organization and members (capability 3): the console's account routes `/api/account/orgs/<org>/…`, falling back
// to the one route shape `/api/org/…` (the same on hosted and self-hosted) when the runtime has no account API.
import { ApiError, type Client } from './client.js';
import * as R from './http/routes.js';
import type { AiAppsChanged, AiAppsView, ConnectedAppRevoked, ConnectedAppsView, SsoGroupSearch, SsoGroups, SsoInput, SsoTest, SsoView, TrustedAppsView } from './http/index.js';
import type { AccessCheckMinutes, EnvironmentScope, MemberRolesBody, ProjectRoleBody } from '@agentkubeapp/spec'; // R6: environment-scoped grants; TP15: project roles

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
export interface OrgMember { email: string; role: string; roles?: string[]; labels?: string[]; added?: string; name?: string | null; /** The account API's seat licence (null when not set) and the groups the member is in (ids). */ licence?: string | null; groups?: string[]; projectRoles?: string[]; direct?: string[]; directLabels?: string[]; viaGroups?: ViaGroup[]; [k: string]: unknown }
export interface OrgInvite { email: string; role: string; roles?: string[]; labels?: string[]; by?: string; at?: string; [k: string]: unknown }
/** One row of Role assignments, merged by the server. */
export interface RoleAssignment { type: 'group' | 'person'; id: string; orgRoles: string[]; orgLabels: string[]; projectRoles: string[]; projectLabels: string[]; roles: string[]; labels: string[] }
export interface OrgMembers { members?: OrgMember[]; invites?: OrgInvite[]; project?: string; assignments?: RoleAssignment[]; roleChoices?: Array<{ id: string; label: string }> }
export interface OrgGroup { id: string; name: string; source?: string; externalId?: string | null; /** TP15: the directory group it is linked to (`entra:<id>`); null: typed members. */ membersFrom?: string | null; members: string[]; roles: string[]; labels?: string[]; /** The account API's dates and who changed it last. */ created?: string; updated?: string; by?: string; [k: string]: unknown }
/** The roles table (GET /api/access/roles-table): the sections and every role's cells in that order. */
export interface RolesTableView { sections: string[]; roles: Array<{ id: string; label: string; description: string; cells: string[] }> }
/** A key as the server lists it (S2-63): its id, the masked `ak_…abcd`, and the value only for a widget-only key; a new
 *  key's value is in the create answer once (`key`, `new_keys`). */
export interface ApiKeyInfo { id?: string; masked?: string; key?: string; label?: string; scopes?: string[]; agents?: string[]; created?: string; /** N1: it may sign people in to the builder. */ builder_signin?: boolean; [k: string]: unknown }

/** GET /api/auth/me: the signed-in person, their role and permissions. */
export const whoAmI = (c: Client) => R.authMe<Me>(c);
/** Members and groups as the console calls them: the organization's account route (`/api/account/orgs/<org>/…`; `org`
 *  given, else the client's) first; today's `/api/org/…` when no organization is known, or when the runtime has no account
 *  API (a self-hosted gateway: the account route answers 404, 405 or 501). Any other answer (a refusal) is the server's. */
async function orgCall<T>(c: Client, call: (prefix: string) => Promise<T>, org = c.org): Promise<T> {
  if (org) {
    try { return await call(R.accountPath(org, '')); }
    catch (e) { if (!(e instanceof ApiError) || ![404, 405, 501].includes(e.status)) throw e; }
  }
  return call(R.ORG_PATH);
}
/** GET /api/account/orgs/:org/members (else /api/org/members): members and open invitations, with the server's team answers for the client's project. */
export const orgMembers = (c: Client, org?: string) => orgCall(c, (prefix) => R.orgMembers<OrgMembers>(c, prefix), org);
/** POST /api/account/orgs/:org/members (else /api/org/members): invite someone with a role. */
export const inviteMember = (c: Client, email: string, role: string, org?: string) => orgCall(c, (prefix) => R.inviteOrgMember<{ ok: boolean; emailed?: boolean; email?: string; role?: string; roles?: string[] }>(c, prefix, { email, role }), org);
/** Invite a list (parseInviteList's rows), one by one; each row's answer, the server's message when refused. */
export async function inviteMembers(c: Client, rows: Array<{ email: string; role: string }>, org?: string): Promise<Array<{ email: string; role: string; ok: boolean; emailed?: boolean; error?: string }>> {
  const out: Array<{ email: string; role: string; ok: boolean; emailed?: boolean; error?: string }> = [];
  for (const r of rows) {
    try { const a = await inviteMember(c, r.email, r.role, org); out.push({ ...r, ok: true, ...(a?.emailed !== undefined ? { emailed: a.emailed } : {}) }); }
    catch (e) { out.push({ ...r, ok: false, error: e instanceof Error ? e.message : String(e) }); }
  }
  return out;
}
/** DELETE /api/account/orgs/:org/members/:email (else /api/org/members/:email): remove a member, or withdraw an invitation. */
export const removeMember = (c: Client, email: string, org?: string) => orgCall(c, (prefix) => R.removeOrgMember<{ ok: boolean; removed?: string }>(c, prefix, email), org);
/** PATCH /api/account/orgs/:org/members/:email { roles } (else /api/org/members/:email): a member's (or an invitation's) organization roles, as the console's Edit roles. */
export const setMemberRoles = (c: Client, email: string, roles: string[], o?: string | (EnvironmentScope & { org?: string })) => {
  // R6: `{ environments }` scopes the roles to those environments (empty: all; absent: as they are); a string is the org (as before)
  const scope = typeof o === 'object' && o ? o : {};
  const body: MemberRolesBody = { roles, ...(scope.environments ? { environments: scope.environments } : {}) };
  return orgCall(c, (prefix) => R.updateOrgMember<{ ok: boolean; member?: OrgMember; invite?: OrgInvite }>(c, prefix, email, body), typeof o === 'string' ? o : scope.org);
};
/** GET /api/account/orgs/:org/groups (else /api/org/groups): the organization's groups. */
export const orgGroups = (c: Client, org?: string) => orgCall(c, (prefix) => R.orgGroups<{ groups?: OrgGroup[] }>(c, prefix), org);
/** GET /api/account/orgs/:org/groups/:id (else /api/org/groups/:id): one group. */
export const orgGroup = (c: Client, id: string, org?: string) => orgCall(c, (prefix) => R.orgGroup<{ group: OrgGroup }>(c, prefix, id), org);
/** POST /api/account/orgs/:org/groups (else /api/org/groups): a local group with members and default roles, as the console's New group.
 *  R6: `environments`: where its roles apply (empty = all). TP15: `membersFrom: 'entra:<id>'` (an Owner-allowed directory
 *  group) links it instead: its members come from the directory (synced every 15 minutes and at each sign-in) and are read
 *  only; `members` is then left out. */
export const createGroup = (c: Client, body: { name: string; members?: string[]; roles?: string[]; membersFrom?: string } & EnvironmentScope, org?: string) => orgCall(c, (prefix) => R.createOrgGroup<{ ok: boolean; group: OrgGroup; sync?: LinkedGroupSync | { error: string } }>(c, prefix, {
  name: body.name, ...(body.membersFrom ? { membersFrom: body.membersFrom } : { source: 'local', members: body.members ?? [] }), roles: body.roles ?? [], ...(body.environments ? { environments: body.environments } : {}),
}), org);
/** TP15: one linked group's sync (the server's answer). */
export interface LinkedGroupSync { id: string; name: string; membersFrom: string; added: string[]; removed: string[]; members?: number; error?: string }
/** PATCH /api/account/orgs/:org/groups/:id { membersFrom } (else /api/org/groups/:id): link a group to an allowed directory
 *  group (`entra:<id>`; its members are then synced and read only), or unlink it (`null`: the members stay, typed). */
export const linkGroup = (c: Client, id: string, membersFrom: string | null, org?: string) => orgCall(c, (prefix) => R.updateOrgGroup<{ ok: boolean; group: OrgGroup; sync?: LinkedGroupSync | { error: string } }>(c, prefix, id, { membersFrom }), org);
/** POST /api/account/orgs/:org/groups/sync { id? } (else /api/org/groups/sync): the linked groups (or one) take their directory group's members now; each change audited. */
export const syncGroups = (c: Client, id?: string, org?: string) => orgCall(c, (prefix) => R.syncOrgGroups<{ groups: LinkedGroupSync[]; changed: number; synced: string }>(c, prefix, id), org);
/** A project role as the server lists it: a person (email) or an organization group (id). */
export interface ProjectRoleRow { project: string; subjectType: 'person' | 'group'; subject: string; role?: string; roles: string[]; labels?: string[]; environments?: string[]; added?: string; by?: string; [k: string]: unknown }
/** GET /api/account/orgs/:org/projects/:project/roles (else /api/org/projects/:project/roles): who holds roles on a project. */
export const projectRoles = (c: Client, project: string, org?: string) => orgCall(c, (prefix) => R.projectRoles<{ project: string; roles: ProjectRoleRow[] }>(c, prefix, project), org);
/** PUT /api/account/orgs/:org/projects/:project/roles (else /api/org/projects/:project/roles): give a person or a group roles
 *  on one project. TP15: a group `subject` may be `entra:<id>`: the group linked to that directory group (made when none is). */
export const setProjectRole = (c: Client, project: string, body: ProjectRoleBody, org?: string) => orgCall(c, (prefix) => R.setProjectRole<{ ok: boolean; role: ProjectRoleRow }>(c, prefix, project, body), org);
/** DELETE /api/account/orgs/:org/projects/:project/roles/:type/:subject (else /api/org/…): take a person's or a group's roles on a project away (`entra:<id>`: its linked group). */
export const removeProjectRole = (c: Client, project: string, subjectType: 'person' | 'group', subject: string, org?: string) => orgCall(c, (prefix) => R.removeProjectRole<{ ok: boolean }>(c, prefix, project, subjectType, subject), org);
/** PATCH /api/account/orgs/:org/groups/:id (else /api/org/groups/:id): change a group (its members, roles, or (R6) the
 *  environments its roles apply in: empty = all). */
export const updateGroup = (c: Client, id: string, patch: { name?: string; members?: string[]; roles?: string[] } & EnvironmentScope, org?: string) => orgCall(c, (prefix) => R.updateOrgGroup<{ ok: boolean; group: OrgGroup }>(c, prefix, id, patch), org);
/** DELETE /api/account/orgs/:org/groups/:id (else /api/org/groups/:id). */
export const deleteGroup = (c: Client, id: string, org?: string) => orgCall(c, (prefix) => R.deleteOrgGroup<{ ok: boolean }>(c, prefix, id), org);
// ---- G3: single sign-on (an OIDC identity provider per organization; Entra ID is one preset). The client secret is write-only. ----
// SsoView, SsoInput, SsoTest, SsoGroups and SsoGroupSearch are the shared API layer's (the console reads the same)
export type { SsoGroupSearch, SsoGroups, SsoInput, SsoTest, SsoView } from './http/index.js';
/** GET /api/org/sso. */
export const ssoSettings = (c: Client) => R.ssoSettings<SsoView>(c);
/** PUT /api/org/sso: changes the fields sent (the secret only when sent). */
export const setSso = (c: Client, body: SsoInput) => R.setSso<SsoView>(c, body);
/** DELETE /api/org/sso. */
export const removeSso = (c: Client) => R.removeSso<SsoView>(c);
/** POST /api/org/sso/test: discovery, keys, the client secret and the directory, checked with the provider. */
export const testSso = (c: Client) => R.testSso<SsoTest>(c);
/** GET /api/org/sso/groups. */
export const ssoGroups = (c: Client) => R.ssoGroups<SsoGroups>(c);
/** POST /api/org/sso/groups: a group (its id, or `entra:<id>`) added to the list (Owner). TP9: without `name`, the server
 *  looks the group's name up in the directory (as search does); a lookup that fails still adds the group, by its id. */
export const addSsoGroup = (c: Client, group: string, name?: string) => R.addSsoGroup<SsoGroups>(c, group, name);
/** GET /api/org/sso/groups/search?q=: the directory's groups whose name matches (an Owner). */
export const searchSsoGroups = (c: Client, q: string) => R.searchSsoGroups<SsoGroupSearch>(c, q);
/** DELETE /api/org/sso/groups/:group: a group taken off the list (Owner); teams naming it stop syncing. */
export const removeSsoGroup = (c: Client, group: string) => R.removeSsoGroup<SsoGroups>(c, group);

/** GET /api/access/roles-table: what every role can do. */
export const rolesTable = (c: Client) => R.rolesTable<RolesTableView>(c);
/** GET /api/access: the organization's access settings, with its API keys. */
export const accessView = (c: Client) => R.access<{ keys?: ApiKeyInfo[]; [k: string]: unknown }>(c);

// ---- capability 22: Settings › API keys and Domain restrictions (the same routes as the console) ----
export {
  KEY_SCOPES, KEY_SCOPES_TEXT, KEY_SCOPE_LABELS, isKeyScope, ALL_SCOPES, ALL_SCOPES_WARNING, expandKeyScopes, FULL_KEY_DAYS_DEFAULT, FULL_KEY_DAYS_MAX,
  fullKeyDays, FULL_KEY_WARNING, fullKeyWarning, fullKeyExpiry, DEFAULT_KEY_LABEL, keyAgents, NO_ORG_FOR_KEY, KEY_CREATED, NEW_KEY_TITLE, NEW_KEY_NOTE, revokeKeyQuestion, revokedKeyText,
  normalizeOrigin, isEmptyOrigin, addedOriginText, removedOriginText, ORIGIN_USED_BY, NO_ORIGINS_YET, ENFORCE_OFF_WARNING, ENFORCE_OFF_EXPOSES, enforceStatusText,
} from '@agentkubeapp/spec';
export interface KeysAllowed { allowed: boolean; title: string }
export interface AccessKeysView {
  org: { id: string; name: string } | null; allowed_origins: string[]; enforce_origins?: boolean; keys: ApiKeyInfo[]; files_keep_days?: number;
  /** Re-check agent access every, in minutes (0: every call; default 15). */
  access_check_minutes?: AccessCheckMinutes;
  origins_added?: Record<string, string>; diagnostics?: unknown[];
  /** G4: other sites (the allowed origins) may embed the builder; absent: off. */
  embed_builder?: boolean;
  /** G4 (`?view=1`): the `runtime` an <agent-builder> on another site uses. */
  embed_base?: string;
  /** G4 (H2): the builder's public key (`pk_…`), made when embedding is turned on; safe in a page. */
  embed_key?: string;
  /** Who may use each control, with the console's faded title (`?view=1`). */
  can?: { create: KeysAllowed; revoke: KeysAllowed; addOrigin: KeysAllowed; removeOrigin: KeysAllowed; enforce: KeysAllowed; embed?: KeysAllowed };
}
/** GET /api/access?view=1: the view plus who may use each control. */
export const accessKeysView = (c: Client) => R.access<AccessKeysView>(c, { view: true });
/** POST /api/access/keys: Create key (the answer carries the new key's value, once). */
export const createAccessKey = (c: Client, body: { label?: string; scopes: string[]; agents: string[]; expires_days?: number; /** G3: an `api` key's teams (team members endpoint). */ teams?: string[]; /** N1: may sign people in to the builder (an Owner only; an api or full key). */ builder_signin?: boolean }) => R.createAccessKey<AccessKeysView & { key: ApiKeyInfo; new_keys?: ApiKeyInfo[] }>(c, body);
/** DELETE /api/access/keys/<key>: Revoke (by the key's value, as the console). */
export const revokeAccessKey = (c: Client, id: string) => R.revokeAccessKey<AccessKeysView>(c, id);
/** N1: PUT /api/access/keys/<id>/builder-signin { on }: whether an api or full key may sign people in to the builder (mint
 *  `audience: 'builder'` tokens; an Owner only, off by default). Turning it off ends the key's builder tokens at once. */
export const setKeyBuilderSignin = (c: Client, id: string, on: boolean) => R.setKeyBuilderSignin<AccessKeysView & { key: ApiKeyInfo }>(c, id, on);
export { KEY_BUILDER_SIGNIN_OFF, KEY_BUILDER_SIGNIN_PRIVILEGED, KEY_BUILDER_SIGNIN_OWNER_ONLY, KEY_BUILDER_SIGNIN_SCOPE, keyBuilderSigninText } from '@agentkubeapp/spec';
/** POST /api/access/origins {add} / {remove}: the server normalises the origin and refuses a duplicate. */
export const addAccessOrigin = (c: Client, origin: string) => R.addAccessOrigin<AccessKeysView & { origin: string }>(c, origin);
export const removeAccessOrigin = (c: Client, origin: string) => R.removeAccessOrigin<AccessKeysView & { origin: string }>(c, origin);
/** PUT /api/access/origins {enforce_origins}: the Disable domain restrictions switch (false = off). */
export const setEnforceOrigins = (c: Client, on: boolean) => R.setEnforceOrigins<AccessKeysView>(c, on);
/** G4: PUT /api/access/embed {embed_builder}: whether the allowed origins may embed the builder (`aka keys embed on|off`). */
export const setEmbedBuilder = (c: Client, on: boolean) => R.setEmbedBuilder<AccessKeysView>(c, on);
export { embedStatusText, EMBED_ON_EXPOSES, EMBED_NO_ORIGINS, embedBuilderSnippet, BUILDER_KEY_NOTE } from '@agentkubeapp/spec';
/** G4 (H2): POST /api/access/embed/rotate: a new public key; the old one, and every builder token made with it, stop at once (an Owner only). */
export const rotateEmbedKey = (c: Client) => R.rotateEmbedKey<AccessKeysView & { rotated: true }>(c);
export {
  builderEmbedSnippet, BUILDER_PK_NOTE, BUILDER_PK_PLACEHOLDER, EMBED_ON_EXPOSES_PK, EMBED_ROTATE_QUESTION, EMBED_ROTATED, EMBED_ROTATE_OWNER_ONLY, EMBED_NO_KEY, isEmbedKey, EMBED_SETTINGS_OWNER_ONLY,
  TOKEN_AUDIENCES, TOKEN_AUDIENCE_ERROR, BUILDER_TOKEN_MINUTES, type TokenAudience,
  TRUSTED_APP_PATTERN, TRUSTED_APP_ERROR, TRUSTED_APPS_OWNER_ONLY, trustedAppAddedText, trustedAppRemovedText, trustedAppAlreadyText, trustedAppNotListedText, NO_TRUSTED_APPS,
} from '@agentkubeapp/spec';
/** G4 (H2): an app whose sign-in tokens the embedded builder takes (SSO pass-through): its application (client) id, the
 *  audience of its tokens; TrustedAppsView's `sso`: whether the organization signs in with single sign-on (without it,
 *  trusted apps do nothing). Both are the shared API layer's. */
export type { TrustedApp, TrustedAppsView } from './http/index.js';
/** GET /api/org/sso/trusted-apps. */
export const trustedApps = (c: Client) => R.trustedApps<TrustedAppsView>(c);
/** POST /api/org/sso/trusted-apps { app }: an Owner only. */
export const addTrustedApp = (c: Client, app: string) => R.addTrustedApp<TrustedAppsView>(c, app);
/** DELETE /api/org/sso/trusted-apps/<app>: an Owner only. */
export const removeTrustedApp = (c: Client, app: string) => R.removeTrustedApp<TrustedAppsView>(c, app);

// ---- MCP sign-in: Settings › Models and providers › Connected apps and "AI apps allowed" (the console's, `aka org apps`'s and the SDK's calls) ----
export type { AiAppsChanged, AiAppsView, ConnectedApp, ConnectedAppRevoked, ConnectedAppsView, OAuthScope } from './http/index.js';
/** GET /api/oauth/apps: your connected apps (`all`: everyone's in the organization, an Owner or Admin). */
export const connectedApps = (c: Client, o: { all?: boolean } = {}) => R.connectedApps<ConnectedAppsView>(c, o);
/** DELETE /api/oauth/apps/:id: the app stops working right away (your own; an Owner or Admin: anyone's). */
export const revokeConnectedApp = (c: Client, id: string) => R.revokeConnectedApp<ConnectedAppRevoked>(c, id);
/** GET /api/org/ai-apps: whether people may connect AI apps, and the scopes apps may ask for. */
export const aiAppsAllowed = (c: Client) => R.aiApps<AiAppsView>(c);
/** PUT /api/org/ai-apps: an Owner turns AI apps on (with the scopes) or off (every connection is revoked). */
export const setAiAppsAllowed = (c: Client, on: boolean, scopes?: string[]) => R.setAiApps<AiAppsChanged>(c, { on, ...(scopes ? { scopes } : {}) });

// ---- G1: signed user identity in the widget ----
export {
  WIDGET_TOKEN_MINUTES_DEFAULT, WIDGET_TOKEN_MINUTES_MIN, WIDGET_TOKEN_MINUTES_MAX, widgetTokenMinutes, widgetTokenEmail, WIDGET_TOKEN_TTL_ERROR, WIDGET_TOKEN_EMAIL_ERROR,
  WIDGET_TOKEN_OWN_EMAIL_ONLY,
} from '@agentkubeapp/spec';
/** A widget token as POST /api/widget/tokens answers it: the token (shown once), its user, the agents it opens (none: every
 *  agent the minting key may open), when it expires (ISO) and its life in minutes. */
export interface WidgetToken { token: string; email: string; agents: string[]; expires: string; ttl: number; /** M6: `builder` when asked for the embedded builder. */ audience?: 'widget' | 'builder' }
/** What a widget token is asked for: the signed-in user's email, optionally the agents it opens and its life (5–15 minutes,
 *  10 unless given). */
export interface WidgetTokenRequest { email: string; agents?: string[]; ttl?: number; /** M6: who the token is for: `widget` (default) or `builder` (the embedded builder, flow c). */ audience?: 'widget' | 'builder' }
/** POST /api/widget/tokens: a short-lived signed token for one user of your site (call it from your server with an `api`
 *  key; pass the token to the widget as `data-token` or `AgentKube.identify(token)`). Signed in as a person, for your own
 *  email only (another user's answers 403, WIDGET_TOKEN_OWN_EMAIL_ONLY). */
export const createWidgetToken = (c: Client, body: WidgetTokenRequest) => R.createWidgetToken<WidgetToken>(c, body);

// Step 3C: Settings › Organization and Settings › Execution & Gateway › Files keep-days, as the console's client calls them.
/** PUT /api/org: the organization's id and name (the id is fixed once API keys exist; the server keeps it). */
export const saveOrg = (c: Client, body: { id: string; name: string }) => R.putOrg<AccessKeysView>(c, body);
/** PUT /api/access/files: days a conversation's files are kept after its last activity (0: until it is deleted). */
export const setFilesKeepDays = (c: Client, days: number) => R.putFilesKeepDays<AccessKeysView>(c, days);
/** PUT /api/access/agent-check: an Owner or Admin sets Re-check agent access every to 0 (every call), 5, 15 or 60 minutes.
 *  The value is read in the same view (GET /api/access, `access_check_minutes`). */
export const setAccessCheckEvery = (c: Client, minutes: AccessCheckMinutes) => R.putAccessCheck<AccessKeysView>(c, minutes);
