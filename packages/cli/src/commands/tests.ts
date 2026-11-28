// `aka tests [--agent <name>]` (§12.1): the test cases and their last recorded run. Running them is `aka test` (not
// available yet).
import { testCases, type TestRunSummary } from '@agentkubeapp/core';
import { SYM } from '../ui/index.js';
import { client, json, rows, str, when, type Ctx } from './context.js';

export async function tests(ctx: Ctx): Promise<number> {
  if (ctx.words.length > 1) throw ctx.usage('Usage: aka tests [--agent <name>]');
  const r = await testCases(client(ctx));
  const agent = ctx.flags.agent;
  const runs = (r.runs ?? []).filter((x) => !agent || x.agent === agent);
  const last = new Map<string, TestRunSummary>();
  for (const run of runs) { const cur = last.get(run.case); if (!cur || str(run.startedAt) > str(cur.startedAt)) last.set(run.case, run); }
  // A case has no agent of its own; with --agent, the cases that agent has runs for.
  const cases = (r.cases ?? []).filter((c) => !agent || last.has(c.name));
  if (json(ctx, { cases: cases.map((c) => ({ ...c, lastRun: last.get(c.name) ?? null })) })) return 0;
  const { ui, io } = ctx;
  if (r.enabled === false) { io.out(`  ${ui.grey('Tests are not turned on for this workspace.')}\n`); return 0; }
  if (!cases.length) { io.out(`  No test cases${agent ? ` for ${agent}` : ''} yet.\n`); return 0; }
  io.out(rows(ui, cases.map((c): [string, string] => {
    const run = last.get(c.name);
    const meta = [c.kind, c.set].filter(Boolean).map(String);
    if (!run) return [c.name, ui.grey([...meta, 'never run'].join(' · '))];
    const checks = Number(run.useTotal ?? 0);
    meta.push(`${checks} check${checks === 1 ? '' : 's'}`, `last run ${when(run.startedAt)}`);
    const failed = Number(run.useFail ?? 0);
    const verdict = failed ? ui.red(`${SYM.fail} ${failed} failed`) : ui.green(`${SYM.ok} passed`);
    return [c.name, `${ui.grey(`${meta.join(' · ')} ·`)} ${verdict}`];
  })));
  return 0;
}
