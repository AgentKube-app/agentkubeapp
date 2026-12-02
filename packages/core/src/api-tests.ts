// Test cases and their recorded runs (api-operations.md §13). Running a suite is not an API yet.
// Capability 25: each run carries the server's verdict (`passed`, `verdict`); a case's history and one run, as the console's
// Tests › a case and a run read them. The rules (the verdict, the newest run) are spec's.
import type { Client } from './client.js';
export { failedChecks, newestRun, testPasses, testVerdict, verdictText, TESTS_NOT_ON, type TestVerdict } from '@agentkubeapp/spec';

export interface TestCaseSummary { name: string; title?: string; kind?: string; set?: string; file?: string; [k: string]: unknown }
export interface TestRunSummary {
  id: string; case: string; agent: string; run?: number; startedAt?: string; item?: string; itemLabel?: string; itemOrder?: number; built?: boolean;
  usePass?: number; useFail?: number; useSkipped?: number; useTotal?: number; buildPass?: number; buildTotal?: number; cost?: number; calls?: number;
  passed?: boolean; verdict?: 'pass' | 'fail' | 'none'; [k: string]: unknown;
}
export interface TestsView { enabled?: boolean; cases?: TestCaseSummary[]; runs?: TestRunSummary[]; [k: string]: unknown }
/** GET /api/tests/cases/:name: the case's file (null: none in the repository) and its runs. */
export interface TestCaseView { case: string; file: string | null; runs: TestRunSummary[] }
/** GET /api/tests/runs/:id: one run, whole. */
export interface TestRunView {
  id: string; case: string; title?: string; agent: string; run: number; item: string; itemLabel: string; built: boolean; startedAt: string; endedAt?: string;
  turns: Array<{ n: number | string; kind: string; person?: string; agent?: string; tools?: Array<{ name: string; ok?: boolean; error?: string }> }>;
  checks: Array<{ part: 'build' | 'use'; type: string; spec?: unknown; status: 'pass' | 'fail' | 'skipped'; evidence?: string; turn?: number }>;
  usage?: { cost?: number; calls?: number }; errors?: string[]; [k: string]: unknown;
}

/** GET /api/tests. */
export const testCases = (c: Client) => c.request<TestsView>('GET', '/api/tests');
/** GET /api/tests/cases/:name. */
export const testCase = (c: Client, name: string) => c.request<TestCaseView>('GET', `/api/tests/cases/${encodeURIComponent(name)}`);
/** GET /api/tests/runs/:id. */
export const testRun = (c: Client, id: string) => c.request<TestRunView>('GET', `/api/tests/runs/${encodeURIComponent(id)}`);

// Step 2 (S2-90): running a case for real, the estimate first and a confirmed start (the console's Re-run).
export interface TestRunEstimateInfo { agent: string; cases: string[]; confirm: string; estimate: { total: number | null; unpriced: boolean; text: string; cases: Array<{ case: string; messages: number; cost: number | null; unpriced: boolean; basis: string }> } }
export interface TestJobInfo { id: string; agent: string; cases: string[]; status: 'running' | 'done' | 'failed'; done: number; total: number; runs: Array<{ case: string; id: string; verdict: 'pass' | 'fail' | 'none' }>; errors: string[]; startedAt: string; endedAt?: string; estimate: string }
/** GET /api/tests/run?agent=&case=: what a run would do and its estimated cost (nothing is spent). */
export const testRunEstimate = (c: Client, agent: string, testCase?: string) => c.request<TestRunEstimateInfo>('GET', `/api/tests/run?agent=${encodeURIComponent(agent)}${testCase ? `&case=${encodeURIComponent(testCase)}` : ''}`);
/** POST /api/tests/run: starts a confirmed run. */
export const startTestRun = (c: Client, agent: string, testCase?: string) => c.request<{ job: TestJobInfo }>('POST', '/api/tests/run', { agent, ...(testCase ? { case: testCase } : {}), confirm: true });
/** GET /api/tests/jobs/:id: the run's progress. */
export const testJob = (c: Client, id: string) => c.request<{ job: TestJobInfo }>('GET', `/api/tests/jobs/${encodeURIComponent(id)}`);
