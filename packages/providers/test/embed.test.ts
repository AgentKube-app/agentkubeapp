import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProviderConfig } from '@agentkubeapp/spec';
import { OpenAIChatAdapter, OPENAI_DEFAULT_EMBEDDING_MODEL } from '../src/openai-chat.js';
import { GeminiAdapter, GEMINI_DEFAULT_EMBEDDING_MODEL } from '../src/gemini.js';
import { ProviderError } from '../src/types.js';
import { jsonResponse, stubFetch } from './helpers.js';

afterEach(() => { vi.unstubAllGlobals(); });

const openai: ProviderConfig = { protocol: 'openai-chat', base_url: 'https://api.openai.com/v1', api_key: 'sk-test' };
const gemini: ProviderConfig = { protocol: 'gemini', base_url: 'https://generativelanguage.googleapis.com/v1beta', api_key: 'AIza' };
const retry = { retry: { sleep: async () => {}, attempts: 1 } };

describe('embed', () => {
  it('openai-chat posts /embeddings with the default model and returns vectors in input order', async () => {
    const { calls } = stubFetch([jsonResponse({ data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }] })]);
    const a = new OpenAIChatAdapter('openai', openai, retry);
    const v = await a.embed(['first', 'second']);
    expect(v).toEqual([[1, 0], [0, 1]]);
    expect(calls[0].url).toBe('https://api.openai.com/v1/embeddings');
    expect(calls[0].body).toEqual({ model: OPENAI_DEFAULT_EMBEDDING_MODEL, input: ['first', 'second'] });
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test');
  });

  it('openai-chat: embedding_model from config, an explicit model wins, empty input makes no call, a short answer is an error', async () => {
    const { calls } = stubFetch([jsonResponse({ data: [{ index: 0, embedding: [1] }] }), jsonResponse({ data: [{ index: 0, embedding: [1] }] }), jsonResponse({ data: [] })]);
    const a = new OpenAIChatAdapter('openai', { ...openai, embedding_model: 'text-embedding-3-large' }, retry);
    expect(await a.embed([])).toEqual([]);
    await a.embed(['x']);
    expect(calls[0].body?.model).toBe('text-embedding-3-large');
    await a.embed(['x'], 'custom-embed');
    expect(calls[1].body?.model).toBe('custom-embed');
    await expect(a.embed(['x'])).rejects.toThrow(/returned 0 vectors for 1 texts/);
  });

  it('openai-chat maps an HTTP error to a ProviderError', async () => {
    stubFetch([jsonResponse({ error: { message: 'bad key' } }, { status: 401 })]);
    const a = new OpenAIChatAdapter('openai', openai, retry);
    const err = await a.embed(['x']).catch((e) => e as ProviderError);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).kind).toBe('auth');
  });

  it('gemini posts batchEmbedContents with one request per text and the default model', async () => {
    const { calls } = stubFetch([jsonResponse({ embeddings: [{ values: [0.1, 0.2] }, { values: [0.3, 0.4] }] })]);
    const a = new GeminiAdapter('gemini', gemini, retry);
    const v = await a.embed(['a', 'b']);
    expect(v).toEqual([[0.1, 0.2], [0.3, 0.4]]);
    expect(calls[0].url).toBe(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_DEFAULT_EMBEDDING_MODEL}:batchEmbedContents`);
    expect(calls[0].body).toEqual({ requests: [
      { model: `models/${GEMINI_DEFAULT_EMBEDDING_MODEL}`, content: { parts: [{ text: 'a' }] }, outputDimensionality: 768 },
      { model: `models/${GEMINI_DEFAULT_EMBEDDING_MODEL}`, content: { parts: [{ text: 'b' }] }, outputDimensionality: 768 },
    ] });
    expect((calls[0].init.headers as Record<string, string>)['x-goog-api-key']).toBe('AIza');
  });

  it('gemini honors the model argument and rejects a mismatched count', async () => {
    const { calls } = stubFetch([jsonResponse({ embeddings: [{ values: [1] }] }), jsonResponse({ embeddings: [] })]);
    const a = new GeminiAdapter('gemini', gemini, retry);
    await a.embed(['x'], 'text-embedding-004');
    expect(calls[0].url).toContain('/models/text-embedding-004:batchEmbedContents');
    await expect(a.embed(['x'])).rejects.toThrow(/returned 0 vectors/);
  });
});
