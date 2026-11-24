import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { OpenAIChatAdapter } from '../src/openai-chat.js';
import { AnthropicAdapter } from '../src/anthropic.js';
import { BedrockAdapter } from '../src/bedrock.js';
import { createAdapter, loadProviders } from '../src/registry.js';
import { ProviderError } from '../src/types.js';

const dirs: string[] = [];
async function folderWith(yaml: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'agentkube-providers-'));
  dirs.push(dir);
  await writeFile(join(dir, 'providers.yaml'), yaml, 'utf8');
  return dir;
}
afterEach(async () => { await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true }))); });

const YAML = `
default: openrouter/meta-llama/llama-3.3-70b-instruct:free
providers:
  openrouter:
    protocol: openai-chat
    base_url: https://openrouter.ai/api/v1
    api_key: \${OPENROUTER_KEY}
    headers:
      HTTP-Referer: http://localhost:4000
      X-Title: AgentKubeApp
  azure:
    protocol: openai-chat
    base_url: https://acme.openai.azure.com/openai/v1
    auth: { type: header, name: api-key }
    api_key: \${AZURE_OPENAI_KEY}
  claude:
    protocol: anthropic-messages
    base_url: https://api.anthropic.com/v1
`;

describe('createAdapter', () => {
  it('builds an openai-chat adapter', () => {
    const a = createAdapter('x', { protocol: 'openai-chat', base_url: 'https://example.test/v1' });
    expect(a).toBeInstanceOf(OpenAIChatAdapter);
    expect(a.id).toBe('x');
  });

  it('builds Anthropic and Bedrock adapters and rejects unknown protocols', () => {
    expect(createAdapter('c', { protocol: 'anthropic-messages', base_url: 'https://api.anthropic.com' })).toBeInstanceOf(AnthropicAdapter);
    expect(createAdapter('b', { protocol: 'bedrock-converse', base_url: '', region: 'us-west-2' })).toBeInstanceOf(BedrockAdapter);
    expect(() => createAdapter('z', { protocol: 'nope' as never, base_url: 'https://x' }))
      .toThrowError(expect.objectContaining({ kind: 'invalid_request', message: expect.stringContaining('unknown protocol') }));
  });
});

describe('loadProviders', () => {
  it('reads providers.yaml, substitutes env, builds adapters and resolves refs', async () => {
    const dir = await folderWith(YAML);
    const reg = await loadProviders(dir, { env: { OPENROUTER_KEY: 'sk-or-1', AZURE_OPENAI_KEY: 'az-1' } });

    expect(reg.file.default).toBe('openrouter/meta-llama/llama-3.3-70b-instruct:free');
    expect(reg.file.providers.openrouter.api_key).toBe('sk-or-1');
    expect([...reg.adapters.keys()].sort()).toEqual(['azure', 'claude', 'openrouter']);
    expect(reg.diagnostics.some((d) => d.level === 'error')).toBe(false);
    // Adapter-declared capabilities surface through resolve(); providers.yaml overrides win.
    expect(reg.resolve('claude/claude-sonnet-5-5')?.capabilities).toMatchObject({ json_schema: false, tools: true, vision: true });

    const def = reg.resolve();
    expect(def?.adapter.id).toBe('openrouter');
    expect(def?.model).toBe('meta-llama/llama-3.3-70b-instruct:free');
    expect(reg.resolve('default')?.model).toBe('meta-llama/llama-3.3-70b-instruct:free');
    expect(reg.resolve('azure/gpt-4o')).toMatchObject({ model: 'gpt-4o' });
    expect(reg.resolve('azure/gpt-4o')?.adapter.id).toBe('azure');
    expect(reg.resolve('claude/claude-sonnet-5-5')?.adapter.id).toBe('claude');
    expect(reg.resolve('nope/model')).toBeNull();
    expect(reg.resolve('no-slash')).toBeNull();

    const headers = (def!.adapter as OpenAIChatAdapter).headers();
    expect(headers.Authorization).toBe('Bearer sk-or-1');
    expect(headers['X-Title']).toBe('AgentKubeApp');
  });

  it('throws not_found when providers.yaml is missing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'agentkube-empty-'));
    dirs.push(dir);
    await expect(loadProviders(dir)).rejects.toMatchObject({ kind: 'not_found' });
  });

  it('throws invalid_request on parse errors', async () => {
    const dir = await folderWith('providers:\n  bad:\n    protocol: openai-chat\n');
    const err = await loadProviders(dir).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).kind).toBe('invalid_request');
    expect((err as ProviderError).message).toContain('needs base_url');
  });
});
