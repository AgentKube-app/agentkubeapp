// Symbols (§1) and boxes. Every character the CLI draws is one column wide, so a line's visible width is its length
// once the colour codes are removed.

export const SYM = {
  /** AgentKubeApp (header mark) */
  brand: '▲',
  /** The agent you're talking to */
  agent: '●',
  /** A tool run */
  tool: '◆',
  /** Files or results that came back */
  result: '↳',
  /** A box that needs your answer (amber) */
  needs: '┃',
  ok: '✓',
  fail: '✗',
  working: '…',
  /** The input prompt */
  prompt: '›',
} as const;

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]|\x1b[78]/g;
export const stripAnsi = (s: string) => s.replace(ANSI, '');
/** Columns `s` takes in the terminal. */
export const visibleWidth = (s: string) => [...stripAnsi(s)].length;
/** `s` padded with spaces to `width` visible columns. */
export const padEnd = (s: string, width: number) => s + ' '.repeat(Math.max(0, width - visibleWidth(s)));
/** `s` cut to `width` columns with an ellipsis (plain text only). */
export const truncate = (s: string, width: number) => ([...s].length <= width ? s : [...s].slice(0, Math.max(0, width - 1)).join('') + '…');

export interface BoxOptions {
  /** Outer width, borders included. */
  width: number;
  /** Colours the border. */
  border?: (s: string) => string;
}

/** A rounded box around `lines` (each padded to the inner width); every line comes out exactly `width` columns wide. */
export function box(lines: string[], o: BoxOptions): string[] {
  const b = o.border ?? ((s: string) => s);
  const inner = o.width - 2;
  return [
    b(`╭${'─'.repeat(inner)}╮`),
    ...lines.map((l) => `${b('│')}${padEnd(l, inner)}${b('│')}`),
    b(`╰${'─'.repeat(inner)}╯`),
  ];
}

/** A horizontal rule `width` columns wide. */
export const rule = (width: number) => '─'.repeat(Math.max(0, width));
