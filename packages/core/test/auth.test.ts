// The browser hand-back: the one-time listener, the state check, the token exchange and the timeout.
import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { SIGNED_IN_PAGE, TIMEOUT_MESSAGE, browserSignIn, callbackListenOf, callbackPortInUse, listenForCallback, newState, sameState } from '../src/auth.js';

const servers: Server[] = [];
afterEach(() => { for (const s of servers.splice(0)) s.close(); });

describe('callback listener', () => {
  it('listens on 127.0.0.1 only, refuses a wrong or missing state and keeps waiting', async () => {
    const state = newState();
    const cb = await listenForCallback(state, 5000);
    const url = (q: string) => `http://127.0.0.1:${cb.port}/callback?${q}`;
    expect((await fetch(url(`code=c1&state=wrong`))).status).toBe(400);
    expect((await fetch(url(`code=c1`))).status).toBe(400);
    expect((await fetch(url(`state=${state}`))).status).toBe(400);
    expect((await fetch(`http://127.0.0.1:${cb.port}/other`)).status).toBe(404);
    const ok = await fetch(url(`code=c1&state=${state}`));
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toContain('text/plain');
    expect((await ok.text()).trim()).toBe(SIGNED_IN_PAGE);
    await expect(cb.code).resolves.toBe('c1');
    // one-time: the listener is gone
    await expect(fetch(url(`code=c2&state=${state}`))).rejects.toThrow();
  });

  it('times out with the approval hint', async () => {
    const cb = await listenForCallback(newState(), 50);
    await expect(cb.code).rejects.toThrow(TIMEOUT_MESSAGE);
    expect(TIMEOUT_MESSAGE).toContain('aka login');
  });

  it('compares states exactly', () => {
    const s = newState();
    expect(sameState(s, s)).toBe(true);
    expect(sameState(s + 'x', s)).toBe(false);
    expect(sameState(null, s)).toBe(false);
    expect(newState()).not.toBe(newState());
  });
});

describe('a fixed callback port (the container)', () => {
  it('reads AGENTKUBEAPP_CALLBACK_PORT and _HOST; none means a random port on 127.0.0.1; bad values are refused', () => {
    expect(callbackListenOf({})).toEqual({ port: 0, host: '127.0.0.1' });
    expect(callbackListenOf({ AGENTKUBEAPP_CALLBACK_PORT: '47100', AGENTKUBEAPP_CALLBACK_HOST: '0.0.0.0' })).toEqual({ port: 47100, host: '0.0.0.0' });
    expect(callbackListenOf({ AGENTKUBEAPP_CALLBACK_PORT: '80' })).toHaveProperty('error');
    expect(callbackListenOf({ AGENTKUBEAPP_CALLBACK_PORT: 'x' })).toHaveProperty('error');
    expect(callbackListenOf({ AGENTKUBEAPP_CALLBACK_HOST: '10.0.0.5' })).toHaveProperty('error');
  });
  it('listens on the fixed port, answers there, and says so plainly when the port is taken', async () => {
    const state = newState();
    const probe = createServer(); await new Promise<void>((r) => probe.listen(0, '127.0.0.1', () => r()));
    const port = (probe.address() as { port: number }).port; await new Promise<void>((r) => probe.close(() => r()));
    const cb = await listenForCallback(state, 5_000, { port, host: '127.0.0.1' });
    expect(cb.port).toBe(port);
    await expect(listenForCallback(newState(), 5_000, { port, host: '127.0.0.1' })).rejects.toThrow(callbackPortInUse(port));
    const res = await fetch(`http://127.0.0.1:${port}/callback?code=c1&state=${encodeURIComponent(state)}`);
    expect(res.status).toBe(200);
    await expect(cb.code).resolves.toBe('c1');
  });
});

describe('browserSignIn', () => {
  it('opens /signup?cli=<port>&state=…, takes the code and exchanges it with the public key', async () => {
    const seen: Array<{ method?: string; url?: string; body: string }> = [];
    const api = createServer((req, res) => {
      let body = ''; req.on('data', (d) => (body += d)); req.on('end', () => {
        seen.push({ method: req.method, url: req.url, body });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ token: 'tok-1', org: 'acme', email: 'a@acme.test' }));
      });
    });
    servers.push(api);
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', () => r()));
    const base = `http://127.0.0.1:${(api.address() as { port: number }).port}/console`;
    let opened = '';
    const grant = await browserSignIn({
      base, mode: 'signup', publicKey: 'A'.repeat(43), device: 'test-box',
      // the site, once the account is accepted: redirect to the CLI's listener with a one-time code
      open: async (u) => { opened = u; const q = new URL(u).searchParams; await fetch(`http://127.0.0.1:${q.get('cli')}/callback?code=one-time&state=${q.get('state')}`); },
    });
    expect(new URL(opened).pathname).toBe('/console/signup');
    expect(new URL(opened).searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    expect(grant).toEqual({ token: 'tok-1', org: 'acme', email: 'a@acme.test' });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/console/api/cli/token' });
    expect(JSON.parse(seen[0].body)).toEqual({ code: 'one-time', publicKey: 'A'.repeat(43), device: 'test-box' });
  });
});
