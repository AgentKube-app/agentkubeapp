// Anthropic Messages API protocol adapter (api.anthropic.com and compatible proxies).
import type { ProviderConfig } from '@agentkubeapp/spec';
import { saysTokenLimit } from './context-words.js';
import { errorFromResponse, keyRejected, extractErrorMessage, networkError, parseRetryAfter, withRetry, type RetryOptions, fetchWithTimeout } from './errors.js';
import { parseArguments, sseEvents } from './openai-chat.js';
import {
  ProviderError,
  type CompletionRequest,
  type CompletionResponse,
  type FinishReason,
  type Message,
  type ModelInfo,
  type ProviderAdapter,
  type ProviderErrorKind,
  type StreamDelta,
  type ToolCall,
  type ToolDefinition,
  type Usage,
  type ContentPart,
} from './types.js';

export interface AnthropicAdapterOptions {
  retry?: RetryOptions;
  /** Override fetch (defaults to globalThis.fetch, looked up per call so test stubs work). */
  fetch?: typeof fetch;
  /** Abort a single request after this many ms (default 180s, env AGENTKUBEAPP_MODEL_TIMEOUT_MS). */
  timeoutMs?: number;
}

export const ANTHROPIC_DEFAULT_BASE_URL = 'https://api.anthropic.com';
export const ANTHROPIC_VERSION = '2023-06-01';
export const ANTHROPIC_FALLBACK_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
export const ANTHROPIC_CAPABILITIES = { tools: true, json_schema: false, streaming: true, vision: true } as const;
/** The API requires max_tokens; the engine usually sets one, this is the ceiling when it does not. */
const DEFAULT_MAX_TOKENS = 8192;

// ---- wire shapes (only the fields we read/write) ----

type WireBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } | { type: 'url'; url: string } }
  | { type: 'document'; source: { type: 'base64'; media_type: 'application/pdf'; data: string }; title?: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'thinking'; thinking: string; signature?: string }
  | { type: 'redacted_thinking'; data: string }
  | { type: 'tool_result'; tool_use_id: string; content: string };

interface WireMessage { role: 'user' | 'assistant' | 'system'; content: WireBlock[] }

interface WireUsage { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }

interface WireResponse {
  content?: Array<{ type: string; text?: string; id?: string; name?: string; input?: unknown; thinking?: string; signature?: string; data?: string }>;
  stop_reason?: string | null;
  usage?: WireUsage;
}

type WireEvent =
  | { type: 'message_start'; message?: { usage?: WireUsage } }
  | { type: 'content_block_start'; index: number; content_block: { type: string; id?: string; name?: string; text?: string } }
  | { type: 'content_block_delta'; index: number; delta: { type: string; text?: string; partial_json?: string } }
  | { type: 'content_block_stop'; index: number }
  | { type: 'message_delta'; delta?: { stop_reason?: string | null }; usage?: WireUsage }
  | { type: 'message_stop' }
  | { type: 'ping' }
  | { type: 'error'; error?: { type?: string; message?: string } };

/** Sampling settings a model may refuse ("`temperature` is deprecated for this model"); a forced tool_choice is handled alongside. */
const SAMPLING_PARAMS = ['temperature', 'top_p', 'top_k'] as const;
/** What each model refused, learned from its 400s and kept for the process: `<base url> <model>` → the refused settings
 *  (temperature, top_p, top_k, tool_choice). */
const refusedSampling = new Map<string, Set<string>>();

/** The setting a 400 says the model refuses (a sampling setting, a forced tool_choice, or the effort and thinking settings an
 *  older model does not know), if the error is that and the body sent it. */
export function refusedParam(err: unknown, body: Record<string, unknown>): string | undefined {
  if (!(err instanceof ProviderError) || err.kind !== 'invalid_request') return undefined;
  if ('tool_choice' in body && /\btool_choice\b/i.test(err.message)) return 'tool_choice';
  if ('output_config' in body && /\b(output_config|effort)\b/i.test(err.message)) return 'output_config';
  if ('thinking' in body && /\bthinking\b/i.test(err.message)) return 'thinking';
  return SAMPLING_PARAMS.find((p) => p in body && new RegExp(`\\b${p}\\b`, 'i').test(err.message));
}

/** Request bodies whose model takes a system message mid-conversation (the request's cacheMarks.midSystem). */
const midSystemBodies = new WeakSet<Record<string, unknown>>();

/** Leave a refused setting out. A forced tool becomes an instruction, so the model still answers through the tool. */
function dropSetting(body: Record<string, unknown>, p: string): void {
  if (p === 'tool_choice') {
    const choice = body.tool_choice as { type?: string; name?: string } | undefined;
    delete body.tool_choice;
    if (!choice || choice.type === 'auto') return;
    const ask = choice?.type === 'tool' && choice.name ? `Answer by calling the \`${choice.name}\` tool, never in plain text.` : 'Answer by calling one of the tools, never in plain text.';
    // A cached system prompt is a list of blocks; the instruction goes at the very end (it differs between "call a tool" and
    // "now reply"), so neither the system prompt nor the conversation before it changes.
    if (Array.isArray(body.system)) {
      const wire = body.messages as WireMessage[];
      const last = wire[wire.length - 1];
      if (last?.role === 'user' && midSystemBodies.has(body)) wire.push({ role: 'system', content: [{ type: 'text', text: ask }] });
      else if (last?.role === 'user') last.content.push({ type: 'text', text: ask });
      else (body.system as Array<Record<string, unknown>>).push({ type: 'text', text: ask });
    } else body.system = [body.system, ask].filter(Boolean).join('\n\n');
    return;
  }
  delete body[p];
}

export class AnthropicAdapter implements ProviderAdapter {
  readonly id: string;
  readonly protocol = 'anthropic-messages' as const;
  readonly capabilities = ANTHROPIC_CAPABILITIES;
  private readonly config: ProviderConfig;
  private readonly retry: RetryOptions;
  private readonly fetchImpl?: typeof fetch;
  private readonly timeoutMs?: number;
  private lastModel?: string;

  constructor(id: string, config: ProviderConfig, opts: AnthropicAdapterOptions = {}) {
    this.id = id;
    this.config = config;
    this.retry = opts.retry ?? {};
    this.fetchImpl = opts.fetch;
    this.timeoutMs = opts.timeoutMs;
  }

  // ---- public API ----

  async complete(req: CompletionRequest, signal?: AbortSignal): Promise<CompletionResponse> {
    const body = this.buildBody(req, false);
    this.lastModel = req.model;
    const data = await withRetry(async () => {
      const res = await this.send(body, signal, req.timeoutMs);
      return (await res.json()) as WireResponse;
    }, { ...this.retry, signal });

    let text = '';
    const toolCalls: ToolCall[] = [];
    const thinking: WireBlock[] = [];
    for (const block of data.content ?? []) {
      if (block.type === 'text') text += block.text ?? '';
      else if (block.type === 'tool_use') toolCalls.push(toToolCall(block, toolCalls.length));
      else if (block.type === 'thinking') thinking.push({ type: 'thinking', thinking: block.thinking ?? '', ...(block.signature ? { signature: block.signature } : {}) });
      else if (block.type === 'redacted_thinking' && block.data) thinking.push({ type: 'redacted_thinking', data: block.data });
    }
    // A structured reply came back as the forced tool's input: hand it to the engine as the JSON text it asked for.
    if (req.responseFormat?.type === 'json_schema' && !req.tools?.length) {
      const i = toolCalls.findIndex((c) => c.name === toolNameFor(req.responseFormat!.type === 'json_schema' ? req.responseFormat!.name : ''));
      if (i >= 0) { text = JSON.stringify(toolCalls[i].arguments); toolCalls.splice(i, 1); }
    }
    // With thinking on, a tool loop must hand the turn's thinking blocks back unchanged before its tool_use blocks.
    if (thinking.length && toolCalls.length) toolCalls[0] = { ...toolCalls[0], providerMeta: { ...(toolCalls[0].providerMeta ?? {}), anthropicThinking: thinking } };
    return {
      text,
      toolCalls,
      finishReason: mapAnthropicStopReason(data.stop_reason, toolCalls.length > 0),
      usage: mapUsage(data.usage),
      raw: data,
    };
  }

  async *stream(req: CompletionRequest, signal?: AbortSignal): AsyncIterable<StreamDelta> {
    if (this.config.capabilities?.streaming === false) throw new ProviderError('invalid_request', `${this.id}: provider does not support streaming`);
    const body = this.buildBody(req, true);
    this.lastModel = req.model;
    // Only the connection is retried; once bytes flow we hand the stream to the caller.
    const res = await withRetry(() => this.send(body, signal, req.timeoutMs), { ...this.retry, signal });
    if (!res.body) throw new ProviderError('unknown', `${this.id}: streaming response has no body`);

    const pending = new Map<number, { id: string; name: string; json: string }>();
    let usage: Usage | undefined;
    let inputTokens = 0;
    let cached: number | undefined;
    let written: number | undefined;
    let finishReason: FinishReason | undefined;
    let sawToolCalls = false;
    let callIndex = 0;

    try {
      for await (const raw of sseEvents(res.body)) {
        let ev: WireEvent;
        try { ev = JSON.parse(raw) as WireEvent; } catch { continue; }
        switch (ev.type) {
          case 'message_start': {
            const u = ev.message?.usage;
            if (u) { inputTokens = u.input_tokens ?? 0; if (typeof u.cache_read_input_tokens === 'number') cached = u.cache_read_input_tokens; if (typeof u.cache_creation_input_tokens === 'number') written = u.cache_creation_input_tokens; }
            break;
          }
          case 'content_block_start':
            if (ev.content_block.type === 'tool_use') {
              sawToolCalls = true;
              pending.set(ev.index, { id: ev.content_block.id ?? '', name: ev.content_block.name ?? '', json: '' });
            } else if (ev.content_block.type === 'text' && ev.content_block.text) {
              yield { type: 'text', delta: ev.content_block.text };
            }
            break;
          case 'content_block_delta':
            if (ev.delta.type === 'text_delta' && ev.delta.text) yield { type: 'text', delta: ev.delta.text };
            else if (ev.delta.type === 'input_json_delta') {
              const cur = pending.get(ev.index);
              if (cur) cur.json += ev.delta.partial_json ?? '';
            }
            break;
          case 'content_block_stop': {
            const cur = pending.get(ev.index);
            if (cur) {
              pending.delete(ev.index);
              yield { type: 'tool_call', call: { id: cur.id || `call_${callIndex}`, name: cur.name, arguments: parseArguments(cur.json) } };
              callIndex++;
            }
            break;
          }
          case 'message_delta': {
            if (ev.delta?.stop_reason) finishReason = mapAnthropicStopReason(ev.delta.stop_reason, sawToolCalls);
            const out = ev.usage?.output_tokens ?? 0;
            if (ev.usage?.input_tokens !== undefined) inputTokens = ev.usage.input_tokens;
            if (typeof ev.usage?.cache_read_input_tokens === 'number') cached = ev.usage.cache_read_input_tokens;
            if (typeof ev.usage?.cache_creation_input_tokens === 'number') written = ev.usage.cache_creation_input_tokens;
            const allIn = inputTokens + (cached ?? 0) + (written ?? 0);
            usage = { promptTokens: allIn, completionTokens: out, totalTokens: allIn + out, ...(cached !== undefined ? { cachedTokens: cached } : {}), ...(written !== undefined ? { cacheWriteTokens: written } : {}) };
            break;
          }
          case 'error':
            throw new ProviderError(kindForErrorType(ev.error?.type, ev.error?.message), `${this.id}: ${ev.error?.message ?? 'stream error'}`);
          default:
            break;
        }
      }
    } catch (err) {
      throw networkError(err, this.id);
    }

    // A block that never got its stop event (truncated stream) is still delivered.
    for (const [i, cur] of [...pending.entries()].sort((a, b) => a[0] - b[0])) {
      pending.delete(i);
      yield { type: 'tool_call', call: { id: cur.id || `call_${callIndex++}`, name: cur.name, arguments: parseArguments(cur.json) } };
    }
    if (usage) yield { type: 'usage', usage };
    yield { type: 'stop', finishReason: finishReason ?? (sawToolCalls ? 'tool_calls' : 'stop') };
  }

  async listModels(o?: { strict?: boolean }): Promise<ModelInfo[]> {
    const caps = { ...ANTHROPIC_CAPABILITIES };
    const fallback = (): ModelInfo[] => (this.config.models ?? ANTHROPIC_FALLBACK_MODELS).map((id) => ({ id, capabilities: caps }));
    let reached = false;
    try {
      const res = await this.doFetch(`${this.baseUrl()}/v1/models?limit=100`, { method: 'GET', headers: this.headers(false) });
      reached = true;
      if (!res.ok) { const rejected = await keyRejected(res, this.id); if (rejected) throw rejected; return fallback(); }
      const data = (await res.json()) as { data?: Array<{ id?: string }> };
      const ids = (data.data ?? []).map((m) => m?.id).filter((id): id is string => typeof id === 'string');
      return ids.length ? ids.map((id) => ({ id, capabilities: caps })) : fallback();
    } catch (e) {
      if (e instanceof ProviderError && e.kind === 'auth') throw e; // a wrong key is not "connected"
      if (o?.strict && !reached) throw e; // S2-59: not reached at all is not "connected"
      return fallback();
    }
  }

  /** Anthropic has no embeddings endpoint in this adapter; name an `embedding:` model from another provider for knowledge. */
  async embed(_texts: string[], _model?: string): Promise<number[][]> {
    throw new ProviderError('invalid_request', 'anthropic adapter: no embeddings; set `embedding:` in providers.yaml to a provider that has them');
  }

  async countTokens(messages: Message[]): Promise<{ count: number; estimated: boolean }> {
    if (this.lastModel) {
      try {
        const { system, wire } = toWireMessages(messages);
        const body: Record<string, unknown> = { model: this.lastModel, messages: wire };
        if (system) body.system = system;
        const res = await this.doFetch(`${this.baseUrl()}/v1/messages/count_tokens`, { method: 'POST', headers: this.headers(), body: JSON.stringify(body) });
        if (res.ok) {
          const data = (await res.json()) as { input_tokens?: number };
          if (typeof data.input_tokens === 'number') return { count: data.input_tokens, estimated: false };
        }
      } catch { /* fall through to the estimate */ }
    }
    return { count: estimateTokens(messages), estimated: true };
  }

  // ---- request building (exposed for tests) ----

  buildBody(req: CompletionRequest, stream: boolean): Record<string, unknown> {
    const marks = req.cacheMarks;
    const { system, wire, after } = toWireMessages(req.messages, marks?.after);
    const body: Record<string, unknown> = { model: req.model, max_tokens: req.maxTokens ?? DEFAULT_MAX_TOKENS, messages: wire };
    if (system) body.system = system;
    // Cache markers the request carries: the system prompt as a block with cache_control, and the marked conversation blocks.
    if (marks?.system && system) body.system = [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }];
    markWire(wire, after, marks?.end === true);
    if (marks?.midSystem) midSystemBodies.add(body);

    if (req.tools?.length) {
      if (this.config.capabilities?.tools === false) throw new ProviderError('invalid_request', `${this.id}: provider does not support tools`);
      body.tools = req.tools.map(toWireTool);
      if (req.toolChoice && req.toolChoice !== 'auto') body.tool_choice = typeof req.toolChoice === 'object' ? { type: 'tool', name: req.toolChoice.name } : { type: 'any' };
      if (req.parallelToolCalls === false) body.tool_choice = { ...((body.tool_choice as Record<string, unknown>) ?? { type: 'auto' }), disable_parallel_tool_use: true };
    }
    // A structured reply without other tools travels as a forced tool call (R5: asked for JSON text, the model wrote prose plus
    // JSON, or a pretend tool call, and the builder's answer was lost). complete() turns the tool's input back into JSON text.
    // Streaming keeps the prompted-JSON path.
    const structured = req.responseFormat?.type === 'json_schema' && !stream && !req.tools?.length;
    if (structured && req.responseFormat?.type === 'json_schema') {
      const { name, schema } = req.responseFormat;
      body.tools = [{ name: toolNameFor(name), description: 'Your reply, in exactly this shape.', input_schema: schema }];
      body.tool_choice = { type: 'tool', name: toolNameFor(name) };
    }
    if (req.temperature !== undefined) body.temperature = req.temperature;
    applyEffort(body, req.effort);

    if (req.responseFormat?.type === 'json_schema' && !structured) {
      // The Messages API has no response_format; the engine's prompted-JSON fallback applies (capabilities.json_schema is false).
      const { name, schema } = req.responseFormat;
      if (Array.isArray(body.system)) (body.system as Array<Record<string, unknown>>).push({ type: 'text', text: jsonFallbackInstruction(name, schema) });
      else body.system = [body.system, jsonFallbackInstruction(name, schema)].filter(Boolean).join('\n\n');
    }
    if (stream) body.stream = true;
    if (req.extra) Object.assign(body, req.extra);
    // Settings this model already refused are left out from the start.
    for (const p of refusedSampling.get(this.modelKey(req.model)) ?? []) if (p in body) dropSetting(body, p);
    return body;
  }

  headers(json = true): Record<string, string> {
    const h: Record<string, string> = { 'anthropic-version': ANTHROPIC_VERSION, ...(this.config.headers ?? {}) };
    if (json) h['Content-Type'] = 'application/json';
    const key = this.config.api_key;
    if (key) {
      if (this.config.auth?.type === 'bearer') h.Authorization = `Bearer ${key}`;
      else h[this.config.auth?.name ?? 'x-api-key'] = key;
    }
    return h;
  }

  // ---- internals ----

  private modelKey(model: string): string { return `${this.baseUrl()} ${model}`; }

  /**
   * POST a Messages request. Newer models refuse some settings with a 400 (sampling settings, a forced tool_choice); when
   * that happens the setting is dropped, the request sent again, and the model remembered, so nobody has to configure it.
   */
  private async send(body: Record<string, unknown>, signal?: AbortSignal, timeoutMs?: number): Promise<Response> {
    for (;;) {
      try {
        return await this.post('/v1/messages', body, signal, timeoutMs);
      } catch (err) {
        const p = refusedParam(err, body);
        if (!p) throw err;
        dropSetting(body, p);
        const key = this.modelKey(String(body.model));
        refusedSampling.set(key, (refusedSampling.get(key) ?? new Set()).add(p));
      }
    }
  }

  private baseUrl(): string { return (this.config.base_url || ANTHROPIC_DEFAULT_BASE_URL).replace(/\/+$/, ''); }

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
    if (!res.ok) throw await anthropicError(res, this.id);
    return res;
  }
}

// ---- effort (harness v2: the conversation's Complexity) ----

/** Complexity → `output_config.effort`. Current models think adaptively; the effort sets how much (budgets are refused there). */
export const EFFORT_SETTINGS = {
  low: { effort: 'low' },
  standard: { effort: 'medium' },
  high: { effort: 'high' },
} as const;

/**
 * Complexity → the Messages API: low asks for little effort and no extended thinking; standard and high ask for medium and
 * high effort with adaptive thinking. Thinking refuses a forced tool and sampling settings, so those are left out (the forced
 * tool becomes an instruction). A model that does not know these settings refuses them with a 400; `send` then drops them.
 */
export function applyEffort(body: Record<string, unknown>, effort: CompletionRequest['effort']): void {
  if (!effort) return;
  body.output_config = { ...((body.output_config as Record<string, unknown>) ?? {}), effort: EFFORT_SETTINGS[effort].effort };
  if (effort === 'low') return;
  body.thinking = { type: 'adaptive' };
  for (const p of SAMPLING_PARAMS) delete body[p];
  const choice = body.tool_choice as { type?: string; disable_parallel_tool_use?: boolean } | undefined;
  if (choice && choice.type !== 'auto') {
    dropSetting(body, 'tool_choice');
    // Thinking refuses a forced tool, not the one-call-per-reply setting: keep that under an auto choice.
    if (choice.disable_parallel_tool_use) body.tool_choice = { type: 'auto', disable_parallel_tool_use: true };
  }
  const max = typeof body.max_tokens === 'number' ? body.max_tokens : DEFAULT_MAX_TOKENS;
  body.max_tokens = Math.max(max, effort === 'high' ? 32_000 : 16_000);
}

// ---- errors ----

/** Map an Anthropic error body's `error.type` (plus wording) to our kinds; undefined when the type is not recognised. */
export function kindForErrorType(type: string | undefined, message?: string): ProviderErrorKind {
  switch (type) {
    case 'overloaded_error': return 'overloaded';
    case 'rate_limit_error': return 'rate_limited';
    case 'authentication_error':
    case 'permission_error': return 'auth';
    case 'not_found_error': return 'not_found';
    case 'api_error': return 'overloaded';
    case 'invalid_request_error':
      return message && (/context|prompt is too long|too many tokens/i.test(message) || saysTokenLimit(message)) ? 'context_too_long' : 'invalid_request';
    default: return 'unknown';
  }
}

async function anthropicError(res: Response, context: string): Promise<ProviderError> {
  let text = '';
  try { text = await res.text(); } catch { /* unreadable */ }
  let parsed: { error?: { type?: string; message?: string } } | undefined;
  try { parsed = text ? JSON.parse(text) : undefined; } catch { /* not JSON */ }
  const type = parsed?.error?.type;
  if (!type) {
    // Not the Anthropic error shape: fall back to the status mapping.
    return errorFromResponse(new Response(text, { status: res.status, statusText: res.statusText, headers: res.headers }), context);
  }
  const detail = extractErrorMessage(parsed) ?? res.statusText;
  const kind = kindForErrorType(type, detail);
  return new ProviderError(kind, `${context}: HTTP ${res.status} — ${detail}`, res.status, parseRetryAfter(res.headers.get('retry-after')));
}

// ---- mapping helpers ----

/** Cache breakpoints (cache_control) on the last block of the given wire messages and, with `end`, of the last one that is not a
 *  system message. System messages and empty text blocks take none. */
function markWire(wire: WireMessage[], marked: WireMessage[], end: boolean): void {
  const mark = (m: WireMessage | undefined) => {
    const b = m?.content[m.content.length - 1] as (WireBlock & { cache_control?: unknown }) | undefined;
    if (b && m!.role !== 'system' && (b.type === 'text' ? !!(b as { text?: string }).text : true)) b.cache_control = { type: 'ephemeral' };
  };
  for (const m of marked) mark(m);
  if (!end) return;
  let last = wire.length - 1;
  while (last >= 0 && wire[last].role === 'system') last--;
  if (last >= 0) mark(wire[last]);
}

/** `after`: indexes of messages whose wire message takes a cache breakpoint; returned as those wire messages. */
function toWireMessages(messages: Message[], after?: number[]): { system?: string; wire: WireMessage[]; after: WireMessage[] } {
  const system: string[] = [];
  const wire: WireMessage[] = [];
  const marked: WireMessage[] = [];
  const push = (role: 'user' | 'assistant', blocks: WireBlock[]) => {
    const last = wire[wire.length - 1];
    // The API rejects consecutive same-role turns in some proxies and wants tool_results grouped; merge adjacent turns.
    if (last && last.role === role) last.content.push(...blocks);
    else wire.push({ role, content: blocks });
  };
  messages.forEach((m, i) => {
    switch (m.role) {
      case 'system':
        // An inline system message stays where it is: as a mid-conversation system message after a user turn, else as user text.
        if (m.inline && wire.length) {
          const last = wire[wire.length - 1];
          if (m.inline === 'system' && last.role === 'user') wire.push({ role: 'system', content: [{ type: 'text', text: m.content }] });
          else push('user', [{ type: 'text', text: m.content }]);
        } else system.push(m.content);
        break;
      case 'user':
        push('user', typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content.map(toUserBlock));
        break;
      case 'assistant': {
        const blocks: WireBlock[] = [];
        if (m.content) blocks.push({ type: 'text', text: m.content });
        const thinking = m.toolCalls?.[0]?.providerMeta?.anthropicThinking;
        if (Array.isArray(thinking)) blocks.push(...(thinking as WireBlock[]));
        for (const tc of m.toolCalls ?? []) blocks.push({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.arguments });
        if (!blocks.length) blocks.push({ type: 'text', text: '.' });
        push('assistant', blocks);
        break;
      }
      case 'tool':
        push('user', [{ type: 'tool_result', tool_use_id: m.toolCallId, content: m.content }]);
        break;
    }
    if (after?.includes(i) && wire.length) marked.push(wire[wire.length - 1]);
  });
  // The first message must be from the user and the API rejects empty text blocks.
  if (!wire.length || wire[0].role !== 'user') wire.unshift({ role: 'user', content: [{ type: 'text', text: 'Begin.' }] });
  for (const w of wire) for (const b of w.content) if (b.type === 'text' && !b.text) b.text = '.';
  return { system: system.length ? system.join('\n\n') : undefined, wire, after: marked };
}

function toUserBlock(p: ContentPart): WireBlock {
  if (p.type === 'text') return { type: 'text', text: p.text };
  if (p.type === 'document') return { type: 'document', source: { type: 'base64', media_type: p.mediaType, data: p.data }, ...(p.name ? { title: p.name } : {}) };
  const m = /^data:([^;,]+)?(?:;[^,]*)?,(.*)$/s.exec(p.url);
  if (m) return { type: 'image', source: { type: 'base64', media_type: p.mediaType ?? m[1] ?? 'image/png', data: m[2] } };
  return { type: 'image', source: { type: 'url', url: p.url } };
}

function toWireTool(t: ToolDefinition) {
  const schema = t.parameters && Object.keys(t.parameters).length ? t.parameters : { type: 'object', properties: {} };
  return { name: t.name, description: t.description, input_schema: schema };
}

function toToolCall(block: { id?: string; name?: string; input?: unknown }, i: number): ToolCall {
  const input = block.input && typeof block.input === 'object' && !Array.isArray(block.input) ? (block.input as Record<string, unknown>) : {};
  return { id: block.id || `call_${i}`, name: block.name ?? '', arguments: input };
}

export function mapAnthropicStopReason(reason: string | null | undefined, hasToolCalls: boolean): FinishReason {
  switch (reason) {
    case 'end_turn':
    case 'stop_sequence': return hasToolCalls ? 'tool_calls' : 'stop';
    case 'tool_use': return 'tool_calls';
    case 'max_tokens': return 'length';
    case 'refusal': return 'content_filter';
    case null:
    case undefined: return hasToolCalls ? 'tool_calls' : 'stop';
    default: return 'other';
  }
}

/** Anthropic's input_tokens leaves out what was read from or written to the cache; promptTokens is all of it. */
function mapUsage(u: WireUsage | null | undefined): Usage | undefined {
  if (!u) return undefined;
  const read = u.cache_read_input_tokens ?? 0;
  const write = u.cache_creation_input_tokens ?? 0;
  const promptTokens = (u.input_tokens ?? 0) + read + write;
  const completionTokens = u.output_tokens ?? 0;
  const out: Usage = { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens };
  if (typeof u.cache_read_input_tokens === 'number') out.cachedTokens = u.cache_read_input_tokens;
  if (typeof u.cache_creation_input_tokens === 'number') out.cacheWriteTokens = u.cache_creation_input_tokens;
  return out;
}

function estimateTokens(messages: Message[]): number {
  let chars = 0;
  for (const m of messages) {
    if (typeof m.content === 'string') chars += m.content.length;
    else for (const p of m.content) chars += p.type === 'text' ? p.text.length : 1000;
    if (m.role === 'assistant' && m.toolCalls) for (const tc of m.toolCalls) chars += tc.name.length + JSON.stringify(tc.arguments).length;
    chars += 8;
  }
  return Math.ceil(chars / 4);
}

/** A provider tool name for a response format name (letters, digits, _ and -; 64 at most). */
function toolNameFor(name: string): string { return (name || 'reply').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64); }

function jsonFallbackInstruction(name: string, schema: Record<string, unknown>): string {
  return `Respond with only a JSON object (no prose, no code fences) named "${name}" that matches this JSON schema:\n${JSON.stringify(schema)}`;
}
