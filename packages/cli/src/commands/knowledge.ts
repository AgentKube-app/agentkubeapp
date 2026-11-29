// `aka knowledge`, `aka knowledge add <file…>`, `aka knowledge test "<question>"` (§13). `knowledge refresh` is in cli.ts.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { knowledgeJob, knowledgeSources, testKnowledge, uploadKnowledge, type Client, type IndexJob } from '@agentkubeapp/core';
import { SYM } from '../ui/index.js';
import { ago, client, json, plural, rows, str, type Ctx } from './context.js';

/** How long `knowledge add` waits for the index job, and how often it asks. */
export const INDEX_WAIT = { totalMs: 120_000, everyMs: 1000 };

export async function knowledge(ctx: Ctx): Promise<number> {
  const sub = ctx.words[1];
  if (sub === 'add') return await add(ctx);
  if (sub === 'test') return await test(ctx);
  if (sub) throw ctx.usage('Usage: aka knowledge [add <file>… | test "<question>" | refresh <source>]');
  const r = await knowledgeSources(client(ctx));
  if (json(ctx, r)) return 0;
  const { ui, io } = ctx;
  const list = r.sources ?? [];
  if (!list.length) { io.out(`  No knowledge sources yet. ${ui.grey('aka knowledge add <file>')}\n`); return 0; }
  io.out(rows(ui, list.map((s): [string, string] => {
    const where = s.kind === 'website' ? str(s.url).replace(/^https?:\/\//, '').replace(/\/$/, '') : str(s.path);
    const count = s.documents !== undefined ? plural(Number(s.documents), s.kind === 'website' ? 'page' : 'file') : '';
    const indexed = s.lastIndexed ? `indexed ${ago(s.lastIndexed)}` : '';
    const meta = [s.kind, where, count, indexed].filter(Boolean).join(' · ');
    const state = s.status === 'indexed' ? ui.green(SYM.ok) : s.status === 'failed' ? ui.red(`${SYM.fail} failed`) : s.status === 'indexing' ? ui.grey(`indexing${SYM.working}`) : ui.grey(s.status === 'new' ? 'not indexed' : str(s.status));
    return [str(s.name ?? s.id), `${ui.grey(meta)}   ${state}`];
  })));
  return 0;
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
    try { return { name: path.basename(f), content: readFileSync(f, 'utf8') }; } catch { throw ctx.usage(`Can't read ${f}.`); }
  });
  const c = client(ctx);
  const { ui, io } = ctx;
  const started = Date.now();
  const r = await uploadKnowledge(c, files);
  const job = r.job ? await waitFor(c, r.job) : undefined;
  if (json(ctx, { ...r, ...(job ? { job } : {}) })) return job?.status === 'failed' ? 1 : 0;
  for (const s of r.skipped ?? []) io.out(`  ${ui.fail(`Not added: ${s}`)} ${ui.grey('· the API does not read this file type (.md .txt .html .csv .json)')}\n`);
  if (!r.files?.length) return 1;
  const done = !job ? '' : job.status === 'done' ? ` ${ui.green(`${SYM.ok} done in ${Math.max(1, Math.round((Date.now() - started) / 1000))}s`)}` : job.status === 'failed' ? ` ${ui.red(`${SYM.fail} ${str(job.error) || 'indexing failed'}`)}` : ` ${ui.grey('still indexing; aka knowledge shows when it is done')}`;
  io.out(`  ${ui.ok(`Uploaded ${r.files.map((f) => path.basename(f)).join(', ')}`)} ${ui.grey(`· ${str(r.source)} · indexing${SYM.working}`)}${done}\n`);
  return job?.status === 'failed' ? 1 : 0;
}

async function test(ctx: Ctx): Promise<number> {
  const query = ctx.words.slice(2).join(' ').trim();
  if (!query) throw ctx.usage('Usage: aka knowledge test "<question>"');
  const r = await testKnowledge(client(ctx), query);
  if (json(ctx, r)) return 0;
  const { ui, io } = ctx;
  const ps = r.passages ?? [];
  if (!ps.length) { io.out(`  ${ui.fail('No passages found.')} ${ui.grey('· aka knowledge lists the sources')}\n`); return 1; }
  const where = (p: { source: string; path?: string }) => { const rel = str(p.path).replace(/^\/+|\/+$/g, ''); return rel ? `${p.source}/${rel}` : p.source; };
  const top = ps.slice(0, 3).map((p) => `${where(p)}${typeof p.score === 'number' ? ` (${p.score.toFixed(2)})` : ''}`);
  io.out(`  ${ui.ok(plural(ps.length, 'passage'))} ${ui.grey(`· ${top.join(', ')}${ps.length > 3 ? ', …' : ''}`)}\n`);
  return 0;
}
