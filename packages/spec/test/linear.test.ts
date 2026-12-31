// The linear cuts give what the regular expressions they replace gave, and a text made to be slow is read at once.
import { describe, expect, it } from 'vitest';
import { a2aEndpointUrl, inboxPickerOf, normalizeOrigin, parseAgent, parseInviteList, parseWait, telemetryPathOf } from '../src/index.js';
import { cutEnd, headingText, lastLineAt } from '../src/linear.js';

/** Every text of up to `max` of the `parts`. */
function* texts(parts: string[], max: number, s = ''): Generator<string> {
  yield s;
  if (max > 0) for (const p of parts) yield* texts(parts, max - 1, s + p);
}

describe('same results as the regular expressions', () => {
  it('cutEnd', () => { for (const s of texts(['/', 'a', '\n'], 6)) expect(cutEnd(s, '/'), JSON.stringify(s)).toBe(s.replace(/\/+$/, '')); });
  it('headingText', () => {
    for (const s of texts([' ', '\t', 'a', '\r', '\u2028', '\u00a0'], 5)) {
      expect(headingText(s, 1), JSON.stringify(s)).toBe(/^\s+(.+?)\s*$/.exec(s)?.[1] ?? null);
      expect(headingText(s, 0), JSON.stringify(s)).toBe(/^\s*(.+?)\s*$/.exec(s)?.[1] ?? null);
    }
  });
  it('lastLineAt', () => { for (const s of texts(['a', '\n', '\r', '\u2029'], 5)) expect(s.slice(lastLineAt(s)), JSON.stringify(s)).toBe(/.*$/.exec(s)![0]); });
  it('inboxPickerOf', () => { for (const s of texts(['picked by ', 'Picked by', 'a', ' ', '\n'], 5)) expect(inboxPickerOf(s), JSON.stringify(s)).toBe(/picked by (.+)$/i.exec(s)?.[1].trim() ?? null); });
  it('the email of an invite list', () => {
    for (const s of texts(['a', '@', '.'], 7)) if (s) expect(parseInviteList(s, 'member').rows.length === 1, s).toBe(/^[^\s@,;"']+@[^\s@,;"']+\.[^\s@,;"']+$/.test(s));
  });
});

describe('a text made to be slow', () => {
  const long = 200_000;
  it.each<[string, () => unknown]>([
    ['telemetryPathOf', () => telemetryPathOf(`${'/'.repeat(long)}x`)],
    ['a heading with spaces', () => parseAgent(`---\nname: a\n---\n# a${' '.repeat(long)}b\u2028`)],
    ['a step heading with spaces', () => parseAgent(`---\nname: a\n---\n# Step 1: a${' '.repeat(long)}b\u2028`)],
    ['parseWait', () => parseWait(`a${' '.repeat(long)}b`)],
    ['parseInviteList', () => parseInviteList(`a@${'a.'.repeat(long)}@`, 'member')],
    ['normalizeOrigin', () => normalizeOrigin(`a${'/'.repeat(long)}x`)],
    ['a2aEndpointUrl', () => a2aEndpointUrl(`${'/'.repeat(long)}x`, 'a')],
    ['inboxPickerOf', () => inboxPickerOf(`${'picked by a'.repeat(long / 10)}\n`)],
  ])('%s', (_name, run) => {
    const from = performance.now();
    run();
    expect(performance.now() - from).toBeLessThan(2_000); // the regular expressions took a minute or more
  });
});
