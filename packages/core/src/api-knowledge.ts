// Knowledge: sources, uploads, index jobs and a test question (api-operations.md §10).
import type { Client } from './client.js';

export interface KnowledgeSourceInfo { id: string; name?: string; kind?: string; path?: string; url?: string; status?: string; documents?: number; chunks?: number; lastIndexed?: string; [k: string]: unknown }
export interface IndexJob { id: string; source?: string; status?: string; done?: number; total?: number; error?: string; [k: string]: unknown }
export interface Passage { source: string; path?: string; locator?: string; text?: string; score?: number }

/** GET /api/knowledge. */
export const knowledgeSources = (c: Client) => c.request<{ sources?: KnowledgeSourceInfo[]; [k: string]: unknown }>('GET', '/api/knowledge');
/** GET /api/knowledge/jobs/:id. */
export const knowledgeJob = (c: Client, id: string) => c.request<IndexJob>('GET', `/api/knowledge/jobs/${encodeURIComponent(id)}`);
/** POST /api/knowledge/test: the passages a question finds. */
export const testKnowledge = (c: Client, query: string) => c.request<{ passages?: Passage[] }>('POST', '/api/knowledge/test', { query });
/** POST /api/knowledge/uploads (multipart, one `file` field each): the API keeps the file types it reads, re-indexes the
 *  uploads source and says which files it saved and which it skipped. */
export function uploadKnowledge(c: Client, files: Array<{ name: string; content: string }>) {
  const boundary = `----agentkubeapp${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  const quote = (s: string) => s.replace(/["\r\n\\]/g, '_');
  const body = files.map((f) => `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${quote(f.name)}"\r\nContent-Type: application/octet-stream\r\n\r\n${f.content}\r\n`).join('') + `--${boundary}--\r\n`;
  return c.requestText<{ files?: string[]; skipped?: string[]; source?: string; job?: IndexJob }>('POST', '/api/knowledge/uploads', body, `multipart/form-data; boundary=${boundary}`);
}
