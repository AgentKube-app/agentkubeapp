// The settings bar under the chat input (cli-look-and-feel.md §9.1): the console's conversation chips (Model, Complexity,
// Mode, Test mode, Files) and the cost so far.
import { NO_PRICE, allUnpriced, type SessionSettings } from '@agentkubeapp/core';
import type { Ui } from '../ui/index.js';

export type FilesMode = 'ask' | 'always' | 'never';

/** What the bar shows: the conversation's settings and test flag (the API's), the files choice and the cost so far (with
 *  its model calls and how many had no price, from the usage report's totals). */
export interface BarState { settings: SessionSettings; test: boolean; files: FilesMode; cost?: number; calls?: number; unpriced?: number }

/** `$0.03`: dollars to the cent. */
export const dollars = (n: number | undefined) => `$${(n ?? 0).toFixed(2)}`;

/** The cost so far: "no price" when every model call so far had no price (as `/context` and the console's popover), else
 *  dollars to the cent. */
export const barCost = (s: Pick<BarState, 'cost' | 'calls' | 'unpriced'>) => (allUnpriced({ calls: s.calls ?? 0, unpriced: s.unpriced }) ? NO_PRICE : dollars(s.cost));

export function settingsBar(ui: Ui, s: BarState): string {
  const item = (k: string, v: string) => `${ui.grey(k)} ${v}`;
  return [
    item('model', ui.blue(s.settings.model ?? 'default')),
    item('complexity', ui.blue(s.settings.effort ?? 'standard')),
    item('mode', ui.blue(s.settings.mode ?? 'auto')),
    item('test', s.test ? ui.amber('on') : ui.blue('off')),
    item('files', ui.blue(s.files)),
  ].join(` ${ui.grey('·')} `) + ui.grey(` · ${barCost(s)}`);
}

/** The line under the bar. */
export const barHint = (ui: Ui) => ui.grey('/ for commands · Ctrl-C stops a turn');
