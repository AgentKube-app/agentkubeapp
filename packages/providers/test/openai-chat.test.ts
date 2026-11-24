import { afterEach, describe, expect, it } from 'vitest';
import { vi } from 'vitest';
import type { ProviderConfig } from '@agentkubeapp/spec';
import { OpenAIChatAdapter } from '../src/openai-chat.js';
import { ProviderError, type StreamDelta } from '../src/types.js';
import { errorResponse, fixture, jsonResponse, sseResponse, stubFetch, type ErrorFixture } from './helpers.js';

const noSleep = { sleep: async () => {} };

const openrouter: ProviderConfig = {
  protocol: 'openai-chat',
  base_url: 'https://openrouter.ai/api/v1/',
  api_key: 'sk-or-test',
  headers: { 'HTTP-Referer': 'http://localhost:4000', 'X-Title': 'AgentKubeApp' },
};

function adapter(cfg: ProviderConfig = openrouter) {
  return new OpenAIChatAdapter('openrouter', cfg, { retry: { ...noSleep, attempts: 3, baseMs: 1 } });
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('OpenAIChatAdapter.complete', () => {
  it('maps a text completion and sends the right request shape', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('completion-text.json'))]);
    const res = await adapter().complete({
      model: 'meta-llama/llama-3.3-70b-instruct:free',
      messages: [
        { role: 'system', content: 'Be brief.' },
        { role: 'user', content: 'What is AgentKubeApp?' },
      ],
      temperature: 0.2,
      maxTokens: 64,
      extra: { models: ['openai/gpt-4o-mini'] },
    });

    expect(res.text).toBe('AgentKubeApp is a plain-text spec for agents.');
    expect(res.toolCalls).toEqual([]);
    expect(res.finishReason).toBe('stop');
    expect(res.usage).toEqual({ promptTokens: 21, completionTokens: 11, totalTokens: 32, cachedTokens: 5 });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://openrouter.ai/api/v1/chat/completions');
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer sk-or-test');
    expect(headers['HTTP-Referer']).toBe('http://localhost:4000');
    expect(headers['X-Title']).toBe('AgentKubeApp');
    expect(headers['Content-Type']).toBe('application/json');
    expect(calls[0].body).toMatchObject({
      model: 'meta-llama/llama-3.3-70b-instruct:free',
      messages: [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'What is AgentKubeApp?' }],
      temperature: 0.2,
      max_tokens: 64,
      models: ['openai/gpt-4o-mini'],
    });
    expect(calls[0].body).not.toHaveProperty('stream');
  });

  it('parses a tool call and maps tools + prior tool messages to the wire shape', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('completion-tool-call.json'))]);
    const res = await adapter().complete({
      model: 'openai/gpt-4o-mini',
      messages: [
        { role: 'user', content: 'Where is order A-1001?' },
        { role: 'assistant', content: '', toolCalls: [{ id: 'call_prev', name: 'noop', arguments: { a: 1 } }] },
        { role: 'tool', toolCallId: 'call_prev', content: 'ok' },
      ],
      tools: [{ name: 'lookup_order', description: 'Look up an order', parameters: { type: 'object', properties: { order_id: { type: 'string' } } } }],
    });

    expect(res.text).toBe('');
    expect(res.finishReason).toBe('tool_calls');
    expect(res.toolCalls).toEqual([{ id: 'call_abc123', name: 'lookup_order', arguments: { order_id: 'A-1001', include_items: true } }]);

    const body = calls[0].body!;
    expect(body.tools).toEqual([{ type: 'function', function: { name: 'lookup_order', description: 'Look up an order', parameters: { type: 'object', properties: { order_id: { type: 'string' } } } } }]);
    expect(body.messages).toEqual([
      { role: 'user', content: 'Where is order A-1001?' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call_prev', type: 'function', function: { name: 'noop', arguments: '{"a":1}' } }] },
      { role: 'tool', tool_call_id: 'call_prev', content: 'ok' },
    ]);
  });

  it('uses response_format json_schema when the provider supports it', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('completion-text.json'))]);
    const schema = { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'] };
    await adapter().complete({ model: 'm', messages: [{ role: 'user', content: 'hi' }], responseFormat: { type: 'json_schema', name: 'answer', schema } });
    expect(calls[0].body!.response_format).toEqual({ type: 'json_schema', json_schema: { name: 'answer', schema, strict: false } });
    const msgs = calls[0].body!.messages as unknown[];
    expect(msgs).toHaveLength(1);
  });

  it('falls back to a system instruction when capabilities.json_schema is false', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('completion-text.json'))]);
    const schema = { type: 'object', properties: { answer: { type: 'string' } } };
    await adapter({ ...openrouter, capabilities: { json_schema: false } }).complete({
      model: 'm',
      messages: [{ role: 'user', content: 'hi' }],
      responseFormat: { type: 'json_schema', name: 'answer', schema },
    });
    const body = calls[0].body!;
    expect(body).not.toHaveProperty('response_format');
    const msgs = body.messages as Array<{ role: string; content: string }>;
    expect(msgs).toHaveLength(2);
    expect(msgs[1].role).toBe('system');
    expect(msgs[1].content).toMatch(/only a JSON object/i);
    expect(msgs[1].content).toContain(JSON.stringify(schema));
  });

  it('sends a custom auth header when auth.type is header', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('completion-text.json'))]);
    const azure: ProviderConfig = { protocol: 'openai-chat', base_url: 'https://acme.openai.azure.com/openai/v1', api_key: 'az-key', auth: { type: 'header', name: 'api-key' } };
    await new OpenAIChatAdapter('azure', azure).complete({ model: 'gpt-4o', messages: [{ role: 'user', content: 'hi' }] });
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers['api-key']).toBe('az-key');
    expect(headers).not.toHaveProperty('Authorization');
  });

  it('retries a 429 honoring Retry-After and then succeeds', async () => {
    const waits: number[] = [];
    const a = new OpenAIChatAdapter('openrouter', openrouter, { retry: { attempts: 3, baseMs: 500, sleep: async (ms) => { waits.push(ms); } } });
    const { calls } = stubFetch([errorResponse(fixture<ErrorFixture>('error-429.json')), jsonResponse(fixture('completion-text.json'))]);
    const res = await a.complete({ model: 'm', messages: [{ role: 'user', content: 'hi' }] });
    expect(res.text).toContain('AgentKubeApp');
    expect(calls).toHaveLength(2);
    expect(waits).toEqual([2000]); // Retry-After: 2 seconds beats the 500ms backoff
  });

  it('gives up after the configured attempts on persistent 429', async () => {
    const fx = fixture<ErrorFixture>('error-429.json');
    const { calls } = stubFetch([errorResponse(fx), errorResponse(fx), errorResponse(fx)]);
    const err = await adapter().complete({ model: 'm', messages: [{ role: 'user', content: 'hi' }] }).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).kind).toBe('rate_limited');
    expect((err as ProviderError).status).toBe(429);
    expect((err as ProviderError).retryAfterMs).toBe(2000);
    expect(calls).toHaveLength(3);
  });

  it('maps 401 to an auth error without retrying', async () => {
    const { calls } = stubFetch([errorResponse(fixture<ErrorFixture>('error-401.json'))]);
    const err = await adapter().complete({ model: 'm', messages: [{ role: 'user', content: 'hi' }] }).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).kind).toBe('auth');
    expect((err as ProviderError).status).toBe(401);
    expect((err as ProviderError).message).toContain('No auth credentials found');
    expect(calls).toHaveLength(1);
  });

  it('maps a 400 that mentions context length to context_too_long', async () => {
    stubFetch([errorResponse(fixture<ErrorFixture>('error-400-context.json'))]);
    const err = await adapter().complete({ model: 'm', messages: [{ role: 'user', content: 'hi' }] }).catch((e) => e);
    expect((err as ProviderError).kind).toBe('context_too_long');
  });

  it('maps a fetch rejection to a network error and retries it', async () => {
    const { calls } = stubFetch([new TypeError('fetch failed'), jsonResponse(fixture('completion-text.json'))]);
    const res = await adapter().complete({ model: 'm', messages: [{ role: 'user', content: 'hi' }] });
    expect(res.finishReason).toBe('stop');
    expect(calls).toHaveLength(2);
  });
});

describe('OpenAIChatAdapter.stream', () => {
  it('yields text deltas, a buffered tool call, usage, and stop', async () => {
    const { sse } = fixture<{ sse: string }>('stream-text-and-tool.json');
    const { calls } = stubFetch([sseResponse(sse)]);
    const deltas: StreamDelta[] = [];
    for await (const d of adapter().stream({ model: 'm', messages: [{ role: 'user', content: 'Where is order A-1001?' }], tools: [{ name: 'lookup_order', description: '', parameters: {} }] })) {
      deltas.push(d);
    }

    expect(calls[0].body).toMatchObject({ stream: true, stream_options: { include_usage: true } });
    expect(deltas).toEqual([
      { type: 'text', delta: 'Looking ' },
      { type: 'text', delta: 'that up.' },
      { type: 'tool_call', call: { id: 'call_xyz789', name: 'lookup_order', arguments: { order_id: 'A-1001', include_items: true } } },
      { type: 'usage', usage: { promptTokens: 40, completionTokens: 22, totalTokens: 62 } },
      { type: 'stop', finishReason: 'tool_calls' },
    ]);
  });

  it('handles CRLF line endings and a plain stop without usage', async () => {
    const sse = 'data: {"choices":[{"index":0,"delta":{"content":"Hi"},"finish_reason":null}]}\r\n\r\ndata: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\r\n\r\ndata: [DONE]\r\n\r\n';
    stubFetch([sseResponse(sse, 7)]);
    const deltas: StreamDelta[] = [];
    for await (const d of adapter().stream({ model: 'm', messages: [{ role: 'user', content: 'hi' }] })) deltas.push(d);
    expect(deltas).toEqual([{ type: 'text', delta: 'Hi' }, { type: 'stop', finishReason: 'stop' }]);
  });

  it('surfaces HTTP errors on the initial connection as ProviderError', async () => {
    stubFetch([errorResponse(fixture<ErrorFixture>('error-401.json'))]);
    const it = adapter().stream({ model: 'm', messages: [{ role: 'user', content: 'hi' }] })[Symbol.asyncIterator]();
    const err = await it.next().catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).kind).toBe('auth');
  });
});

describe('OpenAIChatAdapter.listModels / countTokens', () => {
  it('maps /models ids', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('models.json'))]);
    const models = await adapter().listModels();
    expect(calls[0].url).toBe('https://openrouter.ai/api/v1/models');
    expect(calls[0].init.method).toBe('GET');
    expect(models.map((m) => m.id)).toEqual(['meta-llama/llama-3.3-70b-instruct:free', 'openai/gpt-4o-mini', 'anthropic/claude-sonnet-4']);
  });

  it('falls back to config.models on 404', async () => {
    stubFetch([new Response('not found', { status: 404 })]);
    const models = await adapter({ ...openrouter, models: ['a', 'b'] }).listModels();
    expect(models).toEqual([{ id: 'a' }, { id: 'b' }]);
  });

  it('returns [] when /models fails and no config.models', async () => {
    stubFetch([new TypeError('fetch failed')]);
    expect(await adapter().listModels()).toEqual([]);
  });

  it('a rejected key fails the listing (auth) instead of falling back', async () => {
    stubFetch([new Response('{"error":{"message":"Incorrect API key provided"}}', { status: 401 })]);
    await expect(adapter({ ...openrouter, models: ['a'] }).listModels()).rejects.toBeInstanceOf(ProviderError);
  });

  it('estimates tokens at ~chars/4', async () => {
    const { count, estimated } = await adapter().countTokens([{ role: 'user', content: 'a'.repeat(400) }]);
    expect(estimated).toBe(true);
    expect(count).toBeGreaterThanOrEqual(100);
    expect(count).toBeLessThan(110);
  });
});

describe('OpenAIChatAdapter prompt caching (cost plan item 1)', () => {
  const openai: ProviderConfig = { protocol: 'openai-chat', base_url: 'https://api.openai.com/v1', api_key: 'sk-test' };
  const msgs = (ctx: string) => [
    { role: 'system' as const, content: 'Stable prompt.' },
    { role: 'user' as const, content: 'Hi' },
    { role: 'system' as const, content: ctx },
  ];

  it('sends a prompt_cache_key hashed from the first system message, to OpenAI only, and keeps message order', () => {
    const a = adapter(openai);
    const b1 = a.buildBody({ model: 'gpt-5', messages: msgs('turn 1'), cache: true }, false);
    const b2 = a.buildBody({ model: 'gpt-5', messages: msgs('turn 2'), cache: true }, false);
    expect(b1.prompt_cache_key).toMatch(/^ak-[0-9a-f]{32}$/);
    expect(b2.prompt_cache_key).toBe(b1.prompt_cache_key);
    expect(b1.messages).toEqual([{ role: 'system', content: 'Stable prompt.' }, { role: 'user', content: 'Hi' }, { role: 'system', content: 'turn 1' }]);
    const other = a.buildBody({ model: 'gpt-5', messages: [{ role: 'system', content: 'Other prompt.' }, { role: 'user', content: 'Hi' }], cache: true }, false);
    expect(other.prompt_cache_key).not.toBe(b1.prompt_cache_key);
  });

  it('sends no key without cache, nor to other OpenAI-compatible endpoints', () => {
    expect(adapter(openai).buildBody({ model: 'gpt-5', messages: msgs('x') }, false)).not.toHaveProperty('prompt_cache_key');
    expect(adapter().buildBody({ model: 'm', messages: msgs('x'), cache: true }, false)).not.toHaveProperty('prompt_cache_key');
  });

  it('maps usage: promptTokens is all input (cached included), cachedTokens from prompt_tokens_details', async () => {
    stubFetch([jsonResponse({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 2000, completion_tokens: 10, total_tokens: 2010, prompt_tokens_details: { cached_tokens: 1536 } } })]);
    const res = await adapter(openai).complete({ model: 'gpt-5', messages: msgs('x'), cache: true });
    expect(res.usage).toEqual({ promptTokens: 2000, completionTokens: 10, totalTokens: 2010, cachedTokens: 1536 });
  });
});
