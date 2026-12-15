// What every command in this folder gets from main(), and the small drawing helpers they share (cli-look-and-feel.md §1).
import { jsonText } from '../ui/json.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { AgentKubeApp, ApiError, configSessionStore, loadKey, type CliConfig, type Client } from '@agentkubeapp/core';
import type { Flags, Io } from '../cli.js';
import { cliVersion, padEnd, visibleWidth, type Ui } from '../ui/index.js';
import { wrapWords } from '../ui/layout.js';

/** A usage mistake: main() prints it and exits 2. */
export class UsageError extends Error {}

/** The CLI's client tag (`cli/<version>`), sent with every call it makes. */
export const cliClient = () => `cli/${cliVersion()}`;

/** The CLI's one way to make the SDK: the saved token, this machine's signing key and the config folder's session. */
export function cliSdk(o: { dir: string; base: string; cfg: CliConfig; project?: string; fetch?: typeof fetch; org?: string }): AgentKubeApp {
  return new AgentKubeApp({ channel: 'cli', base: o.base, token: o.cfg.token, privateKey: loadKey(o.dir), project: o.project, fetch: o.fetch, session: configSessionStore(o.dir), org: o.org, client: cliClient() });
}

export interface Ctx {
  /** The command words, e.g. ['models', 'test', 'anthropic']. */
  words: string[];
  flags: Flags;
  ui: Ui;
  io: Io;
  cfg: CliConfig;
  /** The API base. */
  base: string;
  /** The config folder. */
  dir: string;
  sdk: () => AgentKubeApp;
  /** Throws when not signed in (exit 2, "You're signed out"). */
  needSignIn: () => void;
  /** A usage mistake (exit 2) to throw. */
  usage: (message: string) => Error;
}

/** The signed-in client, for the core's functions. */
export const client = (ctx: Ctx): Client => { ctx.needSignIn(); return ctx.sdk().client; };

/** `--json`: the data only (readable on a terminal, one compact line when piped; ui/json.ts). Returns true when it printed. */
export function json(ctx: Ctx, data: unknown): boolean {
  if (!ctx.flags.json) return false;
  ctx.io.out(jsonText(data, ctx.io));
  return true;
}

export const str = (v: unknown) => (v === undefined || v === null ? '' : String(v));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export { plural };

/** Rows of [name, rest]: the names white and padded to one column, the rest as given. */
export function rows(ui: Ui, items: Array<[name: string, rest: string]>, indent = '  '): string {
  const w = Math.max(0, ...items.map(([n]) => visibleWidth(n))) + 3;
  const room = ui.columns - 1 - indent.length - w;
  // never cut: the rest wraps under itself; on a narrow terminal it goes under the name, indented
  return items.map(([n, rest]) => {
    if (room < 24) return `${indent}${ui.white(n)}\n${wrapWords(rest, ui.columns - 1 - indent.length - 4).map((l) => `${indent}    ${l}\n`).join('')}`;
    const [first, ...more] = wrapWords(rest, room);
    return `${`${indent}${padEnd(ui.white(n), w)}${first}`.trimEnd()}\n${more.map((l) => `${indent}${' '.repeat(w)}${l}\n`).join('')}`;
  }).join('');
}

/** Labels and values (`Default    anthropic/…`), labels grey. */
export function fields(ui: Ui, items: Array<[label: string, value: string]>, indent = '  '): string {
  const w = Math.max(0, ...items.map(([l]) => l.length)) + 2;
  return items.map(([l, v]) => `${indent}${ui.grey(l.padEnd(w))}${v}\n`).join('');
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** `today 22:56`, else `25 Nov` (§11). */
export function when(iso: unknown, now = new Date()): string {
  const d = new Date(str(iso));
  if (Number.isNaN(d.getTime())) return '';
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === now.toDateString()) return `today ${hm}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : ''}`;
}
/** The console's time on its Committed line (BuildPage `shortWhen`): `Nov 30, 17:14`, local time. */
export function shortWhen(iso: unknown): string {
  const d = new Date(str(iso));
  if (!str(iso) || Number.isNaN(d.getTime())) return '';
  return `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
/** The console's Committed line after the file (capability 8): `who · vN · when`, each only when the server sent it. */
export function lastChangeText(lc: { by?: string; version?: string; at?: string } | undefined): string {
  if (!lc) return '';
  return [lc.by, lc.version, shortWhen(lc.at)].filter(Boolean).join(' · ');
}
/** `2h ago`, `1d ago` (§13). */
export function ago(iso: unknown, now = Date.now()): string {
  const t = new Date(str(iso)).getTime();
  if (Number.isNaN(t)) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86_400)}d ago`;
}
/** `1.2s` or `640 ms`. */
export const seconds = (ms: unknown) => { const n = Number(ms); return Number.isFinite(n) ? (n < 1000 ? `${Math.round(n)} ms` : `${(n / 1000).toFixed(1)}s`) : ''; };
/** The closest name to a mistyped one, for "Did you mean …?" (§22). */
export function nearest(word: string, names: string[]): string | undefined {
  const d = (a: string, b: string) => {
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  };
  const best = names.map((n) => ({ n, d: d(word, n) })).sort((x, y) => x.d - y.d)[0];
  return best && best.d <= Math.max(2, Math.floor(word.length / 3)) ? best.n : undefined;
}
/** `✗ No agent called "x". Did you mean y?  (aka agents)`, as an error to throw (exit 1). */
export function noAgent(ctx: Ctx, name: string, names: string[]): Error {
  const near = nearest(name, names);
  return new Error(`No agent called "${name}".${near ? ` Did you mean ${ctx.ui.white(near)}?` : ''}  ${ctx.ui.grey('(aka agents)')}`);
}

/** One line, cut to `width` with an ellipsis. */
/** Text on one line (line breaks and runs of spaces become one space). Never cut: a long line wraps on the terminal, so a
 *  person who only uses the CLI reads every word. `_width` is kept for the callers that still pass one. */
export const oneLine = (s: unknown, _width?: number) => str(s).replace(/\s+/g, ' ').trim();

/** A refused or failed call, as the console's note shows it: the server's text, then its diagnostics (a 422's), each on its
 *  own line (exit 1). `lineNumbers`: a diagnostic's line first (`Line n: …`, the Hand-off teams form). A signed-out answer,
 *  or anything that is not the server's answer, goes to main(). */
export function failed(ctx: Ctx, e: unknown, o: { lineNumbers?: boolean } = {}): number {
  if (!(e instanceof ApiError) || e.status === 401) throw e;
  ctx.io.err(`${ctx.ui.fail(e.message)}\n`);
  const diags = (e.body as { diagnostics?: Array<{ line?: number; message?: string }> } | undefined)?.diagnostics;
  for (const d of Array.isArray(diags) ? diags : []) ctx.io.err(`  ${ctx.ui.needs(`${o.lineNumbers && d.line ? `Line ${d.line}: ` : ''}${str(d.message)}`)}\n`);
  return 1;
}

export interface ConfirmOptions {
  /** The answer on Enter: true shows `[Y/n]` (default no, `[y/N]`). */
  default?: boolean;
  /** The grey text after the question, in place of `[y/N]` / `[Y/n]`. */
  hint?: string;
  /** Any answer starting with y counts as yes (with a yes default: any not starting with n), not only y or yes. */
  loose?: boolean;
  /** Asked even with --yes: a choice, not a go-ahead. */
  always?: boolean;
  /** Printed (grey) when the answer is no, e.g. "Not removed.". */
  no?: string;
}
/** The y/N question (cli-look-and-feel.md §22): true for yes; --yes answers yes without asking. */
export async function confirm(ctx: Ctx, question: string, o: ConfirmOptions = {}): Promise<boolean> {
  if (ctx.flags.yes && !o.always) return true;
  const a = ((await ctx.io.ask(`  ${ctx.ui.needs(question)} ${ctx.ui.grey(o.hint ?? (o.default ? '[Y/n]' : '[y/N]'))} `)) ?? '').trim().toLowerCase();
  const ok = o.loose ? (o.default ? !/^n/.test(a) : /^y/.test(a)) : a === '' && o.default !== undefined ? o.default : a === 'y' || a === 'yes';
  if (!ok && o.no !== undefined) ctx.io.out(`  ${ctx.ui.grey(o.no)}\n`);
  return ok;
}

/** A local file the person named (`--file` and the like), or a usage mistake (exit 2). `cwd`: read from the person's folder
 *  (io.cwd); `base64`: the bytes, base64; `message`: the words when it can't be read (default `Cannot read <file>`). */
export function readLocal(ctx: Ctx, file: string, o: { cwd?: boolean; base64?: boolean; message?: string } = {}): string {
  const full = o.cwd ? path.resolve(ctx.io.cwd ?? process.cwd(), file) : file;
  try { return o.base64 ? readFileSync(full).toString('base64') : readFileSync(full, 'utf8'); } catch { throw ctx.usage(o.message ?? `Cannot read ${file}`); }
}
