// App preview: the gateway's local router maps /<org>/<agent>/<id>/ to the app's socket; anything else is 404.
import { afterEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppPreviews, MAX_SERVER_PREVIEWS, PREVIEWS_FULL } from '../src/app-preview.js';

const dirs: string[] = []; const servers: http.Server[] = []; const routers: AppPreviews[] = [];
afterEach(async () => {
  for (const r of routers.splice(0)) await r.stop();
  for (const s of servers.splice(0)) await new Promise((r) => s.close(() => r(undefined)));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** An app on a unix socket (as the sandbox's forwarder gives it): answers the path it was asked. */
async function app(): Promise<string> {
  const d = mkdtempSync(path.join(os.tmpdir(), 'akc-app-')); dirs.push(d);
  const sock = path.join(d, 'app.sock');
  const s = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end(`app ${req.method} ${req.url} prefix=${req.headers['x-forwarded-prefix']}`); });
  await new Promise<void>((r) => s.listen(sock, () => r()));
  servers.push(s);
  return sock;
}
async function router(): Promise<{ r: AppPreviews; port: number }> {
  const r = new AppPreviews({ org: 'example-2', url: 'http://localhost:8800/', port: 0, host: '127.0.0.1' });
  routers.push(r);
  return { r, port: await r.listen() };
}
const get = (port: number, p: string) => new Promise<{ status: number; body: string; location?: string }>((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: p }, (res) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, body: b, location: res.headers.location })); }).on('error', reject);
});

describe('app preview router', () => {
  it('reserves a 128-bit id under the org and agent, and publishes the local link', async () => {
    const { r, port } = await router();
    const pv = r.reserve('react-app')!;
    expect(pv.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(pv.path).toBe(`/example-2/react-app/${pv.id}/`);
    expect(r.reserve('../x')).toBeNull();
    const sock = await app();
    let ended = 0;
    const out = r.publish({ id: pv.id, agent: 'react-app', session: 's1', sock, minutes: 30, end: () => { ended++; } });
    expect(out.localUrl).toBe(`http://localhost:8800/example-2/react-app/${pv.id}/`);
    expect(Date.parse(out.expires)).toBeGreaterThan(Date.now() + 29 * 60_000);
    const page = await get(port, `${pv.path}about?x=1`);
    expect(page.status).toBe(200);
    expect(page.body).toBe(`app GET ${pv.path}about?x=1 prefix=/example-2/react-app/${pv.id}`);
    // no trailing slash: sent to the app's path
    expect(await get(port, pv.path.slice(0, -1))).toMatchObject({ status: 301, location: pv.path });
    r.close(pv.id);
    expect(ended).toBe(1);
    expect((await get(port, pv.path)).status).toBe(404);
  });

  it('answers 404 for a wrong id, org or agent, and for / and the org', async () => {
    const { r, port } = await router();
    const pv = r.reserve('react-app')!;
    r.publish({ id: pv.id, agent: 'react-app', session: 's1', sock: await app(), minutes: 30, end: () => undefined });
    for (const p of ['/', '/example-2/', `/example-2/react-app/${'A'.repeat(22)}/`, `/other-org/react-app/${pv.id}/`, `/example-2/other-agent/${pv.id}/`, `/example-2/react-app/${pv.id}x/`]) {
      expect((await get(port, p)).status, p).toBe(404);
    }
  });

  it('keeps one app per conversation and at most three on the gateway', async () => {
    const { r } = await router();
    const sock = await app();
    const ends: string[] = [];
    const open = (session: string) => { const pv = r.reserve('a')!; return r.publish({ id: pv.id, agent: 'a', session, sock, minutes: 1, end: () => { ends.push(session); } }); };
    open('s1'); open('s1');
    expect(ends).toEqual(['s1']);
    for (let i = 2; i <= MAX_SERVER_PREVIEWS; i++) open(`s${i}`);
    expect(() => open('s9')).toThrow(PREVIEWS_FULL);
    expect(ends).toEqual(['s1', 's9']);
  });

  it('answers 502 when the app has stopped', async () => {
    const { r, port } = await router();
    const pv = r.reserve('a')!;
    r.publish({ id: pv.id, agent: 'a', session: 's1', sock: path.join(os.tmpdir(), 'akc-none.sock'), minutes: 1, end: () => undefined });
    expect((await get(port, pv.path)).status).toBe(502);
  });
});
