// Past conversations (api-operations.md §6).
import type { TeamHandover } from '@agentkubeapp/spec';
import type { Client } from './client.js';
import * as R from './http/routes.js';
import type { AgentChatLinked, AgentChatView } from './http/types.js';

export interface ConversationSummary { id: string; agent?: string; created?: string; updated?: string; preview?: string; title?: string; test?: boolean; channel?: string; tag?: string; environment?: string; row?: ConversationRow; [k: string]: unknown }
export interface ConversationView {
  id: string; agent?: string; status?: string; title?: string; test?: boolean; channel?: string; environment?: string;
  transcript?: Array<{ role: string; text?: string; agent?: string; name?: string; ts?: string; [k: string]: unknown }>;
  keptFiles?: unknown[]; deliverables?: unknown[];
  /** Capability 12 (`view: true`): what the console works out around the transcript. */
  view?: ConversationDerived;
  /** A conversation that started in an app: where it is now, its switches, and the two ways to continue it. */
  chat?: AgentChatView;
  /** Its team: each worker's chat with what it is doing now, the hand-overs (oldest first), and where the work was asked
   *  from ("ChatGPT", "the CLI", "the SDK", "the console"). An older server does not send them. */
  linked?: AgentChatLinked[];
  handovers?: TeamHandover[];
  askedFrom?: string;
  [k: string]: unknown;
}

/** Capability 12: one person in a row (the server's spec-cloud Person). */
export interface ConversationPerson { key: string; name: string; kind: string }
/** Capability 12: a Conversations row as the console shows it (the server's spec-cloud ConversationRow). */
export interface ConversationRow {
  id: string; agent: string; who: string; first: string; title?: string; people: ConversationPerson[];
  /** members, public, scheduled, try, test (or a channel's). */
  source: string; env: string; channel?: string; created: string;
  /** open, waiting, finished, failed. */
  status: string;
  /** An AI app's conversation (no agent): the app's name, shown "From: <app>" where the agent would be. */
  app?: string;
}
/** Capability 12: one conversation's derived view (the server's spec-cloud ConversationView). */
export interface ConversationDerived {
  status: 'open' | 'waiting' | 'finished';
  source: string;
  statusLabel: string;
  sourceLabel: string;
  who: string;
  /** An AI app's conversation (no agent): the app's name. */
  app?: string;
  finish: { finished: boolean; over: boolean; line?: string; placeholder: string; afterSend: 'send' | 'team' | 'new' };
  decisions: Array<{ index: number; team: string; approved: boolean; note: string }>;
  files: Array<{ name: string; from?: string; draft?: number; saved?: string; type?: string; [k: string]: unknown }>;
  /** Step 2 (S2-02): false when another member started it (the person's words are theirs, under `who`). */
  mine?: boolean;
  /** Step 2 (S2-05): Delete conversation: whether the server offers it, may this caller, the faded title, the question. */
  delete?: { offered: boolean; allowed: boolean; title: string; question: string };
}
/** Capability 12: what the list's view adds: the person's name, how many rows before filtering, the filters' choices and the
 *  console's words for sources, statuses and channels. */
export interface ConversationRowsView {
  me: string; total: number;
  filters: { agents: string[]; froms: string[]; envs: string[] };
  labels: { sources: Record<string, string>; statuses: Record<string, string>; channels: Record<string, string> };
}
/** Capability 12: the Conversations list's filters (the console's): source tab (all, members, public, scheduled, try,
 *  test), agent, where it came from (harness or a channel), status (all, open, waiting, finished, failed), a search. */
export interface ConversationFilters { src?: string; agent?: string; from?: string; status?: string; q?: string; date?: string; env?: string }

/** GET /api/sessions: one source at a time (`use`, the default here, or `schedule`). */
export const conversations = (c: Client, o: { agent?: string; source?: string } = {}) => {
  const q = new URLSearchParams({ source: o.source ?? 'use', ...(o.agent ? { agent: o.agent } : {}) });
  return R.sessions<{ sessions?: ConversationSummary[] }>(c, q);
};
/** Capability 12: GET /api/sessions?view=1: the console's Conversations list (both sources merged, each with its row), only
 *  the rows the filters keep. */
export const conversationRows = (c: Client, f: ConversationFilters = {}) => {
  const q = new URLSearchParams({ view: '1' });
  for (const [k, v] of Object.entries(f)) if (typeof v === 'string' && v) q.set(k, v);
  return R.sessions<{ sessions?: ConversationSummary[]; view?: ConversationRowsView }>(c, q);
};
/** GET /api/sessions/:id: the transcript, status and files; `view` adds the derived view (capability 12). */
export const conversation = (c: Client, id: string, o: { view?: boolean } = {}) => R.session<ConversationView>(c, id, { view: o.view });
/** Step 2 (S2-05): DELETE /api/sessions/:id, the console's Delete conversation. */
export const deleteConversation = (c: Client, id: string) => R.deleteSession<{ ok: boolean; deleted: string }>(c, id);
/** POST /api/sessions/:id/reset, the console's Reset: the conversation starts again at `step` (else 1); its messages, what
 *  it captured and its files are cleared. The answer is the conversation as it is now. */
export const resetConversation = (c: Client, id: string, o: { step?: number } = {}) => R.resetSession<ConversationView & { step?: number }>(c, id, { step: o.step });
