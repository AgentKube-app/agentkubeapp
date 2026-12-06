// `--json` output, in one place: on a terminal, indented and coloured so a person can read it; piped or
// redirected, one compact line, so `jq`, scripts and files get exactly the JSON they always got.
import { makeUi } from './ui.js';

export interface JsonTarget {
  /** stdout is a terminal. */
  tty?: boolean;
  env?: NodeJS.ProcessEnv;
}

/** The text to print for `--json` (with its line break). */
export function jsonText(value: unknown, to: JsonTarget): string {
  if (to.tty !== true) return `${JSON.stringify(value)}\n`;
  const ui = makeUi({ tty: true, env: to.env ?? {} });
  const text = JSON.stringify(value, null, 2) ?? 'null';
  // colour keys, strings and the other values; the punctuation stays grey
  const coloured = text.replace(/("(?:[^"\\]|\\.)*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g, (m, s: string | undefined, colon: string | undefined, kw: string | undefined, num: string | undefined) => {
    if (s !== undefined) return colon ? `${ui.blue(s)}${colon}` : ui.green(s);
    if (kw !== undefined || num !== undefined) return ui.amber(m);
    return m;
  });
  return `${coloured}\n`;
}
