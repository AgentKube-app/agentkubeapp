// A project's requirements (capability 7, Requirements): the console's Project › Requirements document.
//   aka project <name> requirements [--json]                               the document, as the console shows it
//   aka project <name> requirements update <text> | --file <path> [--yes]  replace it (the console's Edit › Save; asks first)
//   aka project <name> requirements approve                                not available yet (approval has no backend)
// Who may save, and the commit message, are the server's (GET/PUT /api/projects/:slug/requirements).
import { readFileSync } from 'node:fs';
import { projectRequirements, updateRequirements, type RequirementsView } from '@agentkubeapp/core';
import { client, json, plural, when, type Ctx } from './context.js';

const EMPTY = 'No requirements yet. Write what the project must do; the agent is built from it.';
const UPDATE_USAGE = 'Usage: aka project <name> requirements update <text> | --file <path> [--yes]';
const lineCount = (t: string) => (t ? t.replace(/\n$/, '').split('\n').length : 0);

/** The document as the console draws it: the heading, the file and its last change, then the text (headings white). */
function documentText(ctx: Ctx, r: RequirementsView): string {
  const { ui } = ctx;
  const change = r.lastChange
    ? `last change ${when(r.lastChange.at)} by ${r.lastChange.by} ${ui.grey(`(v${r.lastChange.revisions} · ${r.lastChange.commit.slice(0, 7)})`)}`
    : r.mtime ? `saved ${when(r.mtime)}` : '';
  let out = `  ${ui.white(`${r.name} · Requirements`)}\n  ${ui.grey(r.path)}${change ? ` ${ui.grey('·')} ${change}` : ''}\n\n`;
  if (!r.exists) return `${out}  ${ui.grey(EMPTY)}\n`;
  for (const l of r.text.replace(/\n$/, '').split('\n')) out += `  ${/^#/.test(l) ? ui.white(l) : l}\n`;
  return out;
}

export async function projectRequirementsCommand(ctx: Ctx, slug: string, args: string[], notYet: () => number): Promise<number> {
  const { ui, io } = ctx;
  const [sub, ...rest] = args;
  if (sub === 'approve') return notYet();
  if (sub === undefined) {
    const r = await projectRequirements(client(ctx), slug);
    if (json(ctx, r)) return 0;
    io.out(documentText(ctx, r));
    if (r.edit.allowed) io.out(`\n  ${ui.grey(r.exists ? 'Edit them:' : 'Write them:')} ${ui.blue(`aka project ${r.project} requirements update --file <path>`)}\n`);
    return 0;
  }
  if (sub !== 'update') throw ctx.usage('Usage: aka project <name> requirements [update <text> | --file <path>] [--json]');
  const given = rest.join(' ');
  const file = ctx.flags.file;
  if ((!given.trim() && !file) || (given.trim() && file)) throw ctx.usage(UPDATE_USAGE);
  let text = given;
  if (file) {
    try { text = readFileSync(file, 'utf8'); } catch { throw ctx.usage(`Cannot read ${file}`); }
  }
  const c = client(ctx);
  const r = await projectRequirements(c, slug);
  // who may not: the console's faded Edit title, nothing sent
  if (!r.edit.allowed) { io.err(`${ui.fail(r.edit.title)}\n`); return 1; }
  // the console's Save is off while the text is unchanged
  if (r.exists && text === r.text) { io.out(`  ${ui.grey(`Nothing to save: the text is the same as ${r.path}.`)}\n`); return 0; }
  // S2-113 (2-10): "1 line", not "1 lines"
  const q = `Replace the requirements of ${r.project} (${r.path}, ${r.exists ? plural(lineCount(r.text), 'line') : 'no file yet'} → ${plural(lineCount(text), 'line')})?`;
  if (!ctx.flags.yes) {
    const a = ((await io.ask(`  ${ui.needs(q)} ${ui.grey('[y/N]')} `)) ?? '').trim().toLowerCase();
    if (a !== 'y' && a !== 'yes') { io.out(`  ${ui.grey('Not saved.')}\n`); return 1; }
  }
  const w = await updateRequirements(c, r.project, text);
  if (json(ctx, w)) return 0;
  io.out(`  ${ui.ok(`Saved ${ui.white(w.path)}`)} ${ui.grey('· just now')}\n`);
  return 0;
}
