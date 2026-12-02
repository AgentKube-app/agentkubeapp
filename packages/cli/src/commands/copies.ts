// `aka copies` (2-4, SharedCopies): a project's copies of the organization's shared skills, tools and steps, as the console's
// CopyLine shows them (Settings › MCP, Settings › Skills, the Build page) and its See changes panel works with them.
//   aka copies [--agent <a>] [--json]                          the current project's copies (or those agent <a> uses): kind,
//                                                              name, "Copied from org · commit <short>", edited / up to date,
//                                                              Update available
//   aka copies copy <kind> <name>                              Copy into project (the current project; one commit)
//   aka copies changes <kind> <name> [--json]                  See changes: the organization's changes, this project's, conflicts
//   aka copies take <kind> <name> [--resolve <file>#<n>=org|project,…]   Take org update (conflicts picked first)
//   aka copies keep <kind> <name>                              Keep mine
// <kind> is skill, tool or step. Everything is the server's (GET /api/shared, /api/shared/<kind>/<name>/…).
import { ApiError, COPY_KINDS, copyChanges, copyIntoProject, keepMyCopy, listCopies, takeOrgUpdate, type CopyInfo, type CopyKind, type CopyResolutions } from '@agentkubeapp/core';
import { client, json, type Ctx } from './context.js';

const USAGE = 'Usage: aka copies [--agent <agent>] | copies copy|changes|keep <skill|tool|step> <name> | copies take <skill|tool|step> <name> [--resolve <file>#<n>=org|project,…]';
const SIGN: Record<string, string> = { same: ' ', 'org-add': '+', 'org-del': '-', project: '~', 'conflict-project': '<', 'conflict-org': '>' };

/** The CopyLine's words. */
export function copyLine(c: CopyInfo): string {
  const from = c.origin?.short ? `Copied from org · commit ${c.origin.short}` : c.origin ? 'Copied from org' : 'Copy of the org\'s (origin not recorded)';
  return [from, c.edited ? 'edited in this project' : 'up to date', ...(c.behind ? ['Update available'] : []), ...(c.orgGone ? ['removed from org'] : [])].join(' · ');
}

/** `--resolve a.md#0=org,b.md#1=project`: the conflicts' choices (the panel's Keep this project's / Use the org's). */
function resolutionsOf(v: string | undefined): CopyResolutions | null {
  const out: CopyResolutions = {};
  for (const part of (v ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
    const m = /^(.+)#(\d+)=(org|project)$/.exec(part);
    if (!m) return null;
    (out[m[1]] ??= {})[m[2]] = m[3] as 'org' | 'project';
  }
  return out;
}

function failed(ctx: Ctx, e: unknown): number {
  if (!(e instanceof ApiError) || e.status === 401) throw e;
  ctx.io.err(`${ctx.ui.fail(e.message)}\n`);
  return 1;
}

export async function copies(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, sub, kind, name, ...extra] = ctx.words;
  const c = client(ctx);
  if (sub === undefined) {
    const agent = (ctx.flags as { agent?: string }).agent;
    const r = await listCopies(c, agent || undefined);
    if (json(ctx, r)) return 0;
    if (!r.copies.length) { io.out(`  ${ui.grey(r.project ? `No copies of organization items in project ${r.project}.` : 'No copies here: copies of organization items live in a project other than the default one.')}\n`); return 0; }
    io.out(`  ${ui.grey(`Project ${r.project}`)}\n`);
    for (const x of r.copies) io.out(`  ${ui.white(`${x.kind} ${x.name}`)}  ${x.behind ? ui.needs(copyLine(x)) : ui.grey(copyLine(x))}\n`);
    return 0;
  }
  if (!['copy', 'changes', 'take', 'keep'].includes(sub) || !kind || !name || extra.length || !COPY_KINDS.includes(kind as CopyKind)) throw ctx.usage(USAGE);
  const k = kind as CopyKind;
  try {
    if (sub === 'copy') {
      const r = await copyIntoProject(c, k, name);
      if (json(ctx, r)) return 0;
      io.out(`  ${ui.ok(r.copied ? `Copied ${k} ${name} into this project` : `This project has its own ${k} ${name} already`)}  ${ui.grey(copyLine(r.copy))}\n`);
      return 0;
    }
    if (sub === 'changes') {
      const r = await copyChanges(c, k, name);
      if (json(ctx, r)) return 0;
      io.out(`  ${ui.white(`${k} ${name}`)}  ${ui.grey(`${r.mode} · ${r.conflicts} conflict${r.conflicts === 1 ? '' : 's'}`)}\n`);
      if (r.note) io.out(`  ${ui.needs(r.note)}\n`);
      for (const f of r.files) {
        if (f.status === 'same') continue;
        io.out(`  ${ui.white(f.path)} ${ui.grey(f.status)}\n`);
        for (const l of f.lines) if (l.kind !== 'same') io.out(`    ${SIGN[l.kind] ?? ' '} ${l.text.replace(/\n$/, '')}${l.conflict !== undefined ? ui.grey(`   (#${l.conflict})`) : ''}\n`);
      }
      io.out(`  ${ui.grey(`Take org update: aka copies take ${k} ${name}${r.conflicts ? ' --resolve <file>#<n>=org|project,…' : ''} · Keep mine: aka copies keep ${k} ${name}`)}\n`);
      return 0;
    }
    if (sub === 'take') {
      const picks = resolutionsOf((ctx.flags as { resolve?: string }).resolve);
      if (!picks) throw ctx.usage(USAGE);
      const r = await takeOrgUpdate(c, k, name, picks);
      if (json(ctx, r)) return 0;
      io.out(`  ${ui.ok(`Took the organization's update of ${k} ${name}`)}  ${ui.grey(copyLine(r.copy))}\n`);
      return 0;
    }
    const r = await keepMyCopy(c, k, name);
    if (json(ctx, r)) return 0;
    io.out(`  ${ui.ok(`Kept this project's ${k} ${name}`)}  ${ui.grey(copyLine(r.copy))}\n`);
    return 0;
  } catch (e) { return failed(ctx, e); }
}
