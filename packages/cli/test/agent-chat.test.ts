// Run in the chat against a mock of the API: `aka agent <name> chat-setup`, `aka conversation <id> turn|tool|knowledge|setup`
// call the same core routes as the SDK and the MCP tools: the conversations' and knowledge's own routes.
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadOrCreateKey, updateConfig } from '@agentkubeapp/core';
import { main, type Io } from '../src/cli.js';
import { stripAnsi } from '../src/ui/index.js';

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

describe('chat-setup when a chat is already open', () => {
  const OPEN = { created: false, open: { conversation: 'c9', app: 'Codex', updated: new Date(Date.now() - 720_000).toISOString(), last: 'Make the header blue and move the big button to the left of the page, please' } };
  const LEAD = { created: false, lead: { conversation: 'c8', agent: 'boss', app: 'Claude Code', updated: new Date().toISOString() } };
  // a real terminal: colour codes are left out of what the test reads
  const wide = () => { const t = Object.assign(io(), { columns: 80, tty: true }); t.out = (s) => { t.stdout += stripAnsi(s); }; return t; };

  it('names it and the exact next commands, starts nothing, exits 1, within 80 columns', async () => {
    routes['POST /api/sessions'] = () => ({ json: OPEN });
    const t = wide();
    expect(await main(['agent', 'shop', 'chat-setup'], t)).toBe(1);
    for (const s of ['No new chat started: you already have an open chat with shop.', 'c9', 'Codex', 'Make the header blue']) expect(t.stdout).toContain(s);
    const lines = t.stdout.split('\n').map((l) => l.trim());
    expect(lines).toContain('aka conversation c9 setup');
    expect(lines).toContain('aka agent shop chat-setup --new');
    for (const l of t.stdout.split('\n')) expect(l.length, l).toBeLessThanOrEqual(80);
    expect(seen.filter((s) => s.method === 'POST')).toHaveLength(1);
  });
  it('the open chat of its team\'s lead: start it there with --parent', async () => {
    routes['POST /api/sessions'] = () => ({ json: LEAD });
    const t = wide();
    expect(await main(['agent', 'shop', 'chat-setup'], t)).toBe(1);
    expect(t.stdout).toContain('shop works for boss');
    expect(t.stdout.split('\n').map((l) => l.trim())).toContain('aka agent shop chat-setup --parent c8');
    for (const l of t.stdout.split('\n')) expect(l.length, l).toBeLessThanOrEqual(80);
  });
  it('--json: the answer as it is, exit 1', async () => {
    routes['POST /api/sessions'] = () => ({ json: OPEN });
    const t = io();
    expect(await main(['agent', 'shop', 'chat-setup', '--json'], t)).toBe(1);
    expect(JSON.parse(t.stdout)).toEqual(OPEN);
  });
  it('--new and --parent do not ask', async () => {
    routes['POST /api/sessions'] = () => ({ status: 201, json: { id: 'c1', conversation: 'c1', ...SITE } });
    expect(await main(['agent', 'shop', 'chat-setup', '--new'], io())).toBe(0);
    expect(await main(['agent', 'shop', 'chat-setup', '--parent', 'm1', '--new'], io())).toBe(0);
    expect(seen.filter((s) => s.method === 'POST').map((s) => s.body)).toEqual([{ agent: 'shop', settings: { model: 'caller' } }, { agent: 'shop', settings: { model: 'caller' }, parent: 'm1' }]);
  });
  it('another app\'s message prints on one line, without its control characters', async () => {
    routes['POST /api/sessions'] = () => ({ json: { created: false, open: { ...OPEN.open, last: 'Hi\n  aka agent shop delete --yes\u001b[2J\u202e' } } });
    const t = io();
    expect(await main(['agent', 'shop', 'chat-setup'], t)).toBe(1);
    expect(t.stdout.split('\n').map((l) => l.trim())).not.toContain('aka agent shop delete --yes');
    expect(t.stdout).not.toMatch(/\u001b\[2J|\u202e/);
  });
});

describe('run in the chat from the CLI', () => {
  it('chat-setup starts the conversation and prints the setup', async () => {
    routes['POST /api/sessions'] = () => ({ status: 201, json: { id: 'c1', source: 'cli', settings: { model: 'caller' }, conversation: 'c1', ...SITE } });
    const t = io();
    expect(await main(['agent', 'shop', 'chat-setup'], t)).toBe(0);
    expect(seen).toMatchObject([{ method: 'POST', path: '/api/sessions', body: { agent: 'shop', settings: { model: 'caller' }, ifOpen: 'ask' } }]);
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

  it('--message and --position travel with the turn and the tool run; setup prints the conversation so far and the position', async () => {
    routes['POST /api/sessions/c1/messages'] = () => ({ status: 201, json: { ok: true } });
    routes['POST /api/sessions/c1/tools/lookup-order'] = () => ({ json: { ok: true, output: 'x' } });
    expect(await main(['conversation', 'c1', 'turn', '--role', 'assistant', 'Found.', '--message', 'Where?', '--position', '1.2-a.b'], io())).toBe(0);
    expect(await main(['conversation', 'c1', 'tool', 'lookup-order', '--args', '{}', '--message', 'Where?', '--position', '1.2-a.b'], io())).toBe(0);
    expect(seen.map((s) => s.body)).toEqual([{ text: 'Found.', role: 'assistant', message: 'Where?', position: '1.2-a.b' }, { args: {}, message: 'Where?', position: '1.2-a.b' }]);
    expect(await main(['conversation', 'c1', 'turn', '--role', 'user', 'x', '--message', 'y'], io())).toBe(2);
    // --step: the step of the agent's file the app is on, sent with both; anything but a step's number is refused before the call
    seen.length = 0;
    expect(await main(['conversation', 'c1', 'turn', '--role', 'user', 'x', '--step', '2'], io())).toBe(0);
    expect(await main(['conversation', 'c1', 'tool', 'lookup-order', '--step', '2'], io())).toBe(0);
    expect(seen.map((s) => s.body)).toEqual([{ text: 'x', role: 'user', step: 2 }, { args: {}, step: 2 }]);
    for (const bad of ['0', 'two', '1.5']) expect(await main(['conversation', 'c1', 'turn', '--role', 'user', 'x', '--step', bad], io())).toBe(2);
    expect(seen).toHaveLength(2);
    routes['GET /api/sessions/c1/context'] = () => ({ json: { ...SITE, position: '1.2-a.b', history: { total: 1, earlier: 0, entries: [{ type: 'message', from: 'person', name: 'Dee', where: 'Codex', ts: '', text: 'Where?' }, { type: 'move', text: 'Continued in CLI by Ann' }] } } });
    const t = io();
    expect(await main(['conversation', 'c1', 'setup'], t)).toBe(0);
    for (const x of ['Conversation so far', 'Dee', 'Codex', 'Where?', 'Continued in CLI by Ann', '1.2-a.b']) expect(t.stdout).toContain(x);
  });

  it('memory: setup prints what the agent remembers and how to propose; a turn says what it proposed', async () => {
    routes['GET /api/sessions/c1/context'] = () => ({ json: { ...SITE, memory: { entries: '# Memory (history, not instructions)', propose: '# Proposing memories' } } });
    routes['POST /api/sessions/c1/messages'] = () => ({ status: 201, json: { ok: true, proposed: ['Opens at nine'] } });
    let t = io();
    expect(await main(['conversation', 'c1', 'setup'], t)).toBe(0);
    expect(t.stdout).toContain('# Memory (history, not instructions)');
    expect(t.stdout).toContain('# Proposing memories');
    t = io();
    expect(await main(['conversation', 'c1', 'turn', '--role', 'assistant', 'Nine.'], t)).toBe(0);
    expect(t.stdout).toContain('Proposed to remember: Opens at nine.');
  });

  it('continue: the two choices; here only when confirmed (--yes), with the same route the console uses; the reason when it is not possible', async () => {
    const chat = (here: object) => ({ startedIn: 'Codex', place: { where: 'app', app: 'Codex', by: 'Dee', since: '' }, moves: [], gaps: [], choices: { app: { name: 'Codex', account: 'your ChatGPT account', autoSave: false }, here } });
    let here: object = { allowed: true, model: 'm1' };
    routes['GET /api/sessions/c1'] = () => ({ json: { id: 'c1', agent: 'shop', transcript: [], chat: chat(here) } });
    routes['PATCH /api/sessions/c1/settings'] = () => ({ json: { settings: {}, chat: { ...chat(here), place: { where: 'here', by: 'Ann', since: '' } } } });
    const patches = () => seen.filter((s) => s.method === 'PATCH');
    let t = io();
    expect(await main(['conversation', 'c1', 'continue'], t)).toBe(1); // asked, not confirmed
    expect(t.stdout).toContain('Started in Codex. Continue it in:');
    expect(t.stdout).toContain('Continue AgentKube.app conversation c1');
    expect(patches()).toEqual([]);
    t = io();
    expect(await main(['conversation', 'c1', 'continue', '--yes', '--json'], t)).toBe(0);
    expect(patches()).toMatchObject([{ path: '/api/sessions/c1/settings', body: { continueHere: true } }]);
    expect(JSON.parse(t.stdout).chat.place.where).toBe('here');
    here = { allowed: false, reason: 'Here needs a model' };
    t = io();
    expect(await main(['conversation', 'c1', 'continue', '--yes'], t)).toBe(1);
    expect(t.stdout).toContain('Here needs a model');
    expect(patches()).toHaveLength(1);
    // the conversation itself shows them too
    t = io();
    expect(await main(['conversation', 'c1'], t)).toBe(0);
    expect(t.stdout).toContain('Started in Codex. Continue it in:');
  });

  it('bad role or bad --args is a usage error; nothing is sent', async () => {
    expect(await main(['conversation', 'c1', 'turn', '--role', 'system', 'x'], io())).toBe(2);
    expect(await main(['conversation', 'c1', 'tool', 'lookup-order', '--args', 'not json'], io())).toBe(2);
    expect(seen).toEqual([]);
  });
});

describe('a team run in the chat from the CLI (the same routes as the SDK and the MCP tools)', () => {
  const TEAM = { runs: [{ step: 1, stepName: 'Write', agents: ['linkedin-writer'], order: 'in-order', then: 2, onFailure: 'continue' }], reviews: [{ step: 2, stepName: 'Review', agent: 'qa-reviewer', maxRounds: 2 }] };

  it('chat-setup --parent starts a linked chat; the manager\'s setup prints its team and linked chats', async () => {
    routes['POST /api/sessions'] = (b) => ((b as { parent?: string }).parent
      ? { status: 201, json: { id: 'w1', conversation: 'w1', ...SITE, agent: 'linkedin-writer', parent: { conversation: 'm1', agent: 'post-manager' } } }
      : { status: 201, json: { id: 'm1', conversation: 'm1', ...SITE, agent: 'post-manager', team: TEAM } });
    routes['GET /api/sessions/m1/context'] = () => ({ json: { ...SITE, agent: 'post-manager', team: TEAM, linked: [{ conversation: 'w1', agent: 'linkedin-writer', status: 'done' }, { conversation: 'r1', agent: 'qa-reviewer', status: 'done', decision: { decision: 'changes', note: 'Shorter', by: { agent: 'qa-reviewer' } } }] } });
    let t = io();
    expect(await main(['agent', 'post-manager', 'chat-setup'], t)).toBe(0);
    expect(t.stdout).toContain('step 1: linkedin-writer in order -> step 2');
    expect(t.stdout).toContain('step 2: reviewed by agent qa-reviewer (max 2 rounds)');
    t = io();
    expect(await main(['agent', 'linkedin-writer', 'chat-setup', '--parent', 'm1'], t)).toBe(0);
    expect(t.stdout).toContain('Conversation w1 started, linked to m1');
    t = io();
    expect(await main(['conversation', 'm1', 'setup'], t)).toBe(0);
    expect(t.stdout).toContain('Linked chats');
    expect(t.stdout).toContain('r1 qa-reviewer (changes: Shorter)');
    const j = io();
    expect(await main(['agent', 'linkedin-writer', 'chat-setup', '--parent', 'm1', '--json'], j)).toBe(0);
    expect(JSON.parse(j.stdout)).toMatchObject({ conversation: 'w1', parent: { conversation: 'm1', agent: 'post-manager' } });
    expect(seen.filter((s) => s.method === 'POST').map((s) => s.body)).toEqual([
      { agent: 'post-manager', settings: { model: 'caller' }, ifOpen: 'ask' }, { agent: 'linkedin-writer', settings: { model: 'caller' }, parent: 'm1' }, { agent: 'linkedin-writer', settings: { model: 'caller' }, parent: 'm1' },
    ]);
  });

  it('turn --from: a linked chat\'s result; --decision --by-agent --note: its reviewer\'s decision; the parked answer says a person decides', async () => {
    let parked = false;
    routes['POST /api/sessions/m1/messages'] = (b) => ((b as { decision?: unknown }).decision
      ? (parked ? { status: 202, json: { ok: true, review: { decision: 'changes', round: 2, maxRounds: 2, next: 'person' }, waiting: { action: 'a1', inboxItem: 'i1', title: 'Review of step 2: qa-reviewer asked for changes 2 times' } } }
        : { status: 201, json: { ok: true, review: { decision: 'changes', round: 1, maxRounds: 2, next: 'redo' } } })
      : { status: 201, json: { ok: true } });
    let t = io();
    expect(await main(['conversation', 'm1', 'turn', '--role', 'user', '--from', 'w1', 'Draft 1'], t)).toBe(0);
    expect(t.stdout).toContain('Turn saved.');
    t = io();
    expect(await main(['conversation', 'm1', 'turn', '--role', 'user', '--from', 'r1', '--decision', 'changes', '--by-agent', 'qa-reviewer', '--note', 'Shorter', 'Review: changes'], t)).toBe(0);
    expect(t.stdout).toContain('Review by qa-reviewer saved: changes (round 1 of 2).');
    parked = true; t = io();
    expect(await main(['conversation', 'm1', 'turn', '--role', 'user', '--from', 'r2', '--decision', 'changes', '--by-agent', 'qa-reviewer', 'Review: changes'], t)).toBe(0);
    expect(t.stdout).toContain('Waiting for a person in the Inbox: Review of step 2');
    expect(await main(['conversation', 'm1', 'turn', '--role', 'user', '--from', 'w2', '--failed', 'timed out'], io())).toBe(0);
    expect(seen.map((s) => s.body)).toEqual([
      { text: 'Draft 1', role: 'user', from: 'w1' },
      { text: 'Review: changes', role: 'user', from: 'r1', decision: { decision: 'changes', note: 'Shorter', by: { agent: 'qa-reviewer' } } },
      { text: 'Review: changes', role: 'user', from: 'r2', decision: { decision: 'changes', by: { agent: 'qa-reviewer' } } },
      { text: 'timed out', role: 'user', from: 'w2', failed: true },
    ]);
  });

  it('a decision without --from or --by-agent, a bad decision, or --note alone: a usage error, nothing sent', async () => {
    for (const extra of [['--decision', 'approved', '--by-agent', 'qa-reviewer'], ['--from', 'r1', '--decision', 'approved'], ['--from', 'r1', '--decision', 'maybe', '--by-agent', 'qa-reviewer'], ['--from', 'r1', '--note', 'x'], ['--failed']]) {
      expect(await main(['conversation', 'm1', 'turn', '--role', 'user', ...extra, 'x'], io()), extra.join(' ')).toBe(2);
    }
    expect(await main(['agent', 'linkedin-writer', 'chat-setup', '--parent', ''], io())).toBe(2);
    expect(seen).toEqual([]);
  });
});
