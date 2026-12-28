// Capability 13: a conversation's files as the console's Files panel lists them, and its Save to repository.
import type { Client } from './client.js';
import { getBytes, type ReadOptions } from './api-chat.js';
import * as R from './http/routes.js';
import { uploadInParts, type PartSource, type SentUpload, type UploadStart, type ViewAnswer } from './http/index.js';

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
export const conversationFileList = (c: Client, id: string) => R.sessionFiles<{ files: ConversationFileEntry[]; deleteUnsaved?: DeleteUnsavedView }>(c, id);
/** A file sent to the conversation in parts (video, sound, anything over 10 MB): its tools can use it by name. */
export const sendConversationFile = (c: Client, id: string, f: PartSource, signal?: AbortSignal): Promise<SentUpload> => uploadInParts(c, id, f, { base: c.base, signal });
/** The same, asked for only: the caller sends the parts itself (an AI app's command line). */
export const askConversationUpload = (c: Client, id: string, name: string, o: { size: number; raise?: boolean }) => R.startUpload<UploadStart>(c, id, name, o);
/** POST /api/sessions/:id/files/delete-unsaved: the console's Delete unsaved files. */
export const deleteUnsavedFiles = (c: Client, id: string) => R.deleteUnsavedFiles<{ deleted: string[] }>(c, id);
/** GET /api/sessions/:id/files.zip: Download all (.zip), made on the spot from the conversation's files, folders kept (the
 *  console's `filesZipUrl`). */
export const conversationZip = (c: Client, id: string, o: ReadOptions = {}) => getBytes(c, R.sessionFilesZipPath(id), o);
/** 2-3b, Previews: the server's one answer to "how do I show this file?" (the console's Viewer reads the same: one shape in
 *  the shared API layer). */
export type { ViewAnswer } from './http/index.js';
/** GET /api/sessions/:id/files/:name/view[?entry=][&openSite=1]: how the file is shown. A zip a person sent that holds a
 *  website answers its files and `siteOffer`, the question to ask the person; `openSite`: they said yes, make the link. */
export const viewConversationFile = (c: Client, id: string, name: string, entry?: string, o: { openSite?: boolean } = {}) =>
  R.viewSessionFile<ViewAnswer>(c, id, name, entry, o);

/** POST /api/sessions/:id/files/:name/save: the console's Save to repository (`path`: else files/<agent>/<name>). */
export const saveConversationFile = (c: Client, id: string, name: string, path?: string) =>
  R.saveSessionFile<{ path: string }>(c, id, name, path);
