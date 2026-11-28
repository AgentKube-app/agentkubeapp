// Sign-up and sign-in from the terminal (open-source-cli.md §5, the P2 auth contract):
//   1. the key pair, made once (config.ts);
//   2. a one-time listener on 127.0.0.1:<random port> and a random state;
//   3. the browser at <base>/signup?cli=<port>&state=<state> (or /signin);
//   4. the site redirects to http://127.0.0.1:<port>/callback?code=…&state=… once the account is accepted; the state is checked;
//   5. POST <base>/api/cli/token { code, publicKey, device } → { token, org, email };
//   6. a 10-minute timeout.
import { createServer, type Server } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { hostname, platform } from 'node:os';
import { Client } from './client.js';

export const SIGNIN_TIMEOUT_MS = 10 * 60_000;
export const SIGNED_IN_PAGE = 'Signed in. You can close this tab and return to the terminal.';
export const TIMEOUT_MESSAGE = 'Timed out after 10 minutes. Waiting for approval? Run `aka login` once your account is approved.';

export const newState = () => randomBytes(24).toString('base64url');
export function sameState(a: string | null | undefined, b: string): boolean {
  if (typeof a !== 'string') return false;
  const x = Buffer.from(a); const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export interface Callback {
  port: number;
  /** Resolves with the one-time code of the first callback whose state matches; rejects on timeout. */
  code: Promise<string>;
  close: () => void;
}

/** The one-time listener. A callback with a wrong or missing state is refused (400) and the listener keeps waiting; the
 *  first good one is answered with a plain page and closes it. */
export async function listenForCallback(state: string, timeoutMs = SIGNIN_TIMEOUT_MS): Promise<Callback> {
  let resolve!: (code: string) => void; let reject!: (e: Error) => void;
  const code = new Promise<string>((res, rej) => { resolve = res; reject = rej; });
  code.catch(() => undefined);
  let done = false;
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const plain = (status: number, text: string) => { res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }); res.end(text + '\n'); };
    if (req.method !== 'GET' || url.pathname !== '/callback' || done) return plain(404, 'Not found.');
    const c = url.searchParams.get('code');
    if (!sameState(url.searchParams.get('state'), state)) return plain(400, 'This sign-in link does not match the terminal that started it. Run the command again.');
    if (!c) return plain(400, 'The sign-in did not return a code. Run the command again.');
    done = true;
    plain(200, SIGNED_IN_PAGE);
    finish();
    resolve(c);
  });
  const timer = setTimeout(() => { if (!done) { done = true; finish(); reject(new Error(TIMEOUT_MESSAGE)); } }, timeoutMs);
  const finish = () => { clearTimeout(timer); server.close(); server.closeAllConnections?.(); };
  await new Promise<void>((res, rej) => { server.once('error', rej); server.listen(0, '127.0.0.1', () => res()); });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return { port, code, close: () => { if (!done) { done = true; finish(); reject(new Error('cancelled')); } } };
}

export const signinUrl = (base: string, mode: 'signup' | 'signin', port: number, state: string) =>
  `${base.replace(/\/+$/, '')}/${mode}?cli=${port}&state=${encodeURIComponent(state)}`;
export const deviceLabel = () => `${hostname()} (${platform()})`;

export interface TokenGrant { token: string; org: string; email: string }

/** The whole hand-back: listener, browser, code, token. `open` opens the browser (the CLI passes its opener). */
export async function browserSignIn(o: {
  base: string; mode: 'signup' | 'signin'; publicKey: string; open: (url: string) => void | Promise<void>;
  device?: string; timeoutMs?: number; fetch?: typeof fetch; onUrl?: (url: string) => void;
}): Promise<TokenGrant> {
  const state = newState();
  const cb = await listenForCallback(state, o.timeoutMs);
  const url = signinUrl(o.base, o.mode, cb.port, state);
  o.onUrl?.(url);
  try { await o.open(url); } catch { /* the URL is printed; the person opens it */ }
  const code = await cb.code;
  const grant = await new Client({ base: o.base, fetch: o.fetch }).request<TokenGrant>('POST', '/api/cli/token', { code, publicKey: o.publicKey, device: o.device ?? deviceLabel() });
  if (!grant || typeof grant.token !== 'string' || !grant.token) throw new Error('the sign-in did not return a token');
  return grant;
}
