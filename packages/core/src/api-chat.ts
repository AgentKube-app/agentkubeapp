// The chat screen's operations (cli-look-and-feel.md §9): a conversation's settings, the models, the context report and its
// clearing, the files a conversation holds, attachments, and the hand-off subscription. Each is one existing route of the
// API; every function takes the SDK (or its client) and only sends and collects.
import { AgentKubeApp, type FileRef, type PendingApproval, type RunOptions, type TurnResult } from './api.js';
import { ApiError, Client, type StreamEvent } from './client.js';

const enc = encodeURIComponent;
const clientOf = (api: AgentKubeApp | Client): Client => (api instanceof Client ? api : api.client);

/** A conversation's settings (PATCH /api/sessions/:id/settings): unset means the agent's own. */
export interface SessionSettings { model?: string; effort?: 'low' | 'standard' | 'high'; mode?: 'auto' | 'manual' | 'plan'; folder?: string }
/** What PATCH takes: a value sets a setting, null (or '') clears it. */
export type SettingsPatch = { [K in keyof SessionSettings]?: SessionSettings[K] | null };
/** A model in providers.yaml, as `provider/model`. */
export interface ModelChoice { id: string; provider: string; model: string }
export interface ContextUsageCounts { calls: number; input: number; cacheRead: number; cacheWrite: number; output: number; cost?: number; noCache?: number; unpriced?: number }
/** What a conversation carries into each model call, and what it cost so far (GET /api/sessions/:id/context). */
export interface ContextReport {
  agent: string;
  sections: Array<{ name: string; items: number; chars: number; detail?: string[] }>;
  totalChars: number;
  approxTokens: number;
  usage?: { totals: ContextUsageCounts; cacheHitRate: number; turns: Array<ContextUsageCounts & { started: string; models: string[] }>; pricesAsOf: string };
}
export type ContextClear = 'results' | 'files' | 'transcript' | 'all';
/** One conversation as GET /api/sessions/:id returns it (the fields the chat screen reads). */
export interface SessionView { id: string; agent: string; status?: string; test?: boolean; settings?: SessionSettings; [k: string]: unknown }
/** A file sent with a message: the name, its type and the bytes in base64. */
export interface Upload { name: string; type: string; data: string }

/** A new conversation in the agent chat (the console's Use tab), marked as started from the CLI (`channel: 'cli'`): `test` keeps it out of the counts. */
export function createConversation(api: AgentKubeApp | Client, agent: string, o: { test?: boolean; settings?: SessionSettings } = {}) {
  const settings = o.settings && Object.keys(o.settings).length ? o.settings : undefined;
  return clientOf(api).request<{ id: string; test?: boolean; settings?: SessionSettings }>('POST', '/api/sessions', { agent, source: 'use', channel: 'cli', ...(o.test ? { test: true } : {}), ...(settings ? { settings } : {}) });
}
export function getConversation(api: AgentKubeApp | Client, id: string) { return clientOf(api).request<SessionView>('GET', `/api/sessions/${enc(id)}`); }
export function patchSettings(api: AgentKubeApp | Client, id: string, patch: SettingsPatch) { return clientOf(api).request<{ settings: SessionSettings }>('PATCH', `/api/sessions/${enc(id)}/settings`, patch); }
export function listModels(api: AgentKubeApp | Client) { return clientOf(api).request<{ default: string | null; models: ModelChoice[] }>('GET', '/api/models'); }
export function getContext(api: AgentKubeApp | Client, id: string) { return clientOf(api).request<ContextReport>('GET', `/api/sessions/${enc(id)}/context`); }
export function clearContext(api: AgentKubeApp | Client, id: string, what: ContextClear) { return clientOf(api).request<ContextReport>('POST', `/api/sessions/${enc(id)}/context/clear`, { what }); }

/** One file of a conversation, as bytes (GET /api/sessions/:id/files/:name). */
export async function getFile(api: AgentKubeApp | Client, id: string, name: string): Promise<Uint8Array> {
  const c = clientOf(api);
  const path = `/api/sessions/${enc(id)}/files/${enc(name)}`;
  // The client's own fetch (the one the SDK was given), so a test's or a proxy's fetch is used here too.
  const f = (c as unknown as { fetchImpl: typeof fetch }).fetchImpl ?? fetch;
  const res = await f(c.base + path, { method: 'GET', headers: c.headers('GET', path, '', { accept: '*/*' }) });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let msg = `${res.status} ${res.statusText}`;
    try { const j = JSON.parse(text) as { error?: string; message?: string }; msg = j.message || j.error || msg; } catch { if (text) msg = text; }
    throw new ApiError(res.status, msg);
  }
  return new Uint8Array(await res.arrayBuffer());
}

/** The conversation's events while a person has it (GET /api/sessions/:id/events): `human` replies and `handback`. Runs
 *  until the server ends the stream or `signal` aborts. */
export function conversationEvents(api: AgentKubeApp | Client, id: string, onEvent: (ev: StreamEvent) => void, signal?: AbortSignal) {
  return clientOf(api).stream('GET', `/api/sessions/${enc(id)}/events`, undefined, onEvent, signal);
}

/** One message with files attached: the turn collected like `chat(id).send`, approvals answered through `onApproval`. */
export async function sendWithFiles(api: AgentKubeApp, id: string, text: string, files: Upload[], opts: RunOptions = {}): Promise<TurnResult> {
  const c = api.client;
  const r: TurnResult = { session: id, text: '', files: [], errors: [], stopped: false };
  const collect = (ev: StreamEvent, set: (a: PendingApproval) => void) => {
    if (ev.type === 'text' && typeof ev.delta === 'string') r.text += ev.delta;
    else if (ev.type === 'files' && Array.isArray(ev.files)) r.files.push(...(ev.files as FileRef[]));
    else if (ev.type === 'approval_needed') set(ev.approval as PendingApproval);
    else if (ev.type === 'error' && typeof ev.message === 'string') r.errors.push(ev.message);
    else if (ev.type === 'stopped') r.stopped = true;
    opts.onEvent?.(ev);
  };
  let approval: PendingApproval | undefined;
  await c.stream('POST', `/api/sessions/${enc(id)}/messages`, { text, files }, (ev) => collect(ev, (a) => (approval = a)), opts.signal);
  while (approval) {
    if (!opts.onApproval) { r.approval = approval; break; }
    const a: PendingApproval = approval; approval = undefined;
    const yes = await opts.onApproval(a);
    await api.answerApproval(id, a.id, yes, (ev) => collect(ev, (x) => (approval = x)), undefined, opts.signal);
  }
  return r;
}
