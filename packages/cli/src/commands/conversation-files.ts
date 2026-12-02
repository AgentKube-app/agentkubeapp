// `aka conversation <id> files [--json]` and `aka conversation <id> files save <name> [--path <p>]` (§13, capability 13):
// the console's Files panel and its Save to repository, from the server's list (GET /api/sessions/:id/files) and the same
// save route the console posts. The chat's own "Save … to ./out/?" (a local download) is unchanged.
// 2-3b: `files view <name>` (the console's Viewer: the server's {kind, link, note}; text kinds printed, a site's preview link
// printed, everything else downloaded to ./out/ and opened with --open) and `files download [<name>|--all]` (C12: a
// conversation's files, later too, saved to ./out/ or --out <folder>).
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { conversationFileList, deleteUnsavedFiles, getBytes, getFile, saveConversationFile, viewConversationFile, type ConversationFileEntry, type ViewAnswer } from '@agentkubeapp/core';
import { padEnd } from '../ui/index.js';
import { outName, size } from '../chat/files.js';
import { client, json, type Ctx } from './context.js';

const USAGE = 'Usage: aka conversation <id> files [--json] · files save <name> [--path <repository path>] · files delete-unsaved [--yes] · files view <name> [--path <file in a zip>] [--open] [--json] · files download [<name> | --all] [--out <folder>]';
/** The kinds the CLI prints in the terminal (the rest are saved to a file, or a link). */
const PRINTED = new Set(['text', 'markdown', 'table']);
const KIND_WORD: Record<string, string> = { text: 'code', markdown: 'page', table: 'table', image: 'image', pdf: 'PDF', video: 'video', audio: 'sound', html: 'page', tree: 'archive', site: 'site', download: 'file' };

/** Where downloads go: --out, else ./out/ (the chat's folder). */
const outDir = (ctx: Ctx) => path.resolve(ctx.io.cwd ?? process.cwd(), ctx.flags.out ?? 'out');

/** `files view <name>`: the same answer the console's Viewer draws. */
async function view(ctx: Ctx, id: string, name: string): Promise<number> {
  const { ui, io } = ctx;
  const c = client(ctx);
  const a: ViewAnswer = await viewConversationFile(c, id, name, ctx.flags.path);
  if (json(ctx, a)) return 0;
  io.out(`  ${ui.white(a.name)}  ${ui.grey(`${KIND_WORD[a.kind] ?? a.kind} · ${a.type} · ${size(a.size)}`)}\n`);
  if (a.note) io.out(`  ${ui.grey(a.note)}\n`);
  for (const s of a.skipped ?? []) io.out(`  ${ui.grey(`(${s.renderer}: ${s.why})`)}\n`);
  if (a.kind === 'site') {
    io.out(`\n  ${ui.ok('Preview link:')} ${ui.blue(a.link)}\n`);
    if (ctx.flags.open) await io.open(a.link);
    return 0;
  }
  if (a.kind === 'tree') {
    io.out('\n');
    for (const e of a.entries ?? []) io.out(`  ${padEnd(e.dir ? ui.grey(e.name) : ui.white(e.name), 48)}${e.dir ? '' : ui.grey(size(e.size))}\n`);
    io.out(`\n  ${ui.grey(`View one: aka conversation ${id} files view ${name} --path <file>`)}\n`);
    return 0;
  }
  if (PRINTED.has(a.kind)) {
    const text = new TextDecoder().decode(await getBytes(c, a.link));
    const lines = text.split(/\r?\n/);
    const max = 400;
    io.out('\n');
    if (a.kind === 'text') { const w = String(Math.min(lines.length, max)).length; lines.slice(0, max).forEach((l, i) => io.out(`  ${ui.grey(String(i + 1).padStart(w))}  ${l}\n`)); }
    else for (const l of lines.slice(0, max)) io.out(`  ${l}\n`);
    if (lines.length > max) io.out(`  ${ui.grey(`… ${lines.length - max} more lines: aka conversation ${id} files download ${name}`)}\n`);
    return 0;
  }
  // a picture, a PDF, a video or sound, a converted page or any other file: saved, then opened when asked
  const html = a.kind === 'html';
  const bytes = await getBytes(c, a.kind === 'download' ? a.download : a.link);
  const dir = outDir(ctx);
  const base = outName(a.name.split('/').pop() ?? a.name);
  const file = path.join(dir, html ? `${base.replace(/\.[^.]+$/, '')}.preview.html` : a.renderer !== 'download' && a.mode === 'convert' && a.kind === 'pdf' ? `${base.replace(/\.[^.]+$/, '')}.pdf` : base);
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, bytes);
  io.out(`\n  ${ui.ok(`Saved to ${path.relative(ctx.io.cwd ?? process.cwd(), file) || file}`)}${ctx.flags.open ? '' : ui.grey('  (--open opens it)')}\n`);
  if (ctx.flags.open) await io.open(file);
  return 0;
}

/** `files download [<name>|--all]` (C12): the conversation's files, saved to ./out/ (or --out). */
async function download(ctx: Ctx, id: string, name: string | undefined): Promise<number> {
  const { ui, io } = ctx;
  const c = client(ctx);
  const names = name ? [name] : ctx.flags.all ? (await conversationFileList(c, id)).files.map((f) => f.name) : null;
  if (!names) throw ctx.usage('Name a file, or --all for every file of the conversation.');
  if (!names.length) { io.out('  No files in this conversation.\n'); return 0; }
  const dir = outDir(ctx);
  mkdirSync(dir, { recursive: true });
  let failed = 0;
  for (const n of names) {
    try {
      const bytes = await getFile(c, id, n);
      writeFileSync(path.join(dir, outName(n)), bytes);
      io.out(`  ${ui.ok(`${n}`)} ${ui.grey(`→ ${path.relative(ctx.io.cwd ?? process.cwd(), path.join(dir, outName(n)))} (${size(bytes.length)})`)}\n`);
    } catch (e) { failed++; io.err(`  ${ui.fail(`Not saved: ${n}`)} ${ui.grey(`· ${(e as Error).message}`)}\n`); }
  }
  return failed ? 1 : 0;
}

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
  if (sub === 'view' && name && !extra.length) return view(ctx, id, name);
  if (sub === 'download' && !extra.length) return download(ctx, id, name);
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
  const list = await conversationFileList(c, id);
  const v = list.deleteUnsaved;
  if (!v) throw new Error('This server does not say what Delete unsaved files removes; update it, or use the console.');
  if (!v.allowed) { io.err(`${ui.fail(v.title)}\n`); return 1; }
  // S2-115 (2-10): a conversation with no files says so, as the console's Files panel does
  if (!list.files.length) { io.out('  No files in this conversation.\n'); return 0; }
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
