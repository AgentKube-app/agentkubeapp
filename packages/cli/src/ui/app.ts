// The `aka` app (cli-look-and-feel.md §4.1): the brand header pinned at the top, command results scrolling underneath in
// an ANSI scroll region, the input line `›` between two rules and the status bar at the bottom. Commands are typed
// without `aka`; each one runs through the CLI's command handlers. Ctrl-C clears the input or stops a running turn,
// Ctrl-D (on an empty line) and /exit leave. The terminal is put back as it was on the way out, errors included.
// A line starting with `/` opens the slash menu in place of the status bar (the commands of `aka help`, or a chat's own
// list); Tab completes the command words as the shell completion does.
import { emitKeypressEvents } from 'node:readline';
import { words as wordText } from '@agentkubeapp/core';
import { NOT_AVAILABLE, slashItems } from '../commands.js';
import { completeWords, liveLookup } from '../commands/completion.js';
import { SYM, padEnd, rule, stripAnsi, truncate, visibleWidth } from './box.js';
import type { Ui } from './ui.js';
import { wrapLine } from './wrap.js';

/** One row of the slash menu: the words typed (with their `/`), the rest of the form as help shows it, what it does. */
export interface SlashItem {
  /** The fixed words, e.g. "/agent" or "/project new": Tab fills them, Enter runs them when nothing more is needed. */
  words: string;
  /** The rest of the form ("<name> chat"), '' when none. */
  rest: string;
  does: string;
  /** More must be typed after the words (a <placeholder>, a choice, a text): Enter fills the words instead of running. */
  needsArg: boolean;
  /** The command's operation is not built yet: "(not available yet)". */
  notYet?: boolean;
}

/** The most menu rows shown at once; the rest scroll with the selection. */
export const MENU_ROWS = 8;
const menuLabel = (i: SlashItem) => (i.rest ? `${i.words} ${i.rest}` : i.words);
/** The items for a typed line: its words exactly first, then those whose form starts with it, then those that contain it. */
export function filterSlash(list: SlashItem[], text: string): SlashItem[] {
  const q = text.toLowerCase().replace(/\s+/g, ' ');
  const bare = q.replace(/^\//, '').trim();
  const exact: SlashItem[] = []; const prefix: SlashItem[] = []; const contains: SlashItem[] = [];
  for (const it of list) {
    const l = menuLabel(it).toLowerCase();
    if (it.words.toLowerCase() === q.trimEnd()) exact.push(it);
    else if (l.startsWith(q)) prefix.push(it);
    else if (bare && l.includes(bare)) contains.push(it);
  }
  return [...exact, ...prefix, ...contains];
}
const commonPrefix = (l: string[]) => l.reduce((p, s) => { let i = 0; while (i < p.length && i < s.length && p[i] === s[i]) i++; return p.slice(0, i); });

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
  /** A chat's own slash commands, for the menu while it asks for the next line; null: none (the app's commands are back
   *  when the command ends). */
  setCommands: (list: SlashItem[] | null) => void;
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
  /** The slash menu's commands; default the registry's, as `aka help` lists them (slashItems). */
  commands?: SlashItem[];
  /** Tab: the candidates for the last word (the one being typed; '' for a new one); default the shell completion's
   *  (completeWords with the live agent and project names). */
  complete?: (words: string[]) => Promise<string[]>;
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
  /** The slash menu while it is open: its list, the line it was filtered for, the matches, the selection and the first row shown. */
  let menu: { list: SlashItem[]; text: string; matches: SlashItem[]; sel: number; top: number; moved: boolean } | null = null;
  const mainItems = o.commands ?? slashItems();
  /** A chat's own list (AppIo.setCommands), while its command runs. */
  let chatItems: SlashItem[] | null = null;
  /** The line the menu was closed on with Esc (or a paste): it stays closed until the line changes. */
  let dismissed: string | null = null;
  /** the lines sent in this session (commands and chat messages), for ↑ and ↓; `hpos` is where ↑/↓ stand
   *  (hist.length: the line being typed, kept in `draft`). */
  const hist: string[] = []; let hpos = 0; let draft = '';
  const remember = (line: string) => { if (line.trim() && hist[hist.length - 1] !== line) hist.push(line); hpos = hist.length; draft = ''; };
  /** Shows a remembered line; the slash menu stays closed on it, so ↑ keeps going back. */
  const recall = (line: string) => { buf = [...line]; cur = buf.length; dismissed = line.startsWith('/') ? line : null; };
  /** The menu's rows: at most MENU_ROWS, fewer on a short terminal so the results keep a few lines. */
  const menuMax = () => Math.max(1, Math.min(MENU_ROWS, size().rows - headerLines.length - INPUT_ROWS - 4));
  const menuRows = () => { const n = menu!.matches.length; const max = menuMax(); return n ? Math.min(max, n) + (n > max ? 1 : 0) : 1; };
  const bottomRows = () => INPUT_ROWS + (menu ? menuRows() : statusLines?.length ?? 1);
  let picking: { count: number; render: (i: number, sel: boolean) => string; sel: number; done: (i: number | null) => void } | null = null;
  /** Where the last question's prompt ends, so its answer is wrapped from there. */
  let promptCol = 0;
  /** 2-1b (P7): inside a bracketed paste, Enter is a line break of the pasted text, not the end of the answer. */
  let pasting = false;

  /** The menu's lines: `❯` on the selected row, each form and what it does (grey, cut to the width), then "n more". */
  const menuLines = (cols: number): string[] => {
    const m = menu!;
    if (!m.matches.length) return [ui.grey(`  ${wordText('cliMenu.noMatch', 'cli')}`)];
    const max = menuMax();
    const w = Math.min(Math.max(...m.matches.map((i) => visibleWidth(menuLabel(i)))), Math.max(10, Math.floor(cols / 2)));
    const room = cols - 1 - (4 + w + 2);
    const lines = m.matches.slice(m.top, m.top + max).map((it, k) => {
      const l = padEnd(truncate(menuLabel(it), w), w);
      const does = it.notYet ? `(${NOT_AVAILABLE}) ${it.does}` : it.does;
      return `  ${m.top + k === m.sel ? ui.blue(`❯ ${l}`) : `  ${l}`}${room > 3 ? `  ${ui.grey(truncate(does, room))}` : ''}`;
    });
    if (m.matches.length > max) lines.push(ui.grey(`  ${wordText('cliMenu.more', 'cli', { n: m.matches.length - max })}`));
    return lines;
  };

  const drawBottom = () => {
    const { cols, rows } = size();
    const room = Math.max(1, cols - 3);
    const start = Math.max(0, cur - room + 1);
    // 2-1b (P7): a pasted line break shows as ⏎ on the one input line
    const shown = buf.slice(start, start + room).join('').replace(/\n/g, '⏎');
    const status = menu ? menuLines(cols) : statusLines ?? [ui.grey(truncate(o.status(), cols - 1))];
    const input = rows - status.length - 1;
    out(`\x1b[${input - 1};1H\x1b[2K${ui.blue(rule(cols))}`);
    out(`\x1b[${input};1H\x1b[2K${ui.blue(SYM.prompt)} ${shown}`);
    out(`\x1b[${input + 1};1H\x1b[2K${ui.blue(rule(cols))}`);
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
    // Back to the whole screen, the cursor after the last result, the input area cleared, bracketed paste off,
    // then out of the alternate screen: the shell comes back as it was before the app opened.
    out('\x1b[?2004l\x1b[r\x1b8\x1b[J\x1b[0m\x1b[?25h\x1b[?1049l');
    try { term.input.setRawMode?.(false); } catch { /* not a terminal any more */ }
    (term.input as { pause?: () => void }).pause?.();
  };
  const leave = (code = 0) => { asking?.(null); asking = null; picking?.done(null); restore(); done(code); };

  /** The rows under the input changed (status lines, the menu): the results area grows or shrinks; what was last written
   *  stays above the input line. */
  const reflow = (before: number) => {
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
  /** New status lines (null: the status bar). */
  const setStatus = (lines: string[] | null) => {
    if (closed) return;
    const before = bottomRows();
    statusLines = lines && lines.length ? lines : null;
    reflow(before);
  };
  /** Opens, filters or closes the menu for the input line as it is now, and draws the bottom. It is open when the line
   *  starts with `/` and there is a list: the app's when no command runs, a chat's while it asks; never during a pick or
   *  a paste, nor after Esc until the line changes. */
  const syncMenu = () => {
    if (closed) return;
    const text = buf.join('');
    if (dismissed !== null && text !== dismissed) dismissed = null;
    const list = running ? (asking ? chatItems : null) : mainItems;
    const before = bottomRows();
    if (!list || picking || pasting || dismissed !== null || !text.startsWith('/') || text.includes('\n')) menu = null;
    else if (!menu || menu.text !== text || menu.list !== list) menu = { list, text, matches: filterSlash(list, text), sel: 0, top: 0, moved: false };
    reflow(before);
  };
  /** Tab or Enter on a row: the line becomes its words and a space. False when that adds nothing to what is typed. */
  const fillMenu = (it: SlashItem): boolean => {
    const target = `${it.words} `;
    const text = buf.join('');
    if (text === target || !target.toLowerCase().startsWith(text.toLowerCase())) return false;
    buf = [...target]; cur = buf.length;
    syncMenu();
    return true;
  };
  /** Tab with no menu: the command words completed as the shell completion does; one candidate is put in, several put in
   *  what they share and are listed in the results. */
  let completing = 0;
  const complete = async () => {
    if (running) return;
    const before = buf.slice(0, cur).join('');
    const typed = before.replace(/^\s*\//, '');
    const ws = splitLine(typed);
    if (ws[0] === 'aka' || ws[0] === 'agentkubeapp') ws.shift();
    if (!ws.length || /\s$/.test(typed)) ws.push('');
    const id = ++completing; const snapshot = buf.join('');
    let cands: string[];
    try { cands = await (o.complete ?? ((w: string[]) => completeWords(w, liveLookup({ env: process.env }, w))))(ws); } catch { return; }
    if (closed || id !== completing || buf.join('') !== snapshot || running || !cands.length) return;
    const last = ws[ws.length - 1];
    const fill = cands.length === 1 ? `${cands[0]} ` : commonPrefix(cands);
    if (fill.length > last.length && fill.startsWith(last)) { const add = [...fill.slice(last.length)]; buf.splice(cur, 0, ...add); cur += add.length; }
    if (cands.length > 1) write(`${ui.grey(cands.join('  '))}\n`);
    syncMenu();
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
      return new Promise((res) => { asking = (l) => { asking = null; res(l); }; syncMenu(); });
    },
    onInterrupt: (fn) => { interrupts.push(fn); return () => { const i = interrupts.lastIndexOf(fn); if (i >= 0) interrupts.splice(i, 1); }; },
    get columns() { return size().cols; },
    setStatus,
    pick: (count, render, initial = 0) => {
      if (closed || count < 1) return Promise.resolve(null);
      let text = '';
      for (let i = 0; i < count; i++) text += `${render(i, i === initial)}\n`;
      write(text);
      return new Promise((res) => { picking = { count, render, sel: Math.min(Math.max(0, initial), count - 1), done: (i) => { picking = null; res(i); } }; syncMenu(); });
    },
    setCommands: (list) => { if (closed) return; chatItems = list && list.length ? list : null; syncMenu(); },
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
    try { await o.run(words, io); } catch (e) { write(`${ui.fail((e as Error).message)}\n`); } finally { running = false; chatItems = null; }
    if (closed) return;
    setStatus(null);
    syncMenu();
    write('\n');
    if (o.refreshAfter?.(words)) { try { await layout(false); } catch { /* keep the old header */ } }
  };

  const onKey = (str: string | undefined, key: Key = {}) => {
    if (closed) return;
    const name = key.name;
    if (name === 'paste-start') { pasting = true; return; }
    // a pasted line opens no menu (until it is edited)
    if (name === 'paste-end') { pasting = false; dismissed = buf.join(''); syncMenu(); return; }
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
    if (menu && !pasting) {
      // the slash menu: ↑ ↓ move (round), Tab fills the row's words, Enter runs a row that needs nothing more (else fills
      // it), Esc closes it keeping the line; with no matching row Enter runs the line as typed
      const m = menu; const n = m.matches.length;
      if ((name === 'up' || name === 'down') && n) {
        m.sel = (m.sel + (name === 'up' ? n - 1 : 1)) % n; m.moved = true;
        const max = menuMax();
        if (m.sel < m.top) m.top = m.sel; else if (m.sel >= m.top + max) m.top = m.sel - max + 1;
        drawBottom();
        return;
      }
      if (name === 'escape') { dismissed = buf.join(''); syncMenu(); return; }
      if (name === 'tab' && n && fillMenu(m.matches[m.sel])) return;
      if ((name === 'return' || name === 'enter') && n && !(buf.join('').trim() === '/' && !m.moved)) {
        const it = m.matches[m.sel];
        if (it.needsArg) { if (fillMenu(it)) return; } else { buf = [...it.words]; cur = buf.length; }
      }
    }
    if (name === 'tab') { void complete(); return; }
    if (key.ctrl && name === 'c') {
      if (buf.length) { buf = []; cur = 0; } else if (interrupts.length) interrupts[interrupts.length - 1]();
    } else if (key.ctrl && name === 'd') {
      if (!buf.length) { if (asking) asking(null); else if (!running) { leave(0); return; } }
    } else if (name === 'return' || name === 'enter') {
      const line = buf.join('');
      // S2-112: the answer is echoed once after its prompt, wrapped on word boundaries at the terminal's width
      if (asking) { buf = []; cur = 0; const ls = line.split('\n'); write(`${wrapLine(ls[0], size().cols, promptCol)}${ls.length > 1 ? ui.grey(` (+${ls.length - 1} lines)`) : ''}\n`); remember(line); asking(line); } else if (!running) { remember(line); buf = []; cur = 0; syncMenu(); void submit(line); return; }
    } else if (name === 'up' && !key.ctrl && !key.meta) {
      if (!hpos) return;
      if (hpos === hist.length) draft = buf.join('');
      recall(hist[--hpos]);
    } else if (name === 'down' && !key.ctrl && !key.meta) {
      if (hpos >= hist.length) return;
      recall(++hpos === hist.length ? draft : hist[hpos]);
    } else if (name === 'backspace') { if (cur > 0) { buf.splice(cur - 1, 1); cur--; } }
    else if (name === 'delete') buf.splice(cur, 1);
    else if (name === 'left') cur = Math.max(0, cur - 1);
    else if (name === 'right') cur = Math.min(buf.length, cur + 1);
    else if (name === 'home' || (key.ctrl && name === 'a')) cur = 0;
    else if (name === 'end' || (key.ctrl && name === 'e')) cur = buf.length;
    else if (key.ctrl && name === 'u') { buf = []; cur = 0; }
    else if (str && !key.ctrl && !key.meta && str >= ' ' && str !== '\x7f') { const chars = [...str]; buf.splice(cur, 0, ...chars); cur += chars.length; }
    else return;
    if (!closed) syncMenu();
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
    // The app draws on the alternate screen, so the shell's scrollback is untouched and comes back on leaving.
    // 2-1b (P7): bracketed paste, so a pasted agent definition arrives as one answer
    out('\x1b[?1049h\x1b[?2004h');
    (term.input as { resume?: () => void }).resume?.();
    // Ctrl-D, or the input closing (a pipe, a hang-up), leaves.
    term.input.on('end', () => leave(0));
    await layout(true);
    if (o.start) {
      const { words, leave: andLeave } = o.start;
      running = true;
      let code = 0;
      try { code = await o.run(words, io); } catch (e) { code = 1; write(`${ui.fail((e as Error).message)}\n`); } finally { running = false; chatItems = null; }
      setStatus(null);
      syncMenu();
      if (andLeave) { leave(code); return; }
      write('\n');
    }
  })().catch((e) => { restore(); done(1); out(`${(e as Error).message}\n`); });

  return finished;
}
