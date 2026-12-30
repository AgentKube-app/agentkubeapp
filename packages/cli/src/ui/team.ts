// A team's work in the terminal: what each worker is doing, what it waits for, and who handed what to whom, as the console's
// Team block. The server says each worker's state; the words are the ones every surface shows.
import { teamActivityText, teamStateText, teamSummaryText, words, type AgentChatLinked, type StreamEvent, type TeamHandover, type WordKey } from '@agentkubeapp/core';
import { SYM, padEnd, visibleWidth } from './box.js';
import { nextLine, table, titleLine, wrapWords } from './layout.js';
import type { Ui } from './ui.js';

/** A conversation's team, as its read answers it (`linked` missing: an older server). */
export interface TeamRead { linked?: AgentChatLinked[]; handovers?: TeamHandover[]; askedFrom?: string }

const w = (key: string, vars?: Record<string, string>) => words(`teamStatus.view.${key}` as WordKey, 'cli', vars);
const pad = (n: number) => String(n).padStart(2, '0');
/** "14:20", this machine's time. */
export const clockTime = (at: string | Date): string => { const d = new Date(at); return Number.isNaN(d.getTime()) ? '' : `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** A server that says what each worker is doing (an older one lists only their status). */
export const reportsTeam = (r: TeamRead): boolean => !!r.linked?.length && (r.handovers !== undefined || r.askedFrom !== undefined || r.linked.some((l) => l.state !== undefined));

function stateCell(ui: Ui, r: AgentChatLinked, now: number): string {
  const text = teamStateText(r, now, 'cli');
  const state = r.state ?? r.status;
  return state === 'done' ? ui.green(text) : state === 'waiting' ? ui.amber(text) : state === 'failed' ? ui.red(text) : state === 'quiet' || state === 'ended' ? ui.grey(text) : text;
}
/** What it did last (its item first); a reviewer's row says its decision. */
function lastCell(ui: Ui, r: AgentChatLinked, now: number): string {
  const d = r.decision;
  const last = d ? (d.decision === 'approved' ? ui.green(w('approved')) : `${ui.amber(w('changes'))}${d.note ? `: ${oneLine(d.note)}` : ''}`) : oneLine(teamActivityText(r, now, 'cli') || r.result || '');
  return [r.item, last].filter(Boolean).join(' · ');
}
const head = (ui: Ui, r: TeamRead): string[] => [
  titleLine(ui, w('team'), r.askedFrom && w('askedFrom', { place: r.askedFrom })),
  ...wrapWords(teamSummaryText(r.linked ?? [], 'cli'), ui.columns - 3).map((l) => `  ${l}`),
];

/** The team of `aka conversation <id>` and its `setup`: the summary, a row for each worker, the hand-overs in time order. */
export function teamLines(ui: Ui, r: TeamRead, now = Date.now()): string[] {
  const linked = r.linked ?? [];
  const col = (k: string) => ({ head: w(`head.${k}`) });
  const out = [...head(ui, r), '', ...table(ui, [col('id'), col('worker'), col('state'), col('toolRuns'), col('last')],
    linked.map((l) => [l.conversation, l.agent, stateCell(ui, l, now), l.toolRuns === undefined ? '' : String(l.toolRuns), lastCell(ui, l, now)]))];
  if (r.handovers?.length) out.push('', `  ${ui.white(w('handoversTitle'))}`, ...table(ui, [col('time'), col('from'), col('to'), col('what')], r.handovers.map((h) => [clockTime(h.at), h.from, h.to, oneLine(h.text)])));
  out.push('', nextLine(ui, [w('openWorker'), 'aka conversation <id>']));
  return out;
}

/** Text in rows of at most `width` characters: words kept whole, one longer than the row broken (a row never wraps by itself). */
const rowsOf = (text: string, width: number): string[] => wrapWords(text, width).flatMap((l) => {
  if (visibleWidth(l) <= width) return [l];
  const chars = [...l]; const out: string[] = [];
  for (let i = 0; i < chars.length; i += width) out.push(chars.slice(i, i + width).join(''));
  return out;
});
/** The team under a running turn: one row for each worker, its state and last activity wrapped under themselves. */
function liveLines(ui: Ui, r: TeamRead, now: number): string[] {
  const linked = r.linked ?? [];
  const names = linked.map((l) => (l.item ? `${l.agent} · ${oneLine(l.item)}` : l.agent));
  const [worker, runs, state] = [w('head.worker'), w('head.toolRuns'), w('head.state')];
  const nameWide = Math.max(worker.length, ...names.map(visibleWidth)) + 2;
  const runsWide = runs.length + 2;
  const room = ui.columns - 1 - 2 - nameWide - runsWide;
  const stacked = room < 24;
  const out = [...head(ui, r), ui.grey(`  ${padEnd(worker, stacked ? 0 : nameWide)}${stacked ? '' : padEnd(runs, runsWide)}${stacked ? '' : state}`.trimEnd())];
  linked.forEach((l, i) => {
    const plain = teamStateText(l, now, 'cli');
    const d = l.decision;
    const last = d ? `${w(d.decision === 'approved' ? 'approved' : 'changes')}${d.note ? `: ${oneLine(d.note)}` : ''}` : oneLine(teamActivityText(l, now, 'cli'));
    const [first, ...more] = rowsOf([plain, last].filter(Boolean).join(' · '), stacked ? Math.max(8, ui.columns - 1 - 4) : room);
    const drawn = first.startsWith(plain) ? `${stateCell(ui, l, now)}${first.slice(plain.length)}` : first;
    const n = l.toolRuns === undefined ? '' : String(l.toolRuns);
    if (stacked) out.push(...rowsOf(names[i], Math.max(8, ui.columns - 3)).map((x) => `  ${x}`), `    ${drawn}`, ...more.map((x) => `    ${x}`));
    else out.push(`  ${padEnd(names[i], nameWide)}${padEnd(n, runsWide)}${drawn}`, ...more.map((x) => `  ${' '.repeat(nameWide + runsWide)}${x}`));
  });
  return out;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
/** How often the conversation is read again while its team works. */
export const TEAM_POLL_MS = 10_000;
/** A taller block is only its summary while it moves (a terminal can't redraw rows that scrolled away); at the end it is whole. */
const MAX_LIVE_ROWS = 18;

/** The team of a turn that runs now, from its worker events and the conversation's read (`read`: the tool runs, what each one
 *  did last, the hand-overs). On a terminal it is one block redrawn in place; else each change the events don't already say
 *  is one plain line. */
export function liveTeam(ui: Ui, o: { out: (text: string) => void; read?: () => Promise<TeamRead>; /** Draws again what is under the block. */ redraw: () => void }) {
  const lanes = new Map<string, AgentChatLinked>();
  let got: TeamRead = {};
  let rows = 0;
  let kept = true;
  let timer: ReturnType<typeof setInterval> | undefined;
  let reading = false; let again = false; let over = false;
  const said = new Map<string, string>();

  const over1 = (l: AgentChatLinked) => l.state === 'done' || l.state === 'failed';
  /** What the read says, with what the events said since. */
  const team = (): TeamRead => {
    const linked = got.linked ?? [];
    const merged = linked.map((r) => { const l = lanes.get(r.conversation); return !l || l.state === undefined || l.state === r.state ? r : { ...r, ...l, ...(l.activity ? { activity: { ...l.activity, at: r.activity?.at ?? l.activity.at } } : { activity: undefined }) }; });
    return { ...got, linked: [...merged, ...[...lanes.values()].filter((l) => !linked.some((r) => r.conversation === l.conversation))] };
  };
  /** Without a terminal: a worker that went quiet, or waits for an approval, once. */
  const sayChanges = () => {
    for (const r of got.linked ?? []) {
      if (!lanes.has(r.conversation)) continue;
      const state = r.state ?? '';
      if (said.get(r.conversation) === state) continue;
      said.set(r.conversation, state);
      const text = state === 'quiet' || state === 'ended' ? teamStateText(r, Date.now(), 'cli') : state === 'waiting' && !r.waiting?.you && r.activity ? w('waitingLine', { text: oneLine(r.activity.text) }) : '';
      if (text) line(r.agent, text);
    }
  };
  const line = (agent: string, text: string) => o.out(`  ${SYM.tool} worker ${agent}  ${clockTime(new Date())}  ${text}\n`);
  const read = async () => {
    if (!o.read || over) return;
    if (reading) { again = true; return; }
    reading = true;
    try { const r = await o.read(); if (!over && r.linked) { got = { linked: r.linked, handovers: r.handovers, askedFrom: r.askedFrom }; if (ui.plain) sayChanges(); else if (!kept) o.redraw(); } } catch { /* the events still say how it goes */ } finally { reading = false; }
    if (again) { again = false; await read(); }
  };
  const tick = () => { void read(); if (!ui.plain && !kept) o.redraw(); };

  return {
    /** A worker event: what it changes in its row. */
    event(ev: StreamEvent): void {
      const id = str(ev.id);
      const now = new Date().toISOString();
      const l: AgentChatLinked = lanes.get(id) ?? { conversation: id, agent: str(ev.agent) || 'worker', status: 'running' };
      if (ev.type === 'worker_start') lanes.set(id, { ...l, agent: str(ev.agent) || l.agent, ...(str(ev.item) ? { item: str(ev.item) } : {}), status: 'running', state: undefined, activity: undefined, waiting: undefined, error: undefined });
      else if (ev.type === 'worker_update' && lanes.has(id)) { if (ev.status === 'running') lanes.set(id, { ...l, status: 'running', state: undefined, activity: str(ev.finding) ? { at: now, kind: 'answer', text: str(ev.finding) } : l.activity, waiting: undefined }); }
      else if (ev.type === 'worker_question') {
        const question = str(ev.question);
        lanes.set(id, { ...l, status: 'waiting', state: 'waiting', waiting: { title: question, who: '', you: true }, activity: { at: now, kind: 'waiting', text: w('asks', { question: oneLine(question) }) } });
        if (ui.plain) { said.set(id, 'waiting'); line(l.agent, w('asksLine', { question: oneLine(question) })); }
      } else if (ev.type === 'worker_end') lanes.set(id, { ...l, status: ev.ok === true ? 'done' : 'failed', state: ev.ok === true ? 'done' : 'failed', waiting: undefined, ...(ev.ok === true ? { activity: { at: now, kind: 'answer', text: collectedText(ev) } } : { error: str(ev.error) || 'failed' }) });
      else return;
      kept = false;
      if (!timer) { timer = setInterval(tick, TEAM_POLL_MS); timer.unref?.(); }
      if (!ui.plain) void read();
    },
    /** The turn was stopped: its unfinished workers stopped with it. */
    stopped(): void { for (const [id, l] of lanes) if (!over1(l)) lanes.set(id, { ...l, status: 'failed', state: 'failed', error: 'stopped', waiting: undefined }); },
    draw(): void {
      if (ui.plain || kept || !lanes.size) return;
      const all = liveLines(ui, team(), Date.now());
      const shown = all.length > MAX_LIVE_ROWS ? head(ui, team()) : all;
      const text = ['', ...shown];
      rows = text.length;
      o.out(`${text.join('\n')}\n`);
    },
    erase(): void { if (rows) o.out(`\x1b[${rows}A\r\x1b[J`); rows = 0; },
    /** The block stays where it is, whole. `finished`: only when every worker has ended. */
    keep(finished = false): void {
      if (ui.plain || kept || !lanes.size) return;
      const t = team();
      if (finished && !t.linked!.every((l) => over1(l))) return;
      this.erase();
      o.out(`${['', ...liveLines(ui, t, Date.now()), ''].join('\n')}\n`);
      kept = true;
    },
    end(): void { over = true; clearInterval(timer); timer = undefined; },
  };
}

/** What a worker gave back, on one line. */
export function collectedText(ev: StreamEvent): string {
  const t = oneLine(ev.collected && typeof ev.collected === 'object' ? Object.values(ev.collected as Record<string, unknown>).filter((v) => typeof v === 'string' && v).join(' · ') : '');
  return t.length > 200 ? `${t.slice(0, 199)}…` : t;
}
