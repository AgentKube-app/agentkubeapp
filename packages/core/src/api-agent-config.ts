// An agent's configuration (capability 9, AgentConfig): the Steps page's view and Save, the Knowledge page's sources and
// Attach / Detach. Everything is worked out by the server; these only call it.
import type { Client } from './client.js';

const enc = encodeURIComponent;
export interface Allowed { allowed: boolean; title: string }
/** One step card as the console's Steps page draws it. */
export interface StepCard {
  n: number; name: string; mode: string; says: string; text: string;
  meta: Array<{ k: string; v: string }>;
  lines: Array<{ k: string; target: string; ch: string; branches: Array<{ cond: string; to: string }> }>;
  teamHandoff: string[];
  branches: Array<{ cond: string; to: string; else?: boolean }>;
  opens: boolean;
}
/** GET /api/agents/:name/steps. `file`: the parsed agent file (what Save sends back, edited). */
export interface AgentStepsView {
  agent: string; path: string; diagnostics: Array<{ level: string; message: string; line?: number }>; save: Allowed;
  file: Record<string, unknown> | null; notice?: string;
  steps: StepCard[]; guardrails: string[]; handoff?: { team: string | null; via: string[] };
}
/** The answer of a write (the files API's shape), with the commit message used. */
export interface AgentConfigWrite { path: string; mtime: string; diagnostics: Array<{ level: string; message: string; line?: number }>; message?: string; source?: string }
/** One row of the Knowledge page's sources card. */
export interface KnowledgeRow { id: string; name: string; sub: string; scope?: string; chunks: string; where?: string; detachable?: boolean; missing?: boolean }
/** GET /api/agents/:name/knowledge. */
export interface AgentKnowledgeView {
  agent: string; path: string; notice?: string; error?: string; empty?: string;
  sources: KnowledgeRow[]; available: KnowledgeRow[]; attach: Allowed; detach: Allowed;
}

/** GET /api/agents/:name/steps: the Steps page as the console shows it. */
export const agentSteps = (c: Client, name: string) => c.request<AgentStepsView>('GET', `/api/agents/${enc(name)}/steps`);
/** PUT /api/agents/:name/steps: Steps › Save, with the edited file (`{ file }`) or a whole agent file's text (`{ markdown }`). */
export const saveAgentSteps = (c: Client, name: string, body: { file: Record<string, unknown> } | { markdown: string }) => c.request<AgentConfigWrite>('PUT', `/api/agents/${enc(name)}/steps`, body);
/** GET /api/agents/:name/knowledge: the Knowledge page's sources card. */
export const agentKnowledge = (c: Client, name: string) => c.request<AgentKnowledgeView>('GET', `/api/agents/${enc(name)}/knowledge`);
/** POST /api/agents/:name/knowledge/attach|detach: Knowledge › Attach / Detach. */
export const attachAgentKnowledge = (c: Client, name: string, source: string) => c.request<AgentConfigWrite>('POST', `/api/agents/${enc(name)}/knowledge/attach`, { source });
export const detachAgentKnowledge = (c: Client, name: string, source: string) => c.request<AgentConfigWrite>('POST', `/api/agents/${enc(name)}/knowledge/detach`, { source });
