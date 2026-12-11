// Step 4A: `aka webhooks` reads its questions and states from the words file (s4a-webhooks), the same entries the console's
// Settings › Integrations › Webhooks reads; what it prints and asks is unchanged. Against a mock of the API.
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadOrCreateKey, updateConfig } from '@agentkubeapp/core';
import { main, type Io } from '../src/cli.js';

let server: Server; let base: string; let home: string;
let routes: Record<string, unknown>;
/** A route's status when it is not 200 (the server's refusals). */
let codes: Record<string, number>;
let seen: string[];

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-webhooks-'));
  loadOrCreateKey(home);
  routes = {}; codes = {}; seen = [];
  server = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d)); req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const p = url.pathname.replace(/^\/console/, '');
      seen.push(`${req.method} ${p}`);
      const r = routes[`${req.method} ${p}`];
      res.writeHead(r === undefined ? 404 : codes[`${req.method} ${p}`] ?? 200,{ 'content-type': 'application/json' }); res.end(JSON.stringify(r ?? { error: 'no route' }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/console`;
});
afterEach(() => { server.close(); rmSync(home, { recursive: true, force: true }); });

function io(answers: Array<string | null> = []): Io & { stdout: string; stderr: string; asked: string[] } {
  const o = {
    stdout: '', stderr: '', asked: [] as string[],
    out: (t: string) => { o.stdout += t; }, err: (t: string) => { o.stderr += t; },
    ask: async (q: string) => { o.asked.push(q); return answers.length ? answers.shift()! : null; },
    open: () => undefined, onInterrupt: () => () => undefined,
    env: { AGENTKUBEAPP_HOME: home, NO_COLOR: '1' } as NodeJS.ProcessEnv,
  };
  return o;
}
async function run(argv: string[], answers: string[] = []) {
  updateConfig({ base, token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
  seen = [];
  const t = io(answers);
  const code = await main(argv, t);
  return { ...t, code };
}

const EP = { id: 'whe_1', url: 'https://ops.example/hooks', events: ['*'], enabled: false, created: '2026-12-09T10:00:00Z', updated: '2026-12-09T10:00:00Z', previousSecretUntil: '2026-12-10T09:15:00Z' };

describe('aka webhooks: the words file’s s4a-webhooks entries', () => {
  it('lists an endpoint: state, all events, the previous-secret line; none yet', async () => {
    routes['GET /api/webhooks'] = { events: [{ type: 'file.ready', text: 'the agent made a file in a conversation' }], endpoints: [EP] };
    let t = await run(['webhooks']);
    expect(t.code).toBe(0);
    for (const s of ['whe_1', 'disabled', 'https://ops.example/hooks', 'Events all', 'The previous secret also signs until 2026-12-10T09:15:00Z']) expect(t.stdout).toContain(s);
    routes['GET /api/webhooks'] = { events: [], endpoints: [] };
    t = await run(['webhooks']);
    expect(t.stdout).toContain('No webhook endpoints yet.');
  });

  it('asks the same questions before remove and rotate; n changes nothing', async () => {
    let t = await run(['webhooks', 'remove', 'whe_1'], ['n']);
    expect(t.asked.join('\n')).toContain('Remove the webhook endpoint whe_1? It gets no more events; its waiting deliveries end.');
    expect(seen).toEqual([]);
    t = await run(['webhooks', 'rotate', 'whe_1'], ['n']);
    expect(t.asked.join('\n')).toContain('Make a new secret for whe_1? The old one also signs for 24 hours.');
    t = await run(['webhooks', 'rotate', 'whe_1', '--now'], ['n']);
    expect(t.asked.join('\n')).toContain('Make a new secret for whe_1 and stop the old one now? Deliveries fail verification until your receiver has the new one.');
    expect(seen).toEqual([]);
  });

  it('says what it did in the same words', async () => {
    routes['DELETE /api/webhooks/whe_1'] = { ok: true, removed: 'whe_1' };
    let t = await run(['webhooks', 'remove', 'whe_1', '--yes']);
    expect(t.stdout).toContain('Endpoint whe_1 removed');
    routes['PATCH /api/webhooks/whe_1'] = { endpoint: { ...EP, enabled: true } };
    t = await run(['webhooks', 'enable', 'whe_1']);
    expect(t.stdout).toContain('Endpoint whe_1 enabled');
    routes['GET /api/webhooks/deliveries'] = { deliveries: [] };
    t = await run(['webhooks', 'deliveries']);
    expect(t.stdout).toContain('No deliveries.');
  });

  it('test on a disabled endpoint: the server’s refusal as the usual failure line, exit 1', async () => {
    routes['POST /api/webhooks/whe_1/test'] = { error: 'endpoint is disabled; enable it first' };
    codes['POST /api/webhooks/whe_1/test'] = 409;
    const t = await run(['webhooks', 'test', 'whe_1']);
    expect(t.code).toBe(1);
    expect(t.stderr).toContain('endpoint is disabled; enable it first');
    expect(t.stdout).toBe('');
  });

  it('tags a delivery whose endpoint was removed (deliveries, delivery); others carry no tag', async () => {
    const D = { id: 'dlv_1', endpoint: 'whe_gone', event: { id: 'evt_1', type: 'ping', created: '2026-12-09T10:00:00Z', data: {} }, state: 'delivered', attempts: [{ at: '2026-12-09T10:00:00Z', ms: 5, status: 200 }], created: '2026-12-09T10:00:00Z' };
    routes['GET /api/webhooks/deliveries'] = { deliveries: [{ ...D, endpointRemoved: true }, { ...D, id: 'dlv_2', endpoint: 'whe_1' }] };
    let t = await run(['webhooks', 'deliveries']);
    const lines = t.stdout.split('\n');
    expect(lines.find((l) => l.includes('dlv_1'))).toContain('[Endpoint removed]');
    expect(lines.find((l) => l.includes('dlv_2'))).not.toContain('Endpoint removed');
    routes['GET /api/webhooks/deliveries/dlv_1'] = { delivery: { ...D, endpointRemoved: true } };
    t = await run(['webhooks', 'delivery', 'dlv_1']);
    expect(t.stdout).toContain('[Endpoint removed]');
  });
});
