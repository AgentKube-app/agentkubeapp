// Knowledge: sources, uploads, index jobs and a test question (api-operations.md §10). Capability 16: add, change and remove
// a source, Index now over every source, the setup check, and the list as Settings › Knowledge shows it (every project).
import type { Client } from './client.js';

const enc = encodeURIComponent;
export interface KnowledgeSourceInfo { id: string; name?: string; kind?: string; path?: string; url?: string; include?: string; refresh?: string; status?: string; documents?: number; chunks?: number; lastIndexed?: string; inProject?: string | null; error?: string; [k: string]: unknown }
export interface IndexJob { id: string; source?: string; status?: string; done?: number; total?: number; error?: string; [k: string]: unknown }
export interface Passage { source: string; path?: string; locator?: string; text?: string; score?: number }
/** GET /api/knowledge's answer (the fields the CLI reads). */
export interface KnowledgeList {
  sources?: KnowledgeSourceInfo[];
  embeddings?: { state: 'ready' | 'missing' | 'unsupported'; message: string };
  embeddingChange?: { message: string };
  uploads?: { types: string[]; maxBytes: number | null; skipped: string };
  /** What the caller may do (the console's faded titles when not). */
  can?: { remove?: { allowed: boolean; title?: string }; write?: { allowed: boolean; title?: string } };
  [k: string]: unknown;
}
export interface KnowledgeCheckRow { id: string; ok: boolean; detail: string; fix?: string; label?: string }

/** GET /api/knowledge. `everyProject`: as Settings › Knowledge, no project header (every project the caller sees, each
 *  source labelled `inProject`). */
export const knowledgeSources = (c: Client, o: { everyProject?: boolean } = {}) => (o.everyProject ? c.withProject(undefined) : c).request<KnowledgeList>('GET', '/api/knowledge');
/** GET /api/knowledge/jobs/:id. */
export const knowledgeJob = (c: Client, id: string) => c.request<IndexJob>('GET', `/api/knowledge/jobs/${enc(id)}`);
/** POST /api/knowledge/test: the passages a question finds. */
export const testKnowledge = (c: Client, query: string, sources?: string[]) => c.request<{ passages?: Passage[] }>('POST', '/api/knowledge/test', sources?.length ? { query, sources } : { query });
/** POST /api/knowledge/sources (Add source): a website or folder source, indexed at once. */
export const addKnowledgeSource = (c: Client, body: { id?: string; kind: 'website' | 'folder'; url?: string; include?: string; path?: string; refresh?: string; formDefaults?: boolean }) =>
  c.request<{ source: KnowledgeSourceInfo; job?: IndexJob; message?: string }>('POST', '/api/knowledge/sources', body);
/** PUT /api/knowledge/sources/:id (the refresh choice, or another setting). */
export const updateKnowledgeSource = (c: Client, id: string, patch: Record<string, unknown>) => c.request<{ source: KnowledgeSourceInfo }>('PUT', `/api/knowledge/sources/${enc(id)}`, patch);
/** DELETE /api/knowledge/sources/:id (Remove). */
export const removeKnowledgeSource = (c: Client, id: string) => c.request<{ ok: boolean; message?: string }>('DELETE', `/api/knowledge/sources/${enc(id)}`);
/** POST /api/knowledge/sources/:id/index (one source's Refresh). */
export const indexKnowledgeSource = (c: Client, id: string, o: { retry?: boolean } = {}) => c.request<{ job: IndexJob }>('POST', `/api/knowledge/sources/${enc(id)}/index`, o.retry ? { retry: true } : undefined);
/** POST /api/knowledge/index (Index now): every source the caller lists that is not indexing. `everyProject` as the list. */
export const indexAllKnowledge = (c: Client, o: { everyProject?: boolean } = {}) => (o.everyProject ? c.withProject(undefined) : c).request<{ jobs: IndexJob[]; started: number; message: string }>('POST', '/api/knowledge/index', {});
/** POST /api/knowledge/check (Check the setup): each check, with its label. */
export const knowledgeCheck = (c: Client) => c.request<{ checks: KnowledgeCheckRow[] }>('POST', '/api/knowledge/check', {});
/** POST /api/knowledge/uploads (multipart, one `file` field each): the API keeps the file types it reads, re-indexes the
 *  uploads source and says which files it saved and which it skipped (and why: `skippedReason`). */
export function uploadKnowledge(c: Client, files: Array<{ name: string; content: string }>) {
  const boundary = `----agentkubeapp${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  const quote = (s: string) => s.replace(/["\r\n\\]/g, '_');
  const body = files.map((f) => `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${quote(f.name)}"\r\nContent-Type: application/octet-stream\r\n\r\n${f.content}\r\n`).join('') + `--${boundary}--\r\n`;
  return c.requestText<{ files?: string[]; skipped?: string[]; skippedReason?: string; source?: string; job?: IndexJob }>('POST', '/api/knowledge/uploads', body, `multipart/form-data; boundary=${boundary}`);
}
