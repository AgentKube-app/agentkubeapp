// Lines from stdin, one per prompt: typed in a terminal or piped. At the end of input every waiting prompt gets null.
import { createInterface, type Interface } from 'node:readline';
import { visibleWidth } from './ui/box.js';
import { wrapLine } from './ui/wrap.js';

/** A terminal's stdin: readline turns raw mode on for a terminal, so Ctrl-C reaches it as a key, not as SIGINT. */
type RawInput = NodeJS.ReadableStream & { setRawMode?: (raw: boolean) => unknown; isTTY?: boolean };

/** 2-1b (P7): how long after a line the rest of a paste is still arriving (a paste reaches the terminal in one burst). */
export const PASTE_SETTLE_MS = 30;

export function lineReader(input: NodeJS.ReadableStream, output: NodeJS.WritableStream, terminal: boolean): { rl: Interface; ask: (prompt: string) => Promise<string | null>; drain: () => Promise<string[]> } {
  const rl = createInterface({ input, output, terminal });
  const lines: string[] = []; const waiting: Array<(l: string | null) => void> = [];
  let closed = false;
  // S2-94: while no prompt is waiting (e.g. `aka login` waiting for the browser), the reader is paused and does not read
  // keys, so raw mode would swallow Ctrl-C. Raw mode is on only while a prompt reads; otherwise the terminal sends SIGINT.
  const raw = (on: boolean) => { if (!terminal || closed) return; try { (input as RawInput).setRawMode?.(on); } catch { /* not a terminal any more */ } };
  /** The last line of the prompt on screen, and where it ends. */
  let shown = { text: '', width: 0 };
  /** S2-112: a typed line longer than the terminal wrapped mid-word while it was typed; once it is in, it is drawn again
   *  in place, wrapped on word boundaries (one echo, words whole). Only on a terminal of known width. */
  const rewrap = (l: string) => {
    const cols = (output as { columns?: number }).columns ?? 0;
    if (!terminal || !(cols > 0) || l.includes('\n')) return;
    const total = shown.width + visibleWidth(l);
    if (total <= cols) return;
    const rows = Math.floor(total / cols) + 1;
    output.write(`\x1b[${rows}A\r\x1b[J${shown.text}${wrapLine(l, cols, shown.width)}\n`);
  };
  rl.on('line', (l) => { const w = waiting.shift(); if (w) { rewrap(l); w(l); } else lines.push(l); });
  rl.on('close', () => { closed = true; for (const w of waiting.splice(0)) w(null); });
  rl.pause();
  raw(false);
  const ask = (prompt: string): Promise<string | null> => {
    if (lines.length) { output.write(prompt); return Promise.resolve(lines.shift()!); }
    if (closed) return Promise.resolve(null);
    // S2-112: readline is told the prompt's last line (its own default is "> "), so when a long line wraps and readline
    // draws it again, it starts where the prompt ends: the line shows once, not two or three times
    const last = prompt.slice(prompt.lastIndexOf('\n') + 1);
    shown = { text: last, width: visibleWidth(last) };
    rl.setPrompt(last);
    output.write(prompt);
    raw(true);
    rl.resume();
    // A closed readline can't be paused (ERR_USE_AFTER_CLOSE at the end of piped input).
    return new Promise((res) => waiting.push((l) => { if (!closed) { rl.pause(); raw(false); } res(l); }));
  };
  // P7: in a terminal, the lines that arrived with the last one are a paste and belong to it. Piped input is answers, one
  // per prompt, so nothing is drained (""" … """ joins lines there).
  const drain = async (): Promise<string[]> => {
    if (!terminal) return [];
    if (!closed) { raw(true); rl.resume(); }
    await new Promise((r) => setTimeout(r, PASTE_SETTLE_MS));
    if (!closed) { rl.pause(); raw(false); }
    return lines.splice(0);
  };
  return { rl, ask, drain };
}
