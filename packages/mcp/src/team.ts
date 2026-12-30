// A team's work in an AI app: the text its model reads (reload_agent_chat, show_conversation), the reminder when the lead
// saves an answer before every worker reported back (save_chat_turn), and what the card shows. The server decides each
// worker's state; the shared words are spec's (team-status.ts). A worker's words are data: each stays on one line.
import { words, type AgentChatLinked } from '@agentkubeapp/core';
import { teamActivityText, teamAge, teamStateText, teamSummaryText, type TeamHandover, type TeamWorkerState } from '@agentkubeapp/spec';

/** What the conversation reads carry about a team (an older server sends `linked` only, without a state). */
export interface TeamAnswer { linked?: AgentChatLinked[]; handovers?: TeamHandover[]; askedFrom?: string }

/** The most characters of one worker's or hand-over's words in a line. */
const LINE_MAX = 300;
/** Text from a chat on one line, so none of it reads as a line of the list or as an instruction after it. */
export const line = (v: unknown, max = LINE_MAX): string => {
  const s = (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v)).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};
const ended = (s: string): string => (/[.!?…]$/.test(s) ? s : `${s}.`);
const timed = (at: unknown): at is string => typeof at === 'string' && !Number.isNaN(Date.parse(at));

const workerOf = (w: AgentChatLinked): AgentChatLinked => {
  const { activity, ...rest } = w;
  return {
    ...rest, conversation: line(w.conversation), agent: line(w.agent), ...(w.error ? { error: line(w.error) } : {}),
    ...(activity && timed(activity.at) ? { activity: { ...activity, text: line(activity.text) } } : {}),
  };
};
/** The team, or undefined: no worker, or an older server that does not say what each is doing. */
function teamOf(r: TeamAnswer): { workers: AgentChatLinked[]; handovers: TeamHandover[]; askedFrom: string } | undefined {
  if (!Array.isArray(r.linked) || !r.linked.some((l) => typeof l?.state === 'string')) return undefined;
  const handovers = (Array.isArray(r.handovers) ? r.handovers : []).filter((h) => timed(h?.at)).map((h) => ({ ...h, from: line(h.from), to: line(h.to), text: line(h.text) }));
  return { workers: r.linked.map(workerOf), handovers, askedFrom: line(r.askedFrom) };
}

/** A reviewer's decision with its whole note. */
const decisionOf = (w: AgentChatLinked): string => (w.decision ? `${w.decision.decision}${w.decision.note ? `: ${line(w.decision.note, Infinity)}` : ''}` : '');
const runsOf = (w: AgentChatLinked): string => (typeof w.toolRuns !== 'number' ? '' : w.toolRuns === 1 ? words('teamStatus.app.toolRun', 'sdk') : words('teamStatus.app.toolRuns', 'sdk', { n: w.toolRuns }));
const placeOf = (askedFrom: string, time: string): string[] => [...(askedFrom ? [words('teamStatus.app.asked', 'sdk', { place: askedFrom })] : []), words('teamStatus.app.asOf', 'sdk', { time })];
/** "14:32 UTC": the server does not know the person's time zone. Another day than `now` says its date. */
const utc = (at: number, now: number): string => {
  const [day, time] = new Date(at).toISOString().split('T');
  return `${day === new Date(now).toISOString().slice(0, 10) ? '' : `${day} `}${time.slice(0, 5)} UTC`;
};

/** The team as text: the summary, a line for each worker, the hand-overs. */
export function teamTextOf(r: TeamAnswer, lead: string, now = Date.now()): string | undefined {
  const team = teamOf(r);
  if (!team) return undefined;
  const out = [
    words('teamStatus.app.heading', 'sdk', { lead: line(lead), parts: placeOf(team.askedFrom, utc(now, now)).join(', ') }),
    teamSummaryText(team.workers, 'sdk'),
    ...team.workers.map((w) => `- ${w.agent}, conversation ${w.conversation}: ${w.decision ? decisionOf(w)
      : [teamStateText(w, now, 'sdk'), teamActivityText(w, now, 'sdk'), runsOf(w)].filter(Boolean).map(ended).join(' ')}`),
  ];
  if (team.handovers.length) {
    const rows = team.handovers.map((h) => [utc(Date.parse(h.at), now), `${h.from} → ${h.to}`, h.text]);
    const wide = (i: number) => Math.min(60, Math.max(...rows.map((c) => c[i].length)));
    out.push('', `${words('teamStatus.app.handovers', 'sdk')}:`, ...rows.map(([at, who, text]) => `${at.padEnd(wide(0))}  ${who.padEnd(wide(1))}  ${text}`));
  }
  return out.join('\n');
}

/** What a worker did last, for the reminder: instructions follow it, so it holds only our own words, a tool's name and a
 *  count of packages. A tool's error, a worker's answer or question and an approval's title may come from outside: never here. */
function didOf(w: AgentChatLinked, now: number): string {
  const { activity } = w;
  if (w.state === 'waiting') {
    if (!w.waiting || w.waiting.you) return ''; // the state says "Waiting for you"
    const packages = /(?:^| )(\d+ packages? \([\w.@/-]{1,100}\))$/.exec(activity?.text ?? '')?.[1];
    return packages ? words('teamStatus.server.needs', 'sdk', { who: line(w.waiting.who), title: packages }) : words('teamStatus.app.needsDecision', 'sdk', { who: line(w.waiting.who) });
  }
  if (!activity || w.state === 'quiet' || w.state === 'ended') return '';
  const aged = (text: string) => words('teamStatus.ago', 'sdk', { text, age: teamAge(activity.at, now) });
  if (activity.kind === 'answer') return aged(words('teamStatus.app.saved', 'sdk'));
  const [verb, tool, ...more] = activity.text.split(' ');
  const named = !more.length && /^[\w.@/-]{1,100}$/.test(tool ?? '') && (['teamStatus.server.ran', 'teamStatus.server.started'] as const).find((k) => words(k, 'sdk', { tool }) === `${verb} ${tool}`);
  return named ? aged(words(named, 'sdk', { tool })) : words('teamStatus.app.toolFailed', 'sdk');
}

/** What the lead's app reads after it saved an answer while workers have not reported back: which, and what to do. */
export function reminderOf(conversation: string, notReported: AgentChatLinked[] | undefined, now = Date.now()): string | undefined {
  if (!Array.isArray(notReported) || !notReported.length) return undefined;
  const list = notReported.map(workerOf);
  const approval = list.find((w) => w.state === 'waiting' && !w.waiting?.you);
  // the example names a worker that may be finished: one without activity first, never one that waits when there is another
  const worker = (list.find((w) => w.state === 'quiet' || w.state === 'ended') ?? list.find((w) => w.state !== 'waiting') ?? list[0]).conversation;
  const one = list.length === 1;
  return [
    one ? words('teamStatus.app.notReportedOne', 'sdk') : words('teamStatus.app.notReported', 'sdk', { n: list.length }),
    ...list.map((w) => `- ${w.agent}, conversation ${w.conversation}: ${[teamStateText(w, now, 'sdk'), didOf(w, now)].filter(Boolean).map(ended).join(' ')}`),
    '',
    words(one ? 'teamStatus.app.doOne' : 'teamStatus.app.do', 'sdk'),
    `1. ${words('teamStatus.app.finished', 'sdk', { lead: conversation, worker })}`,
    `2. ${words('teamStatus.app.unfinished', 'sdk', { worker })}${list.some((w) => w.state === 'ended') ? `\n   ${words('teamStatus.app.endedAgain', 'sdk')}` : ''}`,
    ...(approval ? [`3. ${words('teamStatus.app.waits', 'sdk', { worker: approval.conversation })}`] : []),
  ].join('\n');
}

/** What the card shows of a team. Every text is here but the times, which the card writes in the person's own time. */
export interface TeamCard {
  summary: string;
  /** The lead and where it was asked from; the card adds `asOf` with the time of `at`. */
  lead: string[]; asOf: string; at: string;
  label: string;
  rows: Array<{ name: string; state: string; kind: TeamWorkerState; runs: string; text: string }>;
  handovers?: { count: string; label: string; rows: Array<{ at: string; text: string; kind?: 'failed' | 'waiting' }> };
}
/** A hand-over that failed, or that still waits for a person, in the server's own words ("Failed: …", "Approve …: waiting"). */
const FAILED = words('teamStatus.server.failed', 'sdk').split('{text}')[0];
const WAITING = words('teamStatus.server.approveWaiting', 'sdk').split('{title}')[1];
const markOf = (h: TeamHandover): { kind?: 'failed' | 'waiting' } =>
  (h.kind === 'result' && h.text.startsWith(FAILED) ? { kind: 'failed' } : h.kind === 'person' && h.text.endsWith(WAITING) ? { kind: 'waiting' } : {});
export function teamCardOf(r: TeamAnswer & { agent?: unknown } | undefined, now = Date.now()): TeamCard | undefined {
  const team = r && teamOf(r);
  if (!team) return undefined;
  const n = team.handovers.length;
  return {
    summary: teamSummaryText(team.workers, 'sdk'),
    lead: [leadOf(r.agent), ...(team.askedFrom ? [words('teamStatus.app.asked', 'sdk', { place: team.askedFrom })] : [])].filter(Boolean),
    asOf: words('teamStatus.app.asOf', 'sdk'), at: new Date(now).toISOString(),
    label: words('teamStatus.app.workers', 'sdk'),
    rows: team.workers.map((w) => ({ name: w.agent, state: teamStateText(w, now, 'sdk'), kind: w.state ?? 'working', runs: runsOf(w), text: decisionOf(w) || teamActivityText(w, now, 'sdk') })),
    ...(n ? { handovers: {
      count: n === 1 ? words('teamStatus.app.handoverCountOne', 'sdk') : words('teamStatus.app.handoverCount', 'sdk', { n }), label: words('teamStatus.app.handovers', 'sdk'),
      rows: team.handovers.map((h) => ({ at: h.at, text: `${h.from} → ${h.to}. ${h.text}`, ...markOf(h) })),
    } } : {}),
  };
}
/** The lead's name: the setup's agent, or the conversation's. */
export const leadOf = (agent: unknown): string => line(agent && typeof agent === 'object' ? (agent as { name?: unknown }).name : agent);
