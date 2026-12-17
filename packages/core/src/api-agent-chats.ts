// Run in the chat: the caller's own model (an AI app's, the CLI's or an SDK caller's) plays an agent; AgentKube.app supplies
// the agent's setup, runs its tools, searches its knowledge and saves the conversation. No model is called on these routes.
import type { Client } from './client.js';
import * as R from './http/routes.js';

export interface AgentChatTool { name: string; description: string; inputs: unknown }
export interface AgentChatSetup {
  agent: { name: string; title: string; type: string };
  setup: { steps: string; skills: Array<{ name: string; content: string }>; tools: AgentChatTool[]; knowledge: Array<{ name: string; description?: string }> };
  note: string;
  /** GET …/setup: the agent tools decided since the last saved turn (run by the server after an approval, or changes asked). */
  pending?: Array<{ tool: string; state: string; output?: string; note?: string }>;
}
export interface AgentChatStart extends AgentChatSetup { conversation: string }
/** A tool run: its result, or the Inbox approval it waits for. */
export type AgentChatToolRun = { ok: boolean; output: string } | { waiting: { action: string; inboxItem: string; title: string } };
export interface AgentChatHit { source: string; text: string; score: number }

/** POST /api/agents/:name/chats. */
export const startAgentChat = (c: Client, agent: string, app?: string) => R.agentChats<AgentChatStart>(c, agent, app ? { app } : {});
/** GET /api/sessions/:id/setup. */
export const agentChatSetup = (c: Client, id: string) => R.sessionSetup<AgentChatSetup>(c, id);
/** POST /api/sessions/:id/turns. */
export const saveChatTurn = (c: Client, id: string, role: 'user' | 'assistant', text: string) => R.sessionTurns<{ ok: true }>(c, id, { role, text });
/** POST /api/sessions/:id/tools/:tool. */
export const runAgentChatTool = (c: Client, id: string, tool: string, args: Record<string, unknown>) => R.sessionTool<AgentChatToolRun>(c, id, tool, args);
/** POST /api/sessions/:id/knowledge. */
export const searchAgentChatKnowledge = (c: Client, id: string, query: string, top?: number) => R.sessionKnowledge<{ hits: AgentChatHit[] }>(c, id, query, top);
