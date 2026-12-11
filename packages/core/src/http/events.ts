// Server-sent events, read the same way by every client: one frame parser, one stream reader and the follow loop that
// subscribes again after a conversation's event stream ends or breaks.
import { ApiError } from './transport.js';

/** One server-sent event's data, parsed as JSON. */
export type StreamEvent = { type: string; [k: string]: unknown };

/** One SSE frame's data ("data: …" lines joined) parsed as JSON; null for keep-alives and anything that does not parse. */
export function parseFrameData(frame: string): unknown {
  const data = frame.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n');
  if (!data.trim()) return null;
  try { return JSON.parse(data) as unknown; } catch { return null; }
}

/** One SSE frame ("data: …" lines) as an event; null for keep-alives and data without a `type`. */
export function parseFrame(frame: string): StreamEvent | null {
  const ev = parseFrameData(frame);
  return ev && typeof ev === 'object' && typeof (ev as StreamEvent).type === 'string' ? (ev as StreamEvent) : null;
}

export interface ReadEventsOptions<E> {
  /** A frame as an event (default parseFrame). */
  parse?: (frame: string) => E | null;
  /** A read cut short by the caller's signal ends quietly instead of throwing. */
  quietAbort?: boolean;
}
/** Reads a text/event-stream answer, calling onEvent per event, until the stream ends. */
export async function readEvents<E = StreamEvent>(res: Response, onEvent: (ev: E) => void, o: ReadEventsOptions<E> = {}): Promise<void> {
  const parse = o.parse ?? (parseFrame as unknown as (frame: string) => E | null);
  if (!res.body) {
    // no streaming body (very old environments): the whole text as frames
    for (const f of (await res.text()).replace(/\r\n/g, '\n').split(/\n\n+/)) { const ev = parse(f); if (ev) onEvent(ev); }
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf = (buf + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n');
      let i: number;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const ev = parse(buf.slice(0, i));
        buf = buf.slice(i + 2);
        if (ev) onEvent(ev);
      }
    }
    buf += decoder.decode();
    const last = buf.trim() ? parse(buf) : null;
    if (last) onEvent(last);
  } catch (e) {
    if (o.quietAbort && (e as Error)?.name === 'AbortError') return;
    throw e;
  } finally {
    reader.releaseLock?.();
  }
}

/** The waits before subscribing again after a conversation's event stream ended or broke (the last one repeats). */
export const FOLLOW_RETRY_MS = [1000, 2000, 5000, 10_000, 15_000];

/** Follows a stream for as long as the caller keeps it open (until `signal` aborts). `subscribe` opens it once and reads it
 *  to its end, calling `onOpen` once the server has answered. The server never ends a conversation's event stream by
 *  itself, so an end or a break means the connection was lost (the server restarted, the network): it subscribes again
 *  after a short wait, and once the new stream is open `onReconnect` runs, so the caller reads the conversation again for
 *  what happened in between. A refusal (401, 403, 404) ends it with that error. */
export async function follow(subscribe: (onOpen: () => void) => Promise<void>, signal?: AbortSignal, o: { onReconnect?: () => void; retryMs?: number[] } = {}): Promise<void> {
  const waits = o.retryMs?.length ? o.retryMs : FOLLOW_RETRY_MS;
  let tries = 0;
  let lost = false;
  while (!signal?.aborted) {
    const opened = Date.now();
    try {
      await subscribe(() => { if (lost) o.onReconnect?.(); });
    } catch (e) {
      if (signal?.aborted) return;
      if (e instanceof ApiError && [401, 403, 404].includes(e.status)) throw e;
    }
    if (signal?.aborted) return;
    lost = true;
    // a stream that stayed open a while was a working one: start the waits again
    if (Date.now() - opened > 30_000) tries = 0;
    const ms = waits[Math.min(tries++, waits.length - 1)];
    await new Promise<void>((resolve) => {
      const t = setTimeout(done, ms);
      function done() { clearTimeout(t); signal?.removeEventListener('abort', done); resolve(); }
      signal?.addEventListener('abort', done);
    });
  }
}
