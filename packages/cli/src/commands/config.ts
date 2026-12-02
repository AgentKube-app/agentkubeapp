// `aka config` (§5.5): the local settings, kept in the config folder. No API call.
import path from 'node:path';
import { updateConfig } from '@agentkubeapp/core';
import { fields, json, type Ctx } from './context.js';

const USAGE = 'Usage: aka config [project <slug> | colour auto|off]';

export async function config(ctx: Ctx): Promise<number> {
  const { ui, io, cfg } = ctx;
  const [, key, value, ...extra] = ctx.words;
  if (extra.length) throw ctx.usage(USAGE);
  if (key === 'project') {
    // S2-117 (2-10): no slug shows the current project, as `aka config` does
    if (!value) {
      if (json(ctx, { project: cfg.project ?? null })) return 0;
      io.out(fields(ui, [['Project', `${(cfg.project ?? 'the default project').padEnd(20)} ${ui.grey('(aka config project <slug> changes it)')}`]]));
      return 0;
    }
    updateConfig({ project: value }, ctx.dir);
    io.out(`  ${ui.ok(`Project: ${ui.white(value)} for every command (--project overrides it)`)}\n`);
    return 0;
  }
  if (key === 'colour' || key === 'color') {
    if (!value) {
      if (json(ctx, { colour: cfg.colour ?? 'auto' })) return 0;
      io.out(fields(ui, [['Colour', `${(cfg.colour ?? 'auto').padEnd(20)} ${ui.grey('(aka config colour auto|off changes it)')}`]]));
      return 0;
    }
    if (value !== 'auto' && value !== 'off') throw ctx.usage(USAGE);
    updateConfig({ colour: value }, ctx.dir);
    io.out(`  ${ui.ok(`Colour: ${value}`)}\n`);
    return 0;
  }
  if (key) throw ctx.usage(USAGE);
  const file = path.join(ctx.dir, 'config.json');
  const home = io.env.HOME;
  const shown = home && file.startsWith(`${home}/`) ? `~${file.slice(home.length)}` : file;
  const data = { server: ctx.base, project: cfg.project ?? null, colour: cfg.colour ?? 'auto', file: shown };
  if (json(ctx, data)) return 0;
  io.out(fields(ui, [
    ['Server', ctx.base],
    ['Project', `${(cfg.project ?? 'the default project').padEnd(20)} ${ui.grey('(aka config project <slug>)')}`],
    ['Colour', `${(cfg.colour ?? 'auto').padEnd(20)} ${ui.grey('(aka config colour off)')}`],
    ['Saved in', shown],
  ]));
  return 0;
}
