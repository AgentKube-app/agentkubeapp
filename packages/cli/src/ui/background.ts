// The terminal's background colour, asked once at start (OSC 11), so the text colours fit a dark or a light terminal.
import type { Background } from './color.js';

/** 'dark' or 'light' from an OSC 11 answer such as `ESC]11;rgb:ffff/ffff/ffff BEL`; undefined when there is none. */
export function parseBackground(answer: string): Background | undefined {
  const m = /\]11;rgb:([0-9a-f]{1,4})\/([0-9a-f]{1,4})\/([0-9a-f]{1,4})/i.exec(answer);
  if (!m) return undefined;
  const [r, g, b] = m.slice(1, 4).map((h) => parseInt(h, 16) / (16 ** h.length - 1));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5 ? 'light' : 'dark';
}

interface Input { isRaw?: boolean; setRawMode?: (on: boolean) => unknown; on: (e: 'data', f: (d: Buffer | string) => void) => unknown; off: (e: 'data', f: (d: Buffer | string) => void) => unknown; resume: () => unknown; pause: () => unknown }

/** Asks the terminal for its background; undefined when it does not answer within `timeoutMs`. */
export function queryBackground(input: Input, output: { write: (s: string) => unknown }, timeoutMs = 150): Promise<Background | undefined> {
  return new Promise((resolve) => {
    let got = '';
    const wasRaw = input.isRaw === true;
    const done = (r: Background | undefined) => {
      clearTimeout(timer); input.off('data', onData);
      try { input.setRawMode?.(wasRaw); } catch { /* not a terminal */ }
      input.pause(); resolve(r);
    };
    const onData = (d: Buffer | string) => { got += d.toString(); const r = parseBackground(got); if (r || /\x07|\x1b\\/.test(got)) done(r); };
    const timer = setTimeout(() => done(undefined), timeoutMs);
    try { input.setRawMode?.(true); } catch { /* not a terminal */ }
    input.on('data', onData); input.resume();
    output.write('\x1b]11;?\x07');
  });
}
