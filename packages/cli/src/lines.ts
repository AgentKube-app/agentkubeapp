// Lines from stdin, one per prompt: typed in a terminal or piped. At the end of input every waiting prompt gets null.
import { createInterface, type Interface } from 'node:readline';

export function lineReader(input: NodeJS.ReadableStream, output: NodeJS.WritableStream, terminal: boolean): { rl: Interface; ask: (prompt: string) => Promise<string | null> } {
  const rl = createInterface({ input, output, terminal });
  const lines: string[] = []; const waiting: Array<(l: string | null) => void> = [];
  let closed = false;
  rl.on('line', (l) => { const w = waiting.shift(); if (w) w(l); else lines.push(l); });
  rl.on('close', () => { closed = true; for (const w of waiting.splice(0)) w(null); });
  rl.pause();
  const ask = (prompt: string): Promise<string | null> => {
    if (lines.length) { output.write(prompt); return Promise.resolve(lines.shift()!); }
    if (closed) return Promise.resolve(null);
    output.write(prompt);
    rl.resume();
    // A closed readline can't be paused (ERR_USE_AFTER_CLOSE at the end of piped input).
    return new Promise((res) => waiting.push((l) => { if (!closed) rl.pause(); res(l); }));
  };
  return { rl, ask };
}
