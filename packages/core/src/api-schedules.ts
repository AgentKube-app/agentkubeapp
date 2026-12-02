// An agent's schedules (capability 19, Schedules): Agent › Steps › Schedules. The server sends each schedule's words (`when`,
// the pill's `state`, `lastAt`), the empty card's text, and who may Pause / Resume with the console's faded title; these
// only call it, as the console does.
import type { Client } from './client.js';

const enc = encodeURIComponent;
export interface ScheduleAllowed { allowed: boolean; title: string }
/** A scheduled run's outcome. */
export interface ScheduleRunInfo { slot: string; at: string; session?: string; status: 'running' | 'done' | 'failed'; error?: string; delivered?: { files?: string[]; inbox?: string }; finishedAt?: string; catchUp?: boolean; missedBefore?: number }
/** One schedule as the card draws it. */
export interface ScheduleInfo {
  id: string; every?: string; cron?: string; tz?: string; say: string;
  deliver: 'files' | 'inbox'; missed: 'once' | 'skip'; paused: boolean;
  /** ISO time of the next run; null while paused or when it never matches. */
  next: string | null;
  last: ScheduleRunInfo | null;
  /** The card's first line ("every day at 7:00 AM (UTC)"), its pill, and when the last run started. */
  when: string; state: 'paused' | 'active'; lastAt: string | null;
  /** Step 2, 2-5 (optional: older servers omit them): the failed last run's error (S2-39), its note (S2-40: a catch-up), its
   *  conversation with the console's link words (S2-39), and the due runs that did not run with their line (C14). */
  lastError?: string | null;
  lastNote?: string | null;
  conversation?: { id: string; label: string } | null;
  missedRuns?: { count: number; first: string; last: string; clock: 'gateway' | 'runtime' } | null;
  missedText?: string | null;
}
/** GET /api/agents/:name/schedules. */
export interface SchedulesView { agent: string; schedules: ScheduleInfo[]; can: { pause: ScheduleAllowed; resume: ScheduleAllowed }; empty?: string }
/** Pause / Resume's answer: `changed` false when it already was so (nothing written). */
export interface SchedulePaused { ok: true; paused: boolean; id: string; changed: boolean; message: string }

/** The Schedules card of an agent. */
export const agentSchedules = (c: Client, agent: string) => c.request<SchedulesView>('GET', `/api/agents/${enc(agent)}/schedules`);
/** A row's Pause or Resume (one schedule). */
export const pauseAgentSchedule = (c: Client, agent: string, id: string, action: 'pause' | 'resume') =>
  c.request<SchedulePaused>('POST', `/api/agents/${enc(agent)}/schedules/${enc(id)}/${action}`, {});
