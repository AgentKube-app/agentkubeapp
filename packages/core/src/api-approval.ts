// An approval a tool run asked for itself (packages held for a security advisory), answered from the chat: the decision is the
// Inbox item's (POST /api/inbox/:id/decision, the same call as `decide`), and the turn it resumes streams back here.
import type { HeldPackage, RequestApprover } from '@agentkubeapp/spec';
import { ApiError, type Client, type StreamEvent } from './client.js';
import { decideInboxItem } from './api-inbox.js';
import { follow } from './http/index.js';
import * as R from './http/routes.js';
import type { PendingApproval } from './api.js';

/** What a tool run asks approval for. Decided in the Inbox (its item is `inbox`), never with `answerApproval`. */
export interface ApprovalRequestInfo {
  title: string;
  facts?: Record<string, string>;
  gate?: string;
  note?: string;
  /** The Inbox item's id. */
  inbox?: string;
  /** The packages the gateway held, with their advisories (an older gateway sends only `title` and `facts`). */
  packages?: HeldPackage[];
  /** Who may approve it, and whether that is you (the signed-in person). */
  approver?: RequestApprover;
}

type Session = { pendingApproval?: PendingApproval; transcript?: Array<{ role?: string; text?: string }> };
/** The wait for the rest of the resumed turn's events once the decision has answered (they were sent before it). */
const SETTLE_MS = 3000;

/** The request with its Inbox item and approver: what the turn's events said, else read from the conversation. */
async function detailed(c: Client, session: string, a: PendingApproval): Promise<PendingApproval> {
  if (a.request?.inbox && a.request.approver) return a;
  const s = await R.session<Session>(c, session).catch(() => undefined);
  const now = s?.pendingApproval;
  return now?.id === a.id && now.request ? { ...a, request: { ...a.request, ...now.request } } : a;
}

/** Asks `ask` about a request the signed-in person may approve. Approved: the Inbox decision, then the resumed turn's events
 *  through `onEvent` (undefined). Not theirs to approve, or not approved: the approval, which still waits in the Inbox. Decided
 *  by someone else while `ask` is open: its answer no longer counts, and the turn goes on the same way. A refusal is an
 *  `error` event. */
export async function answerRequest(c: Client, session: string, approval: PendingApproval, ask: (a: PendingApproval) => Promise<boolean> | boolean, onEvent: (ev: StreamEvent) => void, signal?: AbortSignal): Promise<PendingApproval | undefined> {
  const a = await detailed(c, session, approval);
  const item = a.request?.inbox;
  if (!item || !a.request?.approver?.you) return a;

  const ac = new AbortController();
  const until = () => { let done!: () => void; const p = new Promise<void>((r) => { done = r; }); return { p, done }; };
  const opened = until(); const decided = until(); const ended = until();
  let went = false;
  const stopped = new Promise<never>((_, no) => {
    const stop = () => no(signal?.reason ?? new Error('aborted'));
    if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { signal: ac.signal });
  });
  stopped.catch(() => undefined);
  // listening before anyone can decide, so nothing of the resumed turn is missed
  void follow((onOpen) => c.stream('GET', R.sessionEventsPath(session), undefined, (ev) => {
    if (ac.signal.aborted) return;
    if (ev.type === 'handback') { went = true; decided.done(); }
    onEvent(ev);
    if (ev.type === 'done' && went) ended.done();
    // the turn's last state: a turn that failed sends no `done` after it
    if (ev.type === 'state' && went) setTimeout(ended.done, SETTLE_MS);
  }, ac.signal, () => { onOpen(); opened.done(); }).finally(opened.done),
  // the stream was lost during the resumed turn: its end may have been missed, so it is not waited for
  ac.signal, { onReconnect: () => { if (went) ended.done(); } }).catch(() => undefined);
  try {
    await Promise.race([opened.p, stopped]);
    const yes = await Promise.race([Promise.resolve(ask(a)), decided.p.then(() => null), stopped]);
    if (yes === false && !went) return a;
    if (yes && !went) {
      try {
        // no `as`: the signed-in person decides (an API key never may)
        const r = await Promise.race([decideInboxItem(c, item, '', 'approved'), stopped]) as { session?: Session };
        // the events come on their own connection: the answer may be here before them
        const settled = new Promise<void>((r2) => { setTimeout(r2, SETTLE_MS); });
        await Promise.race([ended.p, settled, stopped]);
        if (!went) missed(r.session, onEvent);
        return undefined;
      } catch (e) {
        if (signal?.aborted) throw e;
        if (!went) {
          onEvent({ type: 'error', message: (e as Error).message });
          // refused because someone else had decided it: what was said since
          const s = e instanceof ApiError && e.status === 409 ? await R.session<Session>(c, session).catch(() => undefined) : undefined;
          if (!s || s.pendingApproval?.id === a.id) return a;
          missed(s, onEvent);
          return undefined;
        }
        // the answer was lost but the turn goes on: its events say when it ends
      }
    }
    await Promise.race([ended.p, stopped]);
    return undefined;
  } finally { ac.abort(); }
}

/** The resumed turn when its events did not come: the replies after the decision, from the conversation. */
function missed(s: Session | undefined, onEvent: (ev: StreamEvent) => void): void {
  onEvent({ type: 'handback' });
  const all = s?.transcript ?? [];
  const at = all.map((m) => m.role === 'user' && /^\[\S+ (approved|changes)\]$/.test(m.text ?? '')).lastIndexOf(true);
  if (at >= 0) for (const m of all.slice(at + 1)) if (m.role === 'assistant' && m.text) onEvent({ type: 'text', delta: m.text });
  onEvent({ type: 'done' });
}
