// The Inbox (capability 14): hand-offs and approvals waiting for a person, the same routes the console's Inbox calls. The
// person's items, their counts (the console's chips and badge), an item's thread and files, and every rule (who may pick,
// reply, hand back, decide or close, and the refusals) are the server's; nothing is worked out here.
import type { Client } from './client.js';
import * as R from './http/routes.js';

export { heldPackagesText, heldAdvisoriesText, heldNeedsText, heldApprovedText, type HeldPackage, type RequestApprover } from '@agentkubeapp/spec';
export { INBOX_FILTERS, INBOX_FILTER_QUERY, isInboxFilter, inboxPickerOf, inboxTookOverText, inboxHandlingText, INBOX_APPROVAL_WAIT, inboxApprovalWaitText, INBOX_APPROVAL_QUEUED, type InboxFilter } from '@agentkubeapp/spec';
import { INBOX_FILTER_QUERY, type InboxFilter } from '@agentkubeapp/spec';

/** An Inbox item as the server answers it (the fields the CLI reads; the rest passes through). */
export interface InboxItemInfo {
  id: string; session: string; agent: string; team: string; teamName?: string; reason?: string;
  status: 'waiting' | 'picked' | 'returned' | 'closed'; state?: 'todo' | 'in_progress' | 'done'; type?: 'approval' | 'handoff' | 'schedule';
  tags?: string[]; priority?: 'high' | 'normal'; pickedBy?: string; pickedByName?: string; decisions?: boolean; decision?: 'approved' | 'changes';
  note?: string; customer?: string; createdAt: string; returnedAt?: string; closedAt?: string; read?: boolean;
  packet?: { step?: number; summary?: string; reason?: string; review?: InboxReviewInfo };
  /** decided by an agent reviewer (a `- handoff: agent <name>` step), not a person. */
  decidedBy?: { agent: string };
  /** S2-08 (step 2-2): the title the console's row shows, the step's name, the captured facts. */
  title?: string; stepName?: string; facts?: Array<{ name: string; value: string }>;
  [k: string]: unknown;
}
/** an agent reviewer's review on a hand-off item: the agent, its rounds (each decision `by.agent`), and why a person
 *  decides now (`escalated`: rounds, unclear, failed, limit, noRule). */
export interface InboxReviewInfo {
  agent: string; maxRounds: number; step?: number; escalated?: 'rounds' | 'unclear' | 'failed' | 'limit' | 'noRule';
  rounds: Array<{ round: number; decision: 'approved' | 'changes' | 'unclear'; note?: string; at: string; by: { agent: string } }>;
}
/** The counts the console's Inbox shows: its filter chips and the waiting badge (to do only). */
export interface InboxCountsInfo { all: number; forme: number; team: number; done: number; waiting: number }
export interface InboxListInfo { as: string; name: string; owner?: boolean; teams: string[]; /** S2-07: the unassigned queue is listed (an owner). */ unassigned?: boolean; items: InboxItemInfo[]; counts?: InboxCountsInfo; [k: string]: unknown }
/** One entry of an item's thread: a message (the customer's, the agent's, the team's) or a small line. */
export type InboxThreadInfo =
  | { kind: 'customer' | 'agent' | 'team'; who: string; team?: string; role?: string; text: string; ts: string; files?: Array<{ name: string }> }
  | { kind: 'line'; text: string; ts: string };
export interface InboxFileInfo { name: string; type?: string; from?: string; size?: number; [k: string]: unknown }
export interface InboxItemDetail {
  item: InboxItemInfo;
  session: { id: string; status: string; step: number; [k: string]: unknown } | null;
  thread?: InboxThreadInfo[] | null;
  files?: InboxFileInfo[];
  /** The team's size, as the console's "To: <team> (n members)". */
  teamSize?: number;
  /** A done item's outcome, as the console's line under it: the words, and the time to write after " · ". */
  outcome?: { text: string; at?: string };
  [k: string]: unknown;
}

/** The person's Inbox, with a console filter (All, For me, Team, Done) as the console sends it. */
export function inboxList(c: Client, as: string, filter: InboxFilter = 'all', search?: string) {
  const f = INBOX_FILTER_QUERY[filter];
  // the console's order: the search (?q=), then the filter's state= / tag=
  // R2 (2-4): the organization-wide Inbox, as the console's /console/inbox lists it (every project the person sees)
  return R.inbox<InboxListInfo>(c, as, { q: search, ...(f ? { state: f.state, tag: f.tag } : {}), projects: 'all' });
}
/** One item: the item, its conversation, the thread and the files. */
export const inboxItem = (c: Client, id: string, as: string) => R.inboxItem<InboxItemDetail>(c, id, as);
/** Opening an item marks it read for this person (the console's call on opening). */
export const readInboxItem = (c: Client, id: string, as: string) => R.readInbox<{ item: InboxItemInfo }>(c, id, as);
export const pickInboxItem = (c: Client, id: string, as: string) => R.pickInbox<{ item: InboxItemInfo }>(c, id, as);
/** The team's reply to the customer (the item must be picked up by you). */
export const replyInboxItem = (c: Client, id: string, as: string, text: string) => R.replyInbox<{ ok: boolean; delivered: number }>(c, id, as, text);
/** Hand back to the agent, at `step` (else where it stopped), with an optional private `note` for the agent. */
export const handBackInboxItem = (c: Client, id: string, as: string, o: { step?: number; note?: string } = {}) =>
  R.handBackInbox<{ item: InboxItemInfo; session: { step: number; agent?: string }; stepName?: string; steps?: Array<{ n: number; name: string }> }>(c, id, as, o);
export const closeInboxItem = (c: Client, id: string, as: string) => R.closeInbox<{ item: InboxItemInfo }>(c, id, as);
/** Approve / Request changes on an approval item, the comment (`note`) optional as in the console. */
export const decideInboxItem = (c: Client, id: string, as: string, decision: 'approved' | 'changes', note?: string, press?: string) =>
  R.decideInbox<{ item: InboxItemInfo }>(c, id, as, decision, note, press);
/** An AI-app action parked in the Inbox, as GET /api/inbox?asked=1 lists it (`action` is its Inbox item's id). */
export interface AppActionInfo { action: string; conversation?: string; command: string; title: string; decidedBy?: string; decidedAt?: string; note?: string; [k: string]: unknown }
/** The most of a run's output an action's result keeps. */
export const APP_ACTION_OUTPUT_MAX = 8 * 1024;
/** Park a gated AI-app command in the Inbox; it runs after Approve (the MCP door runs it). */
export const parkAppAction = (c: Client, body: { app?: string; connection?: string; project?: string; command: string; title: string; facts: Record<string, string>; gate: string }) =>
  R.parkAppAction<{ action: string; conversation?: string; inboxItem?: string; [k: string]: unknown }>(c, body);
/** The connection's actions in one state (`approved`, `changes`). */
export const appActionsList = (c: Client, q: { connection?: string; state: string }) => R.appActions<AppActionInfo[]>(c, q);
/** One action and its state (the Inbox item's `action`). */
export const appActionInfo = async (c: Client, id: string) => (await R.appAction<{ action?: { state: string; [k: string]: unknown } }>(c, id))?.action;
/** What running it did: ok, and the output cut to APP_ACTION_OUTPUT_MAX. */
export const postAppActionResult = (c: Client, id: string, ok: boolean, output: string) =>
  R.appActionResult<unknown>(c, id, { ok, output: cutBytes(output, APP_ACTION_OUTPUT_MAX) });
const cutBytes = (s: string, max: number): string => {
  const enc = new TextEncoder();
  if (enc.encode(s).length <= max) return s;
  let out = s.slice(0, max);
  while (enc.encode(out).length > max) out = out.slice(0, -1);
  return out;
};
/** GET /api/inbox/:id/files: the item's conversation files (else the packet's), newest first, as the console's Inbox lists
 *  them. */
export async function inboxFiles(c: Client, id: string, as: string): Promise<InboxFileInfo[]> {
  const data = await R.inboxFiles<InboxFileInfo[] | { files?: InboxFileInfo[] }>(c, id, as);
  return Array.isArray(data) ? data : data?.files ?? [];
}
