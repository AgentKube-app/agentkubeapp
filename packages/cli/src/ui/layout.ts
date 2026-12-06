// The CLI's shared layout for lists and pages: a title line, column headings, aligned columns, section
// headings and a "what next" line. Nothing is ever cut: the last column wraps under itself, so a person reading only the
// terminal sees every word. One place, so every list looks the same in the shell and in the home.
import { padEnd, visibleWidth } from './box.js';
import type { Ui } from './ui.js';

/** Text broken at spaces into lines of at most `width` visible characters (colours kept; a longer word stays whole). */
export function wrapWords(text: string, width: number): string[] {
  if (!text.trim()) return [''];
  if (!(width > 0)) return [text.trim()];
  // each chunk is a word with the spaces after it, so spacing inside a line (aligned columns) is kept
  const chunks = text.trim().split(/(?<=\s)(?=\S)/);
  const out: string[] = [];
  let cur = '';
  for (const c of chunks) {
    if (cur.trim() && visibleWidth(cur) + visibleWidth(c.trimEnd()) > width) { out.push(cur.trimEnd()); cur = c; } else cur += c;
  }
  out.push(cur.trimEnd());
  return out;
}

/** A section heading inside a page ("STEPS", "GUARDRAILS"). */
export const heading = (ui: Ui, title: string) => `  ${ui.grey(title.toUpperCase())}`;

/** A list's title line: "Agents · default · 10". */
export const titleLine = (ui: Ui, title: string, ...facts: Array<string | number | undefined>) =>
  `  ${ui.white(title)}${facts.filter((f): f is string | number => f !== undefined && f !== '').map((f) => ` ${ui.grey('·')} ${typeof f === 'number' ? ui.white(String(f)) : ui.grey(f)}`).join('')}`;

/** A "what next" line: [label, command] pairs. */
export const nextLine = (ui: Ui, ...items: Array<[label: string, command: string]>) =>
  `  ${items.map(([l, c]) => `${ui.grey(`${l}:`)} ${ui.blue(c)}`).join(ui.grey('  ·  '))}`;

export interface TableColumn {
  head: string;
  /** How the cell is drawn (colour); the width is measured on the plain text. */
  style?: (s: string) => string;
}

const GAP = 3;
const MIN_LAST = 24;

/**
 * Rows as aligned columns under headings. Every column but the last takes its widest cell; the last one takes the rest
 * of the terminal and wraps under itself. When the terminal is too narrow for that, the last column goes on its own
 * lines under the row, indented. Nothing is cut.
 */
export function table(ui: Ui, columns: TableColumn[], rows: string[][], indent = 2): string[] {
  const n = columns.length;
  const widths = columns.map((c, k) => (k === n - 1 ? 0 : Math.max(c.head.length, ...rows.map((r) => visibleWidth(r[k] ?? '')))));
  const lead = ' '.repeat(indent);
  const fixed = widths.slice(0, -1).reduce((a, w) => a + w + GAP, 0);
  const room = ui.columns - 1 - indent - fixed;
  const stacked = n > 1 && room < MIN_LAST;
  const cell = (k: number, text: string, style?: (s: string) => string) => (k === n - 1 ? (style ? style(text) : text) : padEnd(style ? style(text) : text, widths[k] + GAP));
  const out: string[] = [];
  const heads = stacked ? columns.slice(0, -1) : columns;
  out.push(lead + heads.map((c, k) => cell(k === heads.length - 1 && !stacked ? n - 1 : k, c.head, ui.grey)).join('').trimEnd());
  const groups = rows.map((r) => {
    const last = r[n - 1] ?? '';
    const g: string[] = [];
    if (stacked) {
      g.push(lead + columns.slice(0, -1).map((c, k) => cell(k, r[k] ?? '', c.style)).join('').trimEnd());
      for (const l of wrapWords(last, ui.columns - 1 - indent - 4)) g.push(`${lead}    ${l}`);
      return g;
    }
    const parts = n > 1 ? wrapWords(last, room) : [last];
    g.push(lead + columns.slice(0, -1).map((c, k) => cell(k, r[k] ?? '', c.style)).join('') + cell(n - 1, parts[0], columns[n - 1].style));
    for (const l of parts.slice(1)) g.push(`${lead}${' '.repeat(fixed)}${columns[n - 1].style ? columns[n - 1].style!(l) : l}`);
    return g;
  });
  // when any row takes more than one line, a blank line between rows keeps each one readable
  const spaced = groups.some((g) => g.length > 1);
  groups.forEach((g, i) => { if (spaced && i) out.push(''); out.push(...g); });
  return out.map((l) => l.trimEnd());
}
