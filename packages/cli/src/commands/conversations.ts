// `aka conversations [--agent <name>]` and `aka conversation <id>` (§11).
import { conversation as getConversation, conversations as listConversations, type ConversationSummary } from '@agentkubeapp/core';
import { SYM, padEnd } from '../ui/index.js';
import { client, json, oneLine, str, when, type Ctx } from './context.js';

/** Try (a test conversation), Use (the console), or the channel it came from. */
const kind = (s: { test?: boolean; channel?: string }) => (s.test ? 'Try' : !s.channel || s.channel === 'harness' ? 'Use' : s.channel[0].toUpperCase() + s.channel.slice(1));

export async function conversations(ctx: Ctx): Promise<number> {
  if (ctx.words.length > 1) throw ctx.usage('Usage: aka conversations [--agent <name>]');
  const r = await listConversations(client(ctx), { agent: ctx.flags.agent });
  if (json(ctx, r)) return 0;
  const { ui, io } = ctx;
  const list: ConversationSummary[] = r.sessions ?? [];
  if (!list.length) { io.out(`  No conversations${ctx.flags.agent ? ` with ${ctx.flags.agent}` : ''} yet.\n`); return 0; }
  const wId = Math.max(...list.map((s) => s.id.length));
  const wAgent = Math.max(...list.map((s) => str(s.agent).length));
  const wKind = Math.max(...list.map((s) => kind(s).length));
  const wWhen = Math.max(...list.map((s) => when(s.updated ?? s.created).length));
  for (const s of list) {
    const meta = `${kind(s).padEnd(wKind)} · ${when(s.updated ?? s.created).padEnd(wWhen)} ·`;
    io.out(`  ${padEnd(ui.white(s.id), wId + 2)}${str(s.agent).padEnd(wAgent + 2)}${ui.grey(meta)} ${oneLine(s.preview ?? s.title, 40)}\n`);
  }
  io.out(`\n  ${ui.grey('aka conversation <id> shows one')}\n`);
  return 0;
}

export async function conversation(ctx: Ctx): Promise<number> {
  const [, id, ...extra] = ctx.words;
  if (!id || extra.length) throw ctx.usage('Usage: aka conversation <id>');
  const s = await getConversation(client(ctx), id);
  if (json(ctx, s)) return 0;
  const { ui, io } = ctx;
  const agent = str(s.agent);
  const meta = [kind(s), s.title, s.status].filter(Boolean).join(' · ');
  io.out(`${ui.blue(SYM.agent)} ${ui.white(agent)}  ${ui.grey(`· ${meta} · ${s.id}`)}\n\n`);
  for (const m of s.transcript ?? []) {
    const who = m.role === 'user' ? ui.blue(`you ${SYM.prompt}`) : m.role === 'assistant' ? ui.white(`${str(m.agent) || agent} ${SYM.prompt}`) : ui.white(`${m.role} ${SYM.prompt}`);
    io.out(`${who} ${str(m.text)}\n`);
  }
  const files = (s.keptFiles ?? []).map((f) => (f && typeof f === 'object' ? str((f as { name?: unknown }).name) : str(f))).filter(Boolean);
  if (files.length) io.out(`${ui.grey(`  ${SYM.result} files`)} ${files.join(', ')}\n`);
  return 0;
}
