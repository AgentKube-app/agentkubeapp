import { describe, expect, it } from 'vitest';
import { errorFromResponse, isRetryable, kindForStatus, parseRetryAfter, withRetry } from '../src/errors.js';
import { ProviderError } from '../src/types.js';

describe('kindForStatus', () => {
  it.each([
    [401, 'auth'], [403, 'auth'], [404, 'not_found'], [408, 'rate_limited'], [429, 'rate_limited'],
    [400, 'invalid_request'], [422, 'invalid_request'], [500, 'overloaded'], [502, 'overloaded'],
    [503, 'overloaded'], [529, 'overloaded'], [418, 'unknown'],
  ] as const)('maps %i to %s', (status, kind) => {
    expect(kindForStatus(status)).toBe(kind);
  });

  it('detects context_too_long from the body', () => {
    expect(kindForStatus(400, 'maximum context length is 8192 tokens')).toBe('context_too_long');
    expect(kindForStatus(422, 'too many tokens')).toBe('context_too_long');
    expect(kindForStatus(400, 'bad model id')).toBe('invalid_request');
  });
});

describe('parseRetryAfter', () => {
  it('parses seconds and dates', () => {
    expect(parseRetryAfter('3')).toBe(3000);
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter('garbage')).toBeUndefined();
    const ms = parseRetryAfter(new Date(Date.now() + 5000).toUTCString());
    expect(ms).toBeGreaterThan(3000);
    expect(ms).toBeLessThanOrEqual(5000);
  });
});

describe('errorFromResponse', () => {
  it('reads OpenAI-style error bodies and Retry-After', async () => {
    const res = new Response(JSON.stringify({ error: { message: 'slow down' } }), { status: 429, headers: { 'retry-after': '1' } });
    const err = await errorFromResponse(res, 'p');
    expect(err.kind).toBe('rate_limited');
    expect(err.status).toBe(429);
    expect(err.retryAfterMs).toBe(1000);
    expect(err.message).toBe('p: HTTP 429 — slow down');
  });

  it('copes with non-JSON bodies', async () => {
    const err = await errorFromResponse(new Response('<html>bad gateway</html>', { status: 502 }));
    expect(err.kind).toBe('overloaded');
    expect(err.message).toContain('bad gateway');
  });
});

describe('withRetry', () => {
  it('retries retryable kinds with exponential backoff', async () => {
    const waits: number[] = [];
    let n = 0;
    const out = await withRetry(async () => {
      n++;
      if (n < 3) throw new ProviderError('overloaded', 'busy', 503);
      return 'ok';
    }, { attempts: 3, baseMs: 500, sleep: async (ms) => { waits.push(ms); } });
    expect(out).toBe('ok');
    expect(n).toBe(3);
    expect(waits).toEqual([500, 1000]);
  });

  it('does not retry non-retryable kinds', async () => {
    let n = 0;
    await expect(withRetry(async () => { n++; throw new ProviderError('invalid_request', 'nope', 400); }, { attempts: 3, sleep: async () => {} })).rejects.toMatchObject({ kind: 'invalid_request' });
    expect(n).toBe(1);
  });

  it('does not retry plain Errors', async () => {
    let n = 0;
    await expect(withRetry(async () => { n++; throw new Error('boom'); }, { attempts: 3, sleep: async () => {} })).rejects.toThrow('boom');
    expect(n).toBe(1);
  });

  it('isRetryable only for rate_limited/overloaded/network', () => {
    expect(isRetryable(new ProviderError('rate_limited', ''))).toBe(true);
    expect(isRetryable(new ProviderError('network', ''))).toBe(true);
    expect(isRetryable(new ProviderError('auth', ''))).toBe(false);
    expect(isRetryable(new Error('x'))).toBe(false);
  });
});

describe('fetchWithTimeout', () => {
  it('aborts a stalled request and reports it as a network error', async () => {
    const { fetchWithTimeout } = await import('../src/errors.js');
    const stalled: typeof fetch = (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    });
    const t0 = Date.now();
    await expect(fetchWithTimeout(stalled, 'http://x', {}, 50)).rejects.toMatchObject({ kind: 'network' });
    expect(Date.now() - t0).toBeLessThan(2000);
    const ok: typeof fetch = async () => new Response('fine');
    expect(await (await fetchWithTimeout(ok, 'http://x', {}, 50)).text()).toBe('fine');
  });
});
