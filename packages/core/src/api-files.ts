// The organization's repository (capability 11, RepositoryFiles): the console's Repository editor. The same routes on hosted
// and self-hosted; the grouping, each file's view (its language line, the form that owns it, Edit in chat, Save with its
// message and who may, Delete, History) and every refusal are the server's (GET /api/folder?view=org, GET /api/files/<path>?view=1).
import type { Client } from './client.js';
import type { ViewAnswer } from './api-conversation-files.js';

export { lineDiff, type DiffLine } from '@agentkubeapp/spec';

/** A node of the folder tree. */
export interface RepoTreeNode { path: string; kind: 'file' | 'dir'; children?: RepoTreeNode[] }
/** A group of the tree as the console shows it (Workspace, Projects, Agents, …). */
export interface RepoGroupView { id: string; label: string; icon: string; files: string[] }
/** GET /api/folder?view=org (added): the tree the caller may see, grouped as the console's Repository shows it. */
export interface RepoFolder {
  root: string;
  tree: RepoTreeNode[];
  view?: { scope: 'org' | 'project'; project?: string; groups: RepoGroupView[]; selected?: string; binary: string[] };
  [k: string]: unknown;
}
/** GET /api/files/<path>?view=1 (added): the file and what the Repository editor shows around it. */
export interface RepoFile {
  path: string;
  /** Absent for a file with no text view. */
  content?: string;
  mtime: string;
  view?: {
    path: string;
    group: string;
    lang: string;
    binary: boolean;
    noTextView?: string;
    storage: string;
    form: { label: string; to: string } | null;
    editInChat: { agent: string; to: string } | null;
    editor: 'on' | 'off' | 'preview';
    /** `need`: what the server enforces for this file's write (an agent's file: write on Agents). */
    save: { offered: boolean; allowed: boolean; title: string; message: string; why?: string; need?: { area: string; op: string; prod?: boolean } };
    delete: { offered: false; text: string };
    history: { shown: boolean; text: string; lastChange?: { commit: string; by: string; email?: string; at: string; revisions: number } };
  };
  [k: string]: unknown;
}
/** PUT /api/files/<path>: where it was written and the agent file's diagnostics. */
export interface RepoFileWrite { path: string; mtime: string; diagnostics: Array<{ level: string; message: string; line?: number }>; [k: string]: unknown }

const encPath = (p: string) => p.split('/').map(encodeURIComponent).join('/');
/** The organization's repository as the console's Repository groups it. */
export const repositoryFolder = (c: Client) => c.request<RepoFolder>('GET', '/api/folder?view=org');
/** One file with the Repository editor's view of it. */
export const repositoryFile = (c: Client, path: string) => c.request<RepoFile>('GET', `/api/files/${encPath(path)}?view=1`);
/** GET /api/files/<path>?preview=1[&entry=]: how the Repository's Viewer shows the file (the same answer as a conversation's
 *  file gets; `entry`: a file inside a zip). */
export const viewRepositoryFile = (c: Client, path: string, entry?: string) =>
  c.request<ViewAnswer>('GET', `/api/files/${encPath(path)}?preview=1${entry ? `&entry=${encodeURIComponent(entry)}` : ''}`);
/** The console's Save: the whole text, as the file editor writes it (`replace`), with the message the server's view names. */
export const saveRepositoryFile = (c: Client, path: string, content: string, message: string) =>
  c.request<RepoFileWrite>('PUT', `/api/files/${encPath(path)}`, { content, message, replace: true });
