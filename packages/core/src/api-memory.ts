// An agent's memory and the facts it proposes to remember (api-operations.md §4). Capability 17: every agent's memory as
// Settings › Memory shows it, and Accept all / Dismiss all.
import type { Client } from './client.js';

const enc = encodeURIComponent;
export interface MemoryView { index?: string; files?: Array<{ path: string; title?: string; type?: string; learned?: string; body?: string }>; proposed?: Array<{ id: string; text: string; type?: string; session?: string }> }
export interface MemoryOverview {
  agents: Array<{ agent: string; project: string | null; memory: MemoryView | null; factsText?: string }>;
  pending: Array<{ agent: string; project: string | null; id: string; text: string; src: string }>;
  nothingWaiting?: string;
  /** S2-28: where memory lives (Settings › Memory's badge words). */
  store?: 'postgres' | 'files';
  storageText?: string;
}
export interface MemoryDecideAll { action: 'accept' | 'dismiss'; results: Array<{ agent: string; id: string; ok: boolean; error?: string }>; done: number; failed: number; message?: string }

/** GET /api/memory/:agent. */
export const agentMemory = (c: Client, agent: string) => c.request<MemoryView>('GET', `/api/memory/${enc(agent)}`);
/** POST /api/memory/:agent/proposals/:id with accept or dismiss. */
export const memoryProposal = (c: Client, agent: string, id: string, action: 'accept' | 'dismiss') => c.request<{ ok: boolean }>('POST', `/api/memory/${enc(agent)}/proposals/${enc(id)}`, { action });
/** GET /api/memory: every agent the caller lists with its memory, and the pending proposals (as Settings › Memory, no
 *  project header). */
export const memoryOverview = (c: Client) => c.withProject(undefined).request<MemoryOverview>('GET', '/api/memory');
/** POST /api/memory: accept or dismiss the listed proposals (every open one the caller sees when none are listed). */
export const decideMemoryProposals = (c: Client, action: 'accept' | 'dismiss', items?: Array<{ agent: string; id: string }>) =>
  c.withProject(undefined).request<MemoryDecideAll>('POST', '/api/memory', items ? { action, items } : { action });
