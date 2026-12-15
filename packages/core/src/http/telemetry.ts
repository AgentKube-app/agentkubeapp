// Feature telemetry's one client-side sender, shared by the SDK, the CLI and the console: it batches client-only events
// (the ids in spec TELEMETRY_SCREENS and TELEMETRY_COMMANDS) and posts them through routes.ts `telemetryEvents`
// (POST /api/telemetry). Calls to the server are counted by the server from the client tag; nothing here records them.
// Fetch only, like the rest of this folder.
//
// Best effort, always: an id not on the lists is ignored, an event carries no time (the server's day counts), a batch
// that fails (offline, refused, an older server) is dropped, never retried or written anywhere, and nothing here throws,
// rejects or keeps a process alive.
import { TELEMETRY_EVENT_COUNT_MAX, TELEMETRY_EVENTS_MAX, TELEMETRY_FLUSH_MS, isTelemetryEventFeature } from '@agentkubeapp/spec';
import type { TelemetryEvent, TelemetryTracker, TelemetryTrackerOptions } from '@agentkubeapp/spec';
import type { Transport } from './transport.js';
import { telemetryEvents } from './routes.js';

export type { TelemetryEvent, TelemetryEventsBody, TelemetrySurface, TelemetryTracker, TelemetryTrackerOptions } from '@agentkubeapp/spec';

/** The longest a flush waits for the server; after it the batch is let go (a command never waits on telemetry longer). */
const SEND_TIMEOUT_MS = 1500;

type Timer = ReturnType<typeof setTimeout>;
/** A timer that never keeps a Node.js process alive (a browser's timers have no unref). */
const later = (fn: () => void, ms: number): Timer => {
  const t = setTimeout(fn, ms);
  (t as { unref?: () => void }).unref?.();
  return t;
};

/** The tracker for one transport (the console's, or core's Client). */
export function createTelemetryTracker(transport: Transport, o: TelemetryTrackerOptions = {}): TelemetryTracker {
  const flushMs = o.flushMs !== undefined && Number.isFinite(o.flushMs) && o.flushMs >= 0 ? o.flushMs : TELEMETRY_FLUSH_MS;
  const on = (): boolean => { try { return o.enabled ? o.enabled() !== false : true; } catch { return false; } };
  /** Per listed id, how many times since the last flush (at most TELEMETRY_EVENT_COUNT_MAX: the rest of a burst is dropped). */
  const queue = new Map<string, number>();
  let timer: Timer | undefined;

  const send = async (events: TelemetryEvent[]): Promise<void> => {
    const ctl = typeof AbortController === 'function' ? new AbortController() : undefined;
    let stop: Timer | undefined;
    const timeout = new Promise<void>((resolve) => { stop = later(() => { ctl?.abort(); resolve(); }, SEND_TIMEOUT_MS); });
    // the route function, on the same transport with the timeout's signal added (telemetryEvents takes no call options)
    const withSignal: Transport = { call: (m, p, b, c = {}) => transport.call(m, p, b, ctl ? { ...c, signal: ctl.signal } : c) };
    try {
      await Promise.race([telemetryEvents(withSignal, { events }).then(() => undefined, () => undefined), timeout]);
    } catch { /* dropped */ } finally { if (stop !== undefined) clearTimeout(stop); }
  };

  const flush = async (): Promise<void> => {
    try {
      if (timer !== undefined) { clearTimeout(timer); timer = undefined; }
      if (!queue.size) return;
      const events: TelemetryEvent[] = [...queue].map(([feature, count]) => (count === 1 ? { feature } : { feature, count }));
      queue.clear();
      if (!on()) return;
      const batches: TelemetryEvent[][] = [];
      for (let i = 0; i < events.length; i += TELEMETRY_EVENTS_MAX) batches.push(events.slice(i, i + TELEMETRY_EVENTS_MAX));
      await Promise.all(batches.map(send));
    } catch { /* never rejects */ }
  };

  const track = (feature: string, count = 1): void => {
    try {
      if (typeof feature !== 'string' || !isTelemetryEventFeature(feature) || !on()) return;
      const n = Number(count);
      if (!Number.isFinite(n) || n < 1) return;
      queue.set(feature, Math.min(TELEMETRY_EVENT_COUNT_MAX, (queue.get(feature) ?? 0) + Math.floor(n)));
      if (queue.size >= TELEMETRY_EVENTS_MAX) { void flush(); return; }
      if (timer === undefined) timer = later(() => { timer = undefined; void flush(); }, flushMs);
    } catch { /* never throws */ }
  };

  return { track, flush };
}
