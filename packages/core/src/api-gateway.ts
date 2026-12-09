// The gateway's routes, the ones the console's Settings › Engine and gateway and Settings › Keys and secrets call, sent with
// the CLI's token: the gateway status (GET /api/connector), a one-time pairing code with the server's install command
// (POST /api/connector/pairing), the sandbox state (GET /api/connector/sandbox), the keys-and-secrets scan
// (GET /api/connector/secrets) and Disconnect (DELETE /api/connector/:id). Thin wrappers: the API issues the code, builds
// the install command, counts the plan's gateways and checks the role. Capability 20: the types are what the API sends.
import type { AgentKubeApp } from './api.js';
import { ApiError } from './client.js';

/** The images offered at install: standard, dev (the default) and slim. */
export type GatewayPairImage = 'standard' | 'dev' | 'slim';
export interface GatewayTool { name: string; description?: string; secrets?: Array<{ name: string; present: boolean }>; missing?: string[] }
export interface GatewayView {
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
  profile: string | null; seccompFile: string | null; prepare: string[] | null; args: string[]; again: string[];
}
/** A one-time pairing code. `expiresAt`: ISO time. */
export interface GatewayPairing { code: string; expiresAt: string | number; docker?: string; podman?: string; image?: string; install?: GatewayInstall }
/** What the CLI tells the server about where the gateway runs; the server builds the command from it. */
export interface GatewayPairParams {
  image: GatewayPairImage; sandbox?: boolean; url?: string; hostname?: string; name?: string; volume?: string; network?: string; ref?: string; seccompFile?: string;
  /** Re-pair: the gateway the new one replaces (it is disconnected when the code is used), so the plan's limit allows it. */
  replaces?: string;
}
/** `isolation`: 'sealed' or 'weak'; null while no gateway is online. */
export interface GatewaySandbox { online: boolean; paired: boolean; isolation: 'sealed' | 'weak' | null }
/** One key of the scan: names and status only, never a value; `detail` is the console's second line. */
export interface GatewaySecretKey { name: string; status: 'set' | 'missing'; source: string | null; usedBy: Array<{ file: string; kind: string; label: string }>; detail?: string; rotated?: string; auto?: boolean }
/** GET /api/connector/secrets, an answer or a state; `line` is the console's gateway line (absent from older servers). */
export interface GatewaySecrets {
  status: number; keys: GatewaySecretKey[]; error?: string; reason?: string;
  line?: { title: string; sub: string }; connector?: { id: string; label: string; version: string };
  /** Who may use Add value (guidance only), as the console fades it (absent from older servers: everyone). */
  can?: { addValue: GatewayAllowed };
}

const OFF: GatewayStatus = { available: false, max: 0, connectors: [] };

/** GET /api/connector. A runtime without the route (404) is the same as the gateway being off, as in the console. */
export async function gatewayStatus(api: AgentKubeApp): Promise<GatewayStatus> {
  try {
    const s = await api.client.request<Partial<GatewayStatus>>('GET', '/api/connector');
    // S2-51: the whole answer (as the console reads it), with the three fields it always has made safe
    return { ...(s && typeof s === 'object' ? s : {}), available: !!s?.available, max: Number(s?.max ?? 0), connectors: Array.isArray(s?.connectors) ? s.connectors : [] };
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return OFF;
    throw e;
  }
}

/** POST /api/connector/pairing: the console's Pair a gateway. 409 (ApiError) at the plan's gateway limit. */
export function gatewayPairing(api: AgentKubeApp, p: GatewayPairParams | GatewayPairImage = 'standard'): Promise<GatewayPairing> {
  return api.client.request<GatewayPairing>('POST', '/api/connector/pairing', typeof p === 'string' ? { image: p } : p);
}

/** GET /api/connector/sandbox. */
export function gatewaySandbox(api: AgentKubeApp): Promise<GatewaySandbox> {
  return api.client.request<GatewaySandbox>('GET', '/api/connector/sandbox');
}

/** GET /api/connector/secrets. The states (no gateway 409, offline 503, needs an update, no answer 504) are answers, not
 *  errors, as on the console's page; 404 is a runtime without the scan. */
export async function gatewaySecrets(api: AgentKubeApp): Promise<GatewaySecrets> {
  try {
    const r = await api.client.request<Omit<GatewaySecrets, 'status'>>('GET', '/api/connector/secrets');
    return { ...r, status: 200, keys: Array.isArray(r?.keys) ? r.keys : [] };
  } catch (e) {
    if (e instanceof ApiError && e.status !== 401 && e.status !== 403) {
      const b = (e.body && typeof e.body === 'object' ? e.body : {}) as Partial<GatewaySecrets>;
      return { ...b, status: e.status, keys: [], error: typeof b.error === 'string' ? b.error : e.message };
    }
    throw e;
  }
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
    const r = await api.client.request<Omit<GatewayInstalled, 'status'>>('GET', '/api/connector/packages');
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
  return api.client.request('DELETE', `/api/connector/packages/${encodeURIComponent(id)}`);
}
/** PUT /api/connector/packages/policy (Project dependencies: automatic, after approval, off). */
export function gatewayDependencies(api: AgentKubeApp, mode: 'auto' | 'approve' | 'off'): Promise<{ ok: boolean; message?: string }> {
  return api.client.request('PUT', '/api/connector/packages/policy', { dependencies: mode });
}
/** GET /api/connector/packages/sbom: CycloneDX JSON. */
export function gatewaySbom(api: AgentKubeApp): Promise<Record<string, unknown>> {
  return api.client.request('GET', '/api/connector/packages/sbom');
}

/** Where a tool runs (Settings › MCP › a gateway tool's "Runs on"): AgentKubeApp (hosted) or the customer's gateway. */
export type ToolPlace = 'hosted' | 'connector';
/** GET /api/connector's `placement`: the default and each tool's own choice. */
export interface GatewayPlacement { default: ToolPlace; tools: Record<string, ToolPlace> }
/** A tool's place: its own, else the default (the console's `placeOf`). */
export const placeOf = (p: GatewayPlacement, tool: string): ToolPlace => p.tools?.[tool] ?? p.default;
/** PUT /api/connector/placement: the console's Runs on (the whole placement, one tool changed). The server checks write on
 *  Deploy and refuses with the console's faded title ("Runs on · needs write on Deploy (you are …)"). */
export function gatewayPlacement(api: AgentKubeApp, placement: GatewayPlacement): Promise<{ ok: boolean; placement: GatewayPlacement }> {
  return api.client.request('PUT', '/api/connector/placement', placement);
}

/** DELETE /api/connector/:id: disconnect one gateway (it stops being paired; its container is left alone). */
export function gatewayDisconnect(api: AgentKubeApp, id: string): Promise<{ ok: boolean; message?: string }> {
  return api.client.request<{ ok: boolean; message?: string }>('DELETE', `/api/connector/${encodeURIComponent(id)}`);
}
