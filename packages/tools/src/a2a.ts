// A2A outbound: a tool of kind `a2a` sends a step's message to another organization's A2A agent (the open Agent2Agent
// protocol, a2a-protocol.org; spec a2a.ts) and returns its answer as the tool's result. The tool file names the remote
// Agent Card's address; the key is a ${SECRET} read from the organization's secrets at run time, never written in the file.
//   completed                  → ok: { state: 'completed', text, artifacts, task, context }
//   input-required / auth      → ok: { state: 'input-required', pending: true, text, task, context } (call again with task=…)
//   still working at timeout   → ok: { state: 'working', pending: true, task, context }
//   failed / canceled / rejected, an error answer, a bad card → not ok, with the remote's words
// Speaks version 1.0 (SendMessage, GetTask); a card that only names a 0.3 endpoint (its `url`) is spoken to in 0.3
// (message/send, tasks/get), so agents built on older SDKs answer too.
import { randomUUID } from 'node:crypto';
import {
  A2A_BINDING, A2A_PROTOCOL_VERSION, A2A_VERSION_HEADER, a2aStateOf, a2aTextOf, words,
  type A2AAgentCard, type A2AArtifact, type A2AMessage, type A2APart, type A2ATask, type A2ATaskState,
} from '@agentkubeapp/spec';

export interface A2ACall {
  /** The remote Agent Card's address. */
  card: string;
  /** The Bearer key (already read from the secrets), if the remote asks for one. */
  key?: string;
  message: string;
  /** Continue this remote task (one that asked for input) or this context. */
  task?: string;
  context?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  /** Throws when an address must not be reached from here (hosted: private and metadata addresses). */
  checkOutbound?: (target: string) => Promise<void>;
  signal?: AbortSignal;
  /** Between GetTask polls while the remote task is working (tests set it short). */
  pollMs?: number;
}

export type A2AResult = { ok: true; result: A2AToolResult } | { ok: false; error: string };
export interface A2AToolResult {
  state: 'completed' | 'input-required' | 'working';
  /** The remote agent's answer: its status message and its artifacts' text. */
  text: string;
  artifacts?: Array<{ name?: string; text?: string; data?: unknown }>;
  task: string;
  context: string;
  /** The remote waits (input-required) or is still working: call again with `task` to continue or read it. */
  pending?: true;
}

/** The short state name a tool result says. */
const SHORT: Partial<Record<A2ATaskState, A2AToolResult['state']>> = {
  TASK_STATE_COMPLETED: 'completed', TASK_STATE_INPUT_REQUIRED: 'input-required', TASK_STATE_AUTH_REQUIRED: 'input-required',
  TASK_STATE_WORKING: 'working', TASK_STATE_SUBMITTED: 'working',
};

interface Endpoint { url: string; v03: boolean }

/** Where to send: the card's JSON-RPC interface (1.x first), or a 0.3 card's `url`. */
export function endpointOf(card: unknown): Endpoint | null {
  if (!card || typeof card !== 'object') return null;
  const c = card as Partial<A2AAgentCard> & { url?: unknown; preferredTransport?: unknown; protocolVersion?: unknown };
  const ifs = Array.isArray(c.supportedInterfaces) ? c.supportedInterfaces.filter((i) => i && typeof i.url === 'string' && String(i.protocolBinding ?? '').toUpperCase() === A2A_BINDING) : [];
  const v1 = ifs.find((i) => /^1(\.|$)/.test(String(i.protocolVersion ?? ''))) ?? ifs.find((i) => !/^0\./.test(String(i.protocolVersion ?? '')));
  if (v1) return { url: v1.url, v03: false };
  const old = ifs[0];
  if (old) return { url: old.url, v03: true };
  if (typeof c.url === 'string' && (c.preferredTransport === undefined || String(c.preferredTransport).toUpperCase() === A2A_BINDING)) return { url: c.url, v03: true };
  return null;
}

/** A 0.3 part (`kind`) or message (`role: user|agent`) as 1.0's. */
const partsOf = (v: unknown): A2APart[] => (Array.isArray(v) ? v.filter((p) => p && typeof p === 'object').map((p) => {
  const o = p as Record<string, unknown>;
  if (o.kind === 'file' && o.file && typeof o.file === 'object') { const f = o.file as Record<string, unknown>; return { ...(typeof f.uri === 'string' ? { url: f.uri } : { raw: String(f.bytes ?? '') }), ...(typeof f.name === 'string' ? { filename: f.name } : {}) }; }
  return o as A2APart;
}) : []);
const taskFrom = (v: unknown): A2ATask | null => {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== 'string' || !o.status || typeof o.status !== 'object') return null;
  const st = o.status as Record<string, unknown>;
  const msg = st.message && typeof st.message === 'object' ? (st.message as Record<string, unknown>) : null;
  return {
    id: o.id, contextId: typeof o.contextId === 'string' ? o.contextId : o.id,
    status: { state: a2aStateOf(st.state), ...(msg ? { message: { ...(msg as unknown as A2AMessage), parts: partsOf(msg.parts) } } : {}) },
    artifacts: Array.isArray(o.artifacts) ? (o.artifacts as A2AArtifact[]).map((a) => ({ ...a, parts: partsOf(a?.parts) })) : undefined,
  };
};

/** A SendMessage / GetTask result: a task, or a message (the remote answered at once, no task). */
function answerOf(result: unknown): { task?: A2ATask; message?: A2AMessage } | null {
  if (!result || typeof result !== 'object') return null;
  const r = result as Record<string, unknown>;
  if (r.task) { const t = taskFrom(r.task); return t ? { task: t } : null; }
  if (r.message && typeof r.message === 'object') return { message: { ...(r.message as A2AMessage), parts: partsOf((r.message as Record<string, unknown>).parts) } };
  // GetTask's bare Task; 0.3's `kind`-tagged results
  if (r.kind === 'message' || (Array.isArray(r.parts) && !r.status)) return { message: { ...(r as unknown as A2AMessage), parts: partsOf(r.parts) } };
  const t = taskFrom(r);
  return t ? { task: t } : null;
}

export async function callA2a(o: A2ACall): Promise<A2AResult> {
  const f = o.fetchImpl ?? fetch;
  const timeout = o.timeoutMs ?? 60_000;
  const started = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeout);
  const stop = () => ac.abort();
  o.signal?.addEventListener('abort', stop, { once: true });
  const headers = (v03: boolean): Record<string, string> => ({
    accept: 'application/json', 'content-type': 'application/json',
    ...(v03 ? {} : { [A2A_VERSION_HEADER]: A2A_PROTOCOL_VERSION }),
    ...(o.key ? { authorization: `Bearer ${o.key}` } : {}),
  });
  const get = async (url: string, init: RequestInit): Promise<Response> => {
    if (o.checkOutbound) await o.checkOutbound(url);
    return f(url, { ...init, signal: ac.signal, redirect: o.checkOutbound ? 'error' : 'follow' });
  };
  try {
    // the card
    const cr = await get(o.card, { method: 'GET', headers: headers(false) });
    if (!cr.ok) return { ok: false, error: words('a2a.remoteCard', 'sdk', { status: cr.status, url: o.card }) };
    const ep = endpointOf(await cr.json().catch(() => null));
    if (!ep) return { ok: false, error: words('a2a.remoteNoEndpoint', 'sdk', { url: o.card }) };
    let seq = 0;
    const rpc = async (method: string, params: unknown): Promise<{ result?: unknown; error?: string }> => {
      const res = await get(ep.url, { method: 'POST', headers: headers(ep.v03), body: JSON.stringify({ jsonrpc: '2.0', id: ++seq, method, params }) });
      const j = (await res.json().catch(() => null)) as { result?: unknown; error?: { code?: number; message?: string } } | null;
      if (j?.error) return { error: words('a2a.remoteError', 'sdk', { code: j.error.code ?? res.status, message: j.error.message ?? '' }) };
      if (!res.ok || !j || !('result' in j)) return { error: words('a2a.remoteError', 'sdk', { code: res.status, message: res.statusText || 'no answer' }) };
      return { result: j.result };
    };
    // the message
    const messageId = randomUUID();
    const message = ep.v03
      ? { kind: 'message', messageId, role: 'user', parts: [{ kind: 'text', text: o.message }], ...(o.task ? { taskId: o.task } : {}), ...(o.context ? { contextId: o.context } : {}) }
      : { messageId, role: 'ROLE_USER', parts: [{ text: o.message }], ...(o.task ? { taskId: o.task } : {}), ...(o.context ? { contextId: o.context } : {}) };
    const sent = await rpc(ep.v03 ? 'message/send' : 'SendMessage', ep.v03 ? { message } : { message, configuration: { acceptedOutputModes: ['text/plain', 'application/json'] } });
    if (sent.error) return { ok: false, error: sent.error };
    let a = answerOf(sent.result);
    if (!a) return { ok: false, error: words('a2a.remoteError', 'sdk', { code: 'invalid', message: 'not a task or a message' }) };
    if (a.message) return { ok: true, result: { state: 'completed', text: a2aTextOf(a.message.parts), task: a.message.taskId ?? '', context: a.message.contextId ?? '' } };
    // a task still working: read it again until it is done, asks for input, or the tool's time is up
    while (a.task && SHORT[a.task.status.state] === 'working' && Date.now() - started < timeout - (o.pollMs ?? 1000)) {
      await new Promise((r) => setTimeout(r, o.pollMs ?? 1000));
      const g = await rpc(ep.v03 ? 'tasks/get' : 'GetTask', { id: a.task.id });
      if (g.error) return { ok: false, error: g.error };
      a = answerOf(g.result) ?? a;
    }
    const t = a.task!;
    const said = t.status.message ? a2aTextOf(t.status.message.parts) : '';
    const artifacts = (t.artifacts ?? []).map((x) => {
      const data = x.parts.find((p) => p.data !== undefined)?.data;
      const text = a2aTextOf(x.parts.filter((p) => p.data === undefined));
      return { ...(x.name ? { name: x.name } : {}), ...(text ? { text } : {}), ...(data !== undefined ? { data } : {}) };
    });
    const short = SHORT[t.status.state];
    if (!short) return { ok: false, error: words('a2a.remoteEnded', 'sdk', { state: t.status.state.replace('TASK_STATE_', '').toLowerCase(), text: said || '—' }) };
    const text = [said, ...artifacts.map((x) => x.text ?? '')].filter(Boolean).join('\n\n');
    return { ok: true, result: { state: short, text, ...(artifacts.length ? { artifacts } : {}), task: t.id, context: t.contextId, ...(short !== 'completed' ? { pending: true as const } : {}) } };
  } catch (e) {
    if (o.signal?.aborted) return { ok: false, error: 'stopped' };
    if (ac.signal.aborted) return { ok: false, error: words('a2a.remoteTimeout', 'sdk', { seconds: Math.round(timeout / 1000) }) };
    return { ok: false, error: (e as Error).message };
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener('abort', stop);
    ac.abort(); // ends an answer nobody read
  }
}
