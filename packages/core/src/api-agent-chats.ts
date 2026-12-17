// Run in the chat: the caller's own model (an AI app's, the CLI's or an SDK caller's) plays an agent; AgentKube.app supplies
// the agent's setup, runs its tools, searches its knowledge and saves the conversation. No model is called on these calls.
// They use the conversations' and knowledge's own routes: a conversation whose model is the caller's
// (`settings.model: 'caller'`) answers its setup on create and in its context, and saves a turn sent with a `role`.
import type { Client } from './client.js';
import * as R from './http/routes.js';

export interface AgentChatTool { name: string; description: string; inputs: unknown }
export interface AgentChatSetup {
  agent: { name: string; title: string; type: string };
  setup: { steps: string; skills: Array<{ name: string; content: string }>; tools: AgentChatTool[]; knowledge: Array<{ name: string; description?: string }> };
  note: string;
  /** The context's answer: the agent tools decided since the last saved turn (run by the server after an approval, or changes asked). */
  pending?: Array<{ tool: string; state: string; output?: string; note?: string }>;
}
export interface AgentChatStart extends AgentChatSetup { conversation: string }
/** A tool run: its result, or the Inbox approval it waits for. */
export type AgentChatToolRun = { ok: boolean; output: string } | { waiting: { action: string; inboxItem: string; title: string } };
export interface AgentChatHit { source: string; text: string; score: number }

/** The caller model: the conversation's model is the calling app's own (no model call on AgentKube.app). */
const CALLER_MODEL = 'caller';
/** What the server adds for a caller-model conversation: on create and in its context. */
interface SetupFields {
  agent: string;
  setup: { title: string; type: string } & AgentChatSetup['setup'];
  note: string;
  pending?: AgentChatSetup['pending'];
}
const setupOf = (r: SetupFields): AgentChatSetup => {
  const { title, type, ...setup } = r.setup;
  return { agent: { name: r.agent, title, type }, setup, note: r.note, ...(r.pending ? { pending: r.pending } : {}) };
};

/** POST /api/sessions {agent, settings: {model: 'caller'}}: the new conversation and the agent's setup. */
export const startAgentChat = async (c: Client, agent: string): Promise<AgentChatStart> => {
  const r = await R.createSession<SetupFields & { id: string; conversation?: string }>(c, { agent, settings: { model: CALLER_MODEL } });
  return { conversation: r.conversation ?? r.id, ...setupOf(r) };
};
/** GET /api/sessions/:id/context: the agent's setup again, with `pending` tool results. */
export const agentChatSetup = async (c: Client, id: string): Promise<AgentChatSetup> => setupOf(await R.sessionContext<SetupFields>(c, id));
/** POST /api/sessions/:id/messages {text, role}: one turn saved; no model is called. */
export const saveChatTurn = (c: Client, id: string, role: 'user' | 'assistant', text: string) => R.sessionMessage<{ ok: true }>(c, id, { text, role });
/** POST /api/sessions/:id/tools/:tool. */
export const runAgentChatTool = (c: Client, id: string, tool: string, args: Record<string, unknown>) => R.sessionTool<AgentChatToolRun>(c, id, tool, args);
/** POST /api/knowledge/test {query, conversation, k}: the conversation's agent's sources, under its access rule. */
export const searchAgentChatKnowledge = async (c: Client, id: string, query: string, top?: number): Promise<{ hits: AgentChatHit[] }> => {
  const r = await R.testKnowledge<{ passages?: Array<{ source: string; text: string; score?: number }> }>(c, query, undefined, { conversation: id, ...(top ? { k: top } : {}) });
  const passages = r.passages ?? [];
  return { hits: (top ? passages.slice(0, top) : passages).map((p) => ({ source: p.source, text: p.text, score: typeof p.score === 'number' ? p.score : 0 })) };
};
