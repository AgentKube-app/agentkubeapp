// `aka whoami` (§3.4), `aka members` (list, invite, remove, role), `aka groups`, `aka roles`, `aka keys` (§21).
// Organization and members (capability 3): every command calls the one route shape (`/api/org/…`, the same on hosted and
// self-hosted) or the roles table, as the console's Settings › Teams and groups and Project team do. The roles, labels,
// merged assignments and refusals are the server's; nothing about roles is worked out here.
import { accessView, createGroup, deleteGroup, inviteMember, orgGroup, orgGroups, orgMembers, removeMember, rolesTable, setMemberRoles, updateGroup, whoAmI, type OrgMember, type RolesTableView } from '@agentkubeapp/core';
import {
  ApiError, accessKeysView, addAccessOrigin, createAccessKey, removeAccessOrigin, revokeAccessKey, setEnforceOrigins, isKeyScope, isEmptyOrigin, KEY_SCOPE_LABELS,
  NO_ORG_FOR_KEY, KEY_CREATED, NEW_KEY_TITLE, NEW_KEY_NOTE, revokeKeyQuestion, revokedKeyText, addedOriginText, removedOriginText, ORIGIN_USED_BY, NO_ORIGINS_YET,
  ENFORCE_OFF_WARNING, ENFORCE_OFF_EXPOSES, enforceStatusText, type KeysAllowed,
} from '@agentkubeapp/core';
import { client, fields, json, noAgent, plural, rows, str, when, type Ctx } from './context.js';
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
  const sub = ctx.words[1];
  if (sub === 'create') return await keysCreate(ctx);
  if (sub === 'revoke') return await keysRevoke(ctx);
  if (sub === 'origins') return await keysOrigins(ctx);
  if (ctx.words.length > 1) throw ctx.usage('Usage: aka keys');
  const r = await readAccess(() => accessView(client(ctx)));
  const list = (r.keys ?? []).map((k) => ({ ...k, key: masked(str(k.key)) }));
  if (json(ctx, { keys: list })) return 0;
  // capability 22: the console's tab is "API keys"
  if (!list.length) { ctx.io.out(`  No API keys. ${ctx.ui.grey('Create one in Settings › API keys.')}\n`); return 0; }
  const { ui } = ctx;
  ctx.io.out(rows(ui, list.map((k): [string, string] => {
    const meta = [scopeWords(k.scopes), (k.agents ?? []).join(', ') || 'all agents', k.created ? `created ${when(k.created)}` : '', k.key].filter(Boolean);
    return [str(k.label) || k.key, ui.grey(meta.join(' · '))];
  })));
  return 0;
}

// ---- capability 22: the console's Settings › API keys and Domain restrictions controls, on the same routes ----
// Who may use a control is the server's (`GET /api/access?view=1` says it with the console's faded title); a person who may
// not is refused with it before anything is asked or sent. The rules and words are spec's (access-keys.ts), as the console's.
// A new key's value is printed once, as the console shows it once; no other command prints a value.
const CREATE_USAGE = 'Usage: aka keys create [--label <label>] [--scope widget,mcp,api] [--agent <agent>,…] [--json]';
const REVOKE_USAGE = 'Usage: aka keys revoke <label> [--yes]';
const ORIGINS_USAGE = 'Usage: aka keys origins [add <origin> | remove <origin> | enforce on|off [--yes]] [--json]';

/** A read the person may not make: the server's labelled refusal as it is ("API keys · needs read on Settings (you are
 *  Viewer)"), as `aka models` prints its page's (exit 1). */
async function readAccess<T>(f: () => Promise<T>): Promise<T> {
  try { return await f(); } catch (e) {
    if (e instanceof ApiError && e.status === 403) throw new Error(e.message);
    throw e;
  }
}
const keysView = (c: Parameters<typeof accessKeysView>[0]) => readAccess(() => accessKeysView(c));
/** The scopes as the console's pills word them (widget, MCP, API). */
const scopeWords = (scopes: readonly string[] | undefined) => (scopes ?? []).map((s) => (isKeyScope(s) ? KEY_SCOPE_LABELS[s] : s)).join(', ');

/** Who may not use a control: the console's faded title, nothing asked or sent. */
function keysRefused(ctx: Ctx, may: KeysAllowed | undefined): boolean {
  if (!may || may.allowed) return false;
  ctx.io.err(`${ctx.ui.fail(may.title)}\n`);
  return true;
}
/** A refused or failed write: the server's text (exit 1). */
function keysFailed(ctx: Ctx, e: unknown): number {
  if (!(e instanceof ApiError) || e.status === 401) throw e;
  ctx.io.err(`${ctx.ui.fail(e.message)}\n`);
  return 1;
}
/** y/N; true for y. */
async function yes(ctx: Ctx, question: string): Promise<boolean> {
  const a = ((await ctx.io.ask(`  ${ctx.ui.needs(question)} ${ctx.ui.grey('[y/N]')} `)) ?? '').trim().toLowerCase();
  return a === 'y' || a === 'yes';
}

/** Create key: the form's Label, Scopes (widget unless named) and Agents (none = all); the value is printed once. */
async function keysCreate(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  if (ctx.words.length > 2) throw ctx.usage(CREATE_USAGE);
  const scopes = ctx.flags.scope !== undefined ? list(ctx.flags.scope) : ['widget'];
  const bad = scopes.find((s) => !isKeyScope(s));
  if (bad || !scopes.length) throw ctx.usage(`A scope is widget, mcp or api${bad ? ` (not "${bad}")` : ''}. ${CREATE_USAGE}`);
  const agents = list(ctx.flags.agent);
  const c = client(ctx);
  const v = await keysView(c);
  if (keysRefused(ctx, v.can?.create)) return 1;
  // the console's Create stays faded with this line until the organization is set
  if (!v.org) { io.err(`${ui.fail(NO_ORG_FOR_KEY)}\n`); return 1; }
  // the form offers the organization's agents only
  if (agents.length) {
    const names = (await ctx.sdk().agents()).map((a) => String(a.name));
    const unknown = agents.find((a) => !names.includes(a));
    if (unknown) throw noAgent(ctx, unknown, names);
  }
  let r;
  try { r = await createAccessKey(c, { label: (ctx.flags.label ?? '').trim(), scopes, agents }); } catch (e) { return keysFailed(ctx, e); }
  if (json(ctx, { key: r.key })) return 0;
  io.out(`  ${ui.white(NEW_KEY_TITLE)}\n  ${str(r.key.key)}\n  ${ui.grey(NEW_KEY_NOTE)}\n  ${ui.ok(KEY_CREATED)} ${ui.grey(`· ${str(r.key.label)} · ${scopeWords(r.key.scopes)} · ${(r.key.agents ?? []).join(', ') || 'all agents'}`)}\n`);
  return 0;
}

/** Revoke: a key by its label (the console's row), the console's confirm as y/N, the same route (by the key's value). */
async function keysRevoke(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, , label, ...extra] = ctx.words;
  if (!label || extra.length) throw ctx.usage(REVOKE_USAGE);
  const c = client(ctx);
  const v = await keysView(c);
  if (keysRefused(ctx, v.can?.revoke)) return 1;
  const found = (v.keys ?? []).filter((k) => str(k.label) === label);
  // not found exits 1, as an unknown origin on remove and the other CLI removes
  if (!found.length) { io.err(`${ui.fail(`No key labelled "${label}".`)} ${ui.grey('(aka keys)')}\n`); return 1; }
  if (found.length > 1) { io.err(`${ui.fail(`${found.length} keys are labelled "${label}"; revoke the one you mean in Settings › API keys.`)}\n`); return 1; }
  if (!ctx.flags.yes) {
    io.out(`  ${revokeKeyQuestion(label)}\n`);
    if (!(await yes(ctx, 'Revoke?'))) { io.out(`  ${ui.grey('Not revoked.')}\n`); return 1; }
  }
  try { await revokeAccessKey(c, str(found[0].key)); } catch (e) { return keysFailed(ctx, e); }
  if (json(ctx, { revoked: label })) return 0;
  io.out(`  ${ui.ok(revokedKeyText(label))}\n`);
  return 0;
}

/** Domain restrictions: the list (Origin / Used by / Added, as the console draws them), Add origin, an origin's Remove
 *  origin, and the Disable domain restrictions switch (turning it off asks first and says what it exposes). */
async function keysOrigins(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, , op, arg, ...extra] = ctx.words;
  const c = client(ctx);
  if (!op) {
    const v = await keysView(c);
    if (json(ctx, { allowed_origins: v.allowed_origins, enforce_origins: v.enforce_origins !== false, ...(v.origins_added ? { origins_added: v.origins_added } : {}) })) return 0;
    const origins = v.allowed_origins ?? [];
    if (!origins.length) io.out(`  ${ui.grey(NO_ORIGINS_YET)}\n`);
    // the console draws "—" in Added (its date is a step 2 item); the CLI shows the same
    else io.out(rows(ui, origins.map((o): [string, string] => [o, ui.grey(`${ORIGIN_USED_BY} · added —`)])));
    const on = v.enforce_origins !== false;
    io.out(`\n${fields(ui, [['Domain restrictions', on ? ui.green('on') : ui.amber('off')]])}`);
    if (!on) io.out(`  ${ui.needs(ENFORCE_OFF_WARNING)}\n`);
    io.out(`\n  ${ui.grey('Add one: aka keys origins add <origin>')}\n`);
    return 0;
  }
  if (op === 'add' || op === 'remove') {
    if (!arg || extra.length) throw ctx.usage(`Usage: aka keys origins ${op} <origin>`);
    if (op === 'add' && isEmptyOrigin(arg)) throw ctx.usage('Usage: aka keys origins add <origin>');
    const v = await keysView(c);
    if (keysRefused(ctx, op === 'add' ? v.can?.addOrigin : v.can?.removeOrigin)) return 1;
    let r;
    try { r = op === 'add' ? await addAccessOrigin(c, arg) : await removeAccessOrigin(c, arg); } catch (e) { return keysFailed(ctx, e); }
    if (json(ctx, { origin: r.origin, allowed_origins: r.allowed_origins })) return 0;
    io.out(`  ${ui.ok(op === 'add' ? addedOriginText(r.origin) : removedOriginText(r.origin))}\n`);
    return 0;
  }
  if (op === 'enforce') {
    if ((arg !== 'on' && arg !== 'off') || extra.length) throw ctx.usage('Usage: aka keys origins enforce on|off [--yes]');
    const v = await keysView(c);
    if (keysRefused(ctx, v.can?.enforce)) return 1;
    const on = arg === 'on';
    if (on === (v.enforce_origins !== false)) { io.out(`  ${ui.grey(`Domain restrictions are already ${arg}.`)}\n`); return 0; }
    if (!on && !ctx.flags.yes) {
      io.out(`  ${ui.needs(ENFORCE_OFF_EXPOSES)}\n`);
      if (!(await yes(ctx, 'Disable domain restrictions?'))) { io.out(`  ${ui.grey('Not changed.')}\n`); return 1; }
    }
    let r;
    try { r = await setEnforceOrigins(c, on); } catch (e) { return keysFailed(ctx, e); }
    if (json(ctx, { enforce_origins: r.enforce_origins !== false })) return 0;
    io.out(`  ${ui.ok(enforceStatusText(on))}\n`);
    return 0;
  }
  throw ctx.usage(ORIGINS_USAGE);
}
