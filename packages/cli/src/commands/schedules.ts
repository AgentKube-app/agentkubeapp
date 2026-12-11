// An agent's schedules (capability 19, Schedules): the console's Agent › Steps › Schedules card.
//   aka agent <name> schedules [--json]                      the card: each schedule's id, when it runs, the pill, what it says,
//                                                       next and last run (the server's words)
//   aka agent <name> schedules pause|resume [<id>] [--json]   a row's Pause or Resume: one schedule, as the console. Without an id,
//                                                       the agent's only schedule; with none or several, the list and the
//                                                       usage (exit 2): there is no "all", as the console has none
// Who may Pause / Resume is the server's (`can`, the console's faded title): a person who may not is refused with it before
// anything else is asked or sent. The times are drawn in this computer's time zone, as the console draws them in the
// viewer's (its `runTime`).
import { usageOf } from '../commands.js';
import { form } from '../grammar.js';
import { agentSchedules, pauseAgentSchedule, words, type ScheduleInfo, type SchedulesView } from '@agentkubeapp/core';
import type { Ui } from '../ui/index.js';
import { padEnd } from '../ui/index.js';
import { client, json, noAgent, type Ctx } from './context.js';

/** S2-42: the agent's name as the server has it, ignoring letter case (the server's rule): the exact name first, else
 *  the only agent whose name differs in case alone; otherwise "No agent called …". */
export async function listedAnyCase(ctx: Ctx, name: string): Promise<string> {
  const names = (await ctx.sdk().agents()).map((a) => String(a.name));
  if (names.includes(name)) return name;
  const hits = names.filter((n) => n.toLowerCase() === name.toLowerCase());
  if (hits.length === 1) return hits[0];
  throw noAgent(ctx, name, names);
}

const LIST_USAGE = usageOf('schedules');
const PAUSE_USAGE = usageOf('schedule');
const ID_USAGE = `Usage: ${form.agent('<name>', 'schedules', 'pause|resume', '<id>')}`;

/** "Nov 19, 7:00 AM" in this computer's time zone: the console's `runTime`. */
export function runTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** The card's rows: the id (what `aka schedule` takes), when it runs, the pill; what it says; next and last run. */
export function scheduleRows(ui: Ui, v: SchedulesView): string {
  if (!v.schedules.length) return `  ${ui.grey(v.empty ?? '')}\n`;
  const w = Math.max(...v.schedules.map((s) => [...s.id].length)) + 3;
  const pad = ' '.repeat(w + 2);
  return v.schedules.map((s: ScheduleInfo) => {
    const pill = s.paused ? ui.grey(s.state) : ui.green(s.state);
    const next = `${words('schedules.next', 'cli', { when: s.paused ? '—' : s.next ? runTime(s.next) : words('schedules.noNext', 'cli') })}${s.last ? ` · ${words('schedules.last', 'cli', { when: runTime(s.lastAt), status: s.last.status })}` : ''}${s.lastNote ? ` · ${s.lastNote}` : ''}`;
    // S2-39: the console's "Open conversation" link, as the command that opens it; the failed run's error
    const open = s.conversation ? ` ${ui.grey('·')} ${ui.grey(`${s.conversation.label}:`)} ${ui.blue(`aka conversation ${s.conversation.id}`)}` : '';
    const error = s.lastError ? `${pad}${ui.amber(s.lastError)}\n` : '';
    // C14: due runs that did not run (the server's line; the first and last in this computer's time zone)
    const missed = s.missedText && s.missedRuns ? `${pad}${ui.amber(`${s.missedText} · ${s.missedRuns.count === 1 ? runTime(s.missedRuns.first) : `${runTime(s.missedRuns.first)} – ${runTime(s.missedRuns.last)}`}`)}\n` : '';
    return `  ${padEnd(ui.white(s.id), w)}${s.when} ${ui.grey('·')} ${pill}\n${pad}${s.say}\n${pad}${ui.grey(next)}${open}\n${error}${missed}`;
  }).join('');
}

/** `aka agent <name> schedules`. */
export async function schedules(ctx: Ctx): Promise<number> {
  const [given, , ...extra] = ctx.words;
  if (extra.length) throw ctx.usage(LIST_USAGE);
  const c = client(ctx);
  const name = await listedAnyCase(ctx, given);
  const v = await agentSchedules(c, name);
  if (json(ctx, v)) return 0;
  const { ui, io } = ctx;
  io.out(`  ${ui.white(`Schedules for ${v.agent}`)}\n${scheduleRows(ui, v)}`);
  if (v.schedules.length && v.can.pause.allowed) io.out(`\n  ${ui.grey('Pause or resume one:')} ${ui.blue(form.agent(v.agent, 'schedules', 'pause|resume', '<id>'))}\n`);
  return 0;
}

/** `aka agent <name> schedules pause|resume [<id>]`. */
export async function schedule(ctx: Ctx): Promise<number> {
  const [, given, action, id, ...extra] = ctx.words;
  // --all is a flag of other commands (memory, knowledge refresh); a schedule row has no "all", so it is a usage mistake here
  if (!given || (action !== 'pause' && action !== 'resume') || extra.length || ctx.flags.all) throw ctx.usage(PAUSE_USAGE);
  const c = client(ctx);
  const name = await listedAnyCase(ctx, given);
  const { ui, io } = ctx;
  const v = await agentSchedules(c, name);
  // who may not (the console fades the row's Pause / Resume): its title, nothing asked or sent
  const may = v.can[action];
  if (!may.allowed) { io.err(`${ui.fail(may.title)}\n`); return 1; }
  let which = id;
  if (!which) {
    // the console acts on one row: without an id, only when there is exactly one
    if (v.schedules.length !== 1) {
      io.out(`  ${ui.white(`Schedules for ${v.agent}`)}\n${scheduleRows(ui, v)}`);
      throw ctx.usage(ID_USAGE);
    }
    which = v.schedules[0].id;
  }
  const r = await pauseAgentSchedule(c, name, which, action);
  if (json(ctx, r)) return 0;
  io.out(`  ${r.changed ? ui.ok(r.message) : ui.grey(r.message)}\n`);
  return 0;
}
