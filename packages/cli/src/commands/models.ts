// `aka models` (§5.1) and `aka models test <provider>` (§5.2). Keys are added in the browser: aka connect models.
import { providers, testProvider } from '@agentkubeapp/core';
import { SYM } from '../ui/index.js';
import { client, fields, json, rows, seconds, str, type Ctx } from './context.js';

export async function models(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, sub, which] = ctx.words;
  if (sub === 'test') return await test(ctx, which);
  if (sub) throw ctx.usage('Usage: aka models [test <provider>]');
  const p = await providers(client(ctx));
  if (json(ctx, p)) return 0;
  io.out(`${ui.white('Models and providers')} ${ui.grey(`· ${ctx.cfg.org ?? '?'}`)}\n\n`);
  io.out(fields(ui, [['Default', str(p.default) || ui.grey('none')], ['Builder', str(p.builder) || ui.grey('none')], ['Embedding', str(p.embedding) || ui.grey('none')]]));
  const list = p.providers ?? [];
  io.out('\n');
  if (!list.length) io.out(`  ${ui.grey('No providers yet.')}\n`);
  else {
    const w = Math.max(...list.map((x) => (x.hasKey ? 9 : 6)));
    io.out(rows(ui, list.map((x): [string, string] => {
      const key = x.hasKey ? ui.green(`${SYM.ok} key set`) : ui.grey('no key');
      return [x.id, `${key}${' '.repeat(w - (x.hasKey ? 9 : 6) + 3)}${(x.models ?? []).join(' · ')}`];
    })));
  }
  io.out(`\n  ${ui.grey(`Add a key: aka connect models · Test one: aka models test ${list[0]?.id ?? '<provider>'}`)}\n`);
  return 0;
}

async function test(ctx: Ctx, which: string | undefined): Promise<number> {
  const { ui, io } = ctx;
  if (!which || ctx.words.length > 3) throw ctx.usage('Usage: aka models test <provider>');
  const c = client(ctx);
  // A provider name tests its model the default uses, else its first one; `provider/model` tests that model.
  let model = which;
  if (!which.includes('/')) {
    const p = await providers(c);
    const found = (p.providers ?? []).find((x) => x.id === which);
    if (!found) throw ctx.usage(`No provider called "${which}". ${ui.grey('(aka models)')}`);
    const d = str(p.default);
    model = d.startsWith(`${which}/`) ? d : `${which}/${found.models?.[0] ?? ''}`;
  }
  const r = await testProvider(c, model);
  if (json(ctx, { model, ...r })) return r.ok ? 0 : 1;
  if (r.ok) io.out(`  ${ui.blue(SYM.tool)} ${model} ${SYM.working} ${ui.green(`${SYM.ok} replied in ${seconds(r.latencyMs)}`)}\n`);
  else io.out(`  ${ui.blue(SYM.tool)} ${model} ${SYM.working} ${ui.red(`${SYM.fail} failed`)} ${ui.grey(str(r.error))}\n`);
  return r.ok ? 0 : 1;
}
