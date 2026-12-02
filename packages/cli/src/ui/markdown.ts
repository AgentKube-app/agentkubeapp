// C18 (step 2-10): Markdown drawn in the terminal, for the chat, the builder and Inbox items, as the console renders it:
// **bold**, *italic*, `code`, headings, lists, quotes, rules, code fences and tables. It streams: a paragraph's words go out
// as they arrive, wrapped on word boundaries at the terminal width (S2-112); a table is held until its last row, so its
// columns fit the width; a code fence's lines go out as they are. Plain output (`--plain`, `--json`, piped, NO_COLOR)
// never comes here: it keeps the raw text.
import { rule } from './box.js';
import type { Ui } from './ui.js';

export interface MarkdownStream {
  /** The text to write for this chunk. */
  push: (chunk: string) => string;
  /** What is still held at the end of the reply (a word, a table); no line break added after it. */
  flush: () => string;
  /** True when the last text written ended a line. */
  atLineStart: () => boolean;
}

/** One visible character and its style. */
interface Cell { ch: string; b?: boolean; i?: boolean; c?: boolean; g?: boolean }
type Styled = Cell[];

const BOLD = '\x1b[1m';
const ITALIC = '\x1b[3m';
const RESET = '\x1b[0m';

/** Styled characters as text: runs of the same style share one escape. No colour level: the characters only. */
function draw(ui: Ui, s: Styled): string {
  if (!ui.level) return s.map((x) => x.ch).join('');
  let out = '';
  let i = 0;
  while (i < s.length) {
    const a = s[i];
    let j = i;
    let text = '';
    while (j < s.length && s[j].b === a.b && s[j].i === a.i && s[j].c === a.c && s[j].g === a.g) { text += s[j].ch; j++; }
    let t = a.c ? ui.blue(text) : a.g ? ui.grey(text) : text;
    if (a.b || a.i) t = `${a.b ? BOLD : ''}${a.i ? ITALIC : ''}${t}${RESET}`;
    out += t;
    i = j;
  }
  return out;
}

/** The inline styles of a line, word by word: `**`/`__` bold, `*`/`_` italic at a word's edge, backticks code, `\x`
 *  escapes. The state carries from word to word within a line (a bold phrase), and ends with the line. */
class Inline {
  b = false; i = false; c = false;
  constructor(private base: Partial<Cell> = {}) {}
  reset(base: Partial<Cell> = {}) { this.b = false; this.i = false; this.c = false; this.base = base; }
  word(raw: string): Styled {
    const out: Styled = [];
    const chars = [...raw];
    const put = (ch: string) => out.push({ ch, ...(this.b || this.base.b ? { b: true } : {}), ...(this.i ? { i: true } : {}), ...(this.c ? { c: true } : {}), ...(this.base.g ? { g: true } : {}) });
    for (let k = 0; k < chars.length; k++) {
      const ch = chars[k];
      const next = chars[k + 1];
      if (this.c) { if (ch === '`') this.c = false; else put(ch); continue; }
      if (ch === '\\' && next && /[\\`*_{}[\]()#+\-.!|>~]/.test(next)) { put(next); k++; continue; }
      if (ch === '`') { this.c = true; continue; }
      if ((ch === '*' || ch === '_') && next === ch) {
        // a pair at the word's edge (or a run inside it, **x**y): bold on or off; "a__b" in an identifier stays
        const edge = k === 0 || k + 2 >= chars.length || !/[\p{L}\p{N}]/u.test(chars[k - 1] ?? '') || !/[\p{L}\p{N}]/u.test(chars[k + 2] ?? '');
        if (ch === '*' || edge) { this.b = !this.b; k++; continue; }
      }
      if (ch === '*' || ch === '_') {
        const prev = chars[k - 1];
        const opens = !this.i && (k === 0 || !/[\p{L}\p{N}]/u.test(prev ?? '')) && next !== undefined && !/\s/.test(next) && (ch === '*' || !/[\p{L}\p{N}]/u.test(prev ?? ''));
        const closes = this.i && prev !== undefined && (next === undefined || !/[\p{L}\p{N}]/u.test(next));
        if (opens || closes) { this.i = !this.i; continue; }
      }
      put(ch);
    }
    return out;
  }
}

/** `[text](url)` as "text (url)"; an image `![alt](url)` the same. */
const links = (s: string) => s.replace(/!?\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, t: string, u: string) => (t && t !== u ? `${t} (${u})` : u));

/** A table row's cells: the pipes at the ends dropped, `\|` kept. */
function cells(line: string): string[] {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1);
  return t.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}
const isSeparator = (line: string) => { const c = cells(line); return c.length > 0 && c.every((x) => /^:?-{1,}:?$/.test(x)); };

/** Styled text cut into lines of at most `width` columns, on word boundaries; a longer word is cut inside. */
function wrapStyled(s: Styled, width: number): Styled[] {
  const lines: Styled[] = [];
  let line: Styled = [];
  const words: Styled[] = [];
  let w: Styled = [];
  for (const c of s) { if (c.ch === ' ') { if (w.length) words.push(w); w = []; } else w.push(c); }
  if (w.length) words.push(w);
  for (let word of words) {
    if (line.length && line.length + 1 + word.length > width) { lines.push(line); line = []; }
    if (line.length) line.push({ ch: ' ' });
    while (line.length + word.length > width) {
      const room = width - line.length;
      if (room <= 0) { lines.push(line); line = []; continue; }
      line.push(...word.slice(0, room));
      word = word.slice(room);
      lines.push(line); line = [];
    }
    line.push(...word);
  }
  if (line.length || !lines.length) lines.push(line);
  return lines;
}

/** A Markdown table fitted to `width` columns: the header bold, a rule under it, cells wrapped inside their column. Too
 *  narrow for its columns, each row is printed as "Header: value" lines instead. */
export function tableLines(ui: Ui, rows: string[], width: number): string[] {
  const all = rows.map(cells);
  const sepAt = all.findIndex((r, i) => i > 0 && isSeparator(rows[i]));
  const align = sepAt > 0 ? cells(rows[sepAt]).map((c) => (c.endsWith(':') && !c.startsWith(':') ? 'right' : c.startsWith(':') && c.endsWith(':') ? 'center' : 'left')) : [];
  const head = sepAt > 0 ? all.slice(0, sepAt).flat() : [];
  const body = (sepAt > 0 ? all.slice(sepAt + 1) : all);
  const n = Math.max(head.length, ...body.map((r) => r.length));
  const style = (text: string, bold = false): Styled => { const st = new Inline({ b: bold }); return links(text).split(' ').filter(Boolean).flatMap((word, k) => [...(k ? [{ ch: ' ' }] : []), ...st.word(word)]); };
  const H = Array.from({ length: n }, (_, k) => style(head[k] ?? '', true));
  const B = body.map((r) => Array.from({ length: n }, (_, k) => style(r[k] ?? '')));
  const natural = Array.from({ length: n }, (_, k) => Math.max(H[k].length, ...B.map((r) => r[k].length), 1));
  const gap = 3; // " │ "
  const room = (width > 0 ? width : Infinity) - gap * (n - 1);
  let widths = natural;
  if (natural.reduce((a, b) => a + b, 0) > room) {
    // the narrow columns keep their width; the wide ones share what is left
    const order = natural.map((w, k) => ({ w, k })).sort((a, b) => a.w - b.w);
    widths = new Array(n).fill(0);
    let left = room;
    order.forEach(({ w, k }, idx) => { const share = Math.floor(left / (n - idx)); widths[k] = Math.min(w, share); left -= widths[k]; });
    if (widths.some((w) => w < 4)) {
      // too narrow for columns: one "Header: value" per line, a blank line between rows
      const out: string[] = [];
      B.forEach((r, ri) => {
        if (ri) out.push('');
        r.forEach((c, k) => {
          const label: Styled = H[k].length ? [...H[k], { ch: ':', b: true }, { ch: ' ' }] : [];
          for (const l of wrapStyled([...label, ...c], Math.max(8, width))) out.push(draw(ui, l));
        });
      });
      return out;
    }
  }
  const sep = ui.grey(' │ ');
  const pad = (s: Styled, w: number, a: string) => { const extra = Math.max(0, w - s.length); const left = a === 'right' ? extra : a === 'center' ? Math.floor(extra / 2) : 0; return `${' '.repeat(left)}${draw(ui, s)}${' '.repeat(extra - left)}`; };
  const rowLines = (r: Styled[]): string[] => {
    const wrapped = r.map((c, k) => wrapStyled(c, widths[k]));
    const h = Math.max(...wrapped.map((x) => x.length));
    return Array.from({ length: h }, (_, li) => wrapped.map((x, k) => pad(x[li] ?? [], widths[k], align[k] ?? 'left')).join(sep).trimEnd());
  };
  const out: string[] = [];
  if (sepAt > 0) {
    out.push(...rowLines(H));
    out.push(ui.grey(widths.map((w) => rule(w)).join('─┼─')));
  }
  for (const r of B) out.push(...rowLines(r));
  return out;
}

/** The stream. `width`: the terminal's columns (0: no wrapping); `col`: where the first line starts (after `name ›`). */
export function markdownStream(ui: Ui, width: number, col = 0): MarkdownStream {
  const W = width > 0 ? width : Infinity;
  /** What this line holds until its kind is known (its first word), or the whole line (a table row, a fence). */
  let lead = '';
  let mode: 'start' | 'words' | 'hold' = 'start';
  let fence: string | null = null;
  let table: string[] = [];
  /** The column continuation lines start at (a list item's text, a quote's bar). */
  let hang = 0;
  let hangText = '';
  let inline = new Inline();
  let word = '';
  let spaces = '';
  /** Words of a link held until its `](url)` arrives, and the spaces before it. */
  let link: string | null = null;
  let linkSpaces = '';
  let lastNl = col === 0;
  let lineHasText = false;

  const emit = (s: string) => { if (s) lastNl = s.endsWith('\n'); return s; };
  const newline = (): string => { col = 0; lineHasText = false; return emit('\n'); };
  /** Before a block that needs its own line (a table, a fence), when the first line already has `name ›`. */
  const ownLine = (): string => (col > 0 ? newline() : '');

  const putStyled = (s: Styled): string => {
    if (!s.length) return '';
    let out = '';
    if (lineHasText && col > hang && col + spaces.length + s.length > W) { out += newline() + hangText; col = hang; lineHasText = false; }
    else { out += spaces; col += spaces.length; }
    spaces = '';
    let rest = s;
    while (col + rest.length > W) {
      const room = W - col;
      if (room > 0) out += draw(ui, rest.slice(0, room));
      rest = rest.slice(Math.max(0, room));
      out += newline() + hangText; col = hang;
    }
    out += draw(ui, rest); col += rest.length; lineHasText = true;
    return emit(out);
  };
  /** Words put one after the other, the first after `before`. */
  const putWords = (text: string, before: string): string => text.split(' ').filter(Boolean).map((x, k) => { spaces = k ? ' ' : before; return putStyled(inline.word(x)); }).join('');
  const putWord = (): string => {
    if (!word) return '';
    const w = word; word = '';
    if (link !== null) {
      link += ` ${w}`; spaces = '';
      const at = link.indexOf('](');
      if (at < 0 || !link.slice(at).includes(')')) return '';
      const done = links(link); link = null;
      return putWords(done, linkSpaces);
    }
    if (w.startsWith('[') && !w.includes(']')) { link = w; linkSpaces = spaces; spaces = ''; return ''; }
    return putStyled(inline.word(links(w)));
  };
  const endLink = (): string => { if (link === null) return ''; const l = link; link = null; return putWords(l, linkSpaces); };

  const flushTable = (): string => {
    if (!table.length) return '';
    const rows = table; table = [];
    const real = rows.length > 1 && isSeparator(rows[1]);
    if (!real) {
      // pipes without a separator row: plain lines, wrapped
      let out = '';
      for (const r of rows) { inline.reset(); for (const x of r.trim().split(/\s+/)) { word = x; out += putWord(); spaces = ' '; } spaces = ''; out += endLink() + newline(); }
      return out;
    }
    return emit(ownLine() + tableLines(ui, rows, width > 0 ? width : 0).map((l) => `${l}\n`).join(''));
  };

  /** The end of a held line (a table row or a fence line). */
  const endHeld = (): string => {
    const line = lead; lead = ''; mode = 'start';
    const t = line.trim();
    if (fence !== null) {
      if (t.startsWith(fence)) { fence = null; return ''; }
      col = 0;
      return emit(`  ${ui.level ? ui.grey('│ ') : ''}${line.replace(/\t/g, '  ')}\n`);
    }
    if (/^(```|~~~)/.test(t)) {
      fence = t.slice(0, 3);
      const lang = t.slice(3).trim();
      const out = flushTable() + ownLine();
      return out + (lang ? emit(`  ${ui.grey(lang)}\n`) : '');
    }
    table.push(line);
    return '';
  };

  /** The line's kind, known from its first word (or its end). */
  const decide = (atEnd: boolean): string => {
    const line = lead; lead = '';
    const indent = Math.min(8, (/^[ \t]*/.exec(line)?.[0] ?? '').replace(/\t/g, '  ').length);
    const t = line.trim();
    let out = flushTable();
    mode = 'words';
    inline.reset();
    hang = 0; hangText = '';
    if (!t) { if (atEnd) { mode = 'start'; out += newline(); } return out; }
    const pre = (s: string, base: Partial<Cell> = {}) => { inline.reset(base); out += emit(s); col += [...s.replace(/\x1b\[[0-9;]*m/g, '')].length; hang = col; hangText = ' '.repeat(hang); lineHasText = false; };
    if (atEnd && /^([-*_])(\s*\1){2,}$/.test(t)) { mode = 'start'; out += ownLine(); return out + emit(`${ui.grey(rule(Math.min(W === Infinity ? 40 : W, 40)))}\n`); }
    if (!atEnd && /^#{1,6}$/.test(t)) { pre(' '.repeat(indent), { b: true }); return out; }
    if (!atEnd && /^[-*+]$/.test(t)) { pre(`${' '.repeat(indent)}${ui.level ? ui.grey('•') : '•'} `); return out; }
    if (!atEnd && /^\d{1,3}[.)]$/.test(t)) { pre(`${' '.repeat(indent)}${t.slice(0, -1)}. `); return out; }
    if (t.startsWith('>')) {
      pre(`${' '.repeat(indent)}${ui.grey('│')} `, { g: true });
      hangText = `${' '.repeat(indent)}${ui.grey('│')} `;
      const rest = t.replace(/^>+\s?/, '');
      if (rest) { word = rest; out += putWord(); }
      if (atEnd) { out += endLink() + newline(); mode = 'start'; }
      return out;
    }
    if (indent) pre(' '.repeat(indent));
    word = t;
    out += putWord();
    if (atEnd) { out += endLink() + newline(); mode = 'start'; }
    return out;
  };

  const push = (chunk: string): string => {
    let out = '';
    for (const ch of chunk) {
      if (ch === '\r') continue;
      if (mode === 'hold') { if (ch === '\n') out += endHeld(); else lead += ch; continue; }
      if (mode === 'start') {
        if (ch === '\n') { if (fence !== null || /^\s*(\||```|~~~)/.test(lead)) out += endHeld(); else out += decide(true); continue; }
        lead += ch;
        const t = lead.trimStart();
        if (fence !== null || t.startsWith('|') || t.startsWith('```') || t.startsWith('~~~')) { mode = 'hold'; continue; }
        if ((ch === ' ' || ch === '\t') && t) { lead = lead.slice(0, -1); out += decide(false); spaces = lineHasText || link !== null ? ' ' : ''; }
        continue;
      }
      // words
      if (ch === '\n') { out += putWord() + endLink(); spaces = ''; out += newline(); mode = 'start'; continue; }
      if (ch === ' ' || ch === '\t') { out += putWord(); if (lineHasText || link !== null) spaces += ' '; continue; }
      word += ch;
    }
    return out;
  };

  return {
    push,
    flush: () => {
      let out = '';
      if (mode === 'hold') out += endHeld();
      else if (mode === 'start') { if (lead.trim()) out += decide(true); lead = ''; }
      out += putWord() + endLink();
      out += flushTable();
      spaces = '';
      return out;
    },
    atLineStart: () => lastNl || col === 0,
  };
}

/** A whole Markdown text drawn after a `name ›` prefix that ends at `col` (a transcript's message, a reply that arrived
 *  while the person was typing), at the terminal's width; no line break at the end. */
export function markdownAfter(ui: Ui, text: string, col: number, width = ui.columns): string {
  const s = markdownStream(ui, width, col);
  return (s.push(text) + s.flush()).replace(/\n+$/, '');
}

/** A whole Markdown text drawn for the terminal (Inbox items, a transcript): each line ends with a line break. */
export function renderMarkdown(ui: Ui, text: string, width: number, indent = 0): string {
  const inner = width > 0 ? Math.max(20, width - indent) : 0;
  const s = markdownStream(ui, inner, 0);
  let out = s.push(text) + s.flush();
  if (out && !out.endsWith('\n')) out += '\n';
  out = out.replace(/\n+$/, '\n');
  return indent ? out.split('\n').map((l, i, a) => (i === a.length - 1 && !l ? l : `${' '.repeat(indent)}${l}`)).join('\n') : out;
}
