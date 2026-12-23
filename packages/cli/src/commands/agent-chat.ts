// Run in the chat: `aka agent <name> chat-setup` starts a conversation whose model is the caller's own (no model call on
// AgentKube.app) and prints the agent's setup; `aka conversation <id> turn|tool|knowledge|setup` save a turn, run one of
// the agent's tools, search its knowledge and print the setup again. The same core calls as the SDK and the MCP tools.
import { agentChatSetup, runAgentChatTool, saveChatTurn, searchAgentChatKnowledge, startAgentChat, words, type AgentChatSetup } from '@agentkubeapp/core';
import { usageOf } from '../commands.js';
import { client, json, type Ctx } from './context.js';

function printSetup(ctx: Ctx, s: AgentChatSetup): void {
  const { io, ui } = ctx;
  io.out(`  ${ui.grey(s.note)}\n\n`);
  io.out(`  ${ui.white(s.agent.title)} (${s.agent.name}, ${s.agent.type})\n`);
  if (s.setup.tools.length) io.out(`\n  Tools\n${s.setup.tools.map((t) => `    ${t.name}${t.description ? `: ${t.description}` : ''}`).join('\n')}\n`);
  if (s.setup.skills.length) io.out(`\n  Skills\n${s.setup.skills.map((k) => `    ${k.name}`).join('\n')}\n`);
  if (s.setup.knowledge.length) io.out(`\n  Knowledge\n${s.setup.knowledge.map((k) => `    ${k.name}${k.description ? `: ${k.description}` : ''}`).join('\n')}\n`);
  io.out(`\n  Steps\n${s.setup.steps.split('\n').map((l) => `    ${l}`).join('\n')}\n`);
  // the tool results decided since the last saved turn (run on AgentKube.app after an approval, or changes asked)
  if (s.pending?.length) io.out(`\n  ${words('agentChat.pending', 'cli')}\n${s.pending.map((p) => `    ${p.review ? `review by ${p.review}` : p.tool} (${p.state})${p.state === 'changes' || p.state === 'approved' ? (p.note ? `: ${p.note}` : '') : `\n      ${(p.output ?? '').replace(/\n/g, '\n      ')}`}`).join('\n')}\n`);
  // a manager: its run rows and agent reviews (each agent played in a linked chat); the chats linked so far
  const team = s.team;
  if (team && (team.runs.length || team.reviews.length)) {
    io.out(`\n  ${words('agentChat.team', 'cli')}\n`);
    for (const r of team.runs) io.out(`    step ${r.step}: ${r.each ? `${r.agents[0]} for each ${r.each.list}${r.each.max ? ` (max ${r.each.max})` : ''}` : r.agents.join(', ')} ${r.order === 'together' ? 'together' : 'in order'} -> step ${r.then}${r.onFailure === 'wait' ? ', on failure: wait' : ''}\n`);
    for (const r of team.reviews) io.out(`    step ${r.step}: reviewed by agent ${r.agent} (max ${r.maxRounds} rounds)\n`);
  }
  if (s.linked?.length) io.out(`\n  ${words('agentChat.linked', 'cli')}\n${s.linked.map((l) => `    ${l.conversation} ${l.agent} (${l.decision ? `${l.decision.decision}${l.decision.note ? `: ${l.decision.note}` : ''}` : l.status})`).join('\n')}\n`);
}

/** `aka agent <name> chat-setup [--parent <id>] [--json]`. */
export async function chatSetup(ctx: Ctx): Promise<number> {
  const [name, , ...extra] = ctx.words;
  const parent = ctx.flags.parent;
  if (!name || extra.length || (parent !== undefined && !parent.trim())) throw ctx.usage(usageOf('agent chat-setup'));
  const r = await startAgentChat(client(ctx), name, parent ? { parent } : {});
  if (json(ctx, r)) return 0;
  ctx.io.out(`  ${parent ? words('agentChat.linkedStarted', 'cli', { id: r.conversation, agent: r.agent.name, parent }) : words('agentChat.started', 'cli', { id: r.conversation, agent: r.agent.name })}\n\n`);
  printSetup(ctx, r);
  return 0;
}

/** `aka conversation <id> turn|tool|knowledge|setup …`; undefined: not one of these. */
export async function conversationChat(ctx: Ctx, id: string, extra: string[]): Promise<number | undefined> {
  const [what, ...rest] = extra;
  const c = () => client(ctx);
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
    const r = await saveChatTurn(c(), id, role, rest[0], {
      ...(from ? { from } : {}), ...(failed ? { failed: true } : {}),
      ...(decision && byAgent ? { decision: { decision, ...(note ? { note } : {}), by: { agent: byAgent } } } : {}),
    });
    if (json(ctx, r)) return 0;
    if (r.waiting) { ctx.io.out(`  ${words('agentChat.reviewWaiting', 'cli', { title: r.waiting.title, id })}\n`); return 0; }
    if (r.review && byAgent) { ctx.io.out(`  ${words('agentChat.reviewSaved', 'cli', { agent: byAgent, decision: r.review.decision, round: String(r.review.round), max: String(r.review.maxRounds) })}\n`); return 0; }
    ctx.io.out(`  ${words('agentChat.turnSaved', 'cli')}\n`);
    return 0;
  }
  if (what === 'tool') {
    if (rest.length !== 1) throw ctx.usage(usageOf('conversation tool'));
    let args: unknown = {};
    if (ctx.flags.args !== undefined) { try { args = JSON.parse(ctx.flags.args); } catch { throw ctx.usage(`--args is a JSON object. ${usageOf('conversation tool')}`); } }
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw ctx.usage(`--args is a JSON object. ${usageOf('conversation tool')}`);
    const r = await runAgentChatTool(c(), id, rest[0], args as Record<string, unknown>);
    if (json(ctx, r)) return 0;
    if ('waiting' in r) { ctx.io.out(`  ${words('agentChat.waiting', 'cli', { title: r.waiting.title, id })}\n`); return 0; }
    ctx.io.out(`${r.output}\n`);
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
