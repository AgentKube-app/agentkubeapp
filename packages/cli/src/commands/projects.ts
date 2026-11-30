// `aka projects` (§6.2) and `aka project <name>` (capability 5: a readable summary; `--json` the raw object).
import type { Ui } from '../ui/index.js';
import { fields, json, plural, rows, str, when, type Ctx } from './context.js';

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
  if (!r.projects.length) { ctx.io.out(`  No projects yet. ${ui.grey('aka new project <name>')}\n`); return 0; }
  ctx.io.out(rows(ui, r.projects.map((p): [string, string] => {
    const agents = Array.isArray(p.agents) ? plural(p.agents.length, 'agent') : '';
    const meta = [agents, str(p.type), ownRepo(p) ? `repo ${ownRepo(p)}` : '', p.slug === r.default || p.default === true ? 'default' : ''].filter(Boolean);
    return [str(p.slug ?? p.name), ui.grey(meta.join(' · '))];
  })));
  return 0;
}
