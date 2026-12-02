// S2-94: Ctrl-C stops `aka signup` / `aka login` while they wait for the browser. Raw mode (which turns Ctrl-C into a key
// readline only sees while it reads) is on only while a prompt waits for a line.
import { describe, it, expect } from 'vitest';
import { PassThrough } from 'node:stream';
import { lineReader } from '../src/lines.js';

function terminalInput() {
  const input = new PassThrough() as PassThrough & { isTTY: boolean; setRawMode: (on: boolean) => void; raw: boolean[] };
  input.isTTY = true; input.raw = [];
  input.setRawMode = (on: boolean) => { input.raw.push(on); };
  return input;
}

describe('lineReader raw mode (S2-94)', () => {
  it('is off while nothing is asked (the terminal sends SIGINT), on only while a prompt reads, off again after the line', async () => {
    const input = terminalInput(); const output = new PassThrough(); output.resume();
    const { rl, ask } = lineReader(input, output, true);
    expect(input.raw.at(-1)).toBe(false);
    const line = ask('? ');
    expect(input.raw.at(-1)).toBe(true);
    input.write('yes\n');
    expect(await line).toBe('yes');
    expect(input.raw.at(-1)).toBe(false);
    rl.close();
  });
  it('a pipe (not a terminal) is never put in raw mode', async () => {
    const input = terminalInput(); const output = new PassThrough(); output.resume();
    const { rl, ask } = lineReader(input, output, false);
    const line = ask('? ');
    input.write('a\n');
    expect(await line).toBe('a');
    expect(input.raw).toEqual([]);
    rl.close();
  });
});
