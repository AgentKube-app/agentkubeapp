// Capability 26, Monitor: the page's numbers in one call (GET /api/stats/summary). Capability 29, Health: the runtime's
// connection, version and licence lines (GET /api/health?view=1). The server works both out; the CLI prints them.
import type { Client } from './client.js';
import * as R from './http/routes.js';
import type { MonitorWindow } from '@agentkubeapp/spec';
export { MONITOR_COSTS_NOTE, MONITOR_TITLE, MONITOR_WINDOWS, MONITOR_WINDOW_ERROR, DEFAULT_MONITOR_WINDOW, parseMonitorWindow, monitorWindowLabel, monitorCostsNote, monitorTitle, type MonitorWindow, COST_ESTIMATE_NOTE, BUILDER_ROW_KEY, popoverCostLines, costText, hitText, savedText, NO_PRICE, allUnpriced, SAVED_LABEL, MONITOR_ORG_TITLE } from '@agentkubeapp/spec';

export interface MonitorSummaryInfo {
  view: {
    tiles: Array<{ l: string; v: string; d: string }>; range: string;
    activity: Array<{ l: string; sub: string; cost: string }>; activityTotal: string;
    bySource: Array<{ l: string; n: string; cost: string }>; testCost: string;
  };
  days: Array<{ day: string; n: number }>;
  environments: { rows: Array<{ name: string; where: string; version: string; conversations: string; calls: string; cost: string }>; note: string | null };
  caching: { cost: string; hit: string; saved: string; line: string; tokens: Array<{ l: string; v: string }>; note: string } | null;
  agents: Array<{ agent: string; label: string; conversations: string; calls: string; cache: string; cost: string; saved: string; perConversation: string }>;
  /** The project's By model table, most calls first. */
  models: MonitorModelRowInfo[];
  /** The organization's view (org roles only), else null. */
  org: MonitorOrgInfo | null;
  byAgent: Array<{ agent: string; conversations: number; cost: number }>;
  byModel: Array<{ provider: string; model: string; calls: number; [k: string]: unknown }>;
  byBuilder?: Record<string, unknown>;
  byEnvironment: Array<{ environment: string | null; conversations: number; calls: number; cost: number; [k: string]: unknown }>;
  totals: { conversations: number; cost: number; calls: number; notCounted?: number };
  /** Step 2 (S2-86): the one window every figure is over. */
  window: { key: MonitorWindow; label: string; days: number | null; since: string | null };
}
export interface MonitorModelRowInfo { provider: string; model: string; calls: string; share?: string; input: string; cacheRead: string; cacheWrite: string; output: string; cache: string; cost: string; saved: string }
export interface MonitorOrgInfo { projects: Array<{ project: string; calls: string; cache: string; cost: string; saved: string }>; models: MonitorModelRowInfo[]; mostUsed: string | null }
/** GET /api/stats/summary[?window=] (S2-86: 7d, 30d by default, 90d or all). */
export const monitorSummary = (c: Client, window?: MonitorWindow) => R.monitorSummary<MonitorSummaryInfo>(c, window);
/** GET /api/stats/organization[?window=]: cost by project and the org-wide By model (the organization's Owner or Admin). */
export const monitorOrganization = (c: Client, window?: MonitorWindow) => R.monitorOrganization<MonitorOrgInfo & { window: MonitorSummaryInfo['window'] }>(c, window);
// Step 3A: Monitor's other numbers, as the console reads them.
/** One agent's counted conversations (GET /api/stats). */
export interface AgentStatsInfo { sessions: number; lastSessionAt?: string; sources?: Record<string, number> }
/** GET /api/stats: the counted conversations per agent and source. */
export const monitorStats = (c: Client) => R.stats<{ agents: Record<string, AgentStatsInfo> }>(c);
/** One environment's numbers (GET /api/stats/environments; `environment: null`: made before environments were recorded). */
export interface EnvironmentStatsInfo {
  environment: string | null; conversations: number; byTag?: Record<string, number>; cost: number; costByTag?: Record<string, number>;
  calls: number; unpriced?: number; lastActivity?: string;
}
/** GET /api/stats/environments[?since=&agent=]: conversations and model cost per environment (Go live's per agent). */
export const environmentStats = (c: Client, q: { since?: string; agent?: string } = {}) => R.environmentStats<{ current: string; environments: EnvironmentStatsInfo[] }>(c, q);

export interface HealthViewInfo {
  ok: boolean; agents?: number; workspace?: string;
  connection: { ok: boolean; label: string }; mode: 'hosted' | 'self-hosted'; version: string; update: string; licence: string;
  [k: string]: unknown;
}
/** GET /api/health?view=1. */
export const healthView = (c: Client) => R.health<HealthViewInfo>(c, { view: true });
/** One service as the hosted report gives it (the console's Services panel draws the same). */
export interface ServiceInfo { id: string; name: string; state: 'active' | 'unavailable' | 'setup'; place: string; action?: string }
/** GET /api/services (hosted): every service, its state, where it runs and what to do when it isn't active. */
export const servicesReport = (c: Client) => R.services<{ place: string; services: ServiceInfo[] }>(c);
