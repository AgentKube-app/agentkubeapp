// An AI app's conversation (kind 'app', no agent): `aka conversations`, `aka conversation <id>` and `aka inbox [<id>]` print
// "From: <app>" where the agent would be, as the console shows it (one rule, @agentkubeapp/spec conversationAppOf).
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadOrCreateKey, updateConfig } from '@agentkubeapp/core';
import { main, type Io } from '../src/cli.js';

let server: Server; let home: string;
let routes: Record<string, unknown>;
beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-ai-app-'));
  loadOrCreateKey(home);
  routes = {};
  server = createServer((req, res) => {
    const p = new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/console/, '');
    const k = `${req.method} ${p}`;
    res.writeHead(k in routes ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(k in routes ? routes[k] : { error: `no route ${k}` }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/console`;
  updateConfig({ base, token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
});
afterEach(() => { server.close(); rmSync(home, { recursive: true, force: true }); });

function io(): Io & { stdout: string; stderr: string } {
  const o = { stdout: '', stderr: '', out: (t: string) => { o.stdout += t; }, err: (t: string) => { o.stderr += t; }, ask: async () => null, open: () => undefined, onInterrupt: () => () => undefined, env: { AGENTKUBEAPP_HOME: home, NO_COLOR: '1' } as NodeJS.ProcessEnv };
  return o;
}

const NOW = new Date().toISOString();
const ROW = { id: 'app1', agent: '', app: 'Claude Code', who: 'Dee', first: 'Asked: Add a refund step', people: [], source: 'ai-app', env: '', created: NOW, status: 'finished' };

describe('an AI app\'s conversation in the CLI', () => {
  it('aka conversations: "From: <app>" in the AGENT column; the AI apps tag', async () => {
    routes['GET /api/sessions'] = { sessions: [{ id: 'app1', kind: 'app', app: 'Claude Code', created: NOW, row: ROW }, { id: 'c2', agent: 'support', created: NOW, row: { ...ROW, id: 'c2', agent: 'support', app: undefined, source: 'members' } }], view: { me: 'A', total: 2, labels: { sources: { 'ai-app': 'AI apps', members: 'Members' }, statuses: { finished: 'finished' }, channels: {} } } };
    const t = io();
    expect(await main(['conversations'], t), t.stderr).toBe(0);
    expect(t.stdout).toContain('From: Claude Code');
    expect(t.stdout).toContain('AI apps');
    expect(t.stdout).toContain('support');
  });

  it('aka conversation <id>: the heading says "From: <app>"; with no kind (no agent) too', async () => {
    routes['GET /api/sessions/app1'] = { id: 'app1', kind: 'app', source: 'ai-app', app: 'Claude Code', title: 'Add a refund step', status: 'ended', transcript: [{ role: 'user', text: 'Asked: Add a refund step' }, { role: 'assistant', text: 'Approved by Maria' }], view: { status: 'finished', source: 'ai-app', statusLabel: 'finished', sourceLabel: 'AI apps', who: 'Dee', app: 'Claude Code', finish: { finished: true, over: true, placeholder: '', afterSend: 'followup' }, decisions: [], files: [] } };
    let t = io();
    expect(await main(['conversation', 'app1'], t), t.stderr).toBe(0);
    expect(t.stdout.split('\n')[0]).toContain('From: Claude Code');
    expect(t.stdout).toContain('AI apps · Dee');
    expect(t.stdout).not.toContain('undefined');
    routes['GET /api/sessions/app1'] = { id: 'app1', transcript: [{ role: 'user', text: 'Asked: x' }] };
    t = io();
    expect(await main(['conversation', 'app1'], t), t.stderr).toBe(0);
    expect(t.stdout.split('\n')[0]).toContain('From: AI app');
  });

  it('aka inbox and aka inbox <id>: "From: <app>" where the agent would be', async () => {
    const ITEM = { id: 'i1', session: 'app1', agent: '', app: 'Claude Code', team: 'support', teamName: 'Support', reason: 'Approval', status: 'waiting', state: 'todo', type: 'approval', createdAt: NOW };
    routes['GET /api/inbox'] = { as: 'a@acme.test', name: 'A', teams: ['support'], items: [ITEM], counts: { all: 1, forme: 0, team: 1, done: 0, waiting: 1 } };
    routes['GET /api/inbox/i1'] = { item: { ...ITEM, read: true }, session: null, thread: null, files: [], teamSize: 1 };
    let t = io();
    expect(await main(['inbox'], t), t.stderr).toBe(0);
    expect(t.stdout).toContain('From: Claude Code');
    t = io();
    expect(await main(['inbox', 'i1'], t), t.stderr).toBe(0);
    expect(t.stdout).toContain('From: Claude Code');
    // the app as the gateway stores it on the item ({ name, project }): its name, never the "AI app" stand-in
    routes['GET /api/inbox/i1'] = { item: { ...ITEM, app: { name: 'Claude Code', project: 'default' }, read: true }, session: null, thread: null, files: [], teamSize: 1 };
    t = io();
    expect(await main(['inbox', 'i1'], t), t.stderr).toBe(0);
    expect(t.stdout).toContain('From: Claude Code');
    expect(t.stdout).not.toContain('From: AI app');
  });
});
