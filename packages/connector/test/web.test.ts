// read_page on the customer's machine: allowed sites only, public addresses only on every hop, text out,
// and a page built by JavaScript rendered by the image's browser or reported as needing one.
import { describe, expect, it } from 'vitest';
import { privateAddress, readPage, siteAllowed, looksScriptBuilt } from '../src/web.js';
import { Runner } from '../src/runner.js';
import { CONNECTOR_OPERATIONS } from '../src/wire.js';

const page = (html: string, status = 200, headers: Record<string, string> = { 'content-type': 'text/html' }) => new Response(html, { status, headers });
const PUBLIC = async () => ['93.184.216.34'];

describe('read_page on the connector', () => {
  it('only the agent\'s sites and their subdomains', () => {
    expect(siteAllowed('www.example.org', ['example.org'])).toBe(true);
    expect(siteAllowed('example.org', ['example.org'])).toBe(true);
    expect(siteAllowed('evilexample.org', ['example.org'])).toBe(false);
    expect(siteAllowed('example.org.evil.test', ['example.org'])).toBe(false);
  });

  it('refuses private, loopback, link-local and metadata addresses', () => {
    for (const ip of ['10.0.0.1', '127.0.0.1', '169.254.169.254', '172.16.4.4', '192.168.1.1', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) expect(privateAddress(ip)).toBe(true);
    for (const ip of ['93.184.216.34', '8.8.8.8', '2606:4700::1111']) expect(privateAddress(ip)).toBe(false);
  });

  it('returns the page as text', async () => {
    const r = await readPage({ url: 'https://example.org/', allow: ['example.org'] }, { resolve: PUBLIC, fetchImpl: (async () => page('<title>Example</title><body><h2>Salat</h2><p>Zuhr 11:37 AM</p><a href="/events">E</a></body>')) as unknown as typeof fetch });
    expect(r).toMatchObject({ url: 'https://example.org/', title: 'Example', links: ['https://example.org/events'] });
    expect(r.text).toContain('Zuhr 11:37 AM');
  });

  it('follows redirects to the same site, and checks every hop', async () => {
    const hops = [page('', 301, { location: 'https://www.example.org/' }), page('<p>home</p>')];
    const r = await readPage({ url: 'https://example.org/', allow: ['example.org'] }, { resolve: PUBLIC, fetchImpl: (async () => hops.shift()!) as unknown as typeof fetch });
    expect(r.url).toBe('https://www.example.org/');
    const toLan = [page('', 302, { location: 'http://192.168.1.1/admin' })];
    await expect(readPage({ url: 'https://example.org/', allow: ['example.org', '192.168.1.1'] }, { resolve: PUBLIC, fetchImpl: (async () => toLan.shift()!) as unknown as typeof fetch })).rejects.toThrow(/not a public address/);
    const away = [page('', 302, { location: 'https://evil.test/' })];
    await expect(readPage({ url: 'https://example.org/', allow: ['example.org'] }, { resolve: PUBLIC, fetchImpl: (async () => away.shift()!) as unknown as typeof fetch })).rejects.toThrow(/not in this agent's web: list/);
  });

  it('refuses a site off the list, a name that resolves to a private address, and no list at all', async () => {
    const f = (async () => page('<p>x</p>')) as unknown as typeof fetch;
    await expect(readPage({ url: 'https://other.test/', allow: ['example.org'] }, { resolve: PUBLIC, fetchImpl: f })).rejects.toThrow(/web: list/);
    await expect(readPage({ url: 'https://example.org/', allow: ['example.org'] }, { resolve: async () => ['10.1.2.3'], fetchImpl: f })).rejects.toThrow(/public address/);
    await expect(readPage({ url: 'https://example.org/', allow: [] }, { resolve: PUBLIC, fetchImpl: f })).rejects.toThrow(/web:/);
    await expect(readPage({ url: 'file:///etc/passwd', allow: ['example.org'] }, { resolve: PUBLIC, fetchImpl: f })).rejects.toThrow(/http and https/);
  });

  it('a page built by JavaScript: rendered by the browser when the image has one, otherwise reported (B4)', async () => {
    const shell = '<html><body><div id="app"></div><script src="/app.js"></script></body></html>';
    expect(looksScriptBuilt(shell, '')).toBe(true);
    const f = (async () => page(shell)) as unknown as typeof fetch;
    const without = await readPage({ url: 'https://example.org/', allow: ['example.org'] }, { resolve: PUBLIC, fetchImpl: f, render: null });
    expect(without.needsBrowser).toBe(true);
    let asked: string[] = [];
    const rendered = await readPage({ url: 'https://example.org/', allow: ['example.org'] }, { resolve: PUBLIC, fetchImpl: f, render: async (_u, allow) => { asked = allow; return '<body><p>Zuhr 11:37 AM</p></body>'; } });
    expect(rendered).toMatchObject({ rendered: true, text: 'Zuhr 11:37 AM' });
    expect(rendered.unreadable).toBeUndefined();
    expect(asked).toEqual(['example.org']);
  });

  it('step 2 (C21): a script-built page that could not be built is marked unreadable, never passed off as the page', async () => {
    const shell = '<html><body><div id="app">Loading…</div><script src="https://cdn.other.test/app.js"></script></body></html>';
    const f = (async () => page(shell)) as unknown as typeof fetch;
    const without = await readPage({ url: 'https://example.org/', allow: ['example.org'] }, { resolve: PUBLIC, fetchImpl: f, render: null });
    expect(without).toMatchObject({ needsBrowser: true, unreadable: true, text: 'Loading…' });
    // the browser ran, but the scripts (on another site) never built the page: still the placeholder
    const still = await readPage({ url: 'https://example.org/', allow: ['example.org'] }, { resolve: PUBLIC, fetchImpl: f, render: async () => shell });
    expect(still).toMatchObject({ rendered: true, unreadable: true });
  });

  it('is an allowed operation the runner answers', async () => {
    expect(CONNECTOR_OPERATIONS).toContain('web.read');
    const runner = new Runner({ dataDir: '/tmp/none', resolve: PUBLIC, fetchImpl: (async () => page('<p>hello</p>')) as unknown as typeof fetch });
    expect(await runner.handle('web.read', { url: 'https://site.test/', allow: ['site.test'] })).toMatchObject({ text: 'hello' });
  });
});
