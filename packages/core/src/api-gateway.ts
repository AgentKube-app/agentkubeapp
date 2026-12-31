// The gateway's routes, the ones the console's Settings › Engine and gateway and Settings › Keys and secrets call, sent with
// the CLI's token: the gateway status (GET /api/connector), a one-time pairing code with the server's install command
// (POST /api/connector/pairing), the sandbox state (GET /api/connector/sandbox), the keys-and-secrets scan
// (GET /api/connector/secrets) and Disconnect (DELETE /api/connector/:id). Thin wrappers: the API issues the code, builds
// the install command, counts the plan's gateways and checks the role. Capability 20: the types are what the API sends.
import type { AgentKubeApp } from './api.js';
import { ApiError } from './client.js';
import * as R from './http/routes.js';
import { confirmSecretAddress, saveSecretValue, type SecretAddress, type SecretAddressConfirmed, type SecretGateway, type SecretSaved } from './http/secrets.js';
import type { GatewayPlacement, ToolPlace } from './http/index.js';

/** The images offered at install: standard, dev (the default) and slim. */
export type GatewayPairImage = 'standard' | 'dev' | 'slim';
export interface GatewayTool { name: string; description?: string; secrets?: Array<{ name: string; present: boolean }>; missing?: string[] }
/** A gateway row; also how it was installed (`deployMethod`, `via`) and its deploys (GatewayRowDeployFields, all optional). */
export interface GatewayView extends GatewayRowDeployFields {
  id: string;
  /** The gateway's machine name, as it reported it when it paired. */
  label: string;
  version: string;
  state: 'online' | 'offline';
  lastSeen: string | null;
  created: string;
  tools: GatewayTool[];
  /** R9: its sandbox's isolation, sealed or weak, as it last said (absent: not known). */
  isolation?: 'sealed' | 'weak';
  /** Its image flavour and the commands it found; older gateways report none. */
  capabilities?: { flavour: string; commands: string[] };
  /** The wire version it reports (absent: an older gateway). */
  wire?: number;
  /** Disconnect's question for this gateway, the console's words (absent from older servers). */
  confirm?: string;
}
/** One image offered at install: sealed always, when selected (dev), or never. */
export interface GatewayInstallOption { id: GatewayPairImage; label: string; note: string; ref: string; sandbox: 'always' | 'choice' | 'none' }
/** Allowed, or the console's faded title. */
export interface GatewayAllowed { allowed: boolean; title: string }
export interface GatewayStatus {
  /** False while the gateway is off for this organization, its plan or this runtime. */
  available: boolean;
  /** Gateways the plan allows. */
  max: number;
  connectors: GatewayView[];
  /** The images offered at install and the default (absent from older servers). */
  install?: { default: GatewayPairImage; images: GatewayInstallOption[]; profile: string };
  /** Pair a gateway / Re-pair, as the console fades them (absent from older servers); the Image row's Switch per target. */
  can?: { pair: GatewayAllowed; repair: GatewayAllowed; disconnect: GatewayAllowed; switch?: Record<'standard' | 'dev', GatewayAllowed> };
  /** The newest gateway version the server ships, and the Update line (absent from older servers). */
  latest?: string;
  latestText?: string;
  /** The Switch image commands per target (the console's text, sealed), and their line. */
  images?: Record<'standard' | 'dev', { docker: string; podman: string }>;
  switchText?: Record<'standard' | 'dev', string>;
  /** Everything else the server answers (placement, the demo switch, …): `aka gateway status --json` prints it all. */
  [field: string]: unknown;
}
/** The server's one install command, as argv for `docker` (the console prints the same as text). */
export interface GatewayInstall {
  image: GatewayPairImage; ref: string; sandbox: boolean; url: string; name: string; volume: string; network?: string; hostname?: string;
  /** The port on the gateway's machine for app previews (absent: 8800, or an older server). */
  port?: number;
  profile: string | null; seccompFile: string | null; prepare: string[] | null; args: string[]; again: string[];
}
/** A one-time pairing code. `expiresAt`: ISO time. Docker (no target): `docker`, `podman`, `install`. A cloud target (TP11):
 *  `target`, `commands`, `update`, `files`, `variables`, `secrets`, `notes`, `isolation`, `guide` instead. */
export interface GatewayPairing extends PairingTargetAnswer { code: string; expiresAt: string | number; docker?: string; podman?: string; image?: string; install?: GatewayInstall }
/** What the CLI tells the server about where the gateway runs; the server builds the command from it. `target` (TP11):
 *  `docker` (absent), `aci` or `cloudrun`. */
export interface GatewayPairParams extends PairingTargetBody {
  image: GatewayPairImage; sandbox?: boolean; url?: string; hostname?: string; name?: string; volume?: string; network?: string; ref?: string; seccompFile?: string;
  /** Re-pair: the gateway the new one replaces (it is disconnected when the code is used), so the plan's limit allows it. */
  replaces?: string;
  /** The port on the gateway's machine for app previews, 1024–65535 (default 8800). The gateway keeps 8800 inside its
   *  container; only `-p 127.0.0.1:<port>:8800` and the preview address change. TP39: without `name`, `volume` or `port`,
   *  the server picks ones no other gateway of the organization uses (the answer's `install`). */
  port?: number;
}
/** `isolation`: 'sealed' or 'weak'; null while no gateway is online. */
export interface GatewaySandbox { online: boolean; paired: boolean; isolation: 'sealed' | 'weak' | null;
  /** Step 3C: the conversation sandbox's settings (null: the gateway reports none, the defaults apply), its defaults and
   *  each setting's [lowest, highest] (absent from older servers). */
  config?: GatewaySandboxConfig | null; defaults?: GatewaySandboxConfig; limits?: Record<keyof GatewaySandboxConfig, [number, number]> }
/** The conversation sandbox's settings (Settings › Execution & Gateway › Conversation sandbox). */
export interface GatewaySandboxConfig { budgetPct: number; idleMinutes: number; callMemoryMb: number; callSeconds: number }
/** One key of the scan: names and status only, never a value; `detail` is the console's second line. */
export interface GatewaySecretKey { name: string; status: 'set' | 'missing'; source: string | null; usedBy: Array<{ file: string; kind: string; label: string }>; detail?: string; rotated?: string; auto?: boolean;
  /** For a key an MCP server's header uses: the address it can be sent to, and one that waits for a person. */ address?: SecretAddress }
/** GET /api/connector/secrets, an answer or a state; `line` is the console's gateway line (absent from older servers). */
export interface GatewaySecrets {
  status: number; keys: GatewaySecretKey[]; error?: string; reason?: string;
  line?: { title: string; sub: string }; connector?: { id: string; label: string; version: string };
  /** Who may use Add value (guidance only), as the console fades it (absent from older servers: everyone). */
  can?: { addValue: GatewayAllowed };
  /** For saving a value (setGatewaySecret): the organization and the gateways one can go to (absent from older servers and
   *  while every gateway is older). */
  org?: string; gateways?: SecretGateway[];
}

const OFF: GatewayStatus = { available: false, max: 0, connectors: [] };

/** GET /api/connector. A runtime without the route (404) is the same as the gateway being off, as in the console. */
export async function gatewayStatus(api: AgentKubeApp): Promise<GatewayStatus> {
  try {
    const s = await R.gatewayStatus<Partial<GatewayStatus>>(api.client);
    // S2-51: the whole answer (as the console reads it), with the three fields it always has made safe
    return { ...(s && typeof s === 'object' ? s : {}), available: !!s?.available, max: Number(s?.max ?? 0), connectors: Array.isArray(s?.connectors) ? s.connectors : [] };
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return OFF;
    throw e;
  }
}

/** POST /api/connector/pairing: the console's "Add a gateway" and `aka gateway add`. A one-time pairing code and the
 *  server's `docker run` for the gateway's machine (`docker`, `podman` as text, `install.args` as argv). Nothing runs here:
 *  the command is run where the gateway lives. 409 (ApiError) at the plan's gateway limit; a port outside 1024–65535 is
 *  refused before any request (Error, the same words as the CLI and the server). */
export function addGateway(api: AgentKubeApp, p: GatewayPairParams | GatewayPairImage = 'standard'): Promise<GatewayPairing> {
  const body: GatewayPairParams = typeof p === 'string' ? { image: p } : p;
  // TP11: the target, the Docker-only fields and the port checked before any request, with the server's words (spec
  // pairingBodyProblem, shared with the console; the CLI's names the flag)
  const problem = pairingBodyProblem(body);
  if (problem) return Promise.reject(new Error(problem));
  const target = installTargetOf(body.target, 'console') as InstallTarget;
  // with `via` the answer is the provider's (files, setup, `commands`, `why`), handed back whole as the console's client does
  if (target === 'docker' || body.via) return R.gatewayPairing<GatewayPairing>(api.client, body);
  // an older server answers Docker's command whatever the target: never hand that back as the cloud's
  return R.gatewayPairing<GatewayPairing>(api.client, body).then((a) => {
    const older = pairingAnswerProblem(target, a);
    if (older) throw new Error(older);
    return a;
  });
}
/** The same as `addGateway` (its name in 0.2.0, kept). */
export const gatewayPairing = addGateway;

/** The `docker` commands to run on the gateway's machine for logs, start, stop, update or switch, when Docker isn't where
 *  this code runs (spec: the CLI's message and the console's gateway card show the same). */
export { gatewayDockerCommands, gatewayDockerText, dockerLine, type GatewayContainer, GATEWAY_MANAGE_ACTIONS, gatewayPortOf, GATEWAY_PORT_RANGE, appPreviewLocalUrl, type GatewayManageAction, type GatewayDockerParams } from '@agentkubeapp/spec';
import { installTargetOf, words, pairingAnswerProblem, pairingBodyProblem, type GatewayRowDeployFields, type InstallTarget, type PairingTargetAnswer, type PairingTargetBody } from '@agentkubeapp/spec';
/** TP11: the server builds a cloud target's commands (one interface); `cloudTargetText` is how `aka gateway add` prints them. */
export { cloudTargetText, installTargetOf, INSTALL_TARGETS, type InstallTarget, type CloudTarget, type PairingTargetAnswer, type PairingTargetBody, type GeneratedFile } from '@agentkubeapp/spec';

/** GET /api/connector/sandbox. */
export function gatewaySandbox(api: AgentKubeApp): Promise<GatewaySandbox> {
  return R.gatewaySandbox<GatewaySandbox>(api.client);
}
/** Step 3C: PUT /api/connector/sandbox, the conversation sandbox's Save (503 offline, 409 an older gateway or its refusal,
 *  as ApiError). */
export function setGatewaySandbox(api: AgentKubeApp, config: GatewaySandboxConfig): Promise<{ ok: boolean; config: GatewaySandboxConfig }> {
  return R.setGatewaySandbox<{ ok: boolean; config: GatewaySandboxConfig }>(api.client, config);
}

/** GET /api/connector/secrets. The states (no gateway 409, offline 503, needs an update, no answer 504) are answers, not
 *  errors, as on the console's page; 404 is a runtime without the scan. */
export async function gatewaySecrets(api: AgentKubeApp): Promise<GatewaySecrets> {
  try {
    const r = await R.gatewaySecrets<Omit<GatewaySecrets, 'status'>>(api.client);
    return { ...r, status: 200, keys: Array.isArray(r?.keys) ? r.keys : [] };
  } catch (e) {
    if (e instanceof ApiError && e.status !== 401 && e.status !== 403) {
      const b = (e.body && typeof e.body === 'object' ? e.body : {}) as Partial<GatewaySecrets>;
      return { ...b, status: e.status, keys: [], error: typeof b.error === 'string' ? b.error : e.message };
    }
    throw e;
  }
}

/** Saves a key's value to the customer's gateway (POST /api/connector/secrets): the console's "Save to gateway" and
 *  `aka gateway secrets set`. The value is locked here, on this machine, with the gateway's own key: only that gateway can
 *  open it, and AgentKubeApp never sees it. `gateway`: its id or name, needed only with several. `secrets`: a scan just read
 *  (gatewaySecrets), not asked again. Only names the scan lists.
 *
 *  An MCP server's key is only sent to the address its server had when the value was saved. When that address changes,
 *  gatewaySecrets says `address.confirm` for the key; `confirmAddress` is a person's yes to the new one (`address.address`,
 *  as you showed it): the console's "Confirm address" and `--confirm-address`. Signed in as an Owner or Admin, never with an
 *  API key. */
export function setGatewaySecret(api: AgentKubeApp, i: { name: string; value: string; gateway?: string; secrets?: GatewaySecrets }): Promise<SecretSaved>;
export function setGatewaySecret(api: AgentKubeApp, i: { name: string; confirmAddress: string }): Promise<SecretAddressConfirmed>;
export async function setGatewaySecret(api: AgentKubeApp, i: { name: string; value: string; gateway?: string; secrets?: GatewaySecrets } | { name: string; confirmAddress: string }): Promise<SecretSaved | SecretAddressConfirmed> {
  if ('confirmAddress' in i) return confirmSecretAddress(api.client, { name: i.name, address: i.confirmAddress });
  const s = i.secrets ?? await gatewaySecrets(api);
  if (s.status !== 200) throw new Error(s.error ?? words('gateway.secretsUnavailable', 'sdk'));
  return saveSecretValue(api.client, s, i, 'sdk');
}

// ---- 2-3a: "Installed on this gateway", the console's Settings › Engine and gateway › Installed ---------------

/** The list's words (spec, the console's too). */
export {
  DEPS_MODE_LABEL, DEPS_SETTING_LABEL, INSTALLED_COLUMNS, INSTALLED_EMPTY, INSTALLED_NEEDS_GATEWAY, INSTALLED_REMOVE_NOTE, INSTALLED_TITLE, installedRowText, isDepsMode, installedAlertText, installedAlertTextFor, gatewayNameText,
  // a set held for the Owner, as the Installed row lists it (decided in the Inbox)
  heldRowText, heldWhat, type HeldAdvisory,
} from '@agentkubeapp/spec';
import type { HeldAdvisory } from '@agentkubeapp/spec';

export interface GatewayInstalledPackage { ecosystem: 'npm' | 'pypi' | 'nuget'; name: string; version: string; direct: boolean; verified?: 'verified' | 'unlisted' | 'blocked' }
export interface GatewayInstalledRow {
  id: string; kind: 'tool' | 'project' | 'viewer' | 'image'; state: 'installed' | 'pending'; packages: GatewayInstalledPackage[]; total: number;
  why: Array<{ tool?: string; agent?: string; project?: string; file?: string }>; installedAt: string | null; how: string; checkedAt: string | null;
  advisories: Array<{ id: string; severity: string; package: string }>; size: number | null; lastUsed: string | null; removable: boolean;
  gateway?: { id: string; label: string };
  /** held for the Owner (refused for a security advisory), what refused it; advisories below HIGH at install. */
  held?: 'advisory'; refused?: HeldAdvisory[]; atInstall?: Array<{ id: string; severity: string; package: string }>;
}
/** GET /api/connector/packages, an answer or a state (as Keys and secrets: no gateway, offline, needs an update, no answer). */
export interface GatewayInstalled {
  status: number; rows: GatewayInstalledRow[]; audit: Array<Record<string, unknown>>; gateways?: Array<{ id: string; label: string }>; total?: number;
  dependencies?: { mode: 'auto' | 'approve' | 'off'; label: string; problems: string[] };
  can?: { remove: GatewayAllowed; setting: GatewayAllowed };
  alerts?: number; alert?: string; line?: string; error?: string; reason?: string;
}
export async function gatewayPackages(api: AgentKubeApp): Promise<GatewayInstalled> {
  try {
    const r = await R.gatewayPackages<Omit<GatewayInstalled, 'status'>>(api.client);
    return { ...r, status: 200, rows: Array.isArray(r?.rows) ? r.rows : [], audit: Array.isArray(r?.audit) ? r.audit : [] };
  } catch (e) {
    if (e instanceof ApiError && e.status !== 401 && e.status !== 403) {
      const b = (e.body && typeof e.body === 'object' ? e.body : {}) as Partial<GatewayInstalled>;
      return { ...b, status: e.status, rows: [], audit: [], error: typeof b.error === 'string' ? b.error : e.message };
    }
    throw e;
  }
}
/** DELETE /api/connector/packages/:id (Remove). */
export function gatewayPackageRemove(api: AgentKubeApp, id: string): Promise<{ ok: boolean; message?: string }> {
  return R.removeGatewayPackage(api.client, id);
}
/** PUT /api/connector/packages/policy (Project dependencies: automatic, after approval, off). */
export function gatewayDependencies(api: AgentKubeApp, mode: 'auto' | 'approve' | 'off'): Promise<{ ok: boolean; message?: string }> {
  return R.gatewayDependencies(api.client, mode);
}
/** GET /api/connector/packages/sbom: CycloneDX JSON. */
export function gatewaySbom(api: AgentKubeApp): Promise<Record<string, unknown>> {
  return R.gatewaySbom(api.client);
}

// ---- gateway tags: the repository's gateways.yaml (spec gateway-tags), the console's Edit tags -----------------------

export {
  GATEWAYS_FILE, ENVIRONMENT_TAG, PROJECT_TAG, GATEWAY_TAGS_WORDS, parseGatewaysFile, serializeGatewaysFile, changeGatewayTags, parseTagArgs, tagsLine, gatewayDisplayName,
  environmentGateway, taggedEnvironments, APPROVAL_TAG, needsApproval,
  type GatewaysFile, type GatewayTagEntry,
} from '@agentkubeapp/spec';
import { GATEWAYS_FILE, parseGatewaysFile, serializeGatewaysFile, type GatewaysFile } from '@agentkubeapp/spec';
/** GET /api/files/gateways.yaml, parsed; no file (404) is no tags. */
export async function gatewayTags(api: AgentKubeApp): Promise<GatewaysFile> {
  try {
    const r = await R.getFile<{ content?: string }>(api.client, GATEWAYS_FILE);
    return parseGatewaysFile(typeof r?.content === 'string' ? r.content : '');
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return {};
    throw e;
  }
}
/** PUT /api/files/gateways.yaml (the console's Save in Edit tags; the files route's own gate: write on Agents). */
export function saveGatewayTags(api: AgentKubeApp, file: GatewaysFile, message: string): Promise<unknown> {
  return R.putFile(api.client, GATEWAYS_FILE, { content: serializeGatewaysFile(file), message });
}

/** Where a tool runs (Settings › MCP › a gateway tool's "Runs on"): AgentKubeApp (hosted) or the customer's gateway; GET
 *  /api/connector's `placement`: the default and each tool's own choice. Both are the shared API layer's. */
export type { GatewayPlacement, ToolPlace } from './http/index.js';
/** A tool's place: its own, else the default (the console's `placeOf`). */
export const placeOf = (p: GatewayPlacement, tool: string): ToolPlace => p.tools?.[tool] ?? p.default;
/** PUT /api/connector/placement: the console's Runs on (the whole placement, one tool changed). The server checks write on
 *  Deploy and refuses with the console's faded title ("Runs on · needs write on Deploy (you are …)"). */
export function gatewayPlacement(api: AgentKubeApp, placement: GatewayPlacement): Promise<{ ok: boolean; placement: GatewayPlacement }> {
  return R.gatewayPlacement(api.client, placement);
}

/** DELETE /api/connector/:id: disconnect one gateway (it stops being paired; its container is left alone). */
export function gatewayDisconnect(api: AgentKubeApp, id: string): Promise<{ ok: boolean; message?: string }> {
  return R.gatewayDisconnect<{ ok: boolean; message?: string }>(api.client, id);
}
