// The token-authenticated API client: every call carries `Authorization: Bearer <token>` and the CLI's signature headers
// (sign.ts). It only sends requests and reads answers; every decision is made by the API.
// No Node.js imports here: this module is shared by the Node entry (index.ts) and the edge entry (fetch.ts). Signing with
// the CLI's key needs node:crypto, so the Node entry hands its signer in (setRequestSigner); the edge entry has none.

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly body?: unknown) { super(message); }
}

/** The CLI's private key (a node:crypto KeyObject on the Node entry), opaque here so this module needs no Node types. */
export type SigningKey = object;
/** Makes the CLI's signature headers for one call (sign.ts `signCliRequest`, set by the Node entry). */
export type RequestSigner = (o: { privateKey: SigningKey; method: string; path: string; body: string }) => Record<string, string>;
let requestSigner: RequestSigner | undefined;
/** How a client with `privateKey` signs its calls: the Node entry (index.ts) sets it when it loads. */
export function setRequestSigner(s: RequestSigner | undefined): void { requestSigner = s; }

export interface ClientOptions {
  /** API base, e.g. https://agentkube.app/console (no trailing slash needed). */
  base: string;
  token?: string;
  /** The CLI's private key; every request is signed when it is set (Node entry only). */
  privateKey?: SigningKey | null;
  /** Sent as x-agentkubeapp-project, like the console's current project. */
  project?: string;
  fetch?: typeof fetch;
  /** keeps the web's session cookie the server sets and sends it back, as a browser does. */
  session?: SessionStore;
  /** The channel new conversations are marked with: `api` (the default: an app or script using the SDK) or `cli`. */
  channel?: string;
}

/** where a client keeps its session cookie's value between runs (the CLI: its config folder). */
export interface SessionStore { get(): string | undefined; set(v: string): void }
/** The web's session cookie (the frontend's ak_session): the CLI receives and returns the same cookie. */
export const SESSION_COOKIE = 'ak_session';

/** One server-sent event's data, parsed as JSON. */
export type StreamEvent = { type: string; [k: string]: unknown };

export class Client {
  readonly base: string;
  token?: string;
  privateKey?: SigningKey | null;
  project?: string;
  /** The channel new conversations are marked with (`api` unless the caller says otherwise, e.g. the CLI's `cli`). */
  readonly channel: string;
  private readonly fetchImpl: typeof fetch;
  private readonly session?: SessionStore;

  constructor(o: ClientOptions) {
    this.base = o.base.replace(/\/+$/, '');
    this.token = o.token;
    this.privateKey = o.privateKey;
    this.project = o.project;
    this.channel = o.channel ?? 'api';
    // called as a plain function: edge runtimes (Cloudflare Workers) refuse the global fetch called on another object
    const f = o.fetch ?? fetch;
    this.fetchImpl = (input, init) => f(input, init);
    this.session = o.session;
  }

  /** The same client for another project (undefined: no project header, as the console's organization screens that list
   *  every project). */
  withProject(project: string | undefined): Client {
    return new Client({ base: this.base, token: this.token, privateKey: this.privateKey, project, fetch: this.fetchImpl, session: this.session });
  }

  /** The headers of one call: bearer, signature over (method, path, body), project. */
  headers(method: string, path: string, body: string, extra: Record<string, string> = {}): Record<string, string> {
    const h: Record<string, string> = { ...extra };
    if (body && !h['content-type']) h['content-type'] = 'application/json';
    if (this.token) h.authorization = `Bearer ${this.token}`;
    if (this.privateKey) {
      if (!requestSigner) throw new Error('Signing with a private key needs the Node.js entry (@agentkubeapp/core); use an API key here.');
      Object.assign(h, requestSigner({ privateKey: this.privateKey, method, path, body }));
    }
    if (this.project) h['x-agentkubeapp-project'] = this.project;
    const session = this.token ? this.session?.get() : undefined;
    if (session) h.cookie = `${SESSION_COOKIE}=${encodeURIComponent(session)}`;
    return h;
  }

  /** keep a renewed session cookie the server set on its answer (Set-Cookie), as a browser does. */
  private keep(res: Response): Response {
    if (!this.session) return res;
    const set = res.headers.getSetCookie?.() ?? [];
    const line = set.find((x) => x.startsWith(`${SESSION_COOKIE}=`));
    if (!line) return res;
    const v = decodeURIComponent(line.split(';')[0].slice(SESSION_COOKIE.length + 1));
    if (v && v !== this.session.get()) { try { this.session.set(v); } catch { /* read-only config: next run asks again */ } }
    return res;
  }

  private send(method: string, path: string, body: unknown, accept: string, signal?: AbortSignal): Promise<Response> {
    const text = body === undefined ? '' : JSON.stringify(body);
    return this.fetchImpl(this.base + path, { method, headers: this.headers(method, path, text, { accept }), body: text || undefined, signal }).then((r) => this.keep(r));
  }

  /** A JSON call. Throws ApiError with the server's `error` (or `message`) on a non-2xx answer. */
  async request<T = unknown>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const res = await this.send(method, path, body, 'application/json', signal);
    const data = await readBody(res);
    if (!res.ok) throw apiError(res, data);
    return data as T;
  }

  /** A call with a body that is already text (a multipart upload): `contentType` names it, the signature covers it. */
  async requestText<T = unknown>(method: string, path: string, text: string, contentType: string, signal?: AbortSignal): Promise<T> {
    const res = this.keep(await this.fetchImpl(this.base + path, { method, headers: this.headers(method, path, text, { accept: 'application/json', 'content-type': contentType }), body: text, signal }));
    const data = await readBody(res);
    if (!res.ok) throw apiError(res, data);
    return data as T;
  }

  /** A call answered with text/event-stream: onEvent per event, until the server ends the stream or `signal` aborts.
   *  `onOpen` runs once the server has answered and before the first event. */
  async stream(method: string, path: string, body: unknown, onEvent: (ev: StreamEvent) => void, signal?: AbortSignal, onOpen?: () => void): Promise<void> {
    const res = await this.send(method, path, body, 'text/event-stream', signal);
    if (!res.ok) throw apiError(res, await readBody(res));
    onOpen?.();
    await readEvents(res, onEvent);
  }
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => '');
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}
function apiError(res: Response, data: unknown): ApiError {
  const o = data && typeof data === 'object' ? (data as { error?: unknown; message?: unknown }) : {};
  const msg = typeof o.message === 'string' && o.message ? o.message : typeof o.error === 'string' && o.error ? o.error : typeof data === 'string' && data ? data : `${res.status} ${res.statusText}`;
  return new ApiError(res.status, msg, data);
}

/** One SSE frame ("data: …" lines) as an event; null for keep-alives. */
export function parseFrame(frame: string): StreamEvent | null {
  const data = frame.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n');
  if (!data.trim()) return null;
  try {
    const ev = JSON.parse(data) as unknown;
    return ev && typeof ev === 'object' && typeof (ev as StreamEvent).type === 'string' ? (ev as StreamEvent) : null;
  } catch { return null; }
}

async function readEvents(res: Response, onEvent: (ev: StreamEvent) => void): Promise<void> {
  if (!res.body) {
    for (const f of (await res.text()).split(/\r?\n\r?\n/)) { const ev = parseFrame(f); if (ev) onEvent(ev); }
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const ev = parseFrame(buf.slice(0, i));
      buf = buf.slice(i + 2);
      if (ev) onEvent(ev);
    }
  }
  const last = parseFrame(buf);
  if (last) onEvent(last);
}
