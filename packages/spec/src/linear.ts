// Text cuts whose time grows with the text's length only. The regular expressions they replace (`/\/+$/`, `/\s+(.+?)\s*$/` …)
// try every start in a long run of the same character, so a text made for it could keep a server busy. Same results.

/** What ends a line for a regular expression's `.`. */
const LINE_END = /[\n\r\u2028\u2029]/;

/** `s` without the `ch` characters at its end: `s.replace(/ch+$/, '')`. */
export function cutEnd(s: string, ch: string): string {
  let n = s.length;
  while (n > 0 && s[n - 1] === ch) n--;
  return n === s.length ? s : s.slice(0, n);
}

/** Where the text's last line starts. */
export const lastLineAt = (s: string): number => Math.max(s.lastIndexOf('\n'), s.lastIndexOf('\r'), s.lastIndexOf('\u2028'), s.lastIndexOf('\u2029')) + 1;

/** The text after a heading's mark, without the spaces around it, or null: `/^\s{min,}(.+?)\s*$/`. Only spaces: the last one
 *  that is not needed before the text is the text. */
export function headingText(rest: string, min: 0 | 1): string | null {
  const lead = rest.length - rest.trimStart().length;
  if (lead < min) return null;
  if (lead === rest.length) {
    for (let i = lead - 1; i >= min; i--) if (!LINE_END.test(rest[i])) return rest[i];
    return null;
  }
  const text = rest.trim();
  return LINE_END.test(text) ? null : text;
}
