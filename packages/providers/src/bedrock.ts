// Amazon Bedrock Converse / ConverseStream protocol adapter, signed with SigV4 (no AWS SDK).
import type { ProviderConfig } from '@agentkubeapp/spec';
import { resolveAwsCredentials, signV4, type AwsCredentials } from './auth/sigv4.js';
import { errorFromResponse, kindForStatus, networkError, withRetry, type RetryOptions, fetchWithTimeout } from './errors.js';
import { parseArguments } from './openai-chat.js';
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
  type ContentPart,
} from './types.js';

export interface BedrockAdapterOptions {
  retry?: RetryOptions;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Environment for AWS_* credentials (default process.env). */
  env?: Record<string, string | undefined>;
  /** Signing clock, for tests. */
  now?: () => Date;
}

export const BEDROCK_DEFAULT_REGION = 'us-east-1';
export const BEDROCK_FALLBACK_MODELS = [
  'anthropic.claude-sonnet-4-5-20250929-v1:0',
  'anthropic.claude-haiku-4-5-20251001-v1:0',
  'amazon.nova-pro-v1:0',
  'meta.llama3-3-70b-instruct-v1:0',
  'mistral.mistral-large-2407-v1:0',
];

export interface BedrockCapabilities { tools: boolean; json_schema: boolean; streaming: boolean; vision: boolean }

/** True for Anthropic (Claude) models, the Bedrock family that takes cachePoint blocks. A cross-region prefix is skipped. */
export function isBedrockAnthropic(modelId: string): boolean {
  return modelId.replace(/^(us|eu|apac|us-gov|global)\./, '').startsWith('anthropic.');
}

/** Capabilities by model id family. A cross-region prefix (`us.`, `eu.`, `apac.`) is skipped. */
export function bedrockCapabilities(modelId: string): BedrockCapabilities {
  const id = modelId.replace(/^(us|eu|apac|us-gov|global)\./, '');
  if (id.startsWith('anthropic.')) return { tools: true, json_schema: false, streaming: true, vision: true };
  if (id.startsWith('amazon.nova')) return { tools: true, json_schema: false, streaming: true, vision: !/micro/.test(id) };
  if (id.startsWith('meta.')) return { tools: true, json_schema: false, streaming: true, vision: /llama3-2-(11|90)b|llama4/.test(id) };
  if (id.startsWith('mistral.')) return { tools: !/7b-instruct|mixtral-8x7b/.test(id), json_schema: false, streaming: true, vision: /pixtral/.test(id) };
  return { tools: false, json_schema: false, streaming: true, vision: false };
}

// ---- wire shapes ----

type WireBlock =
  | { text: string }
  | { image: { format: string; source: { bytes: string } } }
  | { document: { format: 'pdf'; name: string; source: { bytes: string } } }
  | { toolUse: { toolUseId: string; name: string; input: Record<string, unknown> } }
  | { toolResult: { toolUseId: string; content: Array<{ text: string }> } };

/** Converse cache checkpoint: everything before it (tools, then system) is cached. Anthropic models on Bedrock only. */
const CACHE_POINT = { cachePoint: { type: 'default' } } as const;

interface WireMessage { role: 'user' | 'assistant'; content: WireBlock[] }
interface WireUsage { inputTokens?: number; outputTokens?: number; totalTokens?: number; cacheReadInputTokens?: number; cacheWriteInputTokens?: number }
interface WireResponse { output?: { message?: { content?: Array<Record<string, unknown>> } }; stopReason?: string; usage?: WireUsage }

export class BedrockAdapter implements ProviderAdapter {
  readonly id: string;
  private readonly config: ProviderConfig;
  private readonly retry: RetryOptions;
  private readonly fetchImpl?: typeof fetch;
  private readonly timeoutMs?: number;
  private readonly env: Record<string, string | undefined>;
  private readonly now: () => Date;

  constructor(id: string, config: ProviderConfig, opts: BedrockAdapterOptions = {}) {
    this.id = id;
    this.config = config;
    this.retry = opts.retry ?? {};
    this.fetchImpl = opts.fetch;
    this.timeoutMs = opts.timeoutMs;
    this.env = opts.env ?? process.env;
    this.now = opts.now ?? (() => new Date());
  }

  get region(): string { return this.config.region || this.env.AWS_REGION || this.env.AWS_DEFAULT_REGION || BEDROCK_DEFAULT_REGION; }

  // ---- public API ----

  async complete(req: CompletionRequest, signal?: AbortSignal): Promise<CompletionResponse> {
    const body = this.buildBody(req);
    const data = await withRetry(async () => {
      const res = await this.post(`/model/${encodeURIComponent(req.model)}/converse`, body, signal, req.timeoutMs);
      return (await res.json()) as WireResponse;
    }, { ...this.retry, signal });

    let text = '';
    const toolCalls: ToolCall[] = [];
    for (const block of data.output?.message?.content ?? []) {
      if (typeof block.text === 'string') text += block.text;
      const tu = block.toolUse as { toolUseId?: string; name?: string; input?: unknown } | undefined;
      if (tu) toolCalls.push(toToolCall(tu, toolCalls.length));
    }
    return { text, toolCalls, finishReason: mapBedrockStopReason(data.stopReason, toolCalls.length > 0), usage: mapUsage(data.usage), raw: data };
  }

  async *stream(req: CompletionRequest, signal?: AbortSignal): AsyncIterable<StreamDelta> {
    if (this.config.capabilities?.streaming === false) throw new ProviderError('invalid_request', `${this.id}: provider does not support streaming`);
    const body = this.buildBody(req);
    const res = await withRetry(() => this.post(`/model/${encodeURIComponent(req.model)}/converse-stream`, body, signal, req.timeoutMs), { ...this.retry, signal });
    if (!res.body) throw new ProviderError('unknown', `${this.id}: streaming response has no body`);

    const pending = new Map<number, { id: string; name: string; json: string }>();
    let usage: Usage | undefined;
    let finishReason: FinishReason | undefined;
    let sawToolCalls = false;
    let callIndex = 0;

    try {
      for await (const msg of eventStreamMessages(res.body)) {
        const messageType = msg.headers[':message-type'];
        if (messageType === 'exception' || messageType === 'error') {
          const payload = safeJson(msg.payload) as { message?: string } | undefined;
          const exceptionType = String(msg.headers[':exception-type'] ?? msg.headers[':error-code'] ?? 'exception');
          throw new ProviderError(kindForException(exceptionType, payload?.message), `${this.id}: ${exceptionType}${payload?.message ? ` — ${payload.message}` : ''}`);
        }
        const eventType = msg.headers[':event-type'];
        const ev = (safeJson(msg.payload) ?? {}) as Record<string, unknown>;
        switch (eventType) {
          case 'contentBlockStart': {
            const start = (ev.start as { toolUse?: { toolUseId?: string; name?: string } } | undefined)?.toolUse;
            if (start) {
              sawToolCalls = true;
              pending.set(Number(ev.contentBlockIndex ?? 0), { id: start.toolUseId ?? '', name: start.name ?? '', json: '' });
            }
            break;
          }
          case 'contentBlockDelta': {
            const delta = ev.delta as { text?: string; toolUse?: { input?: string } } | undefined;
            if (delta?.text) yield { type: 'text', delta: delta.text };
            if (delta?.toolUse) {
              const cur = pending.get(Number(ev.contentBlockIndex ?? 0));
              if (cur) cur.json += delta.toolUse.input ?? '';
            }
            break;
          }
          case 'contentBlockStop': {
            const idx = Number(ev.contentBlockIndex ?? 0);
            const cur = pending.get(idx);
            if (cur) {
              pending.delete(idx);
              yield { type: 'tool_call', call: { id: cur.id || `call_${callIndex}`, name: cur.name, arguments: parseArguments(cur.json) } };
              callIndex++;
            }
            break;
          }
          case 'messageStop':
            finishReason = mapBedrockStopReason(ev.stopReason as string | undefined, sawToolCalls);
            break;
          case 'metadata':
            usage = mapUsage(ev.usage as WireUsage | undefined);
            break;
          default:
            break; // messageStart and unknown events carry nothing we need
        }
      }
    } catch (err) {
      throw networkError(err, this.id);
    }

    for (const [i, cur] of [...pending.entries()].sort((a, b) => a[0] - b[0])) {
      pending.delete(i);
      yield { type: 'tool_call', call: { id: cur.id || `call_${callIndex++}`, name: cur.name, arguments: parseArguments(cur.json) } };
    }
    if (usage) yield { type: 'usage', usage };
    yield { type: 'stop', finishReason: finishReason ?? (sawToolCalls ? 'tool_calls' : 'stop') };
  }

  /** Bedrock's model listing lives on the control plane (bedrock.{region}); we return the configured or shipped list with per-family capabilities. */
  async listModels(): Promise<ModelInfo[]> {
    const ids = this.config.models ?? BEDROCK_FALLBACK_MODELS;
    return ids.map((id) => ({ id, capabilities: bedrockCapabilities(id) }));
  }

  /** Bedrock has no embeddings endpoint in this adapter; name an `embedding:` model from another provider for knowledge. */
  async embed(_texts: string[], _model?: string): Promise<number[][]> {
    throw new ProviderError('invalid_request', 'bedrock adapter: no embeddings; set `embedding:` in providers.yaml to a provider that has them');
  }

  async countTokens(messages: Message[]): Promise<{ count: number; estimated: boolean }> {
    let chars = 0;
    for (const m of messages) {
      if (typeof m.content === 'string') chars += m.content.length;
      else for (const p of m.content) chars += p.type === 'text' ? p.text.length : 1000;
      if (m.role === 'assistant' && m.toolCalls) for (const tc of m.toolCalls) chars += tc.name.length + JSON.stringify(tc.arguments).length;
      chars += 8;
    }
    return { count: Math.ceil(chars / 4), estimated: true };
  }

  // ---- request building (exposed for tests) ----

  buildBody(req: CompletionRequest): Record<string, unknown> {
    const cache = req.cache === true;
    const cachePoints = cache && isBedrockAnthropic(req.model);
    const { system, wire } = toWireMessages(req.messages, cache);
    const body: Record<string, unknown> = { messages: wire };
    if (system.length) body.system = cachePoints ? [...system, CACHE_POINT] : system;
    const caps = bedrockCapabilities(req.model);

    if (req.tools?.length) {
      if (this.config.capabilities?.tools === false || !caps.tools) throw new ProviderError('invalid_request', `${this.id}: model ${req.model} does not support tools`);
      const tools: unknown[] = req.tools.map(toWireTool);
      if (cachePoints) tools.push(CACHE_POINT);
      body.toolConfig = { tools, ...(req.toolChoice && req.toolChoice !== 'auto' ? { toolChoice: typeof req.toolChoice === 'object' ? { tool: { name: req.toolChoice.name } } : { any: {} } } : {}) };
    }
    const inferenceConfig: Record<string, unknown> = {};
    if (req.maxTokens !== undefined) inferenceConfig.maxTokens = req.maxTokens;
    if (req.temperature !== undefined) inferenceConfig.temperature = req.temperature;
    if (Object.keys(inferenceConfig).length) body.inferenceConfig = inferenceConfig;

    if (req.responseFormat?.type === 'json_schema') {
      // Converse has no response schema; prompted JSON fallback.
      const { name, schema } = req.responseFormat;
      (body.system as Array<{ text: string }> | undefined ?? (body.system = [])).push({ text: jsonFallbackInstruction(name, schema) });
    }
    if (req.extra) Object.assign(body, req.extra);
    return body;
  }

  endpoint(): string {
    return (this.config.base_url || `https://bedrock-runtime.${this.region}.amazonaws.com`).replace(/\/+$/, '');
  }

  credentials(): AwsCredentials {
    const creds = resolveAwsCredentials(this.config.aws, this.env);
    if (!creds) throw new ProviderError('auth', `${this.id}: no AWS credentials (set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY, or aws: in providers.yaml)`);
    return creds;
  }

  /** Signed headers for a request (exposed for tests). */
  signedHeaders(method: string, url: string, body: string): Record<string, string> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json', ...(this.config.headers ?? {}) };
    return signV4({ method, url, headers, body }, { region: this.region, service: 'bedrock', credentials: this.credentials(), date: this.now() }).headers;
  }

  // ---- internals ----

  private async post(path: string, body: Record<string, unknown>, signal?: AbortSignal, timeoutMs?: number): Promise<Response> {
    const url = `${this.endpoint()}${path}`;
    const payload = JSON.stringify(body);
    const headers = this.signedHeaders('POST', url, payload);
    let res: Response;
    try {
      const f = this.fetchImpl ?? globalThis.fetch;
      res = await fetchWithTimeout(f, url, { method: 'POST', headers, body: payload, signal }, timeoutMs ?? this.timeoutMs);
    } catch (err) {
      throw networkError(err, this.id);
    }
    if (!res.ok) {
      const err = await errorFromResponse(res, this.id);
      const type = res.headers.get('x-amzn-errortype');
      if (type) err.kind = kindForException(type.split(':')[0], err.message, err.kind);
      throw err;
    }
    return res;
  }
}

// ---- event stream (application/vnd.amazon.eventstream) ----

export interface EventStreamMessage { headers: Record<string, string | number | boolean | Uint8Array>; payload: Uint8Array }

/**
 * Decode AWS event-stream frames: prelude (total length u32, headers length u32, prelude CRC u32),
 * headers (name length u8, name, type u8, value), payload, message CRC u32. CRCs are skipped.
 */
export function decodeEventStreamFrame(buf: Uint8Array): { message: EventStreamMessage; length: number } | null {
  if (buf.length < 12) return null;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const total = view.getUint32(0);
  const headersLen = view.getUint32(4);
  if (buf.length < total) return null;
  const headers: EventStreamMessage['headers'] = {};
  let pos = 12;
  const end = 12 + headersLen;
  const dec = new TextDecoder();
  while (pos < end) {
    const nameLen = buf[pos]; pos += 1;
    const name = dec.decode(buf.subarray(pos, pos + nameLen)); pos += nameLen;
    const type = buf[pos]; pos += 1;
    switch (type) {
      case 0: headers[name] = true; break;
      case 1: headers[name] = false; break;
      case 2: headers[name] = view.getInt8(pos); pos += 1; break;
      case 3: headers[name] = view.getInt16(pos); pos += 2; break;
      case 4: headers[name] = view.getInt32(pos); pos += 4; break;
      case 5: headers[name] = Number(view.getBigInt64(pos)); pos += 8; break;
      case 6: { const len = view.getUint16(pos); pos += 2; headers[name] = buf.slice(pos, pos + len); pos += len; break; }
      case 7: { const len = view.getUint16(pos); pos += 2; headers[name] = dec.decode(buf.subarray(pos, pos + len)); pos += len; break; }
      case 8: headers[name] = Number(view.getBigInt64(pos)); pos += 8; break;
      case 9: headers[name] = Buffer.from(buf.subarray(pos, pos + 16)).toString('hex'); pos += 16; break;
      default: throw new ProviderError('unknown', `event stream: unknown header type ${type}`);
    }
  }
  const payload = buf.slice(end, total - 4);
  return { message: { headers, payload }, length: total };
}

export async function* eventStreamMessages(body: ReadableStream<Uint8Array>): AsyncGenerator<EventStreamMessage> {
  const reader = body.getReader();
  let buf = new Uint8Array(0);
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (value) {
        const next = new Uint8Array(buf.length + value.length);
        next.set(buf); next.set(value, buf.length);
        buf = next;
      }
      let frame: ReturnType<typeof decodeEventStreamFrame>;
      while ((frame = decodeEventStreamFrame(buf))) {
        yield frame.message;
        buf = buf.slice(frame.length);
      }
      if (done) break;
    }
  } finally {
    reader.releaseLock();
  }
}

// ---- mapping helpers ----

function safeJson(bytes: Uint8Array): unknown {
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { return undefined; }
}

/** Map Bedrock exception names (x-amzn-ErrorType header or stream :exception-type) to our kinds. */
export function kindForException(name: string, message?: string, fallback?: ProviderError['kind']): ProviderError['kind'] {
  const n = name.toLowerCase();
  if (n.includes('throttling') || n.includes('toomanyrequests')) return 'rate_limited';
  if (n.includes('serviceunavailable') || n.includes('modelnotready') || n.includes('internalserver') || n.includes('modeltimeout')) return 'overloaded';
  if (n.includes('accessdenied') || n.includes('unrecognizedclient') || n.includes('invalidsignature') || n.includes('expiredtoken')) return 'auth';
  if (n.includes('resourcenotfound')) return 'not_found';
  if (n.includes('validation')) return message && /too long|input length|context|tokens/i.test(message) ? 'context_too_long' : 'invalid_request';
  return fallback ?? kindForStatus(0);
}

/** Prefix for a system message that comes after the conversation started, sent as user text when caching. */
export const TURN_CONTEXT_PREFIX = '(Context for this turn, from the system, not from the customer.)';

/** `cache`: only the leading system messages form `system` (the stable, cached prefix); a later system message (this turn's
 *  changing context) is sent as user text where it appears. Without it every system message joins `system`, as before. */
function toWireMessages(messages: Message[], cache = false): { system: Array<{ text: string }>; wire: WireMessage[] } {
  const system: Array<{ text: string }> = [];
  const wire: WireMessage[] = [];
  const push = (role: 'user' | 'assistant', blocks: WireBlock[]) => {
    const last = wire[wire.length - 1];
    if (last && last.role === role) last.content.push(...blocks); // Converse requires alternating roles
    else wire.push({ role, content: blocks });
  };
  for (const m of messages) {
    switch (m.role) {
      case 'system':
        if (cache && wire.length) push('user', [{ text: `${TURN_CONTEXT_PREFIX}\n\n${m.content}` }]);
        else system.push({ text: m.content });
        break;
      case 'user': push('user', typeof m.content === 'string' ? [{ text: m.content }] : m.content.map(toUserBlock)); break;
      case 'assistant': {
        const blocks: WireBlock[] = [];
        if (m.content) blocks.push({ text: m.content });
        for (const tc of m.toolCalls ?? []) blocks.push({ toolUse: { toolUseId: tc.id, name: tc.name, input: tc.arguments } });
        if (!blocks.length) blocks.push({ text: '.' });
        push('assistant', blocks);
        break;
      }
      case 'tool': push('user', [{ toolResult: { toolUseId: m.toolCallId, content: [{ text: m.content }] } }]); break;
    }
  }
  if (!wire.length || wire[0].role !== 'user') wire.unshift({ role: 'user', content: [{ text: 'Begin.' }] });
  for (const w of wire) for (const b of w.content) if ('text' in b && !b.text) b.text = '.';
  return { system, wire };
}

/** Converse document names allow letters, digits, single spaces, hyphens, parentheses and square brackets only. */
export function converseDocName(name: string | undefined): string {
  const base = (name ?? 'document').replace(/\.[A-Za-z0-9]{1,8}$/, '');
  return base.replace(/[^A-Za-z0-9\s\-()[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'document';
}

function toUserBlock(p: ContentPart): WireBlock {
  if (p.type === 'text') return { text: p.text };
  if (p.type === 'document') return { document: { format: 'pdf', name: converseDocName(p.name), source: { bytes: p.data } } };
  const m = /^data:([^;,]+)?(?:;[^,]*)?,(.*)$/s.exec(p.url);
  if (m) {
    const mime = p.mediaType ?? m[1] ?? 'image/png';
    return { image: { format: mime.split('/')[1]?.replace('jpg', 'jpeg') || 'png', source: { bytes: m[2] } } };
  }
  // Converse takes bytes only; a remote URL is passed along as text so the model at least sees it.
  return { text: `[image: ${p.url}]` };
}

function toWireTool(t: ToolDefinition) {
  const json = t.parameters && Object.keys(t.parameters).length ? t.parameters : { type: 'object', properties: {} };
  return { toolSpec: { name: t.name, description: t.description || t.name, inputSchema: { json } } };
}

function toToolCall(tu: { toolUseId?: string; name?: string; input?: unknown }, i: number): ToolCall {
  const input = tu.input && typeof tu.input === 'object' && !Array.isArray(tu.input) ? (tu.input as Record<string, unknown>) : {};
  return { id: tu.toolUseId || `call_${i}`, name: tu.name ?? '', arguments: input };
}

export function mapBedrockStopReason(reason: string | null | undefined, hasToolCalls: boolean): FinishReason {
  switch (reason) {
    case 'end_turn':
    case 'stop_sequence': return hasToolCalls ? 'tool_calls' : 'stop';
    case 'tool_use': return 'tool_calls';
    case 'max_tokens': return 'length';
    case 'guardrail_intervened':
    case 'content_filtered': return 'content_filter';
    case null:
    case undefined: return hasToolCalls ? 'tool_calls' : 'stop';
    default: return 'other';
  }
}

/** Converse's inputTokens excludes cache reads and writes (as on Anthropic), so promptTokens adds them back: all input. */
function mapUsage(u: WireUsage | null | undefined): Usage | undefined {
  if (!u) return undefined;
  const read = u.cacheReadInputTokens ?? 0;
  const write = u.cacheWriteInputTokens ?? 0;
  const promptTokens = (u.inputTokens ?? 0) + read + write;
  const completionTokens = u.outputTokens ?? 0;
  const out: Usage = { promptTokens, completionTokens, totalTokens: Math.max(u.totalTokens ?? 0, promptTokens + completionTokens) };
  if (typeof u.cacheReadInputTokens === 'number') out.cachedTokens = u.cacheReadInputTokens;
  if (typeof u.cacheWriteInputTokens === 'number') out.cacheWriteTokens = u.cacheWriteInputTokens;
  return out;
}

function jsonFallbackInstruction(name: string, schema: Record<string, unknown>): string {
  return `Respond with only a JSON object (no prose, no code fences) named "${name}" that matches this JSON schema:\n${JSON.stringify(schema)}`;
}
