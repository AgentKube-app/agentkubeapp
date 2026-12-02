// `aka conversations [filters]` and `aka conversation <id>` (§12). Capability 12: both read the server's answer for the
// console's Conversations screen: the list is GET /api/sessions?view=1 (both sources merged, each row as the console draws
// it, the console's filters applied on the server), and one conversation is GET /api/sessions/:id?view=1 (its status,
// source, who, the finished line, the team decisions and every file, worked out on the server as the console shows them).
import { APP_PREVIEW_WORDS, conversation as getConversation, conversationAppPreview, conversationRows, deleteConversation, type ConversationFilters, type ConversationSummary } from '@agentkubeapp/core';
import { SYM, markdownAfter, padEnd, visibleWidth, wrapLine } from '../ui/index.js';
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
  // S2-112 (2-10): columns, two spaces apart (no " · " after padding, so "Try · CLI" reads as one column); on a terminal
  // the title takes what is left of the width (at most 40), and a row never runs past it
  const fixed = 2 + wId + 2 + wAgent + 2 + wTag + 2 + wStatus + 2 + wWhen + 2;
  for (const s of list) {
    const row = s.row!;
    const who = ` · ${row.who}`;
    const room = ui.plain ? 40 : Math.min(40, ui.columns - 1 - fixed - who.length);
    const head = (last: number) => `  ${padEnd(ui.white(s.id), wId + 2)}${row.agent.padEnd(wAgent + 2)}${ui.grey(`${tag(s).padEnd(wTag + 2)}${status(s).padEnd(wStatus + 2)}${when(row.created).padEnd(last)}`)}`;
    const text = row.title || row.first || 'No messages yet';
    // too narrow for the title on the row: the title and who on the next line, indented
    if (!ui.plain && room < 12) io.out(`${head(0)}\n    ${oneLine(text, Math.max(12, ui.columns - 5 - who.length))}${ui.grey(who)}\n`);
    else io.out(`${head(wWhen + 2)}${oneLine(text, room)}${ui.grey(who)}\n`);
  }
  io.out(`\n  ${ui.grey('aka conversation <id> shows one')}\n`);
  return 0;
}

export async function conversation(ctx: Ctx): Promise<number> {
  const [, id, ...extra] = ctx.words;
  // capability 13: `aka conversation <id> files [save <name> | delete-unsaved]`
  if (id && extra[0] === 'files') return conversationFiles(ctx, id, extra.slice(1));
  // step 2 (S2-05): `aka conversation <id> delete [--yes]`, the console's Delete conversation
  if (id && extra[0] === 'delete' && extra.length === 1) return removeConversation(ctx, id);
  // App preview: the app the conversation's agent built, at its local link
  if (id && extra[0] === 'preview' && extra.length === 1) return appPreview(ctx, id);
  if (!id || extra.length) throw ctx.usage('Usage: aka conversation <id> [--json] · aka conversation <id> delete [--yes] · aka conversation <id> preview [--open] [--json] · aka conversation <id> files [--json] · files save <name> [--path <p>] · files delete-unsaved [--yes] · files view <name> · files download [<name> | --all]');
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
    // S2-02: another member's conversation: their words under their name, not "you"
    const who = m.role === 'user' ? ui.blue(`${v && v.mine === false ? v.who : 'you'} ${SYM.prompt}`) : m.role === 'assistant' ? ui.white(`${str(m.agent) || agent} ${SYM.prompt}`) : m.role === 'human' ? ui.white(`${[str(m.name), str(m.team)].filter(Boolean).filter((x, i, a) => a.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i).join(' · ') || 'Team'} ${SYM.prompt}`) : ui.white(`${m.role} ${SYM.prompt}`);
    // C18 (2-10): an agent's or a person's Markdown drawn on a terminal, as in the chat; plain: as written
    // the person's own words: wrapped on words (S2-112), not drawn
    io.out(ui.plain ? `${who} ${str(m.text)}\n` : m.role === 'user' ? `${who} ${wrapLine(str(m.text), ui.columns, visibleWidth(who) + 1)}\n` : `${who} ${markdownAfter(ui, str(m.text), visibleWidth(who) + 1)}\n`);
  });
  if (v?.finish.line) io.out(`${ui.grey(`  ${v.finish.line}`)}\n`);
  const files = v ? v.files.map((f) => f.name) : (s.keptFiles ?? []).map((f) => (f && typeof f === 'object' ? str((f as { name?: unknown }).name) : str(f))).filter(Boolean);
  if (files.length) io.out(`${ui.grey(`  ${SYM.result} files`)} ${files.join(', ')}\n`);
  return 0;
}

/** Step 2 (S2-05): the console's Delete conversation (Context › Details): who may is the server's (the view's `delete`); a
 *  refusal is the console's faded title and nothing is sent; else its question as y/N (`--yes` skips it). */
async function removeConversation(ctx: Ctx, id: string): Promise<number> {
  const { ui, io } = ctx;
  const c = client(ctx);
  const d = (await getConversation(c, id, { view: true })).view?.delete;
  if (!d?.offered) { io.err(`${ui.fail('This server cannot delete a single conversation; update it.')}\n`); return 1; }
  if (!d.allowed) { io.err(`${ui.fail(d.title)}\n`); return 1; }
  if (!ctx.flags.yes) {
    io.out(`  ${d.question}\n`);
    const a = ((await io.ask(`  ${ui.needs('Delete?')} ${ui.grey('[y/N]')} `)) ?? '').trim().toLowerCase();
    if (a !== 'y' && a !== 'yes') { io.out(`  ${ui.grey('Not deleted.')}\n`); return 1; }
  }
  const r = await deleteConversation(c, id);
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(DELETED_CONVERSATION)}\n`);
  return 0;
}

/** App preview: the newest app preview of the conversation (the conversation answer's `appPreview`, read as the console's
 *  Viewer reads it); `--open` opens it in this machine's browser. */
async function appPreview(ctx: Ctx, id: string): Promise<number> {
  const { ui, io } = ctx;
  const s = await getConversation(client(ctx), id);
  const p = conversationAppPreview(s) ?? null;
  if (json(ctx, { preview: p })) return 0;
  if (!p) { io.out(`  ${APP_PREVIEW_WORDS.none}\n`); return 1; }
  io.out(`  ${ui.white(APP_PREVIEW_WORDS.title)}\n  ${ui.grey(APP_PREVIEW_WORDS.local.padEnd(7))}${p.localUrl}\n  ${ui.grey(APP_PREVIEW_WORDS.note)}\n`);
  if (ctx.flags.open) await io.open(p.localUrl);
  return 0;
}

/** Step 2 (S2-05): the console's words after Delete conversation (spec-cloud DELETED_CONVERSATION). */
export const DELETED_CONVERSATION = 'Deleted the conversation.';
