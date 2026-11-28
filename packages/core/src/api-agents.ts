// One agent: its parsed file, and deleting it (api-operations.md §4).
import type { Client } from './client.js';

const enc = encodeURIComponent;
export type AgentTarget = { kind: string; n?: number; name?: string };
export interface AgentDetail {
  parsed?: {
    frontmatter?: { name?: string; description?: string; model?: string; tools?: string[]; skills?: string[]; knowledge?: string[]; builder?: Record<string, unknown>; [k: string]: unknown };
    guardrails?: Array<{ text: string }>;
    steps?: Array<{ n: number; name: string; mode?: string; instructionsFile?: string; branches?: Array<{ text: string; then?: { target?: AgentTarget } }>; else?: { target?: AgentTarget }; [k: string]: unknown }>;
    [k: string]: unknown;
  };
  diagnostics?: Array<{ level: string; message: string }>;
  raw?: string;
}

/** GET /api/agents/:name. */
export const agentDetail = (c: Client, name: string) => c.request<AgentDetail>('GET', `/api/agents/${enc(name)}`);
/** DELETE /api/agents/:name: the agent, its conversations, Inbox items and memory (unless kept). */
export const deleteAgent = (c: Client, name: string, o: { keepMemory?: boolean; keepSessions?: boolean } = {}) => {
  const q = [o.keepMemory ? 'keepMemory=1' : '', o.keepSessions ? 'keep=sessions' : ''].filter(Boolean).join('&');
  return c.request<{ ok: boolean; keptMemory?: boolean; sessionsRemoved?: number; inboxClosed?: number }>('DELETE', `/api/agents/${enc(name)}${q ? `?${q}` : ''}`);
};
