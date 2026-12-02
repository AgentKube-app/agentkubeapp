// Capability 14, Inbox: the Inbox's words and filters, one source for every harness (the actions.ts pattern of
// capability 4, here in the public spec so the CLI can read it too, as lineDiff in capability 11). The console's own words
// are kept exactly: the filters' names and their API query, and how a refusal "picked by <Name>" reads to the person.

/** The Inbox's filters (the console's chips): All, For me, Team, Done. */
export type InboxFilter = 'all' | 'forme' | 'team' | 'done';
export const INBOX_FILTERS: ReadonlyArray<readonly [InboxFilter, string]> = [['all', 'All'], ['forme', 'For me'], ['team', 'Team'], ['done', 'Done']];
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
  const m = /picked by (.+)$/i.exec(message ?? '');
  return m ? m[1].trim() : null;
}
/** Someone else got there first (the refusal "picked by <Name>", reworded as the console's Inbox shows it). */
export const inboxTookOverText = (name: string): string => `${name} took this over`;
/** Someone else holds the item (the console's Inbox command bar when it is not yours). */
export const inboxHandlingText = (name: string): string => `${name} is handling this`;
