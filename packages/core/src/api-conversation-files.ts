// Capability 13: a conversation's files as the console's Files panel lists them, and its Save to repository.
import type { Client } from './client.js';

const enc = encodeURIComponent;

/** One row of the Files panel (the server's spec-cloud ConversationFileEntry). */
export interface ConversationFileEntry {
  name: string; type?: string; size?: number; from?: 'user' | 'agent'; draft?: number; version?: number; saved?: string; hidden?: boolean;
  /** Save to repository: offered for an agent's file not saved yet; `path` where it is (or would be) kept. */
  save: { offered: boolean; path: string; /** Why it is not offered (an upload, or already saved). */ why?: string };
  [k: string]: unknown;
}

/** Delete unsaved files as the server answers it with the list: the names it would remove, the console's question, and
 *  whether the caller may (`title`: the refusal, the console's faded title). */
export interface DeleteUnsavedView { offered: boolean; names: string[]; question: string; allowed: boolean; title: string; need: { area: string; op: string } }

/** GET /api/sessions/:id/files: every file of the conversation, newest first, and Delete unsaved files. */
export const conversationFileList = (c: Client, id: string) => c.request<{ files: ConversationFileEntry[]; deleteUnsaved?: DeleteUnsavedView }>('GET', `/api/sessions/${enc(id)}/files`);
/** POST /api/sessions/:id/files/delete-unsaved: the console's Delete unsaved files. */
export const deleteUnsavedFiles = (c: Client, id: string) => c.request<{ deleted: string[] }>('POST', `/api/sessions/${enc(id)}/files/delete-unsaved`, {});
/** 2-3b, Previews: the server's one answer to "how do I show this file?" (the console's Viewer reads the same). */
export interface ViewAnswer {
  name: string;
  kind: 'text' | 'markdown' | 'table' | 'image' | 'pdf' | 'video' | 'audio' | 'html' | 'tree' | 'site' | 'download';
  /** What to fetch to show it (an API path), or a site's preview link (http…). */
  link: string;
  note: string; type: string; renderer: string; mode: string; size: number;
  /** The original bytes (an API path). */
  download: string;
  language?: string; encoding?: string; frontMatter?: boolean; cached?: boolean;
  entries?: Array<{ name: string; size: number; dir: boolean; view?: string }>;
  skipped?: Array<{ renderer: string; why: string }>;
}
/** GET /api/sessions/:id/files/:name/view[?entry=]: how the file is shown. */
export const viewConversationFile = (c: Client, id: string, name: string, entry?: string) =>
  c.request<ViewAnswer>('GET', `/api/sessions/${enc(id)}/files/${enc(name)}/view${entry ? `?entry=${enc(entry)}` : ''}`);

/** POST /api/sessions/:id/files/:name/save: the console's Save to repository (`path`: else files/<agent>/<name>). */
export const saveConversationFile = (c: Client, id: string, name: string, path?: string) =>
  c.request<{ path: string }>('POST', `/api/sessions/${enc(id)}/files/${enc(name)}/save`, path ? { path } : {});
