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
/** POST /api/sessions/:id/files/:name/save: the console's Save to repository (`path`: else files/<agent>/<name>). */
export const saveConversationFile = (c: Client, id: string, name: string, path?: string) =>
  c.request<{ path: string }>('POST', `/api/sessions/${enc(id)}/files/${enc(name)}/save`, path ? { path } : {});
