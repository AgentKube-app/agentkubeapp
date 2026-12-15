// Sign-up and sign-in from the terminal (open-source-cli.md §5, the P2 auth contract):
//   1. the key pair, made once (config.ts);
//   2. a one-time listener on 127.0.0.1:<random port> and a random state;
//   3. the browser at <base>/signup?cli=<port>&state=<state> (or /signin);
//   4. the site redirects to http://127.0.0.1:<port>/callback?code=…&state=… once the account is accepted; the state is checked;
//   5. POST <base>/api/cli/token { code, publicKey, device } → { token, org, email };
//   6. a 10-minute timeout.
// In a container the listener needs a known port, reachable from the host: AGENTKUBEAPP_CALLBACK_PORT and
// AGENTKUBEAPP_CALLBACK_HOST (0.0.0.0 inside the container; the `aka` wrapper publishes the port on the host's 127.0.0.1
// only, for login and signup). The site still sends the browser to http://127.0.0.1:<port>/callback, and the state check
// is unchanged.
import { createServer, type Server } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { hostname, platform } from 'node:os';
import { Client } from './client.js';
import * as R from './http/routes.js';
import { CLI_SIGNIN_CLIENT } from './version.js';

export const SIGNIN_TIMEOUT_MS = 10 * 60_000;
export const SIGNED_IN_PAGE = 'Signed in. You can close this tab and return to the terminal.';
export const TIMEOUT_MESSAGE = 'Timed out after 10 minutes. Waiting for approval? Run `aka login` once your account is approved.';

/** Where the one-time listener listens: a random port on 127.0.0.1 unless the environment names a fixed one. */
export interface CallbackListen { port: number; host: '127.0.0.1' | '0.0.0.0' }
export const CALLBACK_PORT_ENV = 'AGENTKUBEAPP_CALLBACK_PORT';
export const CALLBACK_HOST_ENV = 'AGENTKUBEAPP_CALLBACK_HOST';
export const callbackPortInUse = (port: number) => `Port ${port} is in use (another sign-in still waiting?). Close it or wait, then run the command again.`;
/** The listener's port and address from the environment; a bad value is refused with its words. */
export function callbackListenOf(env: Record<string, string | undefined>): CallbackListen | { error: string } {
  const p = env[CALLBACK_PORT_ENV]?.trim(); const h = env[CALLBACK_HOST_ENV]?.trim();
  let port = 0;
  if (p) {
    port = Number(p);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) return { error: `${CALLBACK_PORT_ENV} must be a port from 1024 to 65535, not "${p}".` };
  }
  if (h && h !== '127.0.0.1' && h !== '0.0.0.0') return { error: `${CALLBACK_HOST_ENV} must be 127.0.0.1 or 0.0.0.0, not "${h}".` };
  return { port, host: (h as CallbackListen['host']) || '127.0.0.1' };
}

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
export async function listenForCallback(state: string, timeoutMs = SIGNIN_TIMEOUT_MS, listen: CallbackListen = { port: 0, host: '127.0.0.1' }): Promise<Callback> {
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
  await new Promise<void>((res, rej) => {
    server.once('error', (e: NodeJS.ErrnoException) => { clearTimeout(timer); rej(e.code === 'EADDRINUSE' ? new Error(callbackPortInUse(listen.port)) : e); });
    server.listen(listen.port, listen.host, () => res());
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return { port, code, close: () => { if (!done) { done = true; finish(); reject(new Error('cancelled')); } } };
}

/** `sso`: G3, the organization whose single sign-on to use (`/signin/sso?org=…`); the same CLI hand-back afterwards. */
export const signinUrl = (base: string, mode: 'signup' | 'signin', port: number, state: string, sso?: string) =>
  sso
    ? `${base.replace(/\/+$/, '')}/signin/sso?org=${encodeURIComponent(sso)}&cli=${port}&state=${encodeURIComponent(state)}`
    : `${base.replace(/\/+$/, '')}/${mode}?cli=${port}&state=${encodeURIComponent(state)}`;
export const deviceLabel = () => `${hostname()} (${platform()})`;

export interface TokenGrant { token: string; org: string; email: string }

/** The whole hand-back: listener, browser, code, token. `open` opens the browser (the CLI passes its opener). */
export async function browserSignIn(o: {
  base: string; mode: 'signup' | 'signin'; publicKey: string; open: (url: string) => void | Promise<void>;
  device?: string; timeoutMs?: number; fetch?: typeof fetch; onUrl?: (url: string) => void;
  /** A fixed port and address for the listener (callbackListenOf); a random port on 127.0.0.1 when absent. */
  listen?: CallbackListen;
  /** G3: sign in with this organization's single sign-on. */
  sso?: string;
  /** The client tag of the token call (`cli/<version>`); the CLI's tag at this package's version when absent. */
  client?: string;
}): Promise<TokenGrant> {
  const state = newState();
  const cb = await listenForCallback(state, o.timeoutMs, o.listen);
  const url = signinUrl(o.base, o.mode, cb.port, state, o.sso);
  o.onUrl?.(url);
  try { await o.open(url); } catch { /* the URL is printed; the person opens it */ }
  const code = await cb.code;
  const grant = await R.cliToken<TokenGrant>(new Client({ base: o.base, fetch: o.fetch, client: o.client || CLI_SIGNIN_CLIENT }), { code, publicKey: o.publicKey, device: o.device ?? deviceLabel() });
  if (!grant || typeof grant.token !== 'string' || !grant.token) throw new Error('the sign-in did not return a token');
  return grant;
}
