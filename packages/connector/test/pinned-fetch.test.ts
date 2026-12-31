// The connection goes to the address that was checked: the name is looked up once, and a name server that answers something
// else a moment later (DNS rebinding) changes nothing.
import { afterEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import { gzipSync } from 'node:zlib';
import type net from 'node:net';
import { pinnedFetch } from '../src/pinned-fetch.js';
import { readPage } from '../src/web.js';

const servers: http.Server[] = [];
afterEach(() => { for (const s of servers.splice(0)) { s.closeAllConnections(); s.close(); } });
async function serve(on: http.RequestListener) { const s = http.createServer(on); servers.push(s); await new Promise<void>((r) => s.listen(0, '127.0.0.1', r)); return (s.address() as net.AddressInfo).port; }

describe('pinnedFetch', () => {
  it('connects to the given address and keeps the name in Host; body, status and headers come back', async () => {
    const seen: unknown[] = [];
    const port = await serve((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { seen.push([req.method, req.url, req.headers.host, req.headers['x-api-key'], b]); res.writeHead(201, { 'x-a': '1' }).end('ok'); }); });
    const res = await pinnedFetch(['127.0.0.1'])(`http://nowhere.invalid:${port}/p?q=1`, { method: 'POST', headers: { 'x-api-key': 'k', host: 'evil.example' }, body: 'é' });
    expect([res.status, res.headers.get('x-a'), await res.text()]).toEqual([201, '1', 'ok']);
    expect(seen).toEqual([['POST', '/p?q=1', `nowhere.invalid:${port}`, 'k', 'é']]);
  });
  it('never follows a redirect, unpacks, streams, and stops when asked', async () => {
    let gone = false;
    const port = await serve((req, res) => {
      if (req.url === '/r') res.writeHead(302, { location: '/x' }).end();
      else if (req.url === '/z') res.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync('packed'));
      else { res.writeHead(200).write('first'); res.on('close', () => { gone = true; }); }
    });
    const get = (p: string, init?: RequestInit) => pinnedFetch(['127.0.0.1'])(`http://a.invalid:${port}${p}`, init);
    expect((await get('/r')).status).toBe(302);
    expect(await (await get('/z')).text()).toBe('packed');
    const reader = (await get('/s')).body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('first');
    await reader.cancel(); await new Promise((r) => setTimeout(r, 50));
    expect(gone).toBe(true);
    const c = new AbortController(); const p = get('/s2', { signal: c.signal }); setTimeout(() => c.abort(), 20);
    await expect(p.then((r) => r.text())).rejects.toThrow();
  });
  it('web.read asks the name server once per address and connects to what was checked', async () => {
    let asked = 0;
    // public first; a second lookup would answer the machine itself
    const out = await Promise.resolve(readPage({ url: 'http://rebind.invalid/', allow: ['rebind.invalid'] }, { resolve: async () => (++asked === 1 ? ['203.0.113.9'] : ['127.0.0.1']) })).catch((e: Error) => e.message);
    expect(asked).toBe(1);
    expect(JSON.stringify(out)).not.toContain('127.0.0.1');
  });
});
