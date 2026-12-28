// A session's files on the customer's own machine (phase C, AgentKubeApp's internal notes piece 1, ): what the
// person uploads and what the tools make, in <data>/sessions/<session>/, until the session is dropped (or, only when
// AGENTKUBEAPP_FILES_KEEP_DAYS is above 0, untouched that many days; default: kept until deleted, item 5 decision 6).
// AgentKubeApp keeps only the FileRef metadata; the bytes stay here. Names are basenames only; sessions are plain ids.
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';

/** One file of a session. Same shape as the runtime's FileRef (contract, packages/gateway/src/files.ts). */
export interface FileRef {
  name: string;
  type: string;
  size: number;
  sha256: string;
  from: 'user' | 'agent';
  draft?: number;
  saved?: string;
}

export const FILES = {
  /** 10 MB a file (FILE_LIMITS.maxFileBytes). */
  maxFileBytes: 10 * 1024 * 1024,
  /** The most a conversation's own limit may be raised to (`maxBytes` of files.put, `maxFileBytes` of a run). */
  maxLargeFileBytes: 200 * 1024 * 1024,
  /** What a conversation's files may add up to when one over 10 MB joins them. */
  maxSessionBytes: 1024 * 1024 * 1024,
  /** Free space a file over 10 MB leaves on the disk. */
  keepFreeBytes: 512 * 1024 * 1024,
  /** An upload nobody finished: its parts go after this. */
  partsKeepMs: 60 * 60_000,
  /** Largest chunk in one files.put or files.get message. */
  maxChunkBytes: 4 * 1024 * 1024,
  /** One day: AGENTKUBEAPP_FILES_KEEP_DAYS counts in these. */
  dayMs: 24 * 60 * 60_000,
  /** How often the retention sweep runs, when it is on. */
  sweepEveryMs: 60 * 60_000,
} as const;

export const SESSION_ID = /^[A-Za-z0-9_-]{1,80}$/;
const INDEX = '.files.json';
const PARTS = '.parts';

/** Media types by extension: the upload types and what tools commonly make. Anything else is application/octet-stream. */
const TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml',
  pdf: 'application/pdf', csv: 'text/csv', txt: 'text/plain', md: 'text/markdown', json: 'application/json', html: 'text/html', htm: 'text/html',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip', mp4: 'video/mp4', mp3: 'audio/mpeg', wav: 'audio/wav',
  mov: 'video/quicktime', m4v: 'video/x-m4v', webm: 'video/webm', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg',
};
export const mediaTypeOf = (name: string) => TYPES[path.extname(name).slice(1).toLowerCase()] ?? 'application/octet-stream';

/** The most one file may be here: 10 MB, or what the conversation was given, never over 200 MB. */
export const fileLimit = (maxBytes: unknown): number => (typeof maxBytes === 'number' && Number.isFinite(maxBytes) ? Math.min(FILES.maxLargeFileBytes, Math.max(FILES.maxFileBytes, Math.floor(maxBytes))) : FILES.maxFileBytes);
const mbOf = (n: number) => `${Math.round((n / 1024 / 1024) * 10) / 10} MB`;

export function checkSession(session: unknown): string {
  if (typeof session !== 'string' || !SESSION_ID.test(session)) throw new Error('session must be 1 to 80 letters, digits, - or _');
  return session;
}

/** A safe name: a basename, or (an app's sources, kept folder by folder) a relative path of up to 12 such names joined by
 *  "/". No climbing out, no hidden files or folders, no control characters, at most 200 characters. `folders: false`: a
 *  basename only (an upload, files.put). */
export function checkName(name: unknown, folders = true): string {
  if (typeof name !== 'string' || !name || name.length > 200) throw new Error('a file name of 1 to 200 characters is required');
  const parts = name.split('/');
  if (!folders && parts.length > 1) throw new Error(`file name not allowed: ${name.slice(0, 80)}`);
  // eslint-disable-next-line no-control-regex
  if (parts.length > 12 || parts.some((p) => !p || /[\\\x00-\x1f\x7f]/.test(p) || p.startsWith('.') || p.includes('..') || p.trim() !== p) || /^out-/.test(parts.length > 1 ? parts[0] : '')) throw new Error(`file name not allowed: ${name.slice(0, 80)}`);
  return name;
}
/** Folders a source folder never brings into Files (installed packages, build output, version control). */
export const SOURCE_SKIP = new Set(['node_modules', 'dist', 'build', 'out', '.next', '.git', 'bin', 'obj', '__pycache__']);

const int = (v: unknown, what: string, min: number, max: number): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw new Error(`${what} must be a whole number from ${min} to ${max}`);
  return v;
};

async function sha256File(file: string): Promise<string> {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(file)) h.update(chunk as Buffer);
  return h.digest('hex');
}

/** "name (2).ext", "name (3).ext", … until it is free. A draft name ("leads-v1.csv") moves to the next free draft number
 *  instead ("leads-v2.csv"), R6 S7/S11: a tool that numbers its own files always sees an empty out folder. */
export function uniqueName(name: string, taken: (n: string) => boolean): string {
  if (!taken(name)) return name;
  const ext = path.extname(name); const base = name.slice(0, name.length - ext.length);
  const draft = /^(.*-v)(\d+)$/.exec(base);
  if (draft) for (let i = Number(draft[2]) + 1; i < 10_000; i++) { const n = `${draft[1]}${i}${ext}`; if (!taken(n)) return n; }
  for (let i = 2; ; i++) { const n = `${base} (${i})${ext}`; if (!taken(n)) return n; }
}

/** The name a numbered copy was made from: "page (5).png" → "page.png" (C21). */
export const copyOf = (name: string): string => name.replace(/ \(\d+\)(\.[^.]*)?$/, '$1');

/** The work folder tools run in (harness v2, W4): <data>/sessions/<session>/<folder>, "files" unless the conversation
 *  chose another. One to three folder names of letters, digits, spaces, `_`, `-` and `.`; never hidden, never `out-…` (a
 *  run's own out folder). */
export const DEFAULT_FOLDER = 'files';
const FOLDER_PART = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,63}$/;
export function checkFolder(folder: unknown): string {
  if (folder === undefined || folder === null || folder === '') return DEFAULT_FOLDER;
  if (typeof folder !== 'string' || folder.length > 200) throw new Error('folder must be a folder name such as "files"');
  const parts = folder.replace(/^\/+|\/+$/g, '').split('/');
  if (!parts.length || parts.length > 3 || parts.some((x) => !FOLDER_PART.test(x) || x.includes('..') || x.trim() !== x) || /^out-/.test(parts[0])) throw new Error(`folder not allowed: ${folder.slice(0, 80)}`);
  return parts.join('/');
}

export type PutArgs = { session?: unknown; name?: unknown; type?: unknown; from?: unknown; data?: unknown; part?: unknown; parts?: unknown; /** The conversation's own limit (bytes), when it is over 10 MB. */ maxBytes?: unknown };
export type GetArgs = { session?: unknown; name?: unknown; offset?: unknown; length?: unknown };

export class SessionStore {
  /** Puts in progress: the next part expected and the bytes so far. */
  private puts = new Map<string, { next: number; size: number }>();
  /** Index updates for one session, one at a time. */
  private locks = new Map<string, Promise<unknown>>();

  /** Item 6a: runs go as the tools user, so the folders and files a run uses are the group's too (group tools, set on the
   *  conversation's folder while its sandbox is open). Off: the connector's own only. */
  shared = false;
  private get dirMode() { return this.shared ? 0o770 : 0o700; }
  private get fileMode() { return this.shared ? 0o660 : 0o600; }

  constructor(readonly dataDir: string, private log: (m: string) => void = () => undefined) {}

  get root(): string { return path.join(this.dataDir, 'sessions'); }
  dir(session: string): string { return path.join(this.root, checkSession(session)); }

  /** The session's folder, made if needed and marked as used now (the sweep's clock). */
  async open(session: string): Promise<string> {
    const d = this.dir(session);
    await fs.mkdir(d, { recursive: true, mode: 0o700 });
    const now = new Date();
    await fs.utimes(d, now, now).catch(() => undefined);
    return d;
  }

  private locked<T>(session: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(session) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => undefined);
    this.locks.set(session, tail);
    void tail.then(() => { if (this.locks.get(session) === tail) this.locks.delete(session); });
    return next;
  }

  async list(session: string): Promise<FileRef[]> {
    try {
      const j = JSON.parse(await fs.readFile(path.join(this.dir(session), INDEX), 'utf8')) as { files?: FileRef[] };
      return Array.isArray(j.files) ? j.files : [];
    } catch { return []; }
  }
  private async writeIndex(session: string, files: FileRef[]): Promise<void> {
    const file = path.join(this.dir(session), INDEX); const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ files }) + '\n', { mode: 0o600 });
    await fs.rename(tmp, file);
  }

  /** Move a finished file into the session under a unique name and record it. */
  private add(session: string, src: string, name: string, type: string, from: 'user' | 'agent', draft?: number, renamed?: Array<{ from: string; to: string }>): Promise<FileRef> {
    return this.locked(session, async () => {
      const d = this.dir(session);
      const files = await this.list(session);
      const size = (await fs.stat(src)).size;
      const sha = await sha256File(src);
      // C21 (2-3b): a tool that makes the very same file again (same name, same bytes) does not pile up "name (5).png"
      // copies: the conversation's file of that content is the answer.
      if (renamed) {
        const same = files.find((f) => f.from === 'agent' && f.sha256 === sha && (f.name === name || copyOf(f.name) === name));
        if (same) { await fs.rm(src, { force: true }); return { ...same }; }
      }
      const onDisk = new Set(await fs.readdir(d).catch(() => [] as string[]));
      const final = uniqueName(name, (n) => onDisk.has(n) || files.some((f) => f.name === n));
      if (renamed && final !== name) renamed.push({ from: name, to: final });
      if (final.includes('/')) await fs.mkdir(path.dirname(path.join(d, final)), { recursive: true, mode: this.dirMode });
      await fs.rename(src, path.join(d, final));
      await fs.chmod(path.join(d, final), this.fileMode).catch(() => undefined);
      const ref: FileRef = { name: final, type, size, sha256: sha, from };
      if (from === 'agent') ref.draft = draft ?? Math.max(0, ...files.map((f) => f.draft ?? 0)) + 1;
      files.push(ref);
      await this.writeIndex(session, files);
      return ref;
    });
  }

  /** A file over 10 MB joins a conversation only where there is room: the conversation's files together, and the disk. */
  private async room(session: string, name: string, size: number): Promise<void> {
    if (size <= FILES.maxFileBytes) return;
    const total = (await this.list(session)).reduce((n, f) => n + f.size, 0);
    if (total + size > FILES.maxSessionBytes) throw new Error(`${name} does not fit: the files of one conversation may add up to ${mbOf(FILES.maxSessionBytes)}. Delete files it no longer needs`);
    const disk = await fs.statfs(this.dir(session)).catch(() => null);
    if (disk && disk.bavail * disk.bsize - size < FILES.keepFreeBytes) throw new Error(`${name} does not fit: the gateway's disk is almost full`);
  }

  /** Parts of an upload nobody finished go. */
  private async clearParts(session: string, dir: string): Promise<void> {
    for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const p = path.join(dir, e.name);
      const st = e.isFile() ? await fs.stat(p).catch(() => null) : null;
      if (st && Date.now() - st.mtimeMs > FILES.partsKeepMs) { this.puts.delete(`${session}/${e.name}`); await fs.rm(p, { force: true }); }
    }
  }

  /** files.put: parts 0..parts-1 in order; the file appears (atomically) only after the last one, which answers its FileRef. */
  async put(a: PutArgs): Promise<FileRef | { part: number; received: number }> {
    const session = checkSession(a.session); const name = checkName(a.name, false);
    const parts = int(a.parts, 'parts', 1, 1000); const part = int(a.part, 'part', 0, parts - 1);
    const from = a.from === 'agent' ? 'agent' : a.from === 'user' || a.from === undefined ? 'user' : null;
    if (!from) throw new Error('from must be "user" or "agent"');
    const type = typeof a.type === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(a.type) && a.type.length <= 100 ? a.type : mediaTypeOf(name);
    if (typeof a.data !== 'string' || !/^[A-Za-z0-9+/_-]*={0,2}$/.test(a.data)) throw new Error('data must be base64');
    const chunk = Buffer.from(a.data, 'base64');
    if (chunk.length > FILES.maxChunkBytes) throw new Error('a part is larger than 4 MB');
    const d = await this.open(session);
    const key = `${session}/${name}`;
    const tmpDir = path.join(d, PARTS); const tmp = path.join(tmpDir, name);
    let st = this.puts.get(key);
    if (part === 0) { await this.clearParts(session, tmpDir); st = { next: 0, size: 0 }; this.puts.set(key, st); await fs.mkdir(path.dirname(tmp), { recursive: true, mode: 0o700 }); await fs.writeFile(tmp, '', { mode: 0o600 }); }
    if (!st || st.next !== part) { this.puts.delete(key); throw new Error(`part ${part} of ${name} came out of order; send the file again from part 0`); }
    const max = fileLimit(a.maxBytes);
    const drop = async () => { this.puts.delete(key); await fs.rm(tmp, { force: true }); };
    if (st.size + chunk.length > max) { await drop(); throw new Error(`${name} is larger than ${mbOf(max)}`); }
    // said before the bytes are sent: each part is about as large as the first
    if (max > FILES.maxFileBytes) { try { await this.room(session, name, part === 0 ? Math.min(max, chunk.length * parts) : st.size + chunk.length); } catch (e) { await drop(); throw e; } }
    await fs.appendFile(tmp, chunk);
    st.size += chunk.length; st.next++;
    if (part < parts - 1) return { part, received: st.size };
    this.puts.delete(key);
    return this.add(session, tmp, name, type, from);
  }

  /** files.get: a slice of at most 4 MB, with the file's FileRef and full size. */
  async get(a: GetArgs): Promise<{ ref: FileRef; data: string; size: number }> {
    const session = checkSession(a.session); const name = checkName(a.name);
    const ref = (await this.list(session)).find((f) => f.name === name);
    if (!ref) throw new Error(`no file named ${name} in this conversation`);
    const offset = a.offset === undefined ? 0 : int(a.offset, 'offset', 0, Number.MAX_SAFE_INTEGER);
    const length = Math.min(FILES.maxChunkBytes, a.length === undefined ? FILES.maxChunkBytes : int(a.length, 'length', 0, Number.MAX_SAFE_INTEGER));
    const d = await this.open(session);
    const fh = await fs.open(path.join(d, name), 'r');
    try {
      const size = (await fh.stat()).size;
      const n = Math.max(0, Math.min(length, size - offset));
      const buf = Buffer.alloc(n);
      if (n) await fh.read(buf, 0, n, offset);
      return { ref, data: buf.toString('base64'), size };
    } finally { await fh.close(); }
  }

  /** G8 (an http tool's body_file): one of the conversation's own files, whole. Only a file the conversation lists (its
   *  index), a regular file inside its folder (no link out of it), at most `maxBytes`. */
  async readWhole(session: string, name: string, maxBytes: number): Promise<{ name: string; type: string; data: Buffer }> {
    const s = checkSession(session); const n = checkName(name);
    const ref = (await this.list(s)).find((f) => f.name === n);
    if (!ref) throw new Error(`no file named ${n} in this conversation`);
    const d = this.dir(s);
    const abs = path.join(d, n);
    const st = await fs.lstat(abs).catch(() => null);
    if (!st || !st.isFile()) throw new Error(`no file named ${n} in this conversation`);
    const real = await fs.realpath(abs);
    const root = await fs.realpath(d);
    if (!real.startsWith(root + path.sep)) throw new Error(`file not allowed: ${n}`);
    if (st.size > maxBytes) throw new Error(`${n} is larger than ${Math.floor(maxBytes / 1024 / 1024)} MB`);
    const data = await fs.readFile(real);
    if (data.length > maxBytes) throw new Error(`${n} is larger than ${Math.floor(maxBytes / 1024 / 1024)} MB`);
    return { name: n, type: ref.type, data };
  }

  /** files.drop: the session folder goes. */
  async drop(session: unknown): Promise<{ dropped: boolean }> {
    const d = this.dir(checkSession(session));
    for (const k of [...this.puts.keys()]) if (k.startsWith(`${session}/`)) this.puts.delete(k);
    const had = await fs.stat(d).then(() => true, () => false);
    await fs.rm(d, { recursive: true, force: true });
    return { dropped: had };
  }

  /** files.remove: these files and their index entries go. Unknown names are ignored; answers the names removed. */
  async remove(session: unknown, names: unknown): Promise<{ removed: string[] }> {
    const s = checkSession(session);
    if (!Array.isArray(names) || names.length > 10_000) throw new Error('names must be a list of file names');
    const wanted = new Set(names.map((n) => checkName(n)));
    return this.locked(s, async () => {
      const d = this.dir(s);
      const files = await this.list(s);
      const removed = files.filter((f) => wanted.has(f.name)).map((f) => f.name);
      if (!removed.length) return { removed };
      for (const n of removed) await fs.rm(path.join(d, n), { force: true });
      await this.writeIndex(s, files.filter((f) => !wanted.has(f.name)));
      return { removed };
    });
  }

  /** A new, empty out folder for one tool run: <session>/out-<id>. */
  async outDir(session: string): Promise<string> {
    const d = await this.open(session);
    const out = path.join(d, `out-${randomBytes(6).toString('hex')}`);
    await fs.mkdir(out, { mode: this.dirMode });
    if (this.shared) await fs.chmod(out, 0o2770);
    return out;
  }

  /** After a run: every regular file the tool left in its out folder becomes a numbered agent file (draft) of the session.
   *  Links and anything over the limit (10 MB, or the conversation's own `maxBytes`) are left out; `dropped` says which and
   *  why. The out folder is removed. */
  async adopt(session: string, out: string, renamed: Array<{ from: string; to: string }> = [], o: { maxBytes?: unknown; dropped?: string[] } = {}): Promise<FileRef[]> {
    const max = fileLimit(o.maxBytes);
    const found: string[] = [];
    const walk = async (dir: string) => {
      for (const e of (await fs.readdir(dir, { withFileTypes: true }).catch(() => [])).sort((x, y) => x.name.localeCompare(y.name))) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) await walk(p);
        else if (e.isFile()) found.push(p);
      }
    };
    await walk(out);
    const refs: FileRef[] = [];
    // One run is one draft: a flyer's PNG and PDF from the same round share its number (seen in the Docker check, ).
    const draft = Math.max(0, ...(await this.list(session)).map((f) => f.draft ?? 0)) + 1;
    try {
      for (const p of found) {
        const st = await fs.lstat(p);
        if (!st.isFile()) continue;
        const made = path.basename(p).replace(/[\x00-\x1f\x7f]/g, '_').slice(-200); // eslint-disable-line no-control-regex
        if (st.size > max) {
          this.log(`a tool made a file over ${mbOf(max)}; it is not kept (${st.size} bytes)`);
          o.dropped?.push(`${made} (${mbOf(st.size)}) was not kept: a file of this conversation may be at most ${mbOf(max)}${max < FILES.maxLargeFileBytes ? '' : ', the most there is'}`);
          continue;
        }
        try { await this.room(session, made, st.size); } catch (e) { this.log(`a tool's file is not kept (${st.size} bytes): no room`); o.dropped?.push(`${(e as Error).message}; it was not kept`); continue; }
        let name = path.basename(p).replace(/^\.+/, '').replace(/[\\\x00-\x1f\x7f]/g, '_').replace(/\.\.+/g, '.').trim().slice(-200); // eslint-disable-line no-control-regex
        if (!name) name = 'file';
        try { checkName(name); } catch { name = `file${path.extname(name).replace(/[^A-Za-z0-9.]/g, '')}`; }
        const ref = await this.add(session, p, name, mediaTypeOf(name), 'agent', draft, renamed);
        if (!refs.some((r) => r.name === ref.name)) refs.push(ref);
      }
    } finally { await fs.rm(out, { recursive: true, force: true }); }
    return refs;
  }

  /** After a run that saved an app's sources into the conversation's own folder <session>/<folder>/ (the App preview
   *  skill's tool says so with `sources: "<folder>"`): every regular file there becomes a conversation file named
   *  <folder>/<path>, in place, folders kept (never node_modules, build output, hidden files or links; at most 10 MB a file
   *  and 2000 files). The folder is the conversation's copy of the sources: names under it that are gone leave the list,
   *  changed ones get this run's draft. `taken`: folder names it may not use (the work folder's). Answers the files. */
  async adoptFolder(session: string, folder: unknown, taken: string[] = [], draft?: number): Promise<FileRef[]> {
    const s = checkSession(session);
    if (typeof folder !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(folder) || folder.includes('..') || /^out-/.test(folder) || taken.includes(folder)) throw new Error(`the sources folder is not allowed: ${String(folder).slice(0, 80)}`);
    const d = this.dir(s); const root = path.join(d, folder);
    const st = await fs.lstat(root).catch(() => null);
    if (!st || !st.isDirectory()) throw new Error(`no sources folder ${folder} in this conversation`);
    const found: Array<{ name: string; abs: string; size: number }> = [];
    const walk = async (dir: string, rel: string) => {
      for (const e of (await fs.readdir(dir, { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name))) {
        if (e.name.startsWith('.') || SOURCE_SKIP.has(e.name) || found.length >= 2000) continue;
        const abs = path.join(dir, e.name); const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) await walk(abs, r);
        else if (e.isFile()) { const size = (await fs.lstat(abs)).size; try { checkName(`${folder}/${r}`); } catch { continue; } if (size <= FILES.maxFileBytes) found.push({ name: `${folder}/${r}`, abs, size }); }
      }
    };
    await walk(root, '');
    return this.locked(s, async () => {
      const files = await this.list(s);
      if (files.some((f) => f.name === folder)) throw new Error(`a file of this conversation is already called ${folder}`);
      const run = draft ?? Math.max(0, ...files.map((f) => f.draft ?? 0)) + 1;
      const kept = files.filter((f) => !f.name.startsWith(`${folder}/`));
      const old = new Map(files.filter((f) => f.name.startsWith(`${folder}/`)).map((f) => [f.name, f]));
      const refs: FileRef[] = [];
      for (const f of found) {
        const sha = await sha256File(f.abs);
        const was = old.get(f.name);
        const ref: FileRef = was && was.sha256 === sha ? { ...was } : { name: f.name, type: mediaTypeOf(f.name), size: f.size, sha256: sha, from: 'agent', draft: run };
        refs.push(ref);
      }
      await this.writeIndex(s, [...kept, ...refs]);
      return refs;
    });
  }

  /** The run's work folder, made if needed, with every file of the conversation reachable in it by name (a link to the
   *  session's own copy), so a tool or a block finds uploads and earlier drafts as plain file names. Links to files the
   *  conversation no longer has are removed; the tool's own files there are left alone. */
  async workDir(session: string, folder: unknown): Promise<string> {
    const f = checkFolder(folder);
    const d = await this.open(session);
    const work = path.join(d, ...f.split('/'));
    try { await fs.mkdir(work, { recursive: true, mode: this.dirMode }); }
    catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST' || (e as NodeJS.ErrnoException).code === 'ENOTDIR') throw new Error(`a file of this conversation is already called ${f.split('/')[0]}; choose another work folder`); throw e; }
    await this.link(session, work);
    return work;
  }

  /** Links in `work` to each file of the session; stale links into the session folder go. */
  async link(session: string, work: string): Promise<void> {
    const d = this.dir(session);
    const files = new Set((await this.list(session)).map((x) => x.name));
    for (const e of await fs.readdir(work, { withFileTypes: true }).catch(() => [])) {
      if (!e.isSymbolicLink()) continue;
      const p = path.join(work, e.name);
      const target = await fs.readlink(p).catch(() => '');
      if (path.dirname(target) === d && (!files.has(path.basename(target)) || path.basename(target) !== e.name)) await fs.rm(p, { force: true });
    }
    for (const name of files) {
      // an app's sources (a/b/c) stay in their own folder of the conversation; only plain names are linked in
      if (name.includes('/')) continue;
      const p = path.join(work, name);
      const st = await fs.lstat(p).catch(() => null);
      if (st) continue; // a link already, or the tool's own file of that name
      await fs.symlink(path.join(d, name), p).catch(() => undefined);
    }
  }

  /** After a run: files a tool wrote straight into the top of the work folder (regular files, not hidden, not links) move to
   *  the run's out folder, so they become the conversation's files like anything written to AGENTKUBEAPP_OUT_DIR. Subfolders
   *  stay as the tool's own workspace (an app's sources and build). */
  async collect(work: string, out: string): Promise<number> {
    let n = 0;
    for (const e of await fs.readdir(work, { withFileTypes: true }).catch(() => [])) {
      if (!e.isFile() || e.name.startsWith('.')) continue;
      const dest = path.join(out, e.name);
      if (await fs.lstat(dest).then(() => true, () => false)) continue;
      await fs.rename(path.join(work, e.name), dest); n++;
    }
    return n;
  }

  /** Delete session folders untouched for `keepDays` days (AGENTKUBEAPP_FILES_KEEP_DAYS); 0 or less keeps everything.
   *  Returns how many went. */
  async sweep(keepDays: number, now = Date.now()): Promise<number> {
    if (!(keepDays > 0)) return 0;
    const ttl = keepDays * FILES.dayMs;
    let n = 0;
    for (const e of await fs.readdir(this.root, { withFileTypes: true }).catch(() => [])) {
      if (!e.isDirectory() || !SESSION_ID.test(e.name)) continue;
      const d = path.join(this.root, e.name);
      const st = await fs.stat(d).catch(() => null);
      if (st && now - st.mtimeMs > ttl) { await fs.rm(d, { recursive: true, force: true }); n++; }
    }
    if (n) this.log(`removed ${n} session folder${n === 1 ? '' : 's'} untouched for ${keepDays} day${keepDays === 1 ? '' : 's'}`);
    return n;
  }
}
