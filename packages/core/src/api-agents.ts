// One agent: its parsed file, deleting it, and its tools' packages (api-operations.md §4; capability 8, Agents).
import type { Client } from './client.js';
import type { AgentAccess } from '@agentkubeapp/spec';

const enc = encodeURIComponent;
export type AgentTarget = { kind: string; n?: number; name?: string };
/** The console's Build › Committed line (capability 8): the file, who and version where the server keeps history, `at` the time shown. */
export interface AgentLastChange { file: string; by?: string; version?: string; at: string }
/** The console's Delete agent dialog, from the server (capability 8): whether you may delete, its faded title, its words. */
export interface AgentDeleteView {
  allowed: boolean;
  title: string;
  question: string;
  text: { keepMemory: string; everything: string };
  keepMemoryLabel: string;
  keepMemoryDefault: boolean;
  confirm: { keepMemory: string; everything: string };
}
export interface AgentDetail {
  parsed?: {
    frontmatter?: { name?: string; description?: string; model?: string; tools?: string[]; skills?: string[]; knowledge?: string[]; builder?: Record<string, unknown>; [k: string]: unknown };
    guardrails?: Array<{ text: string }>;
    steps?: Array<{ n: number; name: string; mode?: string; instructionsFile?: string; branches?: Array<{ text: string; then?: { target?: AgentTarget } }>; else?: { target?: AgentTarget }; [k: string]: unknown }>;
    [k: string]: unknown;
  };
  diagnostics?: Array<{ level: string; message: string }>;
  raw?: string;
  /** G9 + M7: who may talk to it: public, signed-in, members or teams (absent: a runtime before G9; a runtime before M7
   *  may still answer `private`, the same as members). */
  access?: AgentAccess | 'private';
  /** M7: the teams of `access: teams`. */
  accessTeams?: string[];
  lastChange?: AgentLastChange;
  delete?: AgentDeleteView;
}
// G9 + M7: who may talk to an agent (public, signed-in, members, teams)
export { type AgentAccess, AGENT_ACCESS_DEFAULT, AGENT_ACCESS_LABELS, agentAccessOf, AGENT_ACCESS_VALUES, AGENT_ACCESS_MEANING, type AgentAccessRule, agentAccessRuleOf, agentAccessText } from '@agentkubeapp/spec';
export interface AgentDeleted { ok: boolean; keptMemory?: boolean; memoryArchive?: string; keptSessions?: boolean; sessionsRemoved?: number; inboxClosed?: number }
/** One tool's packages for an agent (GET /api/agents/:name/packages). */
export interface AgentToolPackages {
  tool: string; npm: string[]; pip: string[]; labels: string[]; hash: string; installed: boolean; installedAt: string | null; stale?: boolean;
  status?: 'ok' | 'reinstalls' | 'not installed'; state?: string; removable?: boolean;
}
export interface AgentPackagesView { agent: string; packages: AgentToolPackages[]; remove?: { allowed: boolean; title: string } }

/** GET /api/agents/:name. */
export const agentDetail = (c: Client, name: string) => c.request<AgentDetail>('GET', `/api/agents/${enc(name)}`);
/** DELETE /api/agents/:name: the agent, its conversations, Inbox items and memory (unless kept). */
export const deleteAgent = (c: Client, name: string, o: { keepMemory?: boolean; keepSessions?: boolean } = {}) => {
  const q = [o.keepMemory ? 'keepMemory=1' : '', o.keepSessions ? 'keep=sessions' : ''].filter(Boolean).join('&');
  return c.request<AgentDeleted>('DELETE', `/api/agents/${enc(name)}${q ? `?${q}` : ''}`);
};
/** GET /api/agents/:name/packages: the packages its tools bring, installed on the gateway or not. */
export const agentPackages = (c: Client, name: string) => c.request<AgentPackagesView>('GET', `/api/agents/${enc(name)}/packages`);
/** DELETE /api/agents/:name/packages/:tool: removes the record; the gateway removes the unused folder later. */
export const removeAgentPackages = (c: Client, name: string, tool: string) => c.request<{ ok: boolean }>('DELETE', `/api/agents/${enc(name)}/packages/${enc(tool)}`);
