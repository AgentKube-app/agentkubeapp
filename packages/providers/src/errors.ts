// HTTP status / body → ProviderError mapping, plus a small retry helper.
import { saysTokenLimit } from './context-words.js';
import { ProviderError, type ProviderErrorKind } from './types.js';

const CONTEXT_RE = /context|length|too many tokens/i;

/** Pull a human-readable message out of a provider error body (OpenAI shape, plain string, or raw text). */
export function extractErrorMessage(body: unknown): string | undefined {
  if (body == null) return undefined;
  if (typeof body === 'string') return body.trim() || undefined;
  if (typeof body === 'object') {
    const b = body as Record<string, unknown>;
    const err = b.error;
    if (typeof err === 'string') return err;
    if (err && typeof err === 'object') {
      const m = (err as Record<string, unknown>).message;
      if (typeof m === 'string') return m;
    }
    if (typeof b.message === 'string') return b.message;
    if (typeof b.detail === 'string') return b.detail;
  }
  return undefined;
}

/** Parse a Retry-After header (seconds or HTTP date) into milliseconds. */
export function parseRetryAfter(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const secs = Number(value);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  return undefined;
}

export function kindForStatus(status: number, bodyText?: string): ProviderErrorKind {
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'not_found';
  if (status === 408 || status === 429) return 'rate_limited';
  if (status === 400 || status === 422) return bodyText && (CONTEXT_RE.test(bodyText) || saysTokenLimit(bodyText)) ? 'context_too_long' : 'invalid_request';
  if (status === 500 || status === 502 || status === 503 || status === 529) return 'overloaded';
  return 'unknown';
}

/** Build a ProviderError from a failed HTTP response. Reads the body (safe to call once). */
export async function errorFromResponse(res: Response, context?: string): Promise<ProviderError> {
  let text = '';
  try { text = await res.text(); } catch { /* body unreadable — fall through */ }
  let parsed: unknown = text;
  try { parsed = text ? JSON.parse(text) : undefined; } catch { /* not JSON */ }
  const detail = extractErrorMessage(parsed) ?? (text ? text.slice(0, 300) : res.statusText);
  const kind = kindForStatus(res.status, text);
  const retryAfterMs = parseRetryAfter(res.headers.get('retry-after'));
  const prefix = context ? `${context}: ` : '';
  return new ProviderError(kind, `${prefix}HTTP ${res.status}${detail ? ` — ${detail}` : ''}`, res.status, retryAfterMs);
}

/** The provider refused the key itself (401, 403, or Gemini's 400 "API key not valid"): an auth ProviderError, else null.
 *  Model listings use it so a wrong key reads as "not reachable" instead of falling back to the shipped list as if connected. */
export async function keyRejected(res: Response, context?: string): Promise<ProviderError | null> {
  if (res.status !== 400 && res.status !== 401 && res.status !== 403) return null;
  const text = await res.clone().text().catch(() => '');
  if (res.status === 400 && !/api[_ ]?key/i.test(text)) return null;
  const e = await errorFromResponse(res, context);
  return new ProviderError('auth', e.message, res.status);
}

/** Wrap a fetch() rejection (DNS, connection reset, abort) as a network ProviderError. */
export function networkError(err: unknown, context?: string): ProviderError {
  if (err instanceof ProviderError) return err;
  const msg = err instanceof Error ? err.message : String(err);
  const prefix = context ? `${context}: ` : '';
  return new ProviderError('network', `${prefix}${msg}`);
}

export interface RetryOptions {
  attempts?: number;   // total attempts, default 3
  baseMs?: number;     // backoff base, default 500 (500, 1000, 2000 …)
  maxMs?: number;      // cap on a single wait, default 30_000
  sleep?: (ms: number) => Promise<void>; // injectable for tests
  signal?: AbortSignal;
}

const RETRYABLE: ReadonlySet<ProviderErrorKind> = new Set(['rate_limited', 'overloaded', 'network']);

/** A fetchWithTimeout expiry. The engine owns timeout retries (one for the builder), so the adapter does not repeat a stalled call. */
export function isTimeout(err: unknown): err is ProviderError {
  return err instanceof ProviderError && err.kind === 'network' && /timed out/.test(err.message);
}

export function isRetryable(err: unknown): err is ProviderError {
  return err instanceof ProviderError && RETRYABLE.has(err.kind) && !isTimeout(err);
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Run fn up to `attempts` times, retrying only rate_limited / overloaded / network errors.
 * Backoff is exponential from baseMs; a Retry-After on the error takes precedence.
 */
export async function withRetry<T>(fn: (attempt: number) => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const attempts = Math.max(1, opts.attempts ?? 3);
  const baseMs = opts.baseMs ?? 500;
  const maxMs = opts.maxMs ?? 30_000;
  const sleep = opts.sleep ?? defaultSleep;
  let lastErr: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (opts.signal?.aborted) throw new ProviderError('network', 'aborted');
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;
      if (!isRetryable(err) || attempt === attempts - 1) throw err;
      const backoff = baseMs * 2 ** attempt;
      const wait = Math.min(maxMs, err.retryAfterMs ?? backoff);
      await sleep(wait);
    }
  }
  throw lastErr;
}


/** Default per-request timeout. A stalled provider call must fail so the retry policy and the caller can act. */
export const DEFAULT_TIMEOUT_MS = Number(process.env.AGENTKUBEAPP_MODEL_TIMEOUT_MS) || 180_000;

/** fetch that aborts after `timeoutMs` and also honors the caller's own signal. A timeout surfaces as a `network` ProviderError. */
export async function fetchWithTimeout(f: typeof fetch, url: string, init: RequestInit, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Response> {
  const ac = new AbortController();
  const outer = init.signal;
  const onOuter = () => ac.abort(outer?.reason);
  if (outer) { if (outer.aborted) ac.abort(outer.reason); else outer.addEventListener('abort', onOuter, { once: true }); }
  const timer = setTimeout(() => ac.abort(new Error(`timed out after ${Math.round(timeoutMs / 1000)}s`)), timeoutMs);
  try {
    return await f(url, { ...init, signal: ac.signal });
  } catch (e) {
    const reason = ac.signal.aborted && ac.signal.reason instanceof Error ? ac.signal.reason.message : (e as Error).message;
    throw new ProviderError('network', `request failed: ${reason}`);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', onOuter);
  }
}
