// read_page on the customer's machine: one public web page as text, for an agent that lists the site in its
// `web:` frontmatter. It runs here, never on AgentKubeApp's side. Only public addresses: the connector sits inside the
// customer's network, so a private, loopback, link-local or metadata address is refused on every hop (no reaching the LAN
// through a link on a page). A page built by JavaScript is rendered with the image's Chromium when it has one (B4).
import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { htmlToText } from '@agentkubeapp/tools/html';
import { pinnedFetch } from './pinned-fetch.js';

export const WEB_LIMITS = { maxBytes: 2 * 1024 * 1024, timeoutMs: 10_000, maxRedirects: 5, maxLinks: 150, browserTimeoutMs: 20_000 };

/** `unreadable` (step 2, C21): the content is built by scripts and could not be built here (no browser, or the browser's
 *  page is still only the placeholder): the text is not the page's content, and the agent is told so. */
export interface PageResult { url: string; title?: string; text: string; links: string[]; rendered?: boolean; needsBrowser?: boolean; unreadable?: boolean }

export interface WebDeps {
  fetchImpl?: typeof fetch;
  /** Resolve a host to its addresses (tests stub it). */
  resolve?: (host: string) => Promise<string[]>;
  /** Render a page with a headless browser; absent or null when the image has none. */
  render?: ((url: string, allow: string[]) => Promise<string>) | null;
}

/** The host is one of the allowed sites or below one: `example.org` allows `www.example.org`. */
export function siteAllowed(host: string, allow: string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return allow.some((a) => { const d = a.toLowerCase().replace(/^\*\./, '').replace(/\.$/, ''); return !!d && (h === d || h.endsWith(`.${d}`)); });
}

/** Private, loopback, link-local, carrier-grade NAT, multicast, reserved and the cloud metadata addresses. */
export function privateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (v === 6) {
    const x = ip.toLowerCase();
    if (x.startsWith('::ffff:')) return privateAddress(x.slice(7));
    return x === '::' || x === '::1' || /^f[cd]/.test(x) || /^fe[89ab]/.test(x) || x.startsWith('ff');
  }
  return true;
}

const defaultResolve = async (host: string) => (await lookup(host, { all: true })).map((r) => r.address);

/** The host's addresses, all public (a private, loopback or metadata one throws): connect to these, never to the name again. */
export async function checkPublic(host: string, resolve: (h: string) => Promise<string[]> = defaultResolve): Promise<string[]> {
  const addrs = isIP(host) ? [host] : await resolve(host);
  if (!addrs.length || addrs.some(privateAddress)) throw new Error(`${host} is not a public address`);
  return addrs;
}

async function checkTarget(target: URL, allow: string[], resolve: (h: string) => Promise<string[]>): Promise<string[]> {
  if (target.protocol !== 'https:' && target.protocol !== 'http:') throw new Error(`only http and https pages can be read, not ${target.protocol}`);
  if (target.username || target.password) throw new Error('a page address may not carry a user name or password');
  const host = target.hostname.replace(/^\[|\]$/g, '');
  if (!siteAllowed(host, allow)) throw new Error(`${host} is not in this agent's web: list`);
  return checkPublic(host, resolve);
}

async function readCapped(res: Response, max: number): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); n += value.length;
    if (n >= max) { await reader.cancel().catch(() => undefined); break; }
  }
  return Buffer.concat(chunks).subarray(0, max).toString('utf8');
}

/** Text so thin, with scripts doing the work, that a browser must build the page. */
export function looksScriptBuilt(html: string, text: string): boolean {
  const scripts = (html.match(/<script\b/gi) ?? []).length;
  return text.replace(/\s+/g, ' ').trim().length < 200 && scripts > 0;
}

/** Read one public page. `allow` is the agent's web: list, sent by AgentKubeApp with every request and checked again here. */
export async function readPage(args: { url?: unknown; allow?: unknown }, deps: WebDeps = {}): Promise<PageResult> {
  if (typeof args.url !== 'string' || !args.url.trim()) throw new Error('read_page needs url');
  const allow = Array.isArray(args.allow) ? args.allow.filter((x): x is string => typeof x === 'string') : [];
  if (!allow.length) throw new Error('this agent lists no sites under web:, so it cannot read pages');
  const resolve = deps.resolve ?? defaultResolve;
  let target: URL;
  try { target = new URL(args.url.trim()); } catch { throw new Error(`not a web address: ${args.url.slice(0, 200)}`); }
  const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), WEB_LIMITS.timeoutMs);
  try {
    let res: Response; let hops = 0;
    for (;;) {
      const addrs = await checkTarget(target, allow, resolve);
      res = await (deps.fetchImpl ?? pinnedFetch(addrs))(target.toString(), { method: 'GET', redirect: 'manual', signal: ac.signal, headers: { accept: 'text/html,text/plain;q=0.9,*/*;q=0.5', 'user-agent': 'agentkubeapp-gateway' } });
      const loc = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
      if (!loc) break;
      if (++hops > WEB_LIMITS.maxRedirects) throw new Error('too many redirects');
      target = new URL(loc, target);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${target.toString()}`);
    const type = res.headers.get('content-type') ?? '';
    const body = await readCapped(res, WEB_LIMITS.maxBytes);
    const url = target.toString();
    if (/text\/plain/i.test(type)) return { url, text: body.trim(), links: [] };
    if (!/html|xml/i.test(type)) throw new Error(`${url} is ${type || 'not a web page'}, not a web page`);
    const page = htmlToText(body, url);
    if (looksScriptBuilt(body, page.text)) {
      if (!deps.render) return { url, ...(page.title ? { title: page.title } : {}), text: page.text, links: page.links.slice(0, WEB_LIMITS.maxLinks), needsBrowser: true, unreadable: true };
      const dom = await deps.render(url, allow);
      const r = htmlToText(dom, url);
      // C21: a browser page that is still only the placeholder (its scripts on another site's CDN, a timeout) is said, not
      // passed off as the page
      return { url, ...(r.title ? { title: r.title } : {}), text: r.text, links: r.links.slice(0, WEB_LIMITS.maxLinks), rendered: true, ...(looksScriptBuilt(dom, r.text) ? { unreadable: true } : {}) };
    }
    return { url, ...(page.title ? { title: page.title } : {}), text: page.text, links: page.links.slice(0, WEB_LIMITS.maxLinks) };
  } finally { clearTimeout(timer); }
}

/** Chromium in the image (the standard and dev tags, D1): the page's DOM after its scripts ran. Null when there is none.
 *  The browser resolves only the agent's own sites: every other host name fails, so a page's scripts cannot reach the
 *  customer's network or anywhere else by name (a script-built page whose code sits on another site's CDN will not render). */
export function chromiumRenderer(binary: string | null): ((url: string, allow: string[]) => Promise<string>) | null {
  if (!binary) return null;
  return (url, allow) => new Promise((resolve, reject) => {
    const sites = allow.map((a) => a.toLowerCase().replace(/^\*\./, '').replace(/[^a-z0-9.-]/g, '')).filter(Boolean);
    const rules = ['MAP * ~NOTFOUND', ...sites.flatMap((d) => [`EXCLUDE ${d}`, `EXCLUDE *.${d}`])].join(', ');
    const p = spawn(binary, [`--host-resolver-rules=${rules}`, '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--hide-scrollbars', '--virtual-time-budget=8000', '--dump-dom', url], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = ''; let size = 0;
    const timer = setTimeout(() => p.kill('SIGKILL'), WEB_LIMITS.browserTimeoutMs);
    p.stdout.on('data', (d: Buffer) => { size += d.length; if (size <= WEB_LIMITS.maxBytes) out += d.toString('utf8'); });
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', (code) => { clearTimeout(timer); if (code === 0 && out) resolve(out); else reject(new Error('the browser could not render the page')); });
  });
}

/** Where the image keeps Chromium (D1), or AGENTKUBEAPP_CHROMIUM; null on the slim image or a machine without one. */
export function findChromium(env: Record<string, string | undefined> = process.env): string | null {
  const candidates = [env.AGENTKUBEAPP_CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].filter((x): x is string => !!x);
  for (const c of candidates) { try { accessSync(c, constants.X_OK); return c; } catch { /* next */ } }
  return null;
}
