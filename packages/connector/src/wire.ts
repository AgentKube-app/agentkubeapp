// The customer-run connector's wire contract.
// Shared by the connector (this package, shipped in agentkubeapp/gateway) and AgentKubeApp's hosted side (a private package, the
// frontend). It holds only the shapes, limits and signing rules: nothing from the builder, engine, console or staff admin
// (no IP in the connector, ). Transport A: the connector calls out over HTTPS and long-polls for work.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify, type KeyObject } from 'node:crypto';

/** 2: connectors that run a project's own copy of a tool: the bundle may carry projects/<slug>/tools/<name>/<file>,
 *  and tools.run names the copy's project in `toolProject`. AgentKubeApp sends both only to connectors that report wire 2 or
 *  later with their polls; an older connector never gets them, and a run of a project's edited copy is refused for it.
 *  3: files over 10 MB, up to the limit AgentKubeApp sends for the conversation (LARGE_FILES_WIRE).
 *  4: MCP requests sent by the gateway with its own keys, and a key's value saved there (GATEWAY_KEYS_WIRE). */
export const WIRE_VERSION = 4;
/** The gateway version this build ships (AgentKubeApp answers it as the newest gateway, so the console and `aka gateway
 *  status` can say when a gateway is older). */
export { VERSION as CONNECTOR_VERSION } from './version.js';
/** The first wire version that runs a project's copy of a tool (tools.run `toolProject`). */
export const PROJECT_COPIES_WIRE = 2;
/** The first wire whose gateway takes a conversation's own file limit, over 10 MB (files.put `maxBytes`, tools.run
 *  `maxFileBytes`). */
export const LARGE_FILES_WIRE = 3;
/** The first wire that sends MCP requests with the gateway's keys (mcp.fetch) and saves a value (secrets.set). */
export const GATEWAY_KEYS_WIRE = 4;
/** The version in every signed text: unchanged by the wire version, so connectors of every version keep verifying. */
const SIGNED_WIRE = 1;

/** The only operations a connector serves. Anything else is refused at both ends. `secrets.names` returns names only.
 * files.* and work.cancel (phase C, AgentKubeApp's internal notes): a session's files live on the connector, in
 * /data/sessions/<session>/; an older connector answers "operation not allowed" for them. `secrets.inventory` (Keys
 *  and secrets): the organization's ${NAME} references, where each is used and whether this gateway has a value; names only. */
export const CONNECTOR_OPERATIONS = ['meta.hello', 'mcp.listTools', 'mcp.run', 'mcp.describe', 'tools.run', 'secrets.names', 'web.read', 'files.put', 'files.get', 'files.drop', 'files.remove', 'work.cancel', 'tools.prepare', 'sandbox.config', 'schedules.sync', 'secrets.inventory', 'packages.list', 'packages.remove', 'packages.approve',
  // 2-3b: Previews (previews.ts): a viewable copy made in the sandbox, its bytes, and one file of a site
  'previews.convert', 'previews.get', 'previews.site',
  // wire 4: one HTTP request of the MCP client, with the keys its headers name (mcp-fetch.ts)
  'mcp.fetch',
  // saving a key's value, locked for this gateway (secrets-set.ts)
  'secrets.set',
  // signing in to an MCP server's company; the sign-in is made and kept on the gateway (mcp-sign-ins.ts)
  'mcp.signIn.start', 'mcp.signIn.finish', 'mcp.signIn.forget'] as const;
export type ConnectorOperation = (typeof CONNECTOR_OPERATIONS)[number];
export const isConnectorOperation = (op: unknown): op is ConnectorOperation => typeof op === 'string' && (CONNECTOR_OPERATIONS as readonly string[]).includes(op);

/** Public addresses on agentkube.app (the frontend), all POST with JSON, all but `pair` signed by the connector. */
export const PATHS = { pair: '/connector/v1/pair', poll: '/connector/v1/poll', answer: '/connector/v1/answer', tools: '/connector/v1/tools', events: '/connector/v1/events' } as const;

export const LIMITS = {
  /** Largest request or answer body (the existing protocol's MAX_BODY_BYTES). */
  maxMessageBytes: 8 * 1024 * 1024,
  /** A pairing code is single use and lasts 15 minutes. */
  pairCodeTtlMs: 15 * 60_000,
  /** How long a poll waits for work before answering with none. */
  pollWaitMs: 25_000,
  /** A work item not picked up by then expires; the agent gets "your gateway is offline". */
  workTtlMs: 30_000,
  /** How long the engine waits for an answer to a picked-up item (a tool run). 3 minutes so an app build (npm install +
   *  build) fits until long jobs exist (E2E 2026-11-16: a React build was refused, then would have timed out at 60 s). */
  answerTimeoutMs: 180_000,
  /** How long one command tool may run on the connector, inside the answer time. */
  toolRunMs: 170_000,
  /** A connector not seen for this long is Offline. */
  onlineGraceMs: 75_000,
  /** Owners are emailed after this long offline. */
  offlineEmailMs: 10 * 60_000,
  /** Signed requests and work items older or newer than this are refused. */
  maxClockSkewMs: 5 * 60_000,
  /** Work items handed out per poll. */
  maxItemsPerPoll: 8,
  /** Tool files shipped to a connector: per file and in all. */
  maxToolFileBytes: 256 * 1024,
  maxToolBundleBytes: 2 * 1024 * 1024,
} as const;

/** What an agent's tool call gets when the organization's connector is not online. */
export const OFFLINE_MESSAGE = GATEWAY_OFFLINE;

/** Message-level encryption is not in wire version 1. Until it lands the
 *  feature stays behind SAAS_CONNECTOR (off) and must not be offered to customers; TLS 1.3 with X25519MLKEM768 protects the
 *  connection meanwhile. */
export const MESSAGE_ENCRYPTION = false;

/** The headers a connector signs every request with. */
export const HEADERS = { connector: 'x-akc-connector', time: 'x-akc-time', nonce: 'x-akc-nonce', signature: 'x-akc-signature' } as const;

// ---- messages ------------------------------------------------------------------------------------------------------

/** Pairing: the code from the console, and the public half of a key pair the connector made itself. */
export interface PairRequest { code: string; publicKey: string; version: string; /** A label the owner sees, e.g. the host name. Optional. */ label?: string;
  /** The container, volume and port on its machine it really runs with, when its starter said so (GATEWAY_CONTAINER_ENV).
   *  Optional: older gateways send none, and a server that doesn't know it, or finds it not valid, ignores it. */
  container?: GatewayContainer }
export interface PairResponse { connectorId: string; org: string; /** AgentKubeApp's public key: every work item is signed with it. */ serverKey: string }

/** What the connector reports with each poll. */
/** The image flavours: the Connector page offers standard and dev; slim is documented only; custom is an owner's own. */
export const FLAVOURS = ['standard', 'dev', 'slim', 'custom'] as const;
export type Flavour = (typeof FLAVOURS)[number];
/** The commands a connector looks for and reports: what tools may need (`needs:` in TOOL.md). */
export const CAPABILITY_COMMANDS = ['node', 'npm', 'npx', 'python3', 'chromium', 'soffice', 'git', 'dotnet', 'gcloud', 'aws', 'az'] as const;
/** What the dev tag adds to the standard one (D1). */
export const DEV_ONLY_COMMANDS = ['npm', 'npx', 'dotnet', 'gcloud', 'aws', 'az'] as const;
/** Gateway blocks (harness v2, W4): ready-made steps a thin tool calls through one command, `agentkube-block <block> …`,
 *  installed in the standard image (and so in dev). A connector reports the blocks it has, so the builder prefers a call to a
 *  block over a long inline script. */
export const BLOCKS = ['html-to-image', 'docs', 'zip', 'read-page'] as const;
export type Block = (typeof BLOCKS)[number];
export const BLOCK_COMMAND = 'agentkube-block';
/** What a connector reports about itself: its image flavour, the commands it found and the blocks it has (none on older
 *  connectors and on images without `agentkube-block`). */
export interface Capabilities { flavour: Flavour; commands: string[]; blocks?: string[]; /** It can sign in to MCP servers (mcp.signIn.*, and mcp.fetch with `signIn`). Absent: an older gateway. */ mcpSignIn?: true }

export interface PollRequest {
  version: string;
  /** Its WIRE_VERSION. Older connectors send none: wire 1. */
  wire?: number;
  /** Its image flavour and commands (D3). Sent with the tool list. Older connectors send none. */
  capabilities?: Capabilities;
  /** The tools bundle it has loaded (ToolsResponse.version), so AgentKubeApp knows whether to tell it to fetch again. */
  toolsVersion: string | null;
  /** Its current tool list, names and descriptions only. Sent when it changed (or on the first poll). */
  tools?: Array<{ name: string; description?: string; /** Secret names this tool needs, and whether the connector has them. Names only. */ secrets?: Array<{ name: string; present: boolean }> }>;
  /** Scheduled runs: the version of the schedule list it holds (null: a clock with none yet); absent on older
   *  connectors. AgentKubeApp sends schedules.sync when it differs. */
  schedulesVersion?: string | null;
}
export interface PollResponse { work: WorkItem[]; /** The tools bundle the connector should have; different from its own = fetch PATHS.tools. */ toolsVersion: string; /** Northwind demo tools on (example workspaces). */ demo: boolean }

/** One request to the connector, signed by AgentKubeApp. */
export interface WorkItem { id: string; connectorId: string; op: ConnectorOperation; args: Record<string, unknown>; expiresAt: number; nonce: string; signature: string }
export type WorkAnswer = { id: string; result: unknown } | { id: string; error: string };

/** The tool files the builder made for this organization: only `tools/<name>/<file>` from its own repository. */
export interface ToolsResponse {
  version: string; files: Array<{ path: string; content: string }>;
  /** Signed by AgentKubeApp for this one connector: tool files can hold commands that run on the customer's machine, so
   *  the connector loads only a bundle AgentKubeApp signed, made for it, recently. */
  connectorId: string; issuedAt: number; signature: string;
}

/** meta.hello's result. */
export interface HelloResult {
  version: string; wire: number; tools: number; demo: boolean; capabilities?: Capabilities;
  /** Item 6a: the conversation sandbox's settings and how strongly runs are isolated. Older connectors report neither. */
  sandbox?: SandboxConfig; isolation?: Isolation;
  /** Scheduled runs: the schedules this gateway keeps and when it fires next. Older connectors report none. */
  schedules?: ScheduleSummary;
}

// ---- scheduled runs: the clock on the gateway -------------

/** One schedule as the engine syncs it (schedules.sync). `every` is a duration ("30s", "5m", "1h30m", "1d") or seconds,
 *  30 s at least; `cron` is five fields read in `tz` (an IANA zone, default UTC). Exactly one of `every` and `cron`. */
export interface SyncedSchedule { agent: string; id: string; every?: string | number; cron?: string; tz?: string; missed?: 'once' | 'skip'; paused?: boolean }
/** schedules.sync's request: the organization's whole list (it replaces the one kept). Paused state is per entry
 *  (`paused: true`) or as a list of "<agent>/<id>" keys. */
export interface SchedulesSyncArgs { schedules: SyncedSchedule[]; paused?: string[]; /** The list's version, reported back in PollRequest.schedulesVersion. */ version?: string; org?: string }
export interface SchedulesSyncResult { count: number; next: string | null; refused: Array<{ agent: string; id: string; error: string }> }
export interface ScheduleSummary { count: number; paused: number; next: string | null; lastFired: string | null }
/** The gateway's side of the clock: a slot is the ISO time it was due at; the engine de-duplicates by (agent, id, slot). */
export interface ScheduleFire { agent: string; id: string; slot: string }
/** What the connector sends on its own (not an answer to a work item): signed, POST PATHS.events. */
export type ConnectorEvent = { type: 'schedule.fire' } & ScheduleFire;
export interface EventsRequest { events: ConnectorEvent[] }
export interface EventsResponse { accepted: number; results?: Array<ScheduleFire & { status: string; session?: string; error?: string }> }
export const SCHEDULE_LIMITS = { minEverySeconds: 30, maxEverySeconds: 366 * 86_400, maxSchedules: 500, maxEventsPerPost: 20 } as const;

// ---- item 6a: tool packages and the conversation sandbox ----------

/** sandbox.config, kept in /data/config/sandbox.json. */
export interface SandboxConfig { budgetPct: number; idleMinutes: number; callMemoryMb: number; callSeconds: number }
export const SANDBOX_DEFAULTS: SandboxConfig = { budgetPct: 60, idleMinutes: 15, callMemoryMb: 1024, callSeconds: 300 };
/** Inclusive bounds of each setting (the same as AgentKubeApp's side). */
export const SANDBOX_LIMITS: Record<keyof SandboxConfig, readonly [number, number]> = { budgetPct: [10, 90], idleMinutes: [1, 240], callMemoryMb: [128, 16384], callSeconds: [10, 3600] };
/** sealed: each conversation in its own bubblewrap sandbox; weak: the host allows no user namespaces, so runs go as the
 *  separate `tools` user with the same limits. */
export type Isolation = 'sealed' | 'weak';

/** tools.prepare's request: a package set and its hash. */
export interface PrepareArgs { hash: string; npm: string[]; pip: string[];
  /** (added) The organization's blocked packages: refused anywhere in the set, never held for an approval. */
  blocked?: Array<{ ecosystem: string; name: string }>;
  /** (added) The call again after an approval decided in AgentKubeApp's Inbox (as DepsArgs.approved): the held pairs the
   *  token names pass, checked again; a token naming nothing held is ignored. */
  approved?: { token: string; by: string } }
export interface PrepareResult { ready: true; hash: string; installed: string[] }
/** (added) tools.prepare's answer when the check held something in the set (a high or critical advisory): nothing was
 *  installed, and the same call runs again with `approved` after Approve. */
export interface PrepareHeld { ready: false; needsApproval: NeedsApproval }
/** npm: name@x.y.z (scoped too); pip: name==x.y.z. Exact versions only. */
export const NPM_EXACT = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*@\d+\.\d+\.\d+$/;
export const PIP_EXACT = /^[A-Za-z0-9][A-Za-z0-9._-]*==\d+\.\d+\.\d+$/;
/** The package set's hash: sha256 hex of JSON.stringify({ npm, pip }) with both lists sorted (the runtime's packageHash). */
export const packageSetHash = (npm: string[], pip: string[]) => createHash('sha256').update(JSON.stringify({ npm: [...npm].sort(), pip: [...pip].sort() })).digest('hex');
export const PACKAGE_HASH = /^[0-9a-f]{64}$/;

// ---- 2-3a: the automatic dependency installer and the "Installed on this gateway" report ---------------------------

/** tools.run's `deps` (sent by AgentKubeApp from the organization's packages.yaml): the installer's mode ('cached': an end
 *  customer's run, which uses what is installed and never installs), the organization's verified additions and blocks, and
 *  who started the run (for "approved by"). Absent: 'auto' with the shipped list only. */
export interface DepsArgs {
  mode?: 'auto' | 'approve' | 'off' | 'cached';
  verified?: Array<{ ecosystem: string; name: string }>;
  blocked?: Array<{ ecosystem: string; name: string }>;
  /** (added) The run again after an approval decided in AgentKubeApp's Inbox: the set the approval named (its `token`, a
   *  set waiting for approval) and who approved. The set is installed first (checked again: only what was held passes),
   *  then the tool runs. A token naming no waiting set is ignored. */
  approved?: { token: string; by: string };
}
/** (added) tools.run's answer when the run waits for an approval instead (a project's dependencies held for a security
 *  advisory, or the organization's setting asks for approval): what the Inbox item shows and who may decide. The tool did
 *  not run (or, for a project the run itself wrote, ran and failed without it); the same call runs again with
 *  `deps.approved` after Approve. `gate`: the organization's action that may decide (AgentKubeApp checks it). */
export interface NeedsApproval { title: string; facts: Record<string, string>; gate: 'gateway.packageApproveRefused' | 'gateway.packageApprove'; token: string; note?: string;
  /** (added) The packages held for a security advisory, each with its advisories (the facts, structured). */
  packages?: HeldPackage[] }
export interface HeldPackage { name: string; version: string; advisories: Array<{ id: string; severity: string }> }
/** Why a set is on the gateway: the tool, agent and project that asked (and, for a project, its manifest file). */
export interface InstalledWhy { tool?: string; agent?: string; project?: string; file?: string }
export interface InstalledPackage { ecosystem: 'npm' | 'pypi' | 'nuget'; name: string; version: string; direct: boolean; verified?: 'verified' | 'unlisted' | 'blocked' }
/** One row of packages.list: an installed set (a tool's packages, a project's dependencies), one waiting for approval, or
 *  the image's own libraries. Sizes in bytes; times ISO. */
export interface InstalledRow {
  id: string;
  kind: 'tool' | 'project' | 'viewer' | 'image';
  state: 'installed' | 'pending';
  /** The direct packages (what the tool or manifest named), each with its version. */
  packages: InstalledPackage[];
  /** How many packages in all (with everything they pulled in). */
  total: number;
  why: InstalledWhy[];
  installedAt: string | null;
  /** 'automatically', 'approved by <who>', or 'in the image'. */
  how: string;
  checkedAt: string | null;
  /** Advisories found since install (the daily re-check); empty when clean. */
  advisories: Array<{ id: string; severity: string; package: string }>;
  size: number | null;
  lastUsed: string | null;
  removable: boolean;
  /** (added; older gateways send none): a pending set the installer refused for a CRITICAL / HIGH advisory, held for
   *  the organization's Owner (decided in the Inbox; the run again installs it); what refused it; the conversations whose
   *  runs hit it (never shown). */
  held?: 'advisory';
  refused?: HeldAdvisory[];
  sessions?: string[];
  /** advisories below HIGH the set was installed with (installed, and named in Checks). */
  atInstall?: Array<{ id: string; severity: string; package: string }>;
}
/** packages.approve's request: the set, who approves, the organization's lists; `acceptAdvisories` only from the
 *  Owner's Approve install route, and only for a held set. */
export interface PackagesApproveArgs { id: string; by?: string; deps?: DepsArgs; acceptAdvisories?: boolean }
export interface PackagesApproveResult { approved: true; id: string; installed: number; /** it was already approved and installed (a second Approve). */ already?: boolean }
export interface InstalledAudit { at: string; action: 'install' | 'remove' | 'refuse' | 'approve' | 'pending' | 'sweep' | 'advisory'; id?: string; what: string; by?: string }
export interface PackagesListResult { rows: InstalledRow[]; audit: InstalledAudit[]; /** Every installed package, for the SBOM: ecosystem, name, version, and the row it belongs to. */ all: Array<{ ecosystem: string; name: string; version: string; row: string }> }

// ---- what may be shipped -------------------------------------------------------------------------------------------

/** Only files directly inside one tool's folder under tools/: no dot files, no climbing out, nothing else from the repository.
 *  Wire 2 also ships a project's own copy of a tool, projects/<slug>/tools/<name>/<file> (projectToolPath). */
export function isShippableToolPath(p: string): boolean {
  return isOrgToolPath(p) || projectToolPath(p) !== null;
}
/** The organization's tool files only, tools/<name>/<file>: what a wire 1 connector accepts. */
export function isOrgToolPath(p: string): boolean {
  return /^tools\/[a-z0-9][a-z0-9_-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(p) && !p.includes('..');
}
/** A project's copy of a tool in the bundle: projects/<slug>/tools/<name>/<file>, its parts; null for anything else. */
export function projectToolPath(p: string): { project: string; name: string; file: string } | null {
  const m = /^projects\/([a-z0-9][a-z0-9-]{0,62})\/tools\/([a-z0-9][a-z0-9_-]*)\/([A-Za-z0-9][A-Za-z0-9._-]*)$/.exec(p);
  return m && !p.includes('..') ? { project: m[1], name: m[2], file: m[3] } : null;
}

// ---- keys and secrets: secrets.inventory -------------------------------------------------------------------

/** The files AgentKubeApp sends with secrets.inventory for the gateway to scan for ${NAME}: agent files, tool files, .mcp.json,
 *  providers.yaml and channels.yaml. Nothing else of the repository; memory and knowledge under agents/ are left out. */
/** R4 channel bindings of one project (projects/<slug>/channels.yaml), scanned like the organization's channels.yaml. */
export const PROJECT_CHANNELS = /^projects\/([a-z0-9][a-z0-9-]*)\/channels\.ya?ml$/;
export function isInventoryPath(p: string): boolean {
  if (p.includes('..') || p.includes('//')) return false;
  if (p === '.mcp.json' || p === 'providers.yaml' || p === 'channels.yaml') return true;
  // R3 (JR45 low): a project's own channel bindings (R4: projects/<slug>/channels.yaml)
  if (PROJECT_CHANNELS.test(p)) return true;
  if (/^tools\/[a-z0-9][a-z0-9_-]*\/TOOL\.md$/.test(p)) return true;
  return /^agents\/[A-Za-z0-9][A-Za-z0-9._/-]*\.(md|ya?ml)$/.test(p) && !/\/(memory|knowledge)\//.test(p);
}
export const INVENTORY_LIMITS = { maxFiles: 2000, maxFileBytes: 256 * 1024, maxTotalBytes: 4 * 1024 * 1024 } as const;
/** Where a reference sits: an agent file, a tool, an MCP server in .mcp.json, a provider or a channel. */
export type SecretUseKind = 'agent' | 'tool' | 'mcp' | 'provider' | 'channel';
export interface SecretUse { file: string; kind: SecretUseKind; /** e.g. the agent's name, tools/<name>, the server's name, "providers · gemini". */ label: string }
/** One name: where it is used, whether the gateway has a value for it, and which source has it (null when missing).
 *  Never the value. `source` is a source id: 'env' (the container's environment) or '.env' (/data/.env); a vault later. */
export interface SecretKeyStatus { name: string; usedBy: SecretUse[]; status: 'set' | 'missing'; source: string | null }
export interface InventoryResult { keys: SecretKeyStatus[]; scanned: number; sources: string[];
  /** From wire 4: this gateway's public locking key (spec sealed-value.ts), which a value is locked with, and its time now,
   *  which the lock holds: a value locked before the name's last save is refused. */
  sealKey?: string; sealAt?: number }
/** secrets.set: a value locked for this organization, gateway and name, and the one address an MCP server's key may be sent
 *  to (the lock holds it). Without `sealed`: the address alone, which a person confirmed. The answer never holds the value.
 *  `shadowed`: the container's environment has the same name, and it wins. */
export interface SecretsSetArgs { name: string; sealed?: SealedValue; address?: string }
export interface SecretsSetResult { name: string; source?: '.env'; shadowed?: true; address?: string }
/** A secret name: the one rule, shared with Gallery templates (@agentkubeapp/spec catalog.ts). */
export { SECRET_NAME } from '@agentkubeapp/spec';
import type { HeldAdvisory, SealedValue } from '@agentkubeapp/spec';
import { GATEWAY_OFFLINE, type GatewayContainer } from '@agentkubeapp/spec'; // one source for the gateway's names
export type { HeldAdvisory };

// ---- keys and secrets: mcp.fetch -----------------------------------------------------------------------------------

/** One HTTP request of AgentKubeApp's MCP client. `headers` may name keys as ${NAME}: the gateway fills them in, there and
 *  nowhere else. */
export interface McpFetchArgs { /** The server's name in .mcp.json. */ server: string; url: string; method: string; headers: Record<string, string>; body?: string; timeoutMs: number;
  /** The one address AgentKube.app keeps for each key. The gateway keeps its own too: a key goes only where both say. */ addresses: Record<string, string>;
  /** Send it with the sign-in kept here for this server, at exactly this address. */ signIn?: true }
/** The server's answer: the status, the few headers the client reads and the whole body as text. */
export interface McpFetchResult { status: number; headers: Record<string, string>; body: string }
/** Why a request was not answered. Codes and names only, AgentKubeApp has the words: nothing the server or the network said.
 *  `network`: `detail` is the system's error code. The first six are decided before anything is sent:
 *  `other_address` the key is kept for another address, `no_address` it is kept for none yet. With `signIn`: `signed_out` no
 *  sign-in is kept here for this server and address, `ended` the company does not renew it any more. */
export type McpFetchCode = 'no_value' | 'reserved' | 'other_address' | 'no_address' | 'address' | 'refused' | 'redirect' | 'too_large' | 'timeout' | 'network' | 'signed_out' | 'ended';
export interface McpFetchFailure { code: McpFetchCode; /** The key's name. */ name?: string; /** other_address: the address the key is kept for. */ address?: string; detail?: string }
const MCP_FETCH_FAILURE = 'mcp.fetch: ';
/** A failure as the work answer's error text, and back (null: another error). */
export const mcpFetchError = (f: McpFetchFailure): string => MCP_FETCH_FAILURE + JSON.stringify(f);
export function mcpFetchFailure(error: string): McpFetchFailure | null {
  if (!error.startsWith(MCP_FETCH_FAILURE)) return null;
  try {
    const f = JSON.parse(error.slice(MCP_FETCH_FAILURE.length)) as Record<string, unknown>;
    if (typeof f?.code !== 'string') return null;
    const text = (k: string) => (typeof f[k] === 'string' ? { [k]: (f[k] as string).slice(0, 300) } : {});
    return { code: f.code as McpFetchCode, ...text('name'), ...text('address'), ...text('detail') };
  } catch { return null; }
}

// ---- signing in to MCP servers -------------------------------------------------------------------------------------

/** mcp.signIn.start: what the server publishes about its sign-in, read by AgentKube.app, and the state it made. The answer is
 *  the company's own page to open. `clientId`: our published client file; without it, `registrationEndpoint`. */
export interface McpSignInStartArgs {
  /** This sign-in, made by AgentKube.app. */ id: string; /** The server's name in .mcp.json, and its address there. */ server: string; url: string;
  state: string; issuer: string; resource: string; redirectUri: string; scope?: string;
  authorizationEndpoint: string; tokenEndpoint: string; revocationEndpoint?: string; registrationEndpoint?: string; clientId?: string;
  /** The company says it names itself in the return (RFC 9207). */ issRequired?: true;
}
export interface McpSignInFinishArgs { state: string; code: string; iss?: string }
export interface McpSignInForgetArgs { server: string; id: string }
/** Why a sign-in did not work: codes only. `expired`: the state is unknown, used or too old. `issuer`: another company
 *  answered. `denied`: the company refused. `register`: it did not take the registration. `answer`: no usable answer. */
export type McpSignInCode = 'expired' | 'issuer' | 'denied' | 'register' | 'answer' | 'address' | 'refused' | 'network' | 'signed_out' | 'ended';
export interface McpSignInFailure { code: McpSignInCode }
const MCP_SIGN_IN_FAILURE = 'mcp.signIn: ';
export const mcpSignInError = (f: McpSignInFailure): string => MCP_SIGN_IN_FAILURE + JSON.stringify(f);
export function mcpSignInFailure(error: string): McpSignInFailure | null {
  if (!error.startsWith(MCP_SIGN_IN_FAILURE)) return null;
  try { const f = JSON.parse(error.slice(MCP_SIGN_IN_FAILURE.length)) as { code?: unknown }; return typeof f?.code === 'string' ? { code: f.code as McpSignInCode } : null; } catch { return null; }
}

// ---- keys and signatures (Ed25519) ---------------------------------------------------------------------------------

const b64u = (b: Buffer) => b.toString('base64url');

export function newKeyPair(): { publicKey: string; privateKey: string } {
  const k = generateKeyPairSync('ed25519');
  return { publicKey: b64u(k.publicKey.export({ type: 'spki', format: 'der' })), privateKey: b64u(k.privateKey.export({ type: 'pkcs8', format: 'der' })) };
}
export const publicKeyOf = (spki: string): KeyObject => createPublicKey({ key: Buffer.from(spki, 'base64url'), format: 'der', type: 'spki' });
export const privateKeyOf = (pkcs8: string): KeyObject => createPrivateKey({ key: Buffer.from(pkcs8, 'base64url'), format: 'der', type: 'pkcs8' });

/** JSON with object keys sorted, so the same value always hashes the same. */
export function stableJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  return `{${Object.keys(v as object).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`).join(',')}}`;
}
export const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('base64url');
export const nonce = () => b64u(randomBytes(16));

/** The signed text of a connector's request: unambiguous (a JSON list), over method, path, body hash, time and nonce. */
export const requestText = (method: string, path: string, body: string, time: number, n: string) => JSON.stringify(['akc-req', SIGNED_WIRE, method.toUpperCase(), path, sha256(body), time, n]);
/** The signed text of a work item. */
export const workText = (w: Omit<WorkItem, 'signature'>) => JSON.stringify(['akc-work', SIGNED_WIRE, w.id, w.connectorId, w.op, sha256(stableJson(w.args)), w.expiresAt, w.nonce]);

export const signText = (text: string, privateKey: KeyObject | string) => b64u(sign(null, Buffer.from(text), typeof privateKey === 'string' ? privateKeyOf(privateKey) : privateKey));
export function verifyText(text: string, signature: string, publicKey: KeyObject | string): boolean {
  try { return verify(null, Buffer.from(text), typeof publicKey === 'string' ? publicKeyOf(publicKey) : publicKey, Buffer.from(signature, 'base64url')); } catch { return false; }
}

/** Headers for one signed request from the connector. */
export function signRequest(o: { connectorId: string; privateKey: KeyObject | string; method: string; path: string; body: string; now?: number }): Record<string, string> {
  const time = o.now ?? Date.now(); const n = nonce();
  return { [HEADERS.connector]: o.connectorId, [HEADERS.time]: String(time), [HEADERS.nonce]: n, [HEADERS.signature]: signText(requestText(o.method, o.path, o.body, time, n), o.privateKey) };
}

/** Check a signed request. `seen` refuses a replayed nonce (the caller keeps nonces for maxClockSkewMs). */
export function checkRequest(o: { headers: (name: string) => string | undefined; method: string; path: string; body: string; publicKey: KeyObject | string; seen: (connectorId: string, nonce: string) => boolean; now?: number }): { ok: true; connectorId: string } | { ok: false; error: string } {
  const id = o.headers(HEADERS.connector); const t = Number(o.headers(HEADERS.time)); const n = o.headers(HEADERS.nonce); const s = o.headers(HEADERS.signature);
  if (!id || !n || !s || !Number.isFinite(t)) return { ok: false, error: 'unsigned request' };
  if (Math.abs((o.now ?? Date.now()) - t) > LIMITS.maxClockSkewMs) return { ok: false, error: 'stale request' };
  if (!verifyText(requestText(o.method, o.path, o.body, t, n), s, o.publicKey)) return { ok: false, error: 'bad signature' };
  if (o.seen(id, n)) return { ok: false, error: 'replayed request' };
  return { ok: true, connectorId: id };
}

/** The signed text of a tools bundle: this connector, when, the version and the files' hash. */
export const toolsText = (t: Omit<ToolsResponse, 'signature'>) => JSON.stringify(['akc-tools', SIGNED_WIRE, t.connectorId, t.issuedAt, t.version, sha256(stableJson(t.files))]);

export function signTools(t: Omit<ToolsResponse, 'signature'>, serverPrivateKey: KeyObject | string): ToolsResponse {
  return { ...t, signature: signText(toolsText(t), serverPrivateKey) };
}
/** The connector's check of a tools bundle: AgentKubeApp's signature, its own id, recent, a version matching the files, and
 *  only shippable paths. */
export function checkTools(t: ToolsResponse, o: { connectorId: string; serverKey: KeyObject | string; now?: number }): string | null {
  if (!t || typeof t !== 'object' || !Array.isArray(t.files) || typeof t.version !== 'string' || typeof t.signature !== 'string') return 'malformed tools bundle';
  if (t.connectorId !== o.connectorId) return 'tools bundle for another connector';
  if (!Number.isFinite(t.issuedAt) || Math.abs((o.now ?? Date.now()) - t.issuedAt) > LIMITS.maxClockSkewMs) return 'stale tools bundle';
  if (t.files.some((f) => !f || typeof f.path !== 'string' || typeof f.content !== 'string' || !isShippableToolPath(f.path))) return 'tools bundle holds a file outside tools/';
  if (t.version !== sha256(stableJson(t.files))) return 'tools bundle version does not match its files';
  if (!verifyText(toolsText(t), t.signature, o.serverKey)) return 'bad signature on tools bundle';
  return null;
}

export function signWork(w: Omit<WorkItem, 'signature'>, serverPrivateKey: KeyObject | string): WorkItem {
  return { ...w, signature: signText(workText(w), serverPrivateKey) };
}
/** The connector's check of a work item: AgentKubeApp's signature, its own id, an allowed operation, not expired, not replayed. */
export function checkWork(w: WorkItem, o: { connectorId: string; serverKey: KeyObject | string; seen: (nonce: string) => boolean; now?: number }): string | null {
  if (!w || typeof w !== 'object') return 'malformed work item';
  if (w.connectorId !== o.connectorId) return 'work item for another connector';
  if (!isConnectorOperation(w.op)) return `operation not allowed: ${String(w.op)}`;
  if (!w.args || typeof w.args !== 'object' || Array.isArray(w.args)) return 'args must be an object';
  const now = o.now ?? Date.now();
  if (w.expiresAt < now || w.expiresAt > now + LIMITS.answerTimeoutMs + LIMITS.maxClockSkewMs) return 'work item expired';
  if (!verifyText(workText(w), w.signature, o.serverKey)) return 'bad signature';
  if (o.seen(w.nonce)) return 'replayed work item';
  return null;
}
