// An agent's configuration (capability 9, AgentConfig): the console's Agent › Steps and Agent › Knowledge.
//   aka agent <name> steps [--json]                                 the Steps page: every card, its routing lines, Guardrails
//   aka agent <name> steps set --file <agent.md|steps.json> [--yes] Steps › Save, with a whole edited file (asks first)
//   aka agent <name> knowledge [--json]                             the Knowledge page's sources card
//   aka agent <name> knowledge attach <source>                      Knowledge › Attach (asks nothing, as the console)
//   aka agent <name> knowledge detach <source>                      Knowledge › Detach (asks nothing, as the console)
// `steps set` rather than `steps edit`: the console edits steps in its own editor (cards, pickers, drag to reorder), which a
// terminal command cannot copy without inventing a new editor; the console's Save is "write this edited file", which a file
// does 1:1 (`aka agent <name> steps --json` prints it to edit). The view, the serializing, "at least one step", who may, the
// commit messages and every refusal are the server's (GET/PUT /api/agents/:name/steps, …/knowledge, …/attach|detach).
import { heading } from '../ui/layout.js';
import { usageOf } from '../commands.js';
import { form } from '../grammar.js';
import { readFileSync } from 'node:fs';
import { agentKnowledge, agentSteps, attachAgentKnowledge, detachAgentKnowledge, saveAgentSteps, type AgentConfigWrite, type StepCard } from '@agentkubeapp/core';
import { client, json, type Ctx } from './context.js';
import { listed } from './agent.js';
import { agentKnowledgeTest } from './knowledge.js';

const STEPS_USAGE = usageOf('steps', 'steps set');
const SET_USAGE = usageOf('steps set');
const KNOWLEDGE_USAGE = usageOf('agent knowledge', 'agent knowledge attach', 'agent knowledge detach', 'agent knowledge test');
const VIA: Record<string, string> = { chat: 'Chat', email: 'Email', sms: 'SMS', voice: 'Voice' };

/** One card as the console draws it open: number, name, mode; its text; chips; the hand-off lines; if / else lines. */
/** One step in full, as the console's card: what it says, captures, routing, hand-off. Shared by `steps` and `show`. */
export function card(ctx: Ctx, s: StepCard, team: { team: string | null; via: string[] } | undefined, instructions?: string): string {
  const { ui } = ctx;
  let out = `  ${ui.blue(String(s.n))}  ${ui.white(s.name)}  ${ui.grey([s.mode, instructions ? `instructions ${instructions}` : ''].filter(Boolean).join(' · '))}\n`;
  for (const l of s.text.split('\n')) if (l.trim()) out += `     ${l}\n`;
  if (s.meta.length) out += `     ${s.meta.map((m) => `${ui.grey(m.k)} ${m.v}`).join(ui.grey(' · '))}\n`;
  for (const l of s.lines) {
    out += `     ${ui.blue(`${l.k}:`)} ${l.target} ${ui.grey(`· ${l.ch}`)}\n`;
    for (const b of l.branches) out += `       ${ui.grey('↳')} ${b.cond} ${ui.grey('→')} ${b.to}\n`;
  }
  if (s.teamHandoff.length) {
    const via = (team?.via ?? []).map((v) => VIA[v] ?? v).join(', ');
    out += `     ${ui.blue('handoff:')} ${team?.team || 'none'}${via ? ` ${ui.grey(`· ${via}`)}` : ''}\n`;
    for (const c of s.teamHandoff) out += `       ${ui.grey('↳')} ${c} ${ui.grey('→')} handoff\n`;
  }
  for (const b of s.branches) out += `     ${b.else ? ui.grey('else') : `${ui.grey('if')} ${b.cond}`} ${ui.grey('→')} ${b.to}\n`;
  return out;
}

/** The answer's diagnostics, as the console's notice lists them ("line 2: …"). */
function diagnostics(ctx: Ctx, w: { diagnostics: AgentConfigWrite['diagnostics'] }): string {
  return w.diagnostics.map((d) => `  ${(d.level === 'error' ? ctx.ui.fail : ctx.ui.amber)(`${d.line !== undefined ? `line ${d.line}: ` : ''}${d.message}`)}\n`).join('');
}

export async function steps(ctx: Ctx): Promise<number> {
  const [name, , sub, ...rest] = ctx.words;
  if (sub === 'set') return await setSteps(ctx, name, rest);
  if (sub !== undefined) throw ctx.usage(STEPS_USAGE);
  const c = client(ctx);
  await listed(ctx, name);
  const v = await agentSteps(c, name);
  if (json(ctx, v)) return 0;
  const { ui, io } = ctx;
  io.out(`  ${ui.white(`${v.agent} · Steps`)} ${ui.grey(`· edits write to ${v.path}`)}\n\n`);
  if (!v.file) {
    io.out(`  ${ui.fail(v.notice ?? '')}\n`);
    if (v.diagnostics.length) io.out(diagnostics(ctx, v));
    return 1;
  }
  io.out(`${heading(ui, 'Steps')}\n`);
  io.out(v.steps.map((s) => card(ctx, s, v.handoff)).join('\n'));
  io.out(`\n${heading(ui, 'Guardrails')}\n`);
  if (!v.guardrails.length) io.out(`  ${ui.grey('No guardrails yet.')}\n`);
  for (const g of v.guardrails) io.out(`  ${ui.blue('•')} ${g}\n`);
  if (v.diagnostics.length) io.out(`\n${diagnostics(ctx, v)}`);
  if (v.save.allowed) io.out(`\n  ${ui.grey('Change them:')} ${ui.blue(`${form.agent(v.agent, 'steps', '--json')} > steps.json`)}${ui.grey(', edit, then')} ${ui.blue(form.agent(v.agent, 'steps', 'set', '--file', 'steps.json'))}\n`);
  return 0;
}

/** Steps › Save with a whole file: an agent file (`.md`, parsed by the server) or the `file` of `aka agent <name> steps --json`
 *  (or that file alone). Asks first unless --yes. */
async function setSteps(ctx: Ctx, name: string, args: string[]): Promise<number> {
  const file = ctx.flags.file;
  if (args.length || !file) throw ctx.usage(SET_USAGE);
  let text: string;
  try { text = readFileSync(file, 'utf8'); } catch { throw ctx.usage(`Cannot read ${file}`); }
  let body: { file: Record<string, unknown> } | { markdown: string };
  if (/\.json$/i.test(file)) {
    let j: unknown;
    try { j = JSON.parse(text); } catch { throw ctx.usage(`${file} is not JSON. ${SET_USAGE}`); }
    const o = j as Record<string, unknown>;
    body = { file: (o && typeof o.file === 'object' && o.file !== null ? o.file : o) as Record<string, unknown> };
  } else body = { markdown: text };
  const c = client(ctx);
  await listed(ctx, name);
  const { ui, io } = ctx;
  const v = await agentSteps(c, name);
  // who may not: the console's faded Save title, nothing sent
  if (!v.save.allowed) { io.err(`${ui.fail(v.save.title)}\n`); return 1; }
  if (!ctx.flags.yes) {
    const a = ((await io.ask(`  ${ui.needs(`Save the steps of ${name} (${v.path}) from ${file}?`)} ${ui.grey('[y/N]')} `)) ?? '').trim().toLowerCase();
    if (a !== 'y' && a !== 'yes') { io.out(`  ${ui.grey('Not saved.')}\n`); return 1; }
  }
  const w = await saveAgentSteps(c, name, body);
  if (json(ctx, w)) return 0;
  io.out(`  ${ui.ok(`Saved ${ui.white(w.path)}`)}\n${diagnostics(ctx, w)}`);
  return 0;
}

export async function knowledge(ctx: Ctx): Promise<number> {
  const [name, , sub, ...rest] = ctx.words;
  if (sub === 'attach' || sub === 'detach') return await attachDetach(ctx, name, sub, rest);
  if (sub === 'test') {
    // 2-10: Agent › Knowledge › Test a question, over this agent's sources (those that exist), as the console asks it
    const query = rest.join(' ').trim();
    if (!query) throw ctx.usage(usageOf('agent knowledge test'));
    await listed(ctx, name);
    const v = await agentKnowledge(client(ctx), name);
    return await agentKnowledgeTest(ctx, query, v.sources.filter((r) => !r.missing).map((r) => r.id));
  }
  if (sub !== undefined) throw ctx.usage(KNOWLEDGE_USAGE);
  const c = client(ctx);
  await listed(ctx, name);
  const v = await agentKnowledge(c, name);
  if (json(ctx, v)) return 0;
  const { ui, io } = ctx;
  io.out(`  ${ui.white(`Sources for ${v.agent}`)}\n`);
  if (v.notice) io.out(`  ${ui.fail(v.notice)}\n`);
  if (v.error) io.out(`  ${ui.amber(v.error)}\n`);
  if (v.empty) io.out(`  ${ui.grey(v.empty)}\n`);
  const wName = Math.max(0, ...[...v.sources, ...v.available].map((r) => [...r.name].length));
  for (const r of v.sources) io.out(`  ${ui.white(r.name.padEnd(wName))}  ${ui.grey(r.sub)}  ${r.scope ?? ''}  ${ui.grey(r.chunks)}  ${ui.grey(`(${r.where ?? ''}${r.name !== r.id ? ` · ${r.id}` : ''})`)}\n`);
  if (v.available.length) {
    io.out(`\n  ${ui.white('Available in this workspace')}\n`);
    for (const r of v.available) io.out(`  ${ui.white(r.name.padEnd(wName))}  ${ui.grey(r.sub)}  ${ui.grey(r.chunks)}  ${ui.grey(`(${r.id})`)}\n`);
  }
  const hints = [
    v.attach.allowed && v.available.length ? `${ui.grey('Attach:')} ${ui.blue(form.agent(v.agent, 'knowledge', 'attach', '<source>'))}` : '',
    v.detach.allowed && v.sources.some((r) => r.detachable) ? `${ui.grey('Detach:')} ${ui.blue(form.agent(v.agent, 'knowledge', 'detach', '<source>'))}` : '',
  ].filter(Boolean);
  if (hints.length) io.out(`\n  ${hints.join(ui.grey('  ·  '))}\n`);
  return 0;
}

/** Knowledge › Attach / Detach: asks nothing (the console's buttons ask nothing); who may not: the console's faded title. */
async function attachDetach(ctx: Ctx, name: string, verb: 'attach' | 'detach', args: string[]): Promise<number> {
  const [source, ...extra] = args;
  if (!source || extra.length) throw ctx.usage(usageOf(`agent knowledge ${verb}`));
  const c = client(ctx);
  await listed(ctx, name);
  const { ui, io } = ctx;
  const v = await agentKnowledge(c, name);
  const may = verb === 'attach' ? v.attach : v.detach;
  if (!may.allowed) { io.err(`${ui.fail(may.title)}\n`); return 1; }
  const w = await (verb === 'attach' ? attachAgentKnowledge : detachAgentKnowledge)(c, name, source);
  if (json(ctx, w)) return 0;
  // as the console: errors in the file are told instead of the message
  const errors = w.diagnostics.filter((d) => d.level === 'error');
  if (errors.length) { io.out(`  ${ui.amber(errors.map((d) => d.message).join(' · '))}\n`); return 0; }
  io.out(`  ${ui.ok(w.message ?? 'Saved')}\n`);
  return 0;
}
