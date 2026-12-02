// Step 2-10, CLI polish: C18 Markdown in the terminal, S2-112 wrapping, the chat printer with and without --plain.
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { isRefusal, printer, type Io } from '../src/cli.js';
import { lineReader } from '../src/lines.js';
import { lineWrapper, makeUi, markdownAfter, markdownStream, renderMarkdown, stripAnsi, tableLines, visibleWidth, wrapLine, wrapPrinted } from '../src/ui/index.js';

const tty = (columns: number) => makeUi({ tty: true, env: { TERM: 'xterm-256color' }, columns });
const plain = makeUi({ tty: false, env: {} });
const words = (s: string) => stripAnsi(s).split(/\s+/).filter(Boolean);

const REPLY = [
  'Here is the **weekly plan** for the *launch*, with `npm run build` first.',
  '',
  '## Next steps',
  '- Write the landing page copy so that the headline echoes the promise in the ad that sent people there',
  '- Check the **budget**',
  '1. Draft',
  '2. Review',
  '',
  '| Day | Channel | Post |',
  '|---|---|---|',
  '| Tue 8 Dec | LinkedIn | Tip 2: Message match. Your headline should echo the promise in the ad or email that sent people there. |',
  '| Wed 9 Dec | Email | Short one |',
  '',
  '```js',
  'const x = 1;',
  '```',
  'Done.',
].join('\n');

/** Streams `text` in small pieces, as a model's deltas arrive. */
function streamed(ui: ReturnType<typeof tty>, text: string, width: number, col = 0): string {
  const s = markdownStream(ui, width, col);
  let out = '';
  for (let i = 0; i < text.length; i += 7) out += s.push(text.slice(i, i + 7));
  return out + s.flush();
}

describe('C18: Markdown drawn in the terminal', () => {
  for (const width of [80, 110]) {
    it(`draws bold, headings, lists, a table and a code fence within ${width} columns, words whole`, () => {
      const out = streamed(tty(width), REPLY, width, 8);
      const lines = stripAnsi(out).split('\n');
      for (const l of lines) expect(visibleWidth(l)).toBeLessThanOrEqual(width);
      const text = stripAnsi(out);
      // no Markdown marks left
      expect(text).not.toMatch(/\*\*|^#+ |\|---/m);
      expect(text).toContain('weekly plan');
      expect(text).toContain('• Write the landing page copy');
      expect(text).toContain('1. Draft');
      expect(text).toMatch(/Day\s+│ Channel\s+│ Post/);
      expect(text).toContain('│ const x = 1;');
      // bold and italic are drawn
      expect(out).toContain('\x1b[1mweekly');
      expect(out).toContain('\x1b[3mlaunch');
      // every word of the prose arrives whole (no word cut at the edge)
      const prose = words(text);
      for (const w of ['headline', 'promise', 'echoes', 'people']) expect(prose).toContain(w);
    });
  }

  it('the same text streamed in pieces or at once comes out the same', () => {
    const ui = tty(80);
    const s = markdownStream(ui, 80, 0);
    expect(streamed(ui, REPLY, 80)).toBe(s.push(REPLY) + s.flush());
  });

  it('a list item wraps under its text, not under the bullet', () => {
    const out = stripAnsi(renderMarkdown(tty(40), '- one two three four five six seven eight nine ten eleven', 40));
    const [first, second] = out.split('\n');
    expect(first.startsWith('• one')).toBe(true);
    expect(second.startsWith('  ')).toBe(true);
    expect(second.trim().length).toBeGreaterThan(0);
  });

  it('a table too wide for the terminal wraps its cells inside their columns', () => {
    const rows = ['| a | b |', '|---|---|', `| short | ${'word '.repeat(30).trim()} |`];
    const out = tableLines(tty(50), rows, 50).map(stripAnsi);
    for (const l of out) expect(visibleWidth(l)).toBeLessThanOrEqual(50);
    expect(out.length).toBeGreaterThan(3);
  });

  it('a table too narrow for its columns becomes "Header: value" lines', () => {
    const rows = ['| one | two | three | four | five | six | seven |', '|---|---|---|---|---|---|---|', '| a | b | c | d | e | f | g |'];
    const out = tableLines(tty(20), rows, 20).map(stripAnsi);
    expect(out).toContain('one: a');
    expect(out).toContain('seven: g');
  });

  it('links read as text (url); escapes and snake_case stay as written', () => {
    const out = stripAnsi(renderMarkdown(tty(80), 'See [the docs](https://x.test/a) and my_var_name, \\*not bold\\*.', 80));
    expect(out).toContain('See the docs (https://x.test/a) and my_var_name, *not bold*.');
  });

  it('after a name › prefix, the first line starts at its column', () => {
    const out = markdownAfter(tty(30), 'alpha beta gamma delta epsilon zeta', 10, 30);
    const [first] = stripAnsi(out).split('\n');
    expect(10 + visibleWidth(first)).toBeLessThanOrEqual(30);
  });
});

describe('S2-112: typed lines wrap on words', () => {
  it('wrapLine breaks at spaces after the prompt column', () => {
    const line = 'please make the weekly social pack with three posts for linkedin and one for instagram';
    const out = wrapLine(line, 40, 6).split('\n');
    expect(6 + out[0].length).toBeLessThanOrEqual(40);
    expect(out.join(' ').split(/\s+/)).toEqual(line.split(' '));
  });

  it('a printed line longer than the terminal breaks at spaces, indented as it starts; colours and cursor lines kept', () => {
    const line = `  ${'\x1b[1;97m'}Removes${'\x1b[0m'} agents/access-demo.md, the agent's instructions files, its conversations with their files history, and its Inbox items.`;
    const out = wrapPrinted(line, 60).split('\n');
    expect(out.length).toBeGreaterThan(1);
    for (const l of out) expect(visibleWidth(l)).toBeLessThanOrEqual(60);
    expect(out.slice(1).every((l) => l.startsWith('  ') && !l.startsWith('   '))).toBe(true);
    expect(stripAnsi(out.join(' ')).split(/\s+/).filter(Boolean)).toEqual(stripAnsi(line).split(/\s+/).filter(Boolean));
    expect(wrapPrinted(`✗ ${'word '.repeat(20)}`, 40).split('\n')[1].startsWith('  word')).toBe(true);
    expect(wrapPrinted(`\r${'x '.repeat(50)}`, 40)).toBe(`\r${'x '.repeat(50)}`);
    const w = lineWrapper(() => 40);
    expect(w('agent › ')).toBe('agent › ');
    expect(w(`${'streamed '.repeat(8)}\n`)).toBe(`${'streamed '.repeat(8)}\n`);
    expect(w(`${'whole '.repeat(10)}\n`).split('\n').length).toBe(3);
  });

  it('readline is told the prompt, so a long line is not drawn two or three times', async () => {
    const input = new PassThrough() as PassThrough & { isTTY?: boolean; setRawMode?: (b: boolean) => void };
    input.isTTY = true; input.setRawMode = () => undefined;
    let written = '';
    const output = Object.assign(new PassThrough(), { columns: 40, isTTY: true });
    output.on('data', (d) => { written += String(d); });
    const { rl, ask } = lineReader(input, output, true);
    const answer = ask('you › ');
    input.write(`${'word '.repeat(14).trim()}\r`);
    expect(await answer).toBe('word '.repeat(14).trim());
    rl.close();
    // the default "> " prompt never appears; the line is drawn again once, wrapped on words, after the prompt
    expect(stripAnsi(written)).not.toContain('> word');
    const last = stripAnsi(written).split('\x1b[J').pop() ?? '';
    expect(last.startsWith('you › word')).toBe(true);
  });
});

describe('C18: the chat printer', () => {
  const io = (columns: number, isTty: boolean) => { let out = ''; const o: Io = { out: (t) => { out += t; }, err: (t) => { out += t; }, ask: async () => null, open: () => undefined, onInterrupt: () => () => undefined, env: {}, tty: isTty, columns }; return { o, text: () => out }; };
  it('a terminal gets the Markdown drawn, wrapped to its width', () => {
    const t = io(80, true);
    const p = printer(tty(80), t.o, { prefix: 'agent' });
    p({ type: 'text', delta: 'Hello **there**, a list:\n- one\n- two' });
    p.end();
    const s = stripAnsi(t.text());
    expect(s).toContain('agent › Hello there, a list:');
    expect(s).toContain('• one');
    expect(s.endsWith('• two\n')).toBe(true);
  });
  it('--plain (or piped) keeps the raw Markdown', () => {
    const t = io(80, false);
    const p = printer(plain, t.o, { prefix: 'agent' });
    p({ type: 'text', delta: 'Hello **there**\n- one' });
    p.end();
    expect(t.text()).toBe('agent › Hello **there**\n- one\n');
  });
});

describe('2-10: refusals in the console words', () => {
  it('403, 409 and 422 print the server message alone', () => {
    expect([403, 409, 422, 404, 500].map(isRefusal)).toEqual([true, true, true, false, false]);
  });
});
