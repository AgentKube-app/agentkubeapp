// OpenAI Chat Completions protocol adapter (OpenAI, OpenRouter, Azure OpenAI v1, vLLM, Ollama, …).
import { createHash } from 'node:crypto';
import type { ProviderConfig } from '@agentkubeapp/spec';
import { errorFromResponse, keyRejected, networkError, withRetry, type RetryOptions, fetchWithTimeout } from './errors.js';
import {
  ProviderError,
  type CompletionRequest,
  type CompletionResponse,
  type FinishReason,
  type Message,
  type ModelInfo,
  type ProviderAdapter,
  type StreamDelta,
  type ToolCall,
  type ToolDefinition,
  type Usage,
} from './types.js';

export interface OpenAIChatAdapterOptions {
  retry?: RetryOptions;
  /** Override fetch (defaults to globalThis.fetch, looked up per call so test stubs work). */
  fetch?: typeof fetch;
  /** Abort a single request after this many ms (default 180s, env AGENTKUBEAPP_MODEL_TIMEOUT_MS). */
  timeoutMs?: number;
}

// ---- wire shapes (only the fields we read/write) ----

type WireToolCall = { id?: string; type?: string; function?: { name?: string; arguments?: string } };
type WireMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }> }
  | { role: 'assistant'; content: string | null; tool_calls?: WireToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

interface WireUsage { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } }
interface WireCompletion {
  choices?: Array<{ message?: { content?: string | null; tool_calls?: WireToolCall[] }; finish_reason?: string | null }>;
  usage?: WireUsage;
}
interface WireChunk {
  choices?: Array<{
    index?: number;
    delta?: { content?: string | null; tool_calls?: Array<WireToolCall & { index?: number }> };
    finish_reason?: string | null;
  }>;
  usage?: WireUsage | null;
}

export const OPENAI_DEFAULT_EMBEDDING_MODEL = 'text-embedding-3-small';

export class OpenAIChatAdapter implements ProviderAdapter {
  readonly id: string;
  private readonly config: ProviderConfig;
  private readonly retry: RetryOptions;
  private readonly fetchImpl?: typeof fetch;
  private readonly timeoutMs?: number;

  constructor(id: string, config: ProviderConfig, opts: OpenAIChatAdapterOptions = {}) {
    this.id = id;
    this.config = config;
    this.retry = opts.retry ?? {};
    this.fetchImpl = opts.fetch;
    this.timeoutMs = opts.timeoutMs;
  }

  // ---- public API ----

  async complete(req: CompletionRequest, signal?: AbortSignal): Promise<CompletionResponse> {
    const body = this.buildBody(req, false);
    const data = await withRetry(async () => {
      const res = await this.post('/chat/completions', body, signal, req.timeoutMs);
      return (await res.json()) as WireCompletion;
    }, { ...this.retry, signal });

    const choice = data.choices?.[0];
    const msg = choice?.message;
    const toolCalls = (msg?.tool_calls ?? []).map((tc, i) => toToolCall(tc, i));
    const finishReason = mapFinishReason(choice?.finish_reason, toolCalls.length > 0);
    return {
      text: msg?.content ?? '',
      toolCalls,
      finishReason,
      usage: mapUsage(data.usage),
      raw: data,
    };
  }

  async *stream(req: CompletionRequest, signal?: AbortSignal): AsyncIterable<StreamDelta> {
    const body = this.buildBody(req, true);
    // Only the connection is retried; once bytes flow we hand the stream to the caller.
    const res = await withRetry(() => this.post('/chat/completions', body, signal, req.timeoutMs), { ...this.retry, signal });
    if (!res.body) throw new ProviderError('unknown', `${this.id}: streaming response has no body`);

    const pending = new Map<number, { id: string; name: string; args: string }>();
    let finishReason: FinishReason | undefined;
    let usage: Usage | undefined;
    let sawToolCalls = false;

    const flushToolCalls = function* (): Generator<StreamDelta> {
      const entries = [...pending.entries()].sort((a, b) => a[0] - b[0]);
      pending.clear();
      for (const [i, t] of entries) {
        yield { type: 'tool_call', call: { id: t.id || `call_${i}`, name: t.name, arguments: parseArguments(t.args) } };
      }
    };

    try {
      for await (const event of sseEvents(res.body)) {
        if (event === '[DONE]') break;
        let chunk: WireChunk;
        try { chunk = JSON.parse(event) as WireChunk; } catch { continue; }
        // Some providers surface mid-stream errors as an SSE event with an `error` object.
        const errObj = (chunk as { error?: { message?: string; code?: number } }).error;
        if (errObj) throw new ProviderError('unknown', `${this.id}: ${errObj.message ?? 'stream error'}`, typeof errObj.code === 'number' ? errObj.code : undefined);

        if (chunk.usage) usage = mapUsage(chunk.usage);
        for (const choice of chunk.choices ?? []) {
          const delta = choice.delta;
          if (delta?.content) yield { type: 'text', delta: delta.content };
          for (const tc of delta?.tool_calls ?? []) {
            sawToolCalls = true;
            const idx = tc.index ?? 0;
            const cur = pending.get(idx) ?? { id: '', name: '', args: '' };
            if (tc.id) cur.id = tc.id;
            if (tc.function?.name) cur.name += tc.function.name;
            if (tc.function?.arguments) cur.args += tc.function.arguments;
            pending.set(idx, cur);
          }
          if (choice.finish_reason) {
            finishReason = mapFinishReason(choice.finish_reason, sawToolCalls);
            yield* flushToolCalls();
          }
        }
      }
    } catch (err) {
      throw networkError(err, this.id);
    }

    if (pending.size) {
      yield* flushToolCalls();
      finishReason ??= 'tool_calls';
    }
    if (usage) yield { type: 'usage', usage };
    yield { type: 'stop', finishReason: finishReason ?? 'stop' };
  }

  async listModels(): Promise<ModelInfo[]> {
    const fallback = (): ModelInfo[] => (this.config.models ?? []).map((id) => ({ id }));
    try {
      const res = await this.doFetch(`${this.baseUrl()}/models`, { method: 'GET', headers: this.headers(false) });
      if (!res.ok) { const rejected = await keyRejected(res, this.id); if (rejected) throw rejected; return fallback(); }
      const data = (await res.json()) as { data?: Array<{ id?: string }> } | Array<{ id?: string }>;
      const list = Array.isArray(data) ? data : data.data ?? [];
      const ids = list.map((m) => m?.id).filter((id): id is string => typeof id === 'string');
      return ids.length ? ids.map((id) => ({ id })) : fallback();
    } catch (e) {
      if (e instanceof ProviderError && e.kind === 'auth') throw e; // a wrong key is not "connected"
      return fallback();
    }
  }

  /** POST /embeddings. Default model text-embedding-3-small. */
  async embed(texts: string[], model?: string): Promise<number[][]> {
    if (texts.length === 0) return [];
    const data = await withRetry(async () => {
      const res = await this.post('/embeddings', { model: model ?? this.config.embedding_model ?? OPENAI_DEFAULT_EMBEDDING_MODEL, input: texts }, undefined, this.timeoutMs);
      return (await res.json()) as { data?: Array<{ index?: number; embedding?: number[] }> };
    }, this.retry);
    const rows = [...(data.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    if (rows.length !== texts.length) throw new ProviderError('unknown', `${this.id}: embeddings returned ${rows.length} vectors for ${texts.length} texts`);
    return rows.map((r) => r.embedding ?? []);
  }

  async countTokens(messages: Message[]): Promise<{ count: number; estimated: boolean }> {
    let chars = 0;
    for (const m of messages) {
      if (typeof m.content === 'string') chars += m.content.length;
      else for (const p of m.content) chars += p.type === 'text' ? p.text.length : 1000; // rough image cost
      if (m.role === 'assistant' && m.toolCalls) for (const tc of m.toolCalls) chars += tc.name.length + JSON.stringify(tc.arguments).length;
      chars += 8; // per-message overhead
    }
    return { count: Math.ceil(chars / 4), estimated: true };
  }

  // ---- request building (exposed for tests) ----

  buildBody(req: CompletionRequest, stream: boolean): Record<string, unknown> {
    const messages = req.messages.map(toWireMessage);
    const body: Record<string, unknown> = { model: req.model, messages };

    if (req.tools?.length) {
      if (this.config.capabilities?.tools === false) throw new ProviderError('invalid_request', `${this.id}: provider does not support tools`);
      body.tools = req.tools.map(toWireTool);
      if (req.toolChoice && req.toolChoice !== 'auto') body.tool_choice = typeof req.toolChoice === 'object' ? { type: 'function', function: { name: req.toolChoice.name } } : 'required';
    }
    if (req.temperature !== undefined) body.temperature = req.temperature;
    if (req.maxTokens !== undefined) body.max_tokens = req.maxTokens;

    if (req.responseFormat?.type === 'json_schema') {
      const { name, schema } = req.responseFormat;
      if (this.config.capabilities?.json_schema === false) {
        // Fallback: ask for raw JSON via a trailing system instruction.
        messages.push({ role: 'system', content: jsonFallbackInstruction(name, schema) });
      } else {
        body.response_format = { type: 'json_schema', json_schema: { name, schema, strict: false } };
      }
    }

    if (stream) {
      if (this.config.capabilities?.streaming === false) throw new ProviderError('invalid_request', `${this.id}: provider does not support streaming`);
      body.stream = true;
      body.stream_options = { include_usage: true };
    }
    // Item 1 (cost plan): OpenAI caches long prefixes automatically; a cache key routes requests that share the stable prompt to
    // the same cache. Only OpenAI itself gets the field: other OpenAI-compatible endpoints may reject unknown fields.
    if (req.cache && this.isOpenAI()) {
      const key = promptCacheKey(req.messages);
      if (key) body.prompt_cache_key = key;
    }
    if (req.extra) Object.assign(body, req.extra);
    return body;
  }

  /** True when the endpoint is OpenAI's own API (api.openai.com). */
  private isOpenAI(): boolean {
    try { return new URL(this.config.base_url).hostname === 'api.openai.com'; } catch { return false; }
  }

  headers(json = true): Record<string, string> {
    const h: Record<string, string> = { ...(this.config.headers ?? {}) };
    if (json) h['Content-Type'] = 'application/json';
    const key = this.config.api_key;
    if (key) {
      if (this.config.auth?.type === 'header') h[this.config.auth.name ?? 'api-key'] = key;
      else h.Authorization = `Bearer ${key}`;
    }
    return h;
  }

  // ---- internals ----

  private baseUrl(): string { return this.config.base_url.replace(/\/+$/, ''); }

  private doFetch(url: string, init: RequestInit, timeoutMs?: number): Promise<Response> {
    const f = this.fetchImpl ?? globalThis.fetch;
    return fetchWithTimeout(f, url, init, timeoutMs ?? this.timeoutMs);
  }

  private async post(path: string, body: Record<string, unknown>, signal?: AbortSignal, timeoutMs?: number): Promise<Response> {
    let res: Response;
    try {
      res = await this.doFetch(`${this.baseUrl()}${path}`, { method: 'POST', headers: this.headers(), body: JSON.stringify(body), signal }, timeoutMs);
    } catch (err) {
      throw networkError(err, this.id);
    }
    if (!res.ok) throw await errorFromResponse(res, this.id);
    return res;
  }
}

// ---- mapping helpers ----

/** What an OpenAI-protocol model gets instead of a PDF: it cannot read one through this protocol. */
export function pdfNote(name?: string): string {
  return `[The person shared ${name ? `the PDF "${name}"` : 'a PDF'}, but this model cannot read PDFs. Say so, and ask them to paste the text they need or to share the pages as images.]`;
}

function toWireMessage(m: Message): WireMessage {
  switch (m.role) {
    case 'system': return { role: 'system', content: m.content };
    case 'user':
      if (typeof m.content === 'string') return { role: 'user', content: m.content };
      return {
        role: 'user',
        content: m.content.map((p) => p.type === 'text' ? { type: 'text' as const, text: p.text }
          : p.type === 'document' ? { type: 'text' as const, text: pdfNote(p.name) }
          : { type: 'image_url' as const, image_url: { url: p.url } }),
      };
    case 'assistant': {
      const out: WireMessage = { role: 'assistant', content: m.content || null };
      if (m.toolCalls?.length) {
        out.tool_calls = m.toolCalls.map((tc) => ({ id: tc.id, type: 'function', function: { name: tc.name, arguments: JSON.stringify(tc.arguments) } }));
      }
      return out;
    }
    case 'tool': return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
  }
}

function toWireTool(t: ToolDefinition) {
  return { type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } };
}

function toToolCall(tc: WireToolCall, i: number): ToolCall {
  return { id: tc.id || `call_${i}`, name: tc.function?.name ?? '', arguments: parseArguments(tc.function?.arguments ?? '') };
}

export function parseArguments(raw: string): Record<string, unknown> {
  const s = raw.trim();
  if (!s) return {};
  try {
    const v = JSON.parse(s);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : { value: v };
  } catch {
    return { __raw: raw };
  }
}

export function mapFinishReason(reason: string | null | undefined, hasToolCalls: boolean): FinishReason {
  switch (reason) {
    case 'stop': return hasToolCalls ? 'tool_calls' : 'stop';
    case 'length': return 'length';
    case 'tool_calls':
    case 'function_call': return 'tool_calls';
    case 'content_filter': return 'content_filter';
    case null:
    case undefined: return hasToolCalls ? 'tool_calls' : 'stop';
    default: return 'other';
  }
}

/** OpenAI's prompt_tokens already counts the cached part (prompt_tokens_details.cached_tokens), so promptTokens is all input. */
function mapUsage(u: WireUsage | null | undefined): Usage | undefined {
  if (!u) return undefined;
  const promptTokens = u.prompt_tokens ?? 0;
  const completionTokens = u.completion_tokens ?? 0;
  const out: Usage = { promptTokens, completionTokens, totalTokens: u.total_tokens ?? promptTokens + completionTokens };
  const cached = u.prompt_tokens_details?.cached_tokens;
  if (typeof cached === 'number') out.cachedTokens = cached;
  return out;
}

/** A stable cache-routing key: a hash of the first system message (the stable prompt), so requests sharing that prefix land
 *  on the same OpenAI cache. No system message → no key. */
export function promptCacheKey(messages: Message[]): string | undefined {
  const first = messages.find((m) => m.role === 'system');
  if (!first || typeof first.content !== 'string' || !first.content) return undefined;
  return `ak-${createHash('sha256').update(first.content).digest('hex').slice(0, 32)}`;
}

function jsonFallbackInstruction(name: string, schema: Record<string, unknown>): string {
  return `Respond with only a JSON object (no prose, no code fences) named "${name}" that matches this JSON schema:\n${JSON.stringify(schema)}`;
}

/** Yield the `data:` payload of each SSE event in a byte stream. Comment lines (`:`) and other fields are ignored. */
export async function* sseEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let data: string[] = [];
  const flush = (): string | undefined => {
    if (!data.length) return undefined;
    const out = data.join('\n');
    data = [];
    return out;
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      buf += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) !== -1) {
        let line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (line.endsWith('\r')) line = line.slice(0, -1);
        if (line === '') { const ev = flush(); if (ev !== undefined) yield ev; continue; }
        if (line.startsWith(':')) continue;
        if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (done) break;
    }
    if (buf.trim().startsWith('data:')) data.push(buf.trim().slice(5).replace(/^ /, ''));
    const last = flush();
    if (last !== undefined) yield last;
  } finally {
    reader.releaseLock();
  }
}
