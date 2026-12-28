// `aka conversation <id> files [--json]` and `aka conversation <id> files save <name> [--path <p>]` (§13, capability 13):
// the console's Files panel and its Save to repository, from the server's list (GET /api/sessions/:id/files) and the same
// save route the console posts. The chat's own "Save … to ./out/?" (a local download) is unchanged.
// 2-3b: `files view <name>` (the console's Viewer: the server's {kind, link, note}; text kinds printed, a site's preview link
// printed, everything else downloaded to ./out/ and opened with --open) and `files download [<name>|--all]` (C12: a
// conversation's files, later too, saved to ./out/ or --out <folder>).
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DOWNLOAD_ALL_ZIP, conversationFileList, conversationZip, conversationZipName, deleteUnsavedFiles, getBytes, getFile, saveConversationFile, viewConversationFile, words, type ConversationFileEntry, type ViewAnswer } from '@agentkubeapp/core';
import { padEnd } from '../ui/index.js';
import { outName, readUpload, sendFile, size } from '../chat/files.js';
import { client, confirm, json, type Ctx } from './context.js';

const USAGE = 'Usage: aka conversation <id> files [--json] · files save <name> [--path <repository path>] · files send <file> · files delete-unsaved [--yes] · files view <name> [--path <file in a zip>] [--open] [--yes] [--json] · files download [<name> | --all [--zip]] [--out <folder>]';
/** The kinds the CLI prints in the terminal (the rest are saved to a file, or a link). */
const PRINTED = new Set(['text', 'markdown', 'table']);
const KIND_WORD: Record<string, string> = { text: 'code', markdown: 'page', table: 'table', image: 'image', pdf: 'PDF', video: 'video', audio: 'sound', html: 'page', tree: 'archive', site: 'site', download: 'file' };

/** Where downloads go: --out, else ./out/ (the chat's folder). */
const outDir = (ctx: Ctx) => path.resolve(ctx.io.cwd ?? process.cwd(), ctx.flags.out ?? 'out');

/** `files view <name>`: the same answer the console's Viewer draws. A website in a zip a person sent: its files, then the
 *  server's question (default no); with no one to ask (no terminal, --json) no link, and how to say yes (--yes). */
async function view(ctx: Ctx, id: string, name: string): Promise<number> {
  const { ui, io } = ctx;
  const ask = (openSite: boolean): Promise<ViewAnswer> => viewConversationFile(client(ctx), id, name, ctx.flags.path, { openSite });
  const hints = { entry: `aka conversation ${id} files view ${name} --path <file>`, more: `aka conversation ${id} files download ${name}` };
  const a = await ask(ctx.flags.yes === true);
  const code = await showView(ctx, a, hints);
  const offer = a.siteOffer;
  if (code || !offer) return code;
  if (ctx.flags.json || io.interactive === false) {
    const said = ui.grey(words('files.site.howYes', 'cli', { command: `aka conversation ${id} files view ${name} --yes` }));
    // --json: the answer alone on stdout
    if (ctx.flags.json) io.err(`${said}\n`);
    else io.out(`\n  ${ui.needs(offer.title)}\n  ${ui.grey(offer.text)}\n  ${said}\n`);
    return 0;
  }
  io.out(`\n  ${ui.grey(offer.text)}\n`);
  if (!(await confirm(ctx, offer.title, { no: words('files.site.noLink', 'cli') }))) return 0;
  return showView(ctx, await ask(true), hints);
}

/**
 * A Viewer answer in the terminal, as the console's Viewer draws it: kind · type · size, the note, the skipped renderers;
 * text, markdown and tables printed; a site's preview link (`--open` opens it); an archive's files; anything else saved to
 * ./out/ (or --out) and opened with --open. One function for every Viewer (a conversation's files, the Repository's), so the
 * terminal and the console never differ. `hints`: how to view a file inside an archive, and where the rest of a long text is.
 */
export async function showView(ctx: Ctx, a: ViewAnswer, hints: { entry: string; more?: string }): Promise<number> {
  const { ui, io } = ctx;
  const c = client(ctx);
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
    io.out(`\n  ${ui.grey(`View one: ${hints.entry}`)}\n`);
    return 0;
  }
  if (PRINTED.has(a.kind)) {
    const text = new TextDecoder().decode(await getBytes(c, a.link, { whenReady: true }));
    const lines = text.split(/\r?\n/);
    const max = 400;
    io.out('\n');
    if (a.kind === 'text') { const w = String(Math.min(lines.length, max)).length; lines.slice(0, max).forEach((l, i) => io.out(`  ${ui.grey(String(i + 1).padStart(w))}  ${l}\n`)); }
    else for (const l of lines.slice(0, max)) io.out(`  ${l}\n`);
    if (lines.length > max) io.out(`  ${ui.grey(`… ${lines.length - max} more lines${hints.more ? `: ${hints.more}` : ''}`)}\n`);
    return 0;
  }
  // a picture, a PDF, a video or sound, a converted page or any other file: saved, then opened when asked
  const html = a.kind === 'html';
  const bytes = await getBytes(c, a.kind === 'download' ? a.download : a.link, { whenReady: true });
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
  // Download all (.zip): one zip made on the spot by the server, folders kept; saved here only
  if (ctx.flags.zip) {
    if (name || !ctx.flags.all) throw ctx.usage('--zip goes with --all: aka conversation <id> files download --all --zip [--out <folder>]');
    const bytes = await conversationZip(c, id, { whenReady: true });
    const dir = outDir(ctx);
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, conversationZipName(id));
    writeFileSync(file, bytes);
    io.out(`  ${ui.ok(DOWNLOAD_ALL_ZIP)} ${ui.grey(`→ ${path.relative(ctx.io.cwd ?? process.cwd(), file) || file} (${size(bytes.length)})`)}\n`);
    return 0;
  }
  const names = name ? [name] : ctx.flags.all ? (await conversationFileList(c, id)).files.map((f) => f.name) : null;
  if (!names) throw ctx.usage('Name a file, or --all for every file of the conversation.');
  if (!names.length) { io.out(`  ${words('files.none', 'cli')}\n`); return 0; }
  const dir = outDir(ctx);
  mkdirSync(dir, { recursive: true });
  let failed = 0;
  for (const n of names) {
    try {
      const bytes = await getFile(c, id, n, { whenReady: true });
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
    if (!r.files.length) { io.out(`  ${words('files.none', 'cli')}\n`); return 0; }
    const wName = Math.max(...r.files.map((f) => f.name.length));
    const wWho = Math.max(...r.files.map((f) => whose(f).length));
    for (const f of r.files) io.out(`  ${padEnd(ui.white(f.name), wName + 2)}${ui.grey(whose(f).padEnd(wWho))}  ${f.saved ? `${words('files.storage.saved', 'cli')} ${f.saved}` : ui.grey(words('files.storage.unsaved', 'cli'))}\n`);
    if (r.files.some((f) => f.save.offered)) io.out(`\n  ${ui.grey(`${words('files.saveToRepository', 'cli')}: aka conversation ${id} files save <name>`)}\n`);
    return 0;
  }
  const [sub, name, ...extra] = rest;
  if (sub === 'send' && name && !extra.length) return send(ctx, id, name);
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
  io.out(`  ${ui.ok(words('files.savedTo', 'cli', { name, path: r.path }))}\n`);
  return 0;
}

/** `files send <file>`: a file on this computer to the conversation, for its agent's tools (video, sound and large files too). */
async function send(ctx: Ctx, id: string, file: string): Promise<number> {
  const cwd = ctx.io.cwd ?? process.cwd();
  const f = readUpload(file, cwd);
  const r = await sendFile(client(ctx), id, { name: f.name, size: f.size, path: path.resolve(cwd, file) });
  if (json(ctx, { name: r.name, size: f.size })) return 0;
  ctx.io.out(`  ${ctx.ui.ok(`Sent ${r.name} (${size(f.size)})`)}\n`);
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
  if (!list.files.length) { io.out(`  ${words('files.none', 'cli')}\n`); return 0; }
  // nothing to delete: the console's button is disabled with this title
  if (!v.offered) { io.out(`  ${ui.grey(`${v.question}: ${words('files.everyFileSaved', 'cli')}`)}\n`); return 0; }
  if (!ctx.flags.yes) {
    io.out(`  ${v.question}\n  ${ui.grey(v.names.join(', '))}\n`);
    if (!(await confirm(ctx, 'Delete?', { no: words('delete.not', 'cli') }))) return 1;
  }
  const r = await deleteUnsavedFiles(c, id);
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(r.deleted.length ? `Deleted ${r.deleted.join(', ')}` : 'Nothing was deleted.')}\n`);
  return 0;
}
