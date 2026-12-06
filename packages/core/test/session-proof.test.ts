// the CLI keeps the web's session cookie (ak_session) the server sets, and sends it back like a browser; logout
// clears it with the token.
import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client, SESSION_COOKIE, configSessionStore, updateConfig, readConfig, clearToken } from '../src/index.js';

const setCookie = (v: string) => new Response('{}', { headers: [['content-type', 'application/json'], ['set-cookie', `${SESSION_COOKIE}=${encodeURIComponent(v)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200`]] });

describe('the session cookie in the CLI client', () => {
  it('sends the kept cookie, keeps a renewed one from Set-Cookie, and logout clears it', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'aka-session-'));
    updateConfig({ token: 'aka_t', cliSession: 'p1.sig' }, dir);
    const sent: Array<string | null> = [];
    const fetchImpl = (async (_u: string, init?: RequestInit) => { sent.push(new Headers(init?.headers).get('cookie')); return setCookie('p2.sig'); }) as typeof fetch;
    const c = new Client({ base: 'http://x/console', token: 'aka_t', fetch: fetchImpl, session: configSessionStore(dir) });
    await c.request('GET', '/api/services');
    await c.withProject('p').request('GET', '/api/services');
    expect(sent).toEqual(['ak_session=p1.sig', 'ak_session=p2.sig']);
    expect(readConfig(dir).cliSession).toBe('p2.sig');
    clearToken(dir);
    expect(readConfig(dir).cliSession).toBeUndefined();
  });
  it('no token: no cookie is sent or kept', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'aka-session-'));
    const sent: Array<string | null> = [];
    const c = new Client({ base: 'http://x', fetch: (async (_u: string, i?: RequestInit) => { sent.push(new Headers(i?.headers).get('cookie')); return setCookie('p9.sig'); }) as typeof fetch, session: configSessionStore(dir) });
    await c.request('GET', '/api/health');
    expect(sent).toEqual([null]);
    expect(readConfig(dir).cliSession).toBeUndefined();
  });
});
