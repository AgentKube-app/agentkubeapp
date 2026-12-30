// `aka conversations [filters]` and `aka conversation <id>` (§12). Capability 12: both read the server's answer for the
// console's Conversations screen: the list is GET /api/sessions?view=1 (both sources merged, each row as the console draws
// it, the console's filters applied on the server), and one conversation is GET /api/sessions/:id?view=1 (its status,
// source, who, the finished line, the team decisions and every file, worked out on the server as the console shows them).
import { nextLine, table } from '../ui/layout.js';
import { APP_PREVIEW_WORDS, CONVERSATION_DATE_WORDS, DELETED_CONVERSATION as DELETED, conversationAppOf, fromAppText, conversation as getConversation, conversationAppPreview, conversationRows, deleteConversation, resetConversation, words, type ConversationFilters, type ConversationSummary } from '@agentkubeapp/core';
import { SYM, markdownAfter, padEnd, reportsTeam, teamLines, visibleWidth, wrapLine } from '../ui/index.js';
import { usageOf } from '../commands.js';
import { client, confirm, failed, json, oneLine, str, when, type Ctx } from './context.js';
import { conversationFiles } from './conversation-files.js';
import { continueLines, conversationChat } from './agent-chat.js';

const USAGE = 'Usage: aka conversations [--source all|members|public|scheduled|try|test|ai-app] [--agent <name>] [--channel harness|<channel>] [--environment <name>] [--status all|open|waiting|finished|failed] [--date 30d|7d|today|all] [--search <words>] [--json]';

/** The console's Date steps (last 30 days, last 7 days, today, all time) as the server's `date` values. */
const DATES: Record<string, string> = { '30d': '30', '7d': '7', today: '1', all: 'all' };
/** The console's words for each Date step (Conversations' filter: "Date · last 30 days"). */
const DATE_WORDS: Readonly<Record<string, string>> = CONVERSATION_DATE_WORDS;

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
    io.out(`  ${any ? `${words('conversations.noneMatch', 'cli')} ${words('conversations.noneMatchHint', 'cli')}` : `No conversations${ctx.flags.agent ? ` with ${ctx.flags.agent}` : ''} yet.`}\n`);
    return 0;
  }
  const L = r.view?.labels;
  const tag = (s: ConversationSummary) => {
    const row = s.row!;
    const src = L?.sources[row.source] ?? row.source;
    return row.channel ? `${src} · ${L?.channels[row.channel] ?? row.channel}` : src;
  };
  const status = (s: ConversationSummary) => L?.statuses[s.row!.status] ?? s.row!.status;
  // a table under headings; the title (and who) wraps under its column, never cut
  io.out(`${table(ui, [{ head: 'ID', style: ui.white }, { head: 'AGENT' }, { head: 'FROM', style: ui.grey }, { head: 'STATUS', style: ui.grey }, { head: 'STARTED', style: ui.grey }, { head: 'WHAT' }],
    list.map((s) => { const row = s.row!; return [s.id, row.app ? fromAppText(row.app, 'cli') : row.agent, tag(s), status(s), when(row.created), `${row.title || row.first || words('conversations.noMessagesYet', 'cli')} · ${row.who}`]; })).join('\n')}\n`);
  io.out(`\n${nextLine(ui, ['Open one', 'aka conversation <id>'])}\n`);
  return 0;
}

export async function conversation(ctx: Ctx): Promise<number> {
  const [, id, ...extra] = ctx.words;
  // capability 13: `aka conversation <id> files [save <name> | delete-unsaved]`
  if (id && extra[0] === 'files') return conversationFiles(ctx, id, extra.slice(1));
  // step 2 (S2-05): `aka conversation <id> delete [--yes]`, the console's Delete conversation
  if (id && extra[0] === 'delete' && extra.length === 1) return removeConversation(ctx, id);
  // step 3B: `aka conversation <id> reset [--step <n>] [--yes]`, the console's Reset
  if (id && extra[0] === 'reset' && extra.length === 1) return resetOne(ctx, id);
  // App preview: the app the conversation's agent built, at its local link
  if (id && extra[0] === 'preview' && extra.length === 1) return appPreview(ctx, id);
  // run in the chat: `aka conversation <id> turn|tool|knowledge|setup|continue`
  if (id && extra.length) { const r = await conversationChat(ctx, id, extra); if (r !== undefined) return r; }
  if (!id || extra.length) throw ctx.usage('Usage: aka conversation <id> [--json] · aka conversation <id> continue [--yes] [--json] · aka conversation <id> delete [--yes] · aka conversation <id> preview [--open] [--json] · aka conversation <id> files [--json] · files save <name> [--path <p>] · files delete-unsaved [--yes] · files view <name> · files download [<name> | --all]');
  const s = await getConversation(client(ctx), id, { view: true });
  if (json(ctx, s)) return 0;
  const { ui, io } = ctx;
  const v = s.view;
  // an AI app's conversation (no agent): "From: <app>" where the agent would be, as the console's header
  const app = v?.app ?? conversationAppOf(s);
  const agent = app ?? str(s.agent);
  const meta = (v ? [v.sourceLabel, v.who, s.title, v.statusLabel] : [s.test ? 'Try' : 'Use', s.title, s.status]).filter(Boolean).join(' · ');
  io.out(`${app ? '' : `${ui.blue(SYM.agent)} `}${ui.white(app ? fromAppText(app, 'cli') : agent)}  ${ui.grey(`· ${meta} · ${s.id}`)}\n\n`);
  const decisions = new Map((v?.decisions ?? []).map((d) => [d.index, d]));
  // a conversation that started in an app: each switch, and where a message may be missing, before the message it came before
  const chatNotes = (i: number) => { for (const t of [...(s.chat?.moves ?? []).filter((m) => m.at === i).map((m) => m.text), ...(s.chat?.gaps.includes(i) ? [words('agentChat.messageMissing', 'cli')] : [])]) io.out(`${ui.grey(`  — ${t} —`)}\n`); };
  (s.transcript ?? []).forEach((m, i) => {
    chatNotes(i);
    const d = decisions.get(i);
    // a team's decision is an event, not the person's words (the console's TeamDecision line)
    if (d) { io.out(`${ui.grey(`  ${d.approved ? SYM.ok : SYM.result} ${d.team} ${words(d.approved ? 'conversations.decision.approved' : 'conversations.decision.changes', 'cli')}${d.note ? ` · ${d.note}` : ''}`)}\n`); return; }
    // S2-02: another member's conversation: their words under their name, not "you"
    // a worker's result saved as the person's message: under the worker's name, when the server gives it
    const worker = m.role === 'user' && !!m.agent;
    const who = worker ? ui.white(`${str(m.agent)} ${SYM.prompt}`) : m.role === 'user' ? ui.blue(`${v && v.mine === false ? v.who : 'you'} ${SYM.prompt}`) : m.role === 'assistant' ? ui.white(`${str(m.agent) || agent} ${SYM.prompt}`) : m.role === 'human' ? ui.white(`${[str(m.name), str(m.team)].filter(Boolean).filter((x, i, a) => a.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i).join(' · ') || words('conversations.personNoName', 'cli')} ${SYM.prompt}`) : ui.white(`${m.role} ${SYM.prompt}`);
    // C18 (2-10): an agent's or a person's Markdown drawn on a terminal, as in the chat; plain: as written
    // the person's own words: wrapped on words (S2-112), not drawn
    io.out(ui.plain ? `${who} ${str(m.text)}\n` : m.role === 'user' && !worker ? `${who} ${wrapLine(str(m.text), ui.columns, visibleWidth(who) + 1)}\n` : `${who} ${markdownAfter(ui, str(m.text), visibleWidth(who) + 1)}\n`);
  });
  chatNotes((s.transcript ?? []).length);
  if (reportsTeam(s)) io.out(`\n${teamLines(ui, s).join('\n')}\n`);
  if (s.chat?.place.where === 'app') io.out(`\n${continueLines(s.chat, s.id).map((l) => ui.grey(`  ${l}`)).join('\n')}\n`);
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
    if (!(await confirm(ctx, 'Delete?', { no: 'Not deleted.' }))) return 1;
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
export const DELETED_CONVERSATION = DELETED;

/** Step 3B: the console's Reset (POST /api/sessions/:id/reset): the conversation starts again at --step (else 1); its
 *  messages, what it captured and its files are cleared. The console resets at a click; the CLI asks first, as its other
 *  clearing commands do (`--yes` skips it). Who may and the refusals are the server's. */
async function resetOne(ctx: Ctx, id: string): Promise<number> {
  const { ui, io } = ctx;
  const raw = ctx.flags.step;
  const step = raw === undefined ? undefined : Number(raw);
  if (step !== undefined && !(Number.isInteger(step) && step >= 1)) throw ctx.usage(usageOf('conversation reset'));
  ctx.needSignIn();
  if (!ctx.flags.yes) {
    io.out(`  ${words('conversation.reset.question', 'cli', { id, step: step ?? 1 })}\n`);
    if (!(await confirm(ctx, words('conversation.reset.ask', 'cli'), { no: words('conversation.reset.no', 'cli') }))) return 1;
  }
  let r;
  try { r = await resetConversation(client(ctx), id, { step }); } catch (e) { return failed(ctx, e); }
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(words('conversation.reset.done', 'cli', { id, step: str(r.step ?? step ?? 1) }))}\n`);
  return 0;
}
