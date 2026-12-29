// Packages held for a security advisory, asked in `aka agent <name> chat` and `run`: the same y/n as other tool runs, decided on
// the Inbox item; never with --yes, --json or without a terminal.
import { createServer, type Server, type ServerResponse } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadOrCreateKey, updateConfig } from '@agentkubeapp/core';
import { main, requestAsker, type Io } from '../src/cli.js';
import { makeUi, stripAnsi } from '../src/ui/index.js';

const PACKAGES = [
  { name: 'image-size', version: '1.2.1', advisories: [{ id: 'GHSA-5p2g', severity: 'high' }, { id: 'GHSA-w3rx', severity: 'high' }] },
  { name: 'tar', version: '7.5.24', advisories: [{ id: 'GHSA-9999', severity: 'high' }] },
];
const TITLE = 'install image-size 1.2.1, tar 7.5.24 despite 3 security advisories';
const WAITS = 'Waiting for approval in the Inbox…';
const RESUMED = [{ type: 'handback', step: 1 }, { type: 'action', skill: 'mobile-deps', args: {}, result: 'ok' }, { type: 'text', delta: 'All good.' }, { type: 'state', status: 'active' }, { type: 'done' }];

let server: Server; let home: string; let seen: Array<{ call: string; body?: unknown }>; let streams: Set<ServerResponse>;
let approver: { you: boolean; who: string } | undefined; let onSession: boolean; let decide: () => { status: number; json: unknown }; let pending: boolean;
const send = (res: ServerResponse, evs: unknown[]) => { for (const e of evs) res.write(`data: ${JSON.stringify(e)}\n\n`); };
const emit = (evs: unknown[]) => { for (const s of streams) send(s, evs); };
const request = (who: typeof approver) => ({ title: TITLE, inbox: 'h9', packages: PACKAGES, ...(who ? { approver: who } : {}) });
const approval = (who: typeof approver) => ({ id: 'apr_1', kind: 'tool', step: 1, items: [{ skill: 'mobile-deps', args: {} }], request: request(who) });

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-held-')); loadOrCreateKey(home);
  seen = []; streams = new Set(); approver = { you: true, who: 'Owner' }; onSession = false; pending = true;
  decide = () => { pending = false; emit(RESUMED); return { status: 200, json: { item: {} } }; };
  server = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d)); req.on('end', () => {
      const p = new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/console/, '');
      seen.push({ call: `${req.method} ${p}`, ...(raw ? { body: JSON.parse(raw) } : {}) });
      const json = (v: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
      if (p === '/api/sessions/s1/events') { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(': hi\n\n'); streams.add(res); res.on('close', () => streams.delete(res)); return; }
      if (p === '/api/sessions/s1/messages') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        send(res, [{ type: 'approval_needed', approval: approval(onSession ? undefined : approver) }, { type: 'handoff', packet: { approval: { id: 'apr_1', title: TITLE } } }, { type: 'inbox_item', id: 'h9', team: 'unassigned' }, { type: 'state', status: 'waiting_human' }, { type: 'done' }]);
        res.end(); return;
      }
      if (p === '/api/inbox/h9/decision') { const r = decide(); json(r.json, r.status); return; }
      if (p === '/api/sessions' && req.method === 'POST') { json({ id: 's1' }, 201); return; }
      if (p === '/api/sessions/s1') { json({ id: 's1', agent: 'faq', status: pending ? 'waiting_human' : 'active', transcript: [], ...(pending ? { pendingApproval: approval(approver) } : {}) }); return; }
      json({ error: 'no route' }, 404);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  updateConfig({ base: `http://127.0.0.1:${(server.address() as { port: number }).port}/console`, token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
});
afterEach(() => { for (const s of streams) s.end(); server.closeAllConnections(); server.close(); rmSync(home, { recursive: true, force: true }); });

/** Answers by prompt; a prompt left open keeps its place: the next line typed is the next prompt's, as readline's. */
function io(answers: Array<string | null | (() => Promise<string | null>)>, extra: Partial<Io> = {}) {
  const t = {
    stdout: '', stderr: '', out: (s: string) => { t.stdout += s; }, err: (s: string) => { t.stderr += s; },
    ask: async (prompt: string) => { t.stdout += prompt; const a = answers.length ? answers.shift()! : null; const v = typeof a === 'function' ? await a() : a; if (v !== null) t.stdout += `${v}\n`; return v; },
    open: () => undefined, onInterrupt: () => () => undefined, env: { AGENTKUBEAPP_HOME: home } as NodeJS.ProcessEnv, cwd: home, ...extra,
  };
  return t;
}
const decisions = () => seen.filter((s) => s.call === 'POST /api/inbox/h9/decision').map((s) => s.body);
const chat = (t: ReturnType<typeof io>) => main(['agent', 'faq', 'chat'], t);

describe('a held package in the chat', () => {
  it('an Owner: the packages, y decides the Inbox item, the resumed turn shows', async () => {
    const t = io(['check the mobile packages', 'y', null]);
    expect(await chat(t), t.stderr).toBe(0);
    const out = stripAnsi(t.stdout);
    expect(out).toContain('  ◆ mobile-deps waiting for you\n┃ These packages have high security advisories:\n    image-size 1.2.1   GHSA-5p2g, GHSA-w3rx\n    tar 7.5.24         GHSA-9999\n┃ Approve? (y/n) y\n  Approved. Installing, then the tool runs again.\n');
    expect(out).toContain('faq › All good.');
    expect(out).not.toContain(WAITS);
    // the body `aka inbox approve` sends, nothing more
    expect(decisions()).toEqual([{ as: '', decision: 'approved' }]);
    expect(seen.some((s) => s.call.endsWith('/approval'))).toBe(false);
  });
  it('n leaves it waiting in the Inbox and says so; it requests no changes', async () => {
    const t = io(['check', 'n', null]);
    expect(await chat(t)).toBe(0);
    expect(t.stdout).toContain('Not approved. It still waits in the Inbox (aka inbox approve h9).');
    expect(decisions()).toEqual([]);
  });
  it('not an Owner: who has to approve it, no question', async () => {
    approver = { you: false, who: 'Owner' };
    const t = io(['check', null]);
    expect(await chat(t)).toBe(0);
    expect(t.stdout).toContain('┃ Owner needs to approve this before it works. It waits in the Inbox.');
    expect(t.stdout).not.toContain('Approve? (y/n)');
  });
  it('the approver only on the conversation: read from there; on neither (an older server): today\'s line', async () => {
    onSession = true;
    let t = io(['check', 'y', null]);
    await chat(t);
    expect(decisions()).toHaveLength(1);
    approver = undefined; pending = true;
    t = io(['check', null]);
    await chat(t);
    expect(t.stdout).toContain(`${WAITS} Approval needed: ${TITLE}.`);
    expect(t.stdout).not.toContain('Approve? (y/n)');
  });
  it('approved in the Inbox while the question is open: the turn shows, and the line typed next is the next message', async () => {
    let type!: (l: string | null) => void;
    const typed = new Promise<string | null>((r) => { type = r; });
    const t = io(['check', async () => { setTimeout(() => { pending = false; emit(RESUMED); }, 20); setTimeout(() => type('/exit'), 400); return typed; }]);
    expect(await chat(t), t.stderr).toBe(0);
    expect(t.stdout).toContain('Decided in the Inbox; the conversation goes on.');
    expect(t.stdout).toContain('faq › All good.');
    expect(t.stdout.trimEnd().endsWith('/exit')).toBe(true);
    expect(decisions()).toEqual([]);
  });
  it('a refusal is shown and the chat goes on', async () => {
    decide = () => ({ status: 403, json: { error: 'Only an Owner can approve this.' } });
    const t = io(['check', 'y', null]);
    await chat(t);
    expect(t.stderr).toContain('Only an Owner can approve this.');
    expect(t.stdout).not.toContain('Approved.');
    expect(t.stdout).toContain(WAITS);
  });
  it('without a terminal nothing is asked', async () => {
    for (const extra of [{ interactive: false }, { tty: false }]) {
      const t = io(['check', null], extra);
      await chat(t);
      expect(t.stdout).not.toContain('Approve? (y/n)');
      expect(t.stdout).toContain(WAITS);
    }
    expect(decisions()).toEqual([]);
  });
});

it('the chat reads the app\'s width live, not as it was when the chat opened', () => {
  let cols = 80;
  const on = { ...io([]), get columns() { return cols; } } as Io;
  const asker = requestAsker(makeUi({ tty: false, env: {} }), on);
  cols = 120;
  expect(asker.io.columns).toBe(120);
});

describe('a held package in one run', () => {
  it('an Owner at a terminal is asked; y runs on, n says where it waits', async () => {
    let t = io(['y']);
    expect(await main(['agent', 'faq', 'run', 'check'], t), t.stderr).toBe(0);
    expect(t.stdout).toContain('Approved. Installing, then the tool runs again.');
    expect(t.stdout).toContain('All good.');
    pending = true;
    t = io(['n']);
    await main(['agent', 'faq', 'run', 'check'], t);
    expect(t.stdout).toContain('It still waits in the Inbox (aka inbox approve h9).');
    expect(decisions()).toHaveLength(1);
  });
  it('--yes, --json, both, and no terminal never ask and never approve', async () => {
    for (const [args, extra] of [[['--yes'], {}], [['--json'], {}], [['--json', '--yes'], {}], [[], { interactive: false }]] as Array<[string[], Partial<Io>]>) {
      const t = io(['y'], extra);
      await main(['agent', 'faq', 'run', 'check', ...args], t);
      expect(t.stdout + t.stderr, args.join(' ')).toContain(WAITS);
      expect(t.stdout).not.toContain('Approve? (y/n)');
    }
    expect(decisions()).toEqual([]);
  });
});
