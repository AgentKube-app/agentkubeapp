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
  /** Pair a gateway / Re-pair, as the console fades them (absent from older servers). */
  can?: { pair: GatewayAllowed; repair: GatewayAllowed; disconnect: GatewayAllowed };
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
}
/** `isolation`: 'sealed' or 'weak'; null while no gateway is online. */
export interface GatewaySandbox { online: boolean; paired: boolean; isolation: 'sealed' | 'weak' | null }
/** One key of the scan: names and status only, never a value; `detail` is the console's second line. */
export interface GatewaySecretKey { name: string; status: 'set' | 'missing'; source: string | null; usedBy: Array<{ file: string; kind: string; label: string }>; detail?: string; rotated?: string; auto?: boolean }
/** GET /api/connector/secrets, an answer or a state; `line` is the console's gateway line (absent from older servers). */
export interface GatewaySecrets {
  status: number; keys: GatewaySecretKey[]; error?: string; reason?: string;
  line?: { title: string; sub: string }; connector?: { id: string; label: string; version: string };
}

const OFF: GatewayStatus = { available: false, max: 0, connectors: [] };

/** GET /api/connector. A runtime without the route (404) is the same as the gateway being off, as in the console. */
export async function gatewayStatus(api: AgentKubeApp): Promise<GatewayStatus> {
  try {
    const s = await api.client.request<Partial<GatewayStatus>>('GET', '/api/connector');
    return {
      available: !!s?.available, max: Number(s?.max ?? 0), connectors: Array.isArray(s?.connectors) ? s.connectors : [],
      ...(s?.install ? { install: s.install } : {}), ...(s?.can ? { can: s.can } : {}),
    };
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

/** DELETE /api/connector/:id: disconnect one gateway (it stops being paired; its container is left alone). */
export function gatewayDisconnect(api: AgentKubeApp, id: string): Promise<{ ok: boolean; message?: string }> {
  return api.client.request<{ ok: boolean; message?: string }>('DELETE', `/api/connector/${encodeURIComponent(id)}`);
}
