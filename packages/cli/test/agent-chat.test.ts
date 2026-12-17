// Run in the chat against a mock of the API: `aka agent <name> chat-setup`, `aka conversation <id> turn|tool|knowledge|setup`
// call the same core routes as the SDK and the MCP tools: the conversations' and knowledge's own routes.
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadOrCreateKey, updateConfig } from '@agentkubeapp/core';
import { main, type Io } from '../src/cli.js';

type Reply = { status?: number; json?: unknown };
let server: Server; let base: string; let home: string;
let routes: Record<string, (body: unknown) => Reply>;
let seen: Array<{ method: string; path: string; body: unknown }>;

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-chat-'));
  loadOrCreateKey(home);
  routes = {}; seen = [];
  server = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d)); req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const p = url.pathname.replace(/^\/console/, '');
      const body = raw ? JSON.parse(raw) : undefined;
      seen.push({ method: req.method ?? '', path: p, body });
      const h = routes[`${req.method} ${p}`];
      const r: Reply = h ? h(body) : { status: 404, json: { error: `no route ${req.method} ${p}` } };
      res.writeHead(r.status ?? 200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r.json ?? {}));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/console`;
  updateConfig({ base, token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
});
afterEach(() => { server.close(); rmSync(home, { recursive: true, force: true }); });

function io(): Io & { stdout: string; stderr: string } {
  const o = { stdout: '', stderr: '', out: (t: string) => { o.stdout += t; }, err: (t: string) => { o.stderr += t; }, ask: async () => null, open: () => undefined, onInterrupt: () => () => undefined, env: { AGENTKUBEAPP_HOME: home } as NodeJS.ProcessEnv };
  return o;
}
const SETUP = { agent: { name: 'shop', title: 'Takes orders', type: 'custom' }, setup: { steps: '# Step 1: Help', skills: [], tools: [{ name: 'lookup-order', description: 'Finds an order', inputs: {} }], knowledge: [{ name: 'help' }] }, note: 'Agent setup from AgentKube.app, written by your organization.' };
// the site's answers: the agent's name, its setup with title and type (POST /api/sessions, GET …/context)
const SITE = { agent: 'shop', setup: { title: 'Takes orders', type: 'custom', ...SETUP.setup }, note: SETUP.note };

describe('run in the chat from the CLI', () => {
  it('chat-setup starts the conversation and prints the setup', async () => {
    routes['POST /api/sessions'] = () => ({ status: 201, json: { id: 'c1', source: 'cli', settings: { model: 'caller' }, conversation: 'c1', ...SITE } });
    const t = io();
    expect(await main(['agent', 'shop', 'chat-setup'], t)).toBe(0);
    expect(seen).toMatchObject([{ method: 'POST', path: '/api/sessions', body: { agent: 'shop', settings: { model: 'caller' } } }]);
    expect(t.stdout).toContain('Conversation c1 started');
    expect(t.stdout).toContain('lookup-order: Finds an order');
    const j = io();
    expect(await main(['agent', 'shop', 'chat-setup', '--json'], j)).toBe(0);
    expect(JSON.parse(j.stdout)).toEqual({ conversation: 'c1', ...SETUP });
  });

  it('turn, tool, knowledge and setup call their routes', async () => {
    routes['POST /api/sessions/c1/messages'] = () => ({ status: 201, json: { ok: true } });
    routes['POST /api/sessions/c1/tools/lookup-order'] = () => ({ json: { ok: true, output: 'found A-1' } });
    routes['POST /api/sessions/c1/tools/charge-card'] = () => ({ status: 202, json: { waiting: { action: 'act_1', inboxItem: 'i1', title: 'Run charge-card (shop)' } } });
    routes['POST /api/knowledge/test'] = () => ({ json: { passages: [{ source: 'help', path: 'a.md', text: 'Refunds take 5 days.', score: 0.9 }] } });
    routes['GET /api/sessions/c1/context'] = () => ({ json: { sections: [], totalChars: 0, approxTokens: 0, ...SITE } });
    let t = io();
    expect(await main(['conversation', 'c1', 'turn', '--role', 'user', 'Where is A-1?'], t)).toBe(0);
    expect(t.stdout).toContain('Turn saved.');
    t = io();
    expect(await main(['conversation', 'c1', 'tool', 'lookup-order', '--args', '{"order":"A-1"}'], t)).toBe(0);
    expect(t.stdout).toContain('found A-1');
    t = io();
    expect(await main(['conversation', 'c1', 'tool', 'charge-card', '--args', '{"amount":"10"}'], t)).toBe(0);
    expect(t.stdout).toContain('Waiting for approval in the Inbox: Run charge-card (shop)');
    expect(t.stdout).toContain('After it is approved, AgentKube.app runs the tool; its result shows in `aka conversation c1 setup`');
    t = io();
    expect(await main(['conversation', 'c1', 'knowledge', 'refund'], t)).toBe(0);
    expect(t.stdout).toContain('Refunds take 5 days.');
    expect(await main(['conversation', 'c1', 'knowledge', 'refund', '--top', '3'], io())).toBe(0);
    expect(await main(['conversation', 'c1', 'knowledge', 'refund', '--top', '99'], io())).toBe(2);
    t = io();
    expect(await main(['conversation', 'c1', 'setup'], t)).toBe(0);
    expect(t.stdout).toContain('Takes orders');
    routes['GET /api/sessions/c1/context'] = () => ({ json: { ...SITE, pending: [{ tool: 'charge-card', state: 'done', output: 'charged 10' }] } });
    t = io();
    expect(await main(['conversation', 'c1', 'setup'], t)).toBe(0);
    expect(t.stdout).toContain('Tool results since your last saved turn');
    expect(t.stdout).toContain('charged 10');
    expect(seen.map((s) => [s.method, s.path, s.body])).toEqual([
      ['POST', '/api/sessions/c1/messages', { text: 'Where is A-1?', role: 'user' }],
      ['POST', '/api/sessions/c1/tools/lookup-order', { args: { order: 'A-1' } }],
      ['POST', '/api/sessions/c1/tools/charge-card', { args: { amount: '10' } }],
      ['POST', '/api/knowledge/test', { query: 'refund', conversation: 'c1' }],
      ['POST', '/api/knowledge/test', { query: 'refund', conversation: 'c1', k: 3 }],
      ['GET', '/api/sessions/c1/context', undefined],
      ['GET', '/api/sessions/c1/context', undefined],
    ]);
  });

  it('bad role or bad --args is a usage error; nothing is sent', async () => {
    expect(await main(['conversation', 'c1', 'turn', '--role', 'system', 'x'], io())).toBe(2);
    expect(await main(['conversation', 'c1', 'tool', 'lookup-order', '--args', 'not json'], io())).toBe(2);
    expect(seen).toEqual([]);
  });
});
