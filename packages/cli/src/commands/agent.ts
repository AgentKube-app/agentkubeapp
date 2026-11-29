// `aka <agent> show` (§7.2) and `aka <agent> delete` (§7.3).
import { agentDetail, deleteAgent, type AgentTarget } from '@agentkubeapp/core';
import { client, fields, json, noAgent, plural, str, type Ctx } from './context.js';

const target = (t: AgentTarget | undefined): string => {
  if (!t) return '';
  if (t.kind === 'step') return `step ${t.n}`;
  if (t.kind === 'agent') return `agent ${str(t.name)}`;
  if (t.kind === 'handoff') return 'hand off';
  return t.kind;
};
const list = (v: unknown) => (Array.isArray(v) && v.length ? v.map(String).join(', ') : 'none');

/** The agent's row in GET /api/agents (project and file), or the not-found message. */
async function listed(ctx: Ctx, name: string): Promise<Record<string, unknown>> {
  const all = await ctx.sdk().agents();
  const found = all.find((a) => a.name === name);
  if (!found) throw noAgent(ctx, name, all.map((a) => String(a.name)));
  return found;
}

export async function show(ctx: Ctx): Promise<number> {
  const [name, , ...extra] = ctx.words;
  if (extra.length) throw ctx.usage('Usage: aka <agent> show');
  const c = client(ctx);
  const row = await listed(ctx, name);
  const d = await agentDetail(c, name);
  if (json(ctx, d)) return 0;
  const { ui, io } = ctx;
  const fm = d.parsed?.frontmatter ?? {};
  const b = (fm.builder ?? {}) as Record<string, unknown>;
  const head = [str(b.type ?? row.type), str(row.project), `model ${str(fm.model) || 'default'}`].filter(Boolean);
  io.out(`${ui.white(name)} ${ui.grey(`· ${head.join(' · ')}`)}\n`);
  if (fm.description) io.out(`  ${fm.description}\n`);
  const steps = d.parsed?.steps ?? [];
  if (steps.length) io.out('\n');
  for (const s of steps) {
    const meta = [s.mode, s.instructionsFile ? `instructions ${s.instructionsFile}` : ''].filter(Boolean);
    io.out(`  ${ui.white(`Step ${s.n}`)} ${s.name}${meta.length ? ` ${ui.grey(`· ${meta.join(' · ')}`)}` : ''}\n`);
    for (const br of s.branches ?? []) io.out(`    ${ui.grey(`"${br.text}" → ${target(br.then?.target)}`)}\n`);
    if (s.else?.target) io.out(`    ${ui.grey(`else → ${target(s.else.target)}`)}\n`);
  }
  io.out('\n');
  const parts = `${d.parsed?.guardrails?.length ?? 0} · ${ui.grey('Tools')} ${list(fm.tools)} · ${ui.grey('Knowledge')} ${list(fm.knowledge)} · ${ui.grey('Memory')} ${str(b.memory ?? fm.memory) || 'none'}`;
  io.out(fields(ui, [['Guardrails', parts], ['File', str(row.path) || `agents/${name}.md`]]));
  const errors = (d.diagnostics ?? []).filter((x) => x.level === 'error');
  if (errors.length) io.out(`  ${ui.fail(`${plural(errors.length, 'problem')}: ${errors.map((x) => x.message).join('; ')}`)}\n`);
  return 0;
}

export async function remove(ctx: Ctx): Promise<number> {
  const [name, , ...extra] = ctx.words;
  if (extra.length) throw ctx.usage('Usage: aka <agent> delete [--yes]');
  const c = client(ctx);
  await listed(ctx, name);
  const { ui, io } = ctx;
  if (!ctx.flags.yes) {
    const typed = ((await io.ask(`  ${ui.needs(`Delete ${name} and its files? This can't be undone. Type the name to confirm:`)} `)) ?? '').trim();
    if (typed !== name) { io.out(`  ${ui.grey('Not deleted.')}\n`); return 1; }
  }
  const r = await deleteAgent(c, name);
  if (json(ctx, r)) return 0;
  const extraInfo = [r.sessionsRemoved ? plural(r.sessionsRemoved, 'conversation') : '', r.inboxClosed ? `${plural(r.inboxClosed, 'Inbox item')} closed` : ''].filter(Boolean);
  io.out(`  ${ui.ok(`Deleted ${name}`)}${extraInfo.length ? ` ${ui.grey(`· ${extraInfo.join(' · ')}`)}` : ''}\n`);
  return 0;
}
