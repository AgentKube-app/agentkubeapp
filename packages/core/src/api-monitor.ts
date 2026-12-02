// Capability 26, Monitor: the page's numbers in one call (GET /api/stats/summary). Capability 29, Health: the runtime's
// connection, version and licence lines (GET /api/health?view=1). The server works both out; the CLI prints them.
import type { Client } from './client.js';
export { MONITOR_COSTS_NOTE, MONITOR_TITLE, COST_LIMIT, COST_ESTIMATE_NOTE, BUILDER_ROW_KEY, popoverCostLines, costText, hitText, savedText, NO_PRICE, allUnpriced, SAVED_LABEL, MONITOR_ORG_TITLE } from '@agentkubeapp/spec';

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
  totals: { conversations: number; cost: number; calls: number };
  window: { days: number; since: string; costLimit: number };
}
export interface MonitorModelRowInfo { provider: string; model: string; calls: string; share?: string; input: string; cacheRead: string; cacheWrite: string; output: string; cache: string; cost: string; saved: string }
export interface MonitorOrgInfo { projects: Array<{ project: string; calls: string; cache: string; cost: string; saved: string }>; models: MonitorModelRowInfo[]; mostUsed: string | null }
/** GET /api/stats/summary. */
export const monitorSummary = (c: Client) => c.request<MonitorSummaryInfo>('GET', '/api/stats/summary');
/** GET /api/stats/organization: cost by project and the org-wide By model (the organization's Owner or Admin). */
export const monitorOrganization = (c: Client) => c.request<MonitorOrgInfo & { window: { days: number; since: string } }>('GET', '/api/stats/organization');

export interface HealthViewInfo {
  ok: boolean; agents?: number; workspace?: string;
  connection: { ok: boolean; label: string }; mode: 'hosted' | 'self-hosted'; version: string; update: string; licence: string;
  [k: string]: unknown;
}
/** GET /api/health?view=1. */
export const healthView = (c: Client) => c.request<HealthViewInfo>('GET', '/api/health?view=1');
