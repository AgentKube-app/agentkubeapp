// Capability 25, Tests: the one test-pass rule and the one "last run" rule, for the server, the
// console and the CLI.
//
// A test case has two kinds of checks: build checks (did the builder make the agent as asked; they count only when that run
// built the agent) and use checks (did the agent behave when we talked to it). A run passes only if no use check failed and,
// when the run built the agent, every build check passed: the Tests page's rule (testsLogic `runPasses`), now the rule of
// Deploy's "tests green", Monitor's "Failed checks" and `aka tests` too.
import { words } from './words.js';

/** What the rules read of a run (a TestRunSummary has every field). */
export interface TestRunCounts {
  built?: boolean;
  buildPass?: number; buildTotal?: number;
  usePass?: number; useFail?: number; useSkipped?: number; useTotal?: number;
}
export type TestVerdict = 'pass' | 'fail' | 'none';

const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** The checks that failed in a run, counted by the rule: every failed use check, and the failed build checks when the run
 *  built the agent (a run that reused an agent has only use checks). */
export function failedChecks(r: TestRunCounts): number {
  return n(r.useFail) + (r.built ? Math.max(0, n(r.buildTotal) - n(r.buildPass)) : 0);
}

/** The verdict of one run: `fail` when a counted check failed; `none` when it counted no check; else `pass`. */
export function testVerdict(r: TestRunCounts): TestVerdict {
  if (failedChecks(r) > 0) return 'fail';
  return n(r.useTotal) + (r.built ? n(r.buildTotal) : 0) > 0 ? 'pass' : 'none';
}

/** Whether a run passes (a run with no checks passes, as the Tests page has always counted it). */
export const testPasses = (r: TestRunCounts): boolean => testVerdict(r) !== 'fail';

/** The newest run: the latest start time, the higher run number when two started at the same time. */
export function newestRun<T extends { startedAt?: string; run?: number }>(runs: readonly T[]): T | undefined {
  let best: T | undefined;
  for (const r of runs) {
    if (!best) { best = r; continue; }
    const a = r.startedAt ?? '', b = best.startedAt ?? '';
    if (a > b || (a === b && n(r.run) > n(best.run))) best = r;
  }
  return best;
}

/** "✓ tests green · run 13" (Deploy) and Monitor's "Failed checks": the newest run's number, and the failed checks of every
 *  run with that number (every case in it), counted by the rule; null when there are no runs. */
export function testsStatus(runs: ReadonlyArray<TestRunCounts & { run: number; startedAt: string }> | undefined): { green: boolean; run: number; fail: number } | null {
  if (!runs?.length) return null;
  const last = newestRun(runs)!;
  const fail = runs.filter((r) => r.run === last.run).reduce((a, r) => a + failedChecks(r), 0);
  return { green: fail === 0, run: last.run, fail };
}

/** The words of a verdict as `aka tests` prints them. */
export const verdictText = (r: TestRunCounts): string => { const f = failedChecks(r); return f ? words('tests.failed', 'cli', { n: f }) : words('tests.passed', 'cli'); };

/** The Tests page's locked line, as the CLI prints it. */
export const TESTS_NOT_ON = words('tests.notOn', 'cli');
