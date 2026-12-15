// Feature telemetry from the CLI: a command that runs locally is one `cmd:` event on POST /api/telemetry (spec
// TELEMETRY_COMMANDS), sent before it returns, signed in only, best effort; a command that calls the server sends none.
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkCliRequest, loadOrCreateKey, updateConfig } from '@agentkubeapp/core';
import { isTelemetryEventFeature } from '@agentkubeapp/spec';
import { main, type Io } from '../src/cli.js';

type Seen = { method: string; path: string; body: unknown; signed: boolean; bearer: string | undefined };
let server: Server; let base: string; let home: string; let publicKey: string;
let seen: Seen[];
let telemetry: { status: number; hang?: boolean };

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-tm-'));
  publicKey = loadOrCreateKey(home).publicKey;
  seen = []; telemetry = { status: 204 };
  server = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d)); req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const p = url.pathname.replace(/^\/console/, '');
      const signed = checkCliRequest({ headers: (n) => req.headers[n] as string | undefined, method: req.method ?? '', path: p + url.search, body: raw, publicKey, seen: () => false }).ok;
      seen.push({ method: req.method ?? '', path: p, body: raw ? JSON.parse(raw) : undefined, signed, bearer: req.headers.authorization });
      if (p === '/api/telemetry') {
        if (telemetry.hang) return; // never answers
        res.writeHead(telemetry.status); res.end(); return;
      }
      if (p === '/api/agents') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ agents: [] })); return; }
      res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"error":"no route"}');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/console`;
});
afterEach(() => { server.closeAllConnections?.(); server.close(); rmSync(home, { recursive: true, force: true }); });

const signIn = () => updateConfig({ base, token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
function io(): Io & { stdout: string; stderr: string } {
  const o = {
    stdout: '', stderr: '',
    out: (t: string) => { o.stdout += t; }, err: (t: string) => { o.stderr += t; },
    ask: async () => null, open: () => undefined, onInterrupt: () => () => undefined,
    env: { AGENTKUBEAPP_HOME: home } as NodeJS.ProcessEnv,
  };
  return o;
}
const events = () => seen.filter((s) => s.path === '/api/telemetry');

const LOCAL: Array<[string[], string]> = [
  [['help'], 'cmd:help'],
  [[], 'cmd:help'],
  [['agents', '--help'], 'cmd:help'],
  [['help', 'completion'], 'cmd:help'],
  [['--version'], 'cmd:version'],
  [['completion', 'zsh'], 'cmd:completion'],
  [['config'], 'cmd:config'],
  [['config', 'colour', 'off'], 'cmd:config'],
  [['sso', 'steps'], 'cmd:sso.steps'],
  [['connect', 'models'], 'cmd:connect.models'],
  [['connect', 'slack'], 'cmd:connect.channel'],
  [['connect', 'Microsoft Teams'], 'cmd:connect.channel'],
];

describe('aka: cmd: events for local commands', () => {
  it.each(LOCAL)('%j sends one signed %s event, nothing else', async (argv, id) => {
    signIn();
    expect(isTelemetryEventFeature(id)).toBe(true);
    const t = io();
    expect(await main(argv, t)).toBe(0);
    expect(seen.map((s) => `${s.method} ${s.path}`)).toEqual(['POST /api/telemetry']);
    expect(seen[0].body).toEqual({ events: [{ feature: id }] });
    expect(seen[0].signed).toBe(true);
    expect(seen[0].bearer).toBe('Bearer tok');
    expect(t.stderr).toBe('');
  });

  it.each([['stop', 'cmd:gateway.stop'], ['logs', 'cmd:gateway.logs']])('aka gateway %s (Docker on this machine) sends one %s event; failing sends none', async (sub, id) => {
    signIn();
    expect(isTelemetryEventFeature(id)).toBe(true);
    const ok = { ...io(), docker: async () => ({ code: 0, out: '', err: '' }) };
    expect(await main(['gateway', sub], ok)).toBe(0);
    expect(seen.map((s) => `${s.method} ${s.path}`)).toEqual(['POST /api/telemetry']);
    expect(seen[0].body).toEqual({ events: [{ feature: id }] });
    seen = [];
    const fails = { ...io(), docker: async () => ({ code: 1, out: '', err: 'no such container' }) };
    expect(await main(['gateway', sub], fails)).toBe(1);
    expect(events()).toEqual([]);
  });

  it('the output is the same with or without telemetry (signed out sends nothing)', async () => {
    const out = io();
    expect(await main(['completion', 'bash'], out)).toBe(0);
    expect(seen).toEqual([]);
    signIn();
    const inn = io();
    expect(await main(['completion', 'bash'], inn)).toBe(0);
    expect(inn.stdout).toBe(out.stdout);
    expect(events()).toHaveLength(1);
  });

  it('signed out: no event for any local command', async () => {
    for (const [argv] of LOCAL) expect(await main(argv, io())).toBe(0);
    expect(seen).toEqual([]);
  });

  it('a command that fails sends nothing; the hidden completion helper sends nothing', async () => {
    signIn();
    expect(await main(['completion', 'powershell'], io())).toBe(2);
    expect(await main(['sso', 'steps', '--provider', 'nope'], io())).toBe(2);
    expect(await main(['__complete', 'ag'], io())).toBe(0);
    expect(events()).toEqual([]);
  });

  it('a command that calls the server sends no cmd: event (its route is counted by the server)', async () => {
    signIn();
    expect(await main(['agents'], io())).toBe(0);
    expect(seen.map((s) => `${s.method} ${s.path}`)).toEqual(['GET /api/agents']);
  });

  it('best effort: a refused or failing events route never changes the exit code or prints anything', async () => {
    signIn();
    for (const status of [400, 401, 403, 404, 500]) {
      telemetry = { status };
      const t = io();
      expect(await main(['help'], t)).toBe(0);
      expect(t.stderr).toBe('');
    }
    expect(events()).toHaveLength(5);
  });

  it('best effort: a server that is down or never answers does not fail or hold the command', async () => {
    updateConfig({ base: 'http://127.0.0.1:9/console', token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
    const down = io();
    expect(await main(['--version'], down)).toBe(0);
    expect(down.stderr).toBe('');
    signIn();
    telemetry = { status: 204, hang: true };
    const t = io();
    const at = Date.now();
    expect(await main(['--version'], t)).toBe(0);
    expect(Date.now() - at).toBeLessThan(4000);
    expect(t.stderr).toBe('');
    expect(events()).toHaveLength(1);
  });
});
