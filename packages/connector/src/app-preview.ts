// App preview: the gateway's one local web server (the router), on port 8800 inside the container, started only when
// AGENTKUBEAPP_PREVIEW_LOCAL is set (its value is the address a browser uses, e.g. http://localhost:8800). It serves no
// files of its own: it maps /<org>/<agent>/<id>/ to the port an app listens on inside its conversation's sandbox (through
// the socket the sandbox's supervisor forwards), passing the path unchanged (the app was started under that path).
// Anything else is 404. The id is 128 random bits; the registry lives in memory only, so a restart leaves nothing behind
// (the sandboxes' processes end with the gateway).
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { APP_PREVIEW_PORT } from '@agentkubeapp/spec';

/** An agent's name as AgentKubeApp sends it with a run. */
const AGENT = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const ID = /^[A-Za-z0-9_-]{22}$/;
/** At most this many apps are kept running on one gateway at once. */
export const MAX_SERVER_PREVIEWS = 3;
export const PREVIEWS_FULL = `This gateway already runs ${MAX_SERVER_PREVIEWS} app previews. Wait until one ends, or preview again in the same conversation to replace its app.`;

interface Entry { id: string; agent: string; session: string; sock: string; expires: number; end: () => void; timer: ReturnType<typeof setTimeout> }

export interface AppPreviewsOptions {
  /** The gateway's organization (its paired identity): the first part of every path. */
  org: string;
  /** The address a browser uses (AGENTKUBEAPP_PREVIEW_LOCAL), e.g. http://localhost:8800. */
  url: string;
  /** Where the router listens inside the container (default 0.0.0.0:8800: Docker's -p reaches the container's address). */
  port?: number;
  host?: string;
  log?: (m: string) => void;
}

export class AppPreviews {
  private open = new Map<string, Entry>();
  private server: http.Server | null = null;
  readonly base: string;
  constructor(private o: AppPreviewsOptions) { this.base = o.url.replace(/\/+$/, ''); }

  /** A new id and the path an app must serve under, given to a tool run before it starts (null: not an agent's run). */
  reserve(agent: unknown): { id: string; path: string } | null {
    if (typeof agent !== 'string' || !AGENT.test(agent) || !AGENT.test(this.o.org)) return null;
    const id = randomBytes(16).toString('base64url');
    return { id, path: `/${this.o.org}/${agent}/${id}/` };
  }

  /** Publishes a reserved id: the app behind `sock` for `minutes`. One app per conversation (a new one replaces it), and
   *  at most MAX_SERVER_PREVIEWS on the gateway. `end` stops the app. */
  publish(p: { id: string; agent: string; session: string; sock: string; minutes: number; end: () => void }): { localUrl: string; expires: string } {
    for (const e of [...this.open.values()]) if (e.session === p.session) this.close(e.id);
    if (this.open.size >= MAX_SERVER_PREVIEWS) { p.end(); throw new Error(PREVIEWS_FULL); }
    const ms = p.minutes * 60_000;
    const timer = setTimeout(() => this.close(p.id), ms); timer.unref?.();
    const expires = Date.now() + ms;
    this.open.set(p.id, { id: p.id, agent: p.agent, session: p.session, sock: p.sock, expires, end: p.end, timer });
    this.o.log?.(`app preview open for ${p.minutes} min`);
    return { localUrl: `${this.base}/${this.o.org}/${p.agent}/${p.id}/`, expires: new Date(expires).toISOString() };
  }

  close(id: string): void {
    const e = this.open.get(id);
    if (!e) return;
    this.open.delete(id); clearTimeout(e.timer);
    try { e.end(); } catch { /* already gone */ }
  }

  /** The entry a path names, and the path; null for anything that is not an open preview (404). */
  route(url: string | undefined): { entry: Entry; redirect?: string } | null {
    const p = (url ?? '').split('?')[0];
    const m = /^\/([^/]+)\/([^/]+)\/([^/]+)(\/.*)?$/.exec(p);
    if (!m || m[1] !== this.o.org || !ID.test(m[3])) return null;
    const e = this.open.get(m[3]);
    if (!e || e.agent !== m[2]) return null;
    if (e.expires <= Date.now()) { this.close(e.id); return null; }
    return { entry: e, ...(m[4] ? {} : { redirect: `${p}/${url!.slice(p.length)}` }) };
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const r = this.route(req.url);
    if (!r) { res.writeHead(404, { 'content-length': '0' }).end(); return; }
    if (r.redirect) { res.writeHead(301, { location: r.redirect, 'content-length': '0' }).end(); return; }
    const up = http.request({ socketPath: r.entry.sock, path: req.url, method: req.method, headers: { ...req.headers, 'x-forwarded-prefix': `/${this.o.org}/${r.entry.agent}/${r.entry.id}` } }, (a) => {
      res.writeHead(a.statusCode ?? 502, { ...a.headers, 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' });
      a.pipe(res);
    });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }); res.end('The app is not answering. It may have stopped; preview it again.'); });
    req.pipe(up);
  }

  async listen(): Promise<number> {
    const s = http.createServer((req, res) => this.handle(req, res));
    await new Promise<void>((resolve, reject) => { s.once('error', reject); s.listen(this.o.port ?? APP_PREVIEW_PORT, this.o.host ?? '0.0.0.0', () => resolve()); });
    this.server = s;
    return (s.address() as { port: number }).port;
  }

  async stop(): Promise<void> {
    for (const id of [...this.open.keys()]) this.close(id);
    const s = this.server; this.server = null;
    if (s) await new Promise<void>((r) => s.close(() => r()));
  }
}
