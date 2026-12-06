// The brand header (cli-look-and-feel.md §1a): "AGENTKUBE.APP" in a two-row block font with a blue-to-pink sweep, in one
// rounded box 72 columns wide. Below 72 columns it is one line. The lower half changes: welcome, signed out, install.
import { CLI_FORM, PRODUCT_TAGLINE } from '@agentkubeapp/core';
import { GRADIENT, sweep, type Paint } from './color.js';
import { SYM, box, padEnd, truncate } from './box.js';

export const HEADER_WIDTH = 72;
/** The two rows of the block letters, 50 columns each. */
export const LOGO = [
  '▄▀█ █▀▀ █▀▀ █▄ █ ▀█▀ █▄▀ █ █ █▄▄ █▀▀   ▄▀█ █▀█ █▀█',
  '█▀█ █▄█ ██▄ █ ▀█  █  █ █ █▄█ █▄█ ██▄ ▄ █▀█ █▀▀ █▀▀',
] as const;
/** The first column of each of the 13 letters (A G E N T K U B E . A P P). */
const LETTER_STARTS = [0, 4, 8, 12, 17, 21, 25, 29, 33, 37, 39, 43, 47];
export const TAGLINE = PRODUCT_TAGLINE;

export type HeaderInfo =
  | { kind: 'welcome'; version: string; name: string; workspace: string; project?: string; agents?: number; waiting?: number }
  | { kind: 'signed-out'; version: string }
  | { kind: 'install'; version: string };

/** One logo row, each letter in its colour of the sweep (one blue on 16 colours, none in plain). */
export function logoRow(p: Paint, row: string): string {
  if (!p.level) return row;
  const chars = [...row];
  let out = '';
  for (let i = 0; i < LETTER_STARTS.length; i++) {
    const part = chars.slice(LETTER_STARTS[i], LETTER_STARTS[i + 1] ?? chars.length).join('');
    out += p.rgb(part, sweep(GRADIENT, i / (LETTER_STARTS.length - 1)));
  }
  return out;
}

/** The one-line form: `▲ AgentKubeApp v0.1.0 · your-workspace`. */
export function headerLine(p: Paint, version: string, workspace?: string): string {
  return `${p.blue(`${SYM.brand} AgentKubeApp`)} ${p.grey(`v${version}${workspace ? ` · ${workspace}` : ''}`)}`;
}

const LEFT = 38; const RIGHT = HEADER_WIDTH - 2 - LEFT - 1;

function lowerHalf(p: Paint, h: HeaderInfo): string[] {
  if (h.kind === 'install') return [`   ${p.white('Install the CLI')} ${p.grey('· 3 steps')}`];
  if (h.kind === 'signed-out') {
    return [
      `   ${p.white(`${PRODUCT_TAGLINE}.`)}`,
      `   Start with ${p.blue('aka signup')}, or ${p.blue('aka login')} if you have an account.`,
    ];
  }
  const label = (l: string) => p.grey(l.padEnd(11));
  const num = (n?: number) => (n === undefined ? '–' : String(n));
  const left = [
    p.white(truncate(`Welcome back, ${h.name}`, LEFT - 4)),
    `${label('workspace')}${truncate(h.workspace, LEFT - 15)}`,
    `${label('project')}${truncate(h.project ?? '–', LEFT - 15)}`,
    `${label('agents')}${num(h.agents)}  ${p.grey('waiting')} ${h.waiting ? p.amber(String(h.waiting)) : num(h.waiting)}`,
  ];
  // the shared forms without `aka ` (the panel lists what to type after it), so a changed form shows here by itself
  const bare = (line: string) => line.replace(/^aka /, '');
  const right = [p.blue('Get started'), bare(CLI_FORM.newAgent()), bare(CLI_FORM.agent('<name>', 'chat')), 'connect models'];
  return left.map((l, i) => `${padEnd(`   ${l}`, LEFT)}${p.blue('│')}${padEnd(`  ${right[i]}`, RIGHT)}`);
}

/** The full header, 72 columns, as lines; the one-line form when `columns` is below 72. */
export function header(p: Paint, h: HeaderInfo, columns = HEADER_WIDTH): string[] {
  if (columns < HEADER_WIDTH) return [headerLine(p, h.version, h.kind === 'welcome' ? h.workspace : undefined)];
  const top = [
    '',
    `${padEnd(`   ${logoRow(p, LOGO[0])}`, 61)}${p.grey(`v${h.version}`)}`,
    `   ${logoRow(p, LOGO[1])}`,
    `   ${p.grey(TAGLINE)}`,
    '',
  ];
  return box([...top, ...lowerHalf(p, h), ''], { width: HEADER_WIDTH, border: p.blue });
}
