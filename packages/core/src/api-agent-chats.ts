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
  pending?: Array<{ tool: string; state: string; output?: string; note?: string; review?: string; step?: number }>;
  /** A manager agent: its run rows and agent reviews (play each agent in a linked chat). */
  team?: { runs: AgentChatTeamRun[]; reviews: AgentChatTeamReview[] };
  /** The chats linked to this one so far. */
  linked?: AgentChatLinked[];
  /** A linked chat: the conversation (and its agent) it returns its result to. */
  parent?: { conversation: string; agent: string };
}
export interface AgentChatStart extends AgentChatSetup { conversation: string }
/** A run row of a manager agent: the agents its step runs (each played in a linked chat), how, and what follows. */
export interface AgentChatTeamRun { step: number; stepName: string; agents: string[]; order: 'together' | 'in-order'; each?: { list: string; max?: number }; then: number; onFailure: 'wait' | 'continue' }
/** A step an agent reviews (`- handoff: agent <name> (max N rounds)`): after the last round of changes, a person decides in the Inbox. */
export interface AgentChatTeamReview { step: number; stepName: string; agent: string; maxRounds: number }
/** A reviewer's decision, recorded as a person's Inbox decision is, by the agent. */
export interface AgentReviewDecision { decision: 'approved' | 'changes'; note?: string; by: { agent: string } }
/** A chat linked to this one (a worker's or a reviewer's), its state and what it returned. */
export interface AgentChatLinked { conversation: string; agent: string; status: string; step?: number; item?: string; result?: string; error?: string; decision?: AgentReviewDecision }
/** A turn saved: with `review` when it carried a reviewer's decision, with `waiting` when that decision parked the draft in the Inbox. */
export interface AgentChatTurnSaved { ok: true; review?: { decision: 'approved' | 'changes'; round: number; maxRounds: number; next: 'continue' | 'redo' | 'person' }; waiting?: { action: string; inboxItem: string; title: string } }
/** What a turn may add: the linked chat it is the result of (`from`), that it failed, or the reviewer's decision. */
export interface AgentChatTurnOptions { from?: string; failed?: boolean; decision?: AgentReviewDecision }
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
  team?: AgentChatSetup['team'];
  linked?: AgentChatSetup['linked'];
  parent?: AgentChatSetup['parent'];
}
const setupOf = (r: SetupFields): AgentChatSetup => {
  const { title, type, ...setup } = r.setup;
  return {
    agent: { name: r.agent, title, type }, setup, note: r.note, ...(r.pending ? { pending: r.pending } : {}),
    ...(r.team ? { team: r.team } : {}), ...(r.linked ? { linked: r.linked } : {}), ...(r.parent ? { parent: r.parent } : {}),
  };
};

/** POST /api/sessions {agent, settings: {model: 'caller'}, parent?}: the new conversation and the agent's setup. With
 *  `parent`, a chat linked to that conversation: a worker or a reviewer of its agent's team. */
export const startAgentChat = async (c: Client, agent: string, o: { parent?: string } = {}): Promise<AgentChatStart> => {
  const r = await R.createSession<SetupFields & { id: string; conversation?: string }>(c, { agent, settings: { model: CALLER_MODEL }, ...(o.parent ? { parent: o.parent } : {}) });
  return { conversation: r.conversation ?? r.id, ...setupOf(r) };
};
/** GET /api/sessions/:id/context: the agent's setup again, with `pending` tool results (and its team's linked chats). */
export const agentChatSetup = async (c: Client, id: string): Promise<AgentChatSetup> => setupOf(await R.sessionContext<SetupFields>(c, id));
/** The chats linked to a conversation (its team's workers and reviewers, with their results and decisions): its context's `linked`. */
export const agentChatLinked = async (c: Client, id: string): Promise<AgentChatLinked[]> => (await agentChatSetup(c, id)).linked ?? [];
/** POST /api/sessions/:id/messages {text, role, from?, failed?, decision?}: one turn saved; no model is called. With
 *  `from`, the turn is the result of that linked chat; with `decision`, its reviewer's decision (by.agent). */
export const saveChatTurn = (c: Client, id: string, role: 'user' | 'assistant', text: string, o: AgentChatTurnOptions = {}) =>
  R.sessionMessage<AgentChatTurnSaved>(c, id, { text, role, ...(o.from ? { from: o.from } : {}), ...(o.failed ? { failed: true } : {}), ...(o.decision ? { decision: o.decision } : {}) });
/** POST /api/sessions/:id/tools/:tool. */
export const runAgentChatTool = (c: Client, id: string, tool: string, args: Record<string, unknown>) => R.sessionTool<AgentChatToolRun>(c, id, tool, args);
/** POST /api/knowledge/test {query, conversation, k}: the conversation's agent's sources, under its access rule. */
export const searchAgentChatKnowledge = async (c: Client, id: string, query: string, top?: number): Promise<{ hits: AgentChatHit[] }> => {
  const r = await R.testKnowledge<{ passages?: Array<{ source: string; text: string; score?: number }> }>(c, query, undefined, { conversation: id, ...(top ? { k: top } : {}) });
  const passages = r.passages ?? [];
  return { hits: (top ? passages.slice(0, top) : passages).map((p) => ({ source: p.source, text: p.text, score: typeof p.score === 'number' ? p.score : 0 })) };
};
