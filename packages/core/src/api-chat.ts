// The chat screen's operations (cli-look-and-feel.md §9): a conversation's settings, the models, the context report and its
// clearing, the files a conversation holds, attachments, and the hand-off subscription. Each is one existing route of the
// API; every function takes the SDK (or its client) and only sends and collects.
import type { SentUpload } from './http/uploads.js';
import { AgentKubeApp, type RunOptions, type TurnResult } from './api.js';
import { ApiError, Client, type StreamEvent } from './client.js';
import { FOLLOW_RETRY_MS, follow, type ContextClear, type ContextUsageCounts, type ModelChoice, type SessionSettings, type Upload } from './http/index.js';
// the shapes the console reads too (one definition, in the shared API layer)
export type { ContextClear, ContextUsageCounts, ModelChoice, SessionSettings, Upload } from './http/index.js';
import * as R from './http/routes.js';

const clientOf = (api: AgentKubeApp | Client): Client => (api instanceof Client ? api : api.client);

/** What PATCH takes: a value sets a setting, null (or '') clears it. */
export type SettingsPatch = { [K in keyof SessionSettings]?: SessionSettings[K] | null };
/** What a conversation carries into each model call, and what it cost so far (GET /api/sessions/:id/context). */
export interface ContextReport {
  agent: string;
  sections: Array<{ name: string; items: number; chars: number; detail?: string[] }>;
  totalChars: number;
  approxTokens: number;
  /** `saved`, `savedRate` (capability 26): what caching saved on the priced calls, and its share of the no-cache cost. */
  usage?: { totals: ContextUsageCounts; cacheHitRate: number; saved?: number; savedRate?: number; turns: Array<ContextUsageCounts & { started: string; models: string[] }>; pricesAsOf: string };
}
/** One conversation as GET /api/sessions/:id returns it (the fields the chat screen reads). */
export interface SessionView { id: string; agent: string; status?: string; test?: boolean; settings?: SessionSettings; [k: string]: unknown }

/** A new conversation in the agent chat (the console's Use tab), marked with the client's channel (`api`, or `cli` from
 *  the CLI): `test` keeps it out of the counts. */
export function createConversation(api: AgentKubeApp | Client, agent: string, o: { test?: boolean; settings?: SessionSettings } = {}) {
  const settings = o.settings && Object.keys(o.settings).length ? o.settings : undefined;
  return R.createSession<{ id: string; test?: boolean; settings?: SessionSettings; /** capability 12: the row's tags ("Members · CLI"). */ tagLine?: string }>(clientOf(api), { agent, source: 'use', channel: clientOf(api).channel, ...(o.test ? { test: true } : {}), ...(settings ? { settings } : {}) });
}
export function getConversation(api: AgentKubeApp | Client, id: string) { return R.session<SessionView>(clientOf(api), id); }
export function patchSettings(api: AgentKubeApp | Client, id: string, patch: SettingsPatch) { return R.sessionSettings<{ settings: SessionSettings }>(clientOf(api), id, patch); }
export function listModels(api: AgentKubeApp | Client) { return R.models<{ default: string | null; models: ModelChoice[] }>(clientOf(api)); }
export function getContext(api: AgentKubeApp | Client, id: string) { return R.sessionContext<ContextReport>(clientOf(api), id); }
export function clearContext(api: AgentKubeApp | Client, id: string, what: ContextClear) { return R.clearSessionContext<ContextReport>(clientOf(api), id, what); }
/** The console's New conversation on Build: the builder chat's transcript is kept in .agentkubeapp/chats/<id>.json on the
 *  runtime (POST /api/builder/sessions/:id/archive) before the next chat starts. `path`: where it was kept. */
export function archiveBuilderSession(api: AgentKubeApp | Client, id: string) { return R.archiveBuilderSession<{ ok: boolean; path: string }>(clientOf(api), id); }

/** One file of a conversation, as bytes (GET /api/sessions/:id/files/:name). `whenReady`: retried while the file or the
 *  gateway is not ready yet, as the console reads it (see `readWhenReady`). */
export async function getFile(api: AgentKubeApp | Client, id: string, name: string, o: ReadOptions = {}): Promise<Uint8Array> {
  return getBytes(api, R.sessionFilePath(id, name), o);
}

/** 2-3b: the bytes of any API path (a file, a view answer's link), through the client's `requestBytes`. `whenReady`:
 *  retried as `readWhenReady` says. */
export async function getBytes(api: AgentKubeApp | Client, path: string, o: ReadOptions = {}): Promise<Uint8Array> {
  const c = clientOf(api);
  const read = () => c.requestBytes('GET', path, o.signal);
  if (!o.whenReady) return read();
  return readWhenReady(read, { ...(o.whenReady === true ? {} : o.whenReady), signal: o.signal });
}

/** How a file is read: `whenReady` retries it while the file or the gateway is not ready yet (true: the console's waits). */
export interface ReadOptions { whenReady?: boolean | WhenReady; signal?: AbortSignal }
/** The retries of a read: how many tries in all, and the wait after try i (from 0). */
export interface WhenReady { tries?: number; wait?: (i: number) => number }
/** The console's file reads (harness Files.tsx `fetchWhenReady`): 8 tries, waits growing from 400 ms to 4 s. */
export const FILE_READ_TRIES = 8;
export const fileReadWait = (i: number) => Math.min(400 * 2 ** i, 4000);

/** A file the agent just made can be asked for before the engine has recorded it (a 404), while the file store has not got
 *  the bytes yet (a 5xx), or while the connection drops as the gateway starts: retry a 404, any 5xx and a network error up
 *  to `tries` times with a growing wait, as the console does. Any other answer is final, and so is the gateway being off
 *  (503 `{offline: true}`): the file comes back with the gateway. */
export async function readWhenReady<T>(read: () => Promise<T>, o: WhenReady & { signal?: AbortSignal } = {}): Promise<T> {
  const tries = o.tries ?? FILE_READ_TRIES;
  const wait = o.wait ?? fileReadWait;
  for (let i = 0; ; i++) {
    try {
      return await read();
    } catch (e) {
      if (o.signal?.aborted || i >= tries - 1 || !retryable(e)) throw e;
    }
    await new Promise((resolve) => setTimeout(resolve, wait(Math.min(i, tries - 1))));
  }
}
function retryable(e: unknown): boolean {
  if (!(e instanceof ApiError)) return true;
  const offline = e.status === 503 && !!e.body && typeof e.body === 'object' && (e.body as { offline?: unknown }).offline === true;
  return !offline && (e.status === 404 || e.status >= 500);
}

/** The waits before subscribing again after the conversation's event stream ended or broke (the last one repeats). */
export const EVENTS_RETRY_MS = FOLLOW_RETRY_MS;

/** The conversation's live events (GET /api/sessions/:id/events): a person's replies, the hand back, an Inbox decision and
 *  the turn it resumes. Runs until `signal` aborts. The server never ends this stream by itself, so an end or a break means
 *  the connection was lost (the server restarted, the network): it subscribes again after a short wait, and once the new
 *  stream is open `onReconnect` runs, so the caller reads the conversation again for what happened in between. A refusal
 *  (401, 403, 404) ends it with that error. The loop is the shared one (http/events.ts `follow`), the console's too. */
export async function conversationEvents(api: AgentKubeApp | Client, id: string, onEvent: (ev: StreamEvent) => void, signal?: AbortSignal, o: { onReconnect?: () => void; retryMs?: number[] } = {}): Promise<void> {
  return follow((onOpen) => clientOf(api).stream('GET', R.sessionEventsPath(id), undefined, onEvent, signal, onOpen), signal, o);
}

/** One message with files attached: the same turn collection as `chat(id).send` (capability 12: one path; the duplicate
 *  collector that lived here is gone), approvals answered through `onApproval`. */
export async function sendWithFiles(api: AgentKubeApp, id: string, text: string, files: Array<Upload | SentUpload>, opts: RunOptions = {}): Promise<TurnResult> {
  // the files go as given (the body is { text, files } as before)
  return api.chat(id).send(text, { ...opts, files });
}
