// `aka agent <name> memory`, `… memory accept|dismiss <id>`, `… memory accept|dismiss --all` (§17), and `aka memory` (Settings ›
// Memory: every agent's pending proposals and facts) with `aka memory accept|dismiss --all` (Accept all / Dismiss all).
import { usageOf } from '../commands.js';
import { form } from '../grammar.js';
import { agentMemory, decideMemoryProposals, memoryOverview, memoryProposal, words, type MemoryDecideAll } from '@agentkubeapp/core';
import { client, json, oneLine, plural, str, type Ctx } from './context.js';

/** Accept all / Dismiss all's result: the server's line, then each failed proposal with its reason. Exit 1 when one failed. */
function printAll(ctx: Ctx, r: MemoryDecideAll): number {
  const { ui, io } = ctx;
  if (json(ctx, r)) return r.failed ? 1 : 0;
  const line = r.message ?? `${r.action === 'accept' ? 'Accepted' : 'Dismissed'} ${r.done}`;
  io.out(`  ${r.done ? ui.ok(line) : r.failed ? ui.fail(line) : ui.grey(line)}\n`);
  for (const x of r.results.filter((y) => !y.ok)) io.out(`    ${ui.red(`${x.agent} ${x.id}`)} ${ui.grey(`· ${str(x.error)}`)}\n`);
  return r.failed ? 1 : 0;
}

export async function memory(ctx: Ctx): Promise<number> {
  const [agent, , action, id, ...extra] = ctx.words;
  const { ui, io } = ctx;
  if (action === 'accept' || action === 'dismiss') {
    if (ctx.flags.all) {
      if (id) throw ctx.usage(`Usage: ${form.agent('<name>', 'memory', action, '--all')}`);
      // this agent's open proposals, through the server's bulk action (each passes the gate its own route has)
      const c = client(ctx);
      const open = (await agentMemory(c, agent)).proposed ?? [];
      return printAll(ctx, await decideMemoryProposals(c, action, open.map((p) => ({ agent, id: p.id }))));
    }
    if (!id || extra.length) throw ctx.usage(`Usage: ${form.agent('<name>', 'memory', action, '<id>')}`);
    const r = await memoryProposal(client(ctx), agent, id, action);
    if (json(ctx, r)) return 0;
    io.out(`  ${ui.ok(action === 'accept' ? words('memory.remembered', 'cli', { agent }) : words('memory.dismissedId', 'cli', { id }))}\n`);
    return 0;
  }
  if (action) throw ctx.usage(usageOf('memory'));
  const m = await agentMemory(client(ctx), agent);
  if (json(ctx, m)) return 0;
  const facts = m.files ?? [];
  const proposed = m.proposed ?? [];
  io.out(`  ${ui.white(words('memory.factsTitle', 'cli'))}  ${ui.grey(`(${facts.length})`)}\n`);
  if (!facts.length) io.out(`    ${ui.grey(words('memory.noFiles', 'cli'))}\n`);
  for (const f of facts) io.out(`    • ${oneLine(f.title || f.body, 100)}\n`);
  // no proposal waiting is said in the console's words (the CLI printed nothing here)
  if (!proposed.length) io.out(`\n  ${ui.grey(words('memory.nothingProposed', 'cli'))}\n`);
  if (proposed.length) {
    io.out(`\n  ${ui.needs(words('memory.proposalsWaiting', 'cli', { proposals: plural(proposed.length, 'proposal') }))}\n`);
    for (const p of proposed) io.out(`    ${p.id}  "${oneLine(p.text, 80)}"${p.session ? `  ${ui.grey(`· from conversation ${str(p.session)}`)}` : ''}\n`);
    io.out(`\n  ${ui.grey(`${form.agent(agent, 'memory', 'accept', '<id>')} · ${form.agent(agent, 'memory', 'dismiss', '<id>')} · … --all`)}\n`);
  }
  return 0;
}

/** `aka memory` (capability 17, M1): Settings › Memory, every project's agents (no project header); `accept|dismiss --all`
 *  (M2): Accept all / Dismiss all, the server's bulk action over every open proposal the caller sees. */
export async function memoryAll(ctx: Ctx): Promise<number> {
  const [, action, ...extra] = ctx.words;
  const usage = 'Usage: aka memory [accept --all | dismiss --all]';
  if (action === 'accept' || action === 'dismiss') {
    if (!ctx.flags.all || extra.length) throw ctx.usage(`${usage} (one proposal: ${form.agent('<name>', 'memory', action, '<id>')})`);
    return printAll(ctx, await decideMemoryProposals(client(ctx), action));
  }
  if (action) throw ctx.usage(usage);
  const r = await memoryOverview(client(ctx));
  if (json(ctx, r)) return 0;
  const { ui, io } = ctx;
  // S2-28: Settings › Memory's storage badge, the server's words
  if (r.storageText) io.out(`  ${ui.grey(`Memory: ${r.storageText}`)}\n\n`);
  io.out(`  ${ui.white(words('memory.pendingProposals', 'cli'))}  ${ui.grey(`(${r.pending.length})`)}\n`);
  if (!r.pending.length) io.out(`    ${ui.grey(r.nothingWaiting ?? words('memory.nothingWaitingShort', 'cli'))}\n`);
  for (const p of r.pending) io.out(`    ${p.agent}${p.project ? ui.grey(` [${p.project}]`) : ''}  ${p.id}  "${oneLine(p.text, 80)}"  ${ui.grey(`· ${p.src}`)}\n`);
  if (r.pending.length) io.out(`    ${ui.grey(`${form.agent('<name>', 'memory', 'accept|dismiss', '<id>')} · aka memory accept|dismiss --all`)}\n`);
  for (const a of r.agents.filter((x) => (x.memory?.files ?? []).length > 0)) {
    io.out(`\n  ${ui.white(a.agent)}${a.project ? ui.grey(` [${a.project}]`) : ''}  ${ui.grey(a.factsText ?? '')}\n`);
    for (const f of a.memory!.files ?? []) io.out(`    • ${oneLine(f.title || f.body, 100)}${f.type ? ui.grey(`  ${f.type}`) : ''}${f.learned ? ui.grey(`  ${str(f.learned).slice(0, 10)}`) : ''}\n`);
  }
  return 0;
}
