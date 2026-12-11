// Files the agent makes, saved to ./out/ (cli-look-and-feel.md §9.1) through GET /api/sessions/:id/files/:name, as the
// files setting says: ask, always or never. And files sent to the agent (/attach).
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getFile, type AgentKubeApp, type FileRef, type Upload } from '@agentkubeapp/core';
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
  '.yaml': 'application/yaml', '.yml': 'application/yaml', '.xml': 'application/xml',
  ...Object.fromEntries(['py', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'cs', 'csproj', 'java', 'go', 'rs', 'rb', 'php', 'c', 'h', 'cpp', 'hpp', 'kt', 'swift', 'sh', 'ps1',
    'sql', 'bicep', 'tf', 'tfvars', 'hcl', 'toml', 'ini', 'cfg', 'env', 'log', 'tsv', 'ipynb', 'css', 'scss'].map((e) => [`.${e}`, 'text/plain'])),
};
/** The most a file and a message may be (the server's FILE_LIMITS). */
const MAX_FILE = 10 * 1024 * 1024;
export const ATTACH_TYPES_TEXT = 'images (PNG, JPEG, WebP, GIF), PDF, Word, Excel, CSV, text, Markdown, JSON, YAML, HTML and code files (.py, .cs, .ts, .sql, .bicep, .tf, …)';

/** A local file read for sending. Refused here, before anything is sent, when the chat would not take it (P8). */
export function readUpload(file: string, cwd: string): Upload & { size: number } {
  const full = path.resolve(cwd, file);
  const st = statSync(full);
  if (!st.isFile()) throw new Error(`${file} is not a file`);
  const name = path.basename(full);
  const type = TYPES[path.extname(name).toLowerCase()];
  if (!type) throw new Error(`${name} can't be shared: only ${ATTACH_TYPES_TEXT}.`);
  if (st.size > MAX_FILE) throw new Error(`${name} is ${size(st.size)}; the limit is 10 MB a file.`);
  const data = readFileSync(full);
  return { name, type, data: data.toString('base64'), size: data.length };
}

/** `12 KB`. */
export const size = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
