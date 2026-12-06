// Streamed reply text, wrapped on word boundaries at the terminal width. A word is held until the space or line break
// after it arrives, then goes on this line or the next. Only a word longer than the width is broken inside.

export interface WordWrap {
  /** The text to write for this chunk, line breaks added. */
  push: (chunk: string) => string;
  /** The word still held, at the end of the reply. */
  flush: () => string;
}

// eslint-disable-next-line no-control-regex
const SGR = /\x1b\[[0-9;]*m/g;
// eslint-disable-next-line no-control-regex
const OTHER_CONTROL = /\r|\x1b(?!\[[0-9;]*m)/;
const width = (s: string) => [...s.replace(SGR, '')].length;

/** S2-112 (2-10): one printed line (colours kept) longer than the terminal, broken at spaces, each next part indented as
 *  the line's text starts (its leading spaces, and a leading mark such as "✗ ", "┃ ", "• "). A word longer than the room
 *  is left whole (the terminal breaks it). A line with cursor moves is left as it is. */
export function wrapPrinted(line: string, cols: number): string {
  if (!(cols > 0) || width(line) <= cols || OTHER_CONTROL.test(line)) return line;
  const plain = line.replace(SGR, '');
  const lead = /^( *)((?:[✗✓┃•◆↳›!]|\d+\.) )?/.exec(plain)!;
  // "label   value" lines (fields, help groups, agent types): the next part goes under the value, not back to the edge.
  // The value column is the end of the last run of 2+ spaces that starts within the first 40 columns.
  let valueAt = 0;
  for (const m of plain.matchAll(/\S( {2,})(?=\S)/g)) { if (m.index! + 1 <= 40) valueAt = m.index! + 1 + m[1].length; }
  const hang = ' '.repeat(valueAt && valueAt <= cols - 20 ? valueAt : Math.min(lead[0].length, 40));
  const words = line.split(/(?<= )/);
  const out: string[] = [];
  let cur = '';
  for (const w of words) {
    if (cur.replace(SGR, '').trim() && width(cur) + width(w.trimEnd()) > cols) { out.push(cur.trimEnd()); cur = hang + w; }
    else cur += w;
  }
  out.push(cur);
  return out.join('\n');
}

/** A writer that breaks whole printed lines at spaces (wrapPrinted), only for text that starts a line and ends with a line
 *  break; anything else (a streamed reply, a prompt, a spinner) passes as it is. */
export function lineWrapper(cols: () => number): (text: string) => string {
  let atStart = true;
  return (text) => {
    if (!text) return text;
    const was = atStart;
    atStart = text.endsWith('\n');
    if (!was || !atStart) return text;
    const c = cols();
    return text.split('\n').map((l) => wrapPrinted(l, c)).join('\n');
  };
}

/** S2-112 (2-10): a whole line, wrapped as the stream would wrap it (the typed answer, echoed once after its prompt). */
export function wrapLine(text: string, width: number, col = 0): string {
  const w = wordWrap(width, col);
  return w.push(text) + w.flush();
}

/** `width` is the terminal width; `col` is where the text starts (after a `name ›` prefix). Width 0: no wrapping. */
export function wordWrap(width: number, col = 0): WordWrap {
  let spaces = '';
  let word: string[] = [];
  const putWord = (): string => {
    if (!word.length) return '';
    let out = '';
    if (col > 0 && col + spaces.length + word.length > width) { out = '\n'; col = 0; } else { out = spaces; col += spaces.length; }
    spaces = '';
    let rest = word; word = [];
    while (col + rest.length > width) {
      const room = width - col;
      if (room > 0) out += rest.slice(0, room).join('');
      rest = rest.slice(Math.max(0, room));
      out += '\n'; col = 0;
    }
    out += rest.join(''); col += rest.length;
    return out;
  };
  return {
    push: (chunk) => {
      if (!(width > 0)) return chunk;
      let out = '';
      for (const ch of chunk) {
        if (ch === '\n') { out += `${putWord()}\n`; spaces = ''; col = 0; }
        else if (ch === ' ' || ch === '\t') { out += putWord(); spaces += ch; }
        else word.push(ch);
      }
      return out;
    },
    flush: () => { const out = putWord(); spaces = ''; return out; },
  };
}
