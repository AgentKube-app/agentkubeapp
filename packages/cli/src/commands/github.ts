// `aka github status`, `aka github link`, `aka github unlink [--member <email>]`: your GitHub account linked to your
// AgentKube.app account (identity only: the sign-in reads your user id and username, the token is discarded), as Profile › Link GitHub
// shows it, on the shared routes (GET, POST, DELETE /api/alm/:provider/identity). Linking happens in the browser, on GitHub's
// own sign-in; the CLI opens it and waits until the server says linked. Starting a deploy to a protected environment needs
// the link, so whoever starts it can't approve it in GitHub.
import { almIdentity, almProviders, linkAlmIdentity, unlinkAlmIdentity, words, type AlmIdentity, type AlmProviderInfo } from '@agentkubeapp/core';
import { usageOf } from '../commands.js';
import { confirm, json, type Ctx } from './context.js';
import type { GatewayIo } from './gateway.js';

const PROVIDER = 'github';
const GITHUB_USAGE = usageOf('github status', 'github link', 'github unlink');

export async function github(ctx: Ctx): Promise<number> {
  const [, sub, ...rest] = ctx.words;
  if (!sub || !['status', 'link', 'unlink'].includes(sub) || rest.length || (ctx.flags.member !== undefined && sub === 'link')) throw ctx.usage(GITHUB_USAGE);
  ctx.needSignIn();
  const p = (await almProviders(ctx.sdk())).providers.find((x) => x.id === PROVIDER);
  if (!p?.identity) throw ctx.usage(words('alm.identity.unsupported', 'cli', { provider: p?.name ?? 'GitHub' }));
  return sub === 'status' ? await status(ctx, p) : sub === 'link' ? await link(ctx, p) : await unlink(ctx, p);
}

const vars = (p: AlmProviderInfo) => ({ provider: p.name, id: p.id });
const linkedLine = (ctx: Ctx, p: AlmProviderInfo, a: AlmIdentity) => `  ${ctx.ui.ok(words('alm.identity.linked', 'cli', { ...vars(p), login: a.login ?? '' }))}${a.linkedAt ? ctx.ui.grey(` · ${a.linkedAt}`) : ''}\n`;

/** `aka github status [--member <email>] [--json]`: your linked account, or how to link it; with --member (Owner, Admin)
 *  that member's, as Settings › Users & Groups shows it. */
async function status(ctx: Ctx, p: AlmProviderInfo): Promise<number> {
  const member = typeof ctx.flags.member === 'string' ? ctx.flags.member.trim().toLowerCase() : '';
  const a = await almIdentity(ctx.sdk(), p.id, member ? { member } : {});
  if (json(ctx, a)) return 0;
  if (a.linked) { ctx.io.out(`${member ? `  ${a.member}\n` : ''}${linkedLine(ctx, p, a)}`); return 0; }
  if (member) { ctx.io.out(`  ${ctx.ui.grey(words('alm.identity.nothing', 'cli', { ...vars(p), member: a.member }))}\n`); return 0; }
  ctx.io.out(`  ${ctx.ui.amber(words('alm.identity.notLinked', 'cli', vars(p)))}\n  ${ctx.ui.grey(words('alm.identity.why', 'cli', vars(p)))}\n`);
  return 0;
}

/** `aka github link [--json]`: open GitHub's sign-in, then wait until the server says linked (or the page expires: exit 1). */
async function link(ctx: Ctx, p: AlmProviderInfo): Promise<number> {
  const { ui, io } = ctx;
  const gio = io as GatewayIo;
  const aka = ctx.sdk();
  const before = await almIdentity(aka, p.id);
  const { url, expiresAt } = await linkAlmIdentity(aka, p.id);
  // with --json, stdout carries only the JSON: the progress lines go to stderr
  const say = ctx.flags.json === true ? (t: string) => io.err(t) : (t: string) => io.out(t);
  say(`  ${ui.grey(words('alm.identity.why', 'cli', vars(p)))}\n  ${words('alm.identity.opening', 'cli', { ...vars(p), member: before.member })}\n  ${ui.grey(`If it doesn't open: ${url}`)}\n`);
  try { await io.open(url); } catch { /* printed above */ }
  say(`  ${ui.grey(words('alm.identity.waiting', 'cli', vars(p)))}\n`);
  const sleep = gio.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const until = Math.min(Date.parse(expiresAt) || Infinity, Date.now() + (gio.waitMs ?? io.signinTimeoutMs ?? 600_000));
  for (;;) {
    const now = await almIdentity(aka, p.id);
    if (now.linked && (now.linkedAt !== before.linkedAt || now.providerUserId !== before.providerUserId)) {
      if (json(ctx, now)) return 0;
      io.out(linkedLine(ctx, p, now));
      return 0;
    }
    if (Date.now() >= until) { io.err(`${ui.fail(words('alm.identity.timeout', 'cli', vars(p)))}\n`); return 1; }
    await sleep(3000);
  }
}

/** `aka github unlink [--member <email>] [--yes] [--json]`: unlink yours, or (Owner, Admin) remove a member's; asks first. */
async function unlink(ctx: Ctx, p: AlmProviderInfo): Promise<number> {
  const { ui, io } = ctx;
  const member = typeof ctx.flags.member === 'string' ? ctx.flags.member.trim().toLowerCase() : '';
  const question = member ? words('alm.identity.removeConfirm', 'cli', { ...vars(p), member }) : words('alm.identity.unlinkConfirm', 'cli', vars(p));
  if (!ctx.flags.yes) io.out(`  ${ui.grey(question)}\n`);
  if (!(await confirm(ctx, `${words('alm.identity.unlink', 'cli', vars(p))}?`, { no: 'Nothing changed.' }))) return 1;
  const r = await unlinkAlmIdentity(ctx.sdk(), p.id, member ? { member } : {});
  if (json(ctx, r)) return 0;
  if (!r.removed) { io.out(`  ${ui.grey(words('alm.identity.nothing', 'cli', { ...vars(p), member: r.member }))}\n`); return 0; }
  io.out(`  ${ui.ok(member ? words('alm.identity.removed', 'cli', { ...vars(p), member: r.member }) : words('alm.identity.unlinked', 'cli', vars(p)))}\n`);
  return 0;
}
