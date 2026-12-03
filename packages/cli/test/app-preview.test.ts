// `aka conversation <id> preview [--open] [--json]`: the app the conversation's agent built, at its local link (the same
// link the console's Viewer shows); and the gateway's start command publishes the one local port.
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadOrCreateKey, updateConfig } from '@agentkubeapp/core';
import { main, type Io } from '../src/cli.js';
import { runArgs } from '../src/commands/gateway.js';

const URL1 = 'http://localhost:8800/acme/react-app/AbCdEfGhIjKlMnOpQrStUv/';
let server: Server; let base: string; let home: string; let session: unknown; const seen: string[] = [];
beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-preview-'));
  loadOrCreateKey(home);
  seen.length = 0;
  server = createServer((req, res) => {
    const p = new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/console/, '');
    seen.push(`${req.method} ${p}`);
    if (p === '/api/sessions/s_1/files.zip') { res.writeHead(200, { 'content-type': 'application/zip' }); res.end(Buffer.from('PK-zip-bytes')); return; }
    res.writeHead(p === '/api/sessions/s_1' ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(p === '/api/sessions/s_1' ? session : { error: 'no route' }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/console`;
  updateConfig({ base, token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
});
afterEach(() => { server.close(); rmSync(home, { recursive: true, force: true }); });

function io(): Io & { stdout: string; stderr: string; opened: string[] } {
  const o = {
    stdout: '', stderr: '', opened: [] as string[],
    out: (t: string) => { o.stdout += t; }, err: (t: string) => { o.stderr += t; },
    ask: async () => null, open: (u: string) => { o.opened.push(u); }, onInterrupt: () => () => undefined,
    env: { AGENTKUBEAPP_HOME: home } as NodeJS.ProcessEnv,
  };
  return o;
}

describe('aka conversation <id> preview', () => {
  it('prints the newest app preview\'s local link; --open opens it; --json answers it', async () => {
    session = { id: 's_1', agent: 'react-app', transcript: [], actionResults: [{ skill: 'react-app-build', result: { ok: true } }, { skill: 'app-preview-run', result: { ok: true, localUrl: URL1, expires: '2026-12-02T10:30:00Z' } }] };
    let t = io();
    expect(await main(['conversation', 's_1', 'preview'], t), t.stderr).toBe(0);
    expect(t.stdout).toContain('App preview');
    expect(t.stdout).toContain(`Local  ${URL1}`);
    expect(t.stdout).toContain('Opens on the machine that runs the gateway.');
    expect(t.opened).toEqual([]);
    expect(seen).toEqual(['GET /api/sessions/s_1']);
    t = io();
    expect(await main(['conversation', 's_1', 'preview', '--open'], t), t.stderr).toBe(0);
    expect(t.opened).toEqual([URL1]);
    t = io();
    expect(await main(['conversation', 's_1', 'preview', '--json'], t), t.stderr).toBe(0);
    expect(JSON.parse(t.stdout)).toEqual({ preview: { localUrl: URL1, expires: '2026-12-02T10:30:00Z', tool: 'app-preview-run' } });
  });

  it('finds it in the conversation answer\'s appPreview (the server sends no tool results)', async () => {
    session = { id: 's_1', agent: 'react-app', transcript: [], appPreview: { localUrl: URL1, expires: '2026-12-02T10:30:00Z', minutes: 30, tool: 'app-preview-run' } };
    let t = io();
    expect(await main(['conversation', 's_1', 'preview'], t), t.stderr).toBe(0);
    expect(t.stdout).toContain(`Local  ${URL1}`);
    t = io();
    expect(await main(['conversation', 's_1', 'preview', '--open'], t), t.stderr).toBe(0);
    expect(t.opened).toEqual([URL1]);
    t = io();
    expect(await main(['conversation', 's_1', 'preview', '--json'], t), t.stderr).toBe(0);
    expect(JSON.parse(t.stdout)).toEqual({ preview: { localUrl: URL1, expires: '2026-12-02T10:30:00Z', minutes: 30, tool: 'app-preview-run' } });
  });

  it('says so when the conversation has none', async () => {
    session = { id: 's_1', agent: 'react-app', transcript: [], actionResults: [] };
    const t = io();
    expect(await main(['conversation', 's_1', 'preview'], t)).toBe(1);
    expect(t.stdout).toContain('No app preview in this conversation yet.');
  });
});

describe('aka conversation <id> files download --all --zip', () => {
  it('saves <conversation>.zip as the server made it on the spot; --zip needs --all', async () => {
    const out = path.join(home, 'dl');
    let t = io();
    expect(await main(['conversation', 's_1', 'files', 'download', '--all', '--zip', '--out', out], t), t.stderr).toBe(0);
    expect(seen).toEqual(['GET /api/sessions/s_1/files.zip']);
    expect(readFileSync(path.join(out, 's_1.zip'), 'utf8')).toBe('PK-zip-bytes');
    expect(t.stdout).toContain('Download all (.zip)');
    expect(t.stdout).toContain('s_1.zip');
    t = io();
    expect(await main(['conversation', 's_1', 'files', 'download', '--zip'], t)).toBe(2);
    expect(t.stderr).toContain('--zip goes with --all');
  });
});

describe('the gateway start command', () => {
  const s = { name: 'agentkubeapp-connector', volume: 'agentkubeapp-connector', url: 'https://agentkube.app', ref: 'agentkubeapp/connector:dev', seccomp: null } as never;
  it('publishes 127.0.0.1:8800 and sets AGENTKUBEAPP_PREVIEW_LOCAL', () => {
    const a = runArgs(s);
    const i = a.indexOf('-p');
    expect(a.slice(i, i + 4)).toEqual(['-p', '127.0.0.1:8800:8800', '-e', 'AGENTKUBEAPP_PREVIEW_LOCAL=http://localhost:8800']);
  });
  it('not on a shared network namespace', () => {
    expect(runArgs({ ...(s as object), network: 'container:x' } as never)).not.toContain('-p');
  });
});
