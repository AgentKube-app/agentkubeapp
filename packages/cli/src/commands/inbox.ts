// The Inbox (capability 14): the console's Inbox in the terminal.
//   aka inbox [--filter all|forme|team|done] [--search <text>] [--json]   the items, as the console's Inbox lists them (its filters, search and counts)
//   aka inbox <id> [--json]                                 one item: its team, thread (as the console's) and files; marks it read, as opening it in the console does
//   aka inbox reply <id> <text>                             the team's reply to the customer (picks the item up first, as the
//                                                           console's Conversation does; the server's rule)
//   aka inbox handback <id> [note] | --step <n>              Hand back: with a private note (the Inbox page) or at a step (the
//                                                           Conversation page), one or the other, as the console offers them
//   aka inbox close <id>                                    Close (the console's Conversation › Inbox item › Close)
//   aka inbox pick <id> · aka inbox approve <id> [note] · aka inbox changes <id> [note]
// The items, the counts (the waiting number is to do only, the console's badge), the thread, the files and every refusal are
// the server's (GET /api/inbox, GET /api/inbox/:id, POST …/pick|messages|handback|decision|close). A refusal "picked by
// <Name>" reads as the console's Inbox words it: "<Name> took this over".
import { nextLine, table } from '../ui/layout.js';
import { form } from '../grammar.js';
import { usageOf } from '../commands.js';
import {
  ApiError, INBOX_FILTERS, WORDS, closeInboxItem, conversationAppOf, fromAppText, decideInboxItem, handBackInboxItem, inboxFiles, inboxHandlingText, inboxItem, inboxList, inboxPickerOf, inboxTookOverText, isInboxFilter, pickInboxItem, readInboxItem, replyInboxItem, words,
  type InboxItemDetail, type InboxItemInfo, type InboxListInfo, type InboxThreadInfo, type WordKey,
} from '@agentkubeapp/core';
import { renderMarkdown } from '../ui/index.js';
import { client, json, plural, shortWhen, str, when, type Ctx } from './context.js';

/** Who sent an item, where the agent would be: the agent, or "From: <app>" when its conversation has no agent (an AI
 *  app's work, kind 'app'), as the console's Inbox shows it. */
export function senderOf(it: { agent?: unknown; app?: unknown; kind?: unknown; source?: unknown }): string {
  const app = conversationAppOf(it);
  return app ? fromAppText(app, 'cli') : str(it.agent);
}

const USAGE = usageOf('inbox', 'inbox item', 'inbox reply', 'inbox handback', 'inbox close');
const HANDBACK_USAGE = usageOf('inbox handback');
const SUBS = new Set(['reply', 'handback', 'close']);

/** An item's state or type as the CLI prints it (the words file's CLI wording: the raw value); another value as it is. */
const said = (kind: 'state' | 'type', v: unknown): string => { const k = `inbox.${kind}.${str(v)}`; return k in WORDS ? words(k as WordKey, 'cli') : str(v); };

/** The person the Inbox is for: the signed-in email (the console's `as`). */
const asOf = (ctx: Ctx) => ctx.cfg.email ?? '';

/** Runs an action; the server's "picked by <Name>" refusal is printed in the console's words, exit 1. */
async function acting(ctx: Ctx, fn: () => Promise<number>): Promise<number> {
  try { return await fn(); } catch (e) {
    // C9 (step 2-2): a done item (handed back or closed) is told in the server's words, not as a raw "Error 409"
    if (e instanceof ApiError && e.status === 409 && /^This item is done\b/.test(e.message)) { ctx.io.err(`${ctx.ui.fail(e.message.replace(/\s*\(item is \w+\)$/, ''))}\n`); return 1; }
    const name = e instanceof ApiError ? inboxPickerOf(e.message) : null;
    if (!name) throw e;
    ctx.io.err(`${ctx.ui.fail(inboxTookOverText(name))}\n`);
    return 1;
  }
}

export async function inbox(ctx: Ctx): Promise<number> {
  const [, sub, ...rest] = ctx.words;
  // step 3B: `aka inbox files <id>`
  if (sub === 'files' && rest.length) {
    if (rest.length > 1) throw ctx.usage(usageOf('inbox files'));
    return await inboxFileList(ctx, rest[0]);
  }
  if (sub !== undefined && SUBS.has(sub)) {
    const [id, ...more] = rest;
    if (!id) throw ctx.usage(`Usage: ${sub === 'reply' ? 'aka inbox reply <id> <text>' : sub === 'handback' ? 'aka inbox handback <id> [note] | aka inbox handback <id> --step <n>' : 'aka inbox close <id>'}`);
    if (sub === 'reply') return await reply(ctx, id, more.join(' ').trim());
    if (sub === 'handback') return await handBack(ctx, id, more.join(' ').trim());
    if (more.length) throw ctx.usage('Usage: aka inbox close <id>');
    return await close(ctx, id);
  }
  if (rest.length) throw ctx.usage(USAGE);
  if (sub !== undefined) return await show(ctx, sub);
  return await list(ctx);
}

/** The list: the console's filter chips with the server's counts, then one line per item (id, state, agent, team, reason). */
async function list(ctx: Ctx): Promise<number> {
  const { ui, io, flags } = ctx;
  const filter = (flags as { filter?: string }).filter ?? 'all';
  if (!isInboxFilter(filter)) throw ctx.usage('Usage: aka inbox [--filter all|forme|team|done] [--search <text>] [--json]');
  // the console's search box (?q=, the server's rule); the counts follow it
  const search = ((flags as { search?: string }).search ?? '').trim();
  const l: InboxListInfo = await inboxList(client(ctx), asOf(ctx), filter, search || undefined);
  if (json(ctx, { items: l.items, ...(l.counts ? { counts: l.counts } : {}) })) return 0;
  if (l.counts) io.out(`${INBOX_FILTERS.map(([f, label]) => (f === filter ? ui.white(`${label} ${l.counts![f]}`) : ui.grey(`${label} ${l.counts![f]}`))).join(ui.grey(' · '))}\n\n`);
  if (!l.items.length) io.out(search && !(l.counts?.all ?? 0) ? `${ui.grey(`${words('inbox.noResults', 'cli', { q: search })}. ${words('inbox.noResultsHint', 'cli')}`)}\n` : filter === 'all' ? `${words('inbox.nothingWaiting', 'cli')}\n` : `${ui.grey(`${words('inbox.noFilterItems', 'cli', { filter: INBOX_FILTERS.find(([f]) => f === filter)![1].toLowerCase() })}.`)}\n`);
  // S2-08 (step 2-2): the console row's title (the server's), the reason on an older server
  // a table under headings; the title wraps under its column, never cut
  if (l.items.length) {
    io.out(`${table(ui, [{ head: 'ID', style: ui.white }, { head: 'STATE', style: ui.grey }, { head: 'AGENT' }, { head: 'TEAM', style: ui.grey }, { head: 'WHAT' }],
      l.items.map((it) => [str(it.id), said('state', it.state), senderOf(it), str(it.teamName ?? it.team), str(it.title ?? it.reason)])).join('\n')}\n`);
    io.out(`\n${nextLine(ui, ['Open one', 'aka inbox <id>'], [words('inbox.takeOver', 'cli'), form.inbox('pick', '<id>')], ['Approve', form.inbox('approve', '<id>')])}\n`);
  }
  return 0;
}

/** The thread as the console's Inbox shows it: newest first (the server's thread, oldest first, read backwards, as the
 *  console does; nothing re-sorted), each message as its row: who, their role, when; then the text. */
function threadLines(ctx: Ctx, t: InboxThreadInfo[]): string {
  const { ui } = ctx;
  return [...t].reverse().map((e) => {
    if (e.kind === 'line') return `  ${ui.grey(`— ${e.text}`)}${e.ts ? ` ${ui.grey(`· ${when(e.ts)}`)}` : ''}\n`;
    const role = e.role ?? (e.kind === 'customer' ? 'customer' : e.kind === 'agent' ? 'agent' : e.team || 'team');
    const files = e.files?.length ? `    ${ui.grey(`Files: ${e.files.map((f) => f.name).join(', ')}`)}\n` : '';
    // C18 (2-10): the message's Markdown drawn on a terminal (bold, lists, tables), wrapped on words; plain: as written
    const text = ui.plain ? e.text.split('\n').map((l) => `    ${l}\n`).join('') : renderMarkdown(ui, e.text, ui.columns, 4);
    return `  ${ui.white(e.who)} ${ui.grey(`· ${role}${e.ts ? ` · ${when(e.ts)}` : ''}`)}\n${text}${files}`;
  }).join('');
}

/** One item: the line the list shows, who it went to (the console's "To:" line), who has it, the thread (the server's) and
 *  the files. Opening it marks it read for this person, as the console does when it opens an unread item (same route). */
async function show(ctx: Ctx, id: string): Promise<number> {
  const { ui, io } = ctx;
  const c = client(ctx);
  const v: InboxItemDetail = await inboxItem(c, id, asOf(ctx));
  const it: InboxItemInfo = v.item;
  // the console reads an item it opens once, when it is still unread for this person; a failure is silent there too
  if (!it.read) await readInboxItem(c, id, asOf(ctx)).catch(() => undefined);
  if (json(ctx, v)) return 0;
  const me = asOf(ctx).trim().toLowerCase();
  const size = v.teamSize;
  let out = `  ${ui.white(it.id)}  ${said('state', it.state)}  ${said('type', it.type)}  ${senderOf(it)}  ${str(it.teamName ?? it.team)}\n`;
  if (it.title) out += `  ${ui.white(str(it.title))}\n`;
  out += `  ${ui.grey(`To: ${str(it.teamName || it.team)}${size ? ` (${plural(size, 'member')})` : ''}`)}\n`;
  if (it.reason) out += `  ${ui.grey(str(it.reason))}\n`;
  // S2-08 (step 2-2): the facts the conversation captured, as the console's Facts list on the item
  if (it.facts?.length) out += `  ${ui.white('Facts')}\n${it.facts.map((f) => `    ${ui.grey(`${f.name}:`)} ${f.value}\n`).join('')}`;
  if (it.status === 'picked' && it.pickedBy && it.pickedBy !== me) out += `  ${ui.amber(inboxHandlingText(it.pickedByName || it.pickedBy))}\n`;
  out += '\n';
  if (!v.session) out += `  ${ui.grey(words('inbox.noLongerKept', 'cli'))}\n`;
  else out += threadLines(ctx, v.thread ?? []);
  // a done item: the console's outcome line under the thread (the server's words; the time as the console writes it), then
  // the private note the console shows with it
  if (v.outcome) {
    const at = shortWhen(v.outcome.at);
    out += `\n  ${ui.grey(`${v.outcome.text}${at ? ` · ${at}` : ''}`)}\n`;
    if (it.note) out += `  ${ui.grey(words('inbox.privateNote', 'cli', { agent: conversationAppOf(it) ?? str(it.agent), note: it.note }))}\n`;
  }
  const files = v.files ?? [];
  if (files.length) out += `\n  ${ui.white('Files')} ${ui.grey(String(files.length))}\n${files.map((f) => `    ${f.name}${f.from ? ` ${ui.grey(`· ${f.from}`)}` : ''}\n`).join('')}`;
  io.out(out);
  return 0;
}

/** The team's reply: the item is picked up first (nothing changes when it is already yours), then the reply goes out. */
async function reply(ctx: Ctx, id: string, text: string): Promise<number> {
  if (!text) throw ctx.usage('Usage: aka inbox reply <id> <text>');
  return acting(ctx, async () => {
    const c = client(ctx);
    await pickInboxItem(c, id, asOf(ctx));
    const r = await replyInboxItem(c, id, asOf(ctx), text);
    if (json(ctx, r)) return 0;
    ctx.io.out(`Sent on ${id}.\n`);
    return 0;
  });
}

/** Hand back as the console offers it: with a private note (the Inbox page) or at a chosen step (the Conversation page),
 *  never both together. */
async function handBack(ctx: Ctx, id: string, note: string): Promise<number> {
  const raw = (ctx.flags as { step?: string }).step;
  const step = raw === undefined ? undefined : Number(raw);
  if (step !== undefined && !Number.isInteger(step)) throw ctx.usage(HANDBACK_USAGE);
  if (step !== undefined && note) throw ctx.usage(`${HANDBACK_USAGE}. The console offers a private note (Inbox) or a step (Conversation), not both`);
  return acting(ctx, async () => {
    const r = await handBackInboxItem(client(ctx), id, asOf(ctx), { ...(step !== undefined ? { step } : {}), ...(note ? { note } : {}) });
    if (json(ctx, r)) return 0;
    // C9 (step 2-2): the step by its name, and the other steps a hand back can choose (--step), as the console's step picker
    ctx.io.out(`${words('inbox.handedBack', 'cli', { id, agent: str(r.item.agent), step: str(r.session.step), stepName: r.stepName ? ` · ${r.stepName}` : '' })}\n`);
    const others = (r.steps ?? []).filter((x) => x.n !== r.session.step);
    if (step === undefined && others.length) ctx.io.out(`  ${ctx.ui.grey(`To resume at another step: aka inbox handback <id> --step <n> (${others.map((x) => `${x.n} ${x.name}`).join(' · ')})`)}\n`);
    return 0;
  });
}

async function close(ctx: Ctx, id: string): Promise<number> {
  return acting(ctx, async () => {
    const r = await closeInboxItem(client(ctx), id, asOf(ctx));
    if (json(ctx, r)) return 0;
    ctx.io.out(`${words('inbox.closed', 'cli', { id })}\n`);
    return 0;
  });
}

/** `aka inbox pick <id>`: Take over (the console's). */
export async function pick(ctx: Ctx): Promise<number> {
  const [, id] = ctx.words;
  if (!id) throw ctx.usage(usageOf('pick'));
  ctx.needSignIn();
  return acting(ctx, async () => {
    await pickInboxItem(client(ctx), id, asOf(ctx));
    ctx.io.out(`${words('inbox.pickedUp', 'cli', { id })}\n`);
    return 0;
  });
}

/** `aka inbox approve <id> [note] [--json]` · `aka inbox changes <id> [note] [--json]`: Approve / Request changes, the comment
 *  optional as in the console; --json prints the route's answer. */
export async function decide(ctx: Ctx): Promise<number> {
  const [w0, id, ...rest] = ctx.words;
  const note = rest.join(' ').trim();
  if (!id) throw ctx.usage(`Usage: aka ${w0} <id> [note] [--json]`);
  ctx.needSignIn();
  return acting(ctx, async () => {
    const r = await decideInboxItem(client(ctx), id, asOf(ctx), w0 === 'approve' ? 'approved' : 'changes', note || undefined);
    if (json(ctx, r ?? {})) return 0;
    ctx.io.out(`${words(w0 === 'approve' ? 'inbox.approved' : 'inbox.changesRequested', 'cli', { id })}\n`);
    return 0;
  });
}

/** Step 3B: `aka inbox files <id>`, the conversation's files as the console's Inbox lists them under the review files (the
 *  server's list: the conversation's, else the hand-off's, newest first). */
async function inboxFileList(ctx: Ctx, id: string): Promise<number> {
  const { ui, io } = ctx;
  const list = await inboxFiles(client(ctx), id, asOf(ctx));
  if (json(ctx, { files: list })) return 0;
  if (!list.length) { io.out(`  ${words('files.none', 'cli')}\n`); return 0; }
  io.out(`  ${ui.grey(words('inbox.files.all', 'cli'))}\n${table(ui, [{ head: 'NAME', style: ui.white }, { head: 'FROM', style: ui.grey }, { head: 'TYPE', style: ui.grey }], list.map((f) => [str(f.name), str(f.from), str(f.type)])).join('\n')}\n`);
  return 0;
}
