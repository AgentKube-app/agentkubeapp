// Files in chat (phase C): the `document` content part (a PDF) in every adapter.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProviderConfig } from '@agentkubeapp/spec';
import { AnthropicAdapter } from '../src/anthropic.js';
import { BedrockAdapter, converseDocName } from '../src/bedrock.js';
import { GeminiAdapter } from '../src/gemini.js';
import { OpenAIChatAdapter } from '../src/openai-chat.js';
import type { Message } from '../src/types.js';
import { fixture, jsonResponse, stubFetch } from './helpers.js';

const noSleep = { sleep: async () => {} };
const retry = { retry: { ...noSleep, attempts: 1, baseMs: 1 } };
const PDF = Buffer.from('%PDF-1.4 tiny').toString('base64');

const messages: Message[] = [
  { role: 'system', content: 'Be brief.' },
  { role: 'user', content: [{ type: 'text', text: 'What does this say?' }, { type: 'document', mediaType: 'application/pdf', data: PDF, name: 'Q3 report_final.pdf' }] },
];

afterEach(() => { vi.unstubAllGlobals(); });

describe('document content part', () => {
  it('Anthropic: a base64 document block with the file name as title', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('anthropic-completion-text.json'))]);
    const cfg: ProviderConfig = { protocol: 'anthropic-messages', base_url: 'https://api.anthropic.com/', api_key: 'sk-ant-test' };
    await new AnthropicAdapter('claude', cfg, retry).complete({ model: 'claude-sonnet-5-5', messages });
    const content = (calls[0].body!.messages as Array<{ content: unknown[] }>)[0].content;
    expect(content).toEqual([
      { type: 'text', text: 'What does this say?' },
      { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: PDF }, title: 'Q3 report_final.pdf' },
    ]);
  });

  it('Bedrock Converse: a document block with a name Converse accepts', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('bedrock-converse-text.json'))]);
    const cfg: ProviderConfig = { protocol: 'bedrock-converse', base_url: '', region: 'us-west-2' };
    const env = { AWS_ACCESS_KEY_ID: 'AKIDEXAMPLE', AWS_SECRET_ACCESS_KEY: 'secret' };
    await new BedrockAdapter('bedrock', cfg, { ...retry, env, now: () => new Date('2024-01-01T00:00:00Z') }).complete({ model: 'anthropic.claude-haiku-4-5-20251001-v1:0', messages });
    const content = (calls[0].body!.messages as Array<{ content: unknown[] }>)[0].content;
    expect(content[1]).toEqual({ document: { format: 'pdf', name: 'Q3 report final', source: { bytes: PDF } } });
    expect(converseDocName('a..b__c  (1).pdf')).toBe('a b c (1)');
    expect(converseDocName(undefined)).toBe('document');
  });

  it('Gemini: inline data with the PDF media type', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('gemini-completion-text.json'))]);
    const cfg: ProviderConfig = { protocol: 'gemini', base_url: 'https://generativelanguage.googleapis.com/v1beta/', api_key: 'AIza-test' };
    await new GeminiAdapter('gemini', cfg, retry).complete({ model: 'gemini-3-flash', messages });
    const parts = (calls[0].body!.contents as Array<{ parts: unknown[] }>)[0].parts;
    expect(parts[1]).toEqual({ inlineData: { mimeType: 'application/pdf', data: PDF } });
  });

  it('OpenAI-protocol adapters: a text note that the model cannot read PDFs, never the bytes', async () => {
    const { calls } = stubFetch([jsonResponse(fixture('completion-text.json'))]);
    const cfg: ProviderConfig = { protocol: 'openai-chat', base_url: 'https://openrouter.ai/api/v1/', api_key: 'sk-or-test' };
    await new OpenAIChatAdapter('openrouter', cfg, retry).complete({ model: 'openai/gpt-5', messages });
    const content = (calls[0].body!.messages as Array<{ content: unknown }>)[1].content as Array<{ type: string; text?: string }>;
    expect(content[1].type).toBe('text');
    expect(content[1].text).toMatch(/Q3 report_final\.pdf.*cannot read PDFs/);
    expect(JSON.stringify(calls[0].body)).not.toContain(PDF);
  });
});
