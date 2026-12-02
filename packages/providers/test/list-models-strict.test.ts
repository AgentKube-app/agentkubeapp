// Step 2, package 2-13 (S2-59): the live check asks strictly, so a provider that cannot be reached is "not reachable"
// rather than "connected" on its configured models. Without `strict`, the model list falls back as before.
import { afterEach, describe, expect, it } from 'vitest';
import { vi } from 'vitest';
import type { ProviderConfig } from '@agentkubeapp/spec';
import { OpenAIChatAdapter } from '../src/openai-chat.js';
import { AnthropicAdapter } from '../src/anthropic.js';
import { GeminiAdapter } from '../src/gemini.js';
import { jsonResponse, stubFetch } from './helpers.js';

const down = () => Array.from({ length: 6 }, () => new TypeError('fetch failed: ECONNREFUSED'));
const noSleep = { retry: { sleep: async () => {}, attempts: 1, baseMs: 1 } };
afterEach(() => { vi.unstubAllGlobals(); });

const cases: Array<[string, () => { listModels(o?: { strict?: boolean }): Promise<Array<{ id: string }>> }]> = [
  ['openai-chat', () => new OpenAIChatAdapter('fake', { protocol: 'openai-chat', base_url: 'http://fake-ai:8080/v1', api_key: 'k', models: ['fake-model'] } as ProviderConfig, noSleep as never)],
  ['anthropic', () => new AnthropicAdapter('claude', { protocol: 'anthropic-messages', base_url: 'https://api.anthropic.com/', api_key: 'k', models: ['claude-x'] } as ProviderConfig, noSleep as never)],
  ['gemini', () => new GeminiAdapter('gem', { protocol: 'gemini', base_url: 'https://generativelanguage.googleapis.com/v1beta', api_key: 'k', models: ['gemini-x'] } as ProviderConfig, noSleep as never)],
];

describe('S2-59: listModels({ strict }) on an unreachable provider', () => {
  for (const [name, make] of cases) {
    it(`${name}: strict throws; not strict falls back to the configured models (as before)`, async () => {
      stubFetch(down());
      await expect(make().listModels({ strict: true })).rejects.toThrow();
      vi.unstubAllGlobals();
      stubFetch(down());
      expect((await make().listModels()).length).toBeGreaterThan(0);
    });
  }
  it('openai-chat: a reachable server with no list still falls back under strict (it was reached)', async () => {
    stubFetch([jsonResponse({ error: 'not found' }, { status: 404 })]);
    expect((await cases[0][1]().listModels({ strict: true })).map((m) => m.id)).toEqual(['fake-model']);
  });
});
