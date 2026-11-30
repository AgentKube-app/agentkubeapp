// `aka <agent> show` (§7.2), `aka <agent> delete` (§7.3) and `aka <agent> packages` (capability 8, Agents).
//   aka <agent> show [--json]                                              the agent, with the console's Committed line
//   aka <agent> delete [--yes] [--keep-memory | --remove-memory]           Agent actions › Delete agent (asks first; keeps memory by default)
//   aka <agent> packages [--json]                                          Steps › Tool packages
//   aka <agent> packages remove <tool>                                     Tool packages › Remove (asks nothing, as the console)
// Who may delete or remove, the dialog's words and the Committed line are the server's (GET /api/agents/:name, …/packages).
import { agentDetail, agentPackages, deleteAgent, removeAgentPackages, type AgentTarget } from '@agentkubeapp/core';
import { client, fields, json, lastChangeText, noAgent, plural, str, type Ctx } from './context.js';

const target = (t: AgentTarget | undefined): string => {
  if (!t) return '';
  if (t.kind === 'step') return `step ${t.n}`;
  if (t.kind === 'agent') return `agent ${str(t.name)}`;
  if (t.kind === 'handoff') return 'hand off';
  return t.kind;
};
const list = (v: unknown) => (Array.isArray(v) && v.length ? v.map(String).join(', ') : 'none');
const DELETE_USAGE = 'Usage: aka <agent> delete [--yes] [--keep-memory | --remove-memory]';
const PACKAGES_USAGE = 'Usage: aka <agent> packages [--json] | aka <agent> packages remove <tool>';
/** The console's empty Tool packages card. */
const NO_PACKAGES = 'No packages. Libraries this agent’s tools bring show here once installed on your MCP server.';

/** The agent's row in GET /api/agents (project and file), or the not-found message. */
export async function listed(ctx: Ctx, name: string): Promise<Record<string, unknown>> {
  const all = await ctx.sdk().agents();
  const found = all.find((a) => a.name === name);
  if (!found) throw noAgent(ctx, name, all.map((a) => String(a.name)));
  return found;
}

/** "Committed agents/x.md · who · vN · when", as the console's Build page line (empty when the server sends none). */
function committed(lc: { file?: string; by?: string; version?: string; at?: string } | undefined): string {
  if (!lc) return '';
  const rest = lastChangeText(lc);
  return `${str(lc.file)}${rest ? ` · ${rest}` : ''}`;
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
  const line = committed(d.lastChange);
  io.out(fields(ui, [['Guardrails', parts], ['File', str(row.path) || `agents/${name}.md`], ...(line ? [['Committed', line] as [string, string]] : [])]));
  const errors = (d.diagnostics ?? []).filter((x) => x.level === 'error');
  if (errors.length) io.out(`  ${ui.fail(`${plural(errors.length, 'problem')}: ${errors.map((x) => x.message).join('; ')}`)}\n`);
  return 0;
}

/** Agent actions › Delete agent: the console's question and "Keep this agent's memory" (on by default, as the console's
 *  box), then the name typed to confirm. `--keep-memory` / `--remove-memory` answer the box; `--yes` asks nothing and
 *  keeps the memory unless --remove-memory (the console's default). Conversations and Inbox items always go, as in the
 *  console (the API's keep=sessions is not offered: the console has no such control). */
export async function remove(ctx: Ctx): Promise<number> {
  const [name, , ...extra] = ctx.words;
  if (extra.length) throw ctx.usage(DELETE_USAGE);
  if (ctx.flags['keep-memory'] && ctx.flags['remove-memory']) throw ctx.usage(`--keep-memory and --remove-memory can't both be given. ${DELETE_USAGE}`);
  const c = client(ctx);
  await listed(ctx, name);
  const { ui, io } = ctx;
  const d = await agentDetail(c, name);
  const del = d.delete;
  // who may not: the console's faded Delete agent title, nothing sent
  if (del && !del.allowed) { io.err(`${ui.fail(del.title)}\n`); return 1; }
  const boxDefault = del?.keepMemoryDefault ?? true;
  const answered = ctx.flags['keep-memory'] ? true : ctx.flags['remove-memory'] ? false : undefined;
  let keepMemory = answered ?? boxDefault;
  if (!ctx.flags.yes) {
    io.out(`  ${ui.white(del?.question ?? `Delete ${name}?`)}\n`);
    if (answered === undefined) {
      const a = ((await io.ask(`  ${ui.needs(`${del?.keepMemoryLabel ?? "Keep this agent's memory"}?`)} ${ui.grey(boxDefault ? '[Y/n]' : '[y/N]')} `)) ?? '').trim().toLowerCase();
      keepMemory = a === '' ? boxDefault : a === 'y' || a === 'yes';
    }
    if (del) io.out(`  ${ui.grey(keepMemory ? del.text.keepMemory : del.text.everything)}\n`);
    const button = del ? (keepMemory ? del.confirm.keepMemory : del.confirm.everything) : 'Delete';
    const typed = ((await io.ask(`  ${ui.needs(`${button}? This can't be undone. Type the name to confirm:`)} `)) ?? '').trim();
    if (typed !== name) { io.out(`  ${ui.grey('Not deleted.')}\n`); return 1; }
  }
  const r = await deleteAgent(c, name, { keepMemory });
  if (json(ctx, r)) return 0;
  const extraInfo = [
    r.keptMemory ? `memory kept${r.memoryArchive ? ` (archived as ${r.memoryArchive})` : ''}` : 'memory removed',
    r.sessionsRemoved ? plural(r.sessionsRemoved, 'conversation') : '',
    r.inboxClosed ? `${plural(r.inboxClosed, 'Inbox item')} closed` : '',
  ].filter(Boolean);
  io.out(`  ${ui.ok(`Deleted ${name}`)} ${ui.grey(`· ${extraInfo.join(' · ')}`)}\n`);
  return 0;
}

/** Steps › Tool packages: one row per package as the console draws it (npm|pip, name, version or tool, status). */
export async function packages(ctx: Ctx): Promise<number> {
  const [name, , sub, ...rest] = ctx.words;
  if (sub === 'remove') return await removePackages(ctx, name, rest);
  if (sub !== undefined) throw ctx.usage(PACKAGES_USAGE);
  const c = client(ctx);
  await listed(ctx, name);
  const v = await agentPackages(c, name);
  if (json(ctx, v)) return 0;
  const { ui, io } = ctx;
  io.out(`  ${ui.white('Tool packages')}\n`);
  if (!v.packages.length) { io.out(`  ${ui.grey(NO_PACKAGES)}\n`); return 0; }
  const rows = v.packages.flatMap((p) => [...p.npm.map((n) => ['npm', n, p] as const), ...p.pip.map((n) => ['pip', n, p] as const)]);
  const wName = Math.max(...rows.map(([, n]) => n.replace(/[@=<>~^].*$/, '').length));
  for (const [k, n, p] of rows) {
    const status = p.status ?? (p.installed ? 'ok' : p.stale ? 'reinstalls' : 'not installed');
    const paint = status === 'ok' ? ui.green : ui.amber;
    io.out(`  ${ui.grey(k)}  ${ui.white(n.replace(/[@=<>~^].*$/, '').padEnd(wName))}  ${ui.grey(((n.match(/[@=<>~^]+(.*)$/) || [])[1] || p.tool).padEnd(12))}  ${paint(status)}  ${ui.grey(p.state ?? '')}\n`);
  }
  if ((v.remove?.allowed ?? true) && v.packages.some((p) => p.removable ?? (p.installed || p.stale))) io.out(`\n  ${ui.grey('Remove:')} ${ui.blue(`aka ${name} packages remove <tool>`)}\n`);
  return 0;
}

/** Tool packages › Remove: drops the record; the gateway removes the unused folder later and the next run installs again. */
async function removePackages(ctx: Ctx, name: string, args: string[]): Promise<number> {
  const [tool, ...extra] = args;
  if (!tool || extra.length) throw ctx.usage('Usage: aka <agent> packages remove <tool>');
  const c = client(ctx);
  await listed(ctx, name);
  const { ui, io } = ctx;
  const v = await agentPackages(c, name);
  // who may not: the console's faded Remove title, nothing sent
  if (v.remove && !v.remove.allowed) { io.err(`${ui.fail(v.remove.title)}\n`); return 1; }
  const p = v.packages.find((x) => x.tool === tool);
  // the console shows Remove only for installed (or changed) packages
  if (!p || !(p.removable ?? (p.installed || p.stale))) { io.err(`${ui.fail(`No packages recorded for ${tool}.`)}  ${ui.grey(`(aka ${name} packages)`)}\n`); return 1; }
  // the console's Remove asks nothing, so neither does this (--yes is accepted and changes nothing)
  const r = await removeAgentPackages(c, name, tool);
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(`Removed the packages of ${ui.white(tool)}`)} ${ui.grey('· the next run installs them again')}\n`);
  return 0;
}
