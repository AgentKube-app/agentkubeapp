// `aka projects` (§6.2) and `aka project <name>` (capability 5: a readable summary; `--json` the raw object).
import { nextLine, table, titleLine } from '../ui/layout.js';
import { form } from '../grammar.js';
import type { Ui } from '../ui/index.js';
import { fields, json, plural, rows, str, when, type Ctx } from './context.js';
import { updateProject, words, type ProjectPatch } from '@agentkubeapp/core';
import { usageOf } from '../commands.js';
import { client, failed } from './context.js';

/** Capability 6: where a project's files are kept, from the server's pointers (`repository`), not the project.yaml `repo:`
 *  text. Empty: kept in the organization repository (or an older server that does not say). */
const ownRepo = (p: Record<string, unknown>): string => { const r = p.repository as { stored?: unknown; label?: unknown } | undefined; return r?.stored === 'own' ? str(r.label) || 'its own repository' : ''; };
const names = (v: unknown) => (Array.isArray(v) && v.length ? v.map((x) => (x && typeof x === 'object' ? [str((x as Record<string, unknown>).channel), (x as Record<string, unknown>).agent ? `(${str((x as Record<string, unknown>).agent)})` : ''].filter(Boolean).join(' ') : str(x))).join(', ') : 'none');

/** `aka project <name>`: GET /api/projects/:slug as the other show commands print (name, then labelled fields). */
export function projectSummary(ui: Ui, p: Record<string, unknown>): string {
  const head = [str(p.slug), str(p.type), p.default === true ? 'default' : ''].filter(Boolean);
  const files = (p.files ?? {}) as Record<string, unknown>;
  return `${ui.white(str(p.name) || str(p.slug))} ${ui.grey(`· ${head.join(' · ')}`)}\n${fields(ui, [
    ['Human approval', p.requireApproval === true ? 'on' : 'off'],
    ['Agents', names(p.agents)],
    ['Environments', names(p.environments)],
    ['Channels', names(p.channels)],
    ...(p.repository ? [['Repository', ownRepo(p) || 'the organization repository'] as [string, string]] : []),
    ['Files', [files.project, files.requirements].filter(Boolean).map(str).join(' · ')],
    ['Created', when(p.created) || '—'],
  ])}`;
}

export async function projects(ctx: Ctx): Promise<number> {
  if (ctx.words.length > 1) throw ctx.usage('Usage: aka projects');
  ctx.needSignIn();
  const r = await ctx.sdk().projects();
  if (json(ctx, r)) return 0;
  const { ui } = ctx;
  if (!r.projects.length) { ctx.io.out(`  No projects yet. ${ui.grey(form.newProject())}\n`); return 0; }
  // a table under headings
  ctx.io.out(`${titleLine(ui, 'Projects', r.projects.length)}\n\n${table(ui, [{ head: 'PROJECT', style: ui.white }, { head: 'AGENTS', style: ui.grey }, { head: 'TYPE', style: ui.grey }, { head: 'WHERE FILES ARE KEPT' }],
    r.projects.map((p) => [`${str(p.slug ?? p.name)}${p.slug === r.default || p.default === true ? ' (default)' : ''}`, Array.isArray(p.agents) ? String(p.agents.length) : '', str(p.type), ownRepo(p) ? `repo ${ownRepo(p)}` : 'your workspace'])).join('\n')}\n`);
  ctx.io.out(`\n${nextLine(ui, ['Open one', 'aka project <name>'], ['New', form.newProject()])}\n`);
  return 0;
}

// ---- step 3C: `aka project <name> set` (PATCH /api/projects/:slug, as the console's client sends it) ----------------
/** `a,b` → ['a', 'b']; `none` → []. */
const listOf = (v: string) => (v.trim().toLowerCase() === 'none' ? [] : v.split(',').map((x) => x.trim()).filter(Boolean));

/** A project's settings: only what the flags name changes; every check and refusal is the server's (Team write on the
 *  project, the project types, an agent another project lists). */
export async function projectSetCommand(ctx: Ctx, slug: string, args: string[]): Promise<number> {
  const USAGE = usageOf('project set');
  if (args.length) throw ctx.usage(USAGE);
  const f = ctx.flags;
  if (f.approval !== undefined && f.approval !== 'on' && f.approval !== 'off') throw ctx.usage(`${words('projectEdit.approvalOnOff', 'cli')} ${USAGE}`);
  const patch: ProjectPatch = {
    ...(f.name !== undefined ? { name: f.name.trim() } : {}),
    ...(f.type !== undefined ? { type: f.type.trim() } : {}),
    ...(f.approval !== undefined ? { requireApproval: f.approval === 'on' } : {}),
    ...(f.environments !== undefined ? { environments: listOf(f.environments) } : {}),
    ...(f.agents !== undefined ? { agents: listOf(f.agents) } : {}),
  };
  if (!Object.keys(patch).length) throw ctx.usage(`${words('projectEdit.nothing', 'cli')} ${USAGE}`);
  let r;
  try { r = await updateProject(client(ctx), slug, patch); } catch (e) { return failed(ctx, e); }
  if (json(ctx, r)) return 0;
  const p = r.project ?? {};
  ctx.io.out(`  ${ctx.ui.ok(words('projectEdit.saved', 'cli', { slug: str(p.slug) || slug }))}\n${projectSummary(ctx.ui, p)}`);
  return 0;
}
