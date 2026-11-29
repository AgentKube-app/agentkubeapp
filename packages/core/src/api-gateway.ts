// The gateway's routes, the ones the console's Settings › Engine and gateway calls, sent with the CLI's token: the gateway
// status (GET /api/connector), a one-time pairing code (POST /api/connector/pairing) and the sandbox state
// (GET /api/connector/sandbox). Thin wrappers: the API issues the code, counts the plan's gateways and checks the role.
import type { AgentKubeApp } from './api.js';
import { ApiError } from './client.js';

/** The images the pairing call knows; it shapes only the commands the API prints with the code. */
export type GatewayPairImage = 'standard' | 'dev';
export interface GatewayTool { name: string; description?: string; secrets?: string[]; missing?: string[] }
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
  /** Shown when the API sends them. */
  wire?: number;
  lastWork?: string | null;
}
export interface GatewayStatus {
  /** False while the gateway is off for this organization, its plan or this runtime. */
  available: boolean;
  /** Gateways the plan allows. */
  max: number;
  connectors: GatewayView[];
}
/** A one-time pairing code. `expiresAt`: ISO time. */
export interface GatewayPairing { code: string; expiresAt: string | number; docker?: string; podman?: string; image?: string }
/** `isolation`: 'sealed' or 'weak'; null while no gateway is online. */
export interface GatewaySandbox { online: boolean; paired: boolean; isolation: 'sealed' | 'weak' | null }

const OFF: GatewayStatus = { available: false, max: 0, connectors: [] };

/** GET /api/connector. A runtime without the route (404) is the same as the gateway being off, as in the console. */
export async function gatewayStatus(api: AgentKubeApp): Promise<GatewayStatus> {
  try {
    const s = await api.client.request<Partial<GatewayStatus>>('GET', '/api/connector');
    return { available: !!s?.available, max: Number(s?.max ?? 0), connectors: Array.isArray(s?.connectors) ? s.connectors : [] };
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return OFF;
    throw e;
  }
}

/** POST /api/connector/pairing: the console's Pair a gateway. 409 (ApiError) at the plan's gateway limit. */
export function gatewayPairing(api: AgentKubeApp, image: GatewayPairImage = 'standard'): Promise<GatewayPairing> {
  return api.client.request<GatewayPairing>('POST', '/api/connector/pairing', { image });
}

/** GET /api/connector/sandbox. */
export function gatewaySandbox(api: AgentKubeApp): Promise<GatewaySandbox> {
  return api.client.request<GatewaySandbox>('GET', '/api/connector/sandbox');
}
