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
        const bytes = await getFile(api, session, name);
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

const TYPES: Record<string, string> = {
  '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv', '.json': 'application/json', '.html': 'text/html',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/** A local file read for sending; the API checks its type and size. */
export function readUpload(file: string, cwd: string): Upload & { size: number } {
  const full = path.resolve(cwd, file);
  const st = statSync(full);
  if (!st.isFile()) throw new Error(`${file} is not a file`);
  const data = readFileSync(full);
  const name = path.basename(full);
  return { name, type: TYPES[path.extname(name).toLowerCase()] ?? 'application/octet-stream', data: data.toString('base64'), size: data.length };
}

/** `12 KB`. */
export const size = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
