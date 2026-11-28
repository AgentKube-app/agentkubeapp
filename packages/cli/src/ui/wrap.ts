// Streamed reply text, wrapped on word boundaries at the terminal width. A word is held until the space or line break
// after it arrives, then goes on this line or the next. Only a word longer than the width is broken inside.

export interface WordWrap {
  /** The text to write for this chunk, line breaks added. */
  push: (chunk: string) => string;
  /** The word still held, at the end of the reply. */
  flush: () => string;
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
