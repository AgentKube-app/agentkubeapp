// `aka conversations [filters]` and `aka conversation <id>` (§12). Capability 12: both read the server's answer for the
// console's Conversations screen: the list is GET /api/sessions?view=1 (both sources merged, each row as the console draws
// it, the console's filters applied on the server), and one conversation is GET /api/sessions/:id?view=1 (its status,
// source, who, the finished line, the team decisions and every file, worked out on the server as the console shows them).
import { conversation as getConversation, conversationRows, type ConversationFilters, type ConversationSummary } from '@agentkubeapp/core';
import { SYM, padEnd } from '../ui/index.js';
import { client, json, oneLine, str, when, type Ctx } from './context.js';
import { conversationFiles } from './conversation-files.js';

const USAGE = 'Usage: aka conversations [--source all|members|public|scheduled|try|test] [--agent <name>] [--channel harness|<channel>] [--environment <name>] [--status all|open|waiting|finished|failed] [--date 30d|7d|today|all] [--search <words>] [--json]';

/** The console's Date steps (last 30 days, last 7 days, today, all time) as the server's `date` values. */
const DATES: Record<string, string> = { '30d': '30', '7d': '7', today: '1', all: 'all' };
/** The console's words for each Date step (Conversations' filter: "Date · last 30 days"). */
const DATE_WORDS: Record<string, string> = { '30': 'last 30 days', '7': 'last 7 days', '1': 'today', all: 'all time' };

/** The flags as the server's filters (the console's names: src, agent, from, env, status, date, q). `schedule` is read as
 *  `scheduled`. Without `--date`: the last 30 days, the console's start (`--date all` lists everything). */
export function conversationFilters(f: { source?: string; agent?: string; channel?: string; environment?: string; status?: string; date?: string; search?: string }): ConversationFilters {
  const src = f.source === 'schedule' ? 'scheduled' : f.source;
  const date = f.date === undefined ? '30' : DATES[f.date.toLowerCase()] ?? f.date;
  return { ...(src ? { src } : {}), ...(f.agent ? { agent: f.agent } : {}), ...(f.channel ? { from: f.channel } : {}), ...(f.environment ? { env: f.environment } : {}), ...(f.status ? { status: f.status } : {}), ...(f.search ? { q: f.search } : {}), date };
}

export async function conversations(ctx: Ctx): Promise<number> {
  if (ctx.words.length > 1) throw ctx.usage(USAGE);
  if (ctx.flags.date !== undefined && !DATES[ctx.flags.date.toLowerCase()]) throw ctx.usage(`--date is 30d, 7d, today or all. ${USAGE}`);
  const r = await conversationRows(client(ctx), conversationFilters(ctx.flags));
  if (json(ctx, r)) return 0;
  const { ui, io } = ctx;
  const list: ConversationSummary[] = (r.sessions ?? []).filter((s) => !!s.row);
  // the console's Date filter, where its filter bar shows it ("Date · last 30 days"), above the rows
  io.out(`  ${ui.grey(`Date · ${DATE_WORDS[conversationFilters(ctx.flags).date ?? '30']}`)}${ctx.flags.date === undefined ? ui.grey(' (--date all for everything)') : ''}\n\n`);
  if (!list.length) {
    const any = (r.view?.total ?? 0) > 0;
    io.out(`  ${any ? 'No conversations match. Clear a filter, or widen the date range.' : `No conversations${ctx.flags.agent ? ` with ${ctx.flags.agent}` : ''} yet.`}\n`);
    return 0;
  }
  const L = r.view?.labels;
  const tag = (s: ConversationSummary) => {
    const row = s.row!;
    const src = L?.sources[row.source] ?? row.source;
    return row.channel ? `${src} · ${L?.channels[row.channel] ?? row.channel}` : src;
  };
  const status = (s: ConversationSummary) => L?.statuses[s.row!.status] ?? s.row!.status;
  const wId = Math.max(...list.map((s) => s.id.length));
  const wAgent = Math.max(...list.map((s) => s.row!.agent.length));
  const wTag = Math.max(...list.map((s) => tag(s).length));
  const wStatus = Math.max(...list.map((s) => status(s).length));
  const wWhen = Math.max(...list.map((s) => when(s.row!.created).length));
  for (const s of list) {
    const row = s.row!;
    const meta = `${tag(s).padEnd(wTag)} · ${status(s).padEnd(wStatus)} · ${when(row.created).padEnd(wWhen)} ·`;
    io.out(`  ${padEnd(ui.white(s.id), wId + 2)}${row.agent.padEnd(wAgent + 2)}${ui.grey(meta)} ${oneLine(row.title || row.first || 'No messages yet', 40)} ${ui.grey(`· ${row.who}`)}\n`);
  }
  io.out(`\n  ${ui.grey('aka conversation <id> shows one')}\n`);
  return 0;
}

export async function conversation(ctx: Ctx): Promise<number> {
  const [, id, ...extra] = ctx.words;
  // capability 13: `aka conversation <id> files [save <name> | delete-unsaved]`
  if (id && extra[0] === 'files') return conversationFiles(ctx, id, extra.slice(1));
  if (!id || extra.length) throw ctx.usage('Usage: aka conversation <id> [--json] · aka conversation <id> files [--json] · files save <name> [--path <p>] · files delete-unsaved [--yes]');
  const s = await getConversation(client(ctx), id, { view: true });
  if (json(ctx, s)) return 0;
  const { ui, io } = ctx;
  const agent = str(s.agent);
  const v = s.view;
  const meta = (v ? [v.sourceLabel, v.who, s.title, v.statusLabel] : [s.test ? 'Try' : 'Use', s.title, s.status]).filter(Boolean).join(' · ');
  io.out(`${ui.blue(SYM.agent)} ${ui.white(agent)}  ${ui.grey(`· ${meta} · ${s.id}`)}\n\n`);
  const decisions = new Map((v?.decisions ?? []).map((d) => [d.index, d]));
  (s.transcript ?? []).forEach((m, i) => {
    const d = decisions.get(i);
    // a team's decision is an event, not the person's words (the console's TeamDecision line)
    if (d) { io.out(`${ui.grey(`  ${d.approved ? SYM.ok : SYM.result} ${d.team} ${d.approved ? 'approved' : 'asked for changes'}${d.note ? ` · ${d.note}` : ''}`)}\n`); return; }
    const who = m.role === 'user' ? ui.blue(`you ${SYM.prompt}`) : m.role === 'assistant' ? ui.white(`${str(m.agent) || agent} ${SYM.prompt}`) : m.role === 'human' ? ui.white(`${str(m.name) || 'Team'} ${SYM.prompt}`) : ui.white(`${m.role} ${SYM.prompt}`);
    io.out(`${who} ${str(m.text)}\n`);
  });
  if (v?.finish.line) io.out(`${ui.grey(`  ${v.finish.line}`)}\n`);
  const files = v ? v.files.map((f) => f.name) : (s.keptFiles ?? []).map((f) => (f && typeof f === 'object' ? str((f as { name?: unknown }).name) : str(f))).filter(Boolean);
  if (files.length) io.out(`${ui.grey(`  ${SYM.result} files`)} ${files.join(', ')}\n`);
  return 0;
}
