// The tool card (MCP Apps): one ui:// resource, named by every tool, its data in each result's _meta, the text untouched.
import { describe, expect, it } from 'vitest';
import { CARD_HTML, CARD_META_KEY, CARD_MIME, CARD_URI, createDoor, MCP_DOCS_URL, TOOLS, cardDataOf, titleOf } from '../src/index.js';

const BASE = 'http://site.test/console';
const PUBLIC = 'https://agentkube.app';
const ME = { user: { email: 'ana@acme.test', org: 'acme' }, oauth: { scopes: ['account:read', 'agents:read', 'agents:write', 'inbox:read', 'inbox:decide'], app: 'Claude' } };
const site = (async (input: RequestInfo | URL) => (String(input) === `${BASE}/api/auth/me`
  ? new Response(JSON.stringify(ME), { status: 200, headers: { 'content-type': 'application/json' } })
  : new Response('{"error":"not found"}', { status: 404 }))) as typeof fetch;
const door = () => createDoor({ base: BASE, secret: 's', publicUrl: PUBLIC, fetch: site });
const rpc = async (method: string, params: unknown = {}) => {
  const res = await door().fetch(new Request(`${PUBLIC}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer live' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }));
  expect(res.status).toBe(200);
  return ((await res.json()) as { result: Record<string, unknown> }).result;
};

describe('tool card', () => {
  it('resources/list has the card with the MCP Apps type', async () => {
    const r = await rpc('resources/list') as { resources: Array<{ uri: string; mimeType: string }> };
    expect(r.resources).toEqual([expect.objectContaining({ uri: 'ui://agentkube.app/card.html', mimeType: 'text/html;profile=mcp-app' })]);
  });
  it('resources/read: one page with the logo and the name, loading nothing', async () => {
    const r = await rpc('resources/read', { uri: CARD_URI }) as { contents: Array<{ uri: string; mimeType: string; text: string }> };
    expect(r.contents).toHaveLength(1);
    const html = r.contents[0].text;
    expect(r.contents[0].mimeType).toBe(CARD_MIME);
    expect(html).toBe(CARD_HTML);
    expect(html).toContain('<svg class="logo"');
    expect(html).toContain('AgentKube.app');
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toMatch(/\b(src|href)\s*=\s*["'](?!#)/);
    expect(html).not.toMatch(/url\(|@import/);
  });
  it('every tool names the card in _meta.ui.resourceUri', async () => {
    const r = await rpc('tools/list') as { tools: Array<{ name: string; _meta?: { ui?: { resourceUri?: string } } }> };
    expect(r.tools).toHaveLength(TOOLS.length);
    for (const t of r.tools) expect(t._meta?.ui?.resourceUri, t.name).toBe(CARD_URI);
  });
  it('a result carries the card data in _meta; text and structuredContent as before', async () => {
    const r = await rpc('tools/call', { name: 'whoami', arguments: {} }) as { content: Array<{ text: string }>; structuredContent: unknown; _meta: Record<string, unknown> };
    expect(r.structuredContent).toEqual(ME);
    // the command's output after the AgentKube.app header (branding.ts)
    expect(JSON.parse(r.content[r.content.length - 1].text.split('\n\n').slice(1).join('\n\n'))).toEqual(ME);
    expect(r._meta[CARD_META_KEY]).toEqual({
      title: 'Whoami', does: expect.stringMatching(/^Who and where you are/), effect: 'read', aka: 'aka whoami',
      docs: `${MCP_DOCS_URL}#whoami`, summary: 'Done.', error: false, from: 'Claude',
    });
  });
  it('a change tool: Changes things, its CLI form and what was saved where', () => {
    const t = TOOLS.find((x) => x.name === 'save_agent_file')!;
    const d = cardDataOf(t, { name: 'short-video-maker', markdown: '', project: 'Marketing' }, { content: [], structuredContent: {} });
    expect(d).toMatchObject({ title: 'Save agent file', effect: 'change', aka: titleOf(t), summary: 'Saved agents/short-video-maker.md in Marketing.', error: false });
    expect(cardDataOf(t, { name: 'x', markdown: '' }, { content: [{ type: 'text', text: 'no' }], isError: true }).summary).toBe('Not done. The answer says why.');
  });
});
