// `aka knowledge` (§16): the sources as Settings › Knowledge lists them, `add <file>…` (Upload documents), `add-source`
// (Add source), `remove`, `refresh <source>` (a source's Refresh) and `refresh --all` (Index now), `refresh-schedule`
// (a source's Refresh choice), `test "<question>"` and `check` (Check the setup). Every rule and word comes from the server.
import { table } from '../ui/layout.js';
import path from 'node:path';
import {
  addKnowledgeSource, indexAllKnowledge, indexKnowledgeSource, knowledgeCheck, knowledgeJob, knowledgeSources, removeKnowledgeSource, testKnowledge, updateKnowledgeSource, uploadKnowledge, words,
  type Client, type IndexJob, type KnowledgeList, type KnowledgeSourceInfo,
} from '@agentkubeapp/core';
import { SYM } from '../ui/index.js';
import { ago, client, confirm, json, plural, readLocal, rows, str, type Ctx } from './context.js';

/** How long `knowledge add` waits for the index job, and how often it asks. */
export const INDEX_WAIT = { totalMs: 120_000, everyMs: 1000 };
const USAGE = 'Usage: aka knowledge [add <file>… | add-source <url|folder> | remove <source> | refresh <source>|--all | refresh-schedule <source> manual|daily|weekly | test "<question>" | check]';
const REFRESH = ['manual', 'daily', 'weekly'];

export async function knowledge(ctx: Ctx): Promise<number> {
  const sub = ctx.words[1];
  if (sub === 'add') return await add(ctx);
  if (sub === 'add-source') return await addSource(ctx);
  if (sub === 'remove') return await remove(ctx);
  if (sub === 'refresh') return await refresh(ctx);
  if (sub === 'refresh-schedule') return await schedule(ctx);
  if (sub === 'test') return await test(ctx);
  if (sub === 'check') return await check(ctx);
  if (sub) throw ctx.usage(USAGE);
  // capability 16 (D4): as Settings › Knowledge, every project (no project header), each source labelled with its project;
  // --project narrows it to that project's and the organization's (the header)
  const r = await knowledgeSources(client(ctx), { everyProject: !ctx.flags.project });
  if (json(ctx, r)) return 0;
  const { ui, io } = ctx;
  // the console's banner when knowledge cannot embed, and the "model changed, index again" notice (D5)
  if (r.embeddings && r.embeddings.state !== 'ready') io.out(`  ${ui.needs(r.embeddings.message)}\n\n`);
  if (r.embeddingChange?.message) io.out(`  ${ui.needs(r.embeddingChange.message)}\n\n`);
  const list = r.sources ?? [];
  if (!list.length) { io.out(`  ${words('knowledge.noSources', 'cli')} ${ui.grey('aka knowledge add <file> · aka knowledge add-source <url|folder>')}\n`); return 0; }
  io.out(`${table(ui, [{ head: 'SOURCE', style: ui.white }, { head: 'STATE' }, { head: 'WHAT AND WHERE' }], list.map((s) => {
    const where = s.kind === 'website' ? `${str(s.url).replace(/^https?:\/\//, '').replace(/\/$/, '')}${s.include && s.include !== '/' ? s.include : ''}` : str(s.path);
    const count = s.documents ? plural(Number(s.documents), s.kind === 'website' ? 'page' : 'file') : '';
    const indexed = s.lastIndexed ? `indexed ${ago(s.lastIndexed)}` : '';
    const project = s.inProject ? `project ${s.inProject}` : '';
    const meta = [s.kind, where, count, s.refresh, indexed, project].filter(Boolean).join(' · ');
    const state = s.status === 'indexed' ? ui.green(SYM.ok) : s.status === 'failed' ? ui.red(`${SYM.fail} ${words('knowledge.failed', 'cli')}`) : s.status === 'indexing' ? ui.grey(`indexing${SYM.working}`) : s.status === 'stale' ? ui.amber(words('knowledge.stale', 'cli')) : ui.grey(s.status === 'new' ? 'not indexed' : str(s.status));
    return [str(s.name ?? s.id), state, ui.grey(meta)];
  })).join('\n')}\n`);
  return 0;
}

/** A source by id, else by name (as `refresh` always found it), among the sources the caller lists. */
async function sourceNamed(ctx: Ctx, c: Client, word: string): Promise<{ source: KnowledgeSourceInfo; list: KnowledgeList }> {
  const list = await knowledgeSources(c, { everyProject: !ctx.flags.project });
  const found = (list.sources ?? []).find((s) => s.id === word || s.name === word);
  // not found is not a usage mistake: exit 1 (the tester's item 6)
  if (!found) throw new Error(`No knowledge source ${word}.`);
  return { source: found, list };
}

async function waitFor(c: Client, job: IndexJob): Promise<IndexJob> {
  const until = Date.now() + INDEX_WAIT.totalMs;
  let cur = job;
  while (cur.status === 'running' && Date.now() < until) {
    cur = await knowledgeJob(c, job.id);
    if (cur.status === 'running') await new Promise((r) => setTimeout(r, INDEX_WAIT.everyMs));
  }
  return cur;
}

async function add(ctx: Ctx): Promise<number> {
  const names = ctx.words.slice(2);
  if (!names.length) throw ctx.usage('Usage: aka knowledge add <file>…');
  const files = names.map((f) => {
    return { name: path.basename(f), content: readLocal(ctx, f, { message: `Can't read ${f}.` }) };
  });
  const c = client(ctx);
  const { ui, io } = ctx;
  const started = Date.now();
  const r = await uploadKnowledge(c, files);
  const job = r.job ? await waitFor(c, r.job) : undefined;
  if (json(ctx, { ...r, ...(job ? { job } : {}) })) return job?.status === 'failed' ? 1 : 0;
  // D3: why a file was skipped is the server's text (its one upload rule)
  for (const s of r.skipped ?? []) io.out(`  ${ui.fail(`Not added: ${s}`)}${r.skippedReason ? ` ${ui.grey(`· ${r.skippedReason}`)}` : ''}\n`);
  if (!r.files?.length) return 1;
  const done = !job ? '' : job.status === 'done' ? ` ${ui.green(`${SYM.ok} done in ${Math.max(1, Math.round((Date.now() - started) / 1000))}s`)}` : job.status === 'failed' ? ` ${ui.red(`${SYM.fail} ${str(job.error) || words('knowledge.indexingFailed', 'cli')}`)}` : ` ${ui.grey('still indexing; aka knowledge shows when it is done')}`;
  io.out(`  ${ui.ok(`Uploaded ${r.files.map((f) => path.basename(f)).join(', ')}`)} ${ui.grey(`· ${str(r.source)} · indexing${SYM.working}`)}${done}\n`);
  return job?.status === 'failed' ? 1 : 0;
}

/** Add source: a website (an http(s) address) or a folder; the id and refresh as the console's form (server's defaults). */
async function addSource(ctx: Ctx): Promise<number> {
  const where = ctx.words[2];
  const { flags, ui, io } = ctx;
  const usage = 'Usage: aka knowledge add-source <url|folder> [--id <id>] [--include <path>] [--refresh manual|daily|weekly]';
  if (!where || ctx.words.length > 3) throw ctx.usage(usage);
  if (flags.refresh !== undefined && !REFRESH.includes(flags.refresh)) throw ctx.usage(`--refresh is manual, daily or weekly. ${usage}`);
  const website = /^https?:\/\//i.test(where);
  if (!website && flags.include) throw ctx.usage(`--include is for a website. ${usage}`);
  const c = client(ctx);
  // without --id / --refresh the server gives the console form's id (from the address or folder) and refresh (weekly)
  const r = await addKnowledgeSource(c, {
    ...(flags.id?.trim() ? { id: flags.id.trim() } : {}),
    kind: website ? 'website' : 'folder',
    ...(flags.refresh ? { refresh: flags.refresh } : {}),
    ...(website ? { url: where, ...(flags.include ? { include: flags.include } : {}) } : { path: where }),
    formDefaults: true,
  });
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(r.message ?? `Added ${str(r.source.name ?? r.source.id)}`)}\n`);
  return 0;
}

async function remove(ctx: Ctx): Promise<number> {
  const word = ctx.words.slice(2).join(' ').trim();
  if (!word) throw ctx.usage('Usage: aka knowledge remove <source> [--yes]');
  const c = client(ctx);
  const { ui, io } = ctx;
  const { source: s, list } = await sourceNamed(ctx, c, word);
  const name = str(s.name ?? s.id);
  // refuse first, as the console's faded Remove does: the server says whether this person may remove (`can.remove`)
  if (list.can?.remove && !list.can.remove.allowed) { io.err(`${ui.fail(list.can.remove.title ?? 'Remove · not allowed')}\n`); return 1; }
  if (!ctx.flags.yes) {
    // the console's confirm, as y/N
    io.out(`  ${words('knowledge.removeQuestion', 'cli', { name })}\n`);
    if (!(await confirm(ctx, 'Remove?', { no: 'Not removed.' }))) return 1;
  }
  const r = await removeKnowledgeSource(c, s.id);
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(r.message ?? `Removed ${name}`)}\n`);
  return 0;
}

async function refresh(ctx: Ctx): Promise<number> {
  const word = ctx.words.slice(2).join(' ').trim();
  const { ui, io } = ctx;
  if (ctx.flags.all) {
    if (word) throw ctx.usage('Usage: aka knowledge refresh <source> | --all');
    // Index now (D8): one server action over every source the caller lists (as Settings › Knowledge)
    const r = await indexAllKnowledge(client(ctx), { everyProject: !ctx.flags.project });
    if (json(ctx, r)) return 0;
    io.out(`  ${r.started ? ui.ok(r.message) : ui.grey(r.message)}${r.started ? ui.grey(` · ${plural(r.started, 'source')}`) : ''}\n`);
    return 0;
  }
  if (!word) throw ctx.usage('Usage: aka knowledge refresh <source> | --all');
  const c = client(ctx);
  const { source: s } = await sourceNamed(ctx, c, word);
  // a failed source's button is the console's Retry: the call says so (the refusal then names Retry, as the console's title)
  const { job } = await indexKnowledgeSource(c, s.id, { retry: s.status === 'failed' });
  if (json(ctx, { job })) return 0;
  io.out(`${words('knowledge.indexingName', 'cli', { name: str(s.name ?? s.id), job: job?.id ? ` (job ${String(job.id)})` : '' })}\n`);
  return 0;
}

async function schedule(ctx: Ctx): Promise<number> {
  const usage = 'Usage: aka knowledge refresh-schedule <source> manual|daily|weekly';
  const [, , word, every, ...extra] = ctx.words;
  if (!word || !every || extra.length) throw ctx.usage(usage);
  if (!REFRESH.includes(every)) throw ctx.usage(`The refresh is manual, daily or weekly. ${usage}`);
  const c = client(ctx);
  const { source: s } = await sourceNamed(ctx, c, word);
  const r = await updateKnowledgeSource(c, s.id, { refresh: every });
  if (json(ctx, r)) return 0;
  ctx.io.out(`  ${ctx.ui.ok(`${str(r.source.name ?? r.source.id ?? s.id)} · refresh ${str(r.source.refresh ?? every)}`)}\n`);
  return 0;
}

async function test(ctx: Ctx): Promise<number> {
  const query = ctx.words.slice(2).join(' ').trim();
  if (!query) throw ctx.usage('Usage: aka knowledge test "<question>"');
  return passagesFound(ctx, await testKnowledge(client(ctx), query));
}

/** 2-10: Agent › Knowledge › Test a question: the same question, over the sources this agent reads (the console sends
 *  their ids; none: every source, as there). */
export async function agentKnowledgeTest(ctx: Ctx, query: string, sources: string[]): Promise<number> {
  return passagesFound(ctx, await testKnowledge(client(ctx), query, sources));
}

async function passagesFound(ctx: Ctx, r: Awaited<ReturnType<typeof testKnowledge>>): Promise<number> {
  if (json(ctx, r)) return 0;
  const { ui, io } = ctx;
  const ps = r.passages ?? [];
  if (!ps.length) { io.out(`  ${ui.fail(words('knowledge.noPassage', 'cli'))} ${ui.grey('· aka knowledge lists the sources')}\n`); return 1; }
  const where = (p: { source: string; path?: string }) => { const rel = str(p.path).replace(/^\/+|\/+$/g, ''); return rel ? `${p.source}/${rel}` : p.source; };
  const top = ps.slice(0, 3).map((p) => `${where(p)}${typeof p.score === 'number' ? ` (${p.score.toFixed(2)})` : ''}`);
  io.out(`  ${ui.ok(plural(ps.length, 'passage'))} ${ui.grey(`· ${top.join(', ')}${ps.length > 3 ? ', …' : ''}`)}\n`);
  return 0;
}

/** Check the setup (D6): the server's four checks with their labels; exit 1 when one fails. */
async function check(ctx: Ctx): Promise<number> {
  if (ctx.words.length > 2) throw ctx.usage('Usage: aka knowledge check');
  const r = await knowledgeCheck(client(ctx));
  const bad = r.checks.some((x) => !x.ok);
  if (json(ctx, r)) return bad ? 1 : 0;
  const { ui, io } = ctx;
  io.out(rows(ui, r.checks.map((x): [string, string] => [`${x.ok ? ui.green(SYM.ok) : ui.red(SYM.fail)} ${x.label ?? x.id}`, x.ok ? ui.grey(x.detail) : ui.red(x.fix ? words('knowledge.fix', 'cli', { fix: x.fix }) : x.detail)])));
  return bad ? 1 : 0;
}
