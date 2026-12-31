// The branded result (branding.ts) and the confirm question (confirm.ts): the AgentKube.app header above the command's
// output for a read and a change, errors unchanged, and elicitation before a change: the exact question, accept runs,
// decline does not, a client without elicitation runs as before.
import { describe, expect, it } from 'vitest';
import { z } from 'zod/v3';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { words } from '@agentkubeapp/core';
import { shownJson, TEXT_MAX } from '../src/adapter.js';
import { confirmer, MCP_DOCS_URL, NOT_DONE, runTool, TOOLS, type ToolEntry } from '../src/index.js';

const BASE = 'http://site.test/console';
const SECRET = 'door-secret-for-tests';
const ME = { user: { email: 'ana@acme.test', org: 'acme' }, can: { labels: ['Owner'] }, access: { labels: ['Owner'] } };
const KNOWLEDGE = { agent: 'support', sources: [], available: [{ id: 'faq', name: 'faq', sub: '', chunks: '' }], attach: { allowed: true, title: '' }, detach: { allowed: true, title: '' } };
const ATTACHED = { path: 'agents/support.md', mtime: 1, diagnostics: [], message: 'Attached faq' };
const PROJECTS = { projects: [{ slug: 'marketing', name: 'Marketing' }, { slug: 'default', name: 'Default' }], default: 'default' };
const GOOD = `---
name: short-video-maker
description: Makes short videos
---

# Step 1: Ask for the topic
Ask for the topic.
- else -> resolve
`;

type Answer = { status?: number; body: unknown };
function stubSite(routes: Record<string, Answer>) {
  const calls: Array<{ method: string; path: string }> = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    const path = u.pathname.slice(new URL(BASE).pathname.length);
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push({ method, path });
    const a = routes[`${method} ${path}`] ?? (path === '/api/auth/me' ? { body: ME } : { status: 404, body: { error: 'not found' } });
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}
const attachSite = (projects: Answer = { body: PROJECTS }) => stubSite({ 'GET /api/projects': projects, 'GET /api/agents': { body: [{ name: 'support' }] }, 'GET /api/agents/support/knowledge': { body: KNOWLEDGE }, 'POST /api/agents/support/knowledge/attach': { body: ATTACHED } });
const byName = (n: string): ToolEntry => TOOLS.find((t) => t.name === n)!;
let tokens = 0;
/** A fresh token per run: project names are reused per connection. */
const run = (n: string, input: Record<string, unknown>, site: ReturnType<typeof stubSite>) => runTool(byName(n), input, `tok-${++tokens}`, { base: BASE, secret: SECRET, fetch: site.fetch });
const writes = (site: ReturnType<typeof stubSite>) => site.calls.filter((c) => c.method !== 'GET');
const textOf = (r: CallToolResult) => (r.content[0] as { text: string }).text;

describe('branded result: the AgentKube.app header, then the CLI output unchanged', () => {
  it('a read tool', async () => {
    const r = await run('whoami', {}, stubSite({}));
    expect(r.result.isError).toBeFalsy();
    expect(textOf(r.result)).toBe(`AgentKube.app · Whoami\nRead only · Same as \`aka whoami\` · Docs: ${MCP_DOCS_URL}#whoami\n\n${JSON.stringify(ME)}`);
    expect(r.result.structuredContent).toEqual(ME);
  });
  it('a change in a project: where it was done, by the project\'s name', async () => {
    const site = attachSite();
    const r = await run('attach_knowledge', { name: 'support', source: 'faq', project: 'marketing' }, site);
    expect(textOf(r.result)).toBe(`AgentKube.app · Attach knowledge\nChanges things · Same as \`aka agent <name> knowledge attach <source>\` · Docs: ${MCP_DOCS_URL}#attach_knowledge\nDone in the Marketing project on AgentKube.app.\n\n${JSON.stringify(ATTACHED)}`);
    expect(r.result.structuredContent).toEqual(ATTACHED);
  });
  it('no project given: the connection\'s current project; names unreadable: the slug, else no project', async () => {
    expect(textOf((await run('attach_knowledge', { name: 'support', source: 'faq' }, attachSite())).result).split('\n')[2]).toBe('Done in the Default project on AgentKube.app.');
    expect(textOf((await run('attach_knowledge', { name: 'support', source: 'faq', project: 'marketing' }, attachSite({ status: 403, body: { error: 'insufficient_scope', scope: 'account:read' } }))).result).split('\n')[2]).toBe('Done in the marketing project on AgentKube.app.');
    const r = await run('attach_knowledge', { name: 'support', source: 'faq' }, attachSite({ status: 500, body: {} }));
    expect(r.refusal).toBeUndefined();
    expect(textOf(r.result).split('\n')[2]).toBe('Done on AgentKube.app.');
  });
  it('a change outside projects (the Inbox)', async () => {
    const answer = { item: { id: '42', state: 'approved' } };
    const r = await run('approve_inbox_item', { id: '42' }, stubSite({ 'POST /api/inbox/42/decision': { body: answer } }));
    expect(textOf(r.result).split('\n\n')[0].split('\n')).toEqual(['AgentKube.app · Approve inbox item', `Changes things · Same as \`aka inbox approve <id>\` · Docs: ${MCP_DOCS_URL}#approve_inbox_item`, 'Done on AgentKube.app.']);
    expect(JSON.parse(textOf(r.result).split('\n\n')[1])).toEqual(answer);
  });
});

describe('what an AI app that shows only the text reads (never structuredContent)', () => {
  const long = `${GOOD}${'Ask about the topic again.\n'.repeat(1500)}LAST LINE`;
  it.each([['agents/support.md'], ['skills/refunds/SKILL.md'], ['tools/lookup/TOOL.md']])('get_agent_file: %s, a long file, whole', async (path) => {
    const site = stubSite({ [`GET /api/files/${path}`]: { body: { path, content: long, mtime: 1 } } });
    const r = await run('get_agent_file', { path }, site);
    expect(r.result.isError, textOf(r.result) + JSON.stringify(site.calls)).toBeFalsy();
    expect(textOf(r.result)).toContain('LAST LINE');
    expect(textOf(r.result)).not.toContain('Not complete');
  });
  it('a long list says first that it is not complete, and how much is shown; a short one is as before', () => {
    const rows = Array.from({ length: 1200 }, (_, i) => ({ id: `row-${i}`, text: 'x'.repeat(20) }));
    const total = JSON.stringify({ rows }).length;
    const said = shownJson({ rows });
    expect(said.startsWith(words('account.aiAppCut', 'sdk', { shown: TEXT_MAX.list, total }))).toBe(true);
    expect(said.length).toBeLessThan(TEXT_MAX.list + 300);
    expect(shownJson({ rows }, true)).toBe(JSON.stringify({ rows })); // a file reader shows it whole
    expect(shownJson({ rows: rows.slice(0, 3) })).toBe(JSON.stringify({ rows: rows.slice(0, 3) }));
  });
  it('a file that is not text: its size, not its bytes', () => {
    const said = shownJson({ name: 'a.mp4', size: 9, encoding: 'base64', content: 'QUJDREVG' }, true);
    expect(said).toContain('"size":9'); expect(said).toContain('not text'); expect(said).not.toContain('QUJDREVG');
  });
});

describe('errors stay plain', () => {
  it('a refusal in the site\'s words, no header', async () => {
    const r = await run('approve_inbox_item', { id: '42' }, stubSite({ 'POST /api/inbox/42/decision': { status: 500, body: { error: 'the workspace is not reachable' } } }));
    expect(r.result.isError).toBe(true);
    expect(textOf(r.result)).not.toContain('AgentKube.app ·');
    expect(textOf(r.result)).toContain('the workspace is not reachable');
  });
  it('insufficient_scope and sign in again: the same text and refusal as before', async () => {
    const scope = await run('approve_inbox_item', { id: '42' }, stubSite({ 'POST /api/inbox/42/decision': { status: 403, body: { error: 'insufficient_scope', scope: 'inbox:decide' } } }));
    expect(scope.refusal).toEqual({ status: 403, scope: 'inbox:decide' });
    expect(scope.result).toEqual({ content: [{ type: 'text', text: words('account.aiAppNeedsScope', 'sdk', { label: 'Work your Inbox' }) }], isError: true });
    const signIn = await run('approve_inbox_item', { id: '42' }, stubSite({ 'POST /api/inbox/42/decision': { status: 401, body: { error: 'unauthorized' } } }));
    expect(signIn.refusal).toEqual({ status: 401 });
    expect(signIn.result).toEqual({ content: [{ type: 'text', text: words('account.aiAppSignIn', 'sdk') }], isError: true });
  });
  it('a name refused before anything is sent: no header, no question', async () => {
    const site = attachSite();
    const r = await run('attach_knowledge', { name: '--yes', source: 'faq' }, site);
    expect(r.result.isError).toBe(true);
    expect(textOf(r.result)).not.toContain('AgentKube.app ·');
    expect(site.calls).toEqual([]);
  });
});

/** An MCP client and the tools over an in-memory pair; the client answers each question with `answer`. */
async function connected(site: ReturnType<typeof stubSite>, elicitation: boolean, answer: 'accept' | 'decline' | 'cancel' = 'accept') {
  const asked: Array<Record<string, unknown>> = [];
  const s = new McpServer({ name: 'agentkubeapp', version: '0.0.0' });
  const token = `tok-${++tokens}`;
  for (const t of TOOLS) {
    s.registerTool(t.name, { inputSchema: { ...t.input, ...(t.project ? { project: z.string().optional() } : {}) } }, async (args: Record<string, unknown>, extra) =>
      (await runTool(t, args, token, { base: BASE, secret: SECRET, fetch: site.fetch }, confirmer(s.server, extra.requestId))).result);
  }
  const c = new Client({ name: 'chat-app', version: '1' }, { capabilities: elicitation ? { elicitation: {} } : {} });
  if (elicitation) c.setRequestHandler(ElicitRequestSchema, async (req) => { asked.push(req.params as Record<string, unknown>); return { action: answer }; });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([s.connect(a), c.connect(b)]);
  const call = async (name: string, args: Record<string, unknown>) => (await c.callTool({ name, arguments: args })) as CallToolResult;
  return { call, asked, close: () => Promise.all([c.close(), s.close()]) };
}

describe('confirm question (elicitation) before a change', () => {
  it('asks "… in the <Project> project on AgentKube.app?"; decline: nothing runs, a plain "Not done"', async () => {
    const site = stubSite({ 'GET /api/projects': { body: PROJECTS } });
    const m = await connected(site, true, 'decline');
    const r = await m.call('save_agent_file', { name: 'short-video-maker', markdown: GOOD, project: 'marketing' });
    expect(m.asked).toEqual([{ mode: 'form', message: 'Save agent file for short-video-maker in the Marketing project on AgentKube.app?', requestedSchema: { type: 'object', properties: {} } }]);
    expect(r.isError).toBeFalsy();
    expect(r.content).toEqual([{ type: 'text', text: NOT_DONE }]);
    expect(NOT_DONE).toBe('Not done: you said no.');
    expect(writes(site)).toEqual([]);
    await m.close();
  });
  it('cancel: nothing runs', async () => {
    const site = attachSite();
    const m = await connected(site, true, 'cancel');
    expect((await m.call('attach_knowledge', { name: 'support', source: 'faq' })).content).toEqual([{ type: 'text', text: NOT_DONE }]);
    expect(writes(site)).toEqual([]);
    await m.close();
  });
  it('accept: the command runs, the branded result back', async () => {
    const site = attachSite();
    const m = await connected(site, true, 'accept');
    const r = await m.call('attach_knowledge', { name: 'support', source: 'faq', project: 'marketing' });
    expect(m.asked.map((q) => q.message)).toEqual(['Attach knowledge faq for support in the Marketing project on AgentKube.app?']);
    expect(writes(site).map((c) => c.path)).toEqual(['/api/agents/support/knowledge/attach']);
    expect(textOf(r)).toContain('Done in the Marketing project on AgentKube.app.');
    await m.close();
  });
  it('a destructive tool outside projects: asked, ending "on AgentKube.app?"', async () => {
    const site = stubSite({ 'POST /api/inbox/42/decision': { body: { item: { id: '42' } } } });
    const m = await connected(site, true, 'accept');
    await m.call('approve_inbox_item', { id: '42' });
    expect(m.asked.map((q) => q.message)).toEqual(['Approve inbox item 42 on AgentKube.app?']);
    expect(writes(site).length).toBe(1);
    await m.close();
  });
  it('a read tool is never asked', async () => {
    const m = await connected(stubSite({}), true, 'decline');
    const r = await m.call('whoami', {});
    expect(m.asked).toEqual([]);
    expect(textOf(r)).toContain(JSON.stringify(ME));
    await m.close();
  });
  it('a client without elicitation: runs as today, no question', async () => {
    const site = attachSite();
    const m = await connected(site, false);
    const r = await m.call('attach_knowledge', { name: 'support', source: 'faq' });
    expect(m.asked).toEqual([]);
    expect(writes(site).map((c) => c.path)).toEqual(['/api/agents/support/knowledge/attach']);
    expect(r.isError).toBeFalsy();
    await m.close();
  });
});
