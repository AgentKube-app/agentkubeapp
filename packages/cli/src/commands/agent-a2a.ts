// A2A (Agent2Agent 1.0) for one agent: its endpoint on or off, and its Agent Card.
//   aka agent <name> a2a on   [--json]   `a2a: true` in the agent's file, saved as Steps › Save saves it
//   aka agent <name> a2a off  [--json]   the same file without `a2a`
//   aka agent <name> a2a card [--json]   the Agent Card another organization's agent reads, and the endpoint it calls
// No route of its own: GET/PUT /api/agents/:name/steps (the console's Steps page) and GET /api/agents/:name/agent-card.json.
import { usageOf } from '../commands.js';
import { ApiError, a2aCard, setAgentA2a, words, type WordKey } from '@agentkubeapp/core';
import { client, json, type Ctx } from './context.js';
import { listed } from './agent.js';

export async function a2a(ctx: Ctx): Promise<number> {
  const [name, , sub, ...rest] = ctx.words;
  if (!name || rest.length || (sub !== 'on' && sub !== 'off' && sub !== 'card')) throw ctx.usage(usageOf('agent a2a'));
  const c = client(ctx);
  await listed(ctx, name);
  const { ui, io } = ctx;
  const say = (key: WordKey, vars: Record<string, string> = {}) => words(key, 'cli', vars);
  if (sub === 'card') {
    let card: Awaited<ReturnType<typeof a2aCard>>;
    try { card = await a2aCard(c, name); } catch (e) {
      if (e instanceof ApiError && e.status === 404) { io.err(`${ui.fail(say('a2a.isOff', { agent: name }))}\n`); return 1; }
      throw e;
    }
    if (json(ctx, card)) return 0;
    const cardUrl = card.supportedInterfaces[0]?.url.replace(/\/a2a$/, '/agent-card.json') ?? '';
    io.out(`  ${ui.white(card.name)}  ${ui.grey(`v${card.version}`)}\n`);
    if (card.description) io.out(`  ${card.description}\n`);
    io.out(`\n  ${ui.grey(say('a2a.cardLine').padEnd(10))}  ${ui.blue(cardUrl)}\n`);
    for (const i of card.supportedInterfaces) io.out(`  ${ui.grey(say('a2a.endpointLine').padEnd(10))}  ${ui.blue(i.url)}  ${ui.grey(`${i.protocolBinding} ${i.protocolVersion}`)}\n`);
    for (const s of card.skills) io.out(`  ${ui.grey('Skill'.padEnd(10))}  ${s.name}${s.tags?.length ? ui.grey(`  (${s.tags.join(', ')})`) : ''}\n`);
    io.out(`\n  ${ui.grey(say('a2a.keyNote'))}\n`);
    return 0;
  }
  const on = sub === 'on';
  const r = await setAgentA2a(c, name, on);
  if (json(ctx, { agent: name, a2a: on, ...r })) return 0;
  if (!r.changed) { io.out(`  ${ui.grey(say('a2a.already', { state: on ? 'on' : 'off', agent: name }))}\n`); return 0; }
  // as the console: errors in the file are told instead of the message
  const errors = (r.write?.diagnostics ?? []).filter((d) => d.level === 'error');
  if (errors.length) { io.out(`  ${ui.amber(errors.map((d) => d.message).join(' · '))}\n`); return 1; }
  if (!on) { io.out(`  ${ui.ok(say('a2a.offDone', { agent: name }))}\n`); return 0; }
  const card = await a2aCard(c, name).catch(() => undefined);
  const url = card?.supportedInterfaces[0]?.url.replace(/\/a2a$/, '/agent-card.json') ?? '';
  io.out(`  ${ui.ok(say('a2a.on', { agent: name, url }))}\n  ${ui.grey(say('a2a.keyNote'))}\n`);
  return 0;
}
