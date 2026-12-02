// parallelToolCalls: false asks for at most one tool call per reply.
import { describe, expect, it } from 'vitest';
import type { ProviderConfig } from '@agentkubeapp/spec';
import { AnthropicAdapter } from '../src/anthropic.js';
import { OpenAIChatAdapter } from '../src/openai-chat.js';

const anthropic = () => new AnthropicAdapter('claude', { protocol: 'anthropic-messages', base_url: 'https://api.anthropic.com/', api_key: 'sk-ant-test' } as ProviderConfig);
const openai = () => new OpenAIChatAdapter('openai', { protocol: 'openai-chat', base_url: 'https://api.openai.com/v1/', api_key: 'sk-test' } as ProviderConfig);
const tools = [{ name: 'write', description: 'Write', parameters: { type: 'object', properties: {} } }];
const ask = (extra: Record<string, unknown> = {}) => ({ model: 'm', messages: [{ role: 'user' as const, content: 'Hi' }], tools, ...extra });

describe('parallelToolCalls → providers', () => {
  it('Anthropic: auto choice with disable_parallel_tool_use; unset leaves the request as before', () => {
    expect(anthropic().buildBody(ask({ parallelToolCalls: false }), false).tool_choice).toEqual({ type: 'auto', disable_parallel_tool_use: true });
    expect(anthropic().buildBody(ask({ parallelToolCalls: false, toolChoice: 'required' }), false).tool_choice).toEqual({ type: 'any', disable_parallel_tool_use: true });
    expect(anthropic().buildBody(ask(), false)).not.toHaveProperty('tool_choice');
  });

  it('Anthropic with thinking: the forced tool is dropped, one call per reply stays', () => {
    const b = anthropic().buildBody(ask({ parallelToolCalls: false, toolChoice: 'required', effort: 'standard' }), false);
    expect(b.tool_choice).toEqual({ type: 'auto', disable_parallel_tool_use: true });
  });

  it('OpenAI-compatible: parallel_tool_calls false', () => {
    expect(openai().buildBody(ask({ parallelToolCalls: false }), false).parallel_tool_calls).toBe(false);
    expect(openai().buildBody(ask(), false)).not.toHaveProperty('parallel_tool_calls');
  });
});
