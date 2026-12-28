// Step 2, work package 2-3b: FileRenderers, the part of the Previews interface that decides how a file is shown
// (the automatic Viewer). One source for the gateway side (it detects the type from the content, picks a renderer and
// answers "how do I show this file?" as {kind, link, note}), the console's Viewer and `aka conversation <id> files view`.
//
//   1 detect   detectFile(): the file's first bytes (its signature), text vs binary and the encoding; the name is only a
//              hint (the code language, csv vs plain text). A zip is looked into: Word, Excel, PowerPoint, a site (a zip
//              with index.html at its top or one folder down), or a plain archive.
//   2 look up  the renderer list: FILE_RENDERERS_YAML below (shipped) with the organization's renderers.yaml in front of
//              it (parseRenderers). Each renderer names the types it takes, its mode (as-is | convert | site), the view
//              kind it gives and what it needs (a program on the gateway, or a pinned package through VerifiedPackages).
//   3 answer   the first renderer that matches and whose needs are met; a conversion that fails falls through to the
//              next one, and every list ends with "download" (size, type, Download).
//
// To add a renderer: add an entry to FILE_RENDERERS_YAML (or to renderers.yaml in the organization's repository). A new
// type that an existing kind or converter can show needs no code. The converters themselves are a fixed list run by the
// gateway in its sealed sandbox (CONVERTERS): a renderer file can choose one, never name a command of its own.
import YAML from 'yaml';

/** How the Viewer (console) and the CLI show a file. */
export const VIEW_KINDS = ['text', 'markdown', 'table', 'image', 'pdf', 'video', 'audio', 'html', 'tree', 'site', 'download'] as const;
export type ViewKind = (typeof VIEW_KINDS)[number];
/** as-is: the bytes as they are (SVG made safe first); convert: a viewable copy made on the gateway; site: served as a site. */
export const RENDER_MODES = ['as-is', 'convert', 'site'] as const;
export type RenderMode = (typeof RENDER_MODES)[number];
/** The conversions the gateway knows (connector previews.ts), each run in the sealed sandbox with time and size limits. */
export const CONVERTERS = ['office-pdf', 'docx-html', 'xlsx-html', 'pptx-html', 'heic-jpeg'] as const;
export type Converter = (typeof CONVERTERS)[number];
/** What each converter makes. */
export const CONVERTER_OUTPUT: Record<Converter, { type: string; ext: string }> = {
  'office-pdf': { type: 'application/pdf', ext: 'pdf' },
  'docx-html': { type: 'text/html', ext: 'html' },
  'xlsx-html': { type: 'text/html', ext: 'html' },
  'pptx-html': { type: 'text/html', ext: 'html' },
  'heic-jpeg': { type: 'image/jpeg', ext: 'jpg' },
};

export interface RendererNeeds { command?: string[]; pypi?: string[] }
export interface RendererEntry {
  id: string;
  /** Media types (detected, not the name's); `text/*` matches every text type; `*` matches anything. */
  types: string[];
  mode: RenderMode;
  kind: ViewKind;
  converter?: Converter;
  needs?: RendererNeeds;
  note?: string;
  source: 'shipped' | 'org';
}

/** The organization's file in its repository. */
export const RENDERERS_YAML = 'renderers.yaml';

/** The renderer list shipped with AgentKubeApp, first match wins. */
export const FILE_RENDERERS_YAML = `# AgentKubeApp's renderer list (Previews › FileRenderers, the shipped plug). First match wins.
# An organization puts its own entries in renderers.yaml (same shape) in front of these, and can turn entries off with
# off: [id, …]. mode: as-is | convert | site; kind: what the Viewer draws; converter: one of the gateway's conversions.
renderers:
  - { id: markdown, types: [text/markdown], mode: as-is, kind: markdown, note: "Markdown, shown as a page" }
  - { id: table, types: [text/csv, text/tab-separated-values], mode: as-is, kind: table, note: A table }
  - { id: html, types: [text/html], mode: as-is, kind: html, note: "A web page, shown with scripts off" }
  - { id: svg, types: [image/svg+xml], mode: as-is, kind: image, note: "An SVG drawing, made safe first (scripts and links removed)" }
  - { id: code, types: ["text/*", application/json, application/xml, application/yaml, application/x-ipynb+json], mode: as-is, kind: text }
  - { id: image, types: [image/png, image/jpeg, image/gif, image/webp], mode: as-is, kind: image, note: An image }
  - { id: heic, types: [image/heic], mode: convert, converter: heic-jpeg, kind: image, needs: { pypi: [pillow-heif==0.18.0] }, note: "A HEIC photo, converted to JPEG on your gateway" }
  - { id: pdf, types: [application/pdf], mode: as-is, kind: pdf, note: A PDF }
  - { id: video, types: [video/mp4, video/webm, video/ogg], mode: as-is, kind: video, note: A video }
  - { id: audio, types: [audio/mpeg, audio/wav, audio/ogg, audio/mp4, audio/flac, audio/aac], mode: as-is, kind: audio, note: A sound file }
  - { id: office-pdf, types: [application/vnd.openxmlformats-officedocument.wordprocessingml.document, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.openxmlformats-officedocument.presentationml.presentation, application/msword, application/vnd.ms-excel, application/vnd.ms-powerpoint], mode: convert, converter: office-pdf, kind: pdf, needs: { command: [soffice] }, note: "Converted to PDF on your gateway (LibreOffice)" }
  - { id: docx-html, types: [application/vnd.openxmlformats-officedocument.wordprocessingml.document], mode: convert, converter: docx-html, kind: html, note: "A Word document, converted to a simple page on your gateway" }
  - { id: xlsx-html, types: [application/vnd.openxmlformats-officedocument.spreadsheetml.sheet], mode: convert, converter: xlsx-html, kind: html, note: "An Excel workbook, converted to tables on your gateway" }
  - { id: pptx-html, types: [application/vnd.openxmlformats-officedocument.presentationml.presentation], mode: convert, converter: pptx-html, kind: html, note: "A PowerPoint deck, its slides' text on your gateway" }
  - { id: site, types: [application/x-site+zip], mode: site, kind: site, note: "A site: it runs at its preview link" }
  - { id: zip, types: [application/zip], mode: as-is, kind: tree, note: "An archive: click a file inside to view it" }
  - { id: download, types: ["*"], mode: as-is, kind: download }
`;

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const TYPE = /^(\*|[a-z0-9][a-z0-9.+-]*\/(\*|[a-z0-9][a-z0-9.+-]*))$/;
const isOne = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

export interface RendererFile { entries: RendererEntry[]; off: string[]; problems: string[] }

/** Reads a renderer list (the shipped one, or the organization's renderers.yaml). Problems are reported, a bad entry is
 *  left out, nothing is thrown. A renderer file can never give a command: `converter` is one of CONVERTERS. */
export function parseRenderers(text: string | null | undefined, source: 'shipped' | 'org'): RendererFile {
  const problems: string[] = [];
  if (!text || !text.trim()) return { entries: [], off: [], problems };
  let raw: unknown;
  try { raw = YAML.parse(text); } catch (e) { return { entries: [], off: [], problems: [`not valid YAML: ${(e as Error).message.split('\n')[0]}`] }; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { entries: [], off: [], problems: ['expected a mapping with renderers:'] };
  const o = raw as Record<string, unknown>;
  const entries: RendererEntry[] = [];
  const list = o.renderers ?? [];
  if (!Array.isArray(list)) problems.push('renderers: expected a list');
  for (const [i, x] of (Array.isArray(list) ? list : []).entries()) {
    const where = `renderers[${i}]`;
    if (!x || typeof x !== 'object') { problems.push(`${where}: expected a mapping`); continue; }
    const e = x as Record<string, unknown>;
    if (typeof e.id !== 'string' || !ID.test(e.id)) { problems.push(`${where}: id must be lower-case letters, digits and -`); continue; }
    const types = Array.isArray(e.types) ? e.types.filter((t): t is string => typeof t === 'string' && TYPE.test(t.toLowerCase())).map((t) => t.toLowerCase()) : [];
    if (!types.length) { problems.push(`${e.id}: types: a list of media types`); continue; }
    if (!isOne(RENDER_MODES, e.mode)) { problems.push(`${e.id}: mode: as-is, convert or site`); continue; }
    if (!isOne(VIEW_KINDS, e.kind)) { problems.push(`${e.id}: kind: one of ${VIEW_KINDS.join(', ')}`); continue; }
    if (e.mode === 'convert' && !isOne(CONVERTERS, e.converter)) { problems.push(`${e.id}: converter: one of ${CONVERTERS.join(', ')}`); continue; }
    let needs: RendererNeeds | undefined;
    if (e.needs && typeof e.needs === 'object') {
      const n = e.needs as Record<string, unknown>;
      const command = Array.isArray(n.command) ? n.command.filter((c): c is string => typeof c === 'string' && /^[a-z0-9][a-z0-9._-]{0,40}$/.test(c)) : [];
      const pypi = Array.isArray(n.pypi) ? n.pypi.filter((p): p is string => typeof p === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*==\d+\.\d+\.\d+$/.test(p)) : [];
      if (Array.isArray(n.pypi) && pypi.length !== n.pypi.length) problems.push(`${e.id}: needs.pypi: exact versions only (name==1.2.3)`);
      if (command.length || pypi.length) needs = { ...(command.length ? { command } : {}), ...(pypi.length ? { pypi } : {}) };
    }
    entries.push({ id: e.id, types, mode: e.mode, kind: e.kind, ...(e.mode === 'convert' ? { converter: e.converter as Converter } : {}), ...(needs ? { needs } : {}), ...(typeof e.note === 'string' && e.note.trim() ? { note: e.note.trim().slice(0, 200) } : {}), source });
  }
  const off = Array.isArray(o.off) ? o.off.filter((x): x is string => typeof x === 'string' && ID.test(x)) : [];
  return { entries, off, problems };
}

/** The shipped renderers. */
export const shippedRenderers = (): RendererEntry[] => parseRenderers(FILE_RENDERERS_YAML, 'shipped').entries;

/** The organization's entries in front of the shipped ones (an org entry with a shipped id replaces it), minus `off`.
 *  The last-resort download renderer is never turned off. */
export function mergeRenderers(shipped: RendererEntry[], org: RendererFile | null): RendererEntry[] {
  const off = new Set(org?.off ?? []);
  const mine = org?.entries ?? [];
  const ids = new Set(mine.map((e) => e.id));
  return [...mine, ...shipped.filter((e) => !ids.has(e.id))].filter((e) => e.id === 'download' || !off.has(e.id));
}

/** Whether a renderer takes a type. */
export function rendererTakes(r: RendererEntry, type: string): boolean {
  const t = type.toLowerCase();
  return r.types.some((x) => x === '*' || x === t || (x.endsWith('/*') && t.startsWith(x.slice(0, -1))));
}

/** The renderers that take a detected type, in order (the gateway tries them until one works). */
export const renderersFor = (list: RendererEntry[], type: string): RendererEntry[] => list.filter((r) => rendererTakes(r, type));

// ---- detection -----------------------------------------------------------------------------------------------------

export interface ZipName { name: string; size: number; dir: boolean; /** ../, an absolute path or a drive letter. */ unsafe: boolean }

/** A zip's entries from its central directory (no decompression). Throws when it is not a zip. */
export function zipNames(bytes: Uint8Array, max = 5000): ZipName[] {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip file');
  const count = Math.min(dv.getUint16(eocd + 10, true), max);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out: ZipName[] = [];
  for (let n = 0; n < count && p + 46 <= bytes.length; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const size = dv.getUint32(p + 24, true);
    const len = dv.getUint16(p + 28, true); const extra = dv.getUint16(p + 30, true); const comment = dv.getUint16(p + 32, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + len));
    out.push({ name, size, dir: name.endsWith('/'), unsafe: unsafeZipPath(name) });
    p += 46 + len + extra + comment;
  }
  return out;
}

/** A path inside an archive that would leave the folder it is unpacked in (zip slip): `..`, absolute, `C:`, or a NUL. */
export function unsafeZipPath(name: string): boolean {
  const n = name.replace(/\\/g, '/');
  return n.startsWith('/') || /^[A-Za-z]:/.test(n) || n.split('/').some((x) => x === '..') || n.includes('\0');
}

/** Where a site zip's index.html is: '' (top) or 'dist/' (one folder down, the only top folder). Null: not a site. */
export function siteRoot(names: Array<{ name: string }>): string | null {
  const files = names.map((x) => x.name.replace(/\\/g, '/')).filter((n) => !n.startsWith('__MACOSX/'));
  if (files.includes('index.html')) return '';
  const tops = new Set(files.map((n) => n.split('/')[0]));
  for (const t of tops) if (files.includes(`${t}/index.html`) && tops.size === 1) return `${t}/`;
  // a React project zipped with its build: dist/ or build/ holding index.html next to the sources
  for (const t of ['dist', 'build', 'out', 'public']) if (files.includes(`${t}/index.html`) && files.some((n) => n.startsWith(`${t}/`) && n !== `${t}/index.html`)) return `${t}/`;
  return null;
}

/** Code languages by extension (the name is only a hint for this). */
export const CODE_LANGUAGES: Record<string, string> = {
  py: 'python', cs: 'csharp', csx: 'csharp', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript',
  json: 'json', ipynb: 'json', yaml: 'yaml', yml: 'yaml', sql: 'sql', sh: 'bash', bash: 'bash', zsh: 'bash', ps1: 'powershell', bicep: 'bicep', tf: 'hcl', tfvars: 'hcl', hcl: 'hcl',
  go: 'go', rs: 'rust', java: 'java', kt: 'kotlin', swift: 'swift', rb: 'ruby', php: 'php', c: 'c', h: 'c', cpp: 'cpp', hpp: 'cpp', cc: 'cpp', css: 'css', scss: 'css',
  html: 'html', htm: 'html', xml: 'xml', csproj: 'xml', props: 'xml', svg: 'xml', toml: 'toml', ini: 'ini', cfg: 'ini', conf: 'ini', env: 'ini', md: 'markdown', markdown: 'markdown',
  dockerfile: 'dockerfile', txt: 'text', log: 'text', csv: 'text', tsv: 'text',
};
const LANGUAGE_LABEL: Record<string, string> = { python: 'Python', csharp: 'C#', javascript: 'JavaScript', typescript: 'TypeScript', json: 'JSON', yaml: 'YAML', sql: 'SQL', bash: 'Shell', powershell: 'PowerShell', bicep: 'Bicep', hcl: 'Terraform', go: 'Go', rust: 'Rust', java: 'Java', kotlin: 'Kotlin', swift: 'Swift', ruby: 'Ruby', php: 'PHP', c: 'C', cpp: 'C++', css: 'CSS', html: 'HTML', xml: 'XML', toml: 'TOML', ini: 'settings', dockerfile: 'Dockerfile', markdown: 'Markdown', text: 'plain text' };
export const languageLabel = (lang: string | undefined): string => (lang ? LANGUAGE_LABEL[lang] ?? lang : 'plain text');

export interface Detected {
  /** The media type worked out from the content (the name decides only csv/tsv/markdown/json/yaml among texts). */
  type: string;
  text: boolean;
  encoding?: 'utf-8' | 'utf-8-bom' | 'utf-16le' | 'utf-16be';
  /** Text: the code language from the name. */
  language?: string;
  /** Markdown: it starts with a --- front matter block. */
  frontMatter?: boolean;
  /** A site zip: where index.html is ('' or 'dist/'). */
  site?: string;
  /** A zip: its entries; any unsafe path refuses the archive's tree and site. */
  zip?: { entries: number; unsafe: number };
  /** The name said something else (e.g. a .txt that is binary). */
  mismatch?: string;
}

const extOf = (name: string): string => {
  const b = name.split('/').pop() ?? name;
  if (/^dockerfile$/i.test(b)) return 'dockerfile';
  const i = b.lastIndexOf('.');
  return i <= 0 ? '' : b.slice(i + 1).toLowerCase();
};
const starts = (b: Uint8Array, sig: number[], at = 0) => b.length >= at + sig.length && sig.every((x, i) => b[at + i] === x);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, Math.min(to, b.length)));

/** Whether bytes are text, and in which encoding: a UTF-16 BOM, else no NUL in the sample and valid UTF-8. */
export function textEncoding(b: Uint8Array): Detected['encoding'] | null {
  if (starts(b, [0xff, 0xfe])) return 'utf-16le';
  if (starts(b, [0xfe, 0xff])) return 'utf-16be';
  const sample = b.subarray(0, 64 * 1024);
  if (sample.includes(0)) return null;
  // cut a multi-byte character the sample ends inside
  let end = sample.length;
  if (b.length > sample.length) { let k = end - 1; let back = 0; while (k >= 0 && back < 4 && (sample[k] & 0xc0) === 0x80) { k--; back++; } if (k >= 0 && sample[k] >= 0xc0) end = k; }
  try { new TextDecoder('utf-8', { fatal: true }).decode(sample.subarray(0, end)); } catch { return null; }
  // control characters other than tab, line breaks and form feed: binary
  let ctl = 0;
  for (let i = 0; i < Math.min(end, 8192); i++) { const c = sample[i]; if (c < 9 || (c > 13 && c < 32 && c !== 27)) ctl++; }
  if (ctl > 8) return null;
  return starts(b, [0xef, 0xbb, 0xbf]) ? 'utf-8-bom' : 'utf-8';
}

const OFFICE: Record<string, string> = {
  word: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xl: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
const TEXT_BY_EXT: Record<string, string> = { csv: 'text/csv', tsv: 'text/tab-separated-values', md: 'text/markdown', markdown: 'text/markdown', json: 'application/json', ipynb: 'application/x-ipynb+json', yaml: 'application/yaml', yml: 'application/yaml', xml: 'application/xml', html: 'text/html', htm: 'text/html', css: 'text/css' };
/** What the name says the type is, to report a mismatch (only for the common ones). */
const NAME_TYPES: Record<string, string> = { txt: 'text', md: 'text', csv: 'text', json: 'text', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', mp4: 'video/mp4', docx: OFFICE.word, xlsx: OFFICE.xl, pptx: OFFICE.ppt, zip: 'application/zip' };

/** The type of a file from its content; the name is a hint for text kinds and the code language only. */
export function detectFile(name: string, bytes: Uint8Array): Detected {
  const ext = extOf(name);
  const b = bytes;
  const mark = (d: Detected): Detected => {
    const said = NAME_TYPES[ext];
    if (said && (said === 'text' ? !d.text : said !== d.type && !(said === 'application/zip' && d.type === 'application/x-site+zip'))) d.mismatch = `the name says .${ext}, the content is ${d.text ? 'text' : d.type}`;
    return d;
  };
  if (starts(b, [0x25, 0x50, 0x44, 0x46, 0x2d])) return mark({ type: 'application/pdf', text: false });
  if (starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return mark({ type: 'image/png', text: false });
  if (starts(b, [0xff, 0xd8, 0xff])) return mark({ type: 'image/jpeg', text: false });
  if (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a') return mark({ type: 'image/gif', text: false });
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return mark({ type: 'image/webp', text: false });
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WAVE') return mark({ type: 'audio/wav', text: false });
  if (ascii(b, 4, 8) === 'ftyp') {
    const brand = ascii(b, 8, 12).toLowerCase();
    if (/^(heic|heix|heim|heis|hevc|hevx|mif1|msf1)$/.test(brand)) return mark({ type: 'image/heic', text: false });
    if (brand.startsWith('m4a') || brand === 'm4b ') return mark({ type: 'audio/mp4', text: false });
    if (brand === 'qt  ') return mark({ type: 'video/quicktime', text: false });
    return mark({ type: 'video/mp4', text: false });
  }
  if (starts(b, [0x1a, 0x45, 0xdf, 0xa3])) return mark({ type: 'video/webm', text: false });
  if (ascii(b, 0, 4) === 'OggS') return mark({ type: ext === 'ogv' ? 'video/ogg' : 'audio/ogg', text: false });
  if (ascii(b, 0, 4) === 'fLaC') return mark({ type: 'audio/flac', text: false });
  if (ascii(b, 0, 3) === 'ID3' || (b.length > 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0)) {
    // MPEG audio frame sync (ADTS AAC has layer bits 00)
    return mark({ type: (b[1] & 0x06) === 0 ? 'audio/aac' : 'audio/mpeg', text: false });
  }
  if (starts(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    const old: Record<string, string> = { doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint' };
    return mark({ type: old[ext] ?? 'application/x-ole-storage', text: false });
  }
  if (starts(b, [0x50, 0x4b, 0x03, 0x04]) || starts(b, [0x50, 0x4b, 0x05, 0x06])) {
    let names: ZipName[] = [];
    try { names = zipNames(b); } catch { return mark({ type: 'application/octet-stream', text: false }); }
    const unsafe = names.filter((n) => n.unsafe).length;
    const zip = { entries: names.length, unsafe };
    const has = (p: string) => names.some((n) => n.name.startsWith(p));
    if (names.some((n) => n.name === '[Content_Types].xml')) {
      for (const [dir, type] of Object.entries(OFFICE)) if (has(`${dir}/`)) return mark({ type, text: false, zip });
    }
    const root = unsafe ? null : siteRoot(names);
    if (root !== null) return mark({ type: 'application/x-site+zip', text: false, site: root, zip });
    return mark({ type: 'application/zip', text: false, zip });
  }
  if (starts(b, [0x1f, 0x8b])) return mark({ type: 'application/gzip', text: false });
  const enc = textEncoding(b);
  if (!enc) return mark({ type: 'application/octet-stream', text: false });
  const head = (enc.startsWith('utf-16') ? '' : new TextDecoder().decode(b.subarray(0, 4096))).replace(/^﻿/, '');
  const lead = head.replace(/^(\s|<\?xml[^>]*\?>|<!--[\s\S]*?-->|<!DOCTYPE svg[^>]*>)*/i, '');
  if (/^<svg[\s>]/i.test(lead)) return mark({ type: 'image/svg+xml', text: true, encoding: enc, language: 'xml' });
  if (/^\s*(<!doctype html|<html[\s>])/i.test(head)) return mark({ type: 'text/html', text: true, encoding: enc, language: 'html' });
  const type = TEXT_BY_EXT[ext] ?? (CODE_LANGUAGES[ext] && CODE_LANGUAGES[ext] !== 'text' ? `text/x-${CODE_LANGUAGES[ext]}` : 'text/plain');
  const d: Detected = { type, text: true, encoding: enc, language: CODE_LANGUAGES[ext] ?? 'text' };
  if (type === 'text/markdown' && /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.test(head)) d.frontMatter = true;
  return mark(d);
}

/** A markdown file's front matter (the --- block) and its body, for the formatted page. */
export function splitFrontMatter(text: string): { front: Array<[string, string]>; body: string } {
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { front: [], body: text };
  const front: Array<[string, string]> = [];
  try {
    const v = YAML.parse(m[1]) as unknown;
    if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k, x] of Object.entries(v as Record<string, unknown>)) front.push([k, typeof x === 'string' ? x : JSON.stringify(x)]);
  } catch { for (const line of m[1].split(/\r?\n/)) { const i = line.indexOf(':'); if (i > 0) front.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]); } }
  return { front, body: text.slice(m[0].length) };
}

// ---- the answer's words (console and CLI) ---------------------------------------------------------------------------

/** "how do I show this file?": the one answer the console's Viewer and the CLI read. */
export interface ViewAnswer {
  name: string;
  kind: ViewKind;
  /** What to fetch to show it: the file, its converted copy, the made-safe SVG, or a site's preview link. */
  link: string;
  /** One line for the person (the console under the frame, the CLI as is). */
  note: string;
  /** The detected type and the renderer that answered. */
  type: string;
  renderer: string;
  mode: RenderMode;
  size: number;
  /** The original bytes, always. */
  download: string;
  language?: string;
  encoding?: string;
  frontMatter?: boolean;
  /** A zip's files (kind tree), each viewable by its own link. */
  entries?: Array<{ name: string; size: number; dir: boolean; view?: string }>;
  /** A zip a person sent holds a website: no link was made. The question to ask them, and its two buttons; the same view
   *  asked again with their yes (`openSite`) answers the site's link. */
  siteOffer?: { title: string; text: string; open: string; files: string };
  /** convert: whether the copy came from the gateway's cache. */
  cached?: boolean;
  /** Renderers tried before this one and why they were passed over. */
  skipped?: Array<{ renderer: string; why: string }>;
}

const human = (n: number) => (n >= 1024 * 1024 ? `${Math.round((n / 1024 / 1024) * 10) / 10} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} bytes`);
/** The note for each kind when the renderer gives none. */
export function viewNote(kind: ViewKind, o: { size: number; type: string; language?: string; why?: string }): string {
  switch (kind) {
    case 'text': return `${languageLabel(o.language)}${o.language && o.language !== 'text' ? ' code' : ''}`;
    case 'download': return `No preview for this kind of file (${o.type}, ${human(o.size)})${o.why ? `: ${o.why}` : ''}. Download it to open it.`;
    default: return '';
  }
}
export const humanBytes = human;
