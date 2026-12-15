// The shared request core of every AgentKubeApp client (@agentkubeapp/core/http): the SDK and CLI (core's Client) and the
// web console (@agentkubeapp/client) send their calls through a Transport, and the route functions (routes.ts) are written
// once against it. Fetch only: no Node.js module may be imported from this folder (test/http.test.ts bundles it without).
import { TELEMETRY_CLIENT_HEADER } from '@agentkubeapp/spec';

/** A non-2xx answer: its status, the words shown for it and the parsed body. */
export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

/** How one call is sent, besides its method, path and body. */
export interface CallOptions {
  /** Leave the project header out (organization screens that list every project's items). */
  allProjects?: boolean;
  /** Send this project in the project header, whatever project is current. */
  project?: string;
  /** A text body sent as it is with this content type (not JSON). */
  bodyType?: string;
  signal?: AbortSignal;
}

/** What a route function sends its call through: a JSON call answered with the parsed body, throwing ApiError on a
 *  non-2xx answer. core's Client is one; createFetchTransport makes the console's. */
export interface Transport {
  call<T = unknown>(method: string, path: string, body?: unknown, o?: CallOptions): Promise<T>;
}

/** The project header every client sends. */
export const PROJECT_HEADER = 'x-agentkubeapp-project';

export const enc = encodeURIComponent;
/** A repository path, each segment encoded, the slashes kept. */
export const encPath = (p: string) => p.split('/').map(encodeURIComponent).join('/');

/** An answer's body: its JSON, else its text; null when empty. */
export async function readBody(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => '');
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}

/** The SDK's words for an error answer: the server's `message`, else its `error`, else a text body, else the fallback. */
export function errorMessage(data: unknown, fallback: string): string {
  const o = data && typeof data === 'object' ? (data as { error?: unknown; message?: unknown }) : {};
  return typeof o.message === 'string' && o.message ? o.message : typeof o.error === 'string' && o.error ? o.error : typeof data === 'string' && data ? data : fallback;
}

/** The console's words for an error answer. A refusal is `{ error: 'forbidden', need, message: '<labelled words>' }`: the
 *  labelled `message` is shown, not the bare code word in `error`. An `error` that is a sentence is shown as it is. */
export function errorText(data: unknown, fallback: string): string {
  const o = data && typeof data === 'object' ? (data as { error?: unknown; message?: unknown }) : {};
  const err = typeof o.error === 'string' ? o.error.trim() : '';
  const message = typeof o.message === 'string' ? o.message.trim() : '';
  if (message && (!err || !/\s/.test(err))) return message;
  return err || fallback;
}

/** The browser's transport (the console's): the page's base, its headers (sign-in, identity, project) on every call, a
 *  hook on 401, the console's error words. The global fetch is looked up on each call. */
export interface FetchTransportOptions {
  /** The API base, no trailing slash ('' on the same origin). */
  base: () => string;
  /** The headers of every call; `PROJECT_HEADER` among them when a project is current. */
  headers: () => Record<string, string>;
  /** Called on a 401 from any call outside /api/auth/. */
  onUnauthorized?: () => void;
  /** The client tag of every call, `<surface>/<version>` (e.g. `console/0.1.0`), sent as the client header unless
   *  `headers` already carries one. A call without a tag is counted as from an unknown client. */
  client?: () => string | undefined;
}
export function createFetchTransport(o: FetchTransportOptions): Transport {
  async function call<T>(method: string, url: string, body?: unknown, opts: CallOptions = {}): Promise<T> {
    const headers = o.headers();
    const tag = o.client?.();
    if (tag && !headers[TELEMETRY_CLIENT_HEADER]) headers[TELEMETRY_CLIENT_HEADER] = tag;
    const hadProject = !!headers[PROJECT_HEADER];
    if (opts.allProjects) delete headers[PROJECT_HEADER];
    if (opts.project) headers[PROJECT_HEADER] = opts.project;
    const raw = typeof body === 'string' && !!opts.bodyType;
    // a FormData body (a file upload) goes as it is; the browser sets the multipart content type and boundary
    const form = typeof FormData !== 'undefined' && body instanceof FormData;
    const res = await fetch(o.base() + url, {
      method,
      headers: { ...(body !== undefined && !form ? { 'content-type': raw ? opts.bodyType! : 'application/json' } : {}), ...headers },
      body: body !== undefined ? (form ? (body as FormData) : raw ? (body as string) : JSON.stringify(body)) : undefined,
    });
    if (res.status === 401 && !url.startsWith('/api/auth/')) o.onUnauthorized?.();
    const text = await res.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    // without the header the server measures roles on the default project; a member of some projects only (no role
    // there) is refused, so the list is asked again from the current project (its items and the organization's, labelled)
    if (res.status === 403 && opts.allProjects && method === 'GET' && hadProject && data && typeof data === 'object' && 'need' in data) return call<T>(method, url, body);
    if (!res.ok) throw new ApiError(res.status, errorText(data, `${res.status} ${res.statusText}`), data);
    return data as T;
  }
  return { call };
}
