// `aka <agent> memory`, `… memory accept <id>`, `… memory dismiss <id>` (§14).
import { agentMemory, memoryProposal } from '@agentkubeapp/core';
import { client, json, oneLine, plural, str, type Ctx } from './context.js';

export async function memory(ctx: Ctx): Promise<number> {
  const [agent, , action, id, ...extra] = ctx.words;
  const { ui, io } = ctx;
  if (action === 'accept' || action === 'dismiss') {
    if (!id || extra.length) throw ctx.usage(`Usage: aka <agent> memory ${action} <id>`);
    const r = await memoryProposal(client(ctx), agent, id, action);
    if (json(ctx, r)) return 0;
    io.out(`  ${ui.ok(action === 'accept' ? `Remembered. ${agent} will use it from the next conversation.` : `Dismissed ${id}.`)}\n`);
    return 0;
  }
  if (action) throw ctx.usage('Usage: aka <agent> memory [accept|dismiss <id>]');
  const m = await agentMemory(client(ctx), agent);
  if (json(ctx, m)) return 0;
  const facts = m.files ?? [];
  const proposed = m.proposed ?? [];
  io.out(`  ${ui.white('Facts')}  ${ui.grey(`(${facts.length})`)}\n`);
  if (!facts.length) io.out(`    ${ui.grey('none yet')}\n`);
  for (const f of facts) io.out(`    • ${oneLine(f.title || f.body, 100)}\n`);
  if (proposed.length) {
    io.out(`\n  ${ui.needs(`${plural(proposed.length, 'proposal')} waiting`)}\n`);
    for (const p of proposed) io.out(`    ${p.id}  "${oneLine(p.text, 80)}"${p.session ? `  ${ui.grey(`· from conversation ${str(p.session)}`)}` : ''}\n`);
    io.out(`\n  ${ui.grey(`aka ${agent} memory accept <id> · aka ${agent} memory dismiss <id>`)}\n`);
  }
  return 0;
}
