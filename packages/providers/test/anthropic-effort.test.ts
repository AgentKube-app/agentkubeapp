// Harness v2: the conversation's Complexity (effort) reaches the Messages API; thinking blocks go back with a tool loop.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProviderConfig } from '@agentkubeapp/spec';
import { AnthropicAdapter } from '../src/anthropic.js';
import { fixture, jsonResponse, stubFetch } from './helpers.js';

const cfg: ProviderConfig = { protocol: 'anthropic-messages', base_url: 'https://api.anthropic.com/', api_key: 'sk-ant-test' };
const adapter = () => new AnthropicAdapter('claude', cfg, { retry: { sleep: async () => {}, attempts: 2, baseMs: 1 } });
const tools = [{ name: 'reply', description: 'Reply', parameters: { type: 'object', properties: { text: { type: 'string' } } } }];
const ask = (effort?: 'low' | 'standard' | 'high') => ({ model: 'claude-opus-5-5', messages: [{ role: 'user' as const, content: 'Hi' }], tools, toolChoice: { name: 'reply' }, temperature: 0.2, maxTokens: 1000, ...(effort ? { effort } : {}) });

afterEach(() => { vi.unstubAllGlobals(); });

describe('effort → Anthropic', () => {
  it('no effort: the request is as before', () => {
    const b = adapter().buildBody(ask(), false);
    expect(b).not.toHaveProperty('thinking');
    expect(b).not.toHaveProperty('output_config');
    expect(b.temperature).toBe(0.2);
    expect(b.tool_choice).toEqual({ type: 'tool', name: 'reply' });
  });

  it('low: low effort, no thinking, the forced tool stays', () => {
    const b = adapter().buildBody(ask('low'), false);
    expect(b.output_config).toEqual({ effort: 'low' });
    expect(b).not.toHaveProperty('thinking');
    expect(b.tool_choice).toEqual({ type: 'tool', name: 'reply' });
  });

  it('standard and high: adaptive thinking with medium / high effort; no temperature, the forced tool becomes an instruction', () => {
    const s = adapter().buildBody(ask('standard'), false);
    expect(s.output_config).toEqual({ effort: 'medium' });
    expect(s.thinking).toEqual({ type: 'adaptive' });
    expect(s).not.toHaveProperty('temperature');
    expect(s).not.toHaveProperty('tool_choice');
    expect(String(s.system)).toContain('`reply` tool');
    expect(s.max_tokens).toBe(16_000);
    const h = adapter().buildBody(ask('high'), false);
    expect(h.output_config).toEqual({ effort: 'high' });
    expect(h.max_tokens).toBe(32_000);
  });

  it('a model that refuses the effort setting is asked again without it', async () => {
    const refused = jsonResponse({ type: 'error', error: { type: 'invalid_request_error', message: 'output_config.effort: Extra inputs are not permitted' } }, { status: 400 });
    const { calls } = stubFetch([refused, jsonResponse(fixture('anthropic-completion-text.json'))]);
    const res = await adapter().complete({ model: 'claude-old-effort', messages: [{ role: 'user', content: 'Hi' }], effort: 'low' });
    expect(res.text).toBeTruthy();
    expect(calls).toHaveLength(2);
    expect(calls[1].body).not.toHaveProperty('output_config');
  });

  it('thinking blocks come back on the first tool call and are replayed before its tool_use', async () => {
    const withThinking = { content: [{ type: 'thinking', thinking: '', signature: 'sig-1' }, { type: 'tool_use', id: 'tu_1', name: 'render', input: { html: '<p>' } }], stop_reason: 'tool_use', usage: { input_tokens: 1, output_tokens: 1 } };
    const { calls } = stubFetch([jsonResponse(withThinking), jsonResponse(fixture('anthropic-completion-text.json'))]);
    const a = adapter();
    const res = await a.complete({ model: 'claude-opus-5-5', messages: [{ role: 'user', content: 'Make it' }], tools, effort: 'high' });
    expect(res.toolCalls[0].providerMeta?.anthropicThinking).toEqual([{ type: 'thinking', thinking: '', signature: 'sig-1' }]);
    await a.complete({ model: 'claude-opus-5-5', messages: [{ role: 'user', content: 'Make it' }, { role: 'assistant', content: '', toolCalls: res.toolCalls }, { role: 'tool', toolCallId: 'tu_1', content: 'ok' }], tools, effort: 'high' });
    const wire = calls[1].body?.messages as Array<{ role: string; content: Array<{ type: string }> }>;
    expect(wire[1].content.map((b) => b.type)).toEqual(['thinking', 'tool_use']);
  });
});
