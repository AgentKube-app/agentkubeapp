// Shared test helpers: fixture loading and a scripted fetch stub (no network).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));

export function fixture<T = unknown>(name: string): T {
  return JSON.parse(readFileSync(join(here, 'fixtures', name), 'utf8')) as T;
}

export interface ErrorFixture { status: number; headers?: Record<string, string>; body: unknown }

export function jsonResponse(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  });
}

export function errorResponse(fx: ErrorFixture): Response {
  return jsonResponse(fx.body, { status: fx.status, headers: fx.headers });
}

/** Stream a string as UTF-8 bytes in several chunks so SSE parsing has to cope with split lines. */
export function sseResponse(text: string, chunkSize = 37): Response {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) { controller.close(); return; }
      controller.enqueue(bytes.slice(offset, offset + chunkSize));
      offset += chunkSize;
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

export interface RecordedCall { url: string; init: RequestInit; body?: Record<string, unknown> }

/**
 * Install a fetch stub that answers from a queue of responses (or functions producing them).
 * Returns the recorded calls and the underlying mock.
 */
export function stubFetch(script: Array<Response | Error | ((call: RecordedCall) => Response | Promise<Response>)>) {
  const calls: RecordedCall[] = [];
  const mock = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const call: RecordedCall = { url, init };
    if (typeof init.body === 'string') { try { call.body = JSON.parse(init.body) as Record<string, unknown>; } catch { /* ignore */ } }
    calls.push(call);
    const next = script.shift();
    if (!next) throw new Error(`unexpected fetch #${calls.length}: ${url}`);
    if (next instanceof Error) throw next;
    if (typeof next === 'function') return next(call);
    return next;
  });
  vi.stubGlobal('fetch', mock);
  return { calls, mock };
}
