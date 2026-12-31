// Every route the SDK (core) and the console (@agentkubeapp/client) call, written once: the method, the path and, where
// both send the same, the body. Each function takes the Transport it is sent through and the answer's type as its type
// argument; core's api-*.ts and the console's client wrap them with their own types. Fetch only, no Node.js module.
import { enc, encPath, type CallOptions, type Transport } from './transport.js';
import type { SkillBrowseAnswer, SkillBrowseRequest, SkillImportAnswer, SkillImportRequest, SkillSourcesAnswer, AgentChatView } from './types.js';
import type {
  AlmConnectAnswer, AlmDisconnectAnswer, AlmIdentity, AlmIdentityLinkAnswer, AlmIdentityUnlinkAnswer, AlmProvidersAnswer, AuditAnswer, AuditExportFormat, AuditQuery, EnvironmentProtectedAnswer, EnvironmentProtectedBody,
  GatewayChangeAnswer, GatewayChangeBody, GatewayDeployAnswer, GatewayDeploysAnswer, ProjectRoleBody, SealedValue, StartDeployAnswer, StartDeployBody, TelemetryEventsBody,
} from '@agentkubeapp/spec';

// ---- sign-in, access and keys -----------------------------------------------------------------------------------------
/** GET /api/auth/me: the signed-in person, their role and permissions. */
export const authMe = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/auth/me');
/** POST /api/cli/token: the CLI's sign-in code exchanged for its token. */
export const cliToken = <T = unknown>(t: Transport, body: unknown) => t.call<T>('POST', '/api/cli/token', body);
/** DELETE /api/cli/token: revoke this CLI's token. */
export const revokeCliToken = <T = unknown>(t: Transport) => t.call<T>('DELETE', '/api/cli/token');
/** GET /api/access (`view`: with the console's words and switches). */
export const access = <T = unknown>(t: Transport, o: { view?: boolean } = {}) => t.call<T>('GET', `/api/access${o.view ? '?view=1' : ''}`);
export const putAllowedOrigins = <T = unknown>(t: Transport, allowed_origins: string[]) => t.call<T>('PUT', '/api/access/origins', { allowed_origins });
export const setEnforceOrigins = <T = unknown>(t: Transport, on: boolean) => t.call<T>('PUT', '/api/access/origins', { enforce_origins: on });
export const addAccessOrigin = <T = unknown>(t: Transport, origin: string) => t.call<T>('POST', '/api/access/origins', { add: origin });
export const removeAccessOrigin = <T = unknown>(t: Transport, origin: string) => t.call<T>('POST', '/api/access/origins', { remove: origin });
export const createAccessKey = <T = unknown>(t: Transport, body: unknown) => t.call<T>('POST', '/api/access/keys', body);
/** Revoke by the key's id, never its value. */
export const revokeAccessKey = <T = unknown>(t: Transport, id: string) => t.call<T>('DELETE', `/api/access/keys/${enc(id)}`);
/** A key's "may sign people in to the builder" switch. */
export const setKeyBuilderSignin = <T = unknown>(t: Transport, id: string, on: boolean) => t.call<T>('PUT', `/api/access/keys/${enc(id)}/builder-signin`, { on });
/** Embedding the builder on other sites, on or off; and a new public key for it. */
export const setEmbedBuilder = <T = unknown>(t: Transport, on: boolean) => t.call<T>('PUT', '/api/access/embed', { embed_builder: on });
export const rotateEmbedKey = <T = unknown>(t: Transport) => t.call<T>('POST', '/api/access/embed/rotate');
/** GET /api/access/roles-table: the sections and every role's cells. */
export const rolesTable = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/access/roles-table');
/** POST /api/widget/tokens: a short-lived signed token for one user of a site. */
export const createWidgetToken = <T = unknown>(t: Transport, body: unknown) => t.call<T>('POST', '/api/widget/tokens', body);

// ---- the organization: members and groups -----------------------------------------------------------------------------
/** The organization's account routes (hosted): /api/account/orgs/<org><p>. */
export const accountPath = (org: string, p: string) => `/api/account/orgs/${enc(org)}${p}`;
/** The one organization route shape, the same hosted and self-hosted: /api/org<p>. */
export const ORG_PATH = '/api/org';
/** Members and groups under `prefix`: accountPath(org, '') or ORG_PATH. */
export const orgMembers = <T = unknown>(t: Transport, prefix: string, o?: CallOptions) => t.call<T>('GET', `${prefix}/members`, undefined, o);
export const inviteOrgMember = <T = unknown>(t: Transport, prefix: string, body: unknown) => t.call<T>('POST', `${prefix}/members`, body);
export const updateOrgMember = <T = unknown>(t: Transport, prefix: string, email: string, patch: unknown) => t.call<T>('PATCH', `${prefix}/members/${enc(email)}`, patch);
export const removeOrgMember = <T = unknown>(t: Transport, prefix: string, email: string) => t.call<T>('DELETE', `${prefix}/members/${enc(email)}`);
export const orgGroups = <T = unknown>(t: Transport, prefix: string) => t.call<T>('GET', `${prefix}/groups`);
export const orgGroup = <T = unknown>(t: Transport, prefix: string, id: string) => t.call<T>('GET', `${prefix}/groups/${enc(id)}`);
export const createOrgGroup = <T = unknown>(t: Transport, prefix: string, body: unknown) => t.call<T>('POST', `${prefix}/groups`, body);
export const updateOrgGroup = <T = unknown>(t: Transport, prefix: string, id: string, patch: unknown) => t.call<T>('PATCH', `${prefix}/groups/${enc(id)}`, patch);
export const deleteOrgGroup = <T = unknown>(t: Transport, prefix: string, id: string) => t.call<T>('DELETE', `${prefix}/groups/${enc(id)}`);

// ---- single sign-on ---------------------------------------------------------------------------------------------------
export const ssoSettings = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/org/sso');
export const setSso = <T = unknown>(t: Transport, body: unknown) => t.call<T>('PUT', '/api/org/sso', body);
export const removeSso = <T = unknown>(t: Transport) => t.call<T>('DELETE', '/api/org/sso');
export const testSso = <T = unknown>(t: Transport) => t.call<T>('POST', '/api/org/sso/test');
export const ssoGroups = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/org/sso/groups');
export const addSsoGroup = <T = unknown>(t: Transport, group: string, name?: string) => t.call<T>('POST', '/api/org/sso/groups', { group, ...(name ? { name } : {}) });
export const searchSsoGroups = <T = unknown>(t: Transport, q: string) => t.call<T>('GET', `/api/org/sso/groups/search?q=${enc(q)}`);
export const removeSsoGroup = <T = unknown>(t: Transport, group: string) => t.call<T>('DELETE', `/api/org/sso/groups/${enc(group)}`);
export const trustedApps = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/org/sso/trusted-apps');
export const addTrustedApp = <T = unknown>(t: Transport, app: string) => t.call<T>('POST', '/api/org/sso/trusted-apps', { app });
export const removeTrustedApp = <T = unknown>(t: Transport, app: string) => t.call<T>('DELETE', `/api/org/sso/trusted-apps/${enc(app)}`);
// MCP sign-in: Settings › Models and providers › Connected apps and the "AI apps allowed" switch (hosted; a server without them answers 404)
/** GET /api/oauth/apps (`all`: everyone's in the organization, Owner or Admin). */
export const connectedApps = <T = unknown>(t: Transport, o: { all?: boolean } = {}) => t.call<T>('GET', `/api/oauth/apps${o.all ? '?all=1' : ''}`);
/** DELETE /api/oauth/apps/:id: revoke a connection (your own; an Owner or Admin: anyone's). */
export const revokeConnectedApp = <T = unknown>(t: Transport, id: string) => t.call<T>('DELETE', `/api/oauth/apps/${enc(id)}`);
/** GET /api/org/ai-apps: the switch, the scopes apps may ask for, the Owners. */
export const aiApps = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/org/ai-apps');
/** PUT /api/org/ai-apps { on, scopes? }: an Owner only; off revokes every connection. */
export const setAiApps = <T = unknown>(t: Transport, body: { on: boolean; scopes?: string[] }) => t.call<T>('PUT', '/api/org/ai-apps', body);

// ---- projects, their repository and requirements ----------------------------------------------------------------------
export const projects = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/projects');
export const project = <T = unknown>(t: Transport, slug: string) => t.call<T>('GET', `/api/projects/${enc(slug)}`);
export const createProject = <T = unknown>(t: Transport, body: unknown) => t.call<T>('POST', '/api/projects', body);
export const updateProject = <T = unknown>(t: Transport, slug: string, patch: unknown) => t.call<T>('PATCH', `/api/projects/${enc(slug)}`, patch);
export const projectRepo = <T = unknown>(t: Transport, slug: string) => t.call<T>('GET', `/api/projects/${enc(slug)}/repo`);
export const projectRepoChoices = <T = unknown>(t: Transport, slug: string) => t.call<T>('GET', `/api/projects/${enc(slug)}/repo/choices`);
/** Connect: point the project at the repository and move its files there. */
export const connectProjectRepo = <T = unknown>(t: Transport, slug: string, body: object) => t.call<T>('PUT', `/api/projects/${enc(slug)}/repo`, { ...body, move: true });
/** Disconnect: move the files back into the organization repository and drop the pointer. */
export const disconnectProjectRepo = <T = unknown>(t: Transport, slug: string) => t.call<T>('DELETE', `/api/projects/${enc(slug)}/repo?move=1`);
export const requirements = <T = unknown>(t: Transport, slug: string) => t.call<T>('GET', `/api/projects/${enc(slug)}/requirements`);
export const putRequirements = <T = unknown>(t: Transport, slug: string, text: string, message?: string) => t.call<T>('PUT', `/api/projects/${enc(slug)}/requirements`, { text, ...(message ? { message } : {}) });

// ---- the repository's folder and files --------------------------------------------------------------------------------
/** GET /api/folder (`view`: org or project, the Repository's grouping). */
export const folder = <T = unknown>(t: Transport, view?: string, o?: CallOptions) => t.call<T>('GET', `/api/folder${view ? `?view=${view}` : ''}`, undefined, o);
/** A repository file's route. */
export const filePath = (path: string) => `/api/files/${encPath(path)}`;
/** How the Repository's Viewer shows a file (`entry`: a file inside a zip). */
export const previewFilePath = (path: string, entry?: string) => `${filePath(path)}?preview=1${entry ? `&entry=${enc(entry)}` : ''}`;
export const getFile = <T = unknown>(t: Transport, path: string) => t.call<T>('GET', filePath(path));
/** A file with the Repository editor's view of it. */
export const getFileView = <T = unknown>(t: Transport, path: string) => t.call<T>('GET', `${filePath(path)}?view=1`);
export const previewFile = <T = unknown>(t: Transport, path: string, entry?: string) => t.call<T>('GET', previewFilePath(path, entry));
/** PUT /api/files/<path> with `{ content, … }`. */
export const putFile = <T = unknown>(t: Transport, path: string, body: unknown) => t.call<T>('PUT', filePath(path), body);
export const deleteFile = <T = unknown>(t: Transport, path: string) => t.call<T>('DELETE', filePath(path));
export const applyFile = <T = unknown>(t: Transport, body: unknown) => t.call<T>('POST', '/api/files/apply', body);

// ---- agents -----------------------------------------------------------------------------------------------------------
export const agents = <T = unknown>(t: Transport, o?: CallOptions) => t.call<T>('GET', '/api/agents', undefined, o);
export const agent = <T = unknown>(t: Transport, name: string) => t.call<T>('GET', `/api/agents/${enc(name)}`);
/** The agent with its conversations, Inbox items and (unless `keepMemory`) memory; `keepSessions` keeps the conversations. */
export const deleteAgent = <T = unknown>(t: Transport, name: string, o: { keepMemory?: boolean; keepSessions?: boolean } = {}) => {
  const q = [o.keepMemory ? 'keepMemory=1' : '', o.keepSessions ? 'keep=sessions' : ''].filter(Boolean).join('&');
  return t.call<T>('DELETE', `/api/agents/${enc(name)}${q ? `?${q}` : ''}`);
};
export const agentPackages = <T = unknown>(t: Transport, name: string) => t.call<T>('GET', `/api/agents/${enc(name)}/packages`);
export const removeAgentPackages = <T = unknown>(t: Transport, name: string, tool: string) => t.call<T>('DELETE', `/api/agents/${enc(name)}/packages/${enc(tool)}`);
export const agentSteps = <T = unknown>(t: Transport, name: string) => t.call<T>('GET', `/api/agents/${enc(name)}/steps`);
export const saveAgentSteps = <T = unknown>(t: Transport, name: string, body: unknown) => t.call<T>('PUT', `/api/agents/${enc(name)}/steps`, body);
export const agentKnowledge = <T = unknown>(t: Transport, name: string) => t.call<T>('GET', `/api/agents/${enc(name)}/knowledge`);
export const attachAgentKnowledge = <T = unknown>(t: Transport, name: string, source: string) => t.call<T>('POST', `/api/agents/${enc(name)}/knowledge/attach`, { source });
export const detachAgentKnowledge = <T = unknown>(t: Transport, name: string, source: string) => t.call<T>('POST', `/api/agents/${enc(name)}/knowledge/detach`, { source });
export const agentSchedules = <T = unknown>(t: Transport, name: string) => t.call<T>('GET', `/api/agents/${enc(name)}/schedules`);
/** A2A: the agent's Agent Card (404 while its file does not say `a2a: true`). */
export const agentCard = <T = unknown>(t: Transport, name: string) => t.call<T>('GET', `/api/agents/${enc(name)}/agent-card.json`);
/** Pause or resume one schedule. */
export const setAgentSchedule = <T = unknown>(t: Transport, name: string, id: string, action: 'pause' | 'resume') => t.call<T>('POST', `/api/agents/${enc(name)}/schedules/${enc(id)}/${action}`, {});

// ---- conversations (sessions) and their files -------------------------------------------------------------------------
/** A conversation's route; `raw` sends the id as it is (the console's older calls). */
export const sessionPath = (id: string, raw = false) => `/api/sessions/${raw ? id : enc(id)}`;
/** Where a message is posted; the reply streams back. */
export const sessionMessagesPath = (id: string, raw = false) => `${sessionPath(id, raw)}/messages`;
/** Where an approval (Run / Skip, Approve / Change) is posted; the reply streams like a message. */
export const sessionApprovalPath = (id: string) => `${sessionPath(id)}/approval`;
/** The conversation's live events (a person's replies, the hand back, an Inbox decision). */
export const sessionEventsPath = (id: string) => `${sessionPath(id)}/events`;
/** One file of a conversation (inline for images and PDFs, a download otherwise). */
export const sessionFilePath = (id: string, name: string) => `${sessionPath(id)}/files/${enc(name)}`;
/** Download all (.zip): made on the spot from the conversation's files, folders kept, never saved. */
export const sessionFilesZipPath = (id: string) => `${sessionPath(id)}/files.zip`;
/** How a conversation's file is shown (`entry`: a file inside a zip; `openSite`: the person's yes to opening the website in a
 *  zip a person sent, see ViewAnswer.siteOffer). */
export const sessionFileViewPath = (id: string, name: string, entry?: string, o: { openSite?: boolean } = {}) => {
  const q = [entry ? `entry=${enc(entry)}` : '', o.openSite ? 'openSite=1' : ''].filter(Boolean).join('&');
  return `${sessionFilePath(id, name)}/view${q ? `?${q}` : ''}`;
};
export const createSession = <T = unknown>(t: Transport, body: unknown) => t.call<T>('POST', '/api/sessions', body);
/** GET /api/sessions?<query>. */
export const sessions = <T = unknown>(t: Transport, q: URLSearchParams) => t.call<T>('GET', `/api/sessions?${q.toString()}`);
/** GET /api/sessions/:id (`view`: with the derived view). */
export const session = <T = unknown>(t: Transport, id: string, o: { view?: boolean; raw?: boolean } = {}) => t.call<T>('GET', `${sessionPath(id, o.raw)}${o.view ? '?view=1' : ''}`);
export const deleteSession = <T = unknown>(t: Transport, id: string) => t.call<T>('DELETE', sessionPath(id));
/** Change any of model, effort, mode, folder for this conversation; null clears one. */
/** The same route with the confirmation `continueHere`: a conversation that started in an app continues here, answered by
 *  the organization's model (`model`: the one picked, else the agent's own), on its credits. */
export const continueSessionHere = (t: Transport, id: string, model?: string | null) =>
  t.call<{ settings: Record<string, unknown>; chat?: AgentChatView }>('PATCH', `${sessionPath(id)}/settings`, { model: model ?? null, continueHere: true });
export const sessionSettings = <T = unknown>(t: Transport, id: string, patch: unknown) => t.call<T>('PATCH', `${sessionPath(id)}/settings`, patch);
export const sessionContext = <T = unknown>(t: Transport, id: string) => t.call<T>('GET', `${sessionPath(id)}/context`);
export const clearSessionContext = <T = unknown>(t: Transport, id: string, what: string) => t.call<T>('POST', `${sessionPath(id)}/context/clear`, { what });
/** POST /api/sessions/:id/messages answered as JSON, not a stream: with `role`, one turn saved in a conversation run in
 *  the caller's chat (`settings.model: 'caller'`); no model is called. `from`: the linked chat the turn is the result of
 *  (`failed`: it failed); `decision`: that linked reviewer's decision. */
export const sessionMessage = <T = unknown>(t: Transport, id: string, body: { text: string; role: 'user' | 'assistant'; message?: string; position?: string; step?: number; from?: string; failed?: boolean; decision?: { decision: 'approved' | 'changes'; note?: string; by: { agent: string } } }) => t.call<T>('POST', sessionMessagesPath(id), body);
// run in the chat: the caller's own model plays the agent; AgentKube.app runs its tools and saves the conversation
/** POST /api/sessions/:id/tools/:tool: run one of the agent's own tools (202 `waiting` when it needs an approval). */
export const sessionTool = <T = unknown>(t: Transport, id: string, tool: string, args: Record<string, unknown>, o: { message?: string; position?: string; step?: number; maxFileMb?: number; press?: boolean } = {}) => t.call<T>('POST', `${sessionPath(id)}/tools/${enc(tool)}`, { args, ...(o.press ? { press: true } : {}), ...(o.maxFileMb !== undefined ? { maxFileMb: o.maxFileMb } : {}), ...(o.message ? { message: o.message } : {}), ...(o.position ? { position: o.position } : {}), ...(o.step !== undefined ? { step: o.step } : {}) });
/** Cancel the in-flight turn. */
export const stopSession =<T = unknown>(t: Transport, id: string) => t.call<T>('POST', `${sessionPath(id)}/stop`);
/** Every file of the conversation, newest first. */
export const sessionFiles = <T = unknown>(t: Transport, id: string) => t.call<T>('GET', `${sessionPath(id)}/files`);
/** PUT /api/sessions/:id/files/:name {size, raise?}: ask to send a file in parts (uploads.ts). `raise`: the conversation takes
 *  a file this large from now on (an AI app's own request). */
export const startUpload = <T = unknown>(t: Transport, id: string, name: string, o: { size: number; raise?: boolean }) => t.call<T>('PUT', sessionFilePath(id, name), o);
/** Delete unsaved files. */
export const deleteUnsavedFiles = <T = unknown>(t: Transport, id: string) => t.call<T>('POST', `${sessionPath(id)}/files/delete-unsaved`, {});
/** Save to repository (`path`: else the server's place). */
export const saveSessionFile = <T = unknown>(t: Transport, id: string, name: string, path?: string) => t.call<T>('POST', `${sessionFilePath(id, name)}/save`, path ? { path } : {});
export const viewSessionFile = <T = unknown>(t: Transport, id: string, name: string, entry?: string, o: { openSite?: boolean } = {}) => t.call<T>('GET', sessionFileViewPath(id, name, entry, o));
/** The models in providers.yaml for the message box's picker. */
export const models = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/models');

// ---- the builder ------------------------------------------------------------------------------------------------------
export const builderSessionPath = (id: string, raw = false) => `/api/builder/sessions/${raw ? id : enc(id)}`;
export const builderMessagesPath = (id: string, raw = false) => `${builderSessionPath(id, raw)}/messages`;
export const createBuilderSession = <T = unknown>(t: Transport, body: unknown) => t.call<T>('POST', '/api/builder/sessions', body);
export const builderSession = <T = unknown>(t: Transport, id: string, o: { raw?: boolean } = {}) => t.call<T>('GET', builderSessionPath(id, o.raw));
export const stopBuilderSession = <T = unknown>(t: Transport, id: string) => t.call<T>('POST', `${builderSessionPath(id)}/stop`);
/** The person dismissed a proposal; the builder hears about it on its next turn. */
export const rejectProposal = <T = unknown>(t: Transport, id: string, body: unknown) => t.call<T>('POST', `${builderSessionPath(id)}/reject`, body);
/** Apply what the builder proposed through the server's Proposals interface. */
export const applyProposals = <T = unknown>(t: Transport, id: string, body: unknown) => t.call<T>('POST', `${builderSessionPath(id)}/apply`, body);

// ---- model providers --------------------------------------------------------------------------------------------------
export const providers = <T = unknown>(t: Transport, o: { view?: boolean } = {}) => t.call<T>('GET', `/api/providers${o.view ? '?view=1' : ''}`);
export const putProviders = <T = unknown>(t: Transport, yaml: string) => t.call<T>('PUT', '/api/providers', { yaml });
/** Test a model (none: the default). */
export const testProvider = <T = unknown>(t: Transport, model?: string) => t.call<T>('POST', '/api/providers/test', model ? { model } : {});
/** Test connection on a provider: the server picks the model and names it. */
export const testProviderOf = <T = unknown>(t: Transport, provider: string) => t.call<T>('POST', '/api/providers/test', { provider });
/** Set (a ref) or clear (null) the default / builder / embedding model. */
export const setProviderRoles = <T = unknown>(t: Transport, roles: unknown) => t.call<T>('PUT', '/api/providers/roles', roles);
export const removeProvider = <T = unknown>(t: Transport, id: string) => t.call<T>('DELETE', `/api/providers/${enc(id)}`);
export const providerSchemas = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/providers/schemas');
export const providerRegistry = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/providers/registry');
export const providerModels = <T = unknown>(t: Transport, id: string) => t.call<T>('GET', `/api/providers/${enc(id)}/models`);

// ---- memory -----------------------------------------------------------------------------------------------------------
export const agentMemory = <T = unknown>(t: Transport, agent: string, o?: CallOptions) => t.call<T>('GET', `/api/memory/${enc(agent)}`, undefined, o);
export const memoryProposal = <T = unknown>(t: Transport, agent: string, id: string, action: 'accept' | 'dismiss', o?: CallOptions) => t.call<T>('POST', `/api/memory/${enc(agent)}/proposals/${enc(id)}`, { action }, o);
/** Every agent's memory with the pending proposals. */
export const memoryOverview = <T = unknown>(t: Transport, o?: CallOptions) => t.call<T>('GET', '/api/memory', undefined, o);
/** Accept all / Dismiss all (the listed proposals; every open one when none are listed). */
export const decideMemoryProposals = <T = unknown>(t: Transport, action: 'accept' | 'dismiss', items?: Array<{ agent: string; id: string }>, o?: CallOptions) => t.call<T>('POST', '/api/memory', items ? { action, items } : { action }, o);

// ---- knowledge --------------------------------------------------------------------------------------------------------
/** GET /api/knowledge (`agent`: only the sources that agent may read). */
export const knowledge = <T = unknown>(t: Transport, q: { agent?: string } = {}, o?: CallOptions) => t.call<T>('GET', `/api/knowledge${q.agent ? `?agent=${enc(q.agent)}` : ''}`, undefined, o);
export const addKnowledgeSource = <T = unknown>(t: Transport, body: unknown) => t.call<T>('POST', '/api/knowledge/sources', body);
export const updateKnowledgeSource = <T = unknown>(t: Transport, id: string, patch: unknown) => t.call<T>('PUT', `/api/knowledge/sources/${enc(id)}`, patch);
export const removeKnowledgeSource = <T = unknown>(t: Transport, id: string) => t.call<T>('DELETE', `/api/knowledge/sources/${enc(id)}`);
/** `retry`: Retry on a failed source (the same index; a refusal then names Retry). */
export const indexKnowledgeSource = <T = unknown>(t: Transport, id: string, o: { retry?: boolean } = {}) => t.call<T>('POST', `/api/knowledge/sources/${enc(id)}/index`, o.retry ? { retry: true } : undefined);
/** Index now over every source the caller lists that is not indexing. */
export const indexAllKnowledge = <T = unknown>(t: Transport, o?: CallOptions) => t.call<T>('POST', '/api/knowledge/index', {}, o);
export const knowledgeJob = <T = unknown>(t: Transport, id: string) => t.call<T>('GET', `/api/knowledge/jobs/${enc(id)}`);
/** `scope`: search one agent's sources under its access rule (`agent`), or those of a conversation run in the caller's
 *  chat (`conversation`); `k`: how many passages. */
export const testKnowledge = <T = unknown>(t: Transport, query: string, sources?: string[], scope: { agent?: string; conversation?: string; k?: number } = {}) =>
  t.call<T>('POST', '/api/knowledge/test', { query, ...(sources?.length ? { sources } : {}), ...scope });
/** The Knowledge and memory check: each part tried end to end. */
export const knowledgeCheck = <T = unknown>(t: Transport) => t.call<T>('POST', '/api/knowledge/check', {});
/** POST /api/knowledge/uploads: multipart, one `file` field each (a FormData, or its text with `bodyType`). */
export const uploadKnowledge = <T = unknown>(t: Transport, body: unknown, o?: CallOptions) => t.call<T>('POST', '/api/knowledge/uploads', body, o);

// ---- the gateway (connector) ------------------------------------------------------------------------------------------
export const gatewayStatus = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/connector');
/** A one-time pairing code with the install command (`repair`: the console's Re-pair). */
export const gatewayPairing = <T = unknown>(t: Transport, body: unknown, o: { repair?: boolean } = {}) => t.call<T>('POST', `/api/connector/pairing${o.repair ? '?repair=1' : ''}`, body);
/** The keys-and-secrets scan. */
export const GATEWAY_SECRETS_PATH = '/api/connector/secrets';
export const gatewaySecrets = <T = unknown>(t: Transport) => t.call<T>('GET', GATEWAY_SECRETS_PATH);
/** Save a key's value: only ever locked for the gateway (secrets.ts), never as text. Or, without a value, confirm the address
 *  the key may be sent to. */
export const setGatewaySecret = <T = unknown>(t: Transport, body: { name: string; sealed: SealedValue; gateway: string; address?: string } | { name: string; address: string }) => t.call<T>('POST', GATEWAY_SECRETS_PATH, body);
export const gatewaySandbox = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/connector/sandbox');
export const setGatewaySandbox = <T = unknown>(t: Transport, config: unknown) => t.call<T>('PUT', '/api/connector/sandbox', config);
/** Disconnect one gateway. */
export const gatewayDisconnect = <T = unknown>(t: Transport, id: string) => t.call<T>('DELETE', `/api/connector/${enc(id)}`);
/** Where each tool runs: the whole placement. */
export const gatewayPlacement = <T = unknown>(t: Transport, placement: unknown) => t.call<T>('PUT', '/api/connector/placement', placement);
export const gatewayPackages = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/connector/packages');
export const removeGatewayPackage = <T = unknown>(t: Transport, id: string) => t.call<T>('DELETE', `/api/connector/packages/${enc(id)}`);
/** Project dependencies: automatic, after approval, off. */
export const gatewayDependencies = <T = unknown>(t: Transport, mode: string) => t.call<T>('PUT', '/api/connector/packages/policy', { dependencies: mode });
/** CycloneDX JSON. */
export const gatewaySbom = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/connector/packages/sbom');

// ---- TP14–TP18: ALM providers, gateway deploys and changes (top-priority contract; spec RELEASE_ROUTES) -----------------
/** GET /api/alm/providers: every ALM provider the server knows, connected or not (no surface names a provider). */
export const almProviders = <T = AlmProvidersAnswer>(t: Transport) => t.call<T>('GET', '/api/alm/providers');
/** POST /api/alm/:provider/connect: the page that installs or consents, to open in a browser. */
export const almConnect = <T = AlmConnectAnswer>(t: Transport, provider: string, body?: { returnTo?: string }) => t.call<T>('POST', `/api/alm/${enc(provider)}/connect`, body?.returnTo ? { returnTo: body.returnTo } : undefined);
/** DELETE /api/alm/:provider: disconnect the organization from the provider. */
export const almDisconnect = <T = AlmDisconnectAnswer>(t: Transport, provider: string) => t.call<T>('DELETE', `/api/alm/${enc(provider)}`);
/** GET /api/alm/:provider/identity[?member=<email>]: the caller's linked account at the provider (identity only), or
 *  (Owner, Admin) a member's. */
export const almIdentity = <T = AlmIdentity>(t: Transport, provider: string, member?: string) => t.call<T>('GET', `/api/alm/${enc(provider)}/identity${member ? `?member=${encodeURIComponent(member)}` : ''}`);
/** POST /api/alm/:provider/identity: the provider's sign-in page that links the caller's account (one-time, short-lived). */
export const almIdentityLink = <T = AlmIdentityLinkAnswer>(t: Transport, provider: string) => t.call<T>('POST', `/api/alm/${enc(provider)}/identity`);
/** DELETE /api/alm/:provider/identity[?member=<email>]: unlink your own account, or (Owner, Admin) remove a member's. */
export const almIdentityUnlink = <T = AlmIdentityUnlinkAnswer>(t: Transport, provider: string, member?: string) => t.call<T>('DELETE', `/api/alm/${enc(provider)}/identity${member ? `?member=${encodeURIComponent(member)}` : ''}`);
/** POST /api/connector/:id/deploy: Start deploy (R1–R9; refusal: 403 DeployRefusalAnswer). */
export const startGatewayDeploy = <T = StartDeployAnswer>(t: Transport, id: string, body: StartDeployBody) => t.call<T>('POST', `/api/connector/${enc(id)}/deploy`, body);
/** GET /api/connector/:id/deploys: the gateway's deploys, newest first. */
export const gatewayDeploys = <T = GatewayDeploysAnswer>(t: Transport, id: string) => t.call<T>('GET', `/api/connector/${enc(id)}/deploys`);
/** GET /api/connector/:id/deploys/:deployId: one deploy (to follow it). */
export const gatewayDeploy = <T = GatewayDeployAnswer>(t: Transport, id: string, deployId: string) => t.call<T>('GET', `/api/connector/${enc(id)}/deploys/${enc(deployId)}`);
/** POST /api/connector/:id/change: update (to a version) or roll back, the way the gateway was deployed. */
export const gatewayChange = <T = GatewayChangeAnswer>(t: Transport, id: string, body: GatewayChangeBody) => t.call<T>('POST', `/api/connector/${enc(id)}/change`, body);

// ---- R10: the organization's audit log ---------------------------------------------------------------------------------
const auditQuery = (q: AuditQuery = {}) => {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  const tail = qs.toString();
  return tail ? `?${tail}` : '';
};
/** GET /api/audit: the organization's audit records (Owner, Admin). */
export const auditLog = <T = AuditAnswer>(t: Transport, q: AuditQuery = {}) => t.call<T>('GET', `/api/audit${auditQuery(q)}`);
/** GET /api/audit/export: the same records as an Excel file, a binary download: the path, read with the client's
 *  `requestBytes` (as sessionFilesZipPath). */
export const auditExportPath = (q: AuditQuery & { format?: AuditExportFormat } = {}) => `/api/audit/export${auditQuery({ format: 'xlsx', ...q } as AuditQuery)}`;

// ---- R7: protected environments; TP15: project roles and linked groups -------------------------------------------------
/** PUT /api/org/environments/:name/protected: the Protected switch (on: Owner, Admin; off: Owner). */
export const setEnvironmentProtected = <T = EnvironmentProtectedAnswer>(t: Transport, name: string, on: boolean) => t.call<T>('PUT', `/api/org/environments/${enc(name)}/protected`, { protected: on } satisfies EnvironmentProtectedBody);
/** Project roles under `prefix` (accountPath(org, '') or ORG_PATH), as members and groups. */
export const projectRoles = <T = unknown>(t: Transport, prefix: string, project: string) => t.call<T>('GET', `${prefix}/projects/${enc(project)}/roles`);
export const setProjectRole = <T = unknown>(t: Transport, prefix: string, project: string, body: ProjectRoleBody) => t.call<T>('PUT', `${prefix}/projects/${enc(project)}/roles`, body);
export const removeProjectRole = <T = unknown>(t: Transport, prefix: string, project: string, type: 'person' | 'group', subject: string) => t.call<T>('DELETE', `${prefix}/projects/${enc(project)}/roles/${enc(type)}/${enc(subject)}`);
/** POST <prefix>/groups/sync: linked groups take their members from the directory now (`id`: one group). */
export const syncOrgGroups = <T = unknown>(t: Transport, prefix: string, id?: string) => t.call<T>('POST', `${prefix}/groups/sync`, id ? { id } : {});

// ---- deploy, environments, go live ------------------------------------------------------------------------------------
export const deployTargets = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/deploy/targets');
export const deployLatest = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/deploy/latest');
export const deployComponents = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/deploy/components');
/** GET /api/deploy/:target: the rendered deploy files and commands. */
export const renderDeploy = <T = unknown>(t: Transport, target: string, q: { image?: string; port?: number; components?: string[]; mcpPort?: number; demoMcpPort?: number; environment?: string } = {}) => {
  const qs = new URLSearchParams();
  if (q.image) qs.set('image', q.image);
  if (q.port) qs.set('port', String(q.port));
  if (q.components?.length) qs.set('components', q.components.join(','));
  if (q.mcpPort) qs.set('mcpPort', String(q.mcpPort));
  if (q.demoMcpPort) qs.set('demoMcpPort', String(q.demoMcpPort));
  if (q.environment) qs.set('environment', q.environment);
  const tail = qs.toString();
  return t.call<T>('GET', `/api/deploy/${enc(target)}${tail ? `?${tail}` : ''}`);
};
/** GET /api/environments (`view`: as the console works them out; `org`: the organization's shared targets). */
export const environments = <T = unknown>(t: Transport, o: { view?: boolean; org?: boolean } = {}) => t.call<T>('GET', `/api/environments${o.view ? '?view=1' : o.org ? '?scope=org' : ''}`);
/** Define (or change) an environment on the control plane. */
export const putEnvironment = <T = unknown>(t: Transport, name: string, body: unknown) => t.call<T>('PUT', `/api/org/environments/${enc(name)}`, body);
export const deleteEnvironment = <T = unknown>(t: Transport, name: string) => t.call<T>('DELETE', `/api/org/environments/${enc(name)}`);
export const goLive = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/golive');
/** Go live per agent: the snippets, the hosted link, the base per environment (`origin`: the address the caller uses). */
export const goLiveView = <T = unknown>(t: Transport, origin: string, agent?: string) => t.call<T>('GET', `/api/golive?view=1&origin=${enc(origin)}${agent ? `&agent=${enc(agent)}` : ''}`);

// ---- engine -----------------------------------------------------------------------------------------------------------
export const engineSettings = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/engine-settings');
export const agentTypes = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/agent-types');
export const agentType = <T = unknown>(t: Transport, type: string) => t.call<T>('GET', `/api/agent-types/${enc(type)}`);
export const engineRuntime = <T = unknown>(t: Transport, agent?: string) => t.call<T>('GET', `/api/engine/runtime${agent ? `?agent=${enc(agent)}` : ''}`);
export const setEngineRuntime = <T = unknown>(t: Transport, runtime: string) => t.call<T>('PUT', '/api/engine/runtime', { runtime });

// ---- health and monitor -----------------------------------------------------------------------------------------------
/** GET /api/health (`view`: with the console's connection line and the Engine page's words). */
export const health = <T = unknown>(t: Transport, o: { view?: boolean } = {}) => t.call<T>('GET', `/api/health${o.view ? '?view=1' : ''}`);
export const services = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/services');
/** `window`: 7d, 30d (the default), 90d or all. */
export const monitorSummary = <T = unknown>(t: Transport, window?: string) => t.call<T>('GET', `/api/stats/summary${window ? `?window=${window}` : ''}`);
export const monitorOrganization = <T = unknown>(t: Transport, window?: string) => t.call<T>('GET', `/api/stats/organization${window ? `?window=${window}` : ''}`);

// ---- the Inbox (`as`: the deciding person's email) --------------------------------------------------------------------
const asQ = (as: string) => `as=${enc(as)}`;
/** The person's Inbox: `q` a search, `state` and `tag` filters, `sort`, `projects: 'all'` the organization-wide Inbox. */
export const inbox = <T = unknown>(t: Transport, as: string, f: { q?: string; state?: string[]; tag?: string[]; sort?: string; projects?: 'all' } = {}, o?: CallOptions) => {
  const extra = [f.q?.trim() ? `q=${enc(f.q.trim())}` : '', f.state?.length ? `state=${f.state.join(',')}` : '', ...(f.tag ?? []).map((x) => `tag=${enc(x)}`), f.sort ? `sort=${f.sort}` : '', f.projects ? `projects=${f.projects}` : ''].filter(Boolean);
  return t.call<T>('GET', `/api/inbox?${asQ(as)}${extra.map((x) => `&${x}`).join('')}`, undefined, o);
};
export const inboxItem = <T = unknown>(t: Transport, id: string, as: string) => t.call<T>('GET', `/api/inbox/${enc(id)}?${asQ(as)}`);
/** Opening an item marks it read for this person. */
export const readInbox = <T = unknown>(t: Transport, id: string, as: string) => t.call<T>('POST', `/api/inbox/${enc(id)}/read`, { as });
export const pickInbox = <T = unknown>(t: Transport, id: string, as: string) => t.call<T>('POST', `/api/inbox/${enc(id)}/pick`, { as });
export const closeInbox = <T = unknown>(t: Transport, id: string, as: string) => t.call<T>('POST', `/api/inbox/${enc(id)}/close`, { as });
/** The team's reply to the customer. */
export const replyInbox = <T = unknown>(t: Transport, id: string, as: string, text: string) => t.call<T>('POST', `/api/inbox/${enc(id)}/messages`, { as, text });
/** Hand back to the agent, at `step` (else where it stopped), with an optional private `note` for the agent. */
export const handBackInbox = <T = unknown>(t: Transport, id: string, as: string, o: { step?: number; note?: string } = {}) => t.call<T>('POST', `/api/inbox/${enc(id)}/handback`, { as, ...(o.step !== undefined ? { step: o.step } : {}), ...(o.note ? { note: o.note } : {}) });
/** Approve / Request changes; the step's routing decides where the agent resumes. */
/** `press`: a person's press of an AI app's Approve button (the MCP server sends it); no other client has one. */
export const decideInbox = <T = unknown>(t: Transport, id: string, as: string, decision: 'approved' | 'changes', note?: string, press?: string) => t.call<T>('POST', `/api/inbox/${enc(id)}/decision`, { as, decision, ...(note ? { note } : {}), ...(press ? { press } : {}) });

// ---- AI-app actions parked in the Inbox (the MCP door: a gated command waits for Approve, then the door runs it) --------
/** POST /api/inbox: park a gated command (the Inbox item, its conversation and the action come back; the action's id is
 *  the item's). */
export const parkAppAction = <T = unknown>(t: Transport, body: { app?: string; connection?: string; project?: string; command: string; title: string; facts: Record<string, string>; gate: string }) => t.call<T>('POST', '/api/inbox', body);
/** GET /api/inbox?asked=1&connection=&state=: the items the caller asked for on a connection, in one state (`approved`:
 *  decided, not yet run; `changes`). */
export const appActions = <T = unknown>(t: Transport, q: { connection?: string; state: string }) => t.call<T>('GET', `/api/inbox?asked=1&${q.connection ? `connection=${enc(q.connection)}&` : ''}state=${enc(q.state)}`);
/** GET /api/inbox/:id: one item; an AI app's carries its action's state as `action`. */
export const appAction = <T = unknown>(t: Transport, id: string) => t.call<T>('GET', `/api/inbox/${enc(id)}`);
/** POST /api/inbox/:id/result: what running it did (`output` at most 8 KB). */
export const appActionResult = <T = unknown>(t: Transport, id: string, body: { ok: boolean; output: string }) => t.call<T>('POST', `/api/inbox/${enc(id)}/result`, body);

// ---- teams and channels -----------------------------------------------------------------------------------------------
const teamsQ = (o: { scope?: string; view?: boolean }) => [o.scope ? `scope=${o.scope}` : '', o.view ? 'view=1' : ''].filter(Boolean).join('&');
/** GET /api/teams (`scope: 'project'`: the current project's own teams.yaml; `view`: with the console's words). */
export const teams = <T = unknown>(t: Transport, o: { scope?: string; view?: boolean } = {}) => { const q = teamsQ(o); return t.call<T>('GET', `/api/teams${q ? `?${q}` : ''}`); };
export const putTeams = <T = unknown>(t: Transport, yaml: string, o: { scope?: string } = {}) => t.call<T>('PUT', `/api/teams${o.scope ? `?scope=${o.scope}` : ''}`, { yaml });
/** One team's Save (`isNew`: New team, the id as typed). */
export const saveTeam = <T = unknown>(t: Transport, id: string, team: unknown, o: { isNew?: boolean; scope?: string } = {}) => t.call<T>('PUT', `/api/teams/${enc(id)}${o.scope ? `?scope=${o.scope}` : ''}`, { team, ...(o.isNew ? { new: true } : {}) });
export const removeTeam = <T = unknown>(t: Transport, id: string, o: { scope?: string } = {}) => t.call<T>('DELETE', `/api/teams/${enc(id)}${o.scope ? `?scope=${o.scope}` : ''}`);
export const teamMembers = <T = unknown>(t: Transport, id: string) => t.call<T>('GET', `/api/teams/${enc(id)}/members`);
export const setTeamMembers = <T = unknown>(t: Transport, id: string, members: string[]) => t.call<T>('PUT', `/api/teams/${enc(id)}/members`, { members });
export const changeTeamMembers = <T = unknown>(t: Transport, id: string, change: { add?: string[]; remove?: string[] }) => t.call<T>('PATCH', `/api/teams/${enc(id)}/members`, change);
export const syncTeams = <T = unknown>(t: Transport) => t.call<T>('POST', '/api/teams/sync');
export const teamNotify = <T = unknown>(t: Transport, id: string) => t.call<T>('GET', `/api/teams/${enc(id)}/notify`);
export const setTeamNotify = <T = unknown>(t: Transport, id: string, channel: string, settings: unknown) => t.call<T>('PUT', `/api/teams/${enc(id)}/notify/${enc(channel)}`, { settings });
export const removeTeamNotify = <T = unknown>(t: Transport, id: string, channel: string) => t.call<T>('DELETE', `/api/teams/${enc(id)}/notify/${enc(channel)}`);
export const channelState = <T = unknown>(t: Transport, kind: string) => t.call<T>('GET', `/api/channels/${enc(kind)}`);
export const connectChannel = <T = unknown>(t: Transport, kind: string, settings: unknown) => t.call<T>('POST', `/api/channels/${enc(kind)}/connect`, { settings });
export const disconnectChannel = <T = unknown>(t: Transport, kind: string) => t.call<T>('DELETE', `/api/channels/${enc(kind)}`);

// ---- skills, tools, MCP servers ---------------------------------------------------------------------------------------
export const skills = <T = unknown>(t: Transport, q: { view?: boolean } = {}, o?: CallOptions) => t.call<T>('GET', `/api/skills${q.view ? '?view=1' : ''}`, undefined, o);
export const createSkill = <T = unknown>(t: Transport, body: unknown) => t.call<T>('POST', '/api/skills', body);
// Skills import: the only calls the console and the CLI make for it; the server computes everything.
/** GET /api/skills/sources: Official (our own repository, when set) and the third-party groups. */
export const skillSources = <T = SkillSourcesAnswer>(t: Transport, o?: CallOptions) => t.call<T>('GET', '/api/skills/sources', undefined, o);
/** POST /api/skills/browse: a public GitHub link's skills (Official: and tools) and versions. */
export const skillBrowse = <T = SkillBrowseAnswer>(t: Transport, body: SkillBrowseRequest, o?: CallOptions) => t.call<T>('POST', '/api/skills/browse', body, o);
/** POST /api/skills/import: `dryRun` gives the files, licence and check (nothing written); without it the import or
 *  Replace (a third-party skill needs `acceptResponsibility: true`). */
export const skillImport = <T = SkillImportAnswer>(t: Transport, body: SkillImportRequest, o?: CallOptions) => t.call<T>('POST', '/api/skills/import', body, o);
export const tools = <T = unknown>(t: Transport, q: { view?: boolean } = {}, o?: CallOptions) => t.call<T>('GET', `/api/tools${q.view ? '?view=1' : ''}`, undefined, o);
/** New tool's Save: the server builds TOOL.md from the form. */
export const saveTool = <T = unknown>(t: Transport, form: unknown) => t.call<T>('POST', '/api/tools', form);
export const testTool = <T = unknown>(t: Transport, name: string, args: Record<string, unknown>) => t.call<T>('POST', `/api/tools/${enc(name)}/test`, { args });
export const mcpServers = <T = unknown>(t: Transport, q: { view?: boolean } = {}) => t.call<T>('GET', `/api/actions${q.view ? '?view=1' : ''}`);
export const reconnectMcp = <T = unknown>(t: Transport) => t.call<T>('POST', '/api/actions/reconnect', {});
/** Sign in to an MCP server's company (the answer's `url` is the company's own page), and sign out of it. */
export const mcpSignIn = <T = unknown>(t: Transport, server: string) => t.call<T>('POST', `/api/actions/servers/${enc(server)}/sign-in`, {});
export const mcpSignOut = <T = unknown>(t: Transport, server: string) => t.call<T>('DELETE', `/api/actions/servers/${enc(server)}/sign-in`);
/** Add server / Add the demo MCP. */
export const addMcpServer = <T = unknown>(t: Transport, body: unknown) => t.call<T>('POST', '/api/actions/servers', body);

// ---- copies of the organization's shared skills, tools and steps ------------------------------------------------------
const sharedPath = (kind: string, name: string, op: string) => `/api/shared/${kind}/${enc(name)}/${op}`;
/** The copies agent `agent` uses (its project's), or the current project's. */
export const sharedCopies = <T = unknown>(t: Transport, agent?: string) => t.call<T>('GET', `/api/shared${agent ? `?agent=${enc(agent)}` : ''}`);
export const copyChanges = <T = unknown>(t: Transport, kind: string, name: string, o?: CallOptions) => t.call<T>('GET', sharedPath(kind, name, 'changes'), undefined, o);
export const takeOrgUpdate = <T = unknown>(t: Transport, kind: string, name: string, body: unknown, o?: CallOptions) => t.call<T>('POST', sharedPath(kind, name, 'take'), body, o);
export const keepMyCopy = <T = unknown>(t: Transport, kind: string, name: string, o?: CallOptions) => t.call<T>('POST', sharedPath(kind, name, 'keep'), {}, o);
export const copyIntoProject = <T = unknown>(t: Transport, kind: string, name: string, o?: CallOptions) => t.call<T>('POST', sharedPath(kind, name, 'copy'), {}, o);

// ---- the Gallery ------------------------------------------------------------------------------------------------------
/** The published templates with the server's verdict on each. */
export const galleryTemplates = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/catalog/templates');
/** What Publish to Gallery would send for an agent, built by the server from its real files. */
export const gallerySnapshot = <T = unknown>(t: Transport, agent: string, readme?: string) => t.call<T>('POST', '/api/catalog/snapshot', { agent, ...(readme !== undefined ? { readme } : {}) });
export const gallerySubmit = <T = unknown>(t: Transport, body: unknown) => t.call<T>('POST', '/api/catalog/submissions', body);
/** Create this agent from a template (`dryRun`: only the check). */
export const galleryCreate = <T = unknown>(t: Transport, template: string, names: unknown, dryRun = false, acceptUnverified = false) => t.call<T>('POST', '/api/catalog/create', { template, names, ...(dryRun ? { dryRun: true } : {}), ...(acceptUnverified ? { acceptUnverified: true } : {}) });
/** Create this agent from a downloaded package (the zip as base64). */
export const galleryImport = <T = unknown>(t: Transport, pkg: string, names: unknown, dryRun = false, acceptUnverified = false) => t.call<T>('POST', '/api/catalog/import', { package: pkg, names, ...(dryRun ? { dryRun: true } : {}), ...(acceptUnverified ? { acceptUnverified: true } : {}) });
/** The organization's published template a publish of `agent` for `scope` would replace. */
export const galleryReplaces = <T = unknown>(t: Transport, org: string, agent: string, scope: string) => t.call<T>('GET', accountPath(org, `/catalog/replaces?agent=${enc(agent)}&scope=${enc(scope)}`));
/** Unpublish one of the organization's own templates; hide or show one that is not. */
export const galleryTemplateAction = <T = unknown>(t: Transport, org: string, id: string, action: 'unpublish' | 'hide' | 'show') => t.call<T>('POST', accountPath(org, `/catalog/templates/${enc(id)}/${action}`), {});
/** A published template as a zip, base64, with the file name it saves as. */
export const galleryPackage = <T = unknown>(t: Transport, org: string, id: string) => t.call<T>('GET', accountPath(org, `/catalog/templates/${enc(id)}/package`));

// ---- the signed roles policy ------------------------------------------------------------------------------------------
export const policy = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/policy');
export const syncPolicy = <T = unknown>(t: Transport) => t.call<T>('POST', '/api/policy/sync');
/** A signed roles.md, sent as it is (text/markdown). */
export const importPolicy = <T = unknown>(t: Transport, text: string) => t.call<T>('POST', '/api/policy/import', text, { bodyType: 'text/markdown' });
export const pendingGrants = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/policy/pending');
export const approvePendingGrants = <T = unknown>(t: Transport, id: string) => t.call<T>('POST', `/api/policy/pending/${enc(id)}/approve`);
export const rejectPendingGrants = <T = unknown>(t: Transport, id: string) => t.call<T>('POST', `/api/policy/pending/${enc(id)}/reject`);
export const scheduledChanges = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/policy/scheduled');
export const cancelScheduledChange = <T = unknown>(t: Transport, id: string) => t.call<T>('POST', `/api/policy/scheduled/${enc(id)}/cancel`);

// ---- tests ------------------------------------------------------------------------------------------------------------
export const tests = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/tests');
export const testRun = <T = unknown>(t: Transport, id: string) => t.call<T>('GET', `/api/tests/runs/${enc(id)}`);
export const deleteTestRun = <T = unknown>(t: Transport, id: string) => t.call<T>('DELETE', `/api/tests/runs/${enc(id)}`);
export const testCase = <T = unknown>(t: Transport, name: string) => t.call<T>('GET', `/api/tests/cases/${enc(name)}`);
/** A run's estimate (the words shown before the confirmation) and the cases it would run. */
export const testRunEstimate = <T = unknown>(t: Transport, agent: string, testCase?: string) => t.call<T>('GET', `/api/tests/run?agent=${enc(agent)}${testCase ? `&case=${enc(testCase)}` : ''}`);
/** Starts a confirmed run. */
export const startTestRun = <T = unknown>(t: Transport, agent: string, testCase?: string) => t.call<T>('POST', '/api/tests/run', { agent, ...(testCase ? { case: testCase } : {}), confirm: true });
export const testJob = <T = unknown>(t: Transport, id: string) => t.call<T>('GET', `/api/tests/jobs/${enc(id)}`);

// ---- cloud accounts ---------------------------------------------------------------------------------------------------
export const cloudAccounts = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/cloud-accounts');
export const addCloudAccount = <T = unknown>(t: Transport, body: unknown) => t.call<T>('POST', '/api/cloud-accounts', body);
export const removeCloudAccount = <T = unknown>(t: Transport, id: string) => t.call<T>('DELETE', `/api/cloud-accounts/${enc(id)}`);

// ---- webhooks ---------------------------------------------------------------------------------------------------------
export const webhooks = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/webhooks');
export const addWebhook = <T = unknown>(t: Transport, body: unknown) => t.call<T>('POST', '/api/webhooks', body);
export const updateWebhook = <T = unknown>(t: Transport, id: string, body: unknown) => t.call<T>('PATCH', `/api/webhooks/${enc(id)}`, body);
export const removeWebhook = <T = unknown>(t: Transport, id: string) => t.call<T>('DELETE', `/api/webhooks/${enc(id)}`);
/** A new signing secret (`now`: the old one stops at once). */
export const rotateWebhookSecret = <T = unknown>(t: Transport, id: string, o: { now?: boolean } = {}) => t.call<T>('POST', `/api/webhooks/${enc(id)}/rotate`, o.now ? { now: true } : {});
export const testWebhook = <T = unknown>(t: Transport, id: string) => t.call<T>('POST', `/api/webhooks/${enc(id)}/test`, {});
/** The delivery log (`endpoint`, `state`, `event`, `limit`). */
export const webhookDeliveries = <T = unknown>(t: Transport, q: { endpoint?: string; state?: string; event?: string; limit?: number } = {}) => {
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString();
  return t.call<T>('GET', `/api/webhooks/deliveries${qs ? `?${qs}` : ''}`);
};
export const webhookDelivery = <T = unknown>(t: Transport, id: string) => t.call<T>('GET', `/api/webhooks/deliveries/${enc(id)}`);
export const redeliverWebhook = <T = unknown>(t: Transport, id: string) => t.call<T>('POST', `/api/webhooks/deliveries/${enc(id)}/redeliver`, {});

// ---- block: s3b ----
/** POST /api/sessions/:id/reset: the conversation starts again, at `step` (else 1); its messages, what it captured and its
 *  files are cleared. `raw`: the id as given (the console sends it unencoded). */
export const resetSession = <T = unknown>(t: Transport, id: string, o: { step?: number; raw?: boolean } = {}) => t.call<T>('POST', `${sessionPath(id, o.raw)}/reset`, o.step ? { step: o.step } : {});
/** POST /api/builder/sessions/:id/archive: the builder chat's transcript kept in .agentkubeapp/chats/<id>.json (the
 *  console's New conversation, before the next chat starts). */
export const archiveBuilderSession = <T = unknown>(t: Transport, id: string) => t.call<T>('POST', `${builderSessionPath(id)}/archive`);
/** GET /api/inbox/:id/files: an Inbox item's conversation files (else the packet's), newest first. */
export const inboxFiles = <T = unknown>(t: Transport, id: string, as: string) => t.call<T>('GET', `/api/inbox/${enc(id)}/files?${asQ(as)}`);
// ---- end: s3b ----

// ---- block: s3c ----
// Step 3C: owner recovery, organization settings, file keep days and Gallery submissions, moved here from the console
// client (the same request on the wire); the SDK and the CLI call them too. Project edit (updateProject), the sandbox
// settings (setGatewaySandbox) and cloud accounts add and remove (addCloudAccount, removeCloudAccount) were here already.
/** POST /api/policy/recover: a recovery contact's AgentKubeApp-signed token (break-glass recovery). */
export const recoverOwner = <T = unknown>(t: Transport, token: string) => t.call<T>('POST', '/api/policy/recover', { token });
/** POST /api/policy/recover/end: end a recovery early (the temporary Owner, or an Owner). */
export const endRecovery = <T = unknown>(t: Transport) => t.call<T>('POST', '/api/policy/recover/end');
/** GET /api/account/orgs/:org/recovery: the organization's recovery contacts (hosted, Owner only). */
export const recoveryContacts = <T = unknown>(t: Transport, org: string) => t.call<T>('GET', accountPath(org, '/recovery'));
/** PUT /api/account/orgs/:org/recovery: 1–2 recovery contacts (none clears them). */
export const setRecoveryContacts = <T = unknown>(t: Transport, org: string, contacts: string[]) => t.call<T>('PUT', accountPath(org, '/recovery'), { contacts });
/** PUT /api/org: the organization's id and name (Settings › Organization). */
export const putOrg = <T = unknown>(t: Transport, body: { id: string; name: string }) => t.call<T>('PUT', ORG_PATH, body);
/** PUT /api/access/files: how many days a conversation's files are kept after its last activity (0: until it is deleted). */
export const putFilesKeepDays = <T = unknown>(t: Transport, keep_days: number) => t.call<T>('PUT', '/api/access/files', { keep_days });
/** PUT /api/access/agent-check { minutes }: Re-check agent access every (0: every call, 5, 15 or 60); an Owner or Admin.
 *  Read back as GET /api/access's `access_check_minutes`. */
export const putAccessCheck = <T = unknown>(t: Transport, minutes: number) => t.call<T>('PUT', '/api/access/agent-check', { minutes });
/** GET /api/account/orgs/:org/catalog/submissions: all of them for an Owner or Admin (`approver`), else one's own. */
export const gallerySubmissions = <T = unknown>(t: Transport, org: string) => t.call<T>('GET', accountPath(org, '/catalog/submissions'));
/** GET /api/account/orgs/:org/catalog/submissions/:id: one submission, the template it replaces and its file changes. */
export const gallerySubmission = <T = unknown>(t: Transport, org: string, id: string) => t.call<T>('GET', accountPath(org, `/catalog/submissions/${enc(id)}`));
/** POST /api/account/orgs/:org/catalog/submissions/:id/approve|reject `{ note }` (a note is needed to reject). */
export const decideGallerySubmission = <T = unknown>(t: Transport, org: string, id: string, decision: 'approve' | 'reject', note: string) => t.call<T>('POST', accountPath(org, `/catalog/submissions/${enc(id)}/${decision}`), { note });
// ---- end: s3c ----

// ---- block: s3a ----
// Step 3A: environments (the organization's names, the definitions with their runtimes, the runtimes), Monitor's counts per
// agent and per environment, and the feature flags. Moved from the console client, the same requests on the wire.
/** GET /api/org/environments: the organization's environment names (`environments`) and those declared (`declared`). */
export const orgEnvironments = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/org/environments');
/** GET /api/org/environments/defined: the control plane's definitions with their runtimes, and the runtimes no definition has. */
export const definedEnvironments = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/org/environments/defined');
/** GET /api/org/runtimes: every runtime that checked in, with its environment tag. */
export const orgRuntimes = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/org/runtimes');
/** GET /api/stats: the counted conversations per agent and source. */
export const stats = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/stats');
/** GET /api/stats/environments: conversations and model cost per environment (`since`, `agent`: filters). */
export const environmentStats = <T = unknown>(t: Transport, q: { since?: string; agent?: string } = {}) => {
  const qs = new URLSearchParams();
  if (q.since) qs.set('since', q.since);
  if (q.agent) qs.set('agent', q.agent);
  const tail = qs.toString();
  return t.call<T>('GET', `/api/stats/environments${tail ? `?${tail}` : ''}`);
};
/** GET /api/features: the feature flags (`features`: the code's states; `effective`: the flags in force). */
export const features = <T = unknown>(t: Transport) => t.call<T>('GET', '/api/features');
// ---- end: s3a ----

// ---- feature telemetry (spec telemetry.ts) ------------------------------------------------------------------------------
/** POST /api/telemetry: a batch of client-only events (`screen:…`, `cmd:…`); always answered 204. Sent only by the one
 *  tracker (./telemetry.ts createTelemetryTracker), never called directly by a screen or a command. */
export const telemetryEvents = <T = null>(t: Transport, body: TelemetryEventsBody) => t.call<T>('POST', '/api/telemetry', body);
