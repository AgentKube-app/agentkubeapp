// Step 3A: `aka features [--json]`: the feature flags in force, as the console reads them (GET /api/features: `effective`,
// the server's flags in force, else `features`, the code's states). Each is on, off or preview. A runtime without the route
// (404) is said as the console takes it: it keeps its own defaults.
import { ApiError, featureFlags, featureRows, words } from '@agentkubeapp/core';
import { table } from '../ui/layout.js';
import { usageOf } from '../commands.js';
import { client, json, type Ctx } from './context.js';

export async function features(ctx: Ctx): Promise<number> {
  if (ctx.words.length > 1) throw ctx.usage(usageOf('features'));
  const { ui, io } = ctx;
  let f;
  try { f = await featureFlags(client(ctx)); } catch (e) {
    if (e instanceof ApiError && e.status === 404) { io.err(`${ui.fail(words('features.missing', 'cli'))}\n`); return 1; }
    if (e instanceof ApiError && e.status === 403) throw new Error(e.message);
    throw e;
  }
  if (json(ctx, f)) return 0;
  const r = featureRows(f);
  io.out(`${ui.white(words('features.title', 'cli'))}\n\n`);
  if (!r.length) { io.out(`  ${ui.grey(words('features.none', 'cli'))}\n`); return 0; }
  const paint = (s: string) => (s === 'on' ? ui.green(s) : s === 'preview' ? ui.amber(s) : ui.grey(s));
  io.out(`${table(ui, [{ head: words('features.col.flag', 'cli'), style: ui.white }, { head: words('features.col.state', 'cli') }], r.map((x) => [x.flag, paint(x.state)])).join('\n')}\n`);
  return 0;
}
