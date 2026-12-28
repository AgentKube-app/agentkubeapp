// Files the agent makes, saved to ./out/ (cli-look-and-feel.md §9.1) through GET /api/sessions/:id/files/:name, as the
// files setting says: ask, always or never. And files sent to the agent (/attach).
import { mkdirSync, promises as fsp, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getFile, sendConversationFile, type AgentKubeApp, type Client, type FileRef, type SentUpload, type Upload } from '@agentkubeapp/core';
import { goesInParts, LARGE_FILE_BYTES, MEDIA_UPLOAD_TYPES } from '@agentkubeapp/spec';
import { SYM, type Ui } from '../ui/index.js';
import type { FilesMode } from './bar.js';

/** A file name safe to write in ./out/: no folders, no leading dots. */
export const outName = (name: string) => name.replace(/[\\/]/g, '_').replace(/^\.+/, '_') || 'file';

/** Lists the files a turn made and saves them to `<cwd>/out/` (asking first when the setting is ask). */
export async function deliverFiles(api: AgentKubeApp, session: string, files: FileRef[], mode: FilesMode, ui: Ui, io: { out: (t: string) => void; err: (t: string) => void; ask: (p: string) => Promise<string | null> }, cwd: string): Promise<string[]> {
  const names = [...new Set(files.map((f) => f.name))];
  if (!names.length) return [];
  const save = mode === 'always' || (mode === 'ask' && /^y(es)?$/i.test(((await io.ask(`${ui.needs(`Save ${names.join(', ')} to ./out/? (y/n)`)} `)) ?? '').trim()));
  const saved: string[] = []; const failed: Array<{ name: string; why: string }> = [];
  if (save) {
    const dir = path.join(cwd, 'out');
    for (const name of names) {
      try {
        const bytes = await getFile(api, session, name, { whenReady: true });
        mkdirSync(dir, { recursive: true });
        writeFileSync(path.join(dir, outName(name)), bytes);
        saved.push(name);
      } catch (e) { failed.push({ name, why: (e as Error).message }); }
    }
  }
  io.out(`${ui.grey(`  ${SYM.result} files`)} ${names.join(', ')}${saved.length ? ` ${ui.grey('(saved to ./out/)')}` : ''}\n`);
  for (const f of failed) io.err(`  ${ui.fail(`Not saved: ${f.name}`)} ${ui.grey(`· ${f.why}`)}\n`);
  return saved;
}

/** What the chat accepts (the server's UPLOAD_TYPES, the same list): 2-3b (P8) adds text and code files. */
export const TYPES: Record<string, string> = {
  '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv', '.json': 'application/json', '.html': 'text/html', '.htm': 'text/html',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.yaml': 'application/yaml', '.yml': 'application/yaml', '.xml': 'application/xml', '.zip': 'application/zip',
  ...Object.fromEntries(['py', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'cs', 'csproj', 'java', 'go', 'rs', 'rb', 'php', 'c', 'h', 'cpp', 'hpp', 'kt', 'swift', 'sh', 'ps1',
    'sql', 'bicep', 'tf', 'tfvars', 'hcl', 'toml', 'ini', 'cfg', 'env', 'log', 'tsv', 'ipynb', 'css', 'scss'].map((e) => [`.${e}`, 'text/plain'])),
};
for (const [ext, type] of Object.entries(MEDIA_UPLOAD_TYPES)) TYPES[`.${ext}`] = type;
export const ATTACH_TYPES_TEXT = 'images (PNG, JPEG, WebP, GIF), PDF, Word, Excel, CSV, text, Markdown, JSON, YAML, HTML, zip, video and sound (MP4, MOV, WebM, MP3, M4A, WAV) and code files (.py, .cs, .ts, .sql, .bicep, .tf, …)';

/** A file attached to the next message: its bytes, or where it is when it goes in parts just before the message. */
export type Attached = { name: string; type: string; size: number } & ({ data: string } | { path: string });
/** The attached files as the message takes them; a large one is sent now. */
export const readyFiles = (c: Client, id: string, files: Attached[]): Promise<Array<Upload | SentUpload>> =>
  files.reduce<Promise<Array<Upload | SentUpload>>>(async (list, f) => [...await list, 'data' in f ? { name: f.name, type: f.type, data: f.data } : await sendFile(c, id, f)], Promise.resolve([]));
/** One local file to a conversation, in parts. */
export async function sendFile(c: Client, id: string, f: { name: string; size: number; path: string }): Promise<SentUpload> {
  const h = await fsp.open(f.path, 'r');
  try {
    return await sendConversationFile(c, id, { name: f.name, size: f.size, read: async (start, end) => {
      const buf = Buffer.alloc(end - start);
      const { bytesRead } = await h.read(buf, 0, buf.length, start);
      return new Uint8Array(buf.buffer, buf.byteOffset, bytesRead);
    } });
  } finally { await h.close(); }
}
/** A local file read for sending. Refused here, before anything is sent, when the chat would not take it (P8). */
export function readUpload(file: string, cwd: string): Attached {
  const full = path.resolve(cwd, file);
  const st = statSync(full);
  if (!st.isFile()) throw new Error(`${file} is not a file`);
  const name = path.basename(full);
  const type = TYPES[path.extname(name).toLowerCase()];
  if (!type) throw new Error(`${name} can't be shared: only ${ATTACH_TYPES_TEXT}.`);
  if (st.size > LARGE_FILE_BYTES) throw new Error(`${name} is ${size(st.size)}; the most one file may be is ${size(LARGE_FILE_BYTES)}.`);
  if (goesInParts({ size: st.size, type })) return { name, type, path: full, size: st.size };
  const data = readFileSync(full);
  return { name, type, data: data.toString('base64'), size: data.length };
}

/** `12 KB`. */
export const size = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
