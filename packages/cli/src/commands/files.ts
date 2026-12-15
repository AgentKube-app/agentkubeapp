// The organization's repository (capability 11, RepositoryFiles): the console's Repository editor.
//   aka files [path] [--json]                        the tree as the console groups it (only what is under `path`)
//   aka files show <path> [--json]                   a file as Rendered shows it, with its badge and language line
//   aka files history <path> [--json]                what the console's History shows for it
//   aka files save <path> --file <local> [--new] [--yes]
//                                                    the editor's Save: the change, the fixed message, then asks
//                                                    (--new: a file not there yet, create-only, where the editor is on)
//   aka files delete <path> [--yes]                  only where the console offers Delete (the Repository offers none)
//   aka files view <path> [--path <file in a zip>] [--open] [--json]
//                                                    the Repository's Viewer (files with no text view): the server's
//                                                    answer, shown as `aka conversation <id> files view` shows one
// The groups, each file's view, who may save, the commit message and every refusal are the server's
// (GET /api/folder?view=org, GET /api/files/<path>?view=1, GET /api/files/<path>?preview=1, PUT /api/files/<path>); nothing
// is worked out here.
import { form } from '../grammar.js';
import { ApiError, createRepositoryFile, featureFlags, lineDiff, repositoryFile, repositoryFolder, saveRepositoryFile, viewRepositoryFile, words, type Client, type FeaturesInfo, type RepoFile, type RepoFolder } from '@agentkubeapp/core';
import { client, confirm, failed, json, readLocal, type Ctx } from './context.js';
import { showView } from './conversation-files.js';

const USAGE = 'Usage: aka files [path] [--json] | aka files show|history <path> [--json] | aka files view <path> [--path <file in a zip>] [--open] [--json] | aka files save <path> --file <local> [--new] [--yes] [--json] | aka files delete <path> [--yes]';
const SAVE_USAGE = 'Usage: aka files save <path> --file <local> [--new] [--yes] [--json]';
const VIEW_USAGE = 'Usage: aka files view <path> [--path <file in a zip>] [--open] [--json]';
const SUBS = new Set(['show', 'history', 'save', 'delete', 'view']);
/** The console's version chip for a file without a host's history: its date, "Nov 30". */
const chip = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };
const under = (p: string, dir: string) => p === dir || p.startsWith(`${dir.replace(/\/+$/, '')}/`);

export async function files(ctx: Ctx): Promise<number> {
  const [, sub, ...rest] = ctx.words;
  if (sub !== undefined && SUBS.has(sub)) {
    const [path, ...more] = rest;
    if (!path || more.length) throw ctx.usage(sub === 'save' ? SAVE_USAGE : sub === 'view' ? VIEW_USAGE : `Usage: aka files ${sub} <path>${sub === 'delete' ? ' [--yes]' : ' [--json]'}`);
    if (sub === 'show') return await show(ctx, path);
    if (sub === 'view') return await showView(ctx, await viewRepositoryFile(client(ctx), path, ctx.flags.path), { entry: `aka files view ${path} --path <file>`, more: `aka files show ${path}` });
    if (sub === 'history') return await history(ctx, path);
    if (sub === 'save') return await save(ctx, path);
    return await remove(ctx, path);
  }
  if (rest.length) throw ctx.usage(USAGE);
  return await tree(ctx, sub);
}

/** The tree grouped as the console's Repository shows it (every group open). */
async function tree(ctx: Ctx, dir: string | undefined): Promise<number> {
  const { ui, io } = ctx;
  const f: RepoFolder = await repositoryFolder(client(ctx));
  const groups = (f.view?.groups ?? []).map((g) => ({ ...g, files: dir ? g.files.filter((p) => under(p, dir)) : g.files })).filter((g) => g.files.length);
  if (json(ctx, dir && f.view ? { ...f, view: { ...f.view, groups } } : f)) return 0;
  io.out(`  ${ui.white('Repository')} ${ui.grey(`· ${dir ? dir : 'the whole organization'}`)}\n\n`);
  if (!groups.length) { io.out(`  ${ui.grey(words('repository.nothingHere', 'cli'))}\n`); return 0; }
  for (const g of groups) {
    io.out(`  ${ui.white(g.label)} ${ui.grey(String(g.files.length))}\n`);
    for (const p of g.files) io.out(`    ${p}${f.view?.binary.includes(p) ? ` ${ui.grey('· no text view')}` : ''}\n`);
  }
  io.out(`\n  ${ui.grey('Open one:')} ${ui.blue('aka files show <path>')}\n`);
  return 0;
}

/** The file's header line as the console's: the path, its version chip, where it is kept; then the language line. */
function header(ctx: Ctx, f: RepoFile): string {
  const { ui } = ctx;
  const v = f.view;
  return `  ${ui.white(f.path)}  ${ui.grey(chip(f.mtime))}${v ? `  ${ui.blue(v.storage)}` : ''}\n${v ? `  ${ui.grey(v.lang)}\n` : ''}`;
}

async function show(ctx: Ctx, path: string): Promise<number> {
  const { ui, io } = ctx;
  const f = await repositoryFile(client(ctx), path);
  if (json(ctx, f)) return 0;
  const v = f.view;
  let out = header(ctx, f);
  if (v?.form) out += `  ${ui.needs(`This file is managed as a form: ${v.form.label}`)} ${ui.grey('(in the console)')}\n`;
  out += '\n';
  if (v?.binary || typeof f.content !== 'string') out += `  ${v?.noTextView ?? ''}\n`;
  else for (const l of f.content.replace(/\n$/, '').split('\n')) out += `  ${/^#/.test(l) ? ui.white(l) : l}\n`;
  const hints: string[] = [];
  // the console shows a file with no text view in its Viewer: here, the command that does the same
  if (v?.binary || typeof f.content !== 'string') hints.push(`  ${ui.grey('View it:')} ${ui.blue(`aka files view ${f.path}`)}`);
  // S2-93: Edit in chat changes the agent file (the same write as Save), so it is offered only to who may save it, as the
  // console fades it for the others
  if (v?.editInChat && v.save.allowed) hints.push(`  ${ui.grey('Edit in chat:')} ${ui.blue(form.editAgent(v.editInChat.agent))}`);
  if (v?.save.offered && v.save.allowed) hints.push(`  ${ui.grey('Change it:')} ${ui.blue(`aka files save ${f.path} --file <local>`)}`);
  if (hints.length) out += `\n${hints.join('\n')}\n`;
  io.out(out);
  return 0;
}

async function history(ctx: Ctx, path: string): Promise<number> {
  const { ui, io } = ctx;
  const f = await repositoryFile(client(ctx), path);
  const h = f.view?.history;
  if (json(ctx, { path: f.path, history: h ?? null })) return 0;
  io.out(`  ${ui.grey(h?.text ?? `No history for ${f.path}.`)}\n`);
  const lc = h?.lastChange;
  if (lc) io.out(`  ${ui.grey('Last change:')} ${lc.by} ${ui.grey(`· v${lc.revisions} · ${lc.commit.slice(0, 7)} · ${chip(lc.at)}`)}\n`);
  return 0;
}

/** The editor's Save with a whole file: who may and the message are the server's view; the change is shown, then asked. */
async function save(ctx: Ctx, path: string): Promise<number> {
  const { ui, io } = ctx;
  const file = ctx.flags.file;
  if (!file) throw ctx.usage(SAVE_USAGE);
  let text: string;
  text = readLocal(ctx, file);
  const c = client(ctx);
  if (ctx.flags.new) return await saveNew(ctx, c, path, text);
  const f = await repositoryFile(c, path);
  const v = f.view;
  if (!v) throw new Error('This server does not say how the Repository saves this file; update it, or save in the console.');
  // the console shows no Save here (no text view, or the editor is off): nothing sent
  if (!v.save.offered) { io.err(`${ui.fail(v.save.why ?? `The console offers no Save for ${f.path}.`)}\n`); return 1; }
  // who may not: the console's faded Save title, nothing sent
  if (!v.save.allowed) { io.err(`${ui.fail(v.save.title)}\n`); return 1; }
  const diff = lineDiff(f.content ?? '', text);
  // the console's Save is off while nothing changed ("No changes")
  // --json: the data only (no words line, no preview)
  if (!diff.length) {
    if (json(ctx, { path: f.path, changed: false })) return 0;
    io.out(`  ${ui.grey(words('repository.nothingToSave', 'cli', { path: f.path }))}\n`); return 0;
  }
  if (!ctx.flags.json) io.out(`  ${ui.white(`Save ${f.path}`)}\n${diff.map((d) => `  ${d.kind === 'del' ? ui.red(d.t) : ui.green(d.t)}\n`).join('')}  ${ui.grey('Message:')} ${v.save.message}\n`);
  if (!(await confirm(ctx, `Save ${f.path}?`, { no: 'Not saved.' }))) return 1;
  const w = await saveRepositoryFile(c, f.path, text, v.save.message);
  if (json(ctx, w)) return 0;
  io.out(`  ${ui.ok(`Saved ${ui.white(w.path)}`)} ${ui.grey('· just now')}\n`);
  for (const d of w.diagnostics ?? []) io.out(`  ${(d.level === 'error' ? ui.fail : ui.amber)(`${d.line ? `Line ${d.line}: ` : ''}${d.message}`)}\n`);
  return 0;
}

/** G1: `--new`, a file that is not there yet (an agent, skill, tool or script file), through the same Save route and its
 *  checks. Only where the Repository editor is on (the console's Save setting); an existing file is refused (save it without
 *  --new), and the write is create-only, so a file made meanwhile is never overwritten. Who may is the server's. */
async function saveNew(ctx: Ctx, c: Client, path: string, text: string): Promise<number> {
  const { ui, io } = ctx;
  try {
    await repositoryFile(c, path);
    io.err(`${ui.fail(words('repository.newExists', 'cli', { path }))}\n`);
    return 1;
  } catch (e) { if (!(e instanceof ApiError) || e.status !== 404) throw e; }
  let f: FeaturesInfo;
  try { f = await featureFlags(c); } catch (e) {
    if (e instanceof ApiError && e.status === 404) { io.err(`${ui.fail(words('repository.newNotAvailable', 'cli'))}\n`); return 1; }
    throw e;
  }
  const editor = (f.effective ?? f.features ?? {})['repository.editor'];
  if (editor !== 'on') { io.err(`${ui.fail(words(editor === 'preview' ? 'repository.newEditorPreview' : 'repository.newEditorOff', 'cli'))}\n`); return 1; }
  const message = words('repository.saveMessage', 'cli');
  // --json: the data only (no preview)
  if (!ctx.flags.json) io.out(`  ${ui.white(`Create ${path}`)}\n${lineDiff('', text).map((d) => `  ${d.kind === 'del' ? ui.red(d.t) : ui.green(d.t)}\n`).join('')}  ${ui.grey('Message:')} ${message}\n`);
  if (!(await confirm(ctx, words('repository.newAsk', 'cli', { path }), { no: 'Not saved.' }))) return 1;
  let w;
  try { w = await createRepositoryFile(c, path, text, message); } catch (e) {
    if (e instanceof ApiError && e.status === 409) { io.err(`${ui.fail(words('repository.newExists', 'cli', { path }))}\n`); return 1; }
    return failed(ctx, e);
  }
  if (json(ctx, w)) return 0;
  io.out(`  ${ui.ok(words('repository.created', 'cli', { path: ui.white(w.path) }))} ${ui.grey('· just now')}\n`);
  for (const d of w.diagnostics ?? []) io.out(`  ${(d.level === 'error' ? ui.fail : ui.amber)(`${d.line ? `Line ${d.line}: ` : ''}${d.message}`)}\n`);
  return 0;
}

/** Delete only where the console offers it; the Repository offers none, so the server's answer says where to go instead. */
async function remove(ctx: Ctx, path: string): Promise<number> {
  const { ui, io } = ctx;
  const f = await repositoryFile(client(ctx), path);
  const d = f.view?.delete;
  io.err(`${ui.fail(d?.text ?? `The console offers no Delete for ${f.path}.`)}\n`);
  return 1;
}
