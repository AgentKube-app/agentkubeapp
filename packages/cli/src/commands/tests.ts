// `aka tests [--agent <name>]` (§12.1): the test cases and their last recorded run. Running them is `aka test` (not
// available yet).
// Capability 25: the pass or fail is the server's one verdict (a run passes only if no use check failed and, when it built
// the agent, every build check passed), as the Tests page counts it; the last run is the newest by start time, then run
// number (spec `newestRun`). ➕ `aka tests <case>` (Tests › a case: its file, agents and history) and `aka tests <case>
// <run>` (a run: its status line and checks), read-only.
import { table } from '../ui/layout.js';
import { TESTS_NOT_ON, failedChecks, newestRun, testCase, testCases, testPasses, testRun, words, type TestRunSummary } from '@agentkubeapp/core';
import { SYM } from '../ui/index.js';
import { client, fields, json, plural, rows, str, when, type Ctx } from './context.js';

const USAGE = 'Usage: aka tests [--agent <name>] [--json] | aka tests <case> [<run>] [--json]';
/** The server's verdict; an older server's summary is counted by the same rule here. */
const passes = (r: TestRunSummary) => (typeof r.passed === 'boolean' ? r.passed : testPasses(r));

export async function tests(ctx: Ctx): Promise<number> {
  if (ctx.words.length > 3) throw ctx.usage(USAGE);
  const [, name, runId] = ctx.words;
  const c = client(ctx);
  const r = await testCases(c);
  const { ui, io } = ctx;
  if (r.enabled === false) {
    if (json(ctx, { enabled: false, cases: [] })) return 0;
    io.out(`  ${ui.grey(TESTS_NOT_ON)}\n`);
    return 0;
  }
  if (name && runId) return await oneRun(ctx, name, runId);
  if (name) return await oneCase(ctx, name);
  const agent = ctx.flags.agent;
  const runs = (r.runs ?? []).filter((x) => !agent || x.agent === agent);
  const last = new Map<string, TestRunSummary>();
  for (const run of runs) { const cur = last.get(run.case); last.set(run.case, cur ? newestRun([cur, run])! : run); }
  // A case has no agent of its own; with --agent, the cases that agent has runs for.
  const cases = (r.cases ?? []).filter((x) => !agent || last.has(x.name));
  if (json(ctx, { enabled: true, cases: cases.map((x) => ({ ...x, lastRun: last.get(x.name) ?? null })) })) return 0;
  if (!cases.length) { io.out(`  ${agent ? `No test cases for ${agent} yet.` : `${words('tests.noCases', 'cli')}.`}\n`); return 0; }
  io.out(`${table(ui, [{ head: 'CASE', style: ui.white }, { head: 'RESULT' }, { head: 'LAST RUN', style: ui.grey }, { head: 'KIND · SET · CHECKS', style: ui.grey }], cases.map((x) => {
    const run = last.get(x.name);
    const meta = [x.kind, x.set].filter(Boolean).map(String);
    if (!run) return [x.name, ui.grey(words('tests.neverRun', 'cli')), '', meta.join(' · ')];
    const checks = Number(run.useTotal ?? 0);
    const verdict = passes(run) ? ui.green(`${SYM.ok} ${words('tests.passed', 'cli')}`) : ui.red(`${SYM.fail} ${words('tests.failed', 'cli', { n: failedChecks(run) })}`);
    return [x.name, verdict, when(run.startedAt), [...meta, plural(checks, 'check')].join(' · ')];
  })).join('\n')}\n`);
  return 0;
}

/** Tests › a case: the file, the agents (persistent or copy, as the console words them) and the history, newest first. */
async function oneCase(ctx: Ctx, name: string): Promise<number> {
  const v = await testCase(client(ctx), name);
  if (json(ctx, v)) return 0;
  const { ui, io } = ctx;
  const runs = [...v.runs].sort((a, b) => Number(b.itemOrder ?? 0) - Number(a.itemOrder ?? 0) || Number(b.run ?? 0) - Number(a.run ?? 0));
  const agents = [...new Set(runs.map((r) => r.agent))].sort();
  io.out(`${ui.white(name)}\n\n`);
  io.out(fields(ui, [
    ['File', v.file === null ? ui.grey(words('tests.noFile', 'cli', { name })) : `tests/${name}.yaml`],
    ['Agents', agents.length ? agents.map((a) => { const n = runs.filter((r) => r.agent === a).length; return `${a} ${ui.grey(`· ${/-1$/.test(a) ? 'persistent' : 'copy'} · ${plural(n, 'run')}`)}`; }).join(', ') : ui.grey(words('tests.noRuns', 'cli'))],
  ]));
  if (v.file !== null) io.out(`\n${v.file.replace(/\s+$/, '').split('\n').map((l) => `    ${ui.grey(l)}`).join('\n')}\n`);
  if (!runs.length) return 0;
  io.out(`\n  ${ui.grey('History')}\n`);
  const pill = (state: 'pass' | 'fail' | 'reused' | 'none' | 'skipped', part: string, failed: number) => (state === 'none' ? `${part} –` : state === 'reused' ? 'reused' : state === 'pass' ? `${SYM.ok} ${part}` : state === 'fail' ? `${SYM.fail} ${part} ${failed}` : part);
  io.out(rows(ui, runs.map((r): [string, string] => {
    const bt = Number(r.buildTotal ?? 0), bp = Number(r.buildPass ?? 0), ut = Number(r.useTotal ?? 0), up = Number(r.usePass ?? 0), uf = Number(r.useFail ?? 0), us = Number(r.useSkipped ?? 0);
    const build = pill(!r.built ? 'reused' : bt === 0 ? 'none' : bt - bp > 0 ? 'fail' : 'pass', 'Build', bt - bp) + (r.built ? ` ${bp}/${bt}` : '');
    const use = pill(ut === 0 ? 'none' : uf > 0 ? 'fail' : up === 0 && us > 0 ? 'skipped' : 'pass', 'Use', uf) + ` ${up}/${ut}${us ? ` · ${us} skipped` : ''}`;
    const verdict = passes(r) ? ui.green(`${SYM.ok} ${words('tests.passed', 'cli')}`) : ui.red(`${SYM.fail} ${words('tests.failed', 'cli', { n: failedChecks(r) })}`);
    return [str(r.id), `${ui.grey([str(r.itemLabel), `run ${str(r.run)}`, r.agent, when(r.startedAt), build, use, money(r.cost), `${r.calls ?? '–'} calls`].join(' · '))} · ${verdict}`];
  })));
  return 0;
}

const money = (n: unknown) => (typeof n === 'number' ? `$${n.toFixed(n < 1 ? 3 : 2)}` : '–');

/** Tests › a case › a run: the run's line, the console's status line and its checks (build, then use). */
async function oneRun(ctx: Ctx, name: string, id: string): Promise<number> {
  const run = await testRun(client(ctx), id);
  if (run.case !== name) throw ctx.usage(`Run ${id} is a run of ${run.case}, not ${name}. Run aka tests ${run.case} ${id}.`);
  if (json(ctx, run)) return 0;
  const { ui, io } = ctx;
  const failed = run.checks.some((x) => x.status === 'fail');
  io.out(`${ui.white(words('tests.runTitle', 'cli', { case: run.title || run.case, run: run.run }))}\n`);
  io.out(`  ${ui.grey([run.agent, run.itemLabel, when(run.startedAt), `${money(run.usage?.cost)} · ${run.usage?.calls ?? '–'} calls`].join(' · '))}\n`);
  io.out(`  ${failed ? ui.red(`${SYM.fail} ${words('tests.checkFailed', 'cli')}`) : ui.green(`${SYM.ok} ${words('tests.everyCheckPassed', 'cli')}`)}\n`);
  for (const part of ['build', 'use'] as const) {
    const cs = run.checks.filter((x) => x.part === part);
    if (!cs.length) continue;
    io.out(`\n  ${ui.grey(part === 'build' ? 'Build checks' : 'Use checks')}\n`);
    for (const x of cs) {
      const label = typeof x.spec === 'string' && x.spec.trim() ? x.spec : x.type;
      const mark = x.status === 'pass' ? ui.green(SYM.ok) : x.status === 'fail' ? ui.red(SYM.fail) : ui.grey('–');
      const why = x.status === 'fail' ? x.evidence : x.status === 'skipped' ? `skipped${x.evidence ? ` · ${x.evidence}` : ''}` : undefined;
      io.out(`    ${mark} ${label}${why ? ui.grey(` · ${why}`) : ''}\n`);
    }
  }
  if (run.errors?.length) io.out(`\n  ${ui.red(run.errors.join(' · '))}\n`);
  return 0;
}
