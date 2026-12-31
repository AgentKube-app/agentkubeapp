import { describe, expect, it } from 'vitest';
import { saysTokenLimit } from '../src/context-words.js';

describe('saysTokenLimit', () => {
  const pattern = /maximum.*tokens|tokens.*(limit|exceed)/i;
  it('says what the regular expression said', () => {
    const parts = ['maximum', 'Tokens', 'limit', 'exceed', ' ', '\n', '\u2028', 'to\u212Aens'];
    const check = (s: string, left: number): void => {
      expect(saysTokenLimit(s), JSON.stringify(s)).toBe(pattern.test(s));
      if (left) for (const p of parts) check(s + p, left - 1);
    };
    check('', 4);
  });
  it('reads a long error made to be slow at once', () => {
    const from = performance.now();
    expect(saysTokenLimit('maximum'.repeat(100_000))).toBe(false);
    expect(saysTokenLimit('tokens'.repeat(100_000))).toBe(false);
    expect(performance.now() - from).toBeLessThan(2_000);
  });
});
