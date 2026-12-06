// `aka agent <name> test [<case>] [--yes] [--json]` (step 2, S2-90): run a test case on an agent for real, the console's Tests ›
// a case › Re-run. The server's estimate first (its words, the same as the console's confirm), then y/N (--yes answers y);
// nothing is spent before yes. Then the run's progress, and each case's verdict when it ends (`aka tests <case> <run>`
// shows the run). With several cases for the agent and none named, the cases are listed: name one (the console re-runs one
// case at a time).
import { usageOf } from '../commands.js';
import { form } from '../grammar.js';
import { ApiError, startTestRun, testJob, testRunEstimate, type TestJobInfo } from '@agentkubeapp/core';
import { client, json, type Ctx } from './context.js';

const USAGE = usageOf('test');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function test(ctx: Ctx): Promise<number> {
  const [, agent, name] = ctx.words;
  if (!agent || ctx.words.length > 3) throw ctx.usage(USAGE);
  const { ui, io } = ctx;
  const c = client(ctx);
  const plain = (e: unknown) => (e instanceof ApiError ? new Error(e.message) : e);
  const est = await testRunEstimate(c, agent, name).catch((e: unknown) => { throw plain(e); });
  if (!name && est.cases.length > 1) {
    if (json(ctx, { agent, cases: est.cases, needCase: true })) return 2;
    io.out(`  ${agent} has ${est.cases.length} test cases: ${est.cases.join(', ')}.\n  Name one: ${ui.white(form.agent(agent, 'test', '<case>'))}\n`);
    return 2;
  }
  const one = name ?? est.cases[0];
  if (!ctx.flags.yes) {
    if (ctx.flags.json) throw ctx.usage('--json needs --yes (the run spends model calls; confirm it with --yes)');
    io.out(`  ${est.confirm}\n`);
    const a = ((await io.ask(`  ${ui.needs('Run it?')} ${ui.grey('[y/N]')} `)) ?? '').trim().toLowerCase();
    if (a !== 'y' && a !== 'yes') { io.out(`  ${ui.grey('Not run. Nothing was spent.')}\n`); return 1; }
  }
  let { job } = await startTestRun(c, agent, one).catch((e: unknown) => { throw plain(e); });
  if (!ctx.flags.json) io.out(`  Running ${one} on ${agent}…\n`);
  while (job.status === 'running') {
    await sleep(2000);
    job = (await testJob(c, job.id).catch((e: unknown) => { throw plain(e); })).job;
  }
  if (json(ctx, { job })) return job.status === 'done' ? 0 : 1;
  io.out(result(ctx, job));
  return job.status === 'done' && job.runs.every((r) => r.verdict !== 'fail') ? 0 : 1;
}

function result(ctx: Ctx, job: TestJobInfo): string {
  const { ui } = ctx;
  const lines = job.runs.map((r) => `  ${r.verdict === 'fail' ? ui.fail('failed') : ui.ok('passed')}  ${r.case}  ${ui.grey(`(aka tests ${r.case} ${r.id})`)}`);
  for (const e of job.errors) lines.push(`  ${ui.grey(e)}`);
  if (!job.runs.length) lines.unshift(`  ${ui.fail('Not run.')}`);
  return `${lines.join('\n')}\n`;
}
