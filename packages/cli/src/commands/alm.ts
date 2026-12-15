// `aka alm`, `aka alm connect <provider>`, `aka alm disconnect <provider>` (TP14): the organization's ALM providers as
// Settings › Deployment & Pipelines lists them, on the shared routes (GET
// /api/alm/providers, POST /api/alm/:provider/connect, DELETE /api/alm/:provider). Connecting happens in the browser, on the
// provider's own consent page; the CLI opens it and waits until the list says connected. No provider is named here: the
// ids, names and words come from the server's list.
import { almConnect, almProviders, disconnectAlm, words, type AlmProviderInfo } from '@agentkubeapp/core';
import { usageOf } from '../commands.js';
import { SYM } from '../ui/index.js';
import { confirm, json, type Ctx } from './context.js';
import type { GatewayIo } from './gateway.js';

const ALM_USAGE = usageOf('alm', 'alm connect', 'alm disconnect');

export async function alm(ctx: Ctx): Promise<number> {
  const [, sub, provider, ...rest] = ctx.words;
  if (!sub) return await list(ctx);
  if ((sub !== 'connect' && sub !== 'disconnect') || !provider || rest.length) throw ctx.usage(ALM_USAGE);
  ctx.needSignIn();
  const aka = ctx.sdk();
  const known = (await almProviders(aka)).providers;
  const p = known.find((x) => x.id === provider);
  if (!p) throw ctx.usage(`No ALM provider ${provider}. ${known.length ? `The server offers: ${known.map((x) => x.id).join(', ')}.` : words('alm.none', 'cli')}`);
  return sub === 'connect' ? await connect(ctx, p) : await disconnect(ctx, p);
}

/** One provider's lines: its state, the account it reaches, the permissions it has and the ones still missing. */
function providerLines(ctx: Ctx, p: AlmProviderInfo): string {
  const { ui } = ctx;
  const head = p.connected
    ? `  ${ui.green(SYM.agent)} ${ui.white(p.id.padEnd(10))} ${words('alm.connected', 'cli', { provider: p.name })}${p.account ? ui.grey(` · ${p.account}`) : ''}`
    : `  ${ui.grey('○')} ${ui.white(p.id.padEnd(10))} ${ui.grey(words('alm.notConnected', 'cli', { provider: p.name, id: p.id }))}`;
  const granted = p.permissions?.granted ?? [];
  const missing = (p.permissions?.needed ?? []).filter((x) => !granted.includes(x));
  const lines = [head];
  if (p.connected && granted.length) lines.push(`    ${ui.grey(`Permissions: ${granted.join(', ')}`)}`);
  if (p.connected) for (const m of missing) lines.push(`    ${ui.amber(words('alm.permissionMissing', 'cli', { provider: p.name, permission: m }))}`);
  if (p.deployTargets?.length) lines.push(`    ${ui.grey(`Deploys to: ${p.deployTargets.map((t) => words(`install.target.${t}` as Parameters<typeof words>[0], 'cli')).join(', ')}`)}`);
  return lines.join('\n');
}

/** `aka alm [--json]`: every provider the server knows. */
async function list(ctx: Ctx): Promise<number> {
  ctx.needSignIn();
  const a = await almProviders(ctx.sdk());
  if (json(ctx, a)) return 0;
  const { ui, io } = ctx;
  io.out(`${ui.blue(`${SYM.brand} ALM providers`)}${ctx.cfg.org ? ui.grey(` · organization ${ctx.cfg.org}`) : ''}\n`);
  if (!a.providers.length) { io.out(`  ${ui.grey(words('alm.none', 'cli'))}\n`); return 0; }
  io.out(`${a.providers.map((p) => providerLines(ctx, p)).join('\n')}\n`);
  return 0;
}

/** `aka alm connect <provider>`: open the provider's page, then wait until the server's list says connected with every
 *  permission it needs (or the wait ends: exit 1 with what to do). */
async function connect(ctx: Ctx, p: AlmProviderInfo): Promise<number> {
  const { ui, io } = ctx;
  const gio = io as GatewayIo;
  const aka = ctx.sdk();
  const { url, why } = await almConnect(aka, p.id);
  // with --json, stdout carries only the JSON: the progress lines go to stderr
  const say = ctx.flags.json === true ? (t: string) => io.err(t) : (t: string) => io.out(t);
  say(`  ${words('alm.connectOpening', 'cli', { provider: p.name })}\n  ${ui.grey(`If it doesn't open: ${url}`)}\n`);
  // the server's why (Owner, Admin: the only roles that connect), the console's words
  if (why) say(`  ${ui.grey(why)}\n`);
  try { await io.open(url); } catch { /* printed above */ }
  say(`  ${ui.grey(words('alm.connectWaiting', 'cli', { provider: p.name }))}\n`);
  const sleep = gio.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const until = Date.now() + (gio.waitMs ?? io.signinTimeoutMs ?? 600_000);
  for (;;) {
    const now = (await almProviders(aka)).providers.find((x) => x.id === p.id);
    const missing = now ? (now.permissions?.needed ?? []).filter((x) => !(now.permissions?.granted ?? []).includes(x)) : [];
    if (now?.connected && !missing.length) {
      if (json(ctx, now)) return 0;
      io.out(`  ${ui.ok(`${words('alm.connected', 'cli', { provider: now.name })}${now.account ? ui.grey(` · ${now.account}`) : ''}`)}\n`);
      return 0;
    }
    if (Date.now() >= until) {
      io.err(`${ui.fail(now?.connected && missing.length ? words('alm.permissionMissing', 'cli', { provider: p.name, permission: missing.join(', ') }) : words('alm.connectTimeout', 'cli', { provider: p.name }))}\n`);
      return 1;
    }
    await sleep(3000);
  }
}

/** `aka alm disconnect <provider> [--yes]`: asks first (Owner, Admin; audited by the server). */
async function disconnect(ctx: Ctx, p: AlmProviderInfo): Promise<number> {
  const { ui, io } = ctx;
  if (!ctx.flags.yes) io.out(`  ${ui.grey(words('alm.disconnectConfirm', 'cli', { provider: p.name }))}\n`);
  if (!(await confirm(ctx, `${words('alm.disconnect', 'cli', { provider: p.name })}?`, { no: 'Nothing changed.' }))) return 1;
  const r = await disconnectAlm(ctx.sdk(), p.id);
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(`${p.name} disconnected`)}\n`);
  return 0;
}
