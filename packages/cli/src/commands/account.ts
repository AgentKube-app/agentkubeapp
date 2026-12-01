// `aka whoami` (§3.4), `aka members` (list, invite, remove, role), `aka groups`, `aka roles`, `aka keys` (§21).
// Organization and members (capability 3): every command calls the one route shape (`/api/org/…`, the same on hosted and
// self-hosted) or the roles table, as the console's Settings › Teams and groups and Project team do. The roles, labels,
// merged assignments and refusals are the server's; nothing about roles is worked out here.
import { accessView, createGroup, deleteGroup, inviteMember, orgGroup, orgGroups, orgMembers, removeMember, rolesTable, setMemberRoles, updateGroup, whoAmI, type OrgMember, type RolesTableView } from '@agentkubeapp/core';
import { client, fields, json, plural, rows, str, when, type Ctx } from './context.js';
import { padEnd } from '../ui/index.js';

export async function whoami(ctx: Ctx): Promise<number> {
  const me = await whoAmI(client(ctx));
  if (json(ctx, me)) return 0;
  const { ui, cfg } = ctx;
  const u = me.user ?? {};
  // the role as the server says it (auth/me `can.labels`, capability 2); an older server's own fields otherwise
  const role = (me.can ? me.can.labels ?? [] : u.labels?.length ? u.labels : me.access?.labels?.length ? me.access.labels : [u.role]).filter(Boolean).join(', ');
  const parts = [str(u.email ?? cfg.email), str(u.org ?? cfg.org), role ? `role ${role}` : '', ctx.base].filter(Boolean);
  ctx.io.out(`  ${parts.join(ui.grey(' · '))}\n`);
  return 0;
}

const MEMBERS_USAGE = 'Usage: aka members [invite <email> --role <role> | remove <email> [--yes] | role <email> <role>[,<role>…]]';
/** A comma-separated list (`--members a,b`, `qa,viewer`), as typed. */
const list = (v: string | undefined) => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
/** "No …" for a person who is neither a member nor invited (exit 1). */
const notListed = (ctx: Ctx, email: string) => new Error(`${email} is not a member or invited.  ${ctx.ui.grey('(aka members)')}`);

export async function members(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, sub, email, ...extra] = ctx.words;
  if (sub === 'invite') {
    const role = ctx.flags.role?.trim();
    if (!email || !role || extra.length) throw ctx.usage('Usage: aka members invite <email> --role <role>');
    await inviteMember(client(ctx), email, role);
    io.out(`  ${ui.ok(`Invited ${email} as ${role}`)}\n`);
    return 0;
  }
  if (sub === 'remove') {
    if (!email || extra.length) throw ctx.usage('Usage: aka members remove <email> [--yes]');
    const c = client(ctx);
    // The console offers Remove on a member and Withdraw on an invitation, with its own question for each.
    const r = await orgMembers(c);
    const who = email.trim().toLowerCase();
    const member = (r.members ?? []).find((m) => m.email.toLowerCase() === who);
    const invite = (r.invites ?? []).find((i) => i.email.toLowerCase() === who);
    if (!member && !invite) throw notListed(ctx, email);
    const target = member?.email ?? invite!.email;
    if (!ctx.flags.yes) {
      const yes = ((await io.ask(`  ${ui.needs(invite && !member ? `Withdraw the invitation for ${target}?` : `Remove ${target} from the organization?`)} ${ui.grey('[y/N]')} `)) ?? '').trim().toLowerCase();
      if (yes !== 'y' && yes !== 'yes') { io.out(`  ${ui.grey('Not removed.')}\n`); return 1; }
    }
    const done = await removeMember(c, target);
    if (json(ctx, done)) return 0;
    io.out(`  ${ui.ok(done.removed === 'invite' ? `Withdrew ${target}` : `Removed ${target}`)}\n`);
    return 0;
  }
  if (sub === 'role') {
    const [roles] = extra;
    if (!email || !roles || extra.length > 1) throw ctx.usage('Usage: aka members role <email> <role>[,<role>…]');
    const done = await setMemberRoles(client(ctx), email, list(roles));
    if (json(ctx, done)) return 0;
    // the labels as the server sends them (a member's; an invitation's answer carries none)
    const now = done.member?.labels ?? done.invite?.labels ?? [];
    io.out(`  ${ui.ok(`Saved the roles of ${email}`)}${now.length ? ` ${ui.grey(`· ${now.join(', ')}`)}` : ''}\n`);
    return 0;
  }
  if (sub) throw ctx.usage(MEMBERS_USAGE);
  const r = await orgMembers(client(ctx));
  if (json(ctx, r)) return 0;
  const people = r.members ?? [];
  const invites = r.invites ?? [];
  if (!people.length && !invites.length) { io.out('  No members yet.\n'); return 0; }
  const label = (m: { role: string; labels?: string[] }) => (m.labels?.length ? m.labels.join(', ') : m.role);
  io.out(rows(ui, [
    ...people.map((m): [string, string] => [m.email, label(m)]),
    ...invites.map((i): [string, string] => [i.email, `${label(i)} ${ui.grey(`· invited${i.at ? ` ${when(i.at)}` : ''}`)}`]),
  ]));
  return 0;
}

const GROUPS_USAGE = 'Usage: aka groups [create <name> --role <role>[,<role>…] [--members <email>,…] | delete <id> [--yes] | add <id> <email> | remove <id> <email>]';

export async function groups(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, sub, ...args] = ctx.words;
  if (sub === 'create') {
    const name = args.join(' ').trim();
    const roles = list(ctx.flags.role);
    if (!name || !roles.length) throw ctx.usage('Usage: aka groups create <name> --role <role>[,<role>…] [--members <email>,…]');
    const done = await createGroup(client(ctx), { name, members: list(ctx.flags.members), roles });
    if (json(ctx, done)) return 0;
    io.out(`  ${ui.ok(`Created ${done.group.name}`)} ${ui.grey(`· ${done.group.id} · ${plural(done.group.members.length, 'member')} · ${(done.group.labels ?? done.group.roles).join(', ')}`)}\n`);
    return 0;
  }
  if (sub === 'delete') {
    const [id, ...extra] = args;
    if (!id || extra.length) throw ctx.usage('Usage: aka groups delete <id> [--yes]');
    const c = client(ctx);
    const { group } = await orgGroup(c, id);
    if (!ctx.flags.yes) {
      const yes = ((await io.ask(`  ${ui.needs(`Delete the group ${group.name}? Its members lose the roles it gives.`)} ${ui.grey('[y/N]')} `)) ?? '').trim().toLowerCase();
      if (yes !== 'y' && yes !== 'yes') { io.out(`  ${ui.grey('Not deleted.')}\n`); return 1; }
    }
    const done = await deleteGroup(c, group.id);
    if (json(ctx, done)) return 0;
    io.out(`  ${ui.ok(`Deleted ${group.name}`)}\n`);
    return 0;
  }
  if (sub === 'add' || sub === 'remove') {
    const [id, email, ...extra] = args;
    if (!id || !email || extra.length) throw ctx.usage(`Usage: aka groups ${sub} <id> <email>`);
    const c = client(ctx);
    const { group } = await orgGroup(c, id);
    const who = email.trim().toLowerCase();
    const has = group.members.some((m) => m.toLowerCase() === who);
    if (sub === 'remove' && !has) throw new Error(`${email} is not in ${group.name}.  ${ui.grey(`(aka groups)`)}`);
    // The console's Edit group: the group's member list, saved whole.
    const next = sub === 'add' ? (has ? group.members : [...group.members, email.trim()]) : group.members.filter((m) => m.toLowerCase() !== who);
    const done = await updateGroup(c, group.id, { members: next });
    if (json(ctx, done)) return 0;
    io.out(`  ${ui.ok(`Saved ${done.group.name}`)} ${ui.grey(`· ${plural(done.group.members.length, 'member')}`)}\n`);
    return 0;
  }
  if (sub) throw ctx.usage(GROUPS_USAGE);
  const r = await orgGroups(client(ctx));
  if (json(ctx, r)) return 0;
  const gs = r.groups ?? [];
  if (!gs.length) { io.out(`  No groups yet. ${ui.grey('Create one with aka groups create <name> --role <role>.')}\n`); return 0; }
  io.out(rows(ui, gs.map((g): [string, string] => [g.name, ui.grey([g.id, g.source && g.source !== 'local' ? g.source : '', plural(g.members.length, 'member'), (g.labels ?? g.roles).join(', ') || 'no roles'].filter(Boolean).join(' · '))])));
  return 0;
}

export async function roles(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, email, ...extra] = ctx.words;
  if (extra.length) throw ctx.usage('Usage: aka roles [<email>]');
  if (email) {
    // One person's assignments, as the server merges them (Project team and Role assignments).
    const r = await orgMembers(client(ctx));
    const who = email.trim().toLowerCase();
    const m: OrgMember | undefined = (r.members ?? []).find((x) => x.email.toLowerCase() === who);
    const inv = (r.invites ?? []).find((x) => x.email.toLowerCase() === who);
    if (!m && !inv) throw notListed(ctx, email);
    if (json(ctx, m ?? inv)) return 0;
    const project = r.project ?? 'default';
    if (!m) { io.out(fields(ui, [['Invited', (inv!.labels ?? inv!.roles ?? [inv!.role]).join(', ')]])); return 0; }
    const projectLabels = r.assignments?.find((a) => a.type === 'person' && a.id === m.email)?.projectLabels ?? [];
    io.out(fields(ui, [
      ['Organization', (m.labels ?? []).join(', ') || '—'],
      [`Project ${project}`, projectLabels.join(', ') || '—'],
      ['Through groups', (m.viaGroups ?? []).map((v) => `${v.labels.join(', ')} from ${v.group}`).join('; ') || '—'],
      [`In ${project}`, (m.directLabels ?? []).join(', ') || '—'],
    ]));
    return 0;
  }
  const t = await rolesTable(client(ctx));
  if (json(ctx, t)) return 0;
  io.out(matrixText(ui, t));
  return 0;
}

/** The Roles and permissions matrix: one row per role, one column per section (r read, w write, d delete). `aka roles`
 *  draws the roles table, `aka policy` the signed policy's matrix (the same shape). */
export function matrixText(ui: Ctx['ui'], t: RolesTableView): string {
  const w = Math.max(...t.roles.map((x) => [...x.label].length)) + 2;
  const head = t.sections.map((s) => s.slice(0, 3).padEnd(4)).join('');
  let out = `  ${padEnd(ui.grey('Role'), w)}${ui.grey(head.trimEnd())}\n`;
  for (const r of t.roles) out += `  ${padEnd(ui.white(r.label), w)}${r.cells.map((c) => padEnd(c === '---' ? ui.grey(c) : c, 4)).join('').trimEnd()}\n`;
  out += `  ${ui.grey(`Columns: ${t.sections.join(' · ')}. r read, w write, d delete.`)}\n`;
  return out;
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
