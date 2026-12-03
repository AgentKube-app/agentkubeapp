// Step 2, work package 2-3b: the gateway's part of Previews (the automatic Viewer and the hosted preview link).
//
//   previews.convert  a viewable copy of a conversation's file (Word, Excel or PowerPoint to PDF with LibreOffice when the
//                     image has it, else to a simple page with python-docx / openpyxl; HEIC to JPEG), made in the
//                     conversation's sealed sandbox with a time and size limit, and kept under the file's content
//                     fingerprint in <data>/previews/ so the same content opens at once next time. The converters are a fixed
//                     list here: AgentKubeApp (and an organization's renderers.yaml) can only choose one.
//   previews.get      a slice of a converted copy (4 MB at most, as files.get).
//   previews.site     one file of a site: a conversation's zip with index.html (a React build, an HTML folder), served by
//                     path with containment (no .., no absolute paths, an archive with any unsafe path refused), a page's
//                     own routes falling back to index.html.
//
// Folders a tool leaves in its out folder with an index.html at their top become such a site zip (sitesInOut), so a
// built site keeps its folders instead of being flattened into loose files.
import { createHash, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { checkName, checkSession, type SessionStore } from './files.js';
import { allowList } from './proxy.js';
import type { SandboxManager } from './sandbox.js';

export const PREVIEW_LIMITS = {
  /** A conversion's time. */
  convertMs: 60_000,
  /** The largest converted copy kept. */
  maxOutputBytes: 20 * 1024 * 1024,
  /** Largest file a site serves, and a zip entry inflated at most. */
  maxEntryBytes: 10 * 1024 * 1024,
  chunkBytes: 4 * 1024 * 1024,
  /** One site file in one answer. */
  maxSiteFileBytes: 5 * 1024 * 1024,
  /** The most bytes sent in for a conversion (one wire message, base64). */
  maxSourceBytes: 6 * 1024 * 1024,
} as const;

export const CONVERTERS = ['office-pdf', 'docx-html', 'xlsx-html', 'pptx-html', 'heic-jpeg'] as const;
type Converter = (typeof CONVERTERS)[number];
const OUT: Record<Converter, { ext: string; type: string }> = {
  'office-pdf': { ext: 'pdf', type: 'application/pdf' }, 'docx-html': { ext: 'html', type: 'text/html' }, 'xlsx-html': { ext: 'html', type: 'text/html' },
  'pptx-html': { ext: 'html', type: 'text/html' }, 'heic-jpeg': { ext: 'jpg', type: 'image/jpeg' },
};
/** The sandbox's name for conversions of bytes that are not a conversation's file (a repository file). */
export const REPO_SESSION = 'previews-repo';

/** A converted copy's key: the source's sha256 and the converter. */
export const PREVIEW_KEY = /^[0-9a-f]{64}-[a-z-]{3,20}$/;

/** Thrown when a converter needs something this gateway does not have (the hosted side then tries the next renderer). */
export class NeedsError extends Error { readonly needs = true; }

/** The converters' Python, passed in the environment (never as a file the sandbox could change before it runs). */
export const CONVERT_PY = String.raw`
import sys, html, re, zipfile
kind, src, dst = sys.argv[1:4]
E = html.escape
HEAD = '<!doctype html><html><head><meta charset="utf-8"><style>body{font:14px/1.5 system-ui,sans-serif;margin:16px;color:#1d1d1f;background:#fff}table{border-collapse:collapse;margin:6px 0 14px}td,th{border:1px solid #d0d0d0;padding:3px 7px;vertical-align:top;text-align:left}h2.sheet{font-size:15px;margin:18px 0 4px}section.slide{border:1px solid #d8d8d8;border-radius:6px;padding:10px 14px;margin:10px 0}section.slide h3{margin:0 0 6px;font-size:12px;color:#777}</style></head><body>'
out = [HEAD]
def cell(v):
    if v is None: return ''
    return E(str(v))
if kind == 'heic-jpeg':
    from PIL import Image
    from pillow_heif import register_heif_opener
    register_heif_opener()
    Image.open(src).convert('RGB').save(dst, 'JPEG', quality=85)
    sys.exit(0)
if kind == 'docx-html':
    import docx
    from docx.table import Table
    from docx.text.paragraph import Paragraph
    d = docx.Document(src)
    inlist = False
    for child in d.element.body.iterchildren():
        tag = child.tag.split('}')[-1]
        if tag == 'p':
            p = Paragraph(child, d)
            style = (p.style.name if p.style is not None else '') or ''
            text = ''.join(('<b>' if r.bold else '') + ('<i>' if r.italic else '') + E(r.text) + ('</i>' if r.italic else '') + ('</b>' if r.bold else '') for r in p.runs)
            li = 'List' in style
            if inlist and not li: out.append('</ul>'); inlist = False
            m = re.match(r'Heading (\d)', style)
            if m: n = min(int(m.group(1)), 6); out.append('<h%d>%s</h%d>' % (n, text, n))
            elif style == 'Title': out.append('<h1>%s</h1>' % text)
            elif li:
                if not inlist: out.append('<ul>'); inlist = True
                out.append('<li>%s</li>' % text)
            elif text.strip(): out.append('<p>%s</p>' % text)
        elif tag == 'tbl':
            if inlist: out.append('</ul>'); inlist = False
            t = Table(child, d)
            out.append('<table>')
            for row in t.rows[:500]:
                out.append('<tr>' + ''.join('<td>%s</td>' % E(c.text) for c in row.cells[:50]) + '</tr>')
            out.append('</table>')
    if inlist: out.append('</ul>')
elif kind == 'xlsx-html':
    import openpyxl
    wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
    for ws in wb.worksheets[:20]:
        out.append('<h2 class="sheet">%s</h2><table>' % E(ws.title))
        for i, row in enumerate(ws.iter_rows(values_only=True)):
            if i >= 500: out.append('<tr><td>… more rows</td></tr>'); break
            out.append('<tr>' + ''.join('<td>%s</td>' % cell(v) for v in row[:50]) + '</tr>')
        out.append('</table>')
elif kind == 'pptx-html':
    z = zipfile.ZipFile(src)
    names = sorted((n for n in z.namelist() if re.match(r'ppt/slides/slide\d+\.xml$', n)), key=lambda n: int(re.findall(r'\d+', n)[-1]))
    for i, n in enumerate(names[:200], 1):
        xml = z.read(n).decode('utf-8', 'replace')
        paras = []
        for p in re.findall(r'<a:p>.*?</a:p>|<a:p .*?</a:p>', xml, re.S):
            t = ''.join(re.findall(r'<a:t>([^<]*)</a:t>', p))
            if t.strip(): paras.append(html.unescape(t))
        out.append('<section class="slide"><h3>Slide %d</h3>%s</section>' % (i, ''.join('<p>%s</p>' % E(t) for t in paras) or '<p><i>(no text)</i></p>'))
else:
    sys.exit('unknown converter')
out.append('</body></html>')
open(dst, 'w', encoding='utf-8').write(''.join(out))
`;

/** The command line of a conversion, run in the work folder holding `in.<ext>`; it writes `out.<ext>`. */
export function convertCommand(c: Converter, inName: string): string {
  if (c === 'office-pdf') return `soffice --headless --norestore --nologo --convert-to pdf --outdir . ${inName} >/dev/null && mv -f "${inName.replace(/\.[^.]+$/, '')}.pdf" out.pdf`;
  return `python3 -s -c "$AKC_PREVIEW_PY" ${c} ${inName} out.${OUT[c].ext}`;
}

export interface PreviewDeps {
  dataDir: string;
  sessions: SessionStore;
  sandbox?: SandboxManager | null;
  /** The commands this gateway has (capabilities): office-pdf needs soffice. */
  commands: () => string[];
  env: () => Record<string, string | undefined>;
  /** A package set through the checked install path (tools.prepare: pinned, OSV, registry only); answers its folder. */
  prepare: (pip: string[], why: { file: string }) => Promise<{ hash: string; dir: string }>;
  /** Tests (no sandbox): runs the command in `cwd`. */
  exec?: (cmd: string, o: { cwd: string; env: Record<string, string>; timeoutMs: number }) => Promise<{ code: number | null; stderr: string }>;
  log?: (m: string) => void;
}

const MIME: Record<string, string> = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
  json: 'application/json', map: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  ico: 'image/x-icon', avif: 'image/avif', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', txt: 'text/plain; charset=utf-8', xml: 'application/xml',
  webmanifest: 'application/manifest+json', wasm: 'application/wasm', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', pdf: 'application/pdf', csv: 'text/csv; charset=utf-8',
};
export const siteMime = (p: string) => MIME[path.posix.extname(p).slice(1).toLowerCase()] ?? 'application/octet-stream';

// ---- a small zip reader and writer -----------------------------------------------------------------------------------

interface Entry { name: string; method: number; csize: number; size: number; offset: number }
function zipEntries(b: Buffer): Entry[] {
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip file');
  const count = b.readUInt16LE(eocd + 10);
  if (count > 5000) throw new Error('the archive has too many files');
  let p = b.readUInt32LE(eocd + 16);
  const out: Entry[] = [];
  for (let n = 0; n < count; n++) {
    if (p + 46 > b.length || b.readUInt32LE(p) !== 0x02014b50) throw new Error('damaged zip directory');
    const len = b.readUInt16LE(p + 28);
    out.push({ name: b.toString('utf8', p + 46, p + 46 + len), method: b.readUInt16LE(p + 10), csize: b.readUInt32LE(p + 20), size: b.readUInt32LE(p + 24), offset: b.readUInt32LE(p + 42) });
    p += 46 + len + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return out;
}
function zipRead(b: Buffer, e: Entry): Buffer {
  if (e.size > PREVIEW_LIMITS.maxEntryBytes) throw new Error(`${e.name} is larger than 10 MB`);
  if (e.offset + 30 > b.length || b.readUInt32LE(e.offset) !== 0x04034b50) throw new Error(`damaged entry ${e.name}`);
  const start = e.offset + 30 + b.readUInt16LE(e.offset + 26) + b.readUInt16LE(e.offset + 28);
  const raw = b.subarray(start, start + e.csize);
  if (e.method === 0) return raw;
  if (e.method !== 8) throw new Error(`unsupported compression in ${e.name}`);
  return inflateRawSync(raw, { maxOutputLength: PREVIEW_LIMITS.maxEntryBytes });
}
/** ../, absolute, a drive letter or a NUL: the archive would leave its folder (zip slip). */
export const unsafeEntry = (name: string) => { const n = name.replace(/\\/g, '/'); return n.startsWith('/') || /^[A-Za-z]:/.test(n) || n.split('/').some((x) => x === '..') || n.includes('\0'); };

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
/** A stored (uncompressed) zip of name → bytes. */
export function storedZip(files: Array<{ name: string; data: Buffer }>): Buffer {
  const parts: Buffer[] = []; const central: Buffer[] = []; let off = 0;
  for (const f of files) {
    const n = Buffer.from(f.name); const crc = crc32(f.data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(f.data.length, 18); lh.writeUInt32LE(f.data.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(f.data.length, 20); ch.writeUInt32LE(f.data.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(off, 42);
    parts.push(lh, n, f.data); central.push(ch, n); off += 30 + n.length + f.data.length;
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

/** Where index.html is in a site zip ('' or 'dist/'); null when it is not one. */
function siteRootOf(names: string[]): string | null {
  const files = names.filter((n) => !n.startsWith('__MACOSX/'));
  if (files.includes('index.html')) return '';
  const tops = new Set(files.map((n) => n.split('/')[0]));
  if (tops.size === 1) { const t = [...tops][0]; if (files.includes(`${t}/index.html`)) return `${t}/`; }
  for (const t of ['dist', 'build', 'out', 'public']) if (files.includes(`${t}/index.html`) && files.some((n) => n.startsWith(`${t}/`) && n !== `${t}/index.html`)) return `${t}/`;
  return null;
}

/** A path asked of a site, as the archive names it: decoded, no query, normalized; null when it climbs out. */
export function sitePath(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 1000) return null;
  let p = raw.split(/[?#]/)[0];
  try { p = decodeURIComponent(p); } catch { return null; }
  if (p.includes('\0') || p.includes('\\')) return null;
  const parts = p.split('/').filter((x) => x && x !== '.');
  if (parts.some((x) => x === '..')) return null;
  return parts.join('/') + (p.endsWith('/') && parts.length ? '/' : '');
}

/** After a run: each folder in the out folder (at any depth) whose top holds index.html becomes `<folder>.zip` in the out
 *  folder (a site), so its sub-folders are kept; the folder itself goes. Answers the zips made. */
export async function sitesInOut(out: string, maxBytes = PREVIEW_LIMITS.maxEntryBytes): Promise<string[]> {
  const made: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (!e.isDirectory()) continue;
      const d = path.join(dir, e.name);
      if (await fs.lstat(path.join(d, 'index.html')).then((s) => s.isFile(), () => false)) {
        const files: Array<{ name: string; data: Buffer }> = []; let total = 0;
        const collect = async (sub: string, rel: string): Promise<void> => {
          for (const f of (await fs.readdir(sub, { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name))) {
            const p = path.join(sub, f.name); const r = rel ? `${rel}/${f.name}` : f.name;
            if (f.isDirectory()) await collect(p, r);
            else if (f.isFile()) { const data = await fs.readFile(p); total += data.length; files.push({ name: r, data }); }
          }
        };
        await collect(d, '');
        if (total <= maxBytes) {
          const name = path.join(out, `${e.name.replace(/^\.+/, '') || 'site'}.zip`);
          if (!(await fs.lstat(name).then(() => true, () => false))) { await fs.writeFile(name, storedZip(files), { mode: 0o660 }); made.push(name); }
          await fs.rm(d, { recursive: true, force: true });
          continue;
        }
      }
      await walk(d);
    }
  };
  await walk(out);
  return made;
}

export class Previews {
  constructor(private d: PreviewDeps) {}
  get dir(): string { return path.join(this.d.dataDir, 'previews'); }
  private log(m: string) { this.d.log?.(m); }

  private async source(sessionArg: unknown, nameArg: unknown) {
    const session = checkSession(sessionArg); const name = checkName(nameArg);
    const ref = (await this.d.sessions.list(session)).find((f) => f.name === name);
    if (!ref) throw new Error(`no file named ${name} in this conversation`);
    return { session, name, ref, file: path.join(this.d.sessions.dir(session), name) };
  }

  /** previews.convert: { session, name, converter, packages?: { pip } } → { key, type, size, cached }.
   *  Or { source: { sha256, ext, data? }, converter, packages? } for bytes that are not a conversation's file (a
   *  repository file): the bytes are checked against sha256 first (a mismatch is refused); the cache is the same (by
   *  content); without `data` a cached copy answers, else { needsData: true } (the caller sends the bytes once). Converted in
   *  the same sandbox under the gateway's own folder <data>/previews/.repo, whose work folder goes after each conversion. */
  async convert(a: Record<string, unknown>): Promise<{ key: string; type: string; size: number; cached: boolean } | { needsData: true }> {
    const converter = a.converter as Converter;
    if (a.source !== undefined) return this.convertBytes(a.source, converter, a);
    if (!(CONVERTERS as readonly string[]).includes(converter as string)) throw new Error(`converter must be one of ${CONVERTERS.join(', ')}`);
    const { session, name, ref, file } = await this.source(a.session, a.name);
    const key = `${ref.sha256}-${converter}`;
    if (!PREVIEW_KEY.test(key)) throw new Error('the file has no content fingerprint');
    const hit = await this.cachedCopy(key, converter);
    if (hit) return hit;
    const sdir = this.d.sessions.dir(session);
    const tmpRoot = path.join(sdir, '.tmp');
    await fs.mkdir(tmpRoot, { recursive: true, mode: this.d.sessions.shared ? 0o770 : 0o700 });
    return this.run({ key, converter, name, input: () => fs.readFile(file), session, sdir, tmpRoot, a });
  }

  /** The bytes form of previews.convert. */
  private async convertBytes(src: unknown, converter: Converter, a: Record<string, unknown>): Promise<{ key: string; type: string; size: number; cached: boolean } | { needsData: true }> {
    const s = (src && typeof src === 'object' ? src : {}) as { sha256?: unknown; ext?: unknown; data?: unknown };
    if (typeof s.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(s.sha256)) throw new Error('source.sha256 must be the bytes\' sha256 (64 hex digits)');
    let data: Buffer | null = null;
    if (s.data !== undefined) {
      if (typeof s.data !== 'string') throw new Error('source.data must be base64');
      data = Buffer.from(s.data, 'base64');
      // the bytes are checked before anything else: a mismatch is refused, nothing is cached or run
      if (sha256Hex(data) !== s.sha256) throw new Error('the bytes do not match their sha256; nothing was converted');
      if (data.length > PREVIEW_LIMITS.maxSourceBytes) throw new Error('the file is larger than 6 MB; nothing was converted');
    }
    if (!(CONVERTERS as readonly string[]).includes(converter as string)) throw new Error(`converter must be one of ${CONVERTERS.join(', ')}`);
    const ext = typeof s.ext === 'string' ? s.ext.toLowerCase() : '';
    if (!/^[a-z0-9]{0,8}$/.test(ext)) throw new Error('source.ext must be a file extension');
    const key = `${s.sha256}-${converter}`;
    const hit = await this.cachedCopy(key, converter);
    if (hit) return hit;
    // a converter this gateway cannot run never asks for the bytes
    if (converter === 'office-pdf' && !this.d.commands().includes('soffice')) throw new NeedsError('needs soffice (LibreOffice), which this gateway image does not have');
    if (!data) return { needsData: true };
    const bytes = data;
    const sdir = this.repoDir;
    // made as a conversation's folder is (SessionStore.open); the sandbox shares it with its user while it runs
    await fs.mkdir(sdir, { recursive: true, mode: 0o700 });
    return this.run({ key, converter, name: `repository file.${ext || 'bin'}`, input: async () => bytes, session: REPO_SESSION, sdir, tmpRoot: sdir, a });
  }

  /** The gateway's own folder for converting bytes that are not a conversation's file (each conversion's work folder in
   *  it goes when it ends). */
  get repoDir(): string { return path.join(this.dir, '.repo'); }

  /** A cached copy under `key`, touched so the sweep keeps it; null when there is none. */
  private async cachedCopy(key: string, converter: Converter): Promise<{ key: string; type: string; size: number; cached: true } | null> {
    const out = OUT[converter];
    const cached = path.join(this.dir, `${key}.${out.ext}`);
    const hit = await fs.stat(cached).catch(() => null);
    if (!hit?.isFile()) return null;
    const now = new Date(); await fs.utimes(cached, now, now).catch(() => undefined);
    return { key, type: out.type, size: hit.size, cached: true };
  }

  /** Runs one conversion in a fresh work folder under `tmpRoot` (removed afterwards) and keeps the copy under `key`. */
  private async run(o: { key: string; converter: Converter; name: string; input: () => Promise<Buffer>; session: string; sdir: string; tmpRoot: string; a: Record<string, unknown>; shared?: boolean }): Promise<{ key: string; type: string; size: number; cached: boolean }> {
    const { key, converter, name, a, session, sdir, tmpRoot } = o;
    const shared = o.shared ?? this.d.sessions.shared;
    const out = OUT[converter];
    const cached = path.join(this.dir, `${key}.${out.ext}`);
    if (converter === 'office-pdf' && !this.d.commands().includes('soffice')) throw new NeedsError('needs soffice (LibreOffice), which this gateway image does not have');
    const pip = Array.isArray((a.packages as { pip?: unknown } | undefined)?.pip) ? ((a.packages as { pip: unknown[] }).pip.filter((x): x is string => typeof x === 'string')) : [];
    if ((a.deps as { mode?: unknown } | undefined)?.mode === 'off' && pip.length) throw new NeedsError(`needs ${pip.join(', ')}, and automatic installs are off for this organization`);
    const pkg = pip.length ? await this.d.prepare(pip, { file: `Viewer: ${name}` }).catch((e: Error) => { throw new NeedsError(`needs ${pip.join(', ')}: ${e.message}`); }) : null;
    const st = await fs.lstat(tmpRoot).catch(() => null);
    if (!st || st.isSymbolicLink() || !st.isDirectory()) throw new Error('the conversation\'s .tmp folder is not a folder');
    const work = await fs.mkdtemp(path.join(tmpRoot, 'preview-'));
    try {
      await fs.chmod(work, shared ? 0o2770 : 0o700);
      const inName = `in${path.extname(name).toLowerCase().replace(/[^.a-z0-9]/g, '') || '.bin'}`;
      await fs.writeFile(path.join(work, inName), await o.input(), { flag: 'wx', mode: shared ? 0o660 : 0o600 });
      const base = this.d.env();
      const env: Record<string, string> = { PATH: base.PATH ?? '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8', AKC_PREVIEW_PY: CONVERT_PY };
      if (pkg) env.PYTHONPATH = path.join(pkg.dir, 'pip');
      const cmd = convertCommand(converter, inName);
      const started = Date.now();
      let code: number | null; let why = '';
      if (this.d.sandbox) {
        const r = await this.d.sandbox.run({ session, sessionDir: sdir, cmd, env, cwd: work, stdin: '', timeoutMs: PREVIEW_LIMITS.convertMs, allow: allowList([], []), ...(pkg ? { pkg } : {}) });
        code = r.code; why = r.reason === 'timeout' ? 'it took longer than 60 s' : r.reason ? r.reason : r.stderr.trim().split('\n').pop() ?? '';
      } else if (this.d.exec) {
        const r = await this.d.exec(cmd, { cwd: work, env, timeoutMs: PREVIEW_LIMITS.convertMs });
        code = r.code; why = r.stderr.trim().split('\n').pop() ?? '';
      } else throw new NeedsError('conversions need the gateway\'s sandbox');
      const made = await fs.lstat(path.join(work, `out.${out.ext}`)).catch(() => null);
      this.log(`preview ${converter}: ${Date.now() - started} ms, ${code === 0 && made?.isFile() ? 'ok' : 'failed'}`);
      if (code !== 0 || !made?.isFile()) throw new Error(`the conversion did not work${why ? `: ${why.slice(0, 300)}` : ''}`);
      if (made.size > PREVIEW_LIMITS.maxOutputBytes) throw new Error('the converted copy is larger than 20 MB');
      await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
      const tmp = `${cached}.${randomBytes(4).toString('hex')}.tmp`;
      await fs.writeFile(tmp, await fs.readFile(path.join(work, `out.${out.ext}`)), { mode: 0o600 });
      await fs.rename(tmp, cached);
      return { key, type: out.type, size: made.size, cached: false };
    } finally { await fs.rm(work, { recursive: true, force: true }).catch(() => undefined); }
  }

  /** previews.get: { key, offset?, length? } → { data, size }. */
  async get(a: Record<string, unknown>): Promise<{ data: string; size: number; type: string }> {
    if (typeof a.key !== 'string' || !PREVIEW_KEY.test(a.key)) throw new Error('key must be a converted copy\'s key');
    const conv = a.key.slice(65) as Converter;
    if (!OUT[conv]) throw new Error('unknown converter');
    const file = path.join(this.dir, `${a.key}.${OUT[conv].ext}`);
    const offset = typeof a.offset === 'number' && a.offset >= 0 ? Math.floor(a.offset) : 0;
    const length = Math.min(PREVIEW_LIMITS.chunkBytes, typeof a.length === 'number' && a.length >= 0 ? Math.floor(a.length) : PREVIEW_LIMITS.chunkBytes);
    const fh = await fs.open(file, 'r').catch(() => { throw new Error('this converted copy is gone; ask for it again'); });
    try {
      const size = (await fh.stat()).size;
      const n = Math.max(0, Math.min(length, size - offset));
      const buf = Buffer.alloc(n);
      if (n) await fh.read(buf, 0, n, offset);
      return { data: buf.toString('base64'), size, type: OUT[conv].type };
    } finally { await fh.close(); }
  }

  /** previews.site: { session, name, path } → { path, type, data, size } for one file of a site zip. */
  async site(a: Record<string, unknown>): Promise<{ path: string; type: string; data: string; size: number }> {
    const { name, file } = await this.source(a.session, a.name);
    const want = sitePath(a.path ?? '');
    if (want === null) throw new Error('that path is not allowed');
    const b = await fs.readFile(file);
    const entries = zipEntries(b);
    if (entries.some((e) => unsafeEntry(e.name))) throw new Error(`${name} has a path that leaves its folder (../); it is not served`);
    const root = siteRootOf(entries.map((e) => e.name));
    if (root === null) throw new Error(`${name} is not a site (no index.html)`);
    const byName = new Map(entries.filter((e) => !e.name.endsWith('/')).map((e) => [e.name, e]));
    const rel = want === '' || want.endsWith('/') ? `${want}index.html` : want;
    let e = byName.get(root + rel) ?? byName.get(`${root}${rel}/index.html`);
    // a single-page app's own routes (/about) get its index.html; a missing asset (with an extension) is 404
    if (!e && !path.posix.extname(rel)) e = byName.get(`${root}index.html`);
    if (!e) throw Object.assign(new Error(`not found: ${want}`), { status: 404 });
    const data = zipRead(b, e);
    // one answer carries it (the wire's 8 MB message, base64)
    if (data.length > PREVIEW_LIMITS.maxSiteFileBytes) throw new Error(`${e.name} is larger than 5 MB`);
    return { path: e.name.slice(root.length), type: siteMime(e.name), data: data.toString('base64'), size: data.length };
  }

  /** Converted copies untouched for `days` go (run with the files sweep). */
  async sweep(days = 30, now = Date.now()): Promise<number> {
    let n = 0;
    for (const f of await fs.readdir(this.dir).catch(() => [] as string[])) {
      const p = path.join(this.dir, f); const st = await fs.stat(p).catch(() => null);
      // only the cached copies (the .repo work folder is not a copy; each conversion removes its own work in it)
      if (st?.isFile() && now - st.mtimeMs > days * 86_400_000) { await fs.rm(p, { force: true }); n++; }
    }
    return n;
  }
}

export const sha256Hex = (b: Buffer) => createHash('sha256').update(b).digest('hex');
