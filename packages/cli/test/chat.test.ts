// The chat screen (cli-look-and-feel.md §9) and `run --json` (§10), against a mock of AgentKubeApp's API: the settings bar,
// each slash command, files saved to ./out/, attachments and the hand-off to a person.
import { createServer, type Server } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkCliRequest, INBOX_APPROVAL_QUEUED, inboxApprovalWaitText, loadOrCreateKey, updateConfig } from '@agentkubeapp/core';
import { appStatus, main, type Io } from '../src/cli.js';
import { settingsBar } from '../src/chat/bar.js';
import { SLASH } from '../src/chat/chat.js';
import { contextLines } from '../src/chat/context.js';
import { defaultModel } from '../src/chat/model.js';
import { makeUi, stripAnsi } from '../src/ui/index.js';

type Reply = { status?: number; json?: unknown; sse?: unknown[]; bytes?: Buffer };
type Seen = { method: string; path: string; body: unknown; signed: boolean };

let server: Server; let base: string; let home: string; let publicKey: string;
let routes: Record<string, (body: unknown, url: URL) => Reply>;
let seen: Seen[];

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-chat-'));
  publicKey = loadOrCreateKey(home).publicKey;
  routes = {}; seen = [];
  server = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d)); req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const p = url.pathname.replace(/^\/console/, '');
      const signed = checkCliRequest({ headers: (n) => req.headers[n] as string | undefined, method: req.method ?? '', path: p + url.search, body: raw, publicKey, seen: () => false }).ok;
      seen.push({ method: req.method ?? '', path: p, body: raw ? JSON.parse(raw) : undefined, signed });
      const h = routes[`${req.method} ${p}`];
      const r: Reply = h ? h(raw ? JSON.parse(raw) : undefined, url) : { status: 404, json: { error: `no route ${req.method} ${p}` } };
      if (r.sse) { res.writeHead(200, { 'content-type': 'text/event-stream' }); for (const ev of r.sse) res.write(`data: ${JSON.stringify(ev)}\n\n`); res.end(); }
      else if (r.bytes) { res.writeHead(200, { 'content-type': 'application/pdf' }); res.end(r.bytes); }
      else { res.writeHead(r.status ?? 200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r.json ?? {})); }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/console`;
  updateConfig({ base, token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
});
afterEach(() => { server.close(); rmSync(home, { recursive: true, force: true }); });

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
/** An Io whose answers come one by one; `tty` draws the bar, `app` adds setStatus and pick. */
function io(answers: Array<string | null>, o: { tty?: boolean; app?: boolean; picks?: number[]; delayMs?: number } = {}) {
  const t = {
    stdout: '', stderr: '', status: [] as string[][],
    out: (s: string) => { t.stdout += s; }, err: (s: string) => { t.stderr += s; },
    ask: async (prompt: string) => { t.stdout += prompt; if (o.delayMs) await tick(o.delayMs); return answers.length ? answers.shift()! : null; },
    open: () => undefined, onInterrupt: () => () => undefined,
    env: { AGENTKUBEAPP_HOME: home } as NodeJS.ProcessEnv,
    cwd: home, tty: o.tty, inApp: o.app,
    ...(o.app ? {
      setStatus: (l: string[] | null) => { if (l) t.status.push(l.map(stripAnsi)); },
      pick: async (n: number, render: (i: number, s: boolean) => string) => { for (let i = 0; i < n; i++) t.stdout += `${render(i, i === 0)}\n`; return o.picks?.shift() ?? null; },
    } : {}),
  } satisfies Io & Record<string, unknown>;
  return t;
}
const calls = () => seen.map((s) => `${s.method} ${s.path}`);
const session = (extra: Record<string, unknown> = {}) => {
  routes['POST /api/sessions'] = () => ({ status: 201, json: { id: 's1' } });
  routes['GET /api/sessions/s1'] = () => ({ json: { id: 's1', agent: 'faq', status: 'active', ...extra } });
  routes['GET /api/sessions/s1/context'] = () => ({ json: { agent: 'faq', sections: [], totalChars: 0, approxTokens: 0, usage: { totals: { calls: 2, input: 100, cacheRead: 50, cacheWrite: 0, output: 20, cost: 0.031 }, cacheHitRate: 0.3, turns: [], pricesAsOf: 'x' } } });
  // step 2 (S2-05): the conversation is made with its first message, so the slash command tests send one
  routes['POST /api/sessions/s1/messages'] = () => ({ sse: [{ type: 'text', delta: 'Hi' }, { type: 'done' }] });
};

describe('the settings bar (§9.1)', () => {
  it('model, complexity, mode, test mode, files and the cost', () => {
    const ui = makeUi({ tty: false, env: {} });
    // C22: to a tenth of a cent, as the console's Context popover (a $0.003 turn read "$0.00")
    expect(settingsBar(ui, { settings: {}, test: false, files: 'ask', cost: 0.031 })).toBe('model default · complexity standard · mode auto · test off · files ask · $0.031');
    expect(settingsBar(ui, { settings: {}, test: false, files: 'ask', cost: 0.003, calls: 1 })).toBe('model default · complexity standard · mode auto · test off · files ask · $0.003');
    expect(settingsBar(ui, { settings: { model: 'openai/gpt-5', effort: 'high', mode: 'manual' }, test: true, files: 'never' })).toBe('model openai/gpt-5 · complexity high · mode manual · test on · files never · $0.000');
  });

  it('inside the app it is under the input, read from the conversation and its context, and redrawn after each turn', async () => {
    session({ test: true, settings: { model: 'anthropic/claude-opus-5-5', mode: 'manual' } });
    const t = io(['hello', null], { tty: true, app: true });
    expect(await main(['agent', 'faq', 'chat'], t), t.stderr).toBe(0);
    // S2-05: before the first message there is no conversation yet: the bar shows the defaults, nothing is read
    expect(t.status[0]).toEqual(['model default · complexity standard · mode auto · test off · files ask · $0.000', '/ for commands · Ctrl-C stops a turn']);
    expect(t.status[1]).toEqual(['model anthropic/claude-opus-5-5 · complexity standard · mode manual · test on · files ask · $0.031', '/ for commands · Ctrl-C stops a turn']);
    expect(t.status).toHaveLength(2);
    expect(calls()).toEqual(['POST /api/sessions', 'POST /api/sessions/s1/messages', 'GET /api/sessions/s1', 'GET /api/sessions/s1/context']);
    // the tags the server gives a CLI conversation, before it exists
    expect(stripAnsi(t.stdout)).toContain('● faq  · Members · CLI · new conversation\n');
  });

  it('C22: a paid turn whose usage the server has not kept yet is read once more (never "$0.000" for it)', async () => {
    session();
    let reads = 0;
    routes['GET /api/sessions/s1/context'] = () => { reads++; const calls = reads > 1 ? 1 : 0; return { json: { agent: 'faq', sections: [], totalChars: 0, approxTokens: 0, usage: { totals: { calls, input: 10, cacheRead: 0, cacheWrite: 0, output: 2, cost: calls ? 0.003 : 0 }, cacheHitRate: 0, turns: [], pricesAsOf: 'x' } } }; };
    routes['POST /api/sessions/s1/messages'] = () => ({ sse: [{ type: 'text', delta: 'Hi' }, { type: 'turn_summary', calls: 1, ms: 5, outcome: 'completed' }, { type: 'done' }] });
    const t = io(['hello', null], { tty: true, app: true });
    expect(await main(['agent', 'faq', 'chat'], t), t.stderr).toBe(0);
    expect(reads).toBe(2);
    expect(t.status.at(-1)?.[0]).toContain('· $0.003');
  });

  it('capability 26: "no price" when every model call so far had no price (as /context and the console\'s popover), never $0.00', async () => {
    const ui = makeUi({ tty: false, env: {} });
    const bar = (o: { cost?: number; calls?: number; unpriced?: number }) => settingsBar(ui, { settings: {}, test: false, files: 'ask', ...o }).split(' · ').at(-1);
    expect(bar({ cost: 0, calls: 2, unpriced: 2 })).toBe('no price');
    expect(bar({ cost: 0.031, calls: 3, unpriced: 1 })).toBe('$0.031');
    expect(bar({ cost: 0, calls: 0, unpriced: 0 })).toBe('$0.000');
    expect(bar({})).toBe('$0.000');
    // in the app: the context report's totals (calls and unpriced) drive it
    session();
    routes['GET /api/sessions/s1/context'] = () => ({ json: { agent: 'faq', sections: [], totalChars: 0, approxTokens: 0, usage: { totals: { calls: 2, input: 40, cacheRead: 0, cacheWrite: 0, output: 4, cost: 0, unpriced: 2 }, cacheHitRate: 0, turns: [], pricesAsOf: 'x' } } });
    routes['POST /api/sessions/s1/messages'] = () => ({ sse: [{ type: 'text', delta: 'Hi' }, { type: 'done' }] });
    const t = io(['hello', null], { tty: true, app: true });
    expect(await main(['agent', 'faq', 'chat'], t), t.stderr).toBe(0);
    expect(t.status.at(-1)?.[0]).toBe('model default · complexity standard · mode auto · test off · files ask · no price');
  });

  it('capability 17 (M3): a memory proposal prints the console\'s card as a line with its two commands; the chat goes on', async () => {
    session();
    routes['POST /api/sessions/s1/messages'] = () => ({ sse: [{ type: 'text', delta: 'Noted.' }, { type: 'block', block: { type: 'memory', text: 'Closes at 5', proposed: true, id: 'm_7' } }, { type: 'memory_proposed', id: 'm_7', text: 'Closes at 5' }, { type: 'done' }] });
    const t = io(['hello', null]);
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    const out = stripAnsi(t.stdout);
    expect(out).toContain('Noted.\n  ↳ Wants to remember: Closes at 5\n    aka agent faq memory accept m_7 · aka agent faq memory dismiss m_7\n');
    expect(calls()).toEqual(['POST /api/sessions', 'POST /api/sessions/s1/messages']);
  });

  it('capability 17 (tester\'s item 8): `aka agent <name> run` prints the proposal line like chat', async () => {
    session();
    routes['POST /api/sessions/s1/messages'] = () => ({ sse: [{ type: 'text', delta: 'ok' }, { type: 'memory_proposed', id: 'm_8', text: 'Visitors sign in' }, { type: 'done' }] });
    const t = io([]);
    expect(await main(['agent', 'faq', 'run', 'remember: Visitors sign in'], t), t.stderr).toBe(0);
    expect(stripAnsi(t.stdout)).toContain('↳ Wants to remember: Visitors sign in\n    aka agent faq memory accept m_8 · aka agent faq memory dismiss m_8\n');
  });

  it('piped (plain), there is no bar and no extra call', async () => {
    session();
    routes['POST /api/sessions/s1/messages'] = () => ({ sse: [{ type: 'text', delta: 'Hi' }, { type: 'done' }] });
    const t = io(['hello', null]);
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(calls()).toEqual(['POST /api/sessions', 'POST /api/sessions/s1/messages']);
  });

  it('the app status bar shows the default model (§4.1)', async () => {
    routes['GET /api/models'] = () => ({ json: { default: 'anthropic/claude-sonnet-5-5', models: [] } });
    const env = { AGENTKUBEAPP_HOME: home } as NodeJS.ProcessEnv;
    const model = await defaultModel({ env });
    expect(model).toBe('anthropic/claude-sonnet-5-5');
    // S2-111 (2-10): no fixed "Cloud mode"
    expect(appStatus({ env }, model)).toBe('acme · anthropic/claude-sonnet-5-5 · / for commands');
    expect(appStatus({ env })).toBe('acme · / for commands');
  });
});

describe('slash commands (§9.2)', () => {
  it('/ lists them; /exit leaves', async () => {
    session();
    const t = io(['/', '/exit', 'never sent']);
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    for (const c of ['/model', '/complexity', '/mode', '/test', '/files', '/attach', '/context', '/clear', '/stop', '/new', '/exit']) expect(t.stdout).toContain(c);
    expect(t.stdout).toContain("test mode on or off (test conversations aren't counted)");
    // S2-05: no message, no conversation left behind
    expect(calls()).toEqual([]);
  });

  it('inside the app the chat gives the app\'s menu its own list (§9.2, in order; /attach needs a file)', async () => {
    session();
    const lists: Array<Array<{ words: string; needsArg: boolean; does: string }> | null> = [];
    const t = Object.assign(io(['/exit'], { tty: true, app: true }), { setCommands: (l: Array<{ words: string; needsArg: boolean; does: string }> | null) => { lists.push(l); } });
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(lists).toHaveLength(1);
    expect(lists[0]!.map((i) => i.words)).toEqual(SLASH.map(([n]) => n));
    expect(lists[0]!.map((i) => i.does)).toEqual(SLASH.map(([, d]) => d));
    expect(lists[0]!.filter((i) => i.needsArg).map((i) => i.words)).toEqual(['/attach']);
  });

  it('S2-05: settings chosen before the first message leave no empty conversation, and go with the first message', async () => {
    session();
    routes['GET /api/models'] = () => ({ json: { default: 'a/b', models: [{ id: 'a/b' }, { id: 'c/d' }] } });
    const quiet = io(['/model c/d', '/complexity high', '/context', '/clear results', '/stop', null]);
    expect(await main(['agent', 'faq', 'chat'], quiet)).toBe(0);
    expect(calls()).toEqual(['GET /api/models']);
    expect(quiet.stdout).toContain('✓ Model: c/d for this conversation');
    expect(quiet.stdout).toContain('No messages yet: the conversation starts with your first message.');
    expect(quiet.stdout).toContain('Nothing is running.');
    seen = [];
    const t = io(['/mode plan', 'hello', null]);
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(seen.filter((s) => s.method === 'POST' && s.path === '/api/sessions').map((s) => s.body)).toEqual([{ agent: 'faq', source: 'use', channel: 'cli', settings: { mode: 'plan' } }]);
    expect(seen.some((s) => s.method === 'PATCH')).toBe(false);
  });

  it('/model: the picker from GET /api/models (§9.3), then PATCH settings; "default" clears it', async () => {
    session();
    routes['GET /api/models'] = () => ({ json: { default: 'anthropic/claude-sonnet-5-5', models: [{ id: 'anthropic/claude-sonnet-5-5' }, { id: 'anthropic/claude-opus-5-5' }, { id: 'openai/gpt-5' }] } });
    routes['PATCH /api/sessions/s1/settings'] = (b) => ({ json: { settings: b } });
    const t = io(['hello', '/model', '/model default', null], { tty: true, app: true, picks: [1] });
    expect(await main(['agent', 'faq', 'chat'], t), t.stderr).toBe(0);
    const out = stripAnsi(t.stdout);
    expect(out).toContain('Choose a model for this conversation (↑ ↓, Enter)');
    expect(out).toContain('  ❯ default (anthropic/claude-sonnet-5-5)\n    anthropic/claude-opus-5-5\n    openai/gpt-5\n');
    expect(out).toContain('✓ Model: anthropic/claude-opus-5-5 for this conversation');
    expect(out).toContain('✓ Model: default (anthropic/claude-sonnet-5-5) for this conversation');
    const patches = seen.filter((s) => s.method === 'PATCH').map((s) => s.body);
    expect(patches).toEqual([{ model: 'anthropic/claude-opus-5-5' }, { model: null }]);
    expect(t.status.at(-1)?.[0]).toContain('model default');
  });

  it('/model piped: a numbered list and a number', async () => {
    session();
    routes['GET /api/models'] = () => ({ json: { default: 'a/b', models: [{ id: 'a/b' }, { id: 'c/d' }] } });
    routes['PATCH /api/sessions/s1/settings'] = (b) => ({ json: { settings: b } });
    const t = io(['hello', '/model', '2', null]);
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(t.stdout).toContain('  1 default (a/b) (now)\n  2 c/d\n');
    expect(seen.find((s) => s.method === 'PATCH')?.body).toEqual({ model: 'c/d' });
  });

  it('/model to or from the AI app\'s own model: the server\'s 409 words are shown, the setting unchanged', async () => {
    session();
    const NO_SWITCH = 'This conversation\'s model can\'t be switched to or from your AI app; start a new conversation.';
    routes['GET /api/models'] = () => ({ json: { default: 'a/b', models: [{ id: 'a/b' }, { id: 'c/d' }] } });
    routes['PATCH /api/sessions/s1/settings'] = () => ({ status: 409, json: { error: NO_SWITCH, noModelSwitch: true } });
    const t = io(['hello', '/model caller', null]);
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(seen.find((s) => s.method === 'PATCH')?.body).toEqual({ model: 'caller' });
    expect(t.stderr).toContain(NO_SWITCH);
    expect(t.stdout).not.toContain('✓ Model: caller');
  });

  it('/complexity and /mode: PATCH effort and mode; the defaults clear them; a wrong word is refused', async () => {
    session();
    routes['PATCH /api/sessions/s1/settings'] = (b) => ({ json: { settings: Object.fromEntries(Object.entries(b as object).filter(([, v]) => v !== null)) } });
    const t = io(['hello', '/complexity high', '/complexity standard', '/mode manual', '/mode auto', '/mode fast', null]);
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(seen.filter((s) => s.method === 'PATCH').map((s) => s.body)).toEqual([{ effort: 'high' }, { effort: null }, { mode: 'manual' }, { mode: null }]);
    expect(t.stdout).toContain('✓ Mode: manual (approve each tool)');
    expect(t.stderr).toContain('Mode is auto, manual, plan');
  });

  it('/test: test mode starts a new conversation marked as a test, keeping the settings (as the console)', async () => {
    session();
    routes['PATCH /api/sessions/s1/settings'] = (b) => ({ json: { settings: b } });
    const t = io(['hello', '/mode plan', '/test', '/test on', 'hello again', null]);
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    const creates = seen.filter((s) => s.method === 'POST' && s.path === '/api/sessions').map((s) => s.body);
    expect(creates).toEqual([{ agent: 'faq', source: 'use', channel: 'cli' }, { agent: 'faq', source: 'use', channel: 'cli', test: true, settings: { mode: 'plan' } }]);
    expect(t.stdout).toContain('· Try · CLI · new conversation');
    expect(t.stdout).toContain("✓ Test mode on (test conversations aren't counted): a new conversation");
    expect(t.stdout).toContain('Test mode is already on.');
  });

  it('/files: ask, always or never, shown in the bar', async () => {
    session();
    const t = io(['/files always', null], { tty: true, app: true });
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(stripAnsi(t.stdout)).toContain('✓ Files: always, saved to ./out/');
    expect(t.status.at(-1)?.[0]).toContain('files always');
  });

  it('/context (§9.6): the sections and the cost', async () => {
    session();
    routes['GET /api/sessions/s1/context'] = () => ({ json: { agent: 'faq', totalChars: 0, approxTokens: 0, sections: [
      { name: 'Agent file', items: 1, chars: 1700, detail: ['agents/invoice-final.md', 'AGENTS.md'] },
      { name: 'Skills', items: 0, chars: 0 },
      { name: 'Memory entries', items: 3, chars: 240 },
      { name: 'Transcript', items: 6, chars: 900 },
    // capability 12: the total tokens are the server's (`totals.tokens`), not summed here (the parts below add up to 11,400)
    ], usage: { totals: { calls: 4, input: 1000, cacheRead: 9800, cacheWrite: 0, output: 600, cost: 0.031, tokens: 12400 }, cacheHitRate: 0.8, turns: [], pricesAsOf: 'x' } } });
    const t = io(['hello', '/context', null]);
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(t.stdout).toContain([
      '  Agent file      agents/invoice-final.md, AGENTS.md  1.7k chars',
      '  Memory entries  3 entries                            240 chars',
      '  Transcript      6 messages                           900 chars',
      // capability 26: the cache hit % and what caching saved (the server's numbers; no noCache here: saved $0)
      '  Cost so far     4 calls · 12,400 tokens (9,800 cached) · $0.031 · cache 80% · saved $0.000 (0%)',
    ].join('\n'));
    expect(t.stdout).not.toContain('Skills');
  });

  it('/context (capability 26): the same cost, cache % and saved as the console\'s popover; "no price" when nothing is priced', async () => {
    const ui = makeUi({ tty: false, env: {} });
    const base = { agent: 'a', sections: [{ name: 'Transcript', items: 1, chars: 10 }], totalChars: 0, approxTokens: 0 };
    // the Sonnet sample (the console's popover: $0.025 · 5 calls, cache 63%)
    const sonnet = { totals: { calls: 5, input: 1956, cacheRead: 6903, cacheWrite: 2040, output: 1577, cost: 0.0254973, noCache: 0.03356, unpriced: 0 }, cacheHitRate: 6903 / 10899, saved: 0.0080627, savedRate: 0.0080627 / 0.03356, turns: [], pricesAsOf: 'x' };
    expect(contextLines(ui, { ...base, usage: sonnet }).at(-1)).toBe('  Cost so far  5 calls · 12,476 tokens (6,903 cached) · $0.025 · cache 63% · saved $0.008 (24%)');
    const fake = { totals: { calls: 1, input: 40, cacheRead: 0, cacheWrite: 0, output: 2, cost: 0, noCache: 0, unpriced: 1 }, cacheHitRate: 0, turns: [], pricesAsOf: 'x' };
    expect(contextLines(ui, { ...base, usage: fake }).at(-1)).toBe('  Cost so far  1 call · 42 tokens (0 cached) · no price · cache 0%');
  });

  it('/clear: POST /context/clear with results, files, transcript or all', async () => {
    session();
    routes['POST /api/sessions/s1/context/clear'] = () => ({ json: { agent: 'faq', sections: [], totalChars: 0, approxTokens: 0 } });
    const t = io(['hello', '/clear results', '/clear conversation', '/clear', '/clear everything', null], { tty: true, app: true, picks: [3] });
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(seen.filter((s) => s.path.endsWith('/context/clear')).map((s) => s.body)).toEqual([{ what: 'results' }, { what: 'transcript' }, { what: 'all' }]);
    expect(stripAnsi(t.stdout)).toContain('✓ Cleared the conversation.');
    // `all` is the console's "Start over (files kept)" (the same call): its words
    expect(stripAnsi(t.stdout)).toContain('✓ Start over (files kept): messages, facts and results are cleared. Files stay in Files.');
    expect(stripAnsi(t.stdout)).toContain('all · Start over (files kept)');
    expect(stripAnsi(t.stderr)).toContain('Clear results, files, conversation or all');
  });

  it('the header names the conversation with the server\'s tags, as the list does ("Members · CLI")', async () => {
    session();
    routes['POST /api/sessions'] = () => ({ status: 201, json: { id: 's1', tagLine: 'Members · CLI' } });
    const t = io([null]);
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(stripAnsi(t.stdout)).toContain('● faq  · Members · CLI · new conversation');
  });

  it('/stop, /new and an unknown command', async () => {
    session();
    routes['POST /api/sessions/s1/stop'] = () => ({ json: { ok: true, wasRunning: false } });
    const t = io(['hello', '/stop', '/new', '/nope', null]);
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    // S2-05: /new makes no conversation until its first message
    expect(calls()).toEqual(['POST /api/sessions', 'POST /api/sessions/s1/messages', 'POST /api/sessions/s1/stop']);
    expect(t.stdout).toContain('Nothing is running.');
    expect(t.stdout.match(/new conversation/g)).toHaveLength(2);
    expect(t.stderr).toContain('Unknown: /nope. Type / for the list.');
  });

  it('/attach: the file goes with the next message', async () => {
    session();
    writeFileSync(path.join(home, 'notes.txt'), 'hello');
    routes['POST /api/sessions/s1/messages'] = () => ({ sse: [{ type: 'files', files: [{ name: 'notes.txt' }] }, { type: 'text', delta: 'Got it' }, { type: 'done' }] });
    const t = io(['/attach notes.txt', 'read this', 'and this', null]);
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(t.stdout).toContain('✓ Attached notes.txt (5 B): it goes with your next message');
    const sent = seen.filter((s) => s.path === '/api/sessions/s1/messages').map((s) => s.body);
    expect(sent).toEqual([{ text: 'read this', files: [{ name: 'notes.txt', type: 'text/plain', data: Buffer.from('hello').toString('base64') }] }, { text: 'and this' }]);
  });
});

describe('files the agent makes (§9.1)', () => {
  const turn = () => {
    session();
    routes['POST /api/sessions/s1/messages'] = () => ({ sse: [{ type: 'text', delta: 'Here it is.' }, { type: 'files', agent: true, files: [{ name: 'invoice-v1.pdf' }] }, { type: 'done' }] });
    routes['GET /api/sessions/s1/files/invoice-v1.pdf'] = () => ({ bytes: Buffer.from('%PDF-1') });
  };
  const out = () => path.join(home, 'out', 'invoice-v1.pdf');

  it('ask: saved to ./out/ after a yes', async () => {
    turn();
    const t = io(['make it', 'y', null]);
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(t.stdout).toContain('┃ Save invoice-v1.pdf to ./out/? (y/n)');
    expect(t.stdout).toContain('  ↳ files invoice-v1.pdf (saved to ./out/)');
    expect(readFileSync(out(), 'utf8')).toBe('%PDF-1');
  });
  it('ask answered no, and never: listed, not saved', async () => {
    turn();
    expect(await main(['agent', 'faq', 'chat'], io(['make it', 'n', null]))).toBe(0);
    const t = io(['/files never', 'make it', null]);
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(t.stdout).toContain('  ↳ files invoice-v1.pdf\n');
    expect(existsSync(out())).toBe(false);
    expect(calls().filter((c) => c.includes('/files/'))).toEqual([]);
  });
  it('always: saved without asking', async () => {
    turn();
    const t = io(['/files always', 'make it', null]);
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(t.stdout).not.toContain('Save invoice');
    expect(existsSync(out())).toBe(true);
    expect(seen.find((s) => s.path.endsWith('/files/invoice-v1.pdf'))?.signed).toBe(true);
  });
});

describe('handed to a person (§9.7)', () => {
  it('the waiting line, then the person\'s replies from GET /events', async () => {
    session();
    routes['POST /api/sessions/s1/messages'] = () => ({ sse: [{ type: 'text', delta: "I've passed this to the billing team." }, { type: 'handoff', packet: { team: 'billing' } }, { type: 'state', status: 'waiting_human' }, { type: 'done' }] });
    routes['GET /api/sessions/s1/events'] = () => ({ sse: [{ type: 'human', name: 'Sam', team: 'billing', text: 'Approved, sending now.' }, { type: 'handback', step: 2 }] });
    const t = io(['send it', null], { delayMs: 80 });
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(t.stdout).toContain("faq › I've passed this to the billing team.\n┃ Waiting for a person (billing team). Their reply will appear here.\n");
    expect(t.stdout).toContain('Sam (billing) › Approved, sending now.');
    expect(t.stdout).toContain('faq has the conversation again.');
    expect(calls()).toContain('GET /api/sessions/s1/events');
  });
  it('step 2-2 N1: after the hand back the chat keeps listening: the agent\'s turn after the team decision shows, then the finish', async () => {
    session();
    routes['POST /api/sessions/s1/messages'] = () => ({ sse: [{ type: 'text', delta: 'Sent to the managers.' }, { type: 'handoff', packet: { team: 'managers' } }, { type: 'state', status: 'waiting_human' }, { type: 'done' }] });
    routes['GET /api/sessions/s1/events'] = () => ({ sse: [
      { type: 'handback', step: 3 },
      { type: 'message_start', id: 'm1', role: 'assistant' }, { type: 'text', delta: 'Your expense is approved.' },
      { type: 'action', skill: 'record_expense', args: {} },
      { type: 'files', agent: true, files: [{ name: 'receipt.pdf' }] },
      { type: 'turn_summary', calls: 1 }, { type: 'state', step: 3, status: 'resolved' }, { type: 'done' },
    ] });
    routes['GET /api/sessions/s1/files/receipt.pdf'] = () => ({ bytes: Buffer.from('%PDF') });
    const t = io(['/files never', 'claim $1,450', null], { delayMs: 120 });
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(t.stdout).toContain('faq has the conversation again.');
    expect(t.stdout).toContain('faq › Your expense is approved.');
    expect(t.stdout).toContain('record_expense');
    expect(t.stdout).toContain('files receipt.pdf');
    expect(t.stdout).toContain('The agent finished. Ask about what happened here, or /new to start a new conversation for new work.');
  });
  it('step 2-2 R1: a 409 never ends the chat; a finished turn says what to do next', async () => {
    session();
    let n = 0;
    routes['POST /api/sessions/s1/messages'] = () => (n++ === 0
      ? { sse: [{ type: 'text', delta: 'All done.' }, { type: 'state', status: 'resolved' }, { type: 'done' }] }
      : { status: 409, json: { error: 'This conversation is finished — start a new one', finished: true, status: 'resolved', afterSend: 'new' } });
    const t = io(['do it', 'and one more', 'still here?', null]);
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(t.stdout).toContain('The agent finished. Ask about what happened here, or /new to start a new conversation for new work.');
    expect(t.stderr).toContain('This conversation is finished — start a new one');
    expect(calls().filter((c) => c === 'POST /api/sessions/s1/messages')).toHaveLength(3);
  });
});

describe('a tool run waits for an approval in the Inbox', () => {
  const REQ = { title: 'install vite 5.4.10 despite 1 security advisory', gate: 'gateway.packageApproveRefused', inbox: 'h9' };
  const parked = () => ({ sse: [
    { type: 'action', skill: 'build-app', args: {}, result: 'Held vite@5.4.10 (GHSA-x, high): waiting for approval in the Inbox.' },
    { type: 'approval_needed', approval: { id: 'apr_1', kind: 'tool', step: 1, items: [{ skill: 'build-app', args: {} }], text: `Approval needed: ${REQ.title}`, request: REQ } },
    { type: 'handoff', packet: { reason: `Approval needed: ${REQ.title}`, approval: { id: 'apr_1', title: REQ.title, gate: REQ.gate } } },
    { type: 'inbox_item', id: 'h9', team: 'unassigned' }, { type: 'state', status: 'waiting_human' }, { type: 'done' },
  ] });
  it('says "Waiting for approval in the Inbox…" with the title (the console\'s words), asks nothing, never answers it in the chat; a message sent meanwhile is queued', async () => {
    session();
    let n = 0;
    routes['POST /api/sessions/s1/messages'] = () => (n++ === 0 ? parked() : { sse: [{ type: 'queued', team: 'unassigned', text: INBOX_APPROVAL_QUEUED }, { type: 'state', status: 'waiting_human' }, { type: 'done' }] });
    routes['GET /api/sessions/s1/events'] = () => ({ sse: [] });
    const t = io(['build my events page', 'any news?', null], { delayMs: 60 });
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(t.stdout).toContain(inboxApprovalWaitText(REQ.title));
    expect(t.stdout).toContain('Waiting for approval in the Inbox… Approval needed: install vite 5.4.10 despite 1 security advisory.');
    expect(t.stdout).not.toContain('Approve? (y/n)');
    expect(t.stdout).not.toContain('Waiting for a person');
    expect(calls()).not.toContain('POST /api/sessions/s1/approval');
    expect(t.stdout).toContain('Your message was added; it goes on after the decision in the Inbox.');
    expect(calls().filter((c) => c === 'POST /api/sessions/s1/messages')).toHaveLength(2);
  });
  it('N1: after the Owner approves in the Inbox, the open chat shows the resumed turn live (the same call ran again)', async () => {
    session();
    routes['POST /api/sessions/s1/messages'] = () => parked();
    routes['GET /api/sessions/s1/events'] = () => ({ sse: [
      { type: 'action_start', skill: 'build-app', args: {} }, { type: 'action', skill: 'build-app', args: {}, result: 'vite build passed' },
      { type: 'message_start', id: 'm2', role: 'assistant' }, { type: 'text', delta: 'The packages were approved; your app is built.' },
      { type: 'turn_summary', calls: 1 }, { type: 'state', step: 1, status: 'active' }, { type: 'done' },
    ] });
    const t = io(['build it', null], { delayMs: 120 });
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(t.stdout).toContain('faq › The packages were approved; your app is built.');
    expect(t.stdout).toMatch(/build-app/);
  });
  it('a lost stream while it waits (the server restarted) is opened again: the decision\'s resumed turn on the new stream shows live', async () => {
    session();
    routes['POST /api/sessions/s1/messages'] = () => parked();
    let streams = 0;
    routes['GET /api/sessions/s1/events'] = () => (++streams === 1 ? { sse: [] } : { sse: [
      { type: 'handback', step: 1 }, { type: 'action', skill: 'build-app', args: {}, result: 'vite build passed' },
      { type: 'message_start', id: 'm2', role: 'assistant' }, { type: 'text', delta: 'The packages were approved; your app is built.' },
      { type: 'state', step: 1, status: 'active' }, { type: 'done' },
    ] });
    const t = io(['build it', null], { delayMs: 1500 });
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(streams).toBeGreaterThanOrEqual(2);
    expect(t.stdout).toContain('faq › The packages were approved; your app is built.');
  });
  it('what was decided while the stream was lost is read from the conversation when it is open again, and shown once', async () => {
    session();
    routes['POST /api/sessions/s1/messages'] = () => parked();
    let decided = false; let streams = 0;
    const said = [{ role: 'user', text: 'build it', ts: 'x' }, { role: 'assistant', text: 'Building.', ts: 'x' }];
    routes['GET /api/sessions/s1'] = () => ({ json: { id: 's1', agent: 'faq', ...(decided
      ? { status: 'active', transcript: [...said, { role: 'user', text: '[approver approved]', ts: 'x' }, { role: 'assistant', text: 'The build passed; your app is ready.', ts: 'x' }] }
      : { status: 'waiting_human', transcript: said }) } });
    // the first stream is lost; the Owner approves and the turn finishes before the chat subscribes again
    routes['GET /api/sessions/s1/events'] = () => { if (++streams === 2) decided = true; return { sse: [] }; };
    const t = io(['build it', null], { delayMs: 1500 });
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(t.stdout).toContain('faq › The build passed; your app is ready.');
    expect(t.stdout.split('The build passed; your app is ready.')).toHaveLength(2);
    expect(t.stdout).not.toContain('faq › Building.');
    expect(t.stdout).not.toContain('[approver approved]');
  });
  it('run: the waiting line and where to decide; --yes never answers it; --json says it on stderr', async () => {
    session();
    routes['POST /api/sessions/s1/messages'] = () => parked();
    let t = io([]);
    await main(['agent', 'faq', 'run', 'build it', '--yes'], t);
    expect(t.stdout).toContain(`${inboxApprovalWaitText(REQ.title)} (aka inbox · aka conversation s1)`);
    expect(calls()).not.toContain('POST /api/sessions/s1/approval');
    t = io([]);
    expect(await main(['agent', 'faq', 'run', 'build it', '--json'], t)).toBe(1);
    expect(t.stderr).toContain(`${inboxApprovalWaitText(REQ.title)} (aka inbox · aka conversation s1)`);
    expect(t.stderr).not.toContain('add --yes');
  });
});

describe('step 2-2 C4 c: worker progress in the chat, as the console\'s run row', () => {
  it('started (agent, item, n of m), done or failed, and what was collected', async () => {
    session();
    routes['POST /api/sessions/s1/messages'] = () => ({ sse: [
      { type: 'worker_start', id: 'w1', agent: 'writer', item: 'LinkedIn', index: 0, of: 2 },
      { type: 'worker_start', id: 'w2', agent: 'writer', item: 'X', index: 1, of: 2 },
      { type: 'worker_end', id: 'w1', ok: true, collected: { post: 'p' } },
      { type: 'worker_end', id: 'w2', ok: false, error: 'no result after 12 steps' },
      { type: 'collect', into: 'posts', count: 2 },
      { type: 'text', delta: 'Here are your posts.' }, { type: 'done' },
    ] });
    const t = io(['write posts', null]);
    expect(await main(['agent', 'faq', 'chat'], t)).toBe(0);
    expect(t.stdout).toContain('worker writer · LinkedIn (1 of 2) started');
    expect(t.stdout).toContain('worker writer · X (2 of 2) started');
    expect(t.stdout).toMatch(/worker writer · LinkedIn ✓ done/);
    expect(t.stdout).toMatch(/worker writer · X ✗ failed  \d\d:\d\d  no result after 12 steps/);
    expect(t.stdout).toContain('collected 2 results into posts');
    expect(t.stdout).toContain('faq › Here are your posts.');
  });
});

describe('run --json (§10)', () => {
  it('one JSON object: agent, conversation, reply, files and cost', async () => {
    session();
    routes['POST /api/sessions/s1/messages'] = () => ({ sse: [{ type: 'text', delta: "No, we're closed on weekends." }, { type: 'files', agent: true, files: [{ name: 'hours.pdf' }] }, { type: 'done' }] });
    const t = io([]);
    expect(await main(['agent', 'hours-bot', 'run', 'Are you open on Saturday?', '--json'], t)).toBe(0);
    expect(JSON.parse(t.stdout)).toEqual({ agent: 'hours-bot', conversation: 's1', reply: "No, we're closed on weekends.", files: ['hours.pdf'], cost: 0.031 });
    expect(t.stdout.trim().split('\n')).toHaveLength(1);
  });
  it('an approval without --yes is left waiting: exit 1, said on stderr', async () => {
    session();
    routes['POST /api/sessions/s1/messages'] = () => ({ sse: [{ type: 'approval_needed', approval: { id: 'a1', kind: 'tool', step: 1, items: [{ skill: 'send-email', args: {} }] } }, { type: 'done' }] });
    const t = io([]);
    expect(await main(['agent', 'faq', 'run', 'send', '--json'], t)).toBe(1);
    expect(JSON.parse(t.stdout).reply).toBe('');
    expect(t.stderr).toContain('Waiting for approval: send-email (add --yes to approve)');
  });
});

describe('step 2 (2-14): one conversation', () => {
  const view = (extra: Record<string, unknown> = {}) => ({ statusLabel: 'open', sourceLabel: 'Try', who: 'V4 Owner', mine: false, decisions: [], files: [], finish: { finished: false, over: false, placeholder: '', afterSend: 'send' }, status: 'open', source: 'try', delete: { offered: true, allowed: true, title: 'Delete conversation', question: 'Delete this conversation? Its messages and its files that are not saved to the repository are removed. This cannot be undone.' }, ...extra });
  it('S2-02: another member\'s conversation shows their words under their name; S2-06: a team reply under the person and the team', async () => {
    routes['GET /api/sessions/s1'] = () => ({ json: { id: 's1', agent: 'faq', status: 'active', transcript: [{ role: 'user', text: 'Hi' }, { role: 'human', name: 'Dana', team: 'Billing', text: 'On it' }], view: view() } });
    const t = io([]);
    expect(await main(['conversation', 's1'], t), t.stderr).toBe(0);
    const out = stripAnsi(t.stdout);
    expect(out).toContain('V4 Owner › Hi');
    expect(out).not.toContain('you › Hi');
    expect(out).toContain('Dana · Billing › On it');
  });
  it('S2-05: `aka conversation <id> delete` asks the console\'s question, then deletes; n keeps it; a refusal sends nothing', async () => {
    routes['GET /api/sessions/s1'] = () => ({ json: { id: 's1', agent: 'faq', status: 'active', transcript: [], view: view() } });
    routes['DELETE /api/sessions/s1'] = () => ({ json: { ok: true, deleted: 's1' } });
    const no = io(['n']);
    expect(await main(['conversation', 's1', 'delete'], no)).toBe(1);
    expect(no.stdout).toContain('Delete this conversation?');
    expect(no.stdout).toContain('Not deleted.');
    expect(seen.some((s) => s.method === 'DELETE')).toBe(false);
    const y = io(['y']);
    expect(await main(['conversation', 's1', 'delete'], y)).toBe(0);
    expect(stripAnsi(y.stdout)).toContain('✓ Deleted the conversation.');
    expect(seen.filter((s) => s.method === 'DELETE').map((s) => s.path)).toEqual(['/api/sessions/s1']);
    seen = [];
    routes['GET /api/sessions/s1'] = () => ({ json: { id: 's1', agent: 'faq', status: 'active', transcript: [], view: view({ delete: { offered: true, allowed: false, title: 'Delete conversation · needs delete on Conversations (you are Viewer)', question: 'q' } }) } });
    const v = io([]);
    expect(await main(['conversation', 's1', 'delete', '--yes'], v)).toBe(1);
    expect(stripAnsi(v.stderr)).toContain('Delete conversation · needs delete on Conversations (you are Viewer)');
    expect(seen.some((s) => s.method === 'DELETE')).toBe(false);
  });
});

describe('step 2 (2-14): S2-108 teams notes', () => {
  it('`aka teams add` prints the saved team\'s notes, not the whole file\'s warnings again', async () => {
    routes['GET /api/teams'] = () => ({ json: { teams: [], can: { newTeam: { allowed: true, title: 'New team' }, editTeam: { allowed: true, title: 'Edit team' }, removeTeam: { allowed: true, title: 'Remove' } } } });
    routes['PUT /api/teams/front-desk'] = () => ({ json: { ok: true, teams: [], team: { id: 'front-desk', name: 'Front desk' }, message: 'Saved team Front desk', diagnostics: [{ level: 'warning', message: 'teams.yaml: team "billing": member "bob" is not an email; skipped' }], notes: [] } });
    const t = io([]);
    expect(await main(['teams', 'add', 'front-desk', '--members', 'jo@x.test'], t), t.stderr).toBe(0);
    expect(stripAnsi(t.stdout)).toContain('✓ Saved team Front desk');
    expect(t.stdout).not.toContain('bob');
  });
});

describe('context lines', () => {
  it('no model calls yet', () => {
    expect(contextLines(makeUi({ tty: false, env: {} }), { agent: 'a', sections: [{ name: 'Transcript', items: 0, chars: 0 }], totalChars: 0, approxTokens: 0 })).toEqual([
      '  Transcript   0 messages  0 chars',
      '  Cost so far  no model calls yet',
    ]);
  });
});
