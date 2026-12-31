// Feature telemetry: the one interface every surface and server reports feature use through. Three pieces, nothing else:
//   1. the client tag: every call a surface makes carries `x-agentkubeapp-client: <surface>/<version>`;
//   2. one server recorder: each call is matched to its feature in the table below (the route is the feature, so a new
//      route is counted the day it exists) and added to today's counter;
//   3. one events route, POST /api/telemetry, for what never calls the server: a console screen opened (`screen:…`), a CLI
//      command that runs locally (`cmd:…`).
// The counters go up with the daily heartbeat (schema 3, a `features` block) and the hosted heartbeat. On for every
// organization by default; staff can turn it off per organization (the flag comes back with the licence check-in).
//
// Never sent: request or answer bodies, prompts, messages, transcripts, file names or contents, agent names (unless the
// customer turned on `telemetry.share_agent_names`), emails or any other personal data, keys, tokens or secrets, path
// values (the route template is the feature, never the URL), query strings, IP addresses. A person is counted only as a
// salted, per-organization hash (TELEMETRY_PERSON_HASH_HEX hex characters), never their email.
//
// Declarations, the feature table and the small pure rules every side must read the same way (the tag's form, a request's
// feature, the outcome and speed buckets). No recording, storing or sending lives here.
import { cutEnd } from './linear.js';

/** The header every surface sends on every call: `<surface>/<version>`, e.g. `cli/0.5.0`. */
export const TELEMETRY_CLIENT_HEADER = 'x-agentkubeapp-client';

/** Where a call came from. `unknown`: no tag, or one this server does not know. */
export type TelemetrySurface = 'console' | 'cli' | 'sdk' | 'widget' | 'desktop' | 'mobile' | 'unknown';
export const TELEMETRY_SURFACES: readonly TelemetrySurface[] = ['console', 'cli', 'sdk', 'widget', 'desktop', 'mobile', 'unknown'];

/** The areas features are grouped by (the heat maps' groups and adoption columns). */
export type TelemetryArea = 'agents' | 'chat' | 'gateway' | 'deploy' | 'audit' | 'groups' | 'environments' | 'knowledge' | 'skills' | 'tools' | 'settings';
export const TELEMETRY_AREAS: readonly TelemetryArea[] = ['agents', 'chat', 'gateway', 'deploy', 'audit', 'groups', 'environments', 'knowledge', 'skills', 'tools', 'settings'];

/** How a call ended: `ok` 2xx–3xx; `refused` 401, 403, 429; `error` anything else (4xx, 5xx, no answer). */
export type TelemetryOutcome = 'ok' | 'refused' | 'error';
export const TELEMETRY_OUTCOMES: readonly TelemetryOutcome[] = ['ok', 'refused', 'error'];

/** Time to the answer's headers (a stream: to its first byte): `slow` from TELEMETRY_SLOW_MS on. */
export type TelemetrySpeed = 'fast' | 'slow';
export const TELEMETRY_SPEEDS: readonly TelemetrySpeed[] = ['fast', 'slow'];
export const TELEMETRY_SLOW_MS = 2000;

/** A person's id in a counter: the first this many hex characters of sha256(per-organization salt, '\0', email). */
export const TELEMETRY_PERSON_HASH_HEX = 12;
/** A client version longer than this, or not made of [0-9A-Za-z.+-], is counted as 'unknown'. */
export const TELEMETRY_VERSION_MAX = 32;

// ---- the client tag ---------------------------------------------------------------------------------------------------------
/** The tag's value for a surface and its version. */
export const telemetryClientValue = (surface: Exclude<TelemetrySurface, 'unknown'>, version: string): string => `${surface}/${version}`;
export interface TelemetryClient { surface: TelemetrySurface; version: string }
/** The tag as the server reads it; a missing or malformed tag is { unknown, unknown }. */
export function parseTelemetryClient(value: string | null | undefined): TelemetryClient {
  const m = /^([a-z]+)\/(.+)$/.exec((value ?? '').trim());
  const surface = m && (TELEMETRY_SURFACES as readonly string[]).includes(m[1]) ? (m[1] as TelemetrySurface) : 'unknown';
  const version = m && m[2].length <= TELEMETRY_VERSION_MAX && /^[0-9A-Za-z.+-]+$/.test(m[2]) ? m[2] : 'unknown';
  return { surface, version: surface === 'unknown' ? 'unknown' : version };
}

// ---- the feature table --------------------------------------------------------------------------------------------------------
export type TelemetryMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
/** One route = one feature. `path` is the route template: `:name` matches one segment, a final `*` the rest (a repository
 *  path). The organization routes are written once under `/api/org`; the hosted `/api/account/orgs/:org/…` and the hosted
 *  console's `/console/api/…` are read as the same route (telemetryFeatureOf). One id may name more than one route (the
 *  audit log at /api/audit and /api/org/audit); a route has exactly one id. Where a route is in RELEASE_ROUTES its id is
 *  the same. */
export interface TelemetryFeature { id: string; area: TelemetryArea; method: TelemetryMethod; path: string }

const f = (id: string, area: TelemetryArea, method: TelemetryMethod, path: string): TelemetryFeature => ({ id, area, method, path });

/** Every route the SDK, the CLI and the console call. A route missing here is not counted. */
export const TELEMETRY_FEATURES: readonly TelemetryFeature[] = [
  // sign-in, access, keys
  f('auth.me', 'settings', 'GET', '/api/auth/me'),
  f('auth.logout', 'settings', 'POST', '/api/auth/logout'),
  f('cli.token', 'settings', 'POST', '/api/cli/token'),
  f('cli.revokeToken', 'settings', 'DELETE', '/api/cli/token'),
  f('builder.token', 'settings', 'POST', '/api/builder/token'),
  f('access.get', 'settings', 'GET', '/api/access'),
  f('access.setOrigins', 'settings', 'PUT', '/api/access/origins'),
  f('access.changeOrigin', 'settings', 'POST', '/api/access/origins'),
  f('access.createKey', 'settings', 'POST', '/api/access/keys'),
  f('access.revokeKey', 'settings', 'DELETE', '/api/access/keys/:id'),
  f('access.keyBuilderSignin', 'settings', 'PUT', '/api/access/keys/:id/builder-signin'),
  f('access.embedBuilder', 'settings', 'PUT', '/api/access/embed'),
  f('access.rotateEmbedKey', 'settings', 'POST', '/api/access/embed/rotate'),
  f('access.rolesTable', 'settings', 'GET', '/api/access/roles-table'),
  f('access.filesKeepDays', 'settings', 'PUT', '/api/access/files'),
  f('access.accessCheck', 'settings', 'PUT', '/api/access/agent-check'),
  f('widget.createToken', 'settings', 'POST', '/api/widget/tokens'),
  f('account.salesRequest', 'settings', 'POST', '/api/sales-request'),
  // the organization: members, groups, roles
  f('member.list', 'groups', 'GET', '/api/org/members'),
  f('member.invite', 'groups', 'POST', '/api/org/members'),
  f('member.roles', 'groups', 'PATCH', '/api/org/members/:email'),
  f('member.remove', 'groups', 'DELETE', '/api/org/members/:email'),
  f('group.list', 'groups', 'GET', '/api/org/groups'),
  f('group.create', 'groups', 'POST', '/api/org/groups'),
  f('group.sync', 'groups', 'POST', '/api/org/groups/sync'),
  f('group.get', 'groups', 'GET', '/api/org/groups/:id'),
  f('group.update', 'groups', 'PATCH', '/api/org/groups/:id'),
  f('group.delete', 'groups', 'DELETE', '/api/org/groups/:id'),
  f('project.roles', 'groups', 'GET', '/api/org/projects/:project/roles'),
  f('project.setRole', 'groups', 'PUT', '/api/org/projects/:project/roles'),
  f('project.removeRole', 'groups', 'DELETE', '/api/org/projects/:project/roles/:type/:subject'),
  f('claimMapping.list', 'groups', 'GET', '/api/org/claim-mappings'),
  f('claimMapping.create', 'groups', 'POST', '/api/org/claim-mappings'),
  f('claimMapping.update', 'groups', 'PATCH', '/api/org/claim-mappings/:id'),
  f('claimMapping.delete', 'groups', 'DELETE', '/api/org/claim-mappings/:id'),
  f('access.me', 'groups', 'GET', '/api/org/access/me'),
  f('access.roles', 'groups', 'GET', '/api/org/roles'),
  // the organization: settings, single sign-on, recovery, data requests
  f('org.update', 'settings', 'PUT', '/api/org'),
  f('org.recoveryContacts', 'settings', 'GET', '/api/org/recovery'),
  f('org.setRecoveryContacts', 'settings', 'PUT', '/api/org/recovery'),
  f('dataRequest.list', 'settings', 'GET', '/api/org/requests'),
  f('dataRequest.create', 'settings', 'POST', '/api/org/requests'),
  f('dataRequest.cancel', 'settings', 'POST', '/api/org/requests/:id/cancel'),
  f('sso.get', 'settings', 'GET', '/api/org/sso'),
  f('sso.defaultRole', 'settings', 'PUT', '/api/org/sso'),
  f('sso.remove', 'settings', 'DELETE', '/api/org/sso'),
  f('sso.test', 'settings', 'POST', '/api/org/sso/test'),
  f('sso.groups', 'settings', 'GET', '/api/org/sso/groups'),
  f('sso.addGroup', 'settings', 'POST', '/api/org/sso/groups'),
  f('sso.searchGroups', 'settings', 'GET', '/api/org/sso/groups/search'),
  f('sso.removeGroup', 'settings', 'DELETE', '/api/org/sso/groups/:group'),
  f('sso.trustedApps', 'settings', 'GET', '/api/org/sso/trusted-apps'),
  f('sso.addTrustedApp', 'settings', 'POST', '/api/org/sso/trusted-apps'),
  f('sso.removeTrustedApp', 'settings', 'DELETE', '/api/org/sso/trusted-apps/:app'),
  // MCP sign-in: Settings › Models and providers › Connected apps and the AI apps allowed switch
  f('oauth.apps', 'settings', 'GET', '/api/oauth/apps'),
  f('oauth.revokeApp', 'settings', 'DELETE', '/api/oauth/apps/:id'),
  f('org.aiApps', 'settings', 'GET', '/api/org/ai-apps'),
  f('org.setAiApps', 'settings', 'PUT', '/api/org/ai-apps'),
  // the audit log (at /api/audit, and the same under the organization's base)
  f('audit.list', 'audit', 'GET', '/api/audit'),
  f('audit.list', 'audit', 'GET', '/api/org/audit'),
  f('audit.export', 'audit', 'GET', '/api/audit/export'),
  f('audit.export', 'audit', 'GET', '/api/org/audit/export'),
  // projects and their repository
  f('project.list', 'settings', 'GET', '/api/projects'),
  f('project.create', 'settings', 'POST', '/api/projects'),
  f('project.get', 'settings', 'GET', '/api/projects/:slug'),
  f('project.update', 'settings', 'PATCH', '/api/projects/:slug'),
  f('project.repository', 'settings', 'GET', '/api/projects/:slug/repo'),
  f('project.repositoryChoices', 'settings', 'GET', '/api/projects/:slug/repo/choices'),
  f('project.connectRepository', 'settings', 'PUT', '/api/projects/:slug/repo'),
  f('project.disconnectRepository', 'settings', 'DELETE', '/api/projects/:slug/repo'),
  f('project.requirements', 'agents', 'GET', '/api/projects/:slug/requirements'),
  f('project.setRequirements', 'agents', 'PUT', '/api/projects/:slug/requirements'),
  // the repository's folder and files
  f('repository.folder', 'agents', 'GET', '/api/folder'),
  f('repository.apply', 'agents', 'POST', '/api/files/apply'),
  f('repository.file', 'agents', 'GET', '/api/files/*'),
  f('repository.saveFile', 'agents', 'PUT', '/api/files/*'),
  f('repository.deleteFile', 'agents', 'DELETE', '/api/files/*'),
  // agents
  f('agents.list', 'agents', 'GET', '/api/agents'),
  f('agents.get', 'agents', 'GET', '/api/agents/:name'),
  f('agents.delete', 'agents', 'DELETE', '/api/agents/:name'),
  f('agents.packages', 'agents', 'GET', '/api/agents/:name/packages'),
  f('agents.removePackages', 'agents', 'DELETE', '/api/agents/:name/packages/:tool'),
  f('agents.steps', 'agents', 'GET', '/api/agents/:name/steps'),
  f('agents.saveSteps', 'agents', 'PUT', '/api/agents/:name/steps'),
  f('agents.knowledge', 'knowledge', 'GET', '/api/agents/:name/knowledge'),
  f('agents.attachKnowledge', 'knowledge', 'POST', '/api/agents/:name/knowledge/attach'),
  f('agents.detachKnowledge', 'knowledge', 'POST', '/api/agents/:name/knowledge/detach'),
  f('agents.schedules', 'agents', 'GET', '/api/agents/:name/schedules'),
  f('agents.pauseSchedule', 'agents', 'POST', '/api/agents/:name/schedules/:id/pause'),
  f('agents.resumeSchedule', 'agents', 'POST', '/api/agents/:name/schedules/:id/resume'),
  // A2A: an agent's Agent Card (the SDK and `aka agent <name> a2a card`) and its JSON-RPC endpoint (another organization's agent)
  f('agents.a2aCard', 'agents', 'GET', '/api/agents/:name/agent-card.json'),
  f('agents.a2a', 'agents', 'POST', '/api/agents/:name/a2a'),
  f('agentTypes.list', 'agents', 'GET', '/api/agent-types'),
  f('agentTypes.get', 'agents', 'GET', '/api/agent-types/:type'),
  // conversations and their files
  f('chat.create', 'chat', 'POST', '/api/sessions'),
  f('chat.list', 'chat', 'GET', '/api/sessions'),
  f('chat.get', 'chat', 'GET', '/api/sessions/:id'),
  f('chat.delete', 'chat', 'DELETE', '/api/sessions/:id'),
  f('chat.message', 'chat', 'POST', '/api/sessions/:id/messages'),
  f('chat.approval', 'chat', 'POST', '/api/sessions/:id/approval'),
  f('chat.events', 'chat', 'GET', '/api/sessions/:id/events'),
  f('chat.settings', 'chat', 'PATCH', '/api/sessions/:id/settings'),
  f('chat.context', 'chat', 'GET', '/api/sessions/:id/context'),
  f('chat.clearContext', 'chat', 'POST', '/api/sessions/:id/context/clear'),
  f('chat.stop', 'chat', 'POST', '/api/sessions/:id/stop'),
  f('chat.reset', 'chat', 'POST', '/api/sessions/:id/reset'),
  // run in the chat: the calling app's own model plays the agent (started, reloaded and saved through the rows above)
  f('chat.appTool', 'chat', 'POST', '/api/sessions/:id/tools/:tool'),
  f('chat.files', 'chat', 'GET', '/api/sessions/:id/files'),
  f('chat.filesZip', 'chat', 'GET', '/api/sessions/:id/files.zip'),
  f('chat.deleteUnsavedFiles', 'chat', 'POST', '/api/sessions/:id/files/delete-unsaved'),
  f('chat.file', 'chat', 'GET', '/api/sessions/:id/files/:name'),
  f('chat.viewFile', 'chat', 'GET', '/api/sessions/:id/files/:name/view'),
  f('chat.sendFile', 'chat', 'PUT', '/api/sessions/:id/files/:name'),
  f('chat.saveFile', 'chat', 'POST', '/api/sessions/:id/files/:name/save'),
  f('chat.models', 'chat', 'GET', '/api/models'),
  // the builder
  f('builder.create', 'agents', 'POST', '/api/builder/sessions'),
  f('builder.get', 'agents', 'GET', '/api/builder/sessions/:id'),
  f('builder.message', 'agents', 'POST', '/api/builder/sessions/:id/messages'),
  f('builder.stop', 'agents', 'POST', '/api/builder/sessions/:id/stop'),
  f('builder.reject', 'agents', 'POST', '/api/builder/sessions/:id/reject'),
  f('builder.apply', 'agents', 'POST', '/api/builder/sessions/:id/apply'),
  f('builder.archive', 'agents', 'POST', '/api/builder/sessions/:id/archive'),
  f('builder.identify', 'agents', 'POST', '/api/builder/sessions/:id/identify'),
  f('builder.seen', 'agents', 'POST', '/api/builder/sessions/:id/seen'),
  // model providers
  f('providers.get', 'settings', 'GET', '/api/providers'),
  f('providers.save', 'settings', 'PUT', '/api/providers'),
  f('providers.test', 'settings', 'POST', '/api/providers/test'),
  f('providers.setRoles', 'settings', 'PUT', '/api/providers/roles'),
  f('providers.schemas', 'settings', 'GET', '/api/providers/schemas'),
  f('providers.registry', 'settings', 'GET', '/api/providers/registry'),
  f('providers.signinFlows', 'settings', 'GET', '/api/providers/signin'),
  f('providers.remove', 'settings', 'DELETE', '/api/providers/:id'),
  f('providers.models', 'settings', 'GET', '/api/providers/:id/models'),
  f('providers.connect', 'settings', 'POST', '/api/providers/:id/connect/start'),
  f('providers.addKey', 'settings', 'POST', '/api/providers/:id/key'),
  // memory and knowledge
  f('memory.overview', 'knowledge', 'GET', '/api/memory'),
  f('memory.decideAll', 'knowledge', 'POST', '/api/memory'),
  f('memory.get', 'knowledge', 'GET', '/api/memory/:agent'),
  f('memory.decide', 'knowledge', 'POST', '/api/memory/:agent/proposals/:id'),
  f('knowledge.list', 'knowledge', 'GET', '/api/knowledge'),
  f('knowledge.addSource', 'knowledge', 'POST', '/api/knowledge/sources'),
  f('knowledge.updateSource', 'knowledge', 'PUT', '/api/knowledge/sources/:id'),
  f('knowledge.removeSource', 'knowledge', 'DELETE', '/api/knowledge/sources/:id'),
  f('knowledge.indexSource', 'knowledge', 'POST', '/api/knowledge/sources/:id/index'),
  f('knowledge.indexAll', 'knowledge', 'POST', '/api/knowledge/index'),
  f('knowledge.job', 'knowledge', 'GET', '/api/knowledge/jobs/:id'),
  f('knowledge.test', 'knowledge', 'POST', '/api/knowledge/test'),
  f('knowledge.check', 'knowledge', 'POST', '/api/knowledge/check'),
  f('knowledge.upload', 'knowledge', 'POST', '/api/knowledge/uploads'),
  // the gateway
  f('gateway.status', 'gateway', 'GET', '/api/connector'),
  f('gateway.pairing', 'gateway', 'POST', '/api/connector/pairing'),
  f('gateway.secrets', 'gateway', 'GET', '/api/connector/secrets'),
  f('gateway.setSecret', 'gateway', 'POST', '/api/connector/secrets'),
  f('gateway.sandbox', 'gateway', 'GET', '/api/connector/sandbox'),
  f('gateway.setSandbox', 'gateway', 'PUT', '/api/connector/sandbox'),
  f('gateway.placement', 'gateway', 'PUT', '/api/connector/placement'),
  f('gateway.packages', 'gateway', 'GET', '/api/connector/packages'),
  f('gateway.removePackage', 'gateway', 'DELETE', '/api/connector/packages/:id'),
  f('gateway.dependencies', 'gateway', 'PUT', '/api/connector/packages/policy'),
  f('gateway.sbom', 'gateway', 'GET', '/api/connector/packages/sbom'),
  f('gateway.demoSwitch', 'gateway', 'POST', '/api/connector/demo-switch'),
  f('gateway.disconnect', 'gateway', 'DELETE', '/api/connector/:id'),
  // deploys: ALM providers, gateway deploys and changes, deploy files, go live, cloud accounts
  f('alm.providers', 'deploy', 'GET', '/api/alm/providers'),
  f('alm.connect', 'deploy', 'POST', '/api/alm/:provider/connect'),
  f('alm.disconnect', 'deploy', 'DELETE', '/api/alm/:provider'),
  f('alm.identity', 'deploy', 'GET', '/api/alm/:provider/identity'),
  f('alm.identityLink', 'deploy', 'POST', '/api/alm/:provider/identity'),
  f('alm.identityUnlink', 'deploy', 'DELETE', '/api/alm/:provider/identity'),
  f('gateway.deploy', 'deploy', 'POST', '/api/connector/:id/deploy'),
  f('gateway.deploys', 'deploy', 'GET', '/api/connector/:id/deploys'),
  f('gateway.deployOne', 'deploy', 'GET', '/api/connector/:id/deploys/:deployId'),
  f('gateway.change', 'deploy', 'POST', '/api/connector/:id/change'),
  f('deploy.targets', 'deploy', 'GET', '/api/deploy/targets'),
  f('deploy.latest', 'deploy', 'GET', '/api/deploy/latest'),
  f('deploy.components', 'deploy', 'GET', '/api/deploy/components'),
  f('deploy.render', 'deploy', 'GET', '/api/deploy/:target'),
  f('deploy.goLive', 'deploy', 'GET', '/api/golive'),
  f('cloudAccounts.list', 'deploy', 'GET', '/api/cloud-accounts'),
  f('cloudAccounts.add', 'deploy', 'POST', '/api/cloud-accounts'),
  f('cloudAccounts.remove', 'deploy', 'DELETE', '/api/cloud-accounts/:id'),
  // environments and runtimes
  f('environments.list', 'environments', 'GET', '/api/environments'),
  f('environments.org', 'environments', 'GET', '/api/org/environments'),
  f('environments.setOrg', 'environments', 'PUT', '/api/org/environments'),
  f('environments.defined', 'environments', 'GET', '/api/org/environments/defined'),
  f('environments.put', 'environments', 'PUT', '/api/org/environments/:name'),
  f('environments.delete', 'environments', 'DELETE', '/api/org/environments/:name'),
  f('environment.protected', 'environments', 'PUT', '/api/org/environments/:name/protected'),
  f('environments.runtimes', 'environments', 'GET', '/api/org/runtimes'),
  f('environments.stats', 'environments', 'GET', '/api/stats/environments'),
  // engine, health, monitor, feature flags
  f('engine.settings', 'settings', 'GET', '/api/engine-settings'),
  f('engine.runtime', 'settings', 'GET', '/api/engine/runtime'),
  f('engine.setRuntime', 'settings', 'PUT', '/api/engine/runtime'),
  f('health.get', 'settings', 'GET', '/api/health'),
  f('health.services', 'settings', 'GET', '/api/services'),
  f('health.version', 'settings', 'GET', '/api/version'),
  f('health.reachability', 'settings', 'GET', '/api/reachability'),
  f('health.runtimeConfig', 'settings', 'GET', '/api/runtime-config'),
  f('monitor.stats', 'settings', 'GET', '/api/stats'),
  f('monitor.summary', 'settings', 'GET', '/api/stats/summary'),
  f('monitor.organization', 'settings', 'GET', '/api/stats/organization'),
  f('flags.get', 'settings', 'GET', '/api/features'),
  // the Inbox, hand-off teams, channels
  f('inbox.list', 'chat', 'GET', '/api/inbox'),
  f('inbox.get', 'chat', 'GET', '/api/inbox/:id'),
  f('inbox.read', 'chat', 'POST', '/api/inbox/:id/read'),
  f('inbox.pick', 'chat', 'POST', '/api/inbox/:id/pick'),
  f('inbox.close', 'chat', 'POST', '/api/inbox/:id/close'),
  f('inbox.reply', 'chat', 'POST', '/api/inbox/:id/messages'),
  f('inbox.handBack', 'chat', 'POST', '/api/inbox/:id/handback'),
  f('inbox.decide', 'chat', 'POST', '/api/inbox/:id/decision'),
  f('inbox.files', 'chat', 'GET', '/api/inbox/:id/files'),
  f('inbox.park', 'chat', 'POST', '/api/inbox'),
  f('inbox.result', 'chat', 'POST', '/api/inbox/:id/result'),
  f('teams.list', 'chat', 'GET', '/api/teams'),
  f('teams.saveAll', 'chat', 'PUT', '/api/teams'),
  f('teams.sync', 'chat', 'POST', '/api/teams/sync'),
  f('teams.save', 'chat', 'PUT', '/api/teams/:id'),
  f('teams.remove', 'chat', 'DELETE', '/api/teams/:id'),
  f('teams.members', 'chat', 'GET', '/api/teams/:id/members'),
  f('teams.setMembers', 'chat', 'PUT', '/api/teams/:id/members'),
  f('teams.changeMembers', 'chat', 'PATCH', '/api/teams/:id/members'),
  f('teams.notify', 'chat', 'GET', '/api/teams/:id/notify'),
  f('teams.setNotify', 'chat', 'PUT', '/api/teams/:id/notify/:channel'),
  f('teams.removeNotify', 'chat', 'DELETE', '/api/teams/:id/notify/:channel'),
  f('channels.get', 'chat', 'GET', '/api/channels/:kind'),
  f('channels.connect', 'chat', 'POST', '/api/channels/:kind/connect'),
  f('channels.disconnect', 'chat', 'DELETE', '/api/channels/:kind'),
  // skills, the organization's shared copies
  f('skills.list', 'skills', 'GET', '/api/skills'),
  f('skills.create', 'skills', 'POST', '/api/skills'),
  f('skills.sources', 'skills', 'GET', '/api/skills/sources'),
  f('skills.browse', 'skills', 'POST', '/api/skills/browse'),
  f('skills.import', 'skills', 'POST', '/api/skills/import'),
  f('shared.copies', 'skills', 'GET', '/api/shared'),
  f('shared.changes', 'skills', 'GET', '/api/shared/:kind/:name/changes'),
  f('shared.take', 'skills', 'POST', '/api/shared/:kind/:name/take'),
  f('shared.keep', 'skills', 'POST', '/api/shared/:kind/:name/keep'),
  f('shared.copy', 'skills', 'POST', '/api/shared/:kind/:name/copy'),
  // tools and MCP servers
  f('tools.list', 'tools', 'GET', '/api/tools'),
  f('tools.save', 'tools', 'POST', '/api/tools'),
  f('tools.test', 'tools', 'POST', '/api/tools/:name/test'),
  f('mcp.servers', 'tools', 'GET', '/api/actions'),
  f('mcp.reconnect', 'tools', 'POST', '/api/actions/reconnect'),
  f('mcp.addServer', 'tools', 'POST', '/api/actions/servers'),
  f('mcp.signIn', 'tools', 'POST', '/api/actions/servers/:name/sign-in'),
  f('mcp.signOut', 'tools', 'DELETE', '/api/actions/servers/:name/sign-in'),
  // the Gallery
  f('gallery.templates', 'agents', 'GET', '/api/catalog/templates'),
  f('gallery.snapshot', 'agents', 'POST', '/api/catalog/snapshot'),
  f('gallery.submit', 'agents', 'POST', '/api/catalog/submissions'),
  f('gallery.create', 'agents', 'POST', '/api/catalog/create'),
  f('gallery.import', 'agents', 'POST', '/api/catalog/import'),
  f('gallery.orgTemplates', 'agents', 'GET', '/api/org/catalog/templates'),
  f('gallery.replaces', 'agents', 'GET', '/api/org/catalog/replaces'),
  f('gallery.unpublish', 'agents', 'POST', '/api/org/catalog/templates/:id/unpublish'),
  f('gallery.hide', 'agents', 'POST', '/api/org/catalog/templates/:id/hide'),
  f('gallery.show', 'agents', 'POST', '/api/org/catalog/templates/:id/show'),
  f('gallery.package', 'agents', 'GET', '/api/org/catalog/templates/:id/package'),
  f('gallery.submissions', 'agents', 'GET', '/api/org/catalog/submissions'),
  f('gallery.submission', 'agents', 'GET', '/api/org/catalog/submissions/:id'),
  f('gallery.approve', 'agents', 'POST', '/api/org/catalog/submissions/:id/approve'),
  f('gallery.reject', 'agents', 'POST', '/api/org/catalog/submissions/:id/reject'),
  // the signed roles policy, owner recovery
  f('policy.get', 'settings', 'GET', '/api/policy'),
  f('policy.sync', 'settings', 'POST', '/api/policy/sync'),
  f('policy.import', 'settings', 'POST', '/api/policy/import'),
  f('policy.pending', 'settings', 'GET', '/api/policy/pending'),
  f('policy.approvePending', 'settings', 'POST', '/api/policy/pending/:id/approve'),
  f('policy.rejectPending', 'settings', 'POST', '/api/policy/pending/:id/reject'),
  f('policy.scheduled', 'settings', 'GET', '/api/policy/scheduled'),
  f('policy.cancelScheduled', 'settings', 'POST', '/api/policy/scheduled/:id/cancel'),
  f('policy.recover', 'settings', 'POST', '/api/policy/recover'),
  f('policy.endRecovery', 'settings', 'POST', '/api/policy/recover/end'),
  // tests
  f('tests.list', 'agents', 'GET', '/api/tests'),
  f('tests.estimate', 'agents', 'GET', '/api/tests/run'),
  f('tests.start', 'agents', 'POST', '/api/tests/run'),
  f('tests.run', 'agents', 'GET', '/api/tests/runs/:id'),
  f('tests.deleteRun', 'agents', 'DELETE', '/api/tests/runs/:id'),
  f('tests.case', 'agents', 'GET', '/api/tests/cases/:name'),
  f('tests.job', 'agents', 'GET', '/api/tests/jobs/:id'),
  // webhooks
  f('webhooks.list', 'settings', 'GET', '/api/webhooks'),
  f('webhooks.add', 'settings', 'POST', '/api/webhooks'),
  f('webhooks.deliveries', 'settings', 'GET', '/api/webhooks/deliveries'),
  f('webhooks.delivery', 'settings', 'GET', '/api/webhooks/deliveries/:id'),
  f('webhooks.redeliver', 'settings', 'POST', '/api/webhooks/deliveries/:id/redeliver'),
  f('webhooks.update', 'settings', 'PATCH', '/api/webhooks/:id'),
  f('webhooks.remove', 'settings', 'DELETE', '/api/webhooks/:id'),
  f('webhooks.rotate', 'settings', 'POST', '/api/webhooks/:id/rotate'),
  f('webhooks.test', 'settings', 'POST', '/api/webhooks/:id/test'),
  // feature telemetry's own events route (never counted as a call: its events are the count)
  f('telemetry.events', 'settings', 'POST', '/api/telemetry'),
];

/** The feature id of the events route; the recorder does not count calls to it. */
export const TELEMETRY_EVENTS_FEATURE = 'telemetry.events';
/** A route feature's id: dotted words, each starting with a lower-case letter. */
export const TELEMETRY_ROUTE_FEATURE_RE = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$/;
/** A client-only feature (POST /api/telemetry): a console screen (`screen:…`) or a CLI command that runs locally
 *  (`cmd:…`; a command that calls the server is counted by its route). Only the ids listed in TELEMETRY_SCREENS and
 *  TELEMETRY_COMMANDS are kept: never a free-form id, so no agent name, project slug or other value can travel in one. */
export interface TelemetryLocalFeature { id: string; area: TelemetryArea }
/** The form every listed id has: lower-case words and hyphens, dotted, at most TELEMETRY_EVENT_FEATURE_MAX characters. */
export const TELEMETRY_EVENT_FEATURE_RE = /^(screen|cmd):[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$/;
export const TELEMETRY_EVENT_FEATURE_MAX = 64;

const l = (id: string, area: TelemetryArea): TelemetryLocalFeature => ({ id, area });
/** The console's screens: its pages and their tabs (one id per screen, never the agent, file or item it shows). */
export const TELEMETRY_SCREENS: readonly TelemetryLocalFeature[] = [
  l('screen:new', 'agents'),
  l('screen:agent.chat', 'agents'), l('screen:agent.steps', 'agents'), l('screen:agent.use', 'agents'), l('screen:agent.test', 'agents'),
  l('screen:agent.knowledge', 'knowledge'), l('screen:agent.file', 'agents'), l('screen:agent.live', 'deploy'),
  l('screen:settings.general', 'settings'), l('screen:settings.profile', 'settings'), l('screen:settings.domains', 'settings'), l('screen:settings.keys', 'settings'),
  l('screen:settings.runtime', 'settings'), l('screen:settings.orchestration', 'settings'), l('screen:settings.models', 'settings'),
  l('screen:skills', 'skills'), l('screen:skills.list', 'skills'), l('screen:skills.files', 'skills'),
  l('screen:actions', 'tools'), l('screen:actions.servers', 'tools'), l('screen:actions.json', 'tools'), l('screen:actions.tools', 'tools'),
  l('screen:memory', 'knowledge'), l('screen:knowledge', 'knowledge'),
  l('screen:deploy', 'deploy'), l('screen:deploy.environments', 'environments'), l('screen:deploy.deployments', 'deploy'),
  l('screen:teams', 'chat'), l('screen:embed', 'settings'), l('screen:inbox', 'chat'),
  l('screen:requirements', 'agents'), l('screen:tests', 'agents'), l('screen:gallery', 'agents'),
];
/** The CLI's commands that run locally (no server call). `cmd:connect.channel` is one id for every channel (the channel's
 *  name is never sent). */
export const TELEMETRY_COMMANDS: readonly TelemetryLocalFeature[] = [
  l('cmd:help', 'settings'), l('cmd:version', 'settings'), l('cmd:completion', 'settings'), l('cmd:config', 'settings'), l('cmd:sso.steps', 'settings'),
  l('cmd:connect.models', 'settings'), l('cmd:connect.channel', 'chat'), l('cmd:gateway.stop', 'gateway'), l('cmd:gateway.logs', 'gateway'),
];

const LOCAL_AREA = new Map([...TELEMETRY_SCREENS, ...TELEMETRY_COMMANDS].map((x) => [x.id, x.area]));
/** Whether an id may be sent to POST /api/telemetry: listed in TELEMETRY_SCREENS or TELEMETRY_COMMANDS. */
export const isTelemetryEventFeature = (id: string): boolean => LOCAL_AREA.has(id);

const AREA_BY_ID = new Map(TELEMETRY_FEATURES.map((x) => [x.id, x.area]));
/** A feature's area: the route table's, or the screens' and commands' lists; null for an id in none of them. */
export function telemetryAreaOf(id: string): TelemetryArea | null {
  return AREA_BY_ID.get(id) ?? LOCAL_AREA.get(id) ?? null;
}

/** The path the table is written in: no query, no hosted `/console` prefix, no hosted widget `/chat/:org` or embedded
 *  builder `/builder/:org` prefix, `/api/account/orgs/:org/…` read as `/api/org/…`. */
export function telemetryPathOf(url: string): string {
  let p = url.split(/[?#]/)[0];
  const embedded = /^\/(?:chat|builder)\/[^/]+(\/api\/.*)$/.exec(p);
  if (embedded) p = embedded[1];
  if (p.startsWith('/console/api/')) p = p.slice('/console'.length);
  const acct = /^\/api\/account\/orgs\/[^/]+(\/.*)?$/.exec(p);
  if (acct) p = `/api/org${acct[1] ?? ''}`;
  return p.length > 1 ? cutEnd(p, '/') : p;
}

const SEGS = TELEMETRY_FEATURES.map((x) => ({ x, segs: x.path.split('/').slice(1) }));
/** The feature a request is, or null (a route not in the table: not counted). The most literal
 *  template wins (`/api/connector/pairing` before `/api/connector/:id`). */
export function telemetryFeatureOf(method: string, url: string): TelemetryFeature | null {
  const m = method.toUpperCase();
  const segs = telemetryPathOf(url).split('/').slice(1);
  let best: TelemetryFeature | null = null;
  let bestScore = -1;
  for (const { x, segs: t } of SEGS) {
    if (x.method !== m) continue;
    const rest = t[t.length - 1] === '*';
    if (rest ? segs.length < t.length : segs.length !== t.length) continue;
    let score = 0;
    let ok = true;
    for (let i = 0; i < t.length && ok; i++) {
      if (rest && i === t.length - 1) break;
      if (t[i].startsWith(':')) ok = segs[i].length > 0;
      else if (t[i] === segs[i]) score++;
      else ok = false;
    }
    if (ok && score > bestScore) { best = x; bestScore = score; }
  }
  return best;
}

/** How an answer's status counts. 0: no answer (a network error). */
export const telemetryOutcomeOf = (status: number): TelemetryOutcome => (status >= 200 && status < 400 ? 'ok' : status === 401 || status === 403 || status === 429 ? 'refused' : 'error');
export const telemetrySpeedOf = (ms: number): TelemetrySpeed => (ms >= TELEMETRY_SLOW_MS ? 'slow' : 'fast');

// ---- what is counted --------------------------------------------------------------------------------------------------------
/** A UTC day, YYYY-MM-DD. */
export type TelemetryDay = string;
/** One counter: the calls of one feature on one day from one surface and client version, with one outcome and speed.
 *  `people`: distinct people among them (by their hash). The key is every field but calls, people and who. */
export interface TelemetryCounter {
  day: TelemetryDay;
  org: string;
  feature: string;
  area: TelemetryArea;
  surface: TelemetrySurface;
  clientVersion: string;
  outcome: TelemetryOutcome;
  speed: TelemetrySpeed;
  calls: number;
  people: number;
}
/** A counter as it travels up in a heartbeat: no `org` (control takes it from the licence or the intake route, never from
 *  the body); `who`: the people's hashes (at most TELEMETRY_WHO_MAX, so control can count distinct people over a period). */
export interface TelemetryCounterWire extends Omit<TelemetryCounter, 'org'> { who?: string[] }
export const TELEMETRY_WHO_MAX = 100;

// ---- the events route: POST /api/telemetry ------------------------------------------------------------------------------------
export const TELEMETRY_EVENTS_PATH = '/api/telemetry';
/** One client-only event; `count`: the same event this many times (default 1). It carries no time: an event counts on the
 *  server's day when it arrives (a client's clock is never trusted). */
export interface TelemetryEvent { feature: string; count?: number }
/** The body: a batch, sent at most every TELEMETRY_FLUSH_MS and when the page or process ends; dropped when offline (never
 *  retried, never stored on disk). The surface and version come from the client tag, the person from the sign-in. */
export interface TelemetryEventsBody { events: TelemetryEvent[] }
export const TELEMETRY_EVENTS_MAX = 50;
export const TELEMETRY_EVENT_COUNT_MAX = 1000;
export const TELEMETRY_EVENTS_BODY_MAX_BYTES = 16_384;
export const TELEMETRY_FLUSH_MS = 30_000;
/** The answer is always 204 with no body for any JSON body (also when telemetry is off for the organization: then nothing
 *  is kept), so a client never waits on it or shows an error. 400 only for a body that is not JSON or is over
 *  TELEMETRY_EVENTS_BODY_MAX_BYTES. */
export const TELEMETRY_EVENTS_STATUS = 204;

/** How the server reads a body: the first TELEMETRY_EVENTS_MAX events whose feature is listed (isTelemetryEventFeature;
 *  route ids and unknown ids are dropped, since routes are counted only by the server's recorder), each count a whole
 *  number from 1 to TELEMETRY_EVENT_COUNT_MAX (default 1); any other field is ignored. Never throws. */
export function telemetryEventsOf(body: unknown): Array<{ feature: string; count: number }> {
  const events = body && typeof body === 'object' && Array.isArray((body as { events?: unknown }).events) ? (body as { events: unknown[] }).events : [];
  const out: Array<{ feature: string; count: number }> = [];
  for (const e of events.slice(0, TELEMETRY_EVENTS_MAX)) {
    const feature = e && typeof e === 'object' ? (e as { feature?: unknown }).feature : undefined;
    if (typeof feature !== 'string' || !isTelemetryEventFeature(feature)) continue;
    const raw = Number((e as { count?: unknown }).count ?? 1);
    if (!Number.isFinite(raw) || raw < 1) continue;
    out.push({ feature, count: Math.min(TELEMETRY_EVENT_COUNT_MAX, Math.floor(raw)) });
  }
  return out;
}

/** The one client-side sender (core `@agentkubeapp/core/http` createTelemetryTracker; the console, the CLI and the SDK use
 *  it): it batches events and posts them through routes.ts `telemetryEvents`. */
export interface TelemetryTracker {
  /** Queue one event (an id from TELEMETRY_SCREENS or TELEMETRY_COMMANDS; anything else is ignored). Never throws. */
  track(feature: string, count?: number): void;
  /** Send what is queued now (the page is hidden, the process exits). Never rejects. */
  flush(): Promise<void>;
}
export interface TelemetryTrackerOptions {
  /** Off: track does nothing (a test, or a client told not to send). */
  enabled?: () => boolean;
  flushMs?: number;
  now?: () => Date;
}

// ---- the heartbeat: schema 3 --------------------------------------------------------------------------------------------------
/** Schema 3 adds `features`; schema 2 (no `features`) is still accepted. */
export const TELEMETRY_HEARTBEAT_SCHEMA = 3;
export const TELEMETRY_HEARTBEAT_SCHEMAS_ACCEPTED: readonly number[] = [2, 3];
/** The `features` block of a heartbeat's counts (self-hosted, POST /v1/heartbeat) and of the hosted heartbeat (POST
 *  /v1/orgs/:id/hosted-heartbeat, which may carry only `features`; then the organization's last counts stay as they are).
 *  The last complete UTC days (never today), oldest first, at most TELEMETRY_HEARTBEAT_DAYS_MAX days and
 *  TELEMETRY_HEARTBEAT_ROWS_MAX rows; a sender keeps no day longer. A block replaces what the same sender sent for the same
 *  days, so sending a day again never counts it twice and nothing needs an acknowledgement. Absent when telemetry is off
 *  for the organization. */
export interface TelemetryFeaturesBlock {
  /** The feature table's size on the sender (staff see when a runtime is older than the server's table). */
  table: number;
  from: TelemetryDay;
  to: TelemetryDay;
  /** Hosted: the sending instance's stable id. Self-hosted: not sent (control uses the runtime's id). */
  source?: string;
  rows: TelemetryCounterWire[];
}
export const TELEMETRY_HEARTBEAT_DAYS_MAX = 7;
export const TELEMETRY_HEARTBEAT_ROWS_MAX = 5000;

// ---- on and off -----------------------------------------------------------------------------------------------------------------
/** Per organization, set by AgentKubeApp staff (never by the customer). The licence check-in reply (self-hosted) always
 *  carries it; the organization's status (hosted) carries `featureTelemetry: false` only when off and omits it when on.
 *  Absent (on, or an older control plane): on. Read it only through telemetryOn. Off: the recorder counts nothing, the
 *  heartbeat sends no `features`, POST /api/telemetry answers 204 and keeps nothing. */
export interface TelemetryOrgFlag { featureTelemetry?: boolean }
export const telemetryOn = (f: TelemetryOrgFlag | null | undefined): boolean => f?.featureTelemetry !== false;

/** What is never sent, for the public page (the same list as this file's header). */
export const TELEMETRY_NEVER_SENT: readonly string[] = [
  'request and answer bodies', 'prompts, messages and transcripts', 'file names and file contents',
  'agent names (unless the organization turned on telemetry.share_agent_names)', 'emails or other personal data (a person is a salted, per-organization hash)',
  'keys, tokens and secrets', 'URL path values and query strings (the route template is the feature)', 'IP addresses',
];
