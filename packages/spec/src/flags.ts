// Feature flags (AgentKubeApp's internal notes sections 3–4, AgentKubeApp's internal notes
// section 3). One typed list, with the starting state of every v3 area and sub-feature:
//   on       shown and working;
//   off      not shown at all, anywhere: no menu entry, no button, no link, no "coming soon";
//   preview  shown as "Coming soon", not usable.
// Overrides (runtime.yaml `features:`, later the organization's licence) may only turn a flag off, never on.

export type FlagState = 'on' | 'off' | 'preview';

export interface FeatureFlag {
  key: string;
  /** The v3 place it belongs to (sidebar stage, organization page, settings tab, chat, shell). */
  area: string;
  description: string;
  state: FlagState;
  /** The state on the hosted service, when it differs (e.g. the embeddable builder is not in the hosted image yet). */
  hosted?: FlagState;
}

/** Every v3 feature with its starting state. Keys are stable: runtime.yaml, the licence and the harness name them. */
export const FEATURE_FLAGS = [
  // ---- shell ----
  { key: 'shell.docs', area: 'shell', description: 'Docs button and menu item (today’s Help target until the public repository exists)', state: 'on' },
  { key: 'shell.support', area: 'shell', description: 'Support button in the page header', state: 'off' },
  { key: 'shell.rolePreview', area: 'shell', description: 'Role preview (Owner, Developer, Builder, QA, Release, Viewer): design-only, roles come from the person’s real role', state: 'off' },
  { key: 'projects', area: 'projects', description: 'The project tree in the sidebar: every project the person sees; the default project is named after the organization', state: 'on' },
  { key: 'projects.multiple', area: 'projects', description: 'Several projects per organization (projects/<slug>/ in the repository): the project switcher, /p/<slug>/ URLs, per-project scoping', state: 'on' },
  // ---- chat (every stage) ----
  { key: 'chat', area: 'chat', description: 'Build chat, Try, files panel (Files, Viewer, Tasks), approvals in chat, Stop, queued, context and cost', state: 'on' },
  { key: 'chat.startCard', area: 'chat', description: 'Start card: buttons that route a new conversation without a model call', state: 'off' },
  { key: 'chat.imports', area: 'chat', description: 'Importing an existing agent from a conversation', state: 'off' },
  // ---- project stages ----
  { key: 'requirements', area: 'requirements', description: 'Requirements: the project\'s requirements.md, shown and edited (saved as a file), the project\'s first step', state: 'on' },
  { key: 'requirements.chat', area: 'requirements', description: 'The requirements chat, comments, versions and approvals beside the document', state: 'preview' },
  { key: 'conversations', area: 'conversations', description: 'One list of conversations from every source, with filters', state: 'on' },
  { key: 'agents', area: 'agents', description: 'Agents under the project, from the workspace’s agent list', state: 'on' },
  { key: 'agent.build', area: 'agents', description: 'Agent › Build: the builder chat (Agent › Chat, New agent)', state: 'on' },
  { key: 'agent.steps', area: 'agents', description: 'Agent › Steps: steps editor, schedules, packages, tools', state: 'on' },
  { key: 'agent.knowledge', area: 'agents', description: 'Agent › Knowledge: sources, memory, test question', state: 'on' },
  { key: 'agent.try', area: 'agents', description: 'Agent › Try: a conversation in Test mode', state: 'on' },
  { key: 'steps.approvalNotify', area: 'agents', description: '`approval:` and `notify:` step lines (`handoff:` stays on)', state: 'off' },
  { key: 'tests.suite', area: 'tests', description: 'Tests: suite, cases, runs (on for the plans that include it, as today; runtime.yaml `features: { tests: true }` still unlocks it on any plan)', state: 'on' },
  { key: 'deploy', area: 'deploy', description: 'Deploy: what, where, environments; deploy files; start locally; self-hosted only, as today', state: 'on', hosted: 'off' },
  { key: 'deploy.direct', area: 'deploy', description: 'Deploy › How: AgentKubeApp deploys directly', state: 'on' },
  { key: 'deploy.promote', area: 'deploy', description: 'Promote between environments', state: 'preview' },
  { key: 'deploy.rollback', area: 'deploy', description: 'Roll back to an earlier version', state: 'preview' },
  { key: 'deploy.history', area: 'deploy', description: 'Deployment history', state: 'preview' },
  { key: 'deploy.chat', area: 'deploy', description: 'The deploy chat beside the deploy document', state: 'preview' },
  { key: 'deploy.pipelines', area: 'deploy', description: 'Deploy › How: GitHub Actions, Azure DevOps, GitLab CI, Jenkins, Bitbucket', state: 'preview' },
  { key: 'golive', area: 'golive', description: 'Go live: widget on/off, snippet, hosted chat page', state: 'on' },
  { key: 'golive.widgetDesigner', area: 'golive', description: 'Widget designer: themes, parts, shadow DOM', state: 'preview' },
  { key: 'golive.embed', area: 'golive', description: 'Embed (<agent-builder>): self-hosted; off on hosted until builder.js is in the image', state: 'on', hosted: 'off' },
  { key: 'monitor', area: 'monitor', description: 'Monitor: usage and cost, cost by activity and source', state: 'on' },
  { key: 'monitor.seats', area: 'monitor', description: 'Seats and licence pricing', state: 'off' },
  { key: 'repository', area: 'repository', description: 'Project repository and Repository: tree, rendered view, history and Open in GitHub where the GitHub store has them', state: 'on' },
  { key: 'repository.editor', area: 'repository', description: 'File editing as today (/api/files); schema checks and Save = commit come later', state: 'on' },
  { key: 'team', area: 'team', description: 'Project team: hand-off teams, members and invite', state: 'on' },
  { key: 'team.projectRoles', area: 'team', description: 'Project roles (Owner, Developer, Builder, QA, Release, Viewer), enforced by the server', state: 'on' },
  { key: 'team.audit', area: 'team', description: 'Audit log', state: 'preview' },
  // ---- organization ----
  { key: 'inbox', area: 'inbox', description: 'Inbox: hand-off items, reply, decisions', state: 'on' },
  { key: 'inbox.twoApprover', area: 'inbox', description: 'Two-approver production approvals', state: 'off' },
  { key: 'gallery', area: 'gallery', description: 'Gallery: describe an agent → Build chat; suggestion chips', state: 'on' },
  { key: 'gallery.templates', area: 'gallery', description: 'Templates: published agents with their tools: filters, Verified, Preview, Create this agent; Publish to Gallery through approval', state: 'on' },
  { key: 'gallery.newProject', area: 'gallery', description: 'New project (requirements, step, workflow, prompt, task based; Empty or Example): projects/<slug>/ and its first agent', state: 'on' },
  { key: 'gallery.import', area: 'gallery', description: 'Import an existing agent (OpenClaw, Hermes, Bedrock Agents, CrewAI, LangChain/LangGraph, Copilot Studio)', state: 'preview' },
  { key: 'gallery.connect', area: 'gallery', description: 'Connect an existing agent (Copilot Studio, Azure AI Foundry, Bedrock, Vertex, Agentforce, Rovo, LangGraph Platform)', state: 'preview' },
  { key: 'settings', area: 'settings', description: 'Settings', state: 'on' },
  // ---- settings tabs ----
  { key: 'settings.general', area: 'settings', description: 'General and profile, data requests', state: 'on' },
  { key: 'settings.linkedAccounts', area: 'settings', description: 'Linked chat accounts', state: 'off' },
  { key: 'settings.teams', area: 'settings', description: 'Teams and groups: organization members', state: 'on' },
  { key: 'settings.groups', area: 'settings', description: 'Teams and groups: local groups, their members and roles', state: 'on' },
  { key: 'settings.sso', area: 'settings', description: 'Directory and SSO (Entra ID SAML+SCIM, Okta, Google Workspace, SAML, OIDC); claim mappings are stored now', state: 'preview' },
  { key: 'settings.engine', area: 'settings', description: 'Engine and gateway: runtime and connector information', state: 'on' },
  { key: 'engine.cards', area: 'settings', description: 'Engine and gateway: the Licensed and Basic engine cards', state: 'preview' },
  { key: 'settings.plan', area: 'settings', description: 'Plan and billing: the plan', state: 'on' },
  { key: 'settings.planUsage', area: 'settings', description: 'Plan and billing: usage and seats', state: 'off' },
  { key: 'settings.data', area: 'settings', description: 'Where is my data', state: 'on' },
  { key: 'settings.models', area: 'settings', description: 'Models and providers', state: 'on' },
  { key: 'settings.apiKeys', area: 'settings', description: 'API keys', state: 'on' },
  { key: 'settings.domains', area: 'settings', description: 'Domain restrictions', state: 'on' },
  { key: 'settings.orchestration', area: 'settings', description: 'Orchestration', state: 'on' },
  { key: 'settings.appearance', area: 'settings', description: 'Appearance (harness theme)', state: 'preview' },
  { key: 'settings.channels', area: 'settings', description: 'Channels: Slack, Teams, WhatsApp, SMS, voice, email', state: 'preview' },
  { key: 'settings.skills', area: 'settings', description: 'Skills', state: 'on' },
  { key: 'settings.mcp', area: 'settings', description: 'MCP: servers, tools, Test (today’s Actions)', state: 'on' },
  { key: 'settings.memory', area: 'settings', description: 'Memory', state: 'on' },
  { key: 'settings.knowledge', area: 'settings', description: 'Knowledge: jobs, check', state: 'on' },
  { key: 'settings.design', area: 'settings', description: 'Design: the UI and widget contracts, as documentation', state: 'on' },
  { key: 'settings.alm', area: 'settings', description: 'ALM and pipelines', state: 'preview' },
  { key: 'settings.keysAndSecrets', area: 'settings', description: 'Keys and secrets: scan agent files, set or missing', state: 'on' },
  { key: 'settings.vault', area: 'settings', description: 'Vault (Azure Key Vault and others, rotation)', state: 'preview' },
] as const satisfies readonly FeatureFlag[];

export type FlagKey = (typeof FEATURE_FLAGS)[number]['key'];
export type FlagMap = Record<FlagKey, FlagState>;

const KEYS = new Set<string>(FEATURE_FLAGS.map((f) => f.key));

/** Is this one of the known flag keys? */
export function isFlagKey(key: string): key is FlagKey {
  return KEYS.has(key);
}

/** The starting state of every flag. `hosted` applies the hosted service's own states (they only ever turn flags off). */
export function defaultFlags(opts: { hosted?: boolean } = {}): FlagMap {
  const out = {} as FlagMap;
  for (const f of FEATURE_FLAGS as readonly FeatureFlag[]) {
    const hosted = opts.hosted && f.hosted === 'off' ? 'off' : f.state;
    out[f.key as FlagKey] = hosted;
  }
  return out;
}

/** Apply overrides to the defaults. An override may only turn a flag `off`: any other value, and any unknown key, is
 *  ignored, so nothing outside the code's own list can switch a feature on or out of preview. Pure: inputs are not changed. */
export function resolveFlags(defaults: FlagMap, overrides?: Record<string, unknown> | null): FlagMap {
  const out = { ...defaults };
  if (!overrides || typeof overrides !== 'object') return out;
  for (const [k, v] of Object.entries(overrides)) {
    if (v === 'off' && isFlagKey(k) && k in out) out[k] = 'off';
  }
  return out;
}
