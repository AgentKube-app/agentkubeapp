// The no-IP check for the connector image: scans the bundle and every file the image will hold, and fails on
//   - protected text: text given with --protect (or by a protected-text module) found in the image;
//   - names of internal packages or files;
//   - source maps;
//   - key material and key files.
// Usage: node scripts/no-ip-check.mjs <file-or-folder>... [--protect <file-or-folder>]...
// AGENTKUBEAPP_NO_IP_MODULE may name a module that adds protected text, internal names and its own matcher:
//   export async function protectedText(env) → { texts?: string[], sources?: string[], names?: string[], Matcher?, hitAt? }
// Without one, only --protect text is checked, with a 6-word phrase matcher.
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Internal packages and files that must never be named inside the image. */
export const INTERNAL_NAMES = ['@agentkubeapp/saas', '@agentkubeapp/control', 'admin-page', 'learning'];
const KEY_TEXT = /PRIVATE KEY/;
const KEY_FILE = /\.(key|pem|p12|pfx)$/i;
const MAP_FILE = /\.map$/i;
const MAP_REF = /[#@]\s*sourceMappingURL=/;
/** A file counts as holding protected text at this many distinct shared phrases. */
const HIT_AT = 3;
const PHRASE_WORDS = 6;

/** The default matcher: distinct 6-word phrases shared with the protected text. */
export class PhraseMatcher {
  constructor(texts) {
    this.phrases = new Set();
    for (const t of texts) for (const p of PhraseMatcher.phrases(t)) this.phrases.add(p);
  }
  static phrases(text) {
    const words = text.toLowerCase().match(/[a-z0-9']+/g) ?? [];
    const out = new Set();
    for (let i = 0; i + PHRASE_WORDS <= words.length; i++) out.add(words.slice(i, i + PHRASE_WORDS).join(' '));
    return out;
  }
  get size() { return this.phrases.size; }
  hits(text) {
    let n = 0;
    for (const p of PhraseMatcher.phrases(text)) if (this.phrases.has(p)) n++;
    return n;
  }
}

async function walk(p) {
  const st = await fs.stat(p);
  if (!st.isDirectory()) return [p];
  const out = [];
  for (const e of (await fs.readdir(p)).sort()) out.push(...(await walk(path.join(p, e))));
  return out;
}

/** The protected-text module named by AGENTKUBEAPP_NO_IP_MODULE, when there is one. */
async function loadModule(env) {
  const m = (env.AGENTKUBEAPP_NO_IP_MODULE ?? '').trim();
  if (!m) return null;
  if (!existsSync(m)) throw new Error(`AGENTKUBEAPP_NO_IP_MODULE: no file at ${m}`);
  const mod = await import(pathToFileURL(path.resolve(m)).href);
  return (await mod.protectedText(env)) ?? {};
}

/** Check files and folders. Returns the problems found (none = pass). */
export async function checkNoIp(targets, { protect = [], env = process.env } = {}) {
  const extra = await loadModule(env);
  const texts = [...(extra?.texts ?? [])];
  const sources = [...(extra?.sources ?? [])];
  for (const p of protect) { for (const f of await walk(p)) texts.push(await fs.readFile(f, 'utf8')); sources.push(p); }
  const matcher = extra?.Matcher ? new extra.Matcher(texts) : new PhraseMatcher(texts);
  const hitAt = extra?.hitAt ?? HIT_AT;
  const names = [...INTERNAL_NAMES, ...(extra?.names ?? [])];
  const problems = [];
  let files = 0;
  for (const t of targets) {
    for (const f of await walk(t)) {
      files++;
      const name = path.basename(f);
      const text = await fs.readFile(f, 'utf8');
      if (MAP_FILE.test(name)) problems.push(`${f}: source map file`);
      if (MAP_REF.test(text)) problems.push(`${f}: source map reference`);
      if (KEY_FILE.test(name)) problems.push(`${f}: key file`);
      if (KEY_TEXT.test(text)) problems.push(`${f}: key material (PRIVATE KEY)`);
      for (const n of names) if (text.toLowerCase().includes(n.toLowerCase())) problems.push(`${f}: internal name "${n}"`);
      const hits = texts.length ? matcher.hits(text) : 0;
      if (hits >= hitAt) problems.push(`${f}: protected text (${hits === Infinity ? 'marker' : `${hits} phrases`} matched)`);
    }
  }
  return { problems, files, phrases: matcher.size, sources };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2); const targets = []; const protect = [];
  for (let i = 0; i < args.length; i++) { if (args[i] === '--protect') protect.push(args[++i]); else targets.push(args[i]); }
  if (!targets.length) { console.error('usage: no-ip-check.mjs <file-or-folder>... [--protect <file-or-folder>]'); process.exit(2); }
  checkNoIp(targets, { protect }).then((r) => {
    console.log(`no-ip check: ${r.files} files against ${r.phrases} protected phrases (${r.sources.join(', ') || 'none'})`);
    if (r.problems.length) { console.error(`no-ip check FAILED:\n  ${r.problems.join('\n  ')}`); process.exit(1); }
    if (!r.files) { console.error('no-ip check FAILED: nothing to check'); process.exit(1); }
    console.log('no-ip check: passed');
  }, (e) => { console.error(`no-ip check FAILED: ${e.message}`); process.exit(1); });
}
