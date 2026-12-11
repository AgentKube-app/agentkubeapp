// Step 3B against a mock of the API: `aka conversation <id> reset` (the console's Reset, asked first here), `aka agent <name>
// edit --new` and /new (Build's New conversation: the last chat archived), `aka inbox files <id>` and `aka skills add`.
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadOrCreateKey, readConfig, updateConfig } from '@agentkubeapp/core';
import { main, type Io } from '../src/cli.js';

type Reply = { status?: number; json?: unknown };
let server: Server; let base: string; let home: string;
let routes: Record<string, (body: unknown, url: URL) => Reply>;
let seen: Array<{ method: string; path: string; query: string; body: unknown }>;

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-s3b-'));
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

function io(answers: Array<string | null> = []): Io & { stdout: string; stderr: string } {
  const o = { stdout: '', stderr: '', out: (t: string) => { o.stdout += t; }, err: (t: string) => { o.stderr += t; }, ask: async (q: string) => { o.stdout += q; return answers.length ? answers.shift()! : null; }, open: () => undefined, onInterrupt: () => () => undefined, env: { AGENTKUBEAPP_HOME: home } as NodeJS.ProcessEnv };
  return o;
}
const calls = () => seen.map((s) => `${s.method} ${s.path}`);

describe('aka conversation <id> reset', () => {
  it('asks first; no sends nothing; yes resets at step 1', async () => {
    routes['POST /api/sessions/s1/reset'] = () => ({ json: { id: 's1', step: 1, status: 'active', transcript: [] } });
    let t = io(['n']);
    expect(await main(['conversation', 's1', 'reset'], t)).toBe(1);
    expect(t.stdout).toContain('Reset conversation s1? Its messages, what it captured and its files are cleared, and it starts again at step 1.');
    expect(t.stdout).toContain('Not reset.');
    expect(calls()).toEqual([]);
    t = io(['y']);
    expect(await main(['conversation', 's1', 'reset'], t)).toBe(0);
    expect(seen).toMatchObject([{ method: 'POST', path: '/api/sessions/s1/reset', body: {} }]);
    expect(t.stdout).toContain('Conversation s1 reset · step 1.');
  });
  it('--step and --yes: no question, the step sent; --json prints the answer', async () => {
    routes['POST /api/sessions/s1/reset'] = (b) => ({ json: { id: 's1', step: (b as { step?: number }).step ?? 1 } });
    const t = io();
    expect(await main(['conversation', 's1', 'reset', '--step', '2', '--yes', '--json'], t)).toBe(0);
    expect(seen[0].body).toEqual({ step: 2 });
    expect(JSON.parse(t.stdout)).toEqual({ id: 's1', step: 2 });
  });
  it('a bad step is a usage mistake; a refusal is the server\'s words', async () => {
    expect(await main(['conversation', 's1', 'reset', '--step', '0', '--yes'], io())).toBe(2);
    routes['POST /api/sessions/s1/reset'] = () => ({ status: 403, json: { error: 'You cannot reset this conversation.' } });
    const t = io();
    expect(await main(['conversation', 's1', 'reset', '--yes'], t)).toBe(1);
    expect(t.stderr).toContain('You cannot reset this conversation.');
  });
});

describe('aka inbox files <id>', () => {
  it('lists the files newest first, as the server answers them; --json; none', async () => {
    routes['GET /api/inbox/i1/files'] = () => ({ json: [{ name: 'quote.pdf', type: 'application/pdf', from: 'agent' }, { name: 'photo.png', type: 'image/png', from: 'user' }] });
    let t = io();
    expect(await main(['inbox', 'files', 'i1'], t)).toBe(0);
    expect(seen[0].query).toBe('?as=a%40acme.test');
    expect(t.stdout).toContain('All files in this conversation, newest first');
    expect(t.stdout.indexOf('quote.pdf')).toBeLessThan(t.stdout.indexOf('photo.png'));
    expect(t.stdout).toMatch(/quote\.pdf +agent +application\/pdf/);
    t = io();
    expect(await main(['inbox', 'files', 'i1', '--json'], t)).toBe(0);
    expect(JSON.parse(t.stdout).files).toHaveLength(2);
    routes['GET /api/inbox/i1/files'] = () => ({ json: [] });
    t = io();
    expect(await main(['inbox', 'files', 'i1'], t)).toBe(0);
    expect(t.stdout).toContain('No files in this conversation.');
  });
  it('`aka inbox files` without an id still opens an item called files, as before', async () => {
    routes['GET /api/inbox/files'] = () => ({ json: { item: { id: 'files', session: 's', agent: 'faq', team: 't', status: 'waiting', createdAt: '2026-11-30T10:00:00.000Z', read: true }, session: null } });
    expect(await main(['inbox', 'files'], io())).toBe(0);
    expect(calls()).toEqual(['GET /api/inbox/files']);
  });
});

describe('aka skills add', () => {
  it('sends the form and prints the console\'s note', async () => {
    routes['POST /api/skills'] = () => ({ status: 201, json: { ok: true, path: 'skills/explain-charge/SKILL.md' } });
    const t = io();
    expect(await main(['skills', 'add', 'explain-charge', '--description', 'When a customer asks about a charge'], t), t.stderr).toBe(0);
    expect(seen[0].body).toEqual({ name: 'explain-charge', description: 'When a customer asks about a charge' });
    expect(t.stdout).toContain('Created skills/explain-charge/SKILL.md');
    expect(t.stdout).toContain('aka files show skills/explain-charge/SKILL.md');
  });
  it('a name and a description are needed (nothing sent); the server\'s refusal in its words', async () => {
    const t = io();
    expect(await main(['skills', 'add', 'x'], t)).toBe(2);
    expect(t.stderr).toContain('Creates skills/<name>/SKILL.md with a starter body.');
    expect(await main(['skills', 'add', '--description', 'y'], io())).toBe(2);
    expect(calls()).toEqual([]);
    routes['POST /api/skills'] = () => ({ status: 409, json: { error: 'skills/x already exists' } });
    const t2 = io();
    expect(await main(['skills', 'add', 'x', '--description', 'y'], t2)).toBe(1);
    expect(t2.stderr).toContain('skills/x already exists');
  });
});

describe('aka agent <name> edit --new (Build › New conversation)', () => {
  it('archives the chat this device keeps, then starts a new one', async () => {
    updateConfig({ builderSessions: { 'acme/-/faq': 'b1' } }, home);
    routes['GET /api/agents'] = () => ({ json: [{ name: 'faq' }] });
    routes['POST /api/builder/sessions/b1/archive'] = () => ({ json: { ok: true, path: '.agentkubeapp/chats/b1.json' } });
    routes['POST /api/builder/sessions'] = () => ({ json: { id: 'b2' } });
    const t = io([null]);
    expect(await main(['agent', 'faq', 'edit', '--new'], t), t.stderr).toBe(0);
    expect(calls()).toContain('POST /api/builder/sessions/b1/archive');
    expect(calls()).not.toContain('GET /api/builder/sessions/b1');
    expect(t.stdout).toContain('The last builder conversation is kept in .agentkubeapp/chats/b1.json.');
    expect(readConfig(home).builderSessions?.['acme/-/faq']).toBe('b2');
  });
  it('a runtime that cannot archive starts the new one all the same (best effort, as the console)', async () => {
    updateConfig({ builderSessions: { 'acme/-/faq': 'b1' } }, home);
    routes['GET /api/agents'] = () => ({ json: [{ name: 'faq' }] });
    routes['POST /api/builder/sessions'] = () => ({ json: { id: 'b3' } });
    const t = io([null]);
    expect(await main(['agent', 'faq', 'edit', '--new'], t), t.stderr).toBe(0);
    expect(t.stdout).not.toContain('is kept in');
    expect(readConfig(home).builderSessions?.['acme/-/faq']).toBe('b3');
  });
  it('/new in the chat archives the current one first', async () => {
    updateConfig({ builderSessions: { 'acme/-/faq': 'b1' } }, home);
    routes['GET /api/agents'] = () => ({ json: [{ name: 'faq' }] });
    routes['GET /api/builder/sessions/b1'] = () => ({ json: { id: 'b1', transcript: [{ role: 'user', text: 'x' }], pending: [] } });
    routes['POST /api/builder/sessions/b1/archive'] = () => ({ json: { ok: true, path: '.agentkubeapp/chats/b1.json' } });
    routes['POST /api/builder/sessions'] = () => ({ json: { id: 'b4' } });
    const t = io(['/new', null]);
    expect(await main(['agent', 'faq', 'edit'], t), t.stderr).toBe(0);
    expect(calls().indexOf('POST /api/builder/sessions/b1/archive')).toBeLessThan(calls().indexOf('POST /api/builder/sessions'));
    expect(t.stdout).toContain('The last builder conversation is kept in .agentkubeapp/chats/b1.json.');
    expect(t.stdout).toContain('A new builder conversation.');
    expect(readConfig(home).builderSessions?.['acme/-/faq']).toBe('b4');
  });
});
