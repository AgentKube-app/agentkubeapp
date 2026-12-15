// The aka screen's kept output: read as a terminal reads it, wrapped when shown, scrolled back, the mouse reports taken
// out of the keys.
import { describe, expect, it } from 'vitest';
import { Scrollback, mouseFilter, splitVisible, wrapRows, type MouseEvent } from '../src/ui/scrollback.js';
import { stripAnsi } from '../src/ui/box.js';

const plain = (rows: string[]) => rows.map(stripAnsi);

describe('the kept output', () => {
  it('keeps every line written, the cursor after the last one', () => {
    const sb = new Scrollback();
    for (let i = 0; i < 50; i++) sb.write(`line ${i}\n`);
    expect(sb.lines).toHaveLength(51);
    expect(sb.lines[0]).toBe('line 0');
    expect(sb.lines.at(-1)).toBe('');
  });

  it('keeps at most its cap, dropping the oldest; line numbers stay the same while kept', () => {
    const sb = new Scrollback(5);
    for (let i = 0; i < 10; i++) sb.write(`l${i}\n`);
    expect(sb.lines).toEqual(['l6', 'l7', 'l8', 'l9', '']);
    expect(sb.dropped).toBe(6);
    expect(sb.cursorLine()).toBe(10);
    sb.replace(8, 'L8');
    expect(sb.lines[2]).toBe('L8');
    sb.replace(2, 'gone');
    expect(sb.lines).not.toContain('gone');
  });

  it('the spinner draws over its own line and clears it; what follows takes its place', () => {
    const sb = new Scrollback();
    sb.write('before\n');
    sb.write('\r\x1b[K⠋ Builder is thinking · 1s');
    sb.write('\r\x1b[K⠙ Builder is thinking · 2s');
    expect(sb.lines).toEqual(['before', '⠙ Builder is thinking · 2s']);
    sb.write('\r\x1b[K');
    sb.write('  ◆ ran app-preview-write ✓ ×3\n');
    expect(sb.lines).toEqual(['before', '  ◆ ran app-preview-write ✓ ×3', '']);
  });

  it('a line drawn again in place (cursor up, erase) replaces it; colours are kept', () => {
    const sb = new Scrollback();
    sb.write('a\nb\n\x1b[2A\r\x1b[2K\x1b[34mX\x1b[0m\n');
    expect(sb.lines).toEqual(['\x1b[34mX\x1b[0m', 'b', '']);
    sb.write('\rB2\x1b[J');
    expect(sb.lines).toEqual(['\x1b[34mX\x1b[0m', 'B2']);
  });

  it('text over the middle of a line overwrites only what it covers', () => {
    const sb = new Scrollback();
    sb.write('hello world\rJ');
    expect(sb.lines[0]).toBe('Jello world');
    expect(splitVisible('\x1b[31mab\x1b[0mcd', 2)).toEqual(['\x1b[31mab\x1b[0m', 'cd']);
  });
});

describe('wrapping and the view', () => {
  it('a long line is cut into rows of the width; a colour still on carries to the next row', () => {
    expect(wrapRows('abcdefgh', 3)).toEqual(['abc\x1b[0m', 'def\x1b[0m', 'gh']);
    const rows = wrapRows('\x1b[34mabcdef\x1b[0mgh', 4);
    expect(plain(rows)).toEqual(['abcd', 'efgh']);
    expect(rows[1].startsWith('\x1b[34m')).toBe(true);
    expect(wrapRows('', 10)).toEqual(['']);
  });

  it('the lines wrap again at a new width', () => {
    const sb = new Scrollback();
    sb.write('0123456789\nx');
    expect(plain(sb.view(5, 10))).toEqual(['01234', '56789', 'x']);
    expect(plain(sb.view(10, 10))).toEqual(['0123456789', 'x']);
    expect(plain(sb.view(4, 10))).toEqual(['0123', '4567', '89', 'x']);
  });

  it('follows the last rows; scrolled up it holds its place while new output comes, counting it; at the bottom it follows again', () => {
    const sb = new Scrollback();
    for (let i = 0; i < 20; i++) sb.write(`line ${i}\n`);
    expect(sb.view(80, 5)).toEqual(['line 16', 'line 17', 'line 18', 'line 19', '']);
    sb.scroll(4, 80, 5);
    expect(sb.view(80, 5)).toEqual(['line 12', 'line 13', 'line 14', 'line 15', 'line 16']);
    sb.write('new a\nnew b\n');
    expect(sb.view(80, 5)).toEqual(['line 12', 'line 13', 'line 14', 'line 15', 'line 16']);
    expect(sb.unseen).toBe(2);
    sb.scroll(1000, 80, 5);
    expect(sb.view(80, 5)[0]).toBe('line 0');
    sb.scroll(-1000, 80, 5);
    expect(sb.offset).toBe(0);
    expect(sb.unseen).toBe(0);
    expect(sb.view(80, 5)).toEqual(['line 18', 'line 19', 'new a', 'new b', '']);
    sb.scroll(3, 80, 5);
    sb.follow();
    expect(sb.view(80, 5).at(-2)).toBe('new b');
  });

  it('the spinner moving while scrolled up adds no new lines', () => {
    const sb = new Scrollback();
    for (let i = 0; i < 20; i++) sb.write(`line ${i}\n`);
    sb.scroll(5, 80, 5);
    sb.write('\r\x1b[K⠋ thinking');
    sb.write('\r\x1b[K⠙ thinking');
    expect(sb.unseen).toBe(0);
    expect(sb.view(80, 5)[0]).toBe('line 11');
  });

  it('fewer lines than the area start at its top', () => {
    const sb = new Scrollback();
    sb.write('one\n');
    expect(sb.view(80, 5)).toEqual(['one', '']);
    sb.scroll(3, 80, 5);
    expect(sb.offset).toBe(0);
  });
});

describe('the mouse reports', () => {
  const take = () => { const got: MouseEvent[] = []; return { got, f: mouseFilter((e) => got.push(e)) }; };

  it('the wheel in SGR form scrolls, a button release and clicks are dropped, typed text passes', () => {
    const { got, f } = take();
    expect(f('ab\x1b[<64;10;5Mcd\x1b[<65;10;5M\x1b[<0;3;4M\x1b[<0;3;4m')).toBe('abcd');
    expect(got).toEqual(['wheel-up', 'wheel-down', 'other']);
    // with Shift, Alt or Ctrl held, the wheel is still the wheel
    f('\x1b[<68;1;1M\x1b[<81;1;1M');
    expect(got.slice(3)).toEqual(['wheel-up', 'wheel-down']);
  });

  it('a report cut between two reads is held until the rest arrives', () => {
    const { got, f } = take();
    expect(f('x\x1b[<6')).toBe('x');
    expect(f('4;10;')).toBe('');
    expect(f('5My')).toBe('y');
    expect(got).toEqual(['wheel-up']);
  });

  it('the older form (ESC [ M and three bytes) is read too', () => {
    const { got, f } = take();
    expect(f(`\x1b[M${String.fromCharCode(96, 40, 40)}z\x1b[M${String.fromCharCode(97)}`)).toBe('z');
    expect(f(String.fromCharCode(40, 40))).toBe('');
    expect(got).toEqual(['wheel-up', 'wheel-down']);
  });

  it('keys pass as they are: arrows, PageUp/PageDown, Esc, a paste', () => {
    const { got, f } = take();
    for (const k of ['\x1b[A', '\x1b[B', '\x1b[5~', '\x1b[6~', '\x1b', '\x1b[200~text\x1b[201~', '\x1b[F']) expect(f(k)).toBe(k);
    expect(got).toEqual([]);
  });
});
