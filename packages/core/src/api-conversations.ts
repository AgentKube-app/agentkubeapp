// Past conversations (api-operations.md §6).
import type { Client } from './client.js';

export interface ConversationSummary { id: string; agent?: string; created?: string; updated?: string; preview?: string; title?: string; test?: boolean; channel?: string; tag?: string; environment?: string; [k: string]: unknown }
export interface ConversationView {
  id: string; agent?: string; status?: string; title?: string; test?: boolean; channel?: string; environment?: string;
  transcript?: Array<{ role: string; text?: string; agent?: string; ts?: string; [k: string]: unknown }>;
  keptFiles?: unknown[]; deliverables?: unknown[];
  [k: string]: unknown;
}

/** GET /api/sessions: today the API lists one source at a time (`use`, the default here, or `schedule`). */
export const conversations = (c: Client, o: { agent?: string; source?: string } = {}) => {
  const q = new URLSearchParams({ source: o.source ?? 'use', ...(o.agent ? { agent: o.agent } : {}) });
  return c.request<{ sessions?: ConversationSummary[] }>('GET', `/api/sessions?${q.toString()}`);
};
/** GET /api/sessions/:id: the transcript, status and files. */
export const conversation = (c: Client, id: string) => c.request<ConversationView>('GET', `/api/sessions/${encodeURIComponent(id)}`);
