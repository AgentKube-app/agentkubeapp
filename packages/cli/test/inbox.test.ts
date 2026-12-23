// Capability 14: `aka inbox` as the console's Inbox, against a mock of the API: the filters as the console sends them, the
// server's counts and thread, reply (pick first, then the reply), hand back, close, the note optional on changes, the
// "picked by <Name>" refusal in the console's words, and the waiting number from the server.
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadOrCreateKey, updateConfig } from '@agentkubeapp/core';
import { appHeaderInfo, main, type Io } from '../src/cli.js';

type Reply = { status?: number; json?: unknown };
let server: Server; let base: string; let home: string;
let routes: Record<string, (body: unknown, url: URL) => Reply>;
let seen: Array<{ method: string; path: string; query: string; body: unknown }>;

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-inbox-'));
  loadOrCreateKey(home);
  routes = {}; seen = [];
  server = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d)); req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const p = url.pathname.replace(/^\/console/, '');
      const body = raw ? JSON.parse(raw) : undefined;
      seen.push({ method: req.method ?? '', path: p, query: url.search, body });
      const h = routes[`${req.method} ${p}`];
      const r: Reply = h ? h(body, url) : { status: 404, json: { error: `no route ${req.method} ${p}` } };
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
const ITEM = { id: 'i1', session: 's1', agent: 'faq', team: 'support', teamName: 'Support', reason: 'Help · help', status: 'waiting', state: 'todo', type: 'handoff', createdAt: '2026-11-30T10:00:00.000Z' };
const COUNTS = { all: 3, forme: 1, team: 1, done: 1, waiting: 1 };

describe('aka inbox (capability 14)', () => {
  it('lists with the console chips and the server counts; --filter sends the console query', async () => {
    routes['GET /api/inbox'] = () => ({ json: { as: 'a@acme.test', name: 'A', teams: ['support'], items: [ITEM], counts: COUNTS } });
    const t = io();
    expect(await main(['inbox'], t)).toBe(0);
    expect(t.stdout).toContain('All 3 · For me 1 · Team 1 · Done 1');
    expect(t.stdout).toMatch(/i1 +todo +faq +Support +Help · help/);
    for (const [f, q] of [['forme', '&state=todo,in_progress&tag=for_me'], ['team', '&state=todo,in_progress&tag=team'], ['done', '&state=done'], ['all', '']]) {
      seen = [];
      expect(await main(['inbox', '--filter', f], io())).toBe(0);
      // R2 (2-4): the organization-wide Inbox, as the console's
      expect(seen[0].query).toBe(`?as=a%40acme.test${q}&projects=all`);
    }
    expect(await main(['inbox', '--filter', 'mine'], io())).toBe(2);
  });
  it('--json: the items and the counts', async () => {
    routes['GET /api/inbox'] = () => ({ json: { as: 'a@acme.test', name: 'A', teams: [], items: [ITEM], counts: COUNTS } });
    const t = io();
    expect(await main(['inbox', '--json'], t)).toBe(0);
    expect(JSON.parse(t.stdout)).toEqual({ items: [ITEM], counts: COUNTS });
  });
  it('an empty filter says so; an empty Inbox says "Nothing waiting."', async () => {
    routes['GET /api/inbox'] = () => ({ json: { as: 'a@acme.test', name: 'A', teams: ['support'], items: [], counts: { ...COUNTS, all: 0 } } });
    let t = io(); await main(['inbox'], t); expect(t.stdout).toContain('Nothing waiting.');
    t = io(); await main(['inbox', '--filter', 'forme'], t); expect(t.stdout).toContain('No for me items.');
  });
  it('aka inbox <id>: the team and its size, the server thread and files, who else has it; marks it read as the console does', async () => {
    routes['GET /api/inbox/i1'] = () => ({ json: {
      item: { ...ITEM, status: 'picked', state: 'in_progress', pickedBy: 'jo@acme.test', pickedByName: 'Jo', read: false },
      session: { id: 's1', status: 'waiting_human', step: 1 },
      thread: [{ kind: 'customer', who: 'Sam', text: 'help me', ts: '2026-11-30T10:00:00.000Z' }, { kind: 'line', text: 'faq handed this to Support', ts: '2026-11-30T10:00:01.000Z' }],
      files: [{ name: 'id.png', from: 'user' }],
      teamSize: 2,
    } });
    routes['POST /api/inbox/i1/read'] = () => ({ json: { item: ITEM } });
    const t = io();
    expect(await main(['inbox', 'i1'], t)).toBe(0);
    expect(t.stdout).toContain('To: Support (2 members)');
    expect(t.stdout).toContain('Jo is handling this');
    expect(t.stdout).toContain('Sam · customer');
    expect(t.stdout).toContain('    help me');
    expect(t.stdout).toContain('— faq handed this to Support');
    expect(t.stdout).toContain('id.png · user');
    expect(seen.map((s) => `${s.method} ${s.path}`)).toEqual(['GET /api/inbox/i1', 'POST /api/inbox/i1/read']);
    expect(seen[1].body).toEqual({ as: 'a@acme.test' });
    // already read for this person: no second read (the console reads only an unread item); one member: "1 member"
    routes['GET /api/inbox/i1'] = () => ({ json: { item: { ...ITEM, read: true }, session: null, thread: null, files: [], teamSize: 1 } });
    seen = [];
    const t2 = io();
    expect(await main(['inbox', 'i1'], t2)).toBe(0);
    expect(t2.stdout).toContain('To: Support (1 member)');
    expect(seen.map((s) => `${s.method} ${s.path}`)).toEqual(['GET /api/inbox/i1']);
  });
  it('aka inbox <id>: the thread newest first (the server\'s thread read backwards, as the console); a done item\'s outcome line and note', async () => {
    routes['GET /api/inbox/i2'] = () => ({ json: {
      item: { ...ITEM, id: 'i2', status: 'returned', state: 'done', read: true, note: 'Check the ID.', pickedBy: 'a@acme.test', pickedByName: 'A Person' },
      session: { id: 's1', status: 'active', step: 1 },
      thread: [
        { kind: 'customer', who: 'Sam', text: 'first', ts: '2026-11-30T10:00:00.000Z' },
        { kind: 'line', text: 'faq handed this to Support', ts: '2026-11-30T10:00:01.000Z' },
        { kind: 'team', who: 'A Person', team: 'Support', text: 'third', ts: '2026-11-30T10:02:00.000Z' },
      ],
      files: [],
      outcome: { text: 'Handed back to faq by A Person', at: '2026-11-30T10:05:00.000Z' },
    } });
    const t = io();
    expect(await main(['inbox', 'i2'], t)).toBe(0);
    const o = t.stdout;
    expect(o.indexOf('third')).toBeLessThan(o.indexOf('faq handed this to Support'));
    expect(o.indexOf('faq handed this to Support')).toBeLessThan(o.indexOf('first'));
    const when = new Date('2026-11-30T10:05:00.000Z');
    const at = `${when.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`;
    expect(o).toContain(`Handed back to faq by A Person · ${at}`);
    expect(o).toContain('Private note to faq: Check the ID.');
    expect(o.indexOf('first')).toBeLessThan(o.indexOf('Handed back to faq by'));
    // an agent reviewer's decision reads "by agent <name>", its rounds on the thread (the server's words)
    routes['GET /api/inbox/i3'] = () => ({ json: {
      item: { ...ITEM, id: 'i3', status: 'returned', state: 'done', type: 'approval', read: true, decision: 'approved', decidedBy: { agent: 'checker' },
        packet: { review: { agent: 'checker', maxRounds: 3, rounds: [{ round: 1, decision: 'changes', note: 'Use the new logo', at: '2026-11-30T10:01:00.000Z' }, { round: 2, decision: 'approved', at: '2026-11-30T10:03:00.000Z' }] } } },
      session: { id: 's1', status: 'active', step: 3 },
      thread: [
        { kind: 'line', text: 'agent checker asked for changes (round 1 of 3): Use the new logo', ts: '2026-11-30T10:01:00.000Z' },
        { kind: 'line', text: 'faq handed this to agent checker for review (round 2 of 3); Support can step in at any time', ts: '2026-11-30T10:02:00.000Z' },
        { kind: 'line', text: 'agent checker approved (round 2 of 3)', ts: '2026-11-30T10:03:00.000Z' },
      ],
      files: [],
      outcome: { text: 'Approved by agent checker', at: '2026-11-30T10:03:00.000Z' },
    } });
    const t3 = io();
    expect(await main(['inbox', 'i3'], t3)).toBe(0);
    expect(t3.stdout).toContain('Approved by agent checker');
    expect(t3.stdout).toContain('agent checker asked for changes (round 1 of 3): Use the new logo');
    const j = io();
    expect(await main(['inbox', 'i3', '--json'], j)).toBe(0);
    expect(JSON.parse(j.stdout).item.decidedBy).toEqual({ agent: 'checker' });
    // an open item has no outcome line
    routes['GET /api/inbox/i2'] = () => ({ json: { item: { ...ITEM, id: 'i2', read: true }, session: null, thread: null, files: [] } });
    const t2 = io();
    await main(['inbox', 'i2'], t2);
    expect(t2.stdout).not.toMatch(/Handed back|Closed|Approved/);
  });
  it('--search sends the console\'s ?q= before the filter; no hit says so', async () => {
    routes['GET /api/inbox'] = () => ({ json: { as: 'a@acme.test', name: 'A', teams: ['support'], items: [], counts: { all: 0, forme: 0, team: 0, done: 0, waiting: 0 } } });
    const t = io();
    expect(await main(['inbox', '--search', 'refund please', '--filter', 'team'], t)).toBe(0);
    expect(seen[0].query).toBe('?as=a%40acme.test&q=refund%20please&state=todo,in_progress&tag=team&projects=all');
    expect(t.stdout).toContain('No results for “refund please”');
    routes['GET /api/inbox'] = () => ({ json: { as: 'a@acme.test', name: 'A', teams: ['support'], items: [ITEM], counts: COUNTS } });
    const t2 = io();
    expect(await main(['inbox', '--search', 'help', '--json'], t2)).toBe(0);
    expect(JSON.parse(t2.stdout)).toEqual({ items: [ITEM], counts: COUNTS });
  });
  it('reply picks first, then replies (the console Conversation rule); a refusal "picked by" reads "<Name> took this over"', async () => {
    routes['POST /api/inbox/i1/pick'] = () => ({ json: { item: ITEM } });
    routes['POST /api/inbox/i1/messages'] = () => ({ json: { ok: true, delivered: 1 } });
    const t = io();
    expect(await main(['inbox', 'reply', 'i1', 'Hello', 'there'], t)).toBe(0);
    expect(seen.map((s) => `${s.method} ${s.path}`)).toEqual(['POST /api/inbox/i1/pick', 'POST /api/inbox/i1/messages']);
    expect(seen[1].body).toEqual({ as: 'a@acme.test', text: 'Hello there' });
    routes['POST /api/inbox/i1/pick'] = () => ({ status: 409, json: { error: 'picked by Jo', pickedBy: 'jo@acme.test' } });
    const t2 = io();
    expect(await main(['inbox', 'reply', 'i1', 'Hi'], t2)).toBe(1);
    expect(t2.stderr).toContain('Jo took this over');
    expect(await main(['inbox', 'reply', 'i1'], io())).toBe(2);
  });
  it('handback with a note (Inbox page) or a step (Conversation page), never both; close; changes without a note', async () => {
    routes['POST /api/inbox/i1/handback'] = () => ({ json: { item: ITEM, session: { step: 2 } } });
    routes['POST /api/inbox/i1/close'] = () => ({ json: { item: ITEM } });
    routes['POST /api/inbox/i1/decision'] = () => ({ json: { item: ITEM } });
    let t = io();
    expect(await main(['inbox', 'handback', 'i1', 'carry', 'on'], t)).toBe(0);
    expect(seen[0].body).toEqual({ as: 'a@acme.test', note: 'carry on' });
    seen = [];
    t = io();
    expect(await main(['inbox', 'handback', 'i1', '--step', '2'], t)).toBe(0);
    expect(seen[0].body).toEqual({ as: 'a@acme.test', step: 2 });
    expect(t.stdout).toContain('Handed back i1 to faq at step 2.');
    seen = [];
    t = io();
    expect(await main(['inbox', 'handback', 'i1', '--step', '2', 'carry', 'on'], t)).toBe(2);
    expect(t.stderr).toContain('The console offers a private note (Inbox) or a step (Conversation), not both');
    expect(seen).toEqual([]);
    expect(await main(['inbox', 'handback', 'i1', '--step', 'two'], io())).toBe(2);
    t = io();
    expect(await main(['inbox', 'close', 'i1'], t)).toBe(0);
    expect(t.stdout).toContain('Closed i1.');
    seen = [];
    expect(await main(['inbox', 'changes', 'i1'], io())).toBe(0);
    expect(seen[0].body).toEqual({ as: 'a@acme.test', decision: 'changes' });
    routes['POST /api/inbox/i1/close'] = () => ({ status: 403, json: { error: 'picked by Jo' } });
    t = io();
    expect(await main(['inbox', 'close', 'i1'], t)).toBe(1);
    expect(t.stderr).toContain('Jo took this over');
  });
  it('step 2-2 C9: hand back names the step and the others; a reply on a done item says so in words, not a raw 409', async () => {
    routes['POST /api/inbox/i1/handback'] = () => ({ json: { item: ITEM, session: { step: 2 }, stepName: 'Collect details', steps: [{ n: 1, name: 'Greet' }, { n: 2, name: 'Collect details' }, { n: 3, name: 'Wrap up' }] } });
    let t = io();
    expect(await main(['inbox', 'handback', 'i1'], t)).toBe(0);
    expect(t.stdout).toContain('Handed back i1 to faq at step 2 · Collect details.');
    expect(t.stdout).toContain('To resume at another step: aka inbox handback <id> --step <n> (1 Greet · 3 Wrap up)');
    routes['POST /api/inbox/i1/pick'] = () => ({ status: 409, json: { error: 'This item is done: it was handed back to the agent, which has the conversation again (item is returned)' } });
    t = io();
    expect(await main(['inbox', 'reply', 'i1', 'Hi'], t)).toBe(1);
    expect(t.stderr).toContain('This item is done: it was handed back to the agent, which has the conversation again');
    expect(t.stderr).not.toMatch(/Error 409|item is returned/);
  });
  it('step 2-2 S2-08: the list shows the server title; the item shows its title and the captured facts; a schedule prompt is not "customer"', async () => {
    const it2 = { ...ITEM, title: 'Approval needed: Manager review', facts: [{ name: 'amount', value: '$1,450' }, { name: 'employee name', value: 'Ana' }], read: true };
    routes['GET /api/inbox'] = () => ({ json: { as: 'a@acme.test', name: 'A', teams: ['support'], items: [it2], counts: COUNTS } });
    let t = io();
    expect(await main(['inbox'], t)).toBe(0);
    expect(t.stdout).toMatch(/i1 +todo +faq +Support +Approval needed: Manager review/);
    routes['GET /api/inbox/i1'] = () => ({ json: { item: it2, session: { id: 's1', status: 'active', step: 1 }, thread: [{ kind: 'customer', who: 'Schedule weekly', role: 'scheduled run', text: 'Run the weekly report', ts: '2026-11-30T10:00:00.000Z' }], files: [] } });
    t = io();
    expect(await main(['inbox', 'i1'], t)).toBe(0);
    expect(t.stdout).toContain('Approval needed: Manager review');
    expect(t.stdout).toContain('Facts');
    expect(t.stdout).toContain('amount: $1,450');
    expect(t.stdout).toContain('Schedule weekly · scheduled run');
    expect(t.stdout).not.toContain('· customer');
  });
  it('aka status "Waiting on you" is the server waiting count (to do only), as the console badge', async () => {
    routes['GET /api/projects'] = () => ({ json: { projects: [] } });
    routes['GET /api/agents'] = () => ({ json: [] });
    routes['GET /api/org/environments/defined'] = () => ({ json: { environments: [] } });
    routes['GET /api/inbox'] = () => ({ json: { items: [{ state: 'todo' }, { state: 'in_progress' }], counts: { ...COUNTS, waiting: 1 } } });
    const t = io();
    expect(await main(['status'], t)).toBe(0);
    expect(t.stdout).toMatch(/Waiting on you 1 · aka inbox/);
    // Step 1 G: the same organization-wide Inbox call as `aka inbox` (api-inbox.ts inboxList)
    expect(seen.find((s) => s.path === '/api/inbox')?.query).toBe('?as=a%40acme.test&projects=all');
  });
  it('Step 1 G: the app header counts the same waiting number from the same Inbox call', async () => {
    routes['GET /api/projects'] = () => ({ json: { projects: [{ slug: 'desk' }], default: 'desk' } });
    routes['GET /api/agents'] = () => ({ json: [{ name: 'faq' }] });
    routes['GET /api/inbox'] = () => ({ json: { items: [{ state: 'todo' }, { state: 'done' }], counts: { ...COUNTS, waiting: 2 } } });
    const info = await appHeaderInfo({ env: { AGENTKUBEAPP_HOME: home } as NodeJS.ProcessEnv });
    expect(info).toMatchObject({ kind: 'welcome', project: 'desk', agents: 1, waiting: 2 });
    expect(seen.find((s) => s.path === '/api/inbox')?.query).toBe('?as=a%40acme.test&projects=all');
  });
  it('Step 1 G: aka inbox pick takes the item over (POST /pick with `as`)', async () => {
    routes['POST /api/inbox/i1/pick'] = () => ({ json: { item: ITEM } });
    const t = io();
    expect(await main(['inbox', 'pick', 'i1'], t)).toBe(0);
    expect(seen.map((s) => `${s.method} ${s.path}`)).toEqual(['POST /api/inbox/i1/pick']);
    expect(seen[0].body).toEqual({ as: 'a@acme.test' });
    expect(t.stdout).toBe('Picked i1.\n');
    routes['POST /api/inbox/i1/pick'] = () => ({ status: 409, json: { error: 'picked by Jo', pickedBy: 'jo@acme.test' } });
    const t2 = io();
    expect(await main(['inbox', 'pick', 'i1'], t2)).toBe(1);
    expect(t2.stderr).toContain('Jo took this over');
  });
  it('a tool run\'s approval (packages held for an advisory) in the Inbox: the title and facts as the console; Approve / Request changes with a note; a non-Owner gets the console\'s refusal words', async () => {
    const pkg = { ...ITEM, id: 'h9', team: 'unassigned', teamName: 'unassigned', type: 'approval', decisions: true, read: true,
      title: 'Approval needed: install vite 5.4.10 despite 1 security advisory',
      facts: [{ name: 'vite 5.4.10', value: 'GHSA-x (high): a bug' }, { name: 'what Approve does', value: 'Approve installs these exact versions despite the advisories, then the tool runs again. Malware is never installed.' }] };
    routes['GET /api/inbox'] = () => ({ json: { as: 'a@acme.test', name: 'A', teams: [], unassigned: true, items: [pkg], counts: COUNTS } });
    let t = io();
    expect(await main(['inbox'], t)).toBe(0);
    expect(t.stdout.replace(/\s+/g, ' ')).toContain('h9 todo faq unassigned Approval needed: install vite 5.4.10 despite 1 security advisory'); // wrapped under its column, never cut
    routes['GET /api/inbox/h9'] = () => ({ json: { item: pkg, session: { id: 's1', status: 'waiting_human', step: 1 }, thread: [], files: [] } });
    t = io();
    expect(await main(['inbox', 'h9'], t)).toBe(0);
    expect(t.stdout).toContain('Approval needed: install vite 5.4.10 despite 1 security advisory');
    expect(t.stdout).toContain('vite 5.4.10: GHSA-x (high): a bug');
    expect(t.stdout).toContain('what Approve does: Approve installs these exact versions');
    // the Owner approves; Request changes carries the note (the agent reads it)
    routes['POST /api/inbox/h9/decision'] = () => ({ json: { item: { ...pkg, status: 'returned' }, decision: 'approved', by: 'A' } });
    seen = [];
    t = io();
    expect(await main(['inbox', 'approve', 'h9'], t)).toBe(0);
    expect(seen[0].body).toEqual({ as: 'a@acme.test', decision: 'approved' });
    expect(t.stdout).toContain('Approved h9.');
    seen = [];
    t = io();
    expect(await main(['inbox', 'changes', 'h9', 'use', 'vite', '5.4.12'], t)).toBe(0);
    expect(seen[0].body).toEqual({ as: 'a@acme.test', decision: 'changes', note: 'use vite 5.4.12' });
    // a non-Owner: the gate's refusal, the server's words (the console shows the same message after its click)
    routes['POST /api/inbox/h9/decision'] = () => ({ status: 403, json: { error: 'forbidden', message: 'Approve install · needs Owner (you are Developer)' } });
    t = io();
    expect(await main(['inbox', 'approve', 'h9'], t)).not.toBe(0);
    expect(t.stderr).toContain('Approve install · needs Owner (you are Developer)');
    expect(t.stderr).not.toMatch(/Error 403/);
  });
  it('help lists the Inbox commands', async () => {
    const t = io();
    expect(await main(['help', 'inbox'], t)).toBe(0);
    for (const u of ['aka inbox [--filter all|forme|team|done] [--search <text>] [--json]', 'aka inbox <id> [--json]', 'aka inbox reply <id> <text>', 'aka inbox handback <id> [note] | aka inbox handback <id> --step <n>', 'aka inbox close <id>']) expect(t.stdout).toContain(u);
  });
});
