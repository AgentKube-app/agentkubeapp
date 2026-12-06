// The `aka` app (cli-look-and-feel.md §4.1): the brand header pinned at the top, command results scrolling underneath in
// an ANSI scroll region, the input line `›` between two rules and the status bar at the bottom. Commands are typed
// without `aka`; each one runs through the CLI's command handlers. Ctrl-C clears the input or stops a running turn,
// Ctrl-D (on an empty line) and /exit leave. The terminal is put back as it was on the way out, errors included.
import { emitKeypressEvents } from 'node:readline';
import { SYM, rule, stripAnsi, truncate, visibleWidth } from './box.js';
import type { Ui } from './ui.js';
import { wrapLine } from './wrap.js';

export interface AppTerminal {
  input: NodeJS.ReadableStream & { setRawMode?: (raw: boolean) => unknown; isTTY?: boolean };
  output: { write: (s: string) => unknown; columns?: number; rows?: number; on?: (ev: 'resize', fn: () => void) => unknown; off?: (ev: 'resize', fn: () => void) => unknown };
}

/** What a command running inside the app writes to and reads from. */
export interface AppIo {
  out: (text: string) => void;
  err: (text: string) => void;
  ask: (prompt: string) => Promise<string | null>;
  onInterrupt: (fn: () => void) => () => void;
  columns: number;
  /** Lines shown under the input line instead of the status bar (the chat's settings bar, §9.1); null puts the status bar back. */
  setStatus: (lines: string[] | null) => void;
  /** A list chosen with ↑ ↓ and Enter (§9.3), drawn in the results; Esc or Ctrl-C answers null. */
  pick: (count: number, render: (i: number, selected: boolean) => string, initial?: number) => Promise<number | null>;
}

export interface AppOptions {
  term: AppTerminal;
  ui: Ui;
  /** The header lines for a width (the one-line form below 72 columns). */
  header: (columns: number) => string[] | Promise<string[]>;
  /** The status bar text. */
  status: () => string;
  /** Runs one command line (the words after `aka`). Resolves with its exit code. */
  run: (words: string[], io: AppIo) => Promise<number>;
  /** True for the commands after which the header is read again (sign-in, a new agent…). */
  refreshAfter?: (words: string[]) => boolean;
  /** A command to run as soon as the app opens (`aka agent <name> chat` from the shell); `leave` closes the app after it. */
  start?: { words: string[]; leave: boolean };
}

interface Key { name?: string; ctrl?: boolean; meta?: boolean; sequence?: string }

/** Splits a typed line into words; "double" and 'single' quotes keep spaces. */
export function splitLine(line: string): string[] {
  const words: string[] = []; let cur = ''; let quote: string | null = null; let has = false;
  for (const ch of line) {
    if (quote) { if (ch === quote) quote = null; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; has = true; continue; }
    if (/\s/.test(ch)) { if (has || cur) words.push(cur); cur = ''; has = false; continue; }
    cur += ch;
  }
  if (has || cur) words.push(cur);
  return words;
}

/** The rules and the input line; the status lines come under them. */
const INPUT_ROWS = 3;

/** Opens the app; resolves with 0 when the person leaves. */
export function runApp(o: AppOptions): Promise<number> {
  const { term, ui } = o;
  const out = (s: string) => { term.output.write(s); };
  const size = () => ({ cols: term.output.columns || 80, rows: term.output.rows || 24 });

  let headerLines: string[] = [];
  let top = 1; let bottom = 1;
  let buf: string[] = []; let cur = 0;
  let running = false;
  let asking: ((l: string | null) => void) | null = null;
  const interrupts: Array<() => void> = [];
  let done!: (code: number) => void;
  const finished = new Promise<number>((r) => (done = r));
  let closed = false;
  /** The status lines a command set (null: the status bar). */
  let statusLines: string[] | null = null;
  const bottomRows = () => INPUT_ROWS + (statusLines?.length ?? 1);
  let picking: { count: number; render: (i: number, sel: boolean) => string; sel: number; done: (i: number | null) => void } | null = null;
  /** Where the last question's prompt ends, so its answer is wrapped from there. */
  let promptCol = 0;

  const drawBottom = () => {
    const { cols, rows } = size();
    const room = Math.max(1, cols - 3);
    const start = Math.max(0, cur - room + 1);
    // 2-1b (P7): a pasted line break shows as ⏎ on the one input line
    const shown = buf.slice(start, start + room).join('').replace(/\n/g, '⏎');
    const status = statusLines ?? [ui.grey(truncate(o.status(), cols - 1))];
    const input = rows - status.length - 1;
    out(`\x1b[${input - 1};1H\x1b[2K${ui.grey(rule(cols))}`);
    out(`\x1b[${input};1H\x1b[2K${ui.blue(SYM.prompt)} ${shown}`);
    out(`\x1b[${input + 1};1H\x1b[2K${ui.grey(rule(cols))}`);
    status.forEach((l, i) => out(`\x1b[${input + 2 + i};1H\x1b[2K${visibleWidth(l) < cols ? l : ui.grey(truncate(stripAnsi(l), cols - 1))}`));
    out(`\x1b[${input};${3 + cur - start}H`);
  };
  /** Text into the results area, where the last output stopped. */
  const write = (text: string) => {
    if (closed || !text) return;
    out(`\x1b8${text.replace(/\r?\n/g, '\r\n')}\x1b7`);
    drawBottom();
  };
  const drawHeader = () => headerLines.forEach((l, i) => out(`\x1b[${i + 1};1H\x1b[2K${l}`));
  /** Header, scroll region, bottom. `fresh` clears the screen and starts the results under the header. */
  const layout = async (fresh: boolean) => {
    const { cols, rows } = size();
    let lines = await o.header(cols);
    // A short terminal keeps room for results: the one-line header.
    if (rows - lines.length - bottomRows() < 6) lines = await o.header(0);
    const changed = lines.length !== headerLines.length;
    headerLines = lines.map((l) => (visibleWidth(l) > cols ? truncate(l, cols) : l));
    if (fresh) out('\x1b[2J');
    drawHeader();
    if (fresh || changed) {
      top = headerLines.length + 1; bottom = Math.max(top, rows - bottomRows());
      for (let r = bottom + 1; r <= rows; r++) out(`\x1b[${r};1H\x1b[2K`);
      out(`\x1b[${top};${bottom}r`);
      out(`\x1b[${fresh ? top : bottom};1H\x1b7`);
    }
    drawBottom();
  };

  const restore = () => {
    if (closed) return;
    closed = true;
    term.input.off?.('keypress', onKeyGuarded as never);
    term.output.off?.('resize', onResize);
    // Back to the whole screen, the cursor after the last result, the input area cleared, bracketed paste off.
    out('\x1b[?2004l\x1b[r\x1b8\x1b[J\x1b[0m\x1b[?25h');
    try { term.input.setRawMode?.(false); } catch { /* not a terminal any more */ }
    (term.input as { pause?: () => void }).pause?.();
  };
  const leave = (code = 0) => { asking?.(null); asking = null; picking?.done(null); restore(); done(code); };

  /** New status lines: the results area grows or shrinks; what was last written stays above the input line. */
  const setStatus = (lines: string[] | null) => {
    if (closed) return;
    const before = bottomRows();
    statusLines = lines && lines.length ? lines : null;
    const k = bottomRows() - before;
    const { rows } = size();
    const nextBottom = Math.max(top, rows - bottomRows());
    if (k > 0) {
      // Scroll the results up by k inside the old region, so the last lines are not under the new status rows.
      out(`\x1b8${'\n'.repeat(k)}\x1b[${k}A\x1b7`);
    } else if (k < 0) for (let r = bottom + 1; r <= nextBottom; r++) out(`\x1b[${r};1H\x1b[2K`);
    if (k !== 0) { bottom = nextBottom; out(`\x1b[${top};${bottom}r`); }
    drawBottom();
  };
  const drawPick = () => {
    if (!picking) return;
    const p = picking;
    let text = `\x1b8\x1b[${p.count}A`;
    for (let i = 0; i < p.count; i++) text += `\r\x1b[2K${p.render(i, i === p.sel)}\n`;
    out(`${text}\x1b7`);
    drawBottom();
  };

  const io: AppIo = {
    out: write,
    err: write,
    ask: (prompt) => {
      if (closed) return Promise.resolve(null);
      promptCol = visibleWidth(prompt.slice(prompt.lastIndexOf('\n') + 1));
      write(prompt);
      return new Promise((res) => { asking = (l) => { asking = null; res(l); }; });
    },
    onInterrupt: (fn) => { interrupts.push(fn); return () => { const i = interrupts.lastIndexOf(fn); if (i >= 0) interrupts.splice(i, 1); }; },
    get columns() { return size().cols; },
    setStatus,
    pick: (count, render, initial = 0) => {
      if (closed || count < 1) return Promise.resolve(null);
      let text = '';
      for (let i = 0; i < count; i++) text += `${render(i, i === initial)}\n`;
      write(text);
      return new Promise((res) => { picking = { count, render, sel: Math.min(Math.max(0, initial), count - 1), done: (i) => { picking = null; res(i); } }; });
    },
  };

  const submit = async (line: string) => {
    write(`${ui.blue(SYM.prompt)} ${wrapLine(line, size().cols, 2)}\n`);
    const t = line.trim();
    if (t === '/exit') { leave(0); return; }
    // every command works with or without a leading `/` (`/agents` is `agents`); `/` alone lists them, as `/help` does.
    // An unknown word is answered by the command line itself ("Unknown command …"), the same as in the shell.
    let words = t === '/' || t === '/help' ? ['help'] : splitLine(t.startsWith('/') ? t.slice(1) : t);
    if (words[0] === 'aka' || words[0] === 'agentkubeapp') words = words.slice(1);
    if (!words.length) return;
    running = true;
    try { await o.run(words, io); } catch (e) { write(`${ui.fail((e as Error).message)}\n`); } finally { running = false; }
    if (closed) return;
    setStatus(null);
    write('\n');
    if (o.refreshAfter?.(words)) { try { await layout(false); } catch { /* keep the old header */ } }
  };

  /** 2-1b (P7): inside a bracketed paste, Enter is a line break of the pasted text, not the end of the answer. */
  let pasting = false;
  const onKey = (str: string | undefined, key: Key = {}) => {
    if (closed) return;
    const name = key.name;
    if (name === 'paste-start') { pasting = true; return; }
    if (name === 'paste-end') { pasting = false; drawBottom(); return; }
    if (pasting && !picking && (name === 'return' || name === 'enter')) { buf.splice(cur, 0, '\n'); cur++; return; }
    if (picking) {
      const p = picking;
      if (name === 'up') p.sel = (p.sel + p.count - 1) % p.count;
      else if (name === 'down') p.sel = (p.sel + 1) % p.count;
      else if (name === 'return' || name === 'enter') { const i = p.sel; drawPick(); p.done(i); return; }
      else if (name === 'escape' || (key.ctrl && name === 'c')) { p.done(null); drawBottom(); return; }
      else return;
      drawPick();
      return;
    }
    if (key.ctrl && name === 'c') {
      if (buf.length) { buf = []; cur = 0; } else if (interrupts.length) interrupts[interrupts.length - 1]();
    } else if (key.ctrl && name === 'd') {
      if (!buf.length) { if (asking) asking(null); else if (!running) { leave(0); return; } }
    } else if (name === 'return' || name === 'enter') {
      const line = buf.join('');
      // S2-112: the answer is echoed once after its prompt, wrapped on word boundaries at the terminal's width
      if (asking) { buf = []; cur = 0; const ls = line.split('\n'); write(`${wrapLine(ls[0], size().cols, promptCol)}${ls.length > 1 ? ui.grey(` (+${ls.length - 1} lines)`) : ''}\n`); asking(line); } else if (!running) { buf = []; cur = 0; void submit(line); return; }
    } else if (name === 'backspace') { if (cur > 0) { buf.splice(cur - 1, 1); cur--; } }
    else if (name === 'delete') buf.splice(cur, 1);
    else if (name === 'left') cur = Math.max(0, cur - 1);
    else if (name === 'right') cur = Math.min(buf.length, cur + 1);
    else if (name === 'home' || (key.ctrl && name === 'a')) cur = 0;
    else if (name === 'end' || (key.ctrl && name === 'e')) cur = buf.length;
    else if (key.ctrl && name === 'u') { buf = []; cur = 0; }
    else if (str && !key.ctrl && !key.meta && str >= ' ' && str !== '\x7f') { const chars = [...str]; buf.splice(cur, 0, ...chars); cur += chars.length; }
    else return;
    if (!closed) drawBottom();
  };
  function onKeyGuarded(str: string | undefined, key: Key) {
    try { onKey(str, key); } catch (e) { restore(); done(1); throw e; }
  }
  const onResize = () => { void layout(false); };

  (async () => {
    emitKeypressEvents(term.input);
    term.input.setRawMode?.(true);
    term.input.on('keypress', onKeyGuarded);
    term.output.on?.('resize', onResize);
    // 2-1b (P7): bracketed paste, so a pasted agent definition arrives as one answer
    out('\x1b[?2004h');
    (term.input as { resume?: () => void }).resume?.();
    // Ctrl-D, or the input closing (a pipe, a hang-up), leaves.
    term.input.on('end', () => leave(0));
    await layout(true);
    if (o.start) {
      const { words, leave: andLeave } = o.start;
      running = true;
      let code = 0;
      try { code = await o.run(words, io); } catch (e) { code = 1; write(`${ui.fail((e as Error).message)}\n`); } finally { running = false; }
      setStatus(null);
      if (andLeave) { leave(code); return; }
      write('\n');
    }
  })().catch((e) => { restore(); done(1); out(`${(e as Error).message}\n`); });

  return finished;
}
