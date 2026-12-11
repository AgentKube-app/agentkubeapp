// Work package 2-1a: `aka agent-types [<type>]` (the agent types the builder chooses from, AgentTypes) and
// `aka engine settings` (Settings › Engine › Orchestration's rows, EngineSettings). Read-only, as the console: the files
// (agent-types/<type>.md, engine-settings.yaml, runtime.yaml) are edited in the repository.
import { agentTypeView, agentTypesList, engineRuntimeView, engineSettingsView, orchestrationCostLine, setEngineRuntime, words } from '@agentkubeapp/core';
import { client, fields, json, type Ctx } from './context.js';

const TYPES_USAGE = 'Usage: aka agent-types [<type>] [--json]';
const ENGINE_USAGE = 'Usage: aka engine settings [--json] | aka engine runtime [set agentkubeapp|claude] [--json]';
const SECTIONS = ['What it is', 'Required parts', 'Default steps', 'Questions the builder must ask'];

export async function agentTypes(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  if (ctx.words.length > 2) throw ctx.usage(TYPES_USAGE);
  const type = ctx.words[1];
  if (type) {
    const t = await agentTypeView(client(ctx), type);
    if (json(ctx, t)) return 0;
    io.out(`  ${ui.white(t.type)}  ${t.title}${t.status ? `  ${ui.grey(`(${t.status})`)}` : ''}\n  ${t.summary}\n\n`);
    io.out(fields(ui, [[words('agentType.mustHave', 'cli'), t.requires], [words('agentType.newProject', 'cli'), t.projectType ?? '—'], [words('agentType.from', 'cli'), t.path]]));
    for (const s of SECTIONS) {
      const body = (t.sections[s] ?? '').trim();
      if (body) io.out(`\n  ${ui.white(s)}\n${body.split('\n').map((l) => `  ${l}`).join('\n')}\n`);
    }
    return 0;
  }
  const r = await agentTypesList(client(ctx));
  if (json(ctx, r)) return 0;
  const w = Math.max(...r.types.map((t) => t.type.length)) + 3;
  const tw = Math.max(...r.types.map((t) => t.title.length)) + 3;
  for (const [i, t] of r.types.entries()) {
    if (i) io.out('\n'); // a blank line between types: each one's lines stay together
    io.out(`  ${ui.white(t.type.padEnd(w))}${t.title.padEnd(tw)}${t.status ? ui.grey(`${t.status} · `) : ''}${t.summary}\n`);
    io.out(`  ${' '.repeat(w + tw)}${ui.grey(t.requires)}\n`);
  }
  for (const p of r.problems) io.out(`  ${ui.fail(`${p.path}: ${p.message}`)}\n`);
  io.out(`\n  ${ui.grey('aka agent-types <type> for what it must have and what the builder asks')}\n`);
  return 0;
}

/** Work package 2-12: `aka engine runtime` (Settings › Engine and gateway › Agent runtime's rows) and `aka engine runtime
 *  set agentkubeapp|claude` (its Change › Save). The words, the rows and every refusal (not available yet, Owner or Admin, Claude
 *  needs an Anthropic key) are the server's, as the console shows them. */
async function runtime(ctx: Ctx, rest: string[]): Promise<number> {
  const { ui, io } = ctx;
  if (rest.length === 0) {
    const v = await engineRuntimeView(client(ctx));
    if (json(ctx, v)) return 0;
    if (!v.available) { io.out(`  ${ui.grey(v.message ?? '')}\n`); return 0; }
    const w = Math.max(...v.rows.map((r) => r.k.length)) + 3;
    const vw = Math.max(...v.rows.map((r) => r.v.length)) + 3;
    for (const r of v.rows) io.out(`  ${ui.white(r.k.padEnd(w))}${r.v.padEnd(vw)}${ui.grey(r.d)}\n`);
    io.out(`\n  ${ui.grey(v.can.set.allowed ? 'aka engine runtime set agentkubeapp|claude to change it' : v.can.set.title)}\n`);
    return 0;
  }
  if (rest[0] !== 'set' || rest.length !== 2) throw ctx.usage(ENGINE_USAGE);
  const r = await setEngineRuntime(client(ctx), rest[1]);
  if (json(ctx, r)) return 0;
  io.out(`${ui.ok(r.message)}\n`);
  return 0;
}

export async function engine(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, what, ...extra] = ctx.words;
  if (what === 'runtime') return runtime(ctx, extra);
  if (what !== 'settings' || extra.length) throw ctx.usage(ENGINE_USAGE);
  const s = await engineSettingsView(client(ctx));
  if (json(ctx, s)) return 0;
  // Settings › Engine › Orchestration's rows, in its order and words
  const w = Math.max(...s.rows.map((r) => r.k.length)) + 3;
  const vw = Math.max(...s.rows.map((r) => r.v.length)) + 3;
  for (const r of s.rows) io.out(`  ${ui.white(r.k.padEnd(w))}${r.v.padEnd(vw)}${ui.grey(r.d)}\n`);
  io.out(`\n  ${ui.grey(orchestrationCostLine(s.orchestration.max_workers_at_once))}\n`);
  for (const d of s.diagnostics) io.out(`  ${ui.fail(d.message)}\n`);
  return 0;
}
