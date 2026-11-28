import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProviderConfig } from '@agentkubeapp/spec';
import { BedrockAdapter, bedrockCapabilities, decodeEventStreamFrame, eventStreamMessages, kindForException, mapBedrockStopReason } from '../src/bedrock.js';
import { ProviderError, type StreamDelta } from '../src/types.js';
import { errorResponse, fixture, jsonResponse, stubFetch } from './helpers.js';

const noSleep = { sleep: async () => {} };
const env = { AWS_ACCESS_KEY_ID: 'AKIDEXAMPLE', AWS_SECRET_ACCESS_KEY: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' };
const DATE = new Date('2024-01-01T00:00:00Z');
const cfg: ProviderConfig = { protocol: 'bedrock-converse', base_url: '', region: 'us-west-2' };
const MODEL = 'anthropic.claude-haiku-4-5-20251001-v1:0';

function adapter(c: ProviderConfig = cfg, e: Record<string, string | undefined> = env) {
  return new BedrockAdapter('bedrock', c, { retry: { ...noSleep, attempts: 3, baseMs: 1 }, env: e, now: () => DATE });
}

const tools = [{ name: 'lookup_order', description: 'Find an order', parameters: { type: 'object', properties: { id: { type: 'string' } } } }];

// ---- event-stream framing helper (CRCs are written as zeros; the decoder skips them) ----

function frame(headers: Record<string, string>, payload: unknown): Uint8Array {
  const enc = new TextEncoder();
  const hparts: Uint8Array[] = [];
  for (const [k, v] of Object.entries(headers)) {
    const kb = enc.encode(k); const vb = enc.encode(v);
    const h = new Uint8Array(1 + kb.length + 1 + 2 + vb.length);
    h[0] = kb.length; h.set(kb, 1); h[1 + kb.length] = 7; // type 7 = string
    new DataView(h.buffer).setUint16(2 + kb.length, vb.length);
    h.set(vb, 4 + kb.length);
    hparts.push(h);
  }
  const headersLen = hparts.reduce((n, h) => n + h.length, 0);
  const body = enc.encode(typeof payload === 'string' ? payload : JSON.stringify(payload));
  const total = 12 + headersLen + body.length + 4;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, total); view.setUint32(4, headersLen); view.setUint32(8, 0xdeadbeef); // prelude CRC (ignored)
  let pos = 12;
  for (const h of hparts) { out.set(h, pos); pos += h.length; }
  out.set(body, pos);
  return out;
}

function event(type: string, payload: unknown): Uint8Array {
  return frame({ ':message-type': 'event', ':event-type': type, ':content-type': 'application/json' }, payload);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let pos = 0;
  for (const p of parts) { out.set(p, pos); pos += p.length; }
  return out;
}

function binaryResponse(bytes: Uint8Array, chunkSize = 13): Response {
  let offset = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) { controller.close(); return; }
      controller.enqueue(bytes.slice(offset, offset + chunkSize));
      offset += chunkSize;
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'application/vnd.amazon.eventstream' } });
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('event stream decoding', () => {
  it('decodes a single frame with string headers and leaves the CRC out of the payload', () => {
    const f = frame({ ':event-type': 'messageStart', ':message-type': 'event' }, { role: 'assistant' });
    const r = decodeEventStreamFrame(f)!;
    expect(r.length).toBe(f.length);
    expect(r.message.headers).toEqual({ ':event-type': 'messageStart', ':message-type': 'event' });
    expect(JSON.parse(new TextDecoder().decode(r.message.payload))).toEqual({ role: 'assistant' });
    expect(decodeEventStreamFrame(f.slice(0, f.length - 1))).toBeNull(); // incomplete
    expect(decodeEventStreamFrame(new Uint8Array(5))).toBeNull();
  });

  it('reassembles frames split across arbitrary chunk boundaries', async () => {
    const bytes = concat([event('a', { n: 1 }), event('b', { n: 2 }), event('c', { n: 3 })]);
    for (const size of [1, 7, 64, 10_000]) {
      const seen: string[] = [];
      for await (const m of eventStreamMessages(binaryResponse(bytes, size).body!)) seen.push(`${String(m.headers[':event-type'])}:${new TextDecoder().decode(m.payload)}`);
      expect(seen).toEqual(['a:{"n":1}', 'b:{"n":2}', 'c:{"n":3}']);
    }
  });
});

describe('BedrockAdapter.complete', () => {
  it('posts a signed Converse request with system list, tool specs and inference config', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('bedrock-converse-text.json'))]);
    const res = await adapter().complete({
      model: MODEL,
      messages: [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'What is AgentKubeApp?' }],
      tools, maxTokens: 100, temperature: 0.1,
    });
    expect(res.text).toBe('AgentKubeApp is a plain-text spec for agents.');
    expect(res.finishReason).toBe('stop');
    expect(res.usage).toEqual({ promptTokens: 21, completionTokens: 11, totalTokens: 32 });

    expect(calls[0].url).toBe(`https://bedrock-runtime.us-west-2.amazonaws.com/model/${encodeURIComponent(MODEL)}/converse`);
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20240101\/us-west-2\/bedrock\/aws4_request, SignedHeaders=accept;content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
    expect(headers['x-amz-date']).toBe('20240101T000000Z');
    expect(headers.host).toBe('bedrock-runtime.us-west-2.amazonaws.com');
    const body = calls[0].body!;
    expect(body.system).toEqual([{ text: 'Be brief.' }]);
    expect(body.messages).toEqual([{ role: 'user', content: [{ text: 'What is AgentKubeApp?' }] }]);
    expect(body.inferenceConfig).toEqual({ maxTokens: 100, temperature: 0.1 });
    expect(body.toolConfig).toEqual({ tools: [{ toolSpec: { name: 'lookup_order', description: 'Find an order', inputSchema: { json: tools[0].parameters } } }] });
  });

  it('maps toolUse blocks and replays toolUse/toolResult, merging consecutive same-role turns', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('bedrock-converse-tool-call.json')), jsonResponse(fixture('bedrock-converse-text.json'))]);
    const a = adapter();
    const res = await a.complete({ model: MODEL, messages: [{ role: 'user', content: 'Find order 42' }], tools });
    expect(res.finishReason).toBe('tool_calls');
    expect(res.toolCalls).toEqual([{ id: 'tooluse_abc', name: 'lookup_order', arguments: { id: '42' } }]);

    await a.complete({
      model: MODEL,
      messages: [
        { role: 'user', content: 'Find order 42' },
        { role: 'assistant', content: 'Looking.', toolCalls: res.toolCalls },
        { role: 'tool', toolCallId: 'tooluse_abc', content: '{"status":"shipped"}' },
        { role: 'user', content: 'thanks' },
      ],
      tools,
    });
    expect(calls[1].body!.messages).toEqual([
      { role: 'user', content: [{ text: 'Find order 42' }] },
      { role: 'assistant', content: [{ text: 'Looking.' }, { toolUse: { toolUseId: 'tooluse_abc', name: 'lookup_order', input: { id: '42' } } }] },
      { role: 'user', content: [{ toolResult: { toolUseId: 'tooluse_abc', content: [{ text: '{"status":"shipped"}' }] } }, { text: 'thanks' }] },
    ]);
  });

  it('includes the session token header when AWS_SESSION_TOKEN is set and honours aws: config fields', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('bedrock-converse-text.json')), jsonResponse(fixture('bedrock-converse-text.json'))]);
    await adapter(cfg, { ...env, AWS_SESSION_TOKEN: 'tok' }).complete({ model: MODEL, messages: [{ role: 'user', content: 'x' }] });
    const h0 = calls[0].init.headers as Record<string, string>;
    expect(h0['x-amz-security-token']).toBe('tok');
    expect(h0.authorization).toContain('x-amz-security-token');

    await adapter({ ...cfg, aws: { access_key_id: 'CFGKEY', secret_access_key: 's' } }, {}).complete({ model: MODEL, messages: [{ role: 'user', content: 'x' }] });
    expect((calls[1].init.headers as Record<string, string>).authorization).toContain('Credential=CFGKEY/');
  });

  it('fails with an auth error before any request when no credentials are available', async () => {
    const { calls } = stubFetch([]);
    await expect(adapter(cfg, {}).complete({ model: MODEL, messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({ kind: 'auth' });
    expect(calls).toHaveLength(0);
  });

  it('uses the prompted-JSON fallback for json_schema and refuses tools for models without them', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('bedrock-converse-text.json'))]);
    await adapter().complete({ model: MODEL, messages: [{ role: 'user', content: 'x' }], responseFormat: { type: 'json_schema', name: 'turn', schema: { type: 'object' } } });
    const system = calls[0].body!.system as Array<{ text: string }>;
    expect(system[0].text).toContain('Respond with only a JSON object');
    expect(() => adapter().buildBody({ model: 'cohere.command-r-v1:0', messages: [{ role: 'user', content: 'x' }], tools })).toThrowError(ProviderError);
  });

  it('maps errors: throttling → rate_limited (retried), validation with length wording → context_too_long, access denied → auth', async () => {
    stubFetch([
      errorResponse({ status: 429, headers: { 'x-amzn-errortype': 'ThrottlingException:http://internal.amazon.com/coral/com.amazon.coral.availability/' }, body: { message: 'Too many requests' } }),
      jsonResponse(fixture('bedrock-converse-text.json')),
    ]);
    expect((await adapter().complete({ model: MODEL, messages: [{ role: 'user', content: 'x' }] })).text).toContain('AgentKubeApp');
    vi.unstubAllGlobals();

    stubFetch([errorResponse({ status: 400, headers: { 'x-amzn-errortype': 'ValidationException' }, body: { message: 'Input is too long for requested model.' } })]);
    const e400 = await adapter().complete({ model: MODEL, messages: [{ role: 'user', content: 'x' }] }).catch((e: ProviderError) => e);
    expect(e400).toMatchObject({ kind: 'context_too_long', status: 400 });
    vi.unstubAllGlobals();

    stubFetch([errorResponse({ status: 403, headers: { 'x-amzn-errortype': 'AccessDeniedException' }, body: { message: 'not authorized' } })]);
    const e403 = await adapter().complete({ model: MODEL, messages: [{ role: 'user', content: 'x' }] }).catch((e: ProviderError) => e);
    expect(e403).toMatchObject({ kind: 'auth', status: 403 });
    expect(e403.message).toContain('not authorized');
  });
});

describe('BedrockAdapter.stream', () => {
  it('decodes ConverseStream events into text, a buffered tool call, usage and stop', async () => {
    const bytes = concat([
      event('messageStart', { role: 'assistant' }),
      event('contentBlockDelta', { contentBlockIndex: 0, delta: { text: 'Let me ' } }),
      event('contentBlockDelta', { contentBlockIndex: 0, delta: { text: 'look that up.' } }),
      event('contentBlockStop', { contentBlockIndex: 0 }),
      event('contentBlockStart', { contentBlockIndex: 1, start: { toolUse: { toolUseId: 'tooluse_xyz', name: 'lookup_order' } } }),
      event('contentBlockDelta', { contentBlockIndex: 1, delta: { toolUse: { input: '{"id": "4' } } }),
      event('contentBlockDelta', { contentBlockIndex: 1, delta: { toolUse: { input: '2"}' } } }),
      event('contentBlockStop', { contentBlockIndex: 1 }),
      event('messageStop', { stopReason: 'tool_use' }),
      event('metadata', { usage: { inputTokens: 30, outputTokens: 25, totalTokens: 55 }, metrics: { latencyMs: 900 } }),
    ]);
    const { calls } = stubFetch([binaryResponse(bytes, 11)]);
    const out: StreamDelta[] = [];
    for await (const d of adapter().stream({ model: MODEL, messages: [{ role: 'user', content: 'go' }], tools })) out.push(d);
    expect(calls[0].url).toContain('/converse-stream');
    expect(out.filter((d) => d.type === 'text').map((d) => (d as { delta: string }).delta).join('')).toBe('Let me look that up.');
    expect(out.filter((d) => d.type === 'tool_call')).toEqual([{ type: 'tool_call', call: { id: 'tooluse_xyz', name: 'lookup_order', arguments: { id: '42' } } }]);
    expect(out.find((d) => d.type === 'usage')).toEqual({ type: 'usage', usage: { promptTokens: 30, completionTokens: 25, totalTokens: 55 } });
    expect(out.at(-1)).toEqual({ type: 'stop', finishReason: 'tool_calls' });
  });

  it('turns an exception frame into a ProviderError of the matching kind', async () => {
    const bytes = concat([
      event('messageStart', { role: 'assistant' }),
      frame({ ':message-type': 'exception', ':exception-type': 'throttlingException', ':content-type': 'application/json' }, { message: 'Too many tokens per minute' }),
    ]);
    stubFetch([binaryResponse(bytes)]);
    const it = adapter().stream({ model: MODEL, messages: [{ role: 'user', content: 'x' }] });
    await expect((async () => { for await (const _ of it) { /* drain */ } })()).rejects.toMatchObject({ kind: 'rate_limited', message: expect.stringContaining('Too many tokens') });
  });
});

describe('Bedrock tables', () => {
  it('capabilities by model family, cross-region prefixes skipped', () => {
    expect(bedrockCapabilities('anthropic.claude-sonnet-4-5-20250929-v1:0')).toEqual({ tools: true, json_schema: false, streaming: true, vision: true });
    expect(bedrockCapabilities('us.anthropic.claude-haiku-4-5-20251001-v1:0').tools).toBe(true);
    expect(bedrockCapabilities('amazon.nova-pro-v1:0')).toMatchObject({ tools: true, vision: true });
    expect(bedrockCapabilities('amazon.nova-micro-v1:0').vision).toBe(false);
    expect(bedrockCapabilities('meta.llama3-3-70b-instruct-v1:0')).toMatchObject({ tools: true, vision: false });
    expect(bedrockCapabilities('mistral.mistral-large-2407-v1:0')).toMatchObject({ tools: true });
    expect(bedrockCapabilities('mistral.mistral-7b-instruct-v0:2').tools).toBe(false);
    expect(bedrockCapabilities('cohere.command-r-v1:0').tools).toBe(false);
  });

  it('stop reasons, exception kinds, listModels and region defaults', async () => {
    expect(mapBedrockStopReason('end_turn', false)).toBe('stop');
    expect(mapBedrockStopReason('tool_use', true)).toBe('tool_calls');
    expect(mapBedrockStopReason('max_tokens', false)).toBe('length');
    expect(mapBedrockStopReason('guardrail_intervened', false)).toBe('content_filter');
    expect(kindForException('ServiceUnavailableException')).toBe('overloaded');
    expect(kindForException('ModelNotReadyException')).toBe('overloaded');
    expect(kindForException('ResourceNotFoundException')).toBe('not_found');
    expect(kindForException('ValidationException', 'messages must alternate')).toBe('invalid_request');

    const list = await adapter({ ...cfg, models: ['anthropic.claude-haiku-4-5-20251001-v1:0', 'meta.llama3-3-70b-instruct-v1:0'] }).listModels();
    expect(list.map((m) => m.id)).toHaveLength(2);
    expect(list[1].capabilities).toMatchObject({ vision: false });
    expect((await adapter().listModels()).length).toBeGreaterThan(2);
    expect(adapter({ ...cfg, region: undefined }, { ...env, AWS_REGION: 'eu-central-1' }).region).toBe('eu-central-1');
    expect(adapter({ ...cfg, region: undefined }, env).region).toBe('us-east-1');
    expect(adapter({ ...cfg, base_url: 'https://vpce-123.bedrock-runtime.us-west-2.vpce.amazonaws.com/' }).endpoint()).toBe('https://vpce-123.bedrock-runtime.us-west-2.vpce.amazonaws.com');
  });
});

// The caching strategy (which markers a request carries) is private (cache-strategy.ts); here only the markers are written.
describe('BedrockAdapter prompt caching markers (cost plan item 1)', () => {
  const prefix = 'NOTE';
  const inline = [
    { role: 'system' as const, content: 'Stable prompt.' },
    { role: 'user' as const, content: 'Where is my order?' },
    { role: 'system' as const, content: `${prefix}\n\nFacts for this turn.`, inline: 'text' as const },
  ];
  const msgs = [inline[0], inline[1], { role: 'system' as const, content: 'Facts for this turn.' }];

  it('with markers, adds cachePoints after the system text and the tools, and sends an inline system message as user text', () => {
    const b = adapter().buildBody({ model: `us.${MODEL}`, messages: inline, tools, cacheMarks: { system: true, tools: true } });
    expect(b.system).toEqual([{ text: 'Stable prompt.' }, { cachePoint: { type: 'default' } }]);
    const toolList = (b.toolConfig as { tools: unknown[] }).tools;
    expect(toolList.at(-1)).toEqual({ cachePoint: { type: 'default' } });
    expect(toolList).toHaveLength(2);
    expect(b.messages).toEqual([{ role: 'user', content: [{ text: 'Where is my order?' }, { text: `${prefix}\n\nFacts for this turn.` }] }]);
  });

  it('without markers, no cachePoints but an inline system message is still user text', () => {
    const b = adapter().buildBody({ model: 'amazon.nova-pro-v1:0', messages: inline, tools });
    expect(b.system).toEqual([{ text: 'Stable prompt.' }]);
    expect((b.toolConfig as { tools: unknown[] }).tools).toHaveLength(1);
    expect(JSON.stringify(b.messages)).toContain(prefix);
  });

  it('without markers or inline messages, behaves as before: no cachePoints, every system message joins system', () => {
    const b = adapter().buildBody({ model: MODEL, messages: msgs, tools });
    expect(b.system).toEqual([{ text: 'Stable prompt.' }, { text: 'Facts for this turn.' }]);
    expect((b.toolConfig as { tools: unknown[] }).tools).toHaveLength(1);
    expect(b.messages).toEqual([{ role: 'user', content: [{ text: 'Where is my order?' }] }]);
  });

  it('maps usage: inputTokens excludes cache reads and writes, so promptTokens adds them (complete and stream)', async () => {
    stubFetch([jsonResponse({ output: { message: { role: 'assistant', content: [{ text: 'ok' }] } }, stopReason: 'end_turn', usage: { inputTokens: 50, outputTokens: 10, totalTokens: 3060, cacheReadInputTokens: 2000, cacheWriteInputTokens: 1000 } })]);
    const res = await adapter().complete({ model: MODEL, messages: msgs });
    expect(res.usage).toEqual({ promptTokens: 3050, completionTokens: 10, totalTokens: 3060, cachedTokens: 2000, cacheWriteTokens: 1000 });

    vi.unstubAllGlobals();
    const bytes = concat([
      event('contentBlockDelta', { contentBlockIndex: 0, delta: { text: 'ok' } }),
      event('messageStop', { stopReason: 'end_turn' }),
      event('metadata', { usage: { inputTokens: 40, outputTokens: 5, totalTokens: 45, cacheReadInputTokens: 1500 } }),
    ]);
    stubFetch([binaryResponse(bytes)]);
    const out: StreamDelta[] = [];
    for await (const d of adapter().stream({ model: MODEL, messages: msgs })) out.push(d);
    expect(out.find((d) => d.type === 'usage')).toEqual({ type: 'usage', usage: { promptTokens: 1540, completionTokens: 5, totalTokens: 1545, cachedTokens: 1500 } });
  });
});
