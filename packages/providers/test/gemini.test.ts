import { afterEach, describe, expect, it } from 'vitest';
import { vi } from 'vitest';
import type { ProviderConfig } from '@agentkubeapp/spec';
import { GeminiAdapter, stripSchema } from '../src/gemini.js';
import { createAdapter } from '../src/registry.js';
import { ProviderError, type StreamDelta } from '../src/types.js';
import { errorResponse, fixture, jsonResponse, sseResponse, stubFetch, type ErrorFixture } from './helpers.js';

const noSleep = { sleep: async () => {} };

const gemini: ProviderConfig = {
  protocol: 'gemini',
  base_url: 'https://generativelanguage.googleapis.com/v1beta/',
  api_key: 'AIza-test',
  headers: { 'X-Title': 'AgentKubeApp' },
};

function adapter(cfg: ProviderConfig = gemini) {
  return new GeminiAdapter('gemini', cfg, { retry: { ...noSleep, attempts: 3, baseMs: 1 } });
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('GeminiAdapter.complete', () => {
  it('keeps a functionCall thoughtSignature and echoes it when the call is replayed', async () => {
    const first = { candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'lookup_order', args: {} }, thoughtSignature: 'sig-abc' }] }, finishReason: 'STOP' }] };
    const { calls } = stubFetch([jsonResponse(first), jsonResponse(fixture('gemini-completion-text.json'))]);
    const a = adapter();
    const res = await a.complete({ model: 'gemini-3.8-flash', messages: [{ role: 'user', content: 'go' }], tools: [{ name: 'lookup_order', description: 'd', parameters: { type: 'object', properties: {} } }] });
    expect(res.toolCalls[0].providerMeta).toEqual({ thoughtSignature: 'sig-abc' });
    await a.complete({ model: 'gemini-3.8-flash', messages: [
      { role: 'user', content: 'go' },
      { role: 'assistant', content: '', toolCalls: res.toolCalls },
      { role: 'tool', toolCallId: res.toolCalls[0].id, content: '{"ok":true}' },
    ], tools: [{ name: 'lookup_order', description: 'd', parameters: { type: 'object', properties: {} } }] });
    const body = calls[1].body as { contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> };
    const modelTurn = body.contents.find((c) => c.role === 'model')!;
    expect(modelTurn.parts[0]).toMatchObject({ functionCall: { name: 'lookup_order' }, thoughtSignature: 'sig-abc' });
  });

  it('closes a history that ends with a model turn with a user turn, since Gemini rejects model-last requests', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('gemini-completion-text.json'))]);
    await adapter().complete({
      model: 'gemini-2.5-flash-lite',
      messages: [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello.' }],
    });
    const body = calls[0].body as { contents: Array<{ role: string; parts: Array<{ text?: string }> }> };
    expect(body.contents.at(-1)?.role).toBe('user');
    expect(body.contents.at(-1)?.parts[0]?.text).toBe('Continue.');
  });

  it('maps a text completion and sends the generateContent request shape', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('gemini-completion-text.json'))]);
    const res = await adapter().complete({
      model: 'gemini-2.5-flash-lite',
      messages: [
        { role: 'system', content: 'Be brief.' },
        { role: 'system', content: 'Answer in English.' },
        { role: 'user', content: 'What is AgentKubeApp?' },
        { role: 'assistant', content: 'A spec.' },
        { role: 'user', content: 'Say more.' },
      ],
      temperature: 0.2,
      maxTokens: 64,
      extra: { safetySettings: [{ category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' }] },
    });

    expect(res.text).toBe('AgentKubeApp is a plain-text spec for agents.');
    expect(res.toolCalls).toEqual([]);
    expect(res.finishReason).toBe('stop');
    expect(res.usage).toEqual({ promptTokens: 21, completionTokens: 11, totalTokens: 32, cachedTokens: 5 });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent');
    expect(calls[0].init.method).toBe('POST');
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers['x-goog-api-key']).toBe('AIza-test');
    expect(headers).not.toHaveProperty('Authorization');
    expect(headers['X-Title']).toBe('AgentKubeApp');
    expect(headers['Content-Type']).toBe('application/json');
    expect(calls[0].body).toEqual({
      systemInstruction: { parts: [{ text: 'Be brief.\n\nAnswer in English.' }] },
      contents: [
        { role: 'user', parts: [{ text: 'What is AgentKubeApp?' }] },
        { role: 'model', parts: [{ text: 'A spec.' }] },
        { role: 'user', parts: [{ text: 'Say more.' }] },
      ],
      generationConfig: { temperature: 0.2, maxOutputTokens: 64 },
      safetySettings: [{ category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' }],
    });
    expect(calls[0].body).not.toHaveProperty('model');
  });

  it('parses a functionCall and maps a follow-up tool result to functionResponse with the right name', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('gemini-completion-tool-call.json')), jsonResponse(fixture('gemini-completion-text.json'))]);
    const tools = [{ name: 'lookup_order', description: 'Look up an order', parameters: { type: 'object', properties: { order_id: { type: 'string' } }, additionalProperties: false } }];
    const a = adapter();

    const first = await a.complete({ model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'Where is order A-1001?' }], tools });
    expect(first.text).toBe('');
    expect(first.finishReason).toBe('tool_calls');
    expect(first.toolCalls).toEqual([{ id: 'call_0', name: 'lookup_order', arguments: { order_id: 'A-1001', include_items: true } }]);
    expect(calls[0].body!.tools).toEqual([{ functionDeclarations: [{ name: 'lookup_order', description: 'Look up an order', parameters: { type: 'object', properties: { order_id: { type: 'string' } } } }] }]);

    // Follow-up: feed the tool result back; the functionResponse must carry the call's name, not its id.
    await a.complete({
      model: 'gemini-2.5-flash',
      messages: [
        { role: 'user', content: 'Where is order A-1001?' },
        { role: 'assistant', content: '', toolCalls: first.toolCalls },
        { role: 'tool', toolCallId: 'call_0', content: '{"status":"shipped"}' },
      ],
      tools,
    });
    expect(calls[1].body!.contents).toEqual([
      { role: 'user', parts: [{ text: 'Where is order A-1001?' }] },
      { role: 'model', parts: [{ functionCall: { name: 'lookup_order', args: { order_id: 'A-1001', include_items: true } } }] },
      { role: 'user', parts: [{ functionResponse: { name: 'lookup_order', response: { content: '{"status":"shipped"}' } } }] },
    ]);
  });

  it('maps json_schema to responseMimeType + responseSchema with unsupported keys stripped', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('gemini-completion-text.json'))]);
    const schema = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'Answer',
      type: 'object',
      additionalProperties: false,
      properties: {
        answer: { type: 'string', description: 'The answer', default: '', examples: ['x'] },
        tags: { type: 'array', items: { type: 'string', enum: ['a', 'b'], title: 'Tag' } },
        score: { type: 'number', nullable: true },
      },
      required: ['answer'],
    };
    await adapter().complete({ model: 'm', messages: [{ role: 'user', content: 'hi' }], responseFormat: { type: 'json_schema', name: 'answer', schema } });
    expect(calls[0].body!.generationConfig).toEqual({
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'object',
        properties: {
          answer: { type: 'string', description: 'The answer' },
          tags: { type: 'array', items: { type: 'string', enum: ['a', 'b'] } },
          score: { type: 'number', nullable: true },
        },
        required: ['answer'],
        propertyOrdering: ['answer', 'tags', 'score'],
      },
    });
    expect(stripSchema({ properties: { default: { type: 'string' } } })).toEqual({ properties: { default: { type: 'string' } } }); // property *named* default survives; one key gets no ordering
    // The schema's declared key order becomes propertyOrdering, nested objects included; an explicit one is kept.
    const nested = stripSchema({ type: 'object', properties: { captured: { type: 'object', properties: { name: { type: 'string' }, invoice_number: { type: 'string' } } }, routing: { type: 'integer' }, text: { type: 'string' } } }) as { propertyOrdering: string[]; properties: { captured: Record<string, unknown> } };
    expect(nested.propertyOrdering).toEqual(['captured', 'routing', 'text']);
    expect(nested.properties.captured).not.toHaveProperty('propertyOrdering'); // nested order is left to Gemini on purpose
    expect(stripSchema({ type: 'object', properties: { a: {}, b: {} }, propertyOrdering: ['b', 'a'] })).toMatchObject({ propertyOrdering: ['b', 'a'] });
  });

  it('maps image parts: data URLs to inlineData, other URLs to fileData', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('gemini-completion-text.json'))]);
    await adapter().complete({
      model: 'm',
      messages: [{ role: 'user', content: [
        { type: 'text', text: 'Describe these.' },
        { type: 'image', url: 'data:image/png;base64,iVBORw0KGgo=' },
        { type: 'image', url: 'gs://bucket/photo.jpg', mediaType: 'image/jpeg' },
      ] }],
    });
    expect(calls[0].body!.contents).toEqual([{ role: 'user', parts: [
      { text: 'Describe these.' },
      { inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } },
      { fileData: { fileUri: 'gs://bucket/photo.jpg', mimeType: 'image/jpeg' } },
    ] }]);
  });

  it('returns content_filter with empty text when the prompt is blocked and there are no candidates', async () => {
    stubFetch([jsonResponse(fixture('gemini-completion-blocked.json'))]);
    const res = await adapter().complete({ model: 'm', messages: [{ role: 'user', content: 'hi' }] });
    expect(res).toMatchObject({ text: '', toolCalls: [], finishReason: 'content_filter' });
    expect(res.usage).toEqual({ promptTokens: 12, completionTokens: 0, totalTokens: 12 });
  });

  it('supports bearer auth for Vertex-style tokens', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('gemini-completion-text.json'))]);
    await adapter({ ...gemini, auth: { type: 'bearer' }, api_key: 'ya29.token' }).complete({ model: 'm', messages: [{ role: 'user', content: 'hi' }] });
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer ya29.token');
    expect(headers).not.toHaveProperty('x-goog-api-key');
  });

  it('retries a 429 RESOURCE_EXHAUSTED honoring Retry-After and then succeeds', async () => {
    const waits: number[] = [];
    const a = new GeminiAdapter('gemini', gemini, { retry: { attempts: 3, baseMs: 500, sleep: async (ms) => { waits.push(ms); } } });
    const { calls } = stubFetch([errorResponse(fixture<ErrorFixture>('gemini-error-429.json')), jsonResponse(fixture('gemini-completion-text.json'))]);
    const res = await a.complete({ model: 'm', messages: [{ role: 'user', content: 'hi' }] });
    expect(res.text).toContain('AgentKubeApp');
    expect(calls).toHaveLength(2);
    expect(waits).toEqual([2000]);
  });

  it('maps a 400 INVALID_ARGUMENT that mentions tokens to context_too_long', async () => {
    const { calls } = stubFetch([errorResponse(fixture<ErrorFixture>('gemini-error-400-context.json'))]);
    const err = await adapter().complete({ model: 'm', messages: [{ role: 'user', content: 'hi' }] }).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).kind).toBe('context_too_long');
    expect((err as ProviderError).status).toBe(400);
    expect(calls).toHaveLength(1); // not retried
  });

  it('maps 403 PERMISSION_DENIED to an auth error without retrying', async () => {
    const { calls } = stubFetch([errorResponse(fixture<ErrorFixture>('gemini-error-403.json'))]);
    const err = await adapter().complete({ model: 'm', messages: [{ role: 'user', content: 'hi' }] }).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).kind).toBe('auth');
    expect((err as ProviderError).status).toBe(403);
    expect((err as ProviderError).message).toContain('unregistered callers');
    expect(calls).toHaveLength(1);
  });
});

describe('GeminiAdapter.stream', () => {
  it('yields text deltas, a whole tool call, usage, and stop', async () => {
    const { sse } = fixture<{ sse: string }>('gemini-stream-text-and-tool.json');
    const { calls } = stubFetch([sseResponse(sse)]);
    const deltas: StreamDelta[] = [];
    for await (const d of adapter().stream({ model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'Where is order A-1001?' }], tools: [{ name: 'lookup_order', description: '', parameters: {} }] })) {
      deltas.push(d);
    }

    expect(calls[0].url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse');
    expect(calls[0].body).not.toHaveProperty('stream');
    expect(deltas).toEqual([
      { type: 'text', delta: 'Looking ' },
      { type: 'text', delta: 'that up.' },
      { type: 'tool_call', call: { id: 'call_0', name: 'lookup_order', arguments: { order_id: 'A-1001', include_items: true } } },
      { type: 'usage', usage: { promptTokens: 40, completionTokens: 22, totalTokens: 62 } },
      { type: 'stop', finishReason: 'tool_calls' },
    ]);
  });

  it('maps MAX_TOKENS to length', async () => {
    const sse = 'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"Hi"}]},"finishReason":"MAX_TOKENS","index":0}]}\r\n\r\n';
    stubFetch([sseResponse(sse, 7)]);
    const deltas: StreamDelta[] = [];
    for await (const d of adapter().stream({ model: 'm', messages: [{ role: 'user', content: 'hi' }] })) deltas.push(d);
    expect(deltas).toEqual([{ type: 'text', delta: 'Hi' }, { type: 'stop', finishReason: 'length' }]);
  });

  it('surfaces HTTP errors on the initial connection as ProviderError', async () => {
    stubFetch([errorResponse(fixture<ErrorFixture>('gemini-error-403.json'))]);
    const it = adapter().stream({ model: 'm', messages: [{ role: 'user', content: 'hi' }] })[Symbol.asyncIterator]();
    const err = await it.next().catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).kind).toBe('auth');
  });
});

describe('GeminiAdapter.listModels / countTokens', () => {
  it('filters /models to Gemini 2.5+ generateContent text models and strips the models/ prefix', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('gemini-models.json'))]);
    const models = await adapter().listModels();
    expect(calls[0].url).toBe('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200');
    expect(calls[0].init.method).toBe('GET');
    expect((calls[0].init.headers as Record<string, string>)['x-goog-api-key']).toBe('AIza-test');
    expect(models.map((m) => m.id)).toEqual(['gemini-2.5-flash-lite', 'gemini-2.5-pro']);
    expect(models[0].capabilities).toEqual({ tools: true, json_schema: true, streaming: true, vision: true });
  });

  it('follows nextPageToken', async () => {
    const { calls } = stubFetch([
      jsonResponse({ models: [{ name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] }], nextPageToken: 'p2' }),
      jsonResponse({ models: [{ name: 'models/gemini-3-flash', supportedGenerationMethods: ['generateContent'] }] }),
    ]);
    const models = await adapter().listModels();
    expect(calls).toHaveLength(2);
    expect(calls[1].url).toContain('pageToken=p2');
    expect(models.map((m) => m.id)).toEqual(['gemini-2.5-pro', 'gemini-3-flash']);
  });

  it('falls back to the default list on 404 and to config.models when set', async () => {
    stubFetch([new Response('not found', { status: 404 })]);
    expect((await adapter().listModels()).map((m) => m.id)).toEqual(['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-pro']);
    vi.unstubAllGlobals();
    stubFetch([new Response('not found', { status: 404 })]);
    expect((await adapter({ ...gemini, models: ['a', 'b'] }).listModels()).map((m) => m.id)).toEqual(['a', 'b']);
  });

  it('a key Google rejects fails the listing (auth) instead of falling back as if connected', async () => {
    stubFetch([new Response(JSON.stringify({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }), { status: 400 })]);
    await expect(adapter().listModels()).rejects.toMatchObject({ kind: 'auth', message: expect.stringContaining('API key not valid') });
    vi.unstubAllGlobals();
    stubFetch([new Response('{"error":{"code":403,"message":"forbidden"}}', { status: 403 })]);
    await expect(adapter().listModels()).rejects.toMatchObject({ kind: 'auth' });
    vi.unstubAllGlobals();
    // A 400 that is not about the key still falls back.
    stubFetch([new Response('{"error":{"code":400,"message":"bad page size"}}', { status: 400 })]);
    expect((await adapter().listModels()).length).toBe(3);
  });

  it('estimates tokens at ~chars/4 when no model has been used yet', async () => {
    const { count, estimated } = await adapter().countTokens([{ role: 'user', content: 'a'.repeat(400) }]);
    expect(estimated).toBe(true);
    expect(count).toBeGreaterThanOrEqual(100);
    expect(count).toBeLessThan(110);
  });

  it('calls :countTokens for the last-used model and falls back to the estimate on failure', async () => {
    const { calls } = stubFetch([
      jsonResponse(fixture('gemini-completion-text.json')),
      jsonResponse({ totalTokens: 123 }),
      new TypeError('fetch failed'),
    ]);
    const a = adapter();
    await a.complete({ model: 'gemini-2.5-flash-lite', messages: [{ role: 'user', content: 'hi' }] });
    expect(await a.countTokens([{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }])).toEqual({ count: 123, estimated: false });
    expect(calls[1].url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:countTokens');
    expect(calls[1].body).toEqual({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }], systemInstruction: { parts: [{ text: 'sys' }] } });
    expect(await a.countTokens([{ role: 'user', content: 'a'.repeat(400) }])).toMatchObject({ estimated: true });
  });
});

describe('createAdapter gemini', () => {
  it('returns a GeminiAdapter for protocol gemini', () => {
    const a = createAdapter('g', { protocol: 'gemini', base_url: 'https://generativelanguage.googleapis.com/v1beta' });
    expect(a).toBeInstanceOf(GeminiAdapter);
    expect(a.id).toBe('g');
  });
});

// The caching strategy (which system messages are inline) is private (cache-strategy.ts); here only the placement is written.
describe('GeminiAdapter prompt caching placement (cost plan item 1)', () => {
  const msgs = [
    { role: 'system' as const, content: 'Stable prompt.' },
    { role: 'user' as const, content: 'Hi' },
    { role: 'assistant' as const, content: 'Hello' },
    { role: 'user' as const, content: 'Where is my order?' },
    { role: 'system' as const, content: 'Facts for this turn.' },
  ];
  const prefix = 'NOTE';
  const inline = [...msgs.slice(0, 4), { role: 'system' as const, content: `${prefix}\n\nFacts for this turn.`, inline: 'text' as const }];

  it('keeps systemInstruction to the stable prompt and sends an inline system message as user text where it appears', () => {
    const b = adapter().buildBody({ model: 'gemini-2.5-flash', messages: inline });
    expect(b.systemInstruction).toEqual({ parts: [{ text: 'Stable prompt.' }] });
    expect(b.contents).toEqual([
      { role: 'user', parts: [{ text: 'Hi' }] },
      { role: 'model', parts: [{ text: 'Hello' }] },
      { role: 'user', parts: [{ text: 'Where is my order?' }, { text: `${prefix}\n\nFacts for this turn.` }] },
    ]);
  });

  it('an inline system message after tool results gets its own user turn', () => {
    const b = adapter().buildBody({
      model: 'gemini-2.5-flash',
      messages: [
        { role: 'system', content: 'S' },
        { role: 'user', content: 'go' },
        { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'lookup', arguments: {} }] },
        { role: 'tool', toolCallId: 'c1', content: 'done' },
        { role: 'system', content: `${prefix}\n\nctx`, inline: 'text' },
      ],
    });
    const contents = b.contents as Array<{ role: string; parts: unknown[] }>;
    expect(contents.at(-2)).toEqual({ role: 'user', parts: [{ functionResponse: { name: 'lookup', response: { content: 'done' } } }] });
    expect(contents.at(-1)).toEqual({ role: 'user', parts: [{ text: `${prefix}\n\nctx` }] });
  });

  it('without inline messages, every system message merges into systemInstruction as before', () => {
    const b = adapter().buildBody({ model: 'gemini-2.5-flash', messages: msgs });
    expect(b.systemInstruction).toEqual({ parts: [{ text: 'Stable prompt.\n\nFacts for this turn.' }] });
    expect((b.contents as unknown[]).length).toBe(3);
    expect(JSON.stringify(b.contents)).not.toContain('Context for this turn');
  });

  it('maps usage: promptTokenCount already includes the cached part', async () => {
    stubFetch([jsonResponse({ candidates: [{ content: { role: 'model', parts: [{ text: 'ok' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 3000, candidatesTokenCount: 5, totalTokenCount: 3005, cachedContentTokenCount: 2048 } })]);
    const res = await adapter().complete({ model: 'gemini-2.5-flash', messages: msgs });
    expect(res.usage).toEqual({ promptTokens: 3000, completionTokens: 5, totalTokens: 3005, cachedTokens: 2048 });
  });
});
