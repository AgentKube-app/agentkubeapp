// The output kept by the `aka` app, so it can be scrolled back (PageUp/PageDown, the mouse wheel). What commands write is
// read the way a terminal reads it (line breaks, \r, erase line, cursor up for the spinner and the counted tool line,
// colours kept) into whole lines; the lines are cut to the width only when shown, so they wrap again on a resize.

// eslint-disable-next-line no-control-regex
const TOKEN = /\x1b\[([0-9;?]*)([A-Za-z@`])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[78()=>a-zA-Z]?|[\x00-\x1f]|[^\x00-\x1f\x1b]+/gu;
// eslint-disable-next-line no-control-regex
const SGR = /^\x1b\[[0-9;]*m$/;
// eslint-disable-next-line no-control-regex
const SGR_G = /\x1b\[[0-9;]*m/g;

/** The most lines kept; the oldest go first. */
export const MAX_LINES = 10_000;
/** Rows one notch of the mouse wheel scrolls. */
export const WHEEL_ROWS = 3;

const vis = (s: string) => [...s.replace(SGR_G, '')].length;

/** `s` split after `n` visible characters: the colour codes met before the (n+1)th character stay on the left. */
export function splitVisible(s: string, n: number): [string, string] {
  let i = 0; let seen = 0;
  while (i < s.length) {
    if (s[i] === '\x1b') { const m = /^\x1b\[[0-9;]*m/.exec(s.slice(i)); if (m) { i += m[0].length; continue; } }
    if (seen === n) break;
    const cp = s.codePointAt(i)!; i += cp > 0xffff ? 2 : 1; seen++;
  }
  return [s.slice(0, i), s.slice(i)];
}

/** One whole line cut into rows of `width` columns; each row starts with the colours still on from the row before and
 *  ends with a reset. An empty line is one empty row. */
export function wrapRows(line: string, width: number): string[] {
  const w = Math.max(1, width);
  if (vis(line) <= w) return [line];
  const rows: string[] = []; let on = ''; let rest = line;
  while (vis(rest) > w) {
    const [head, tail] = splitVisible(rest, w);
    rows.push(`${on}${head}\x1b[0m`);
    for (const m of head.matchAll(SGR_G)) on = /^\x1b\[0?m$/.test(m[0]) ? '' : on + m[0];
    rest = tail;
  }
  rows.push(`${on}${rest}`);
  return rows;
}

export class Scrollback {
  /** The whole lines; the last one is where the next text goes (with the cursor at `col` of line `row`). */
  lines: string[] = [''];
  row = 0; col = 0;
  /** How many lines were dropped from the top (MAX_LINES), so a line's number stays the same while it is kept. */
  dropped = 0;
  /** Rows scrolled up from the bottom; 0 follows the live output. */
  offset = 0;
  /** Rows that came while scrolled up (the "↓ N new lines" marker). */
  unseen = 0;
  private width = 0;
  private cache: Array<string[] | undefined> = [];

  constructor(private max = MAX_LINES) {}

  /** The text a command wrote, read as a terminal would. */
  write(text: string): void {
    const before = this.offset ? this.totalRows() : 0;
    for (const m of text.matchAll(TOKEN)) {
      const t = m[0];
      if (m[2] !== undefined) this.csi(m[1], m[2], t);
      else if (t === '\n') { this.row++; this.col = 0; if (this.row >= this.lines.length) { this.lines.push(''); } }
      else if (t === '\r') this.col = 0;
      else if (t === '\b') this.col = Math.max(0, this.col - 1);
      else if (t === '\t') this.put(' '.repeat(8 - (this.col % 8)));
      else if (t[0] === '\x1b' || t.length === 1 && t < ' ') continue;
      else this.put(t);
    }
    this.trim();
    if (this.offset) {
      const added = this.totalRows() - before;
      if (added > 0) { this.offset += added; this.unseen += added; }
    }
  }

  private csi(args: string, cmd: string, whole: string): void {
    const n = Number(args.split(';')[0]) || 0;
    const line = this.lines[this.row];
    if (cmd === 'm' && SGR.test(whole)) { this.put(whole); return; }
    if (cmd === 'K') {
      if (n === 2) this.set(this.row, '');
      else if (n === 1) { const [, right] = splitVisible(line, this.col); this.set(this.row, ' '.repeat(this.col) + right); }
      else this.set(this.row, splitVisible(line, this.col)[0]);
    } else if (cmd === 'J') {
      if (n === 0) { this.set(this.row, splitVisible(line, this.col)[0]); this.lines.splice(this.row + 1); this.cache.splice(this.row + 1); }
    } else if (cmd === 'A') this.row = Math.max(0, this.row - (n || 1));
    else if (cmd === 'B') { this.row += n || 1; while (this.lines.length <= this.row) this.lines.push(''); }
    else if (cmd === 'C') this.col += n || 1;
    else if (cmd === 'D') this.col = Math.max(0, this.col - (n || 1));
    else if (cmd === 'G') this.col = Math.max(0, (n || 1) - 1);
  }

  /** Text at the cursor: added at the end of the line, or over what is there. */
  private put(t: string): void {
    const line = this.lines[this.row];
    const len = vis(line);
    if (this.col >= len) this.set(this.row, line + ' '.repeat(this.col - len) + t);
    else {
      const [left, rest] = splitVisible(line, this.col);
      const [, right] = splitVisible(rest, vis(t));
      this.set(this.row, left + t + right);
    }
    this.col += vis(t);
  }

  private set(i: number, text: string): void { this.lines[i] = text; this.cache[i] = undefined; }

  private trim(): void {
    const over = this.lines.length - this.max;
    if (over <= 0) return;
    this.lines.splice(0, over); this.cache.splice(0, over);
    this.row = Math.max(0, this.row - over); this.dropped += over;
  }

  /** Replaces line `n` (counted from the first line ever written) if it is still kept: a pick list drawn again. */
  replace(n: number, text: string): void {
    const i = n - this.dropped;
    if (i >= 0 && i < this.lines.length) this.set(i, text);
  }
  /** The number of the line the cursor is on (counted as replace counts). */
  cursorLine(): number { return this.row + this.dropped; }

  private rowsOf(i: number): string[] {
    return (this.cache[i] ??= wrapRows(this.lines[i], this.width));
  }
  private setWidth(width: number): void {
    if (width !== this.width) { this.width = width; this.cache = []; }
  }
  private totalRows(): number {
    if (!this.width) return this.lines.length;
    let n = 0; for (let i = 0; i < this.lines.length; i++) n += this.rowsOf(i).length;
    return n;
  }

  /** The rows to show in an area of `height` rows: the last ones when following, else `offset` rows up from there. Fewer
   *  rows than the area start at its top. A new width wraps every line again. */
  view(width: number, height: number): string[] {
    const before = this.width ? this.totalRows() : 0;
    this.setWidth(width);
    const total = this.totalRows();
    if (this.offset && before && total !== before) this.offset = Math.max(0, this.offset + total - before);
    this.offset = Math.min(this.offset, Math.max(0, total - height));
    if (!this.offset) this.unseen = 0;
    const end = total - this.offset; const start = Math.max(0, end - height);
    const out: string[] = []; let at = 0;
    for (let i = 0; i < this.lines.length && at < end; i++) {
      const rs = this.rowsOf(i);
      if (at + rs.length > start) for (let k = 0; k < rs.length; k++) { const r = at + k; if (r >= start && r < end) out.push(rs[k]); }
      at += rs.length;
    }
    return out;
  }

  /** Scrolls up (`rows` > 0) or down; at the bottom it follows the live output again. */
  scroll(rows: number, width: number, height: number): void {
    this.setWidth(width);
    const total = this.totalRows();
    this.offset = Math.min(Math.max(0, this.offset + rows), Math.max(0, total - height));
    if (!this.offset) this.unseen = 0;
  }
  /** Back to the bottom, following the live output. */
  follow(): void { this.offset = 0; this.unseen = 0; }
}

/** What the mouse sent: the wheel up or down; any other mouse event is read and dropped. */
export type MouseEvent = 'wheel-up' | 'wheel-down' | 'other';

const wheel = (b: number): MouseEvent => { const base = b & ~(4 | 8 | 16); return base === 64 ? 'wheel-up' : base === 65 ? 'wheel-down' : 'other'; };

/** Takes the mouse reports (SGR `ESC [ < b ; x ; y M|m`, and the older `ESC [ M bxy`) out of what the terminal sent,
 *  so they never reach the input line as typed text. A report cut between two reads is held until the rest arrives. */
export function mouseFilter(onMouse: (e: MouseEvent) => void): (chunk: string) => string {
  let held = '';
  return (chunk) => {
    let s = held + chunk; held = '';
    let out = '';
    for (;;) {
      const i = s.indexOf('\x1b[');
      if (i < 0) { out += s; break; }
      out += s.slice(0, i);
      const rest = s.slice(i);
      const sgr = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(rest);
      if (sgr) { if (sgr[4] === 'M') onMouse(wheel(Number(sgr[1]))); s = rest.slice(sgr[0].length); continue; }
      if (/^\x1b\[<[\d;]*$/.test(rest)) { held = rest; break; }
      if (rest.startsWith('\x1b[M')) {
        if (rest.length < 6) { held = rest; break; }
        onMouse(wheel(rest.charCodeAt(3) - 32)); s = rest.slice(6); continue;
      }
      out += '\x1b['; s = rest.slice(2);
    }
    return out;
  };
}

/** Mouse reporting on (clicks and the wheel, in SGR form), and off again. */
export const MOUSE_ON = '\x1b[?1000h\x1b[?1006h';
export const MOUSE_OFF = '\x1b[?1006l\x1b[?1000l';
