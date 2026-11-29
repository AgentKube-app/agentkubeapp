// `aka whoami` (§3.4), `aka members`, `aka members invite`, `aka keys` (§21).
import { accessView, inviteMember, orgMembers, whoAmI } from '@agentkubeapp/core';
import { client, json, rows, str, when, type Ctx } from './context.js';

export async function whoami(ctx: Ctx): Promise<number> {
  const me = await whoAmI(client(ctx));
  if (json(ctx, me)) return 0;
  const { ui, cfg } = ctx;
  const u = me.user ?? {};
  const role = (u.labels?.length ? u.labels : me.access?.labels?.length ? me.access.labels : [u.role]).filter(Boolean).join(', ');
  const parts = [str(u.email ?? cfg.email), str(u.org ?? cfg.org), role ? `role ${role}` : '', ctx.base].filter(Boolean);
  ctx.io.out(`  ${parts.join(ui.grey(' · '))}\n`);
  return 0;
}

export async function members(ctx: Ctx): Promise<number> {
  const { ui } = ctx;
  const [, sub, email] = ctx.words;
  if (sub === 'invite') {
    const role = ctx.flags.role?.trim();
    if (!email || !role || ctx.words.length > 3) throw ctx.usage('Usage: aka members invite <email> --role <role>');
    await inviteMember(client(ctx), email, role);
    ctx.io.out(`  ${ui.ok(`Invited ${email} as ${role}`)}\n`);
    return 0;
  }
  if (sub) throw ctx.usage('Usage: aka members [invite <email> --role <role>]');
  const r = await orgMembers(client(ctx));
  if (json(ctx, r)) return 0;
  const list = r.members ?? [];
  const invites = r.invites ?? [];
  if (!list.length && !invites.length) { ctx.io.out('  No members yet.\n'); return 0; }
  const label = (m: { role: string; labels?: string[] }) => (m.labels?.length ? m.labels.join(', ') : m.role);
  ctx.io.out(rows(ui, [
    ...list.map((m): [string, string] => [m.email, label(m)]),
    ...invites.map((i): [string, string] => [i.email, `${label(i)} ${ui.grey(`· invited${i.at ? ` ${when(i.at)}` : ''}`)}`]),
  ]));
  return 0;
}

/** A key's secret is never printed: its first characters only. */
const masked = (key: string) => (key.length > 8 ? `${key.slice(0, 6)}…` : '…');

export async function keys(ctx: Ctx): Promise<number> {
  if (ctx.words.length > 1) throw ctx.usage('Usage: aka keys');
  const r = await accessView(client(ctx));
  const list = (r.keys ?? []).map((k) => ({ ...k, key: masked(str(k.key)) }));
  if (json(ctx, { keys: list })) return 0;
  if (!list.length) { ctx.io.out(`  No API keys. ${ctx.ui.grey('Create one in Settings › Access.')}\n`); return 0; }
  const { ui } = ctx;
  ctx.io.out(rows(ui, list.map((k): [string, string] => {
    const meta = [(k.scopes ?? []).join(', '), (k.agents ?? []).join(', ') || 'all agents', k.created ? `created ${when(k.created)}` : '', k.key].filter(Boolean);
    return [str(k.label) || k.key, ui.grey(meta.join(' · '))];
  })));
  return 0;
}
