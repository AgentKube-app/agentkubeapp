// The shared contract for gateway install targets, deploys through an ALM provider, the audit log, protected
// environments, environment-scoped grants and directory-linked groups: the types every surface (server, SDK, CLI,
// console) builds against, so parallel work merges additively. Declarations only, plus `isProtectedEnvironment` and
// `grantCovers`. Cloud-only rules (who may do what, the ALM provider interface the server implements) live in
// @agentkubeapp/spec-cloud (alm.ts, actions.ts); the words in words.ts (section top-priority).

import { isProdEnvironment } from './environments.js';
import type { GatewayContainer } from './gateway-commands.js';
import { parseTelemetryClient } from './telemetry.js';

// ---- where a gateway is installed ----------------------------------------------------------------------------------------
/** Where "Add a gateway" installs: Docker on the person's machine (today), Azure Container Instances, Google Cloud Run. */
export type InstallTarget = 'docker' | 'aci' | 'cloudrun';
export const INSTALL_TARGETS: readonly InstallTarget[] = ['docker', 'aci', 'cloudrun'];
/** The repository side of a deploy through an ALM provider: the change is opened on `branch` (default: the
 *  repository's default branch), the files go under `folder` (default `deploy/agentkubeapp-gateway`). */
export interface PairingAlm { repo: string; branch?: string; folder?: string; environments: string[];
  /** false: the files only (no change opened); absent or true: the change too (the server reads `alm.openChange`). */
  openChange?: boolean }
/** What POST /api/connector/pairing gains, added to today's body (core GatewayPairParams).
 *  `target` absent = 'docker' (today). `via`: an ALM provider id from GET /api/alm/providers (a string checked by the
 *  server, never an enum of providers on a surface). `alm` only with `via`. */
export interface PairingTargetBody { target?: InstallTarget; via?: string; alm?: PairingAlm;
  /** The unused code this one is asked for in place of ("Get a new code"): it stops working and the new command keeps its
   *  names. Absent: a further gateway, with names of its own. */
  previousCode?: string }
/** One file the server generated for a target or a provider (deploy file, workflow, gateway.env). */
export interface GeneratedFile { path: string; content: string }
/** A variable or secret the customer (or the provider) sets: name, value (never a secret's value), where it goes. */
export interface GeneratedVar { name: string; value?: string; environment?: string; note?: string }
/** What the pairing answer gains for a cloud target or an ALM deploy (absent for docker: today's answer). */
export interface PairingTargetAnswer {
  target?: InstallTarget;
  files?: GeneratedFile[];
  /** The commands the person runs, in order (cloud trust, create, start). */
  commands?: string[];
  variables?: GeneratedVar[];
  secrets?: GeneratedVar[];
  /** The cloud trust for the ALM (OIDC federation) the person sets up once. */
  setupCommands?: string[];
  /** The deploy this pairing started (an ALM deploy waits for its change and per-environment codes). */
  deployId?: string;
  change?: AlmChangeRef;
  /** TP11 (gateway-targets.ts): the line read first, the update commands (same name and storage, a new image),
   *  the notes (sandbox, no inbound, storage risks), the sandbox the target gets (never promised sealed) and the guide. */
  lead?: string;
  update?: string[];
  notes?: string[];
  isolation?: 'sealed' | 'weak' | 'unknown';
  guide?: string;
  /** With `via` and no `change`: why the files come as a download (the provider lacks a permission). */
  downloadWhy?: string;
  /** With `via`, for Owners and Admins, when a protected environment needs the setup line that puts AgentKube's check on
   *  it (in `setupCommands`): why AgentKube doesn't do it itself (words `alm.protectionWhy`). */
  why?: string;
}

// ---- ALM providers (the route-level side) --------------------------------------------------------------------------------
/** The provider ids implemented now; the type stays a string on every surface (`via` is checked by the server). */
export type AlmProviderId = 'github';
export const ALM_PROVIDER_IDS: readonly AlmProviderId[] = ['github'];
/** A provider's own words for its things (GitHub: "pull request", "workflow", "GitHub environment"). */
export interface AlmWords { change: string; pipeline: string; environment: string }
/** A provider permission AgentKube asks for (GitHub App: Workflows, Actions, Environments, Pull requests …). */
export interface AlmPermissions { needed: string[]; granted: string[] }
/** One row of GET /api/alm/providers: every provider the server knows, connected or not. */
export interface AlmProviderInfo {
  id: string; name: string; words: AlmWords; connected: boolean;
  permissions: AlmPermissions;
  /** The install targets this provider can deploy to (e.g. ['aci', 'cloudrun']). */
  deployTargets: InstallTarget[];
  /** The account it reaches (absent when not connected). */
  account?: string;
  /** Members link their own account at this provider (identity only: the sign-in reads their user id and username, the
   *  token is discarded), so its approvers can be matched to AgentKube.app people (Profile › Link {provider}, `aka github link`). Absent: it can't. */
  identity?: true;
}
export interface AlmProvidersAnswer { providers: AlmProviderInfo[] }
// ---- linked provider accounts (identity only) --------------------------------------------------------------------------
/** GET /api/alm/:provider/identity: the caller's linked account at the provider (any member, their own), or with
 *  `?member=` (Owner, Admin) a member's. */
export interface AlmIdentity {
  provider: string;
  /** The AgentKube person (their sign-in email). */
  member: string;
  linked: boolean;
  /** The provider's login and its numeric user id, as the provider's sign-in reported them; when they linked. */
  login?: string; providerUserId?: string; linkedAt?: string;
}
/** POST /api/alm/:provider/identity: the provider's sign-in page that links the caller's account. Open it in a browser
 *  signed in to AgentKube as the same person; the page is good until `expiresAt`, once. */
export interface AlmIdentityLinkAnswer { url: string; expiresAt: string }
/** DELETE /api/alm/:provider/identity[?member=<email>]: unlink your own account, or (Owner, Admin) remove a member's.
 *  `removed`: false when nothing was linked. */
export interface AlmIdentityUnlinkAnswer { ok: true; removed: boolean; member: string }
/** How long a link page (its `state`) is good for. */
export const ALM_IDENTITY_LINK_MINUTES = 10;
/** POST /api/alm/:provider/connect → the provider's install/consent page to open in a browser. */
export interface AlmConnectAnswer { url: string;
  /** For the Owner or Admin connecting (the only roles that may), when the provider has a protection setup line: why
   *  AgentKube doesn't put its check on protected environments itself (words `alm.protectionWhy`). */
  why?: string }
/** DELETE /api/alm/:provider */
export interface AlmDisconnectAnswer { ok: true }
/** A change (pull request / merge request) the provider opened. */
export interface AlmChangeRef { id: string; url: string }
export type AlmChangeState = 'open' | 'merged' | 'closed';

// ---- gateway deploys ------------------------------------------------------------------------------------------------------
export type GatewayDeployStatus = 'started' | 'waiting_for_approval' | 'deploying' | 'online' | 'failed' | 'refused';
export const GATEWAY_DEPLOY_STATUSES: readonly GatewayDeployStatus[] = ['started', 'waiting_for_approval', 'deploying', 'online', 'failed', 'refused'];
/** An Owner/Admin override of AgentKube's rules (never the provider's), with its reason; audited. */
export interface DeployOverride { by: string; reason: string }
/** One deploy of a gateway to one environment (one start; Retry is a new one). */
export interface GatewayDeploy {
  id: string;
  /** The gateway's id. */
  gateway: string;
  environment: string;
  status: GatewayDeployStatus;
  /** The provider's run (GitHub Actions run id). */
  runId?: string;
  /** The run's page at the provider ("Review in {provider}"). */
  url?: string;
  requestedBy: string;
  override?: DeployOverride;
  change?: AlmChangeRef;
  /** The provider id the deploy went through. */
  via?: string;
  /** The image the deploy installs (tag or version). */
  to?: string;
  startedAt: string;
  finishedAt?: string;
  error?: string;
  /** When `status` is 'refused': why. */
  refusal?: DeployRefusal;
}
export type DeployRefusal = 'not_release_manager' | 'builder_cannot_deploy' | 'override_needs_reason' | 'override_not_allowed' | 'not_connected' | 'permission_missing' | 'via_required'
  /** A protected environment with no required reviewers in the provider: no one else would review the deploy. */
  | 'no_required_reviewers'
  /** The provider couldn't say whether a protected environment has required reviewers (and AgentKube's check is not on it). */
  | 'reviewers_unchecked'
  /** The base branch's commit couldn't be read, so no run could be tied to the deploy. */
  | 'commit_unreadable'
  /** A protected environment: AgentKube always starts the run, and the provider App may not (Actions: write on GitHub). */
  | 'cannot_start_run'
  /** A protected environment: the person starting the deploy hasn't linked their account at the provider, so their own
   *  approval there couldn't be told apart from someone else's. */
  | 'identity_not_linked';
export const DEPLOY_REFUSALS: readonly DeployRefusal[] = ['not_release_manager', 'builder_cannot_deploy', 'override_needs_reason', 'override_not_allowed', 'not_connected', 'permission_missing', 'via_required', 'no_required_reviewers', 'reviewers_unchecked', 'commit_unreadable', 'cannot_start_run', 'identity_not_linked'];
/** POST /api/connector/:id/deploy body. `override` only from Owner/Admin, with a non-empty reason. */
export interface StartDeployBody { environment: string; via?: string; to?: string; override?: { reason: string } }
/** POST /api/connector/:id/deploy answer; a refusal is a 403 { error, refusal } (error = the words' text). */
export interface StartDeployAnswer { deploy: GatewayDeploy;
  /** When the provider may not set the pairing secret or start the run itself, the lines the person runs instead, in
   *  order (e.g. set the secret, then start the run); the deploy then has no run yet. On a protected environment
   *  AgentKube always starts the run, so these never include a "run it yourself" line there. */
  commands?: string[];
  /** For Owners and Admins, with the one setup line in `commands` that puts AgentKube's check on a protected environment:
   *  why AgentKube doesn't do it itself (words `alm.protectionWhy`). */
  why?: string }
export interface DeployRefusalAnswer { error: string; refusal: DeployRefusal;
  /** With `permission_missing`: the lines that do it by hand ("Run it in {provider}"). */
  commands?: string[] }
/** GET /api/connector/:id/deploys answer (newest first). */
export interface GatewayDeploysAnswer { deploys: GatewayDeploy[] }
/** GET /api/connector/:id/deploys/:deployId answer. */
export interface GatewayDeployAnswer { deploy: GatewayDeploy;
  /** Lines a person runs when the provider may not do a step itself (e.g. removing the used pairing secret). */
  commands?: string[] }
/** POST /api/connector/:id/change body: update to a version (absent: the latest) or roll back. */
export interface GatewayChangeBody { action: 'update' | 'rollback'; to?: string; via?: string; environment?: string }
export interface GatewayChangeAnswer { change?: AlmChangeRef; commands?: string[]; deploy?: GatewayDeploy }
/** May the caller press Start deploy for this gateway's environment, else the refusal. */
export interface DeployCan { environment: string; canStart: boolean; refusal?: DeployRefusal; reason?: string }
/** How a gateway was installed, so an update follows the same way: printed cloud commands, an ALM change, or a local
 *  Docker / Podman run. Absent: not known (older gateways). */
export type GatewayDeployMethod = 'commands' | 'alm' | 'docker' | 'podman';
/** An update the gateway reports that AgentKube didn't install ("Updated outside AgentKube"). */
export interface UpdatedOutside { version: string; seenAt: string }
/** The fields each gateway row of GET /api/connector gains (all optional, additive to today's row). */
export interface GatewayRowDeployFields {
  deployCan?: DeployCan;
  pendingDeploys?: GatewayDeploy[];
  updatedOutside?: UpdatedOutside;
  deployMethod?: GatewayDeployMethod;
  /** With deployMethod 'alm': the provider id. */
  via?: string;
  /** TP39: its container, volume and port on its machine, as its command was built (absent: not a Docker gateway, or paired
   *  before this was recorded: the default names), and its own Switch image commands. */
  container?: GatewayContainer;
  images?: Record<'standard' | 'dev', { docker: string; podman: string }>;
}
/** One entry of GET /api/connector's `pending[]` (the server's deploys.ts `view`): a gateway deployed through a provider
 *  that has environments not deployed yet. `id` is the deploy link (POST /api/connector/:id/deploy takes it); `can` is
 *  Start deploy per environment, in `environments` order; `image` is the image in the repository's files. */
export interface PendingDeployLink {
  id: string; name: string; via: string; repo: string; target: InstallTarget;
  environments: string[]; deployed: string[]; image: string; change?: AlmChangeRef; can: DeployCan[];
  /** Per environment: the gateway's name there as the pipeline names it, whether it deployed, and Start deploy. */
  gateways?: Array<{ environment: string; name: string; deployed: boolean; can?: DeployCan }>;
}
/** What GET /api/connector gains beside the rows (absent on an older server or with no deploy links). */
export interface ConnectorPendingFields { pending?: PendingDeployLink[] }

// ---- the organization's audit log ------------------------------------------------------------------------------------------
/** Where an action came from. 'alm': the ALM provider (the record's `provider` names it, e.g. github). 'mcp': an AI app
 *  (Claude, ChatGPT…) through the MCP door; the record's `app` names it, from its sign-in (never from what the app sends).
 *  'a2a': another organization's agent over A2A (the engine's writes for a conversation its A2A endpoint is answering). */
export type AuditSurface = 'console' | 'cli' | 'sdk' | 'alm' | 'system' | 'mcp' | 'a2a';
/** The surface an audited call came from, read from its client tag (`x-agentkubeapp-client`, telemetry's
 *  parseTelemetryClient): console, cli and sdk; any other tag, or none, has no surface (the From column shows "—"). */
export function auditSurfaceOf(tag: string | null | undefined): AuditSurface | undefined {
  const s = parseTelemetryClient(tag).surface;
  return s === 'console' || s === 'cli' || s === 'sdk' ? s : undefined;
}
/** Internal only: the surface (console, cli or sdk; never the client tag itself) the hosted frontend derived from the
 *  caller's client tag (auditSurfaceOf), passed to the hosted engine, which passes it on with its audit writes to accounts.
 *  The frontend removes any value a client sent and sets its own; accounts reads it only from the engine (its token). */
export const AUDIT_SURFACE_HEADER = 'x-agentkubeapp-audit-surface';
/** A relayed AUDIT_SURFACE_HEADER value: console, cli, sdk, mcp or a2a (the engine's own writes for a conversation started
 *  over A2A); anything else is none. */
export function relayedAuditSurface(v: string | null | undefined): 'console' | 'cli' | 'sdk' | 'mcp' | 'a2a' | undefined {
  const s = v?.trim();
  return s === 'console' || s === 'cli' || s === 'sdk' || s === 'mcp' || s === 'a2a' ? s : undefined;
}
/** Internal only, beside AUDIT_SURFACE_HEADER when it says `mcp`: the AI app's name, from its sign-in record (accounts set
 *  it), never from a header the app sent. The frontend removes any value a client sent. */
export const AUDIT_APP_HEADER = 'x-agentkubeapp-audit-app';
/** A relayed AUDIT_APP_HEADER value: up to 64 printable characters, trimmed; anything else is none. */
export function relayedAuditApp(v: string | null | undefined): string | undefined {
  const s = v?.trim();
  // eslint-disable-next-line no-control-regex
  return s && s.length <= 64 && !/[\u0000-\u001f\u007f]/.test(s) ? s : undefined;
}
/** One audit row as the list route returns it (the stored event with its fields lifted out of `detail`). */
export interface AuditRecord {
  id: string; at: string; actor: string;
  /** The actor's own role labels at the time (where the stored `roles` are the subject's, the stored `actorRoles`). */
  roles?: string[];
  action: string;
  /** Who or what the action was about, in the server's words (`audit.subject`), e.g. "pat@example.com as viewer" for an
   *  invitation: the "What" text after the action on every surface and in the Excel export. */
  subject?: string;
  surface?: AuditSurface;
  /** With surface 'alm': the provider id. */
  provider?: string;
  /** With surface 'mcp': the AI app's name (Claude, Claude Code, ChatGPT, Codex), from its sign-in: the From column. */
  app?: string;
  gateway?: string; project?: string; environment?: string;
  /** An override's reason; a refusal's text. */
  reason?: string;
  detail?: Record<string, unknown>;
}
/** GET /api/audit query (all optional; `from`/`to` ISO times; `cursor` from the last page). */
export interface AuditQuery { from?: string; to?: string; actor?: string; action?: string; gateway?: string; project?: string; cursor?: string; limit?: number }
export interface AuditAnswer { records: AuditRecord[]; cursor?: string }
export type AuditExportFormat = 'xlsx';
export const AUDIT_EXPORT_FORMATS: readonly AuditExportFormat[] = ['xlsx'];
/** The audit actions recorded for these flows (the stored event's `action`). */
export const AUDIT_ACTIONS = {
  deployStarted: 'gateway.deploy.started',
  deployRefused: 'gateway.deploy.refused',
  deployOverride: 'gateway.deploy.override',
  deployApproved: 'gateway.deploy.approved',
  deployBypassed: 'gateway.deploy.bypassed',
  deployOnline: 'gateway.deploy.online',
  deployFailed: 'gateway.deploy.failed',
  deployRetried: 'gateway.deploy.retried',
  gatewayUpdated: 'gateway.updated',
  updatedOutside: 'gateway.updatedOutside',
  pairingCode: 'gateway.pairingCode',
  /** A key's value was saved to a gateway: the name and the gateway, never the value. */
  secretSaved: 'gateway.secretSaved',
  /** A person confirmed the address a key may be sent to: the name, the old address and the new one. */
  secretAddressConfirmed: 'gateway.secretAddressConfirmed',
  /** An Owner or Admin signed in to an MCP server's company or out of it, or the sign-in ended: the server, the company and
   *  the gateway that keeps it, never a token. */
  mcpSignedIn: 'mcp.signedIn',
  mcpSignedOut: 'mcp.signedOut',
  mcpSignInEnded: 'mcp.signInEnded',
  environmentProtected: 'environment.protected',
  environmentUnprotected: 'environment.unprotected',
  almConnected: 'alm.connected',
  almDisconnected: 'alm.disconnected',
  /** A member linked their provider account (identity only), unlinked it, or an Owner or Admin removed a member's link. */
  almIdentityLinked: 'alm.identity.linked',
  almIdentityUnlinked: 'alm.identity.unlinked',
  almIdentityRemoved: 'alm.identity.removed',
  /** An Owner added another GitHub organization whose shared repositories the projects may use. */
  githubAdded: 'github.added',
  groupLinked: 'group.linked',
  /** The organization's own repository was changed (from, to, the commit). */
  repositoryChanged: 'repository.changed',
  /** An approval in the Inbox was decided: approved, changes requested, or closed without a decision (`detail.decision`). */
  inboxDecision: 'inbox.decision',
  /** Export to Excel of the audit log. */
  auditExported: 'audit.exported',
} as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

// ---- protected environments -------------------------------------------------------------------------------------------------
/** The environment fields the Protected switch reads: the explicit flag wins; absent → today's production rule. */
export interface ProtectableEnvironment { name: string | null | undefined; tags?: Record<string, string> | null; protected?: boolean }
/** Whether an environment is protected: its explicit switch, else prod/production/prd/live by name or tag. */
export const isProtectedEnvironment = (env: ProtectableEnvironment): boolean => env.protected ?? isProdEnvironment(env.name, env.tags);
/** PUT /api/org/environments/:name/protected body and answer. */
export interface EnvironmentProtectedBody { protected: boolean }
export interface EnvironmentProtectedAnswer { name: string; protected: boolean }

// ---- role grants scoped to environments, groups linked to a directory, SSO's default role ---------------------------------
/** An optional environment scope on a grant (member roles, group roles, project roles). Empty or absent = all. */
export interface EnvironmentScope { environments?: string[] }
/** Whether a grant with this scope applies in `environment`. */
export const grantCovers = (scope: EnvironmentScope | null | undefined, environment: string): boolean => !scope?.environments?.length || scope.environments.includes(environment);
/** PATCH <org>/members/:email body: the member's organization roles, optionally scoped to environments. */
export interface MemberRolesBody extends EnvironmentScope { roles: string[] }
/** An organization group's directory link, `entra:<group id>` (the same word and form as hand-off teams' members_from;
 *  parse with parseDirectoryRef). null clears the link. */
export interface GroupLink { membersFrom?: string | null }
/** What POST <org>/groups and PATCH <org>/groups/:id gain: the directory link and the roles' environment scope. */
export interface GroupGrantFields extends EnvironmentScope, GroupLink {}
/** A project-role subject. `entra:<id>` is a shortcut for the organization group linked to that directory group
 *  (created when missing). */
export interface ProjectRoleBody extends EnvironmentScope { subjectType: 'person' | 'group'; subject: string; roles: string[] }
/** SSO's "Default role: none": a person who joins by SSO with no claim mapping gets no organization role, and sees only
 *  the projects their groups are granted. PUT /api/org/sso { defaultRole: 'none' }. */
export const SSO_DEFAULT_ROLE_NONE = 'none';
export type SsoDefaultRoleNone = typeof SSO_DEFAULT_ROLE_NONE;

// ---- the routes (one per capability; core/src/http/routes.ts wraps each, the parity test reads this table) -----------------
/** Where a route is served: `saas` = the hosted service (/api/connector and /api/alm), `gateway` = the organization API
 *  (hosted and self-hosted), which calls the `control` plane (/v1/orgs/:id/…) behind it. */
export type ContractServer = 'saas' | 'gateway' | 'control';
export interface ContractRoute {
  id: string; method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path: string;
  /** The server that answers it, and the control route behind it when there is one. */
  server: ContractServer; control?: string;
  /** Who may call it: 'member' (any member), 'owner', 'action:<id>' (an ACTION_ROLES rule), 'table' (the route table's
   *  area permission only, as today). */
  rule: string;
  /** The names each surface uses (the parity test checks they exist and are documented). */
  routes: string; sdk: string; cli: string;
}
export const RELEASE_ROUTES: readonly ContractRoute[] = [
  { id: 'alm.providers', method: 'GET', path: '/api/alm/providers', server: 'saas', rule: 'member', routes: 'almProviders', sdk: 'almProviders', cli: 'aka alm' },
  { id: 'alm.connect', method: 'POST', path: '/api/alm/:provider/connect', server: 'saas', rule: 'action:alm.connect (Owner, Admin)', routes: 'almConnect', sdk: 'almConnectUrl', cli: 'aka alm connect <provider>' },
  { id: 'alm.disconnect', method: 'DELETE', path: '/api/alm/:provider', server: 'saas', rule: 'action:alm.disconnect (Owner, Admin)', routes: 'almDisconnect', sdk: 'disconnectAlm', cli: 'aka alm disconnect <provider>' },
  // linked provider accounts (identity only): each member links their own; an Owner or Admin may remove a member's
  { id: 'alm.identity', method: 'GET', path: '/api/alm/:provider/identity', server: 'saas', rule: 'member (their own); ?member=: action:alm.identityRemove (Owner, Admin)', routes: 'almIdentity', sdk: 'almIdentity', cli: 'aka github status [--member <email>]' },
  { id: 'alm.identityLink', method: 'POST', path: '/api/alm/:provider/identity', server: 'saas', rule: 'member (their own)', routes: 'almIdentityLink', sdk: 'linkAlmIdentity', cli: 'aka github link' },
  { id: 'alm.identityUnlink', method: 'DELETE', path: '/api/alm/:provider/identity', server: 'saas', rule: 'member (their own); ?member=: action:alm.identityRemove (Owner, Admin)', routes: 'almIdentityUnlink', sdk: 'unlinkAlmIdentity', cli: 'aka github unlink [--member <email>]' },
  { id: 'gateway.status', method: 'GET', path: '/api/connector', server: 'saas', rule: 'table', routes: 'gatewayStatus', sdk: 'gatewayStatus', cli: 'aka gateway status' },
  { id: 'gateway.pairing', method: 'POST', path: '/api/connector/pairing', server: 'saas', rule: 'table; action:gateway.pairingCode on protected environments', routes: 'gatewayPairing', sdk: 'addGateway', cli: 'aka gateway add --target <target> [--out <dir>] [--via <provider>]' },
  { id: 'gateway.deploy', method: 'POST', path: '/api/connector/:id/deploy', server: 'saas', rule: 'action:gateway.startDeploy; override: action:gateway.overrideDeploy', routes: 'startGatewayDeploy', sdk: 'deployGateway', cli: 'aka gateway deploy <name> --env <env> [--override --reason <text>]' },
  { id: 'gateway.deploys', method: 'GET', path: '/api/connector/:id/deploys', server: 'saas', rule: 'table', routes: 'gatewayDeploys', sdk: 'gatewayDeploys', cli: 'aka gateway deploys <name> [--watch]' },
  { id: 'gateway.deployOne', method: 'GET', path: '/api/connector/:id/deploys/:deployId', server: 'saas', rule: 'table', routes: 'gatewayDeploy', sdk: 'gatewayDeploy', cli: 'aka gateway deploys <name> <deployId> [--watch]' },
  { id: 'gateway.change', method: 'POST', path: '/api/connector/:id/change', server: 'saas', rule: 'table; action:gateway.update on protected environments', routes: 'gatewayChange', sdk: 'updateGateway / rollbackGateway', cli: 'aka gateway update <name> [--via <provider>] [--to <version>] · aka gateway rollback <name>' },
  { id: 'audit.list', method: 'GET', path: '/api/audit', server: 'gateway', control: 'GET /v1/orgs/:id/audit', rule: 'action:audit.read', routes: 'auditLog', sdk: 'audit', cli: 'aka audit [--from] [--to] [--actor] [--action] [--gateway] [--project]' },
  { id: 'audit.export', method: 'GET', path: '/api/audit/export', server: 'gateway', control: 'GET /v1/orgs/:id/audit/export', rule: 'action:audit.read', routes: 'auditExportPath', sdk: 'auditExport', cli: 'aka audit export --out <file.xlsx>' },
  { id: 'environment.protected', method: 'PUT', path: '/api/org/environments/:name/protected', server: 'gateway', control: 'PUT /v1/orgs/:id/environments/:name/protected', rule: 'on: action:environment.protect; off: action:environment.unprotect', routes: 'setEnvironmentProtected', sdk: 'protectEnvironment / unprotectEnvironment', cli: 'aka env protect <name> · aka env unprotect <name>' },
  { id: 'member.roles', method: 'PATCH', path: '/api/org/members/:email', server: 'gateway', control: 'PATCH /v1/orgs/:id/members/:email (gains environments)', rule: 'table', routes: 'updateOrgMember', sdk: 'setMemberRoles(email, roles, { environments })', cli: 'aka members role <email> <roles> [--env <envs>]' },
  { id: 'group.create', method: 'POST', path: '/api/org/groups', server: 'gateway', control: 'POST /v1/orgs/:id/groups (gains membersFrom, environments)', rule: 'table', routes: 'createOrgGroup', sdk: 'createGroup({ membersFrom, environments })', cli: 'aka groups create <name> [--members-from entra:<id>] [--env <envs>]' },
  { id: 'group.update', method: 'PATCH', path: '/api/org/groups/:id', server: 'gateway', control: 'PATCH /v1/orgs/:id/groups/:gid (gains membersFrom, environments)', rule: 'table', routes: 'updateOrgGroup', sdk: 'updateGroup(id, { environments }) · linkGroup(id, membersFrom)', cli: 'aka groups link <id> entra:<id>|off · aka groups role <id> <roles> [--env <envs>]' },
  { id: 'group.sync', method: 'POST', path: '/api/org/groups/sync', server: 'gateway', control: 'POST /v1/orgs/:id/groups/sync', rule: 'table', routes: 'syncOrgGroups', sdk: 'syncGroups', cli: 'aka groups sync [<id>]' },
  { id: 'project.roles', method: 'GET', path: '/api/org/projects/:project/roles', server: 'gateway', control: 'GET /v1/orgs/:id/projects/:project/roles', rule: 'table', routes: 'projectRoles', sdk: 'projectRoles', cli: 'aka project <name> team' },
  { id: 'project.setRole', method: 'PUT', path: '/api/org/projects/:project/roles', server: 'gateway', control: 'PUT /v1/orgs/:id/projects/:project/roles', rule: 'table', routes: 'setProjectRole', sdk: 'setProjectRole', cli: 'aka project <name> team add <email|group:<id>|entra:<id>> <roles> [--env <envs>]' },
  { id: 'project.removeRole', method: 'DELETE', path: '/api/org/projects/:project/roles/:type/:subject', server: 'gateway', control: 'DELETE /v1/orgs/:id/projects/:project/roles/:type/:subject', rule: 'table', routes: 'removeProjectRole', sdk: 'removeProjectRole', cli: 'aka project <name> team remove <email|group:<id>>' },
  { id: 'project.connectRepository', method: 'PUT', path: '/api/projects/:slug/repo', server: 'gateway', rule: 'REPO_CONNECT_ROLES, as today (Owner, Admin, Project manager, Developer; project roles count)', routes: 'connectProjectRepo', sdk: 'connectProjectRepository', cli: 'aka project <name> connect github [owner/repo]' },
  { id: 'sso.defaultRole', method: 'PUT', path: '/api/org/sso', server: 'gateway', control: 'PUT /v1/orgs/:id/sso (defaultRole accepts none)', rule: 'owner', routes: 'setSso', sdk: 'setSso({ defaultRole: \'none\' })', cli: 'aka sso set --default-role none' },
];
