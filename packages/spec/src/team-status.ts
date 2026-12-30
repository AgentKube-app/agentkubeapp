// A team's work, as every surface reports it: what each worker is doing and who handed what to whom. The server fills these
// on the conversation read; the console, the CLI, the SDK and the AI apps show them in the words here.
import { words, type WordSurface } from './words.js';

/** What a worker is doing: `quiet`: no activity for a while; `ended`: quiet for the gateway's idle time, so its sandbox may be
 *  closed; its next answer or tool run starts it again with the same chat and files. */
export type TeamWorkerState = 'working' | 'waiting' | 'quiet' | 'ended' | 'done' | 'failed';
/** The last thing a worker saved, ran or asked for. */
export interface TeamActivity { at: string; kind: 'answer' | 'tool' | 'waiting'; text: string }
/** What a worker waits for: a person's decision in the Inbox (`inboxItem`), or an answer from the person in the chat (`you`). */
export interface TeamWaiting { title: string; who: string; inboxItem?: string; you?: true }
/** What a linked chat's entry adds for its team's report (each optional: an older server does not send it). */
export interface TeamWorkerReport { state?: TeamWorkerState; activity?: TeamActivity; toolRuns?: number; waiting?: TeamWaiting }
export type TeamHandoverKind = 'task' | 'result' | 'review' | 'person' | 'place';
/** One hand-over: who gave what to whom, and when. `text` is the whole line's words ("Task: plan the release check"). */
export interface TeamHandover { at: string; from: string; to: string; kind: TeamHandoverKind; text: string }

/** A worker is quiet after this long without activity (ended after the gateway's idle time, `idleMinutes`). */
export const TEAM_QUIET_MINUTES = 10;

export interface TeamStateInput { status: string; at?: string; waiting?: boolean; running?: boolean; idleMinutes: number; now: number }
/** The state of a worker from what is saved: the one place it is decided. A tool that runs now is activity; a worker that
 *  waits for a person never ends; without a time (a chat saved before times were kept) it stays `working`. */
export function teamWorkerState(i: TeamStateInput): TeamWorkerState {
  if (i.status === 'done' || i.status === 'failed') return i.status;
  if (i.waiting || i.status === 'waiting') return 'waiting';
  const at = i.at ? Date.parse(i.at) : NaN;
  if (i.running || Number.isNaN(at)) return 'working';
  const minutes = (i.now - at) / 60_000;
  return minutes >= i.idleMinutes ? 'ended' : minutes >= TEAM_QUIET_MINUTES ? 'quiet' : 'working';
}

const span = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} second${s === 1 ? '' : 's'}`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? '' : 's'}`;
  return `${Math.floor(h / 24)} days`;
};
/** "20 seconds", "12 minutes": how long ago a time was. */
export const teamAge = (at: string, now: number): string => span(now - Date.parse(at));

/** The state's words: "Working", "Waiting for you", "No activity for 12 minutes", "Ended, no activity for 40 minutes". */
export function teamStateText(w: TeamWorkerReport & { status: string }, now: number, surface: WordSurface): string {
  const state = w.state ?? (w.status === 'done' || w.status === 'failed' || w.status === 'waiting' ? w.status : 'working');
  if ((state === 'quiet' || state === 'ended') && w.activity) return words(state === 'quiet' ? 'teamStatus.quiet' : 'teamStatus.ended', surface, { age: teamAge(w.activity.at, now) });
  if (state === 'waiting' && w.waiting?.you) return words('teamStatus.waitingYou', surface);
  return words(`teamStatus.state.${state === 'quiet' || state === 'ended' ? 'working' : state}`, surface);
}
/** What it did last: its words, with how long ago while it works ("Ran pulse-secrets-scan, 20 seconds ago"). */
export function teamActivityText(w: TeamWorkerReport & { status: string; error?: string }, now: number, surface: WordSurface): string {
  if (w.status === 'failed' && w.error) return w.error;
  if (!w.activity) return '';
  if (w.state !== 'working' || w.activity.kind === 'waiting') return w.activity.text;
  return words('teamStatus.ago', surface, { text: w.activity.text, age: teamAge(w.activity.at, now) });
}
/** "6 workers: 1 done, 2 working, 1 waiting for approval, 1 with no activity, 1 failed". */
export function teamSummaryText(list: ReadonlyArray<TeamWorkerReport & { status: string }>, surface: WordSurface): string {
  const n = { done: 0, working: 0, approval: 0, you: 0, quiet: 0, ended: 0, failed: 0 };
  for (const w of list) {
    const state = w.state ?? (w.status === 'done' || w.status === 'failed' || w.status === 'waiting' ? w.status : 'working');
    if (state === 'waiting') n[w.waiting?.you ? 'you' : 'approval']++; else n[state]++;
  }
  const parts = (Object.keys(n) as Array<keyof typeof n>).filter((k) => n[k]).map((k) => words(`teamStatus.count.${k}`, surface, { n: String(n[k]) }));
  return words(list.length === 1 ? 'teamStatus.summaryOne' : 'teamStatus.summary', surface, { n: String(list.length), parts: parts.join(', ') });
}
