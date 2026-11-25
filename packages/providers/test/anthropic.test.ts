import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProviderConfig } from '@agentkubeapp/spec';
import { AnthropicAdapter, kindForErrorType, mapAnthropicStopReason } from '../src/anthropic.js';
import { ProviderError, type StreamDelta } from '../src/types.js';
import { errorResponse, fixture, jsonResponse, sseResponse, stubFetch, type ErrorFixture } from './helpers.js';

const noSleep = { sleep: async () => {} };

const cfg: ProviderConfig = { protocol: 'anthropic-messages', base_url: 'https://api.anthropic.com/', api_key: 'sk-ant-test', headers: { 'X-Title': 'AgentKubeApp' } };

function adapter(c: ProviderConfig = cfg) {
  return new AnthropicAdapter('claude', c, { retry: { ...noSleep, attempts: 3, baseMs: 1 } });
}

const tools = [{ name: 'lookup_order', description: 'Find an order', parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } }];

afterEach(() => { vi.unstubAllGlobals(); });

describe('AnthropicAdapter.complete', () => {
  it('maps a text completion and sends the Messages API request shape', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('anthropic-completion-text.json'))]);
    const res = await adapter().complete({
      model: 'claude-sonnet-5-5',
      messages: [
        { role: 'system', content: 'Be brief.' },
        { role: 'system', content: 'Answer in English.' },
        { role: 'user', content: 'What is AgentKubeApp?' },
        { role: 'assistant', content: 'A spec.' },
        { role: 'user', content: 'Say more.' },
      ],
      temperature: 0.2,
      maxTokens: 64,
    });
    expect(res.text).toBe('AgentKubeApp is a plain-text spec for agents.');
    expect(res.toolCalls).toEqual([]);
    expect(res.finishReason).toBe('stop');
    // promptTokens is all input: uncached + read from the cache (item 1, cost plan).
    expect(res.usage).toEqual({ promptTokens: 26, completionTokens: 11, totalTokens: 37, cachedTokens: 5, cacheWriteTokens: 0 });

    expect(calls[0].url).toBe('https://api.anthropic.com/v1/messages');
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers['x-api-key']).toBe('sk-ant-test');
    expect(headers['anthropic-version']).toBe('2023-06-01');
    expect(headers['X-Title']).toBe('AgentKubeApp');
    expect(headers).not.toHaveProperty('Authorization');
    const body = calls[0].body!;
    expect(body.model).toBe('claude-sonnet-5-5');
    expect(body.system).toBe('Be brief.\n\nAnswer in English.');
    expect(body.max_tokens).toBe(64);
    expect(body.temperature).toBe(0.2);
    expect(body.stream).toBeUndefined();
    expect(body.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'What is AgentKubeApp?' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'A spec.' }] },
      { role: 'user', content: [{ type: 'text', text: 'Say more.' }] },
    ]);
  });

  it('sends tools with input_schema and maps tool_use blocks; replays tool_use and tool_result blocks', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('anthropic-completion-tool-call.json')), jsonResponse(fixture('anthropic-completion-text.json'))]);
    const a = adapter();
    const res = await a.complete({ model: 'claude-sonnet-5-5', messages: [{ role: 'user', content: 'Find order 42' }], tools });
    expect(res.finishReason).toBe('tool_calls');
    expect(res.toolCalls).toEqual([{ id: 'toolu_01', name: 'lookup_order', arguments: { id: '42' } }]);
    expect(calls[0].body!.tools).toEqual([{ name: 'lookup_order', description: 'Find an order', input_schema: tools[0].parameters }]);

    await a.complete({
      model: 'claude-sonnet-5-5',
      messages: [
        { role: 'user', content: 'Find order 42' },
        { role: 'assistant', content: '', toolCalls: res.toolCalls },
        { role: 'tool', toolCallId: 'toolu_01', content: '{"status":"shipped"}' },
      ],
      tools,
    });
    const msgs = calls[1].body!.messages as Array<{ role: string; content: Array<Record<string, unknown>> }>;
    expect(msgs[1]).toEqual({ role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_01', name: 'lookup_order', input: { id: '42' } }] });
    expect(msgs[2]).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_01', content: '{"status":"shipped"}' }] });
  });

  it('json_schema (no response_format in the API): a complete() call forces a tool and returns its input as the JSON text (R5); streaming keeps the prompted fallback', async () => {
    const toolReply = { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', stop_reason: 'tool_use', usage: { input_tokens: 5, output_tokens: 3 }, content: [{ type: 'tool_use', id: 'toolu_1', name: 'turn', input: { text: 'Hi', routing: 'stay', captured: {} } }] };
    const { calls } = stubFetch([jsonResponse(toolReply)]);
    const a = adapter();
    expect(a.capabilities).toEqual({ tools: true, json_schema: false, streaming: true, vision: true });
    const res = await a.complete({ model: 'claude-haiku-5-5', messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'go' }], responseFormat: { type: 'json_schema', name: 'turn', schema: { type: 'object' } } });
    const body = calls[0].body!;
    expect(body).not.toHaveProperty('response_format');
    expect(body.tools).toEqual([{ name: 'turn', description: 'Your reply, in exactly this shape.', input_schema: { type: 'object' } }]);
    expect(body.tool_choice).toEqual({ type: 'tool', name: 'turn' });
    expect(JSON.parse(res.text)).toEqual({ text: 'Hi', routing: 'stay', captured: {} });
    expect(res.toolCalls).toEqual([]);
    const streamBody = a.buildBody({ model: 'claude-haiku-5-5', messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'go' }], responseFormat: { type: 'json_schema', name: 'turn', schema: { type: 'object' } } }, true);
    expect(streamBody.system).toContain('S\n\nRespond with only a JSON object');
    expect(streamBody).not.toHaveProperty('tools');
  });

  it('sends images as base64 or url sources and starts the history with a user turn', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('anthropic-completion-text.json'))]);
    await adapter().complete({
      model: 'claude-sonnet-5-5',
      messages: [
        { role: 'assistant', content: 'Hello' },
        { role: 'user', content: [{ type: 'text', text: 'see' }, { type: 'image', url: 'data:image/jpeg;base64,AAAA' }, { type: 'image', url: 'https://x.test/a.png' }] },
      ],
    });
    const msgs = calls[0].body!.messages as Array<{ role: string; content: Array<Record<string, unknown>> }>;
    expect(msgs[0].role).toBe('user');
    expect(msgs[2].content[1]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } });
    expect(msgs[2].content[2]).toEqual({ type: 'image', source: { type: 'url', url: 'https://x.test/a.png' } });
  });

  it('uses bearer auth when configured', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('anthropic-completion-text.json'))]);
    await adapter({ ...cfg, auth: { type: 'bearer' } }).complete({ model: 'm', messages: [{ role: 'user', content: 'x' }] });
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer sk-ant-test');
  });
});

describe('AnthropicAdapter.stream', () => {
  it('yields text deltas, buffers input_json_delta per block, and reports usage and stop', async () => {
    const events = fixture<string[]>('anthropic-stream-text-and-tool.json');
    stubFetch([sseResponse(events.join(''), 23)]);
    const out: StreamDelta[] = [];
    for await (const d of adapter().stream({ model: 'claude-sonnet-5-5', messages: [{ role: 'user', content: 'go' }], tools })) out.push(d);

    const text = out.filter((d) => d.type === 'text').map((d) => (d as { delta: string }).delta).join('');
    expect(text).toBe('Let me look that up.');
    const call = out.find((d) => d.type === 'tool_call') as Extract<StreamDelta, { type: 'tool_call' }>;
    expect(call.call).toEqual({ id: 'toolu_02', name: 'lookup_order', arguments: { id: '42', include: ['items'] } });
    expect(out.find((d) => d.type === 'usage')).toEqual({ type: 'usage', usage: { promptTokens: 40, completionTokens: 25, totalTokens: 65, cachedTokens: 10 } });
    expect(out.at(-1)).toEqual({ type: 'stop', finishReason: 'tool_calls' });
    // the tool call arrives before usage and stop, once
    expect(out.filter((d) => d.type === 'tool_call')).toHaveLength(1);
  });

  it('sets stream: true on the body and maps a mid-stream error event', async () => {
    const { calls } = stubFetch([sseResponse('event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n')]);
    const it = adapter().stream({ model: 'm', messages: [{ role: 'user', content: 'x' }] });
    await expect((async () => { for await (const _ of it) { /* drain */ } })()).rejects.toMatchObject({ kind: 'overloaded' });
    expect(calls[0].body!.stream).toBe(true);
  });
});

describe('AnthropicAdapter errors', () => {
  it('maps overloaded_error (529) to overloaded and retries it', async () => {
    const fx = fixture<ErrorFixture>('anthropic-error-529.json');
    stubFetch([errorResponse(fx), errorResponse(fx), jsonResponse(fixture('anthropic-completion-text.json'))]);
    const res = await adapter().complete({ model: 'm', messages: [{ role: 'user', content: 'x' }] });
    expect(res.text).toContain('AgentKubeApp');
  });

  it('maps rate_limit_error to rate_limited with retry-after, auth errors to auth, context wording to context_too_long', async () => {
    const once = new AnthropicAdapter('claude', cfg, { retry: { ...noSleep, attempts: 1 } });
    stubFetch([errorResponse(fixture<ErrorFixture>('anthropic-error-429.json'))]);
    const e429 = await once.complete({ model: 'm', messages: [{ role: 'user', content: 'x' }] }).catch((e: ProviderError) => e);
    expect(e429).toMatchObject({ kind: 'rate_limited', status: 429, retryAfterMs: 7000 });
    vi.unstubAllGlobals();

    stubFetch([errorResponse(fixture<ErrorFixture>('anthropic-error-401.json'))]);
    const e401 = await adapter().complete({ model: 'm', messages: [{ role: 'user', content: 'x' }] }).catch((e: ProviderError) => e);
    expect(e401).toMatchObject({ kind: 'auth', status: 401 });
    expect(e401.message).toContain('invalid x-api-key');
    vi.unstubAllGlobals();

    stubFetch([errorResponse(fixture<ErrorFixture>('anthropic-error-400-context.json'))]);
    const e400 = await adapter().complete({ model: 'm', messages: [{ role: 'user', content: 'x' }] }).catch((e: ProviderError) => e);
    expect(e400).toMatchObject({ kind: 'context_too_long', status: 400 });
  });

  it('kindForErrorType and mapAnthropicStopReason tables', () => {
    expect(kindForErrorType('overloaded_error')).toBe('overloaded');
    expect(kindForErrorType('rate_limit_error')).toBe('rate_limited');
    expect(kindForErrorType('invalid_request_error', 'prompt is too long: 250000 tokens > 200000 maximum')).toBe('context_too_long');
    expect(kindForErrorType('invalid_request_error', 'messages: roles must alternate')).toBe('invalid_request');
    expect(kindForErrorType('authentication_error')).toBe('auth');
    expect(kindForErrorType('not_found_error')).toBe('not_found');
    expect(mapAnthropicStopReason('end_turn', false)).toBe('stop');
    expect(mapAnthropicStopReason('tool_use', true)).toBe('tool_calls');
    expect(mapAnthropicStopReason('max_tokens', false)).toBe('length');
    expect(mapAnthropicStopReason('refusal', false)).toBe('content_filter');
  });
});

describe('AnthropicAdapter.listModels', () => {
  it('lists /v1/models and falls back to configured or shipped ids', async () => {
    stubFetch([jsonResponse({ data: [{ id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5' }, { id: 'claude-haiku-5-5' }] })]);
    const live = await adapter().listModels();
    expect(live.map((m) => m.id)).toEqual(['claude-opus-5-5', 'claude-haiku-5-5']);
    expect(live[0].capabilities).toMatchObject({ json_schema: false, tools: true });
    vi.unstubAllGlobals();

    stubFetch([errorResponse({ status: 404, body: { error: { type: 'not_found_error', message: 'no' } } })]);
    expect((await adapter({ ...cfg, models: ['my-proxy-model'] }).listModels()).map((m) => m.id)).toEqual(['my-proxy-model']);
    vi.unstubAllGlobals();

    stubFetch([new Error('ECONNREFUSED')]);
    expect((await adapter().listModels()).map((m) => m.id)).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
    vi.unstubAllGlobals();

    // A rejected key is not "connected": the listing fails with an auth error.
    stubFetch([errorResponse(fixture<ErrorFixture>('anthropic-error-401.json'))]);
    await expect(adapter().listModels()).rejects.toMatchObject({ kind: 'auth' });
  });
});

describe('AnthropicAdapter: sampling settings a model refuses', () => {
  const refused = (param: string) => jsonResponse(
    { type: 'error', error: { type: 'invalid_request_error', message: `\`${param}\` is deprecated for this model.` } }, { status: 400 });
  const ask = (model: string) => ({ model, messages: [{ role: 'user' as const, content: 'Hi' }], temperature: 0.2 });

  it('resends without temperature and leaves it out for that model afterwards', async () => {
    const { calls } = stubFetch([refused('temperature'), jsonResponse(fixture('anthropic-completion-text.json')), jsonResponse(fixture('anthropic-completion-text.json'))]);
    const a = adapter();
    const res = await a.complete(ask('claude-refuses-temp-1'));
    expect(res.text).toBe('AgentKubeApp is a plain-text spec for agents.');
    expect(calls).toHaveLength(2);
    expect(calls[0].body?.temperature).toBe(0.2);
    expect(calls[1].body).not.toHaveProperty('temperature');
    // A new adapter (a providers reload) still knows: one call, no temperature.
    await adapter().complete(ask('claude-refuses-temp-1'));
    expect(calls).toHaveLength(3);
    expect(calls[2].body).not.toHaveProperty('temperature');
  });

  it('does the same when streaming', async () => {
    const { calls } = stubFetch([refused('temperature'), sseResponse(fixture<string[]>('anthropic-stream-text-and-tool.json').join(''))]);
    const deltas: StreamDelta[] = [];
    for await (const d of adapter().stream(ask('claude-refuses-temp-2'))) deltas.push(d);
    expect(calls).toHaveLength(2);
    expect(calls[1].body).not.toHaveProperty('temperature');
    expect(deltas.some((d) => d.type === 'text')).toBe(true);
  });

  it('turns a refused forced tool_choice into an instruction and still reads the tool call', async () => {
    const refusedChoice = jsonResponse({ type: 'error', error: { type: 'invalid_request_error', message: 'tool_choice: type "tool" and "any" are not supported for this model.' } }, { status: 400 });
    const { calls } = stubFetch([refusedChoice, jsonResponse(fixture('anthropic-completion-tool-call.json')), jsonResponse(fixture('anthropic-completion-tool-call.json'))]);
    const req = { model: 'claude-refuses-choice', messages: [{ role: 'system' as const, content: 'Be brief.' }, { role: 'user' as const, content: 'Order 42?' }], tools, toolChoice: { name: 'lookup_order' } };
    const res = await adapter().complete(req);
    expect(res.toolCalls[0]?.name).toBe('lookup_order');
    expect(calls).toHaveLength(2);
    expect(calls[0].body?.tool_choice).toEqual({ type: 'tool', name: 'lookup_order' });
    expect(calls[1].body).not.toHaveProperty('tool_choice');
    expect(calls[1].body?.system).toBe('Be brief.\n\nAnswer by calling the `lookup_order` tool, never in plain text.');
    // Remembered: the next call goes straight to the instruction.
    await adapter().complete(req);
    expect(calls).toHaveLength(3);
    expect(calls[2].body).not.toHaveProperty('tool_choice');
    expect(String(calls[2].body?.system)).toContain('`lookup_order` tool');
  });

  it('keeps temperature for other models and surfaces other 400s', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('anthropic-completion-text.json')),
      jsonResponse({ type: 'error', error: { type: 'invalid_request_error', message: 'messages: roles must alternate' } }, { status: 400 })]);
    await adapter().complete(ask('claude-keeps-temp'));
    expect(calls[0].body?.temperature).toBe(0.2);
    await expect(adapter().complete(ask('claude-keeps-temp'))).rejects.toMatchObject({ kind: 'invalid_request', status: 400 });
    expect(calls).toHaveLength(2);
  });
});

describe('item 1 (cost plan): prompt caching', () => {
  const messages = [
    { role: 'system' as const, content: 'STABLE' },
    { role: 'user' as const, content: 'hi' },
    { role: 'system' as const, content: 'TURN CONTEXT' },
    { role: 'assistant' as const, content: '', toolCalls: [{ id: 't1', name: 'render', arguments: { html: '<p/>' } }] },
    { role: 'tool' as const, toolCallId: 't1', content: 'ok' },
  ];
  it('with cache: the stable system is a cached block, the conversation is auto-cached, the turn context is a mid-conversation system message', () => {
    const body = adapter().buildBody({ model: 'claude-sonnet-5-5', messages, cache: true }, false) as Record<string, unknown>;
    expect(body.system).toEqual([{ type: 'text', text: 'STABLE', cache_control: { type: 'ephemeral' } }]);
    const wire = body.messages as Array<{ role: string; content: Array<{ type: string; text?: string; cache_control?: unknown }> }>;
    expect(wire.map((m) => m.role)).toEqual(['user', 'system', 'assistant', 'user']);
    expect(wire[1].content[0].text).toBe('TURN CONTEXT');
    // Cache points: the end of the history (before this turn's context) and the last message; none on the context itself.
    expect(wire[0].content.at(-1)?.cache_control).toEqual({ type: 'ephemeral' });
    expect(wire[3].content.at(-1)?.cache_control).toEqual({ type: 'ephemeral' });
    expect(wire[1].content.at(-1)?.cache_control).toBeUndefined();
    expect(body.cache_control).toBeUndefined();
  });
  it('a model without mid-conversation system messages gets the context as a note on the user turn', () => {
    const body = adapter().buildBody({ model: 'claude-sonnet-5', messages, cache: true }, false) as Record<string, unknown>;
    const wire = body.messages as Array<{ role: string; content: Array<{ type: string; text?: string }> }>;
    expect(wire.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(wire[0].content[1].text).toContain('(Context for this turn, from the system, not from the customer.)\nTURN CONTEXT');
  });
  it('without cache: unchanged (all system messages joined into system, no markers)', () => {
    const body = adapter().buildBody({ model: 'claude-sonnet-5-5', messages }, false) as Record<string, unknown>;
    expect(body.system).toBe('STABLE\n\nTURN CONTEXT');
    expect(body.cache_control).toBeUndefined();
  });
  it('usage: cache writes are reported and counted as input', async () => {
    stubFetch([jsonResponse({ id: 'm', content: [{ type: 'text', text: 'x' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 2, cache_read_input_tokens: 100, cache_creation_input_tokens: 40 } })]);
    const res = await adapter().complete({ model: 'claude-sonnet-5-5', messages: [{ role: 'user', content: 'x' }] });
    expect(res.usage).toEqual({ promptTokens: 150, completionTokens: 2, totalTokens: 152, cachedTokens: 100, cacheWriteTokens: 40 });
  });
  // a tool loop's next call starts with exactly the bytes of the call before (tools, system, messages), so the cache is read.
  it('a tool loop: call 2 repeats call 1 byte for byte before its new messages; tools keep their order; at most 4 cache points', () => {
    const tools = [{ name: 'b_tool', description: 'b', parameters: { type: 'object' } }, { name: 'a_tool', description: 'a', parameters: { type: 'object' } }];
    const call1 = messages.slice(0, 3);
    const strip = (v: unknown) => JSON.parse(JSON.stringify(v, (k, x) => (k === 'cache_control' ? undefined : x)));
    const b1 = adapter().buildBody({ model: 'claude-sonnet-5-5', messages: call1, tools, cache: true }, true) as Record<string, unknown>;
    const b2 = adapter().buildBody({ model: 'claude-sonnet-5-5', messages, tools, cache: true }, true) as Record<string, unknown>;
    expect((b1.tools as Array<{ name: string }>).map((t) => t.name)).toEqual(['b_tool', 'a_tool']);
    expect(b2.tools).toEqual(b1.tools);
    expect(b2.system).toEqual(b1.system);
    const w1 = strip(b1.messages) as unknown[]; const w2 = strip(b2.messages) as unknown[];
    expect(w2.slice(0, w1.length)).toEqual(w1);
    const points = (JSON.stringify(b2).match(/cache_control/g) ?? []).length;
    expect(points).toBeGreaterThan(1);
    expect(points).toBeLessThanOrEqual(4);
  });
  it('streamed usage: cache reads and writes from message_start are reported and counted as input', async () => {
    const ev = (o: unknown) => `event: x\ndata: ${JSON.stringify(o)}\n\n`;
    stubFetch([sseResponse([
      { type: 'message_start', message: { usage: { input_tokens: 7, cache_read_input_tokens: 900, cache_creation_input_tokens: 60 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hi' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 3 } },
      { type: 'message_stop' },
    ].map(ev).join(''))]);
    const out: StreamDelta[] = [];
    for await (const d of adapter().stream({ model: 'claude-sonnet-5-5', messages: [{ role: 'user', content: 'x' }] })) out.push(d);
    expect(out.find((d) => d.type === 'usage')).toEqual({ type: 'usage', usage: { promptTokens: 967, completionTokens: 3, totalTokens: 970, cachedTokens: 900, cacheWriteTokens: 60 } });
  });
});

describe('item 1 (cost plan): a refused forced tool_choice with caching on', () => {
  it('keeps the cached system block intact and adds the instruction at the end of the request', () => {
    const body = adapter().buildBody({ model: 'claude-sonnet-5-5', messages: [{ role: 'system', content: 'STABLE' }, { role: 'user', content: 'hi' }], tools: [{ name: 'reply', description: 'r', parameters: { type: 'object' } }], toolChoice: { name: 'reply' }, cache: true, effort: 'standard' }, false) as Record<string, unknown>;
    expect(body.tool_choice).toBeUndefined();
    expect(body.system).toEqual([{ type: 'text', text: 'STABLE', cache_control: { type: 'ephemeral' } }]);
    const wire = body.messages as Array<{ role: string; content: Array<{ text?: string }> }>;
    expect(wire.at(-1)).toEqual({ role: 'system', content: [{ type: 'text', text: 'Answer by calling the `reply` tool, never in plain text.' }] });
  });
});
