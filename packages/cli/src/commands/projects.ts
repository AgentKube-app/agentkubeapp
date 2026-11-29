// `aka projects` (§6.2).
import { json, plural, rows, str, type Ctx } from './context.js';

export async function projects(ctx: Ctx): Promise<number> {
  if (ctx.words.length > 1) throw ctx.usage('Usage: aka projects');
  ctx.needSignIn();
  const r = await ctx.sdk().projects();
  if (json(ctx, r)) return 0;
  const { ui } = ctx;
  if (!r.projects.length) { ctx.io.out(`  No projects yet. ${ui.grey('aka new project <name>')}\n`); return 0; }
  ctx.io.out(rows(ui, r.projects.map((p): [string, string] => {
    const agents = Array.isArray(p.agents) ? plural(p.agents.length, 'agent') : '';
    const meta = [agents, str(p.type), p.repo ? `repo ${str(p.repo)}` : '', p.slug === r.default || p.default === true ? 'default' : ''].filter(Boolean);
    return [str(p.slug ?? p.name), ui.grey(meta.join(' · '))];
  })));
  return 0;
}
