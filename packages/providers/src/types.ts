// Canonical model request/response shared by every protocol adapter. The engine never sees a provider shape.

export type Role = 'system' | 'user' | 'assistant' | 'tool';

export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; url: string; mediaType?: string }
  /** A PDF the person shared (files in chat, hosted). Anthropic, Bedrock and Gemini read it natively; other adapters send a
   *  note that the model cannot read PDFs. `data` is base64. */
  | { type: 'document'; mediaType: 'application/pdf'; data: string; name?: string };

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>; // JSON schema
  /** The tool must be called one call per model reply (TOOL.md `sequential: true`). */
  sequential?: boolean;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  /** Provider-specific data that must be echoed back when the call is replayed (e.g. Gemini thoughtSignature). */
  providerMeta?: Record<string, unknown>;
}

export type Message =
  /** `inline`: a system message after the conversation started, kept where it is instead of joining the system prompt:
   *  'system' as a mid-conversation system message (Anthropic, after a user turn; else as user text), 'text' as user text.
   *  The caller sets it (prompt caching keeps the changing part after the cached part); without it, as before. */
  | { role: 'system'; content: string; inline?: 'text' | 'system' }
  | { role: 'user'; content: string | ContentPart[] }
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[] }
  | { role: 'tool'; toolCallId: string; content: string };

export interface CompletionRequest {
  model: string;                       // provider-specific model id (without the provider prefix)
  messages: Message[];
  tools?: ToolDefinition[];
  /** Force a tool: the model must call this tool ('required': any of them). Customer turns use it for the structured reply. */
  toolChoice?: 'auto' | 'required' | { name: string };
  /** false: ask for at most one tool call per reply (Anthropic: tool_choice.disable_parallel_tool_use; OpenAI-compatible:
   *  parallel_tool_calls). Adapters that cannot ask ignore it; the caller then runs only the first call. Unset: as before. */
  parallelToolCalls?: boolean;
  responseFormat?: { type: 'json_schema'; name: string; schema: Record<string, unknown> } | { type: 'text' };
  temperature?: number;
  maxTokens?: number;
  /** Per-request timeout; overrides the adapter's default (the builder uses 60 s, customer agents 180 s). */
  timeoutMs?: number;
  /** Harness v2: how hard the model should think (the conversation's Complexity). Anthropic maps it to effort and thinking;
   *  other adapters ignore it. */
  effort?: 'low' | 'standard' | 'high';
  /** Prompt-caching markers to write. The caller chooses them; adapters whose provider has no such marker ignore them. */
  cacheMarks?: CacheMarks;
  extra?: Record<string, unknown>;     // provider-specific passthrough (e.g. OpenRouter `models` fallback list)
}

/** Where a request asks the provider for prompt-cache breakpoints. The adapters only write these markers. */
export interface CacheMarks {
  /** A breakpoint after the system prompt (Anthropic: cache_control on the system block; Bedrock: a cachePoint after it). */
  system?: boolean;
  /** A breakpoint after the tools (Bedrock: a cachePoint after them). */
  tools?: boolean;
  /** Breakpoints on the last block of the wire message each of these messages went into (indexes into `messages`; Anthropic). */
  after?: number[];
  /** A breakpoint on the last block of the last message that is not a system message (Anthropic). */
  end?: boolean;
  /** A cache-routing key (OpenAI: `prompt_cache_key`, sent to api.openai.com only). */
  key?: string;
  /** The model takes a system message mid-conversation: a forced-tool instruction that has to be dropped goes there (Anthropic). */
  midSystem?: boolean;
}

export type FinishReason = 'stop' | 'length' | 'tool_calls' | 'content_filter' | 'other';

/** promptTokens is ALL input, cached or not; cachedTokens is the part read from the provider's cache; cacheWriteTokens the part
 *  written to it this call (Anthropic bills it at 1.25x). */
export interface Usage { promptTokens: number; completionTokens: number; totalTokens: number; cachedTokens?: number; cacheWriteTokens?: number }

export interface CompletionResponse {
  text: string;
  toolCalls: ToolCall[];
  finishReason: FinishReason;
  usage?: Usage;
  raw?: unknown;
}

export type StreamDelta =
  | { type: 'text'; delta: string }
  | { type: 'tool_call'; call: ToolCall }        // emitted once, complete, after buffering partial arguments
  | { type: 'usage'; usage: Usage }
  | { type: 'stop'; finishReason: FinishReason };

export type ProviderErrorKind = 'rate_limited' | 'overloaded' | 'invalid_request' | 'auth' | 'context_too_long' | 'not_found' | 'network' | 'unknown';

export class ProviderError extends Error {
  constructor(public kind: ProviderErrorKind, message: string, public status?: number, public retryAfterMs?: number) { super(message); }
}

export interface ModelInfo { id: string; capabilities?: { tools?: boolean; json_schema?: boolean; streaming?: boolean; vision?: boolean } }

export interface ProviderAdapter {
  readonly id: string;
  /** The wire protocol the adapter speaks (providers.yaml `protocol`); a wrapper passes it on. */
  readonly protocol?: import('@agentkubeapp/spec').ProviderConfig['protocol'];
  complete(req: CompletionRequest, signal?: AbortSignal): Promise<CompletionResponse>;
  stream(req: CompletionRequest, signal?: AbortSignal): AsyncIterable<StreamDelta>;
  /** The provider's model list; on failure, the configured models. `strict` (the live check, S2-59): a provider that cannot
   *  be reached at all throws instead, so it is not shown as connected. */
  listModels(o?: { strict?: boolean }): Promise<ModelInfo[]>;
  countTokens(messages: Message[]): Promise<{ count: number; estimated: boolean }>;
  /** Embed texts for knowledge retrieval, one vector per text in order. `model` overrides the provider's `embedding_model` or its default.
   *  Adapters whose protocol has no embeddings throw ProviderError('invalid_request', 'no embeddings'). */
  embed(texts: string[], model?: string): Promise<number[][]>;
}

// ---- model resolution (was in engine/turn.ts and api/server.ts; the gateway and the engine both use it) ---------------

export interface ProviderCapabilities { tools?: boolean; json_schema?: boolean; streaming?: boolean }

export interface ResolvedModel { adapter: ProviderAdapter; model: string; capabilities?: ProviderCapabilities }

export interface ModelResolver {
  /** `ctx.agent`: the agent asking, so a resolver can pick per agent (the hosted builder's judgment and routine models, ). */
  resolve(ref?: string, ctx?: { agent?: string }): ResolvedModel | null;
}

/** The providers a runtime has loaded (providers.yaml): the resolver plus the parsed file and the adapters by id. */
export interface ProviderRegistry extends ModelResolver {
  file?: import('@agentkubeapp/spec').ProvidersFile | null;
  adapters?: Map<string, ProviderAdapter>;
  /** The fetch the adapters were made with (hosted: it checks every address); absent: the usual one. */
  fetch?: typeof fetch;
}
