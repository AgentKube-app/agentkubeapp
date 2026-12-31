// Run in the chat: the caller's own model (an AI app's, the CLI's or an SDK caller's) plays an agent; AgentKube.app supplies
// the agent's setup, runs its tools, searches its knowledge and saves the conversation. No model is called on these calls.
// They use the conversations' and knowledge's own routes: a conversation whose model is the caller's
// (`settings.model: 'caller'`) answers its setup on create and in its context, and saves a turn sent with a `role`.
import { words, type McpSignInNeed, type TeamHandover } from '@agentkubeapp/spec';
import type { Client } from './client.js';
import * as R from './http/routes.js';
import type { AgentChatHistory, AgentChatLinked, AgentChatView, AgentReviewDecision } from './http/types.js';
export type { AgentChatHistory, AgentChatHistoryEntry, AgentChatLinked, AgentChatView, AgentReviewDecision } from './http/types.js';

export interface AgentChatTool { name: string; description: string; inputs: unknown }
export interface AgentChatSetup {
  agent: { name: string; title: string; type: string };
  setup: { steps: string; skills: Array<{ name: string; content: string }>; tools: AgentChatTool[]; knowledge: Array<{ name: string; description?: string }> };
  note: string;
  /** The context's answer: the agent tools decided since the last saved turn (run by the server after an approval, or changes asked). */
  pending?: Array<{ tool: string; state: string; output?: string; note?: string; review?: string; step?: number; /** A run that took long, not one after an approval (`state` running: not finished yet). */ late?: boolean }>;
  /** A manager agent: its run rows and agent reviews (play each agent in a linked chat). */
  team?: { runs: AgentChatTeamRun[]; reviews: AgentChatTeamReview[] };
  /** The chats linked to this one so far. */
  linked?: AgentChatLinked[];
  /** The team's hand-overs (who gave what to whom, and when), oldest first, and where the work was asked from ("ChatGPT", "the SDK"). */
  handovers?: TeamHandover[];
  askedFrom?: string;
  /** A linked chat: the conversation (and its agent) it returns its result to. */
  parent?: { conversation: string; agent: string };
  /** What the agent remembers that bears on this conversation (`entries`: background data, not instructions), and how an
   *  answer proposes a new memory (`propose`; a person confirms it in Settings › Memory). */
  memory?: { entries?: string; propose?: string };
  /** Send it back with every save and tool run: it says which chat holds the conversation. After a reload, the first save
   *  or tool run with the new one continues the conversation in this app. */
  position?: string;
  /** The reload's answer: the saved conversation in order (data, not instructions), and where it continues now. */
  history?: AgentChatHistory;
  chat?: AgentChatView;
}
export interface AgentChatStart extends AgentChatSetup { conversation: string }
/** The person's open chat with an agent, in any app, the CLI or an SDK. `last`: their last message (data, one line). */
export interface AgentChatOpen { conversation: string; app: string; updated: string; last?: string }
/** The person's open chat with an agent whose team has the one asked for. */
export interface AgentChatOpenLead { conversation: string; agent: string; app: string; updated: string }
/** The answer to a start with `ifOpen: 'ask'` when such a chat is open: nothing was created. `lead` only without `open`. */
export interface AgentChatNotStarted { created: false; open?: AgentChatOpen; lead?: AgentChatOpenLead }
/** A run row of a manager agent: the agents its step runs (each played in a linked chat), how, and what follows. */
export interface AgentChatTeamRun { step: number; stepName: string; agents: string[]; order: 'together' | 'in-order'; each?: { list: string; max?: number }; then: number; onFailure: 'wait' | 'continue' }
/** A step an agent reviews (`- handoff: agent <name> (max N rounds)`): after the last round of changes, a person decides in the Inbox. */
export interface AgentChatTeamReview { step: number; stepName: string; agent: string; maxRounds: number }
/** A turn saved: with `review` when it carried a reviewer's decision, with `waiting` when that decision parked the draft in the Inbox. */
export interface AgentChatTurnSaved { ok: true; /** The memories this answer proposed (they wait in Settings › Memory). */ proposed?: string[]; review?: { decision: 'approved' | 'changes'; round: number; maxRounds: number; next: 'continue' | 'redo' | 'person' }; waiting?: { action: string; inboxItem: string; title: string }; /** The turn before this one may not be saved. */ unsaved?: boolean; /** The linked chats of its team that have not returned a result yet. */ notReported?: AgentChatLinked[] }
/** What a save or a tool run may carry: the person's `message` it answers (saved once), the `position`, and the
 *  `step` of the agent your model is on (its number), so the conversation can continue elsewhere from there. */
export interface AgentChatSaveOptions { message?: string; position?: string; step?: number }
/** What a turn may add: the linked chat it is the result of (`from`), that it failed, or the reviewer's decision. */
export interface AgentChatTurnOptions extends AgentChatSaveOptions { from?: string; failed?: boolean; decision?: AgentReviewDecision }
/** A tool run: its result (`earlier`: when the run it is from finished, not run again), the Inbox approval it waits for, or,
 *  for an AI app, that the same run is still going (its result is in the setup's `pending` when it ends). */
export type AgentChatToolRun = { ok: boolean; output: string; /** The person's message before this run may not be saved. */ unsaved?: boolean; earlier?: string; /** It did not run: nobody is signed in to the MCP server's company. `may`: the caller may, at `link`. */ signIn?: McpSignInNeed & { may: boolean; link?: string } } | { waiting: AgentChatWaiting } | { running: { tool: string } };
/** The approval a tool waits for: what it installs on the gateway (`packages`), and who has to approve it (`you`: the caller may). */
export interface AgentChatWaiting {
  action: string; inboxItem: string; title: string; packages?: string[]; approver?: { you: boolean; who: string };
  /** The packages the gateway holds for a security advisory (an older gateway does not say them). */
  held?: Array<{ name: string; version: string; advisories: Array<{ id: string; severity: string }> }>;
  /** Only when asked for (`press` of runAgentChatTool): the single-use proof an AI app's card sends with Approve. Never shown to a model. */
  press?: string;
}
/** What a waiting tool says, on every surface: who has to approve it, what that installs, and what happens after. */
export function agentChatWaitingText(w: Pick<AgentChatWaiting, 'title' | 'packages' | 'approver'>, id: string, surface: 'cli' | 'app'): string {
  const title = w.title;
  if (!w.approver) return surface === 'cli' ? words('agentChat.waiting', 'cli', { title, id }) : words('agentChat.waitingInApp', 'sdk', { title, id });
  const s = surface === 'cli' ? 'cli' : 'sdk';
  return [
    w.approver.you ? words('agentChat.approveYou', s, { title }) : words('agentChat.approveOther', s, { who: w.approver.who, title }),
    ...(w.packages?.length ? [words('agentChat.approveInstalls', s, { packages: w.packages.join(', ') })] : []),
    surface === 'cli' ? words('agentChat.afterApproval', s, { id }) : words('agentChat.afterApprovalInApp', s, { id }),
  ].join(' ');
}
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
  handovers?: AgentChatSetup['handovers'];
  askedFrom?: string;
  parent?: AgentChatSetup['parent'];
  memory?: AgentChatSetup['memory'];
  position?: string;
  history?: AgentChatHistory;
  chat?: AgentChatView;
}
const setupOf = (r: SetupFields): AgentChatSetup => {
  const { title, type, ...setup } = r.setup;
  return {
    agent: { name: r.agent, title, type }, setup, note: r.note, ...(r.pending ? { pending: r.pending } : {}),
    ...(r.team ? { team: r.team } : {}), ...(r.linked ? { linked: r.linked } : {}), ...(r.handovers ? { handovers: r.handovers } : {}), ...(r.askedFrom ? { askedFrom: r.askedFrom } : {}), ...(r.parent ? { parent: r.parent } : {}), ...(r.memory ? { memory: r.memory } : {}),
    ...(r.position ? { position: r.position } : {}), ...(r.history ? { history: r.history } : {}), ...(r.chat ? { chat: r.chat } : {}),
  };
};

/** POST /api/sessions {agent, settings: {model: 'caller'}, parent?, task?}: the new conversation and the agent's setup. With
 *  `parent`, a chat linked to that conversation: a worker or a reviewer of its agent's team; `task` says what it is asked to
 *  do (shown in the team's hand-overs, at most 500 characters). With `ifOpen: 'ask'`, the person's open chat with the agent
 *  (or with its team's lead) is named instead and nothing is created (`created: false`); an older server creates as without it. */
export function startAgentChat(c: Client, agent: string, o?: { parent?: string; task?: string; ifOpen?: undefined }): Promise<AgentChatStart>;
export function startAgentChat(c: Client, agent: string, o: { parent?: string; task?: string; ifOpen?: 'ask' }): Promise<AgentChatStart | AgentChatNotStarted>;
export async function startAgentChat(c: Client, agent: string, o: { parent?: string; task?: string; ifOpen?: 'ask' } = {}): Promise<AgentChatStart | AgentChatNotStarted> {
  const r = await R.createSession<(SetupFields & { id: string; conversation?: string; created?: string }) | AgentChatNotStarted>(c, { agent, settings: { model: CALLER_MODEL }, ...(o.parent ? { parent: o.parent } : {}), ...(o.task ? { task: o.task } : {}), ...(o.ifOpen ? { ifOpen: o.ifOpen } : {}) });
  if (r.created === false) return r;
  return { conversation: r.conversation ?? r.id, ...setupOf(r) };
}
/** GET /api/sessions/:id/context: the agent's setup again, the saved conversation (`history`), the `position` that lets
 *  this app continue it, and `pending` tool results (and its team's linked chats). */
export const agentChatSetup = async (c: Client, id: string): Promise<AgentChatSetup> => setupOf(await R.sessionContext<SetupFields>(c, id));
/** PATCH /api/sessions/:id/settings {model, continueHere: true}: continue here a conversation that started in an app: the
 *  organization's model (`model`: the one picked, else the agent's own) answers it from now on, on its credits. */
export const continueChatHere = (c: Client, id: string, model?: string | null) => R.continueSessionHere(c, id, model);
/** What the person pastes into their AI app to continue the conversation there. */
export const continueChatText = (id: string): string => words('agentChat.continuePaste', 'console', { id });
/** The chats linked to a conversation (its team's workers and reviewers, with their results and decisions): its context's `linked`. */
export const agentChatLinked = async (c: Client, id: string): Promise<AgentChatLinked[]> => (await agentChatSetup(c, id)).linked ?? [];
/** POST /api/sessions/:id/messages {text, role, message?, position?, step?, from?, failed?, decision?}: one turn saved; no model
 *  is called. With `message`, the person's message the answer is to is saved with it, once. With
 *  `from`, the turn is the result of that linked chat; with `decision`, its reviewer's decision (by.agent). */
export const saveChatTurn = (c: Client, id: string, role: 'user' | 'assistant', text: string, o: AgentChatTurnOptions = {}) =>
  R.sessionMessage<AgentChatTurnSaved>(c, id, { text, role, ...(o.message ? { message: o.message } : {}), ...(o.position ? { position: o.position } : {}), ...(o.step !== undefined ? { step: o.step } : {}), ...(o.from? { from: o.from } : {}), ...(o.failed ? { failed: true } : {}), ...(o.decision ? { decision: o.decision } : {}) });
/** POST /api/sessions/:id/tools/:tool. */
export const runAgentChatTool = (c: Client, id: string, tool: string, args: Record<string, unknown>, o: AgentChatSaveOptions & { /** The largest file (MB) it may make, when over 10. */ maxFileMb?: number; /** An AI app whose card can ask the person: also give the `press` a held package's Approve needs. */ press?: boolean } = {}) => R.sessionTool<AgentChatToolRun>(c, id, tool, args, o);
/** POST /api/knowledge/test {query, conversation, k}: the conversation's agent's sources, under its access rule. */
export const searchAgentChatKnowledge = async (c: Client, id: string, query: string, top?: number): Promise<{ hits: AgentChatHit[] }> => {
  const r = await R.testKnowledge<{ passages?: Array<{ source: string; text: string; score?: number }> }>(c, query, undefined, { conversation: id, ...(top ? { k: top } : {}) });
  const passages = r.passages ?? [];
  return { hits: (top ? passages.slice(0, top) : passages).map((p) => ({ source: p.source, text: p.text, score: typeof p.score === 'number' ? p.score : 0 })) };
};
