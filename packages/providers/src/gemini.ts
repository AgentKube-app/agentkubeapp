// Google Gemini API (generateContent) protocol adapter. Also works against Vertex AI with a bearer token.
import type { ProviderConfig } from '@agentkubeapp/spec';
import { errorFromResponse, keyRejected, networkError, withRetry, type RetryOptions, fetchWithTimeout } from './errors.js';
import { sseEvents } from './openai-chat.js';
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

export interface GeminiAdapterOptions {
  retry?: RetryOptions;
  /** Override fetch (defaults to globalThis.fetch, looked up per call so test stubs work). */
  fetch?: typeof fetch;
  /** Abort a single request after this many ms (default 180s, env AGENTKUBEAPP_MODEL_TIMEOUT_MS). */
  timeoutMs?: number;
}

export const GEMINI_DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
export const GEMINI_FALLBACK_MODELS = ['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-pro'];

// ---- wire shapes (only the fields we read/write) ----

type WirePart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } }
  | { fileData: { fileUri: string; mimeType?: string } }
  | { functionCall: { name: string; args?: Record<string, unknown> }; thoughtSignature?: string }
  | { functionResponse: { name: string; response: Record<string, unknown> } };

interface WireContent { role: 'user' | 'model'; parts: WirePart[] }

interface WireUsage { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number; cachedContentTokenCount?: number }

interface WireResponse {
  candidates?: Array<{ content?: { role?: string; parts?: WirePart[] }; finishReason?: string }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: WireUsage;
}

interface WireModelList {
  models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
  nextPageToken?: string;
}

const MODEL_INCLUDE_RE = /^gemini-(2\.5|[3-9]|\d{2,})/;
const MODEL_EXCLUDE_RE = /embedding|tts|image|audio|live/;
const UNSUPPORTED_SCHEMA_KEYS = new Set(['$schema', 'additionalProperties', 'title', 'default', 'examples']);

export const GEMINI_DEFAULT_EMBEDDING_DIMENSIONS = 768;
export const GEMINI_DEFAULT_EMBEDDING_MODEL = 'gemini-embedding-001';

export class GeminiAdapter implements ProviderAdapter {
  readonly id: string;
  private readonly config: ProviderConfig;
  private readonly retry: RetryOptions;
  private readonly fetchImpl?: typeof fetch;
  private readonly timeoutMs?: number;
  private lastModel?: string;

  constructor(id: string, config: ProviderConfig, opts: GeminiAdapterOptions = {}) {
    this.id = id;
    this.config = config;
    this.retry = opts.retry ?? {};
    this.fetchImpl = opts.fetch;
    this.timeoutMs = opts.timeoutMs;
  }

  // ---- public API ----

  async complete(req: CompletionRequest, signal?: AbortSignal): Promise<CompletionResponse> {
    const body = this.buildBody(req);
    this.lastModel = req.model;
    const data = await withRetry(async () => {
      const res = await this.post(`/models/${encodeURIComponent(req.model)}:generateContent`, body, signal, req.timeoutMs);
      return (await res.json()) as WireResponse;
    }, { ...this.retry, signal });

    const candidate = data.candidates?.[0];
    if (!candidate) {
      const blocked = Boolean(data.promptFeedback?.blockReason);
      return { text: '', toolCalls: [], finishReason: blocked ? 'content_filter' : 'other', usage: mapUsage(data.usageMetadata), raw: data };
    }
    const { text, toolCalls } = collectParts(candidate.content?.parts ?? [], 0);
    return {
      text,
      toolCalls,
      finishReason: mapGeminiFinishReason(candidate.finishReason, toolCalls.length > 0),
      usage: mapUsage(data.usageMetadata),
      raw: data,
    };
  }

  async *stream(req: CompletionRequest, signal?: AbortSignal): AsyncIterable<StreamDelta> {
    if (this.config.capabilities?.streaming === false) throw new ProviderError('invalid_request', `${this.id}: provider does not support streaming`);
    const body = this.buildBody(req);
    this.lastModel = req.model;
    // Only the connection is retried; once bytes flow we hand the stream to the caller.
    const res = await withRetry(
      () => this.post(`/models/${encodeURIComponent(req.model)}:streamGenerateContent?alt=sse`, body, signal, req.timeoutMs),
      { ...this.retry, signal },
    );
    if (!res.body) throw new ProviderError('unknown', `${this.id}: streaming response has no body`);

    let finishReason: FinishReason | undefined;
    let usage: Usage | undefined;
    let callIndex = 0;
    let sawToolCalls = false;

    try {
      for await (const event of sseEvents(res.body)) {
        let chunk: WireResponse;
        try { chunk = JSON.parse(event) as WireResponse; } catch { continue; }
        const errObj = (chunk as { error?: { message?: string; code?: number } }).error;
        if (errObj) throw new ProviderError('unknown', `${this.id}: ${errObj.message ?? 'stream error'}`, typeof errObj.code === 'number' ? errObj.code : undefined);

        if (chunk.usageMetadata) usage = mapUsage(chunk.usageMetadata);
        const candidate = chunk.candidates?.[0];
        if (!candidate) {
          if (chunk.promptFeedback?.blockReason) finishReason = 'content_filter';
          continue;
        }
        for (const part of candidate.content?.parts ?? []) {
          if ('text' in part && part.text) yield { type: 'text', delta: part.text };
          else if ('functionCall' in part) {
            sawToolCalls = true;
            yield { type: 'tool_call', call: toToolCall(part, callIndex++) };
          }
        }
        if (candidate.finishReason) finishReason = mapGeminiFinishReason(candidate.finishReason, sawToolCalls);
      }
    } catch (err) {
      throw networkError(err, this.id);
    }

    if (usage) yield { type: 'usage', usage };
    yield { type: 'stop', finishReason: finishReason ?? (sawToolCalls ? 'tool_calls' : 'stop') };
  }

  async listModels(): Promise<ModelInfo[]> {
    const caps = { tools: true, json_schema: true, streaming: true, vision: true };
    const fallback = (): ModelInfo[] => (this.config.models ?? GEMINI_FALLBACK_MODELS).map((id) => ({ id, capabilities: caps }));
    try {
      const ids: string[] = [];
      let pageToken: string | undefined;
      for (let page = 0; page < 3; page++) {
        const url = `${this.baseUrl()}/models?pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
        const res = await this.doFetch(url, { method: 'GET', headers: this.headers(false) });
        if (!res.ok) { const rejected = await keyRejected(res, this.id); if (rejected) throw rejected; return fallback(); }
        const data = (await res.json()) as WireModelList;
        for (const m of data.models ?? []) {
          if (typeof m?.name !== 'string') continue;
          const id = m.name.replace(/^models\//, '');
          if (!MODEL_INCLUDE_RE.test(id) || MODEL_EXCLUDE_RE.test(id)) continue;
          if (!(m.supportedGenerationMethods ?? []).includes('generateContent')) continue;
          ids.push(id);
        }
        pageToken = data.nextPageToken;
        if (!pageToken) break;
      }
      return ids.length ? ids.map((id) => ({ id, capabilities: caps })) : fallback();
    } catch (e) {
      if (e instanceof ProviderError && e.kind === 'auth') throw e; // a wrong key is not "connected"
      return fallback();
    }
  }

  /** POST /models/{model}:batchEmbedContents. Default model gemini-embedding-001. */
  async embed(texts: string[], model?: string): Promise<number[][]> {
    if (texts.length === 0) return [];
    const m = model ?? this.config.embedding_model ?? GEMINI_DEFAULT_EMBEDDING_MODEL;
    // gemini-embedding-001 returns 3072 dimensions by default; pgvector indexes stop at 2000. 768 is Google's recommended smaller size.
    const dims = this.config.embedding_dimensions ?? GEMINI_DEFAULT_EMBEDDING_DIMENSIONS;
    const body = { requests: texts.map((text) => ({ model: `models/${m}`, content: { parts: [{ text }] }, ...(dims ? { outputDimensionality: dims } : {}) })) };
    const data = await withRetry(async () => {
      const res = await this.post(`/models/${encodeURIComponent(m)}:batchEmbedContents`, body, undefined, this.timeoutMs);
      return (await res.json()) as { embeddings?: Array<{ values?: number[] }> };
    }, this.retry);
    const rows = data.embeddings ?? [];
    if (rows.length !== texts.length) throw new ProviderError('unknown', `${this.id}: embeddings returned ${rows.length} vectors for ${texts.length} texts`);
    return rows.map((r) => r.values ?? []);
  }

  async countTokens(messages: Message[]): Promise<{ count: number; estimated: boolean }> {
    if (this.lastModel) {
      try {
        const { contents, systemInstruction } = toWireContents(messages);
        const body: Record<string, unknown> = { contents };
        if (systemInstruction) body.systemInstruction = systemInstruction;
        const res = await this.doFetch(`${this.baseUrl()}/models/${encodeURIComponent(this.lastModel)}:countTokens`, {
          method: 'POST', headers: this.headers(), body: JSON.stringify(body),
        });
        if (res.ok) {
          const data = (await res.json()) as { totalTokens?: number };
          if (typeof data.totalTokens === 'number') return { count: data.totalTokens, estimated: false };
        }
      } catch { /* fall through to the estimate */ }
    }
    return { count: estimateTokens(messages), estimated: true };
  }

  // ---- request building (exposed for tests) ----

  buildBody(req: CompletionRequest): Record<string, unknown> {
    const { contents, systemInstruction } = toWireContents(req.messages, req.cache === true);
    const body: Record<string, unknown> = { contents };
    if (systemInstruction) body.systemInstruction = systemInstruction;

    if (req.tools?.length) {
      if (this.config.capabilities?.tools === false) throw new ProviderError('invalid_request', `${this.id}: provider does not support tools`);
      body.tools = [{ functionDeclarations: req.tools.map(toFunctionDeclaration) }];
      if (req.toolChoice && req.toolChoice !== 'auto') body.toolConfig = { functionCallingConfig: { mode: 'ANY', ...(typeof req.toolChoice === 'object' ? { allowedFunctionNames: [req.toolChoice.name] } : {}) } };
    }

    const generationConfig: Record<string, unknown> = {};
    if (req.temperature !== undefined) generationConfig.temperature = req.temperature;
    if (req.maxTokens !== undefined) generationConfig.maxOutputTokens = req.maxTokens;
    if (req.responseFormat?.type === 'json_schema') {
      const { name, schema } = req.responseFormat;
      if (this.config.capabilities?.json_schema === false) {
        contents.push({ role: 'user', parts: [{ text: jsonFallbackInstruction(name, schema) }] });
      } else {
        generationConfig.responseMimeType = 'application/json';
        generationConfig.responseSchema = stripSchema(schema);
      }
    }
    if (Object.keys(generationConfig).length) body.generationConfig = generationConfig;

    if (req.extra) Object.assign(body, req.extra);
    return body;
  }

  headers(json = true): Record<string, string> {
    const h: Record<string, string> = { ...(this.config.headers ?? {}) };
    if (json) h['Content-Type'] = 'application/json';
    const key = this.config.api_key;
    if (key) {
      if (this.config.auth?.type === 'bearer') h.Authorization = `Bearer ${key}`;
      else h[this.config.auth?.name ?? 'x-goog-api-key'] = key;
    }
    return h;
  }

  // ---- internals ----

  private baseUrl(): string { return (this.config.base_url || GEMINI_DEFAULT_BASE_URL).replace(/\/+$/, ''); }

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

/** Prefix for a system message that comes after the conversation started, sent as user text when caching. */
export const TURN_CONTEXT_PREFIX = '(Context for this turn, from the system, not from the customer.)';

/** `cache`: only the leading system messages form systemInstruction (the stable prefix Gemini's implicit cache needs); a later
 *  system message (this turn's changing context) is sent as user text where it appears. Without it every system message is
 *  merged into systemInstruction, as before. */
function toWireContents(messages: Message[], cache = false): { contents: WireContent[]; systemInstruction?: { parts: Array<{ text: string }> } } {
  const system: string[] = [];
  const contents: WireContent[] = [];
  const callNames = new Map<string, string>(); // toolCallId → function name, from prior assistant turns

  for (const m of messages) {
    switch (m.role) {
      case 'system': {
        if (!cache || contents.length === 0) { system.push(m.content); break; }
        const part: WirePart = { text: `${TURN_CONTEXT_PREFIX}\n\n${m.content}` };
        // Join a plain user turn; function responses keep their own turn.
        const last = contents[contents.length - 1];
        if (last.role === 'user' && !last.parts.some((p) => 'functionResponse' in p)) last.parts.push(part);
        else contents.push({ role: 'user', parts: [part] });
        break;
      }
      case 'user':
        contents.push({ role: 'user', parts: typeof m.content === 'string' ? [{ text: m.content }] : m.content.map(toUserPart) });
        break;
      case 'assistant': {
        const parts: WirePart[] = [];
        if (m.content) parts.push({ text: m.content });
        for (const tc of m.toolCalls ?? []) {
          callNames.set(tc.id, tc.name);
          const sig = tc.providerMeta?.thoughtSignature;
          parts.push({ functionCall: { name: tc.name, args: tc.arguments }, ...(typeof sig === 'string' ? { thoughtSignature: sig } : {}) });
        }
        if (!parts.length) parts.push({ text: '' });
        contents.push({ role: 'model', parts });
        break;
      }
      case 'tool': {
        const name = callNames.get(m.toolCallId) ?? m.toolCallId;
        const part: WirePart = { functionResponse: { name, response: { content: m.content } } };
        // Gemini wants consecutive function responses grouped in one user turn.
        const last = contents[contents.length - 1];
        if (last && last.role === 'user' && last.parts.every((p) => 'functionResponse' in p)) last.parts.push(part);
        else contents.push({ role: 'user', parts: [part] });
        break;
      }
    }
  }
  // Gemini requires at least one content and rejects requests that end with a model turn.
  if (contents.length === 0 || contents[contents.length - 1].role === 'model') {
    contents.push({ role: 'user', parts: [{ text: 'Continue.' }] });
  }
  return { contents, systemInstruction: system.length ? { parts: [{ text: system.join('\n\n') }] } : undefined };
}

function toUserPart(p: ContentPart): WirePart {
  if (p.type === 'text') return { text: p.text };
  if (p.type === 'document') return { inlineData: { mimeType: p.mediaType, data: p.data } };
  const m = /^data:([^;,]+)?(?:;[^,]*)?,(.*)$/s.exec(p.url);
  if (m) return { inlineData: { mimeType: p.mediaType ?? m[1] ?? 'application/octet-stream', data: m[2] } };
  return { fileData: { fileUri: p.url, ...(p.mediaType ? { mimeType: p.mediaType } : {}) } };
}

function toFunctionDeclaration(t: ToolDefinition) {
  const decl: Record<string, unknown> = { name: t.name, description: t.description };
  if (t.parameters && Object.keys(t.parameters).length) decl.parameters = stripSchema(t.parameters);
  return decl;
}

/** Remove JSON-schema keys the Gemini responseSchema / parameters grammar rejects, recursively, and pin the TOP-LEVEL
 *  `propertyOrdering` to the schema's declared key order. Gemini otherwise orders alphabetically; a thinking model that writes
 *  the prose field first reasons inside string values and drops later keys (measured 1/4 → 4/4 on Gemini 3.8 Flash with the
 *  facts first). Nested objects keep Gemini's default order: pinning them made the model garble the values again. */
export function stripSchema(schema: unknown, depth = 0): unknown {
  if (Array.isArray(schema)) return schema.map((x) => stripSchema(x, depth + 1));
  if (!schema || typeof schema !== 'object') return schema;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
    if (UNSUPPORTED_SCHEMA_KEYS.has(k)) continue;
    if (k === 'properties' && v && typeof v === 'object' && !Array.isArray(v)) {
      const props: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) props[pk] = stripSchema(pv, depth + 1);
      out[k] = props;
      if (depth === 0 && !('propertyOrdering' in (schema as Record<string, unknown>)) && Object.keys(props).length > 1) out.propertyOrdering = Object.keys(props);
    } else if (k === 'required' || k === 'enum' || k === 'propertyOrdering') {
      out[k] = v;
    } else {
      out[k] = stripSchema(v, depth + 1);
    }
  }
  return out;
}

function collectParts(parts: WirePart[], startIndex: number): { text: string; toolCalls: ToolCall[] } {
  let text = '';
  const toolCalls: ToolCall[] = [];
  for (const part of parts) {
    if ('text' in part) text += part.text ?? '';
    else if ('functionCall' in part) toolCalls.push(toToolCall(part, startIndex + toolCalls.length));
  }
  return { text, toolCalls };
}

function toToolCall(part: { functionCall: { name: string; args?: Record<string, unknown> }; thoughtSignature?: string }, i: number): ToolCall {
  const fc = part.functionCall;
  const args = fc.args && typeof fc.args === 'object' && !Array.isArray(fc.args) ? fc.args : {};
  const call: ToolCall = { id: `call_${i}`, name: fc.name ?? '', arguments: args };
  // Thinking models sign each function call; the signature must come back with the call on the next request.
  if (part.thoughtSignature) call.providerMeta = { thoughtSignature: part.thoughtSignature };
  return call;
}

export function mapGeminiFinishReason(reason: string | null | undefined, hasToolCalls: boolean): FinishReason {
  switch (reason) {
    case 'STOP': return hasToolCalls ? 'tool_calls' : 'stop';
    case 'MAX_TOKENS': return 'length';
    case 'SAFETY':
    case 'RECITATION':
    case 'BLOCKLIST':
    case 'PROHIBITED_CONTENT': return 'content_filter';
    case null:
    case undefined: return hasToolCalls ? 'tool_calls' : 'stop';
    default: return 'other';
  }
}

/** Gemini's promptTokenCount already includes cachedContentTokenCount, so promptTokens is all input. */
function mapUsage(u: WireUsage | null | undefined): Usage | undefined {
  if (!u) return undefined;
  const promptTokens = u.promptTokenCount ?? 0;
  const completionTokens = u.candidatesTokenCount ?? 0;
  const out: Usage = { promptTokens, completionTokens, totalTokens: u.totalTokenCount ?? promptTokens + completionTokens };
  if (typeof u.cachedContentTokenCount === 'number') out.cachedTokens = u.cachedContentTokenCount;
  return out;
}

function estimateTokens(messages: Message[]): number {
  let chars = 0;
  for (const m of messages) {
    if (typeof m.content === 'string') chars += m.content.length;
    else for (const p of m.content) chars += p.type === 'text' ? p.text.length : 1000; // rough image cost
    if (m.role === 'assistant' && m.toolCalls) for (const tc of m.toolCalls) chars += tc.name.length + JSON.stringify(tc.arguments).length;
    chars += 8; // per-message overhead
  }
  return Math.ceil(chars / 4);
}

function jsonFallbackInstruction(name: string, schema: Record<string, unknown>): string {
  return `Respond with only a JSON object (no prose, no code fences) named "${name}" that matches this JSON schema:\n${JSON.stringify(schema)}`;
}
