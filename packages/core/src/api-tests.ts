// Test cases and their recorded runs (api-operations.md §13). Running a suite is not an API yet.
import type { Client } from './client.js';

export interface TestCaseSummary { name: string; title?: string; kind?: string; set?: string; file?: string; [k: string]: unknown }
export interface TestRunSummary { id: string; case: string; agent: string; run?: number; startedAt?: string; usePass?: number; useFail?: number; useSkipped?: number; useTotal?: number; buildPass?: number; buildTotal?: number; cost?: number; [k: string]: unknown }
export interface TestsView { enabled?: boolean; cases?: TestCaseSummary[]; runs?: TestRunSummary[]; [k: string]: unknown }

/** GET /api/tests. */
export const testCases = (c: Client) => c.request<TestsView>('GET', '/api/tests');
