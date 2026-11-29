// An agent's memory and the facts it proposes to remember (api-operations.md §4).
import type { Client } from './client.js';

const enc = encodeURIComponent;
export interface MemoryView { index?: string; files?: Array<{ path: string; title?: string; type?: string; learned?: string; body?: string }>; proposed?: Array<{ id: string; text: string; type?: string; session?: string }> }

/** GET /api/memory/:agent. */
export const agentMemory = (c: Client, agent: string) => c.request<MemoryView>('GET', `/api/memory/${enc(agent)}`);
/** POST /api/memory/:agent/proposals/:id with accept or dismiss. */
export const memoryProposal = (c: Client, agent: string, id: string, action: 'accept' | 'dismiss') => c.request<{ ok: boolean }>('POST', `/api/memory/${enc(agent)}/proposals/${enc(id)}`, { action });
