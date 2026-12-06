// The shared CLI look: lists as tables under headings where nothing is ever cut (long text wraps under its
// column, or under the row on a narrow terminal), and --json readable on a terminal but compact when piped.
import { describe, expect, it } from 'vitest';
import { makeUi, stripAnsi, visibleWidth } from '../src/ui/index.js';
import { table, wrapWords } from '../src/ui/layout.js';
import { jsonText } from '../src/ui/json.js';
import { wrapPrinted } from '../src/ui/wrap.js';

const LONG = 'Identifies a returning patient, checks coverage and history in parallel, and books the visit at the nearest clinic';
const cols = [{ head: 'NAME' }, { head: 'TYPE' }, { head: 'WHAT IT DOES' }];

describe('table', () => {
  for (const width of [120, 80, 60, 40]) {
    it(`at ${width} columns: every word is there and no line reaches the edge`, () => {
      const ui = makeUi({ tty: false, env: {}, columns: width });
      const lines = table(ui, cols, [['visit-prep', 'intake', LONG], ['billing-questions', 'support', 'Short.']]);
      for (const l of lines) expect(visibleWidth(l), l).toBeLessThan(width);
      const all = lines.join(' ').replace(/\s+/g, ' ');
      expect(all).toContain(LONG); // never cut
      expect(all).not.toContain('…');
      expect(lines[0]).toMatch(/NAME +TYPE/);
    });
  }

  it('the long column wraps under itself', () => {
    const ui = makeUi({ tty: false, env: {}, columns: 80 });
    const lines = table(ui, cols, [['visit-prep', 'intake', LONG]]);
    const at = lines[1].indexOf('Identifies');
    expect(lines.length).toBeGreaterThan(2);
    expect(lines[2].search(/\S/)).toBe(at);
  });

  it('wrapWords keeps every word and a long word whole', () => {
    expect(wrapWords('a bb ccc dddd', 6)).toEqual(['a bb', 'ccc', 'dddd']);
    expect(wrapWords('averyveryverylongword x', 5)).toEqual(['averyveryverylongword', 'x']);
  });
});

describe('--json', () => {
  const v = { name: 'visit-prep', steps: 4, live: true, owner: null, tags: ['intake'] };

  it('piped: one compact line, exactly JSON.stringify (scripts and jq unchanged)', () => {
    expect(jsonText(v, { tty: false, env: {} })).toBe(`${JSON.stringify(v)}\n`);
  });

  it('on a terminal: indented and coloured, and still the same JSON', () => {
    const out = jsonText(v, { tty: true, env: { COLORTERM: 'truecolor' } });
    expect(out).toContain('\x1b[');
    expect(stripAnsi(out)).toBe(`${JSON.stringify(v, null, 2)}\n`);
    expect(JSON.parse(stripAnsi(out))).toEqual(v);
  });

  it('NO_COLOR on a terminal: indented, no colour', () => {
    const out = jsonText(v, { tty: true, env: { NO_COLOR: '1' } });
    expect(out).toBe(`${JSON.stringify(v, null, 2)}\n`);
  });
});

describe('label and value lines on a terminal', () => {
  it('a long value wraps under the value, not back to the edge', () => {
    const line = `  Agents         ${'billing-questions, email-alias, handbag-design, history-summary, intake-desk, visit-prep'}`;
    const out = wrapPrinted(line, 60).split('\n');
    expect(out.length).toBeGreaterThan(1);
    const at = line.indexOf('billing');
    for (const l of out.slice(1)) expect(l.search(/\S/)).toBe(at);
    expect(out.join(' ').replace(/\s+/g, ' ')).toBe(line.replace(/\s+/g, ' ').replace(/^ /, ' ').trimEnd());
  });
});
