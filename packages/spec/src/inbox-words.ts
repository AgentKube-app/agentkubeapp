// Capability 14, Inbox: the Inbox's words and filters, one source for every harness (the actions.ts pattern of
// capability 4, here in the public spec so the CLI can read it too, as lineDiff in capability 11). The console's own words
// are kept exactly: the filters' names and their API query, and how a refusal "picked by <Name>" reads to the person.
// The words themselves are in the words file (words.ts, section inbox-policy-tests-knowledge); these names read them.
import { words } from './words.js';
import { lastLineAt } from './linear.js';

/** The Inbox's filters (the console's chips): All, For me, Team, Done. */
export type InboxFilter = 'all' | 'forme' | 'team' | 'done';
export const INBOX_FILTERS: ReadonlyArray<readonly [InboxFilter, string]> = (['all', 'forme', 'team', 'done'] as const).map((f) => [f, words(`inbox.filter.${f}`, 'console')] as const);
/** Each filter as the API's state= / tag= (For me and Team: the open ones); All: no query. */
export const INBOX_FILTER_QUERY: Record<InboxFilter, { tag?: string[]; state?: string[] } | null> = {
  all: null,
  forme: { tag: ['for_me'], state: ['todo', 'in_progress'] },
  team: { tag: ['team'], state: ['todo', 'in_progress'] },
  done: { state: ['done'] },
};
export const isInboxFilter = (v: unknown): v is InboxFilter => INBOX_FILTERS.some(([f]) => f === v);

/** The person who holds an item, from the server's refusal "picked by <Name>" (pick 409, the other actions 403); null when
 *  the message is another one. */
export function inboxPickerOf(message: string | undefined): string | null {
  const line = (message ?? '').slice(lastLineAt(message ?? ''));
  const at = line.search(/picked by /i);
  const name = at < 0 ? '' : line.slice(at + 'picked by '.length);
  return name ? name.trim() : null;
}
/** Someone else got there first (the refusal "picked by <Name>", reworded as the console's Inbox shows it). */
export const inboxTookOverText = (name: string): string => words('inbox.tookOver', 'console', { name });
/** Someone else holds the item (the console's Inbox command bar when it is not yours). */
export const inboxHandlingText = (name: string): string => words('inbox.handling', 'console', { name });
/** S2-09: the Conversation panel's words for the refusal "picked by <Name>" (it showed the server's raw text). */
export const inboxPickedUpText = (name: string): string => words('inbox.pickedUpBy', 'console', { name });
/** A refused action's message as the Conversation panel shows it: "Picked up by <Name>" for the "picked by" refusal, else
 *  the message as it is. */
export const inboxRefusalText = (message: string): string => { const who = inboxPickerOf(message); return who ? inboxPickedUpText(who) : message; };

/** a conversation whose tool run asked for an approval (packages held for a security advisory, project dependencies the
 *  setting holds, …) waits for it in the Inbox: the open chat's line, the console's and `aka agent <name> chat`'s alike. The
 *  approval is decided in the Inbox (`aka inbox`, `aka approve`, `aka changes`), never in the chat; the run goes on by itself. */
export const INBOX_APPROVAL_WAIT = words('inbox.approvalWait', 'console');
/** What the wait line ends with: what happens after the decision. */
export const INBOX_APPROVAL_AFTER = 'The run goes on by itself after the decision; messages you send now wait with it.';
export function inboxApprovalWaitText(title?: string): string {
  return `${INBOX_APPROVAL_WAIT}${title ? ` Approval needed: ${title}.` : ''} ${INBOX_APPROVAL_AFTER}`;
}
/** a message sent while the conversation waits for such an approval (the server's `queued` line, which the console and
 *  `aka agent <name> chat` both show): it waits with the run, not for a team's reply. */
export const INBOX_APPROVAL_QUEUED = words('inbox.approvalQueued', 'console');
