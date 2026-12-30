// A team's work in the terminal: `aka conversation <id>` and its setup, the block under a running turn, plain lines without
// a terminal, `--json`, and an older server's answer.
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadOrCreateKey, updateConfig } from '@agentkubeapp/core';
import { main, printer, type Io } from '../src/cli.js';
import { Scrollback } from '../src/ui/scrollback.js';
import { TEAM_POLL_MS, liveTeam, teamLines, type TeamRead } from '../src/ui/team.js';
import { makeUi, stripAnsi } from '../src/ui/index.js';

const NOW = Date.parse('2026-12-20T14:30:00');
const ago = (s: number) => new Date(NOW - s * 1000).toISOString();
const at = (hhmm: string) => new Date(`2026-12-20T${hhmm}:00`).toISOString();
const ui = (o: { tty?: boolean; columns?: number } = {}) => makeUi({ tty: o.tty ?? false, env: o.tty ? { TERM: 'xterm-256color' } : {}, columns: o.columns ?? 80 });

const TEAM: TeamRead = {
  askedFrom: 'ChatGPT',
  linked: [
    { conversation: '43', agent: 'pulse-planner', status: 'done', state: 'done', toolRuns: 1, activity: { at: ago(600), kind: 'answer', text: 'Plan ready: 5 areas to check' } },
    { conversation: '44', agent: 'pulse-mobile', status: 'running', state: 'waiting', toolRuns: 2, waiting: { title: 'Approve 3 packages', who: 'Owner', inboxItem: 'i1' }, activity: { at: ago(60), kind: 'waiting', text: 'Owner needs to approve 3 packages (pulse-mobile-deps)' } },
    { conversation: '45', agent: 'pulse-security', status: 'running', state: 'working', toolRuns: 4, activity: { at: ago(20), kind: 'tool', text: 'Ran pulse-secrets-scan' } },
    { conversation: '46', agent: 'pulse-api', status: 'running', state: 'ended', toolRuns: 3, activity: { at: ago(2400), kind: 'answer', text: 'Saved an answer: "Checking the 12 endpoints"' } },
    { conversation: '47', agent: 'pulse-docs', status: 'running', state: 'quiet', toolRuns: 1, activity: { at: ago(720), kind: 'tool', text: 'Ran pulse-docs-links' } },
    { conversation: '48', agent: 'pulse-tests', status: 'failed', state: 'failed', toolRuns: 2, error: 'pulse-tests-run stopped: the test database did not answer' },
  ],
  handovers: [
    { at: at('14:18'), from: 'pulse-lead', to: 'pulse-planner', kind: 'task', text: 'Task: plan the release check' },
    { at: at('14:20'), from: 'pulse-planner', to: 'pulse-lead', kind: 'result', text: 'Result: plan ready, 5 areas to check' },
    { at: at('14:27'), from: 'pulse-tests', to: 'pulse-lead', kind: 'result', text: 'Failed: pulse-tests-run stopped: the test database did not answer' },
  ],
};

let server: Server; let home: string;
let routes: Record<string, (body: unknown) => { status?: number; json?: unknown; sse?: unknown[] }>;
let seen: string[];
beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-team-'));
  loadOrCreateKey(home); routes = {}; seen = [];
  server = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d)); req.on('end', () => {
      const p = `${req.method} ${new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/console/, '')}`;
      seen.push(p);
      const r = routes[p]?.(raw ? JSON.parse(raw) : undefined) ?? { status: 404, json: { error: `no route ${p}` } };
      if (r.sse) { res.writeHead(200, { 'content-type': 'text/event-stream' }); for (const ev of r.sse) res.write(`data: ${JSON.stringify(ev)}\n\n`); res.end(); return; }
      res.writeHead(r.status ?? 200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r.json ?? {}));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  updateConfig({ base: `http://127.0.0.1:${(server.address() as { port: number }).port}/console`, token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
});
afterEach(() => { vi.useRealTimers(); server.close(); rmSync(home, { recursive: true, force: true }); });

function io(answers: string[] = [], o: Partial<Io> = {}) {
  const t = { stdout: '', stderr: '', out: (s: string) => { t.stdout += s; }, err: (s: string) => { t.stderr += s; }, ask: async (p: string) => { t.stdout += p; return answers.shift() ?? null; }, open: () => undefined, onInterrupt: () => () => undefined, cwd: home, env: { AGENTKUBEAPP_HOME: home } as NodeJS.ProcessEnv, ...o };
  return t;
}

describe('the team of a conversation', () => {
  it('at 80 columns: the summary, each worker\'s state, tool runs and last activity, the hand-overs; no row is wider', () => {
    const lines = teamLines(ui(), TEAM, NOW).map(stripAnsi);
    const text = lines.join('\n');
    for (const l of lines) expect([...l].length, l).toBeLessThanOrEqual(80);
    const flat = text.replace(/\s+/g, ' ');
    expect(lines[0]).toContain('Team · asked from ChatGPT');
    expect(flat).toContain('6 workers: 1 done, 1 working, 1 waiting for approval,');
    expect(text).toMatch(/ID +WORKER +STATE +TOOL RUNS/);
    expect(text).toMatch(/43 +pulse-planner +Done +1/);
    expect(text).toMatch(/44 +pulse-mobile +Waiting +2/);
    expect(text).toMatch(/45 +pulse-security +Working +4/);
    expect(flat).toContain('Ended, no activity for 40 minutes');
    expect(flat).toContain('No activity for 12 minutes');
    expect(text).toMatch(/48 +pulse-tests +Failed +2/);
    expect(flat).toContain('Plan ready: 5 areas to check');
    expect(flat).toContain('Owner needs to approve 3 packages (pulse-mobile-deps)');
    expect(flat).toContain('Ran pulse-secrets-scan, 20 seconds ago');
    expect(flat).toContain('pulse-tests-run stopped: the test database did not answer');
    expect(text).toMatch(/TIME +FROM +TO +WHAT/);
    expect(text).toMatch(/14:18 +pulse-lead +pulse-planner +Task: plan the release check/);
    expect(lines.at(-1)).toContain('aka conversation <id>');
  });

  it('on a wide terminal the last activity is on the worker\'s own line', () => {
    expect(teamLines(ui({ columns: 160 }), TEAM, NOW).map(stripAnsi).join('\n')).toMatch(/43 +pulse-planner +Done +1 +Plan ready: 5 areas to check/);
  });

  it('a reviewer\'s row says its decision; no hand-overs, no list of them', () => {
    const text = teamLines(ui(), { linked: [
      { conversation: '49', agent: 'pulse-reviewer', status: 'done', state: 'done', toolRuns: 0, decision: { decision: 'changes', note: 'name the slow endpoints', by: { agent: 'pulse-reviewer' } } },
      { conversation: '50', agent: 'pulse-reviewer', status: 'done', state: 'done', toolRuns: 0, decision: { decision: 'approved', by: { agent: 'pulse-reviewer' } } },
    ] as TeamRead['linked'] }, NOW).map(stripAnsi).join('\n');
    expect(text).toContain('changes: name the slow endpoints');
    expect(text).toMatch(/50 +pulse-reviewer +Done +0 +approved|50 +pulse-reviewer +Done +0\n +approved/);
    expect(text).not.toContain('Hand-overs');
  });
});

describe('aka conversation <id>', () => {
  const conv = { id: '42', agent: 'pulse-lead', status: 'active', transcript: [{ role: 'user', text: 'Check the app' }, { role: 'user', agent: 'pulse-planner', text: 'Plan ready' }, { role: 'assistant', text: 'On it.' }] };

  it('shows the team after the messages, a worker\'s result under its name; --json passes the fields through', async () => {
    routes['GET /api/sessions/42'] = () => ({ json: { ...conv, ...TEAM } });
    let t = io();
    expect(await main(['conversation', '42'], t), t.stderr).toBe(0);
    expect(t.stdout.indexOf('Team · asked from ChatGPT')).toBeGreaterThan(t.stdout.indexOf('On it.'));
    expect(t.stdout).toContain('Hand-overs');
    expect(t.stdout).toContain('pulse-planner › Plan ready');
    t = io();
    expect(await main(['conversation', '42', '--json'], t), t.stderr).toBe(0);
    const j = JSON.parse(t.stdout);
    expect(j.linked).toEqual(TEAM.linked); expect(j.handovers).toEqual(TEAM.handovers); expect(j.askedFrom).toBe('ChatGPT');
  });

  it('a conversation without a team, or an older server\'s: as before', async () => {
    routes['GET /api/sessions/42'] = () => ({ json: conv });
    let t = io();
    expect(await main(['conversation', '42'], t)).toBe(0);
    expect(t.stdout).not.toContain('Team ·');
    routes['GET /api/sessions/42/context'] = () => ({ json: { agent: 'pulse-lead', setup: { title: 'Leads', type: 'custom', steps: '# Step 1', skills: [], tools: [], knowledge: [] }, note: 'n', linked: [{ conversation: '43', agent: 'pulse-planner', status: 'done' }] } });
    t = io();
    expect(await main(['conversation', '42', 'setup'], t), t.stderr).toBe(0);
    expect(t.stdout).toContain('43 pulse-planner (done)');
    expect(t.stdout).not.toContain('Hand-overs');
  });

  it('setup shows the same team in place of the linked chats, and --json its fields', async () => {
    routes['GET /api/sessions/42/context'] = () => ({ json: { agent: 'pulse-lead', setup: { title: 'Leads', type: 'custom', steps: '# Step 1', skills: [], tools: [], knowledge: [] }, note: 'n', ...TEAM } });
    let t = io();
    expect(await main(['conversation', '42', 'setup'], t), t.stderr).toBe(0);
    expect(t.stdout).toContain('Team · asked from ChatGPT');
    expect(t.stdout).toContain('Hand-overs');
    expect(t.stdout).not.toContain('Linked chats');
    t = io();
    expect(await main(['conversation', '42', 'setup', '--json'], t)).toBe(0);
    expect(JSON.parse(t.stdout)).toMatchObject({ linked: TEAM.linked, handovers: TEAM.handovers, askedFrom: 'ChatGPT' });
  });
});

const START = [{ type: 'worker_start', id: '43', agent: 'pulse-planner', item: 'plan', index: 0, of: 2 }, { type: 'worker_start', id: '44', agent: 'pulse-mobile', index: 1, of: 2, task: 'mobile' }];

describe('the team while a turn runs', () => {
  it('in a terminal: one block over the moving line, redrawn in place, whole and once at the end', async () => {
    vi.useFakeTimers({ now: NOW });
    const screen = new Scrollback();
    const read = vi.fn(async (): Promise<TeamRead> => ({ askedFrom: 'the CLI', handovers: [], linked: [
      { conversation: '43', agent: 'pulse-planner', status: 'running', state: 'working', toolRuns: 4, activity: { at: ago(20), kind: 'tool', text: 'Ran pulse-secrets-scan' } },
      { conversation: '44', agent: 'pulse-mobile', status: 'running', state: 'working', toolRuns: 2 },
    ] }));
    const shown = () => screen.lines.map(stripAnsi).join('\n');
    const count = (s: string) => shown().split(s).length - 1;
    const t = io([], { out: (s) => screen.write(s), tty: true, columns: 80 } as Partial<Io>);
    const p = printer(ui({ tty: true }), t as Io, { prefix: 'pulse-lead', tools: true, team: read });
    for (const ev of START) p(ev);
    await vi.advanceTimersByTimeAsync(100);
    expect(shown()).toContain('started  14:30  Task: plan');
    expect(shown()).toContain('started  14:30  Task: mobile');
    expect(shown()).toContain('Team · asked from the CLI');
    expect(shown()).toMatch(/pulse-planner +4 +Working · Ran pulse-secrets-scan, 20 seconds ago/);
    p({ type: 'worker_question', id: '44', agent: 'pulse-mobile', question: 'Which app should I check, iPhone or Android?' });
    await vi.advanceTimersByTimeAsync(TEAM_POLL_MS * 3);
    expect(read.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(shown().replace(/\s+/g, ' ')).toContain('Waiting for you · Asks you: "Which app should I check, iPhone or Android?"');
    expect(count('Team ·')).toBe(1);
    for (const l of screen.lines) expect([...stripAnsi(l)].length).toBeLessThanOrEqual(80);
    p({ type: 'worker_end', id: '43', ok: true, collected: { plan: 'Plan ready: 5 areas' } });
    p({ type: 'worker_end', id: '44', ok: false, error: 'no result after 12 steps' });
    await vi.advanceTimersByTimeAsync(100);
    p({ type: 'text', delta: 'All checked.' }); p({ type: 'done' }); p.end();
    const calls = read.mock.calls.length;
    await vi.advanceTimersByTimeAsync(TEAM_POLL_MS * 3);
    expect(read.mock.calls.length).toBe(calls);
    expect(count('Team ·')).toBe(1);
    expect(shown()).toContain('✓ done  14:30  Plan ready: 5 areas');
    expect(shown()).toContain('✗ failed  14:30  no result after 12 steps');
    expect(shown()).toMatch(/pulse-mobile +2 +Failed · no result after 12 steps/);
    expect(shown().indexOf('All checked.')).toBeGreaterThan(shown().indexOf('Team ·'));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a narrow terminal: the state goes under the worker\'s name, no row is wider', () => {
    let out = '';
    const team = liveTeam(ui({ tty: true, columns: 40 }), { out: (s) => { out += s; }, redraw: () => undefined });
    for (const ev of START) team.event(ev);
    team.event({ type: 'worker_end', id: '43', ok: false, error: `see ${'x'.repeat(90)}` });
    team.draw(); team.end();
    for (const l of stripAnsi(out).split('\n')) expect([...l].length, l).toBeLessThan(40);
  });

  it('a stopped turn: the block stays once, its unfinished workers stopped, nothing goes on', () => {
    vi.useFakeTimers({ now: NOW });
    const screen = new Scrollback();
    const p = printer(ui({ tty: true }), io([], { out: (s) => screen.write(s), tty: true, columns: 80 } as Partial<Io>) as Io, { prefix: 'pulse-lead', tools: true });
    for (const ev of START) p(ev);
    p({ type: 'stopped' }); p.end();
    const shown = screen.lines.map(stripAnsi).join('\n');
    expect(shown.split('Team').length - 1).toBe(1);
    expect(shown).toMatch(/pulse-planner[^\n]*Failed · stopped/);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('without a terminal: plain lines only; a question and a quiet worker are said once', async () => {
    vi.useFakeTimers({ now: NOW });
    const t = io();
    const p = printer(ui(), t as Io, { prefix: 'pulse-lead', tools: true, team: async () => ({ handovers: [], linked: [
      { conversation: '43', agent: 'pulse-planner', status: 'running', state: 'quiet', activity: { at: new Date(Date.now() - 600_000).toISOString(), kind: 'tool', text: 'Ran x' } },
      { conversation: '44', agent: 'pulse-mobile', status: 'waiting', state: 'waiting', waiting: { title: 'q', who: '', you: true } },
    ] }) });
    for (const ev of START) p(ev);
    p({ type: 'worker_question', id: '44', agent: 'pulse-mobile', question: 'iPhone or Android?' });
    await vi.advanceTimersByTimeAsync(TEAM_POLL_MS * 3 + 10);
    p.end();
    expect(t.stdout).not.toContain('\x1b');
    expect(t.stdout).toContain('◆ worker pulse-mobile  14:30  Waiting: asks you "iPhone or Android?"\n');
    expect(t.stdout.match(/worker pulse-planner {2}14:30 {2}No activity for 10 minutes/g)).toHaveLength(1);
    expect(t.stdout.match(/Waiting: asks you/g)).toHaveLength(1);
    expect(t.stdout).not.toContain('Team ·');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a read that fails, or an older server\'s answer, never breaks the turn', async () => {
    vi.useFakeTimers({ now: NOW });
    const screen = new Scrollback();
    let n = 0;
    const p = printer(ui({ tty: true }), io([], { out: (s) => screen.write(s), tty: true, columns: 80 } as Partial<Io>) as Io, { tools: true, team: async () => { if (n++ % 2) throw new Error('no'); return {}; } });
    for (const ev of START) p(ev);
    await vi.advanceTimersByTimeAsync(TEAM_POLL_MS * 2);
    p.end();
    expect(screen.lines.map(stripAnsi).join('\n')).toMatch(/pulse-planner · plan +Working/);
  });

  it('`run` makes one conversation and reads that one', async () => {
    routes['POST /api/sessions'] = () => ({ status: 201, json: { id: 's1' } });
    routes['GET /api/sessions/s1'] = () => ({ json: { id: 's1', agent: 'pulse-lead', status: 'active', ...TEAM } });
    routes['POST /api/sessions/s1/messages'] = () => ({ sse: [...START, { type: 'text', delta: 'Done.' }, { type: 'done' }] });
    const t = io([], { tty: true, columns: 80 } as Partial<Io>);
    t.env = { ...t.env, TERM: 'xterm-256color' };
    expect(await main(['agent', 'pulse-lead', 'run', 'check'], t as Io), t.stderr).toBe(0);
    expect(seen.filter((s) => s === 'POST /api/sessions')).toHaveLength(1);
    expect(t.stdout).toContain('Done.');
  });
});
