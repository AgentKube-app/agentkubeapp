// `aka conversation <id> files [--json]` and `aka conversation <id> files save <name> [--path <p>]` (§13, capability 13):
// the console's Files panel and its Save to repository, from the server's list (GET /api/sessions/:id/files) and the same
// save route the console posts. The chat's own "Save … to ./out/?" (a local download) is unchanged.
import { conversationFileList, deleteUnsavedFiles, saveConversationFile, type ConversationFileEntry } from '@agentkubeapp/core';
import { padEnd } from '../ui/index.js';
import { client, json, type Ctx } from './context.js';

const USAGE = 'Usage: aka conversation <id> files [--json] · files save <name> [--path <repository path>] · files delete-unsaved [--yes]';

/** "agent · draft 2", "you", plus "saved to <path>". */
const whose = (f: ConversationFileEntry) => [f.from === 'agent' ? `agent${f.draft ? ` · draft ${f.draft}` : ''}` : 'you', f.version ? `v${f.version}` : ''].filter(Boolean).join(' · ');

export async function conversationFiles(ctx: Ctx, id: string, rest: string[]): Promise<number> {
  const { ui, io } = ctx;
  if (!rest.length) {
    const r = await conversationFileList(client(ctx), id);
    if (json(ctx, r)) return 0;
    if (!r.files.length) { io.out('  No files in this conversation.\n'); return 0; }
    const wName = Math.max(...r.files.map((f) => f.name.length));
    const wWho = Math.max(...r.files.map((f) => whose(f).length));
    for (const f of r.files) io.out(`  ${padEnd(ui.white(f.name), wName + 2)}${ui.grey(whose(f).padEnd(wWho))}  ${f.saved ? `saved to ${f.saved}` : ui.grey('not saved')}\n`);
    if (r.files.some((f) => f.save.offered)) io.out(`\n  ${ui.grey(`Save to repository: aka conversation ${id} files save <name>`)}\n`);
    return 0;
  }
  const [sub, name, ...extra] = rest;
  if (sub === 'delete-unsaved' && !name) return deleteUnsaved(ctx, id);
  if (sub !== 'save' || !name || extra.length) throw ctx.usage(USAGE);
  // the console's Files panel offers Save to repository only where the server's list says so (an agent's file not saved
  // yet): elsewhere its reason, nothing sent. The save route itself accepts any file the conversation knows (unchanged).
  const c = client(ctx);
  const entry = (await conversationFileList(c, id)).files.find((f) => f.name === name);
  if (entry && !entry.save.offered) { io.err(`${ui.fail(entry.save.why ?? `The console offers no Save to repository for ${name}.`)}\n`); return 1; }
  const r = await saveConversationFile(c, id, name, ctx.flags.path);
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(`Saved ${name} to ${r.path}`)}\n`);
  return 0;
}

/** The Files panel's Delete unsaved files: who may and what goes are the server's (the list's `deleteUnsaved`); a refusal
 *  is the console's faded title and nothing is sent; else the console's confirm as a y/N question (`--yes` skips it). */
async function deleteUnsaved(ctx: Ctx, id: string): Promise<number> {
  const { ui, io } = ctx;
  const c = client(ctx);
  const v = (await conversationFileList(c, id)).deleteUnsaved;
  if (!v) throw new Error('This server does not say what Delete unsaved files removes; update it, or use the console.');
  if (!v.allowed) { io.err(`${ui.fail(v.title)}\n`); return 1; }
  // nothing to delete: the console's button is disabled with this title
  if (!v.offered) { io.out(`  ${ui.grey(`${v.question}: nothing to delete.`)}\n`); return 0; }
  if (!ctx.flags.yes) {
    io.out(`  ${v.question}\n  ${ui.grey(v.names.join(', '))}\n`);
    const a = ((await io.ask(`  ${ui.needs('Delete?')} ${ui.grey('[y/N]')} `)) ?? '').trim().toLowerCase();
    if (a !== 'y' && a !== 'yes') { io.out(`  ${ui.grey('Not deleted.')}\n`); return 1; }
  }
  const r = await deleteUnsavedFiles(c, id);
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(r.deleted.length ? `Deleted ${r.deleted.join(', ')}` : 'Nothing was deleted.')}\n`);
  return 0;
}
