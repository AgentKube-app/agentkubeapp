// Run in the chat: `aka agent <name> chat-setup` starts a conversation whose model is the caller's own (no model call on
// AgentKube.app) and prints the agent's setup; `aka conversation <id> turn|tool|knowledge|setup|continue` save a turn, run one of
// the agent's tools, search its knowledge, print the setup again with the saved conversation, and continue it here. The same core calls as the SDK and the MCP tools.
import { agentChatSetup, agentChatWaitingText, continueChatHere, continueChatText, conversation as getConversation, runAgentChatTool, saveChatTurn, searchAgentChatKnowledge, startAgentChat, words, type AgentChatHistory, type AgentChatNotStarted, type AgentChatSetup, type AgentChatView } from '@agentkubeapp/core';
import { usageOf } from '../commands.js';
import { reportsTeam, teamLines } from '../ui/index.js';
import { ago, client, confirm, failed, fields, json, oneLine, str, type Ctx } from './context.js';

function printSetup(ctx: Ctx, s: AgentChatSetup): void {
  const { io, ui } = ctx;
  io.out(`  ${ui.grey(s.note)}\n\n`);
  io.out(`  ${ui.white(s.agent.title)} (${s.agent.name}, ${s.agent.type})\n`);
  if (s.setup.tools.length) io.out(`\n  Tools\n${s.setup.tools.map((t) => `    ${t.name}${t.description ? `: ${t.description}` : ''}`).join('\n')}\n`);
  if (s.setup.skills.length) io.out(`\n  Skills\n${s.setup.skills.map((k) => `    ${k.name}`).join('\n')}\n`);
  if (s.setup.knowledge.length) io.out(`\n  Knowledge\n${s.setup.knowledge.map((k) => `    ${k.name}${k.description ? `: ${k.description}` : ''}`).join('\n')}\n`);
  io.out(`\n  Steps\n${s.setup.steps.split('\n').map((l) => `    ${l}`).join('\n')}\n`);
  // the tool results decided since the last saved turn (run on AgentKube.app after an approval, or changes asked)
  if (s.pending?.length) io.out(`\n  ${words('agentChat.pending', 'cli')}\n${s.pending.map((p) => `    ${p.review ? `review by ${p.review}` : p.tool} (${p.state === 'running' ? words('agentChat.stillRunning', 'cli') : p.state})${p.state === 'running' ? '' : p.state === 'changes' || p.state === 'approved' ? (p.note ? `: ${p.note}` : '') : `\n      ${(p.output ?? '').replace(/\n/g, '\n      ')}`}`).join('\n')}\n`);
  // a manager: its run rows and agent reviews (each agent played in a linked chat); the chats linked so far
  const team = s.team;
  if (team && (team.runs.length || team.reviews.length)) {
    io.out(`\n  ${words('agentChat.team', 'cli')}\n`);
    for (const r of team.runs) io.out(`    step ${r.step}: ${r.each ? `${r.agents[0]} for each ${r.each.list}${r.each.max ? ` (max ${r.each.max})` : ''}` : r.agents.join(', ')} ${r.order === 'together' ? 'together' : 'in order'} -> step ${r.then}${r.onFailure === 'wait' ? ', on failure: wait' : ''}\n`);
    for (const r of team.reviews) io.out(`    step ${r.step}: reviewed by agent ${r.agent} (max ${r.maxRounds} rounds)\n`);
  }
  if (reportsTeam(s)) io.out(`\n${teamLines(ui, s).join('\n')}\n`);
  else if (s.linked?.length) io.out(`\n  ${words('agentChat.linked', 'cli')}\n${s.linked.map((l) => `    ${l.conversation} ${l.agent} (${l.decision ? `${l.decision.decision}${l.decision.note ? `: ${l.decision.note}` : ''}` : l.status})`).join('\n')}\n`);
  if (s.memory?.entries) io.out(`\n${s.memory.entries.split('\n').map((l) => `    ${l}`).join('\n')}\n`);
  if (s.memory?.propose) io.out(`\n${s.memory.propose.split('\n').map((l) => `    ${l}`).join('\n')}\n    ${words('agentChat.memoryIn', 'cli')}\n`);
  if (s.history) printHistory(ctx, s.history);
  if (s.position) io.out(`\n  ${ui.grey('position')}  ${s.position}\n`);
}

/** The saved conversation, in order, as the reload gives it. */
function printHistory({ io, ui }: Ctx, h: AgentChatHistory): void {
  if (!h.entries.length) return;
  io.out(`\n  ${words('agentChat.history', 'cli')}\n${h.more ? `    ${ui.grey(h.more)}\n` : ''}`);
  const under = (t: string) => t.replace(/\n/g, '\n      ');
  for (const e of h.entries) {
    if (e.type === 'message') io.out(`    ${ui.white(e.name)} ${ui.grey(`· ${e.where}`)}\n      ${under(e.text)}${e.files?.length ? `\n      ${ui.grey(`files: ${e.files.join(', ')}`)}` : ''}\n`);
    else if (e.type === 'tool') io.out(`    ${ui.grey(`${e.tool} ${e.ok ? 'returned' : 'failed'}:`)}\n      ${under(e.output)}\n`);
    else io.out(`    ${ui.grey(`— ${e.text} —`)}\n`);
  }
}

/** The two ways to continue a conversation that started in an app, as the console offers them. */
export function continueLines(v: AgentChatView, id: string): string[] {
  const { app, here } = v.choices;
  return [
    words('agentChat.continueAsk', 'cli', { app: v.startedIn }),
    `  ${app.name}: ${words('agentChat.continueInHow', 'cli', { app: app.name })} ${continueChatText(id)}`,
    `  ${words('agentChat.here', 'cli')}: ${here.allowed ? `aka conversation ${id} continue` : here.reason ?? ''}`,
    `${words('agentChat.whoPays', 'cli', { app: app.name, account: app.account })} ${words('agentChat.anyApp', 'cli')}`,
  ];
}

/** `aka conversation <id> continue [--yes] [--json]`: the two choices, then (asked, or --yes) here: the organization's
 *  model answers in the same conversation, and the chat opens in it. Already here: the chat opens. */
async function continueHere(ctx: Ctx, id: string): Promise<number> {
  const { io, ui } = ctx;
  const c = client(ctx);
  const s = await getConversation(c, id, { view: true });
  let v = s.chat;
  if (!v) { io.err(`${ui.fail(words('agentChat.notFromApp', 'cli'))}\n`); return 1; }
  if (v.place.where === 'app') {
    if (ctx.flags.json && !ctx.flags.yes) { json(ctx, v); return 0; }
    if (!ctx.flags.json) io.out(`${continueLines(v, id).map((l) => `  ${l}`).join('\n')}\n\n`);
    const { app, here } = v.choices;
    if (!here.allowed) { if (ctx.flags.json) json(ctx, v); return 1; }
    if (!ctx.flags.yes) {
      io.out(`  ${words('agentChat.continueHereHow', 'cli', { model: here.model ?? '', account: app.account })}\n`);
      if (!(await confirm(ctx, `${words('agentChat.continueHere', 'cli')}?`, { no: words('agentChat.notContinued', 'cli') }))) return 1;
    }
    let r;
    try { r = await continueChatHere(c, id); } catch (e) { return failed(ctx, e); }
    if (json(ctx, r)) return 0;
    v = r.chat ?? v;
    io.out(`  ${ui.ok(words('agentChat.continuedHereDone', 'cli', { id }))}\n\n`);
  } else if (json(ctx, v)) return 0;
  const { chatScreen } = await import('../chat/chat.js');
  return chatScreen(ctx.sdk(), str(s.agent), ui, io, id);
}

/** The open chat a start named instead of creating one, and the next command, each on a line of its own. */
function printOpenChat({ io, ui, flags }: Ctx, name: string, { open, lead }: AgentChatNotStarted): void {
  // another app's words: one line, no control characters
  const said = (v: unknown) => oneLine(str(v).replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, ' '));
  const next = (label: string, command: string) => io.out(`\n  ${label}\n  ${ui.blue(`${command}${flags.project ? ` --project ${flags.project}` : ''}`)}\n`);
  const chat = open ?? lead;
  if (chat) {
    const id = said(chat.conversation);
    io.out(`  ${lead && !open ? words('openChat.cli.foundLead', 'cli', { agent: name, lead: said(lead.agent) }) : words('openChat.cli.found', 'cli', { agent: name })}\n\n`);
    io.out(fields(ui, [
      [words('openChat.cli.conversation', 'cli'), id], [words('openChat.cli.app', 'cli'), said(chat.app)], [words('openChat.cli.updated', 'cli'), ago(chat.updated)],
      ...(open?.last ? [[words('openChat.cli.last', 'cli'), said(open.last)] as [string, string]] : []),
    ]));
    if (open) next(words('openChat.cli.continue', 'cli'), `aka conversation ${id} setup`);
    else next(words('openChat.cli.lead', 'cli', { agent: name }), `aka agent ${name} chat-setup --parent ${id}`);
  }
  next(words('openChat.cli.another', 'cli'), `aka agent ${name} chat-setup --new`);
}

/** `aka agent <name> chat-setup [--parent <id>] [--new] [--json]`. Exit 1 when a chat is open and nothing was started. */
export async function chatSetup(ctx: Ctx): Promise<number> {
  const [name, , ...extra] = ctx.words;
  const parent = ctx.flags.parent;
  if (!name || extra.length || (parent !== undefined && !parent.trim())) throw ctx.usage(usageOf('agent chat-setup'));
  const r = await startAgentChat(client(ctx), name, parent ? { parent } : ctx.flags.new ? {} : { ifOpen: 'ask' });
  if ('created' in r) { if (!json(ctx, r)) printOpenChat(ctx, name, r); return 1; }
  if (json(ctx, r)) return 0;
  ctx.io.out(`  ${parent ? words('agentChat.linkedStarted', 'cli', { id: r.conversation, agent: r.agent.name, parent }) : words('agentChat.started', 'cli', { id: r.conversation, agent: r.agent.name })}\n\n`);
  printSetup(ctx, r);
  return 0;
}

/** `aka conversation <id> turn|tool|knowledge|setup …`; undefined: not one of these. */
/** `--step <n>`: the step of the agent your model is on. */
function stepOf(ctx: Ctx, command: string): { step?: number } {
  const v = ctx.flags.step;
  if (v === undefined) return {};
  if (!/^[1-9]\d*$/.test(v)) throw ctx.usage(`--step is the number of the step you are on. ${usageOf(command)}`);
  return { step: Number(v) };
}
export async function conversationChat(ctx: Ctx, id: string, extra: string[]): Promise<number | undefined> {
  const [what, ...rest] = extra;
  const c = () => client(ctx);
  if (what === 'continue' && !rest.length) return continueHere(ctx, id);
  if (what === 'setup' && !rest.length) {
    const r = await agentChatSetup(c(), id);
    if (!json(ctx, r)) printSetup(ctx, r);
    return 0;
  }
  if (what === 'turn') {
    const role = ctx.flags.role;
    if ((role !== 'user' && role !== 'assistant') || rest.length !== 1 || !rest[0].trim()) throw ctx.usage(usageOf('conversation turn'));
    // a linked chat's result (--from), or its reviewer's decision (--decision with --by-agent): the contract's shape
    const { from, failed, decision, note } = ctx.flags; const byAgent = ctx.flags['by-agent'];
    if (decision !== undefined && decision !== 'approved' && decision !== 'changes') throw ctx.usage(`--decision is approved or changes. ${usageOf('conversation turn')}`);
    if ((decision || byAgent || failed) && !from) throw ctx.usage(`--decision, --by-agent and --failed need --from <linked id>. ${usageOf('conversation turn')}`);
    if (!!decision !== !!byAgent || (decision && failed) || (note !== undefined && !decision)) throw ctx.usage(usageOf('conversation turn'));
    const { message, position } = ctx.flags;
    if (message !== undefined && (role !== 'assistant' || from || !message.trim())) throw ctx.usage(`--message is the person's message an answer (--role assistant) is to. ${usageOf('conversation turn')}`);
    const r = await saveChatTurn(c(), id, role, rest[0], {
      ...(message ? { message } : {}), ...(position ? { position } : {}), ...stepOf(ctx, 'conversation turn'),
      ...(from ? { from } : {}), ...(failed ? { failed: true } : {}),
      ...(decision && byAgent ? { decision: { decision, ...(note ? { note } : {}), by: { agent: byAgent } } } : {}),
    });
    if (json(ctx, r)) return 0;
    if (r.waiting) { ctx.io.out(`  ${words('agentChat.reviewWaiting', 'cli', { title: r.waiting.title, id })}\n`); return 0; }
    if (r.review && byAgent) { ctx.io.out(`  ${words('agentChat.reviewSaved', 'cli', { agent: byAgent, decision: r.review.decision, round: String(r.review.round), max: String(r.review.maxRounds) })}\n`); return 0; }
    ctx.io.out(`  ${words('agentChat.turnSaved', 'cli')}\n`);
    for (const fact of r.proposed ?? []) ctx.io.out(`  ${words('agentChat.memoryProposed', 'cli', { fact })}\n`);
    if (r.unsaved) ctx.io.err(`  ${ctx.ui.grey(words('agentChat.unsaved', 'cli'))}\n`);
    return 0;
  }
  if (what === 'tool') {
    if (rest.length !== 1) throw ctx.usage(usageOf('conversation tool'));
    let args: unknown = {};
    if (ctx.flags.args !== undefined) { try { args = JSON.parse(ctx.flags.args); } catch { throw ctx.usage(`--args is a JSON object. ${usageOf('conversation tool')}`); } }
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw ctx.usage(`--args is a JSON object. ${usageOf('conversation tool')}`);
    const mb = ctx.flags['max-file-mb'];
    if (mb !== undefined && !/^[1-9]\d*$/.test(mb)) throw ctx.usage(`--max-file-mb is a whole number of MB. ${usageOf('conversation tool')}`);
    const r = await runAgentChatTool(c(), id, rest[0], args as Record<string, unknown>, { ...(mb !== undefined ? { maxFileMb: Number(mb) } : {}), ...(ctx.flags.message ? { message: ctx.flags.message } : {}), ...(ctx.flags.position ? { position: ctx.flags.position } : {}), ...stepOf(ctx, 'conversation tool') });
    if (json(ctx, r)) return 0;
    if ('waiting' in r) { ctx.io.out(`  ${agentChatWaitingText(r.waiting, id, 'cli')}\n`); return 0; }
    if ('running' in r) { ctx.io.out(`  ${r.running.tool}: ${words('agentChat.stillRunning', 'cli')}\n`); return 0; }
    ctx.io.out(`${r.output}\n`);
    // on stderr: the output stays the tool's own
    if (r.unsaved) ctx.io.err(`  ${ctx.ui.grey(words('agentChat.unsaved', 'cli'))}\n`);
    return r.ok ? 0 : 1;
  }
  if (what === 'knowledge') {
    if (rest.length !== 1 || !rest[0].trim()) throw ctx.usage(usageOf('conversation knowledge'));
    const top = ctx.flags.top !== undefined ? Number(ctx.flags.top) : undefined;
    if (top !== undefined && (!Number.isInteger(top) || top < 1 || top > 20)) throw ctx.usage(`--top is a number from 1 to 20. ${usageOf('conversation knowledge')}`);
    const r = await searchAgentChatKnowledge(c(), id, rest[0], top);
    if (json(ctx, r)) return 0;
    if (!r.hits.length) { ctx.io.out(`  ${words('agentChat.noHits', 'cli')}\n`); return 0; }
    ctx.io.out(`${r.hits.map((h) => `  ${ctx.ui.grey(`${h.source} · ${h.score.toFixed(2)}`)}\n  ${h.text.replace(/\n/g, '\n  ')}`).join('\n\n')}\n`);
    return 0;
  }
  return undefined;
}
