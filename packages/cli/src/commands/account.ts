// `aka whoami` (§3.4), `aka members` (list, invite, remove, role), `aka groups`, `aka roles`, `aka keys` (§21).
// Organization and members (capability 3): every command calls the one route shape (`/api/org/…`, the same on hosted and
// self-hosted) or the roles table, as the console's Settings › Teams and groups and Project team do. The roles, labels,
// merged assignments and refusals are the server's; nothing about roles is worked out here.
import { table } from '../ui/layout.js';
import { INVITE_LIST_HELP, inviteMembers, parseInviteList } from '@agentkubeapp/core';
import { accessView, createGroup, deleteGroup, inviteMember, orgGroup, orgGroups, orgMembers, removeMember, rolesTable, setMemberRoles, updateGroup, whoAmI, type OrgMember, type RolesTableView } from '@agentkubeapp/core';
import { linkGroup, syncGroups } from '@agentkubeapp/core';
import {
  ApiError, accessKeysView, addAccessOrigin, createAccessKey, removeAccessOrigin, revokeAccessKey, setEnforceOrigins, isKeyScope, isEmptyOrigin, KEY_SCOPE_LABELS, KEY_SCOPES_TEXT, ALL_SCOPES_WARNING, expandKeyScopes, fullKeyDays, fullKeyExpiry, fullKeyWarning,
  NO_ORG_FOR_KEY, KEY_CREATED, NEW_KEY_TITLE, NEW_KEY_NOTE, revokeKeyQuestion, revokedKeyText, addedOriginText, removedOriginText, ORIGIN_USED_BY, NO_ORIGINS_YET,
  ENFORCE_OFF_WARNING, ENFORCE_OFF_EXPOSES, enforceStatusText, type KeysAllowed,
  createWidgetToken, widgetTokenEmail, widgetTokenMinutes,
  setEmbedBuilder, embedStatusText, EMBED_NO_ORIGINS,
  rotateEmbedKey, builderEmbedSnippet, BUILDER_PK_NOTE, EMBED_ON_EXPOSES_PK, EMBED_ROTATE_QUESTION, EMBED_ROTATED, EMBED_ROTATE_OWNER_ONLY, EMBED_NO_KEY, TOKEN_AUDIENCES, TOKEN_AUDIENCE_ERROR,
  setKeyBuilderSignin, keyBuilderSigninText, words,
} from '@agentkubeapp/core';
import { client, confirm, failed, fields, json, noAgent, plural, readLocal, rows, str, when, type Ctx } from './context.js';
import { padEnd } from '../ui/index.js';
import { usageOf } from '../commands.js'; // R6: `aka groups role`'s usage from its entry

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

const MEMBERS_USAGE = 'Usage: aka members [invite <email> --role <role> | invite --file <list.csv> [--role <default>] | remove <email> [--yes] | role <email> <role>[,<role>…]]';
/** Whether the invitation email went (an older server does not say). */
const emailNote = (ui: Ctx['ui'], emailed: boolean | undefined) => (emailed === undefined ? '' : ui.grey(` · ${words(emailed ? 'members.invitationEmailed' : 'members.noEmailSent', 'cli')}`));
const INVITE_FILE_USAGE = 'Usage: aka members invite --file <list.csv> [--role <default role>]';
/** A comma-separated list (`--members a,b`, `qa,viewer`), as typed. */
const list = (v: string | undefined) => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
/** R6: `--env <env>,…` as a grant's environment scope (`all`: every environment, an empty scope); absent: none sent. */
export function envScope(ctx: Ctx): { environments?: string[] } {
  const v = ctx.flags.env;
  if (v === undefined) return {};
  if (v.trim().toLowerCase() === 'all') return { environments: [] };
  const envs = list(v);
  if (!envs.length) throw ctx.usage(words('grants.envBad', 'cli', { known: '<env>,… or all' }));
  return { environments: envs };
}
/** " · prod, staging" for a scoped grant ('' for all environments). */
export const envLine = (g: Record<string, unknown>) => (Array.isArray(g.environments) && g.environments.length ? ` · ${g.environments.join(', ')}` : '');
/** "No …" for a person who is neither a member nor invited (exit 1). */
const notListed = (ctx: Ctx, email: string) => new Error(`${email} is not a member or invited.  ${ctx.ui.grey('(aka members)')}`);

export async function members(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, sub, email, ...extra] = ctx.words;
  if (sub === 'invite' && ctx.flags.file !== undefined) {
    // a list (CSV, or cells pasted from Excel into a text file); --role is the default for a line without one
    if (email || extra.length) throw ctx.usage(INVITE_FILE_USAGE);
    let text: string;
    text = readLocal(ctx, ctx.flags.file);
    const list = parseInviteList(text, ctx.flags.role);
    for (const p of list.problems) io.err(`  ${ui.fail(`Line ${p.line}: ${p.message}`)}\n`);
    if (!list.rows.length) { io.err(`  ${ui.fail('Nobody to invite.')} ${ui.grey(INVITE_LIST_HELP)}\n`); return 1; }
    const done = await inviteMembers(client(ctx), list.rows);
    for (const d of done) io.out(d.ok ? `  ${ui.ok(words('members.invitedAs', 'cli', { email: d.email, role: d.role }))}${emailNote(ui, d.emailed)}\n` : `  ${ui.fail(`${d.email}: ${d.error}`)}\n`);
    const failed = done.filter((d) => !d.ok).length + list.problems.length;
    io.out(`  ${ui.grey(`${done.filter((d) => d.ok).length} invited${failed ? `, ${failed} not` : ''}`)}\n`);
    return failed ? 1 : 0;
  }
  if (sub === 'invite') {
    const role = ctx.flags.role?.trim();
    if (!email || !role || extra.length) throw ctx.usage('Usage: aka members invite <email> --role <role>');
    const a = await inviteMember(client(ctx), email, role);
    io.out(`  ${ui.ok(words('members.invitedAs', 'cli', { email, role }))}${emailNote(ui, a?.emailed)}\n`);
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
    if (!(await confirm(ctx, words(invite && !member ? 'members.withdrawQuestion' : 'members.removeQuestion', 'cli', { who: target }), { no: 'Not removed.' }))) return 1;
    const done = await removeMember(c, target);
    if (json(ctx, done)) return 0;
    io.out(`  ${ui.ok(words(done.removed === 'invite' ? 'members.withdrew' : 'members.removed', 'cli', { who: target }))}\n`);
    return 0;
  }
  if (sub === 'role') {
    const [roles] = extra;
    if (!email || !roles || extra.length > 1) throw ctx.usage('Usage: aka members role <email> <role>[,<role>…] [--env <env>,…|all]');
    const done = await setMemberRoles(client(ctx), email, list(roles), envScope(ctx));
    if (json(ctx, done)) return 0;
    // the labels as the server sends them (a member's; an invitation's answer carries none)
    const now = done.member?.labels ?? done.invite?.labels ?? [];
    io.out(`  ${ui.ok(words('members.rolesSaved', 'cli', { who: email }))}${now.length ? ` ${ui.grey(`· ${now.join(', ')}`)}` : ''}\n`);
    return 0;
  }
  if (sub) throw ctx.usage(MEMBERS_USAGE);
  const r = await orgMembers(client(ctx));
  if (json(ctx, r)) return 0;
  const people = r.members ?? [];
  const invites = r.invites ?? [];
  if (!people.length && !invites.length) { io.out(`  ${words('members.none', 'cli')}\n`); return 0; }
  // R6: a grant scoped to environments shows them after its roles (none shown: every environment)
  const label = (m: { role: string; labels?: string[] }) => `${m.labels?.length ? m.labels.join(', ') : m.role}${envLine(m)}`;
  io.out(`${table(ui, [{ head: 'PERSON', style: ui.white }, { head: 'ROLES' }, { head: 'STATUS', style: ui.grey }], [
    ...people.map((m) => [m.email, label(m), 'member']),
    ...invites.map((i) => [i.email, label(i), `${words('members.inviteStatus', 'cli')}${i.at ? ` ${when(i.at)}` : ''}`]),
  ]).join('\n')}\n`);
  return 0;
}

const GROUPS_USAGE = 'Usage: aka groups [create <name> [--role <role>[,<role>…]] [--members <email>,… | --members-from entra:<id>] [--env <env>,…|all] | link <id> entra:<id>|off | sync [<id>] | delete <id> [--yes] | add <id> <email> | remove <id> <email> | role <id> <role>[,<role>…] [--env <env>,…|all]]';
const CREATE_GROUP_USAGE = 'Usage: aka groups create <name> [--role <role>[,<role>…]] [--members <email>,… | --members-from entra:<id>] [--env <env>,…|all] (--role is needed unless --members-from)';
/** TP15: one linked group's sync line, in the contract's words (groups.synced), or its error. */
const syncLine = (ui: Ctx['ui'], s: { name?: string; id?: string; added?: string[]; removed?: string[]; error?: string }) =>
  s.error ? `  ${ui.fail(`${s.name ?? s.id ?? ''}: ${s.error}`)}` : `  ${ui.ok(words('groups.synced', 'cli', { name: s.name ?? s.id ?? '', added: String(s.added?.length ?? 0), removed: String(s.removed?.length ?? 0) }))}`;

export async function groups(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, sub, ...args] = ctx.words;
  if (sub === 'create') {
    const name = args.join(' ').trim();
    const roles = list(ctx.flags.role);
    const from = ctx.flags['members-from']?.trim();
    // TP15: a group linked to a directory group takes its members from there (roles optional: project roles only)
    if (!name || (!from && !roles.length) || (from && ctx.flags.members !== undefined)) throw ctx.usage(CREATE_GROUP_USAGE);
    const done = await createGroup(client(ctx), { name, ...(from ? { membersFrom: from } : { members: list(ctx.flags.members) }), roles, ...envScope(ctx) });
    if (json(ctx, done)) return 0;
    const g = done.group;
    io.out(`  ${ui.ok(words('groups.created', 'cli', { name: g.name }))} ${ui.grey(`· ${g.id}${g.membersFrom ? ` · ${String(g.membersFrom)}` : ''} · ${plural(g.members.length, 'member')} · ${(g.labels ?? g.roles).join(', ') || words('groups.noRoles', 'cli')}`)}\n`);
    if (done.sync) io.out(`${syncLine(ui, done.sync)}\n`);
    return 0;
  }
  if (sub === 'link') {
    const [id, ref, ...extra] = args;
    if (!id || !ref || extra.length) throw ctx.usage('Usage: aka groups link <id> entra:<id>|off');
    const done = await linkGroup(client(ctx), id, ref === 'off' ? null : ref);
    if (json(ctx, done)) return 0;
    const g = done.group;
    io.out(`  ${ui.ok(words('groups.saved', 'cli', { name: g.name }))} ${ui.grey(`· ${g.membersFrom ? String(g.membersFrom) : words('groups.membersFrom.typed', 'cli')} · ${plural(g.members.length, 'member')}`)}\n`);
    if (done.sync) io.out(`${syncLine(ui, done.sync)}\n`);
    return 0;
  }
  if (sub === 'sync') {
    const [id, ...extra] = args;
    if (extra.length) throw ctx.usage('Usage: aka groups sync [<id>]');
    const done = await syncGroups(client(ctx), id);
    if (json(ctx, done)) return 0;
    if (!done.groups.length) { io.out(`  No group is linked to a directory group. ${ui.grey('Link one: aka groups link <id> entra:<group id>')}\n`); return 0; }
    for (const s of done.groups) io.out(`${syncLine(ui, s)}\n`);
    return done.groups.some((s) => s.error) ? 1 : 0;
  }
  if (sub === 'delete') {
    const [id, ...extra] = args;
    if (!id || extra.length) throw ctx.usage('Usage: aka groups delete <id> [--yes]');
    const c = client(ctx);
    const { group } = await orgGroup(c, id);
    if (!(await confirm(ctx, words('groups.deleteQuestion', 'cli', { name: group.name }), { no: 'Not deleted.' }))) return 1;
    const done = await deleteGroup(c, group.id);
    if (json(ctx, done)) return 0;
    io.out(`  ${ui.ok(words('groups.deleted', 'cli', { name: group.name }))}\n`);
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
    io.out(`  ${ui.ok(words('groups.saved', 'cli', { name: done.group.name }))} ${ui.grey(`· ${plural(done.group.members.length, 'member')}`)}\n`);
    return 0;
  }
  // R6: a group's roles, scoped to environments (`--env`; absent: as they are, `all`: every environment)
  if (sub === 'role') {
    const [id, roles, ...extra] = args;
    if (!id || !roles || extra.length) throw ctx.usage(usageOf('groups role'));
    const done = await updateGroup(client(ctx), id, { roles: list(roles), ...envScope(ctx) });
    if (json(ctx, done)) return 0;
    io.out(`  ${ui.ok(words('groups.saved', 'cli', { name: done.group.name }))} ${ui.grey(`· ${(done.group.labels ?? done.group.roles).join(', ')}${envLine(done.group)}`)}\n`);
    return 0;
  }
  if (sub) throw ctx.usage(GROUPS_USAGE);
  const r = await orgGroups(client(ctx));
  if (json(ctx, r)) return 0;
  const gs = r.groups ?? [];
  if (!gs.length) { io.out(`  ${words('groups.none', 'cli')} ${ui.grey('Create one with aka groups create <name> --role <role>.')}\n`); return 0; }
  io.out(`${table(ui, [{ head: 'GROUP', style: ui.white }, { head: 'ID', style: ui.grey }, { head: 'MEMBERS', style: ui.grey }, { head: words('groups.rolesColumn', 'cli') }],
    gs.map((g) => [g.name, [g.id, g.membersFrom ? String(g.membersFrom) : g.source && g.source !== 'local' ? g.source : ''].filter(Boolean).join(' · '), String(g.members.length), `${(g.labels ?? g.roles).join(', ') || words('groups.noRoles', 'cli')}${envLine(g)}`])).join('\n')}\n`);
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
      [words('members.throughGroups', 'cli'), (m.viaGroups ?? []).map((v) => `${v.labels.join(', ')} from ${v.group}`).join('; ') || '—'],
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
  out += `  ${ui.grey(`Columns: ${t.sections.join(' · ')}. ${words('roles.legend', 'cli')}.`)}\n`;
  return out;
}

/** S2-63: a key as the list prints it: the server's masked form (`ak_…abcd`) and its id, never a value (not even a widget
 *  key's, which only the console's Go live snippet shows). */
const listed = (k: { id?: unknown; masked?: unknown; label?: unknown; scopes?: string[]; agents?: string[]; created?: unknown; builder_signin?: unknown }) =>
  ({ id: str(k.id), masked: str(k.masked) || 'ak_…', label: str(k.label), scopes: k.scopes ?? [], agents: k.agents ?? [], ...(k.created ? { created: str(k.created) } : {}),
    // N1: the key may sign people in to the builder
    ...(k.builder_signin === true ? { builder_signin: true } : {}) });
/** A date as the console's Settings draws it ("Dec 1"; a date-only value is read in UTC). */
const day = (iso: string | undefined) => { const t = iso ? Date.parse(iso) : NaN; return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '—'; };

export async function keys(ctx: Ctx): Promise<number> {
  const sub = ctx.words[1];
  if (sub === 'create') return await keysCreate(ctx);
  if (sub === 'revoke') return await keysRevoke(ctx);
  if (sub === 'origins') return await keysOrigins(ctx);
  if (sub === 'token') return await keysToken(ctx);
  if (sub === 'embed') return await keysEmbed(ctx);
  if (sub === 'builder-signin') return await keysBuilderSignin(ctx);
  if (ctx.words.length > 1) throw ctx.usage('Usage: aka keys');
  const r = await readAccess(() => accessView(client(ctx)));
  const list = (r.keys ?? []).map(listed);
  if (json(ctx, { keys: list })) return 0;
  // capability 22: the console's tab is "API keys"
  if (!list.length) { ctx.io.out(`  ${words('keys.none', 'cli')} ${ctx.ui.grey(words('keys.noneHint', 'cli'))}\n`); return 0; }
  const { ui } = ctx;
  ctx.io.out(`${table(ui, [{ head: words('keys.col.label', 'cli'), style: ui.white }, { head: words('keys.col.scopes', 'cli') }, { head: 'VALUE', style: ui.grey }, { head: words('keys.col.created', 'cli'), style: ui.grey }, { head: words('keys.col.agents', 'cli') }],
    list.map((k) => [k.label || k.id, scopeWords(k.scopes), k.masked ?? '', k.created ? day(k.created) : '', [k.agents.join(', ') || words('keys.allAgents', 'cli'), k.id, ...(k.builder_signin ? [words('keys.col.builderSignin', 'cli')] : [])].join(' · ')])).join('\n')}\n`);
  return 0;
}

// ---- capability 22: the console's Settings › API keys and Domain restrictions controls, on the same routes ----
// Who may use a control is the server's (`GET /api/access?view=1` says it with the console's faded title); a person who may
// not is refused with it before anything is asked or sent. The rules and words are spec's (access-keys.ts), as the console's.
// A new key's value is printed once, as the console shows it once; no other command prints a value.
const CREATE_USAGE = 'Usage: aka keys create [--label <label>] [--scope widget,mcp,api,builder|all|full] [--expires <days>] [--agent <agent>,…] [--team <team>,…] [--yes] [--json]';
const REVOKE_USAGE = 'Usage: aka keys revoke <label>|<id> [--yes]';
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

/** Create key: the form's Label, Scopes (widget unless named) and Agents (none = all); the value is printed once. */
async function keysCreate(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  if (ctx.words.length > 2) throw ctx.usage(CREATE_USAGE);
  const typed = ctx.flags.scope !== undefined ? list(ctx.flags.scope) : ['widget'];
  // `all`: the four everyday scopes (a convenience, not a new power)
  const scopes = expandKeyScopes(typed);
  const bad = scopes.find((s) => !isKeyScope(s));
  if (bad || !scopes.length) throw ctx.usage(`A scope is ${KEY_SCOPES_TEXT}${bad ? ` (not "${bad}")` : ''}. ${CREATE_USAGE}`);
  const agents = list(ctx.flags.agent);
  // G3: an api key's teams (the team members endpoint); the server checks the ids
  const teams = list(ctx.flags.team);
  if (teams.length && !scopes.includes('api')) throw ctx.usage(`--team is for an api key (--scope api). ${CREATE_USAGE}`);
  // full access: alone, for every agent, always expiring (90 days unless --expires)
  const full = scopes.includes('full');
  if (!full && ctx.flags.expires !== undefined) throw ctx.usage(`--expires is for a full-access key (--scope full). ${CREATE_USAGE}`);
  const days = full ? fullKeyDays(ctx.flags.expires) : null;
  if (days && days.days === null) throw ctx.usage(`${days.error} ${CREATE_USAGE}`);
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
  // the console's warnings, asked as y/N (--yes accepts): all scopes (amber), full access (red, with its expiry)
  const warning = full && days?.days ? fullKeyWarning(fullKeyExpiry(days.days)) : typed.includes('all') ? ALL_SCOPES_WARNING : null;
  if (warning && !ctx.flags.yes) {
    io.out(`  ${full ? ui.red(warning) : ui.amber(warning)}\n`);
    if (!(await confirm(ctx, 'Create this key?', { no: 'Not created.' }))) return 1;
  }
  let r;
  try { r = await createAccessKey(c, { label: (ctx.flags.label ?? '').trim(), scopes, agents, ...(teams.length ? { teams } : {}), ...(full && days?.days ? { expires_days: days.days } : {}) }); } catch (e) { return failed(ctx, e); }
  // S2-63: every key made, its value printed this once (two when a widget scope and a secret one were asked for)
  const made = r.new_keys?.length ? r.new_keys : [r.key];
  if (json(ctx, { key: r.key, new_keys: made })) return 0;
  io.out(`  ${ui.white(NEW_KEY_TITLE)}\n`);
  for (const k of made) io.out(`  ${made.length > 1 ? `${ui.grey(`${scopeWords(k.scopes)}:`)} ` : ''}${str(k.key)}\n`);
  io.out(`  ${ui.grey(NEW_KEY_NOTE)}\n`);
  for (const k of made) io.out(`  ${ui.ok(KEY_CREATED)} ${ui.grey(`· ${str(k.label)} · ${scopeWords(k.scopes)} · ${(k.agents ?? []).join(', ') || words('keys.allAgents', 'cli')} · ${str(k.id)}${(k as { expires?: unknown }).expires ? ` · expires ${str((k as { expires?: unknown }).expires)}` : ''}`)}\n`);
  return 0;
}

/** Revoke: a key by its label (the console's row) or, S2-63/S2-68, by its id (`aka keys` lists it), the console's confirm as
 *  y/N, the same route (by the key's id, never its value). */
async function keysRevoke(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, , which, ...extra] = ctx.words;
  if (!which || extra.length) throw ctx.usage(REVOKE_USAGE);
  const c = client(ctx);
  const v = await keysView(c);
  if (keysRefused(ctx, v.can?.revoke)) return 1;
  const byId = (v.keys ?? []).filter((k) => str(k.id) === which);
  const found = byId.length ? byId : (v.keys ?? []).filter((k) => str(k.label) === which);
  // not found exits 1, as an unknown origin on remove and the other CLI removes
  if (!found.length) { io.err(`${ui.fail(`No key labelled "${which}".`)} ${ui.grey('(aka keys)')}\n`); return 1; }
  if (found.length > 1) { io.err(`${ui.fail(`${found.length} keys are labelled "${which}"; name the one you mean by its id: ${found.map((k) => `${str(k.id)} (${scopeWords(k.scopes)})`).join(', ')}.`)}\n`); return 1; }
  const label = str(found[0].label) || which;
  if (!ctx.flags.yes) {
    io.out(`  ${revokeKeyQuestion(label)}\n`);
    if (!(await confirm(ctx, 'Revoke?', { no: 'Not revoked.' }))) return 1;
  }
  try { await revokeAccessKey(c, str(found[0].id)); } catch (e) { return failed(ctx, e); }
  if (json(ctx, { revoked: label, id: str(found[0].id) })) return 0;
  io.out(`  ${ui.ok(revokedKeyText(label))}\n`);
  return 0;
}

/** N1: whether an api or full key may sign people in to the builder (`aka keys token <email> --audience builder` with that
 *  key, POST /api/widget/tokens). Off by default; an Owner only (the server refuses anyone else with its words). The key by
 *  its label or id, as revoke. */
const BUILDER_SIGNIN_USAGE = 'Usage: aka keys builder-signin <label>|<id> on|off [--json]';
async function keysBuilderSignin(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, , which, op, ...extra] = ctx.words;
  if (!which || (op !== 'on' && op !== 'off') || extra.length) throw ctx.usage(BUILDER_SIGNIN_USAGE);
  const c = client(ctx);
  const v = await keysView(c);
  const byId = (v.keys ?? []).filter((k) => str(k.id) === which);
  const found = byId.length ? byId : (v.keys ?? []).filter((k) => str(k.label) === which);
  if (!found.length) { io.err(`${ui.fail(`No key labelled "${which}".`)} ${ui.grey('(aka keys)')}\n`); return 1; }
  if (found.length > 1) { io.err(`${ui.fail(`${found.length} keys are labelled "${which}"; name the one you mean by its id: ${found.map((k) => `${str(k.id)} (${scopeWords(k.scopes)})`).join(', ')}.`)}\n`); return 1; }
  const id = str(found[0].id);
  const label = str(found[0].label) || id;
  let r;
  try { r = await setKeyBuilderSignin(c, id, op === 'on'); } catch (e) { return failed(ctx, e); }
  if (json(ctx, { id, label, builder_signin: r.key?.builder_signin === true })) return 0;
  io.out(`  ${ui.ok(keyBuilderSigninText(label, op === 'on'))}\n`);
  return 0;
}

/** G1: a widget token for one signed-in user (POST /api/widget/tokens, the route a customer's server calls with an api key).
 *  The email and the minutes are checked here with spec's rules (the server checks them again); the token is printed once.
 *  H3: signed in as a person, the server mints for your own email only (another user's answers 403 with the words), for
 *  either audience (M6: --audience builder too). */
const TOKEN_USAGE = 'Usage: aka keys token <email> [--agent <agent>,…] [--ttl <minutes>] [--audience widget|builder] [--json]';
async function keysToken(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, , email, ...extra] = ctx.words;
  if (!email || extra.length) throw ctx.usage(TOKEN_USAGE);
  if (!widgetTokenEmail(email)) throw ctx.usage(`"${email}" is not an email. ${TOKEN_USAGE}`);
  const ttl = widgetTokenMinutes(ctx.flags.ttl);
  if (ttl.minutes === null) throw ctx.usage(`${ttl.error} ${TOKEN_USAGE}`);
  // M6: who the token is for (the support widget unless given; `builder`: the embedded builder, flow c)
  const audience = ctx.flags.audience === undefined ? 'widget' : String(ctx.flags.audience).trim().toLowerCase();
  if (!(TOKEN_AUDIENCES as readonly string[]).includes(audience)) throw ctx.usage(`${TOKEN_AUDIENCE_ERROR}. ${TOKEN_USAGE}`);
  const agents = list(ctx.flags.agent);
  if (audience === 'builder' && agents.length) throw ctx.usage(`A builder token opens the builder, not agents: leave out --agent. ${TOKEN_USAGE}`);
  if (agents.length) {
    const names = (await ctx.sdk().agents()).map((a) => String(a.name));
    const unknown = agents.find((a) => !names.includes(a));
    if (unknown) throw noAgent(ctx, unknown, names);
  }
  let r;
  try { r = await createWidgetToken(client(ctx), { email, ...(agents.length ? { agents } : {}), ttl: ttl.minutes, ...(audience === 'builder' ? { audience: 'builder' as const } : {}) }); } catch (e) { return failed(ctx, e); }
  if (json(ctx, r)) return 0;
  if (audience === 'builder') {
    io.out(`  ${ui.white(`Builder token for ${r.email} · shown once`)}\n`);
    io.out(`  ${r.token}\n`);
    io.out(`  ${ui.grey(`Expires ${r.expires} (${r.ttl} min). Pass it to the embedded builder: token="…" or element.identify(token); it opens the builder only, as ${r.email} with their own role.`)}\n`);
    return 0;
  }
  // the console's "Test the widget as yourself" shows the same lines (words section s4b)
  io.out(`  ${ui.white(words('widgetToken.shownOnce', 'cli', { email: r.email }))}\n`);
  io.out(`  ${r.token}\n`);
  io.out(`  ${ui.grey(words('widgetToken.expires', 'cli', { expires: r.expires, ttl: r.ttl, agents: r.agents.length ? r.agents.join(', ') : words('keys.allAgents', 'cli') }))}\n`);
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
    // S2-69: the date the server keeps (origins_added), as the console's Added column; "—" for origins added before it was kept
    else io.out(`${table(ui, [{ head: words('origins.col.origin', 'cli'), style: ui.white }, { head: words('origins.col.added', 'cli'), style: ui.grey }, { head: words('origins.col.usedBy', 'cli'), style: ui.grey }], origins.map((o) => [o, day(v.origins_added?.[o]), ORIGIN_USED_BY])).join('\n')}\n`);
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
    try { r = op === 'add' ? await addAccessOrigin(c, arg) : await removeAccessOrigin(c, arg); } catch (e) { return failed(ctx, e); }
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
      if (!(await confirm(ctx, 'Disable domain restrictions?', { no: 'Not changed.' }))) return 1;
    }
    let r;
    try { r = await setEnforceOrigins(c, on); } catch (e) { return failed(ctx, e); }
    if (json(ctx, { enforce_origins: r.enforce_origins !== false })) return 0;
    io.out(`  ${ui.ok(enforceStatusText(on))}\n`);
    return 0;
  }
  throw ctx.usage(ORIGINS_USAGE);
}

// ---- G4: embedding the builder (<agent-builder>) on other sites: the organization's switch (PUT /api/access/embed), the
// allowed origins it answers (aka keys origins …, the same list as the widget's) and the snippet ----
const EMBED_USAGE = 'Usage: aka keys embed [on [--yes] | off | rotate [--yes] | snippet [--agent <agent>]] [--json]';
async function keysEmbed(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, , op, ...extra] = ctx.words;
  if (extra.length || (op !== undefined && op !== 'on' && op !== 'off' && op !== 'snippet' && op !== 'rotate')) throw ctx.usage(EMBED_USAGE);
  const c = client(ctx);
  const v = await keysView(c);
  const on = v.embed_builder === true;
  const origins = (v.allowed_origins ?? []).filter((o) => o.trim() !== '*');
  if (!op) {
    if (json(ctx, { embed_builder: on, allowed_origins: origins, ...(v.embed_base ? { embed_base: v.embed_base } : {}), ...(v.embed_key ? { embed_key: v.embed_key } : {}) })) return 0;
    // H2: the public key is safe to show (it works only from the allowed origins and does nothing by itself)
    io.out(`${fields(ui, [['Embed the builder', on ? ui.green('on') : ui.grey('off')], ['Public key', v.embed_key || '—'], ['Allowed origins', origins.join(', ') || '—'], ...(v.embed_base ? [['Runtime', v.embed_base] as [string, string]] : [])])}`);
    if (on && !origins.length) io.out(`  ${ui.needs(EMBED_NO_ORIGINS)}\n`);
    io.out(`\n  ${ui.grey(on ? 'The snippet: aka keys embed snippet · a new public key: aka keys embed rotate' : 'Turn it on: aka keys embed on')}\n`);
    return 0;
  }
  // H2: a new public key (an Owner only); the old one, and every builder token made with it, stop at once
  if (op === 'rotate') {
    if (!v.embed_key) { io.err(`${ui.fail(EMBED_NO_KEY)}\n`); return 1; }
    if (!ctx.flags.yes) {
      io.out(`  ${ui.needs(EMBED_ROTATE_QUESTION)}\n`);
      if (!(await confirm(ctx, 'Rotate the public key?', { no: 'Not rotated.' }))) return 1;
    }
    let r;
    try { r = await rotateEmbedKey(c); } catch (e) {
      if (e instanceof ApiError && e.status === 403) { io.err(`${ui.fail(EMBED_ROTATE_OWNER_ONLY)}\n`); return 1; }
      return failed(ctx, e);
    }
    if (json(ctx, { rotated: true, embed_key: r.embed_key })) return 0;
    io.out(`  ${ui.ok(EMBED_ROTATED)}\n${fields(ui, [['Public key', r.embed_key || '—']])}  ${ui.grey(words('embed.updatePages', 'cli'))}\n`);
    return 0;
  }
  if (op === 'on' || op === 'off') {
    if (keysRefused(ctx, v.can?.embed)) return 1;
    const want = op === 'on';
    if (want === on) { if (json(ctx, { embed_builder: on })) return 0; io.out(`  ${ui.grey(`${embedStatusText(on)} already.`)}\n`); return 0; }
    if (want && !ctx.flags.yes) {
      io.out(`  ${ui.needs(EMBED_ON_EXPOSES_PK)}\n`);
      if (!(await confirm(ctx, 'Embed the builder on your allowed origins?', { no: 'Not changed.' }))) return 1;
    }
    let r;
    try { r = await setEmbedBuilder(c, want); } catch (e) { return failed(ctx, e); }
    if (json(ctx, { embed_builder: r.embed_builder === true })) return 0;
    io.out(`  ${ui.ok(embedStatusText(r.embed_builder === true))}\n`);
    if (want && !origins.length) io.out(`  ${ui.needs(EMBED_NO_ORIGINS)}\n`);
    return 0;
  }
  if (op === 'snippet') {
    const agent = typeof ctx.flags.agent === 'string' ? ctx.flags.agent.trim() : '';
    if (!v.embed_base) { io.err(`${ui.fail('This runtime does not say its address; set AGENTKUBEAPP_PUBLIC_URL (self-hosted) and try again.')}\n`); return 1; }
    // H2: the public key, never an API key; each person signs in and acts with their own role
    const snippet = builderEmbedSnippet(v.embed_base, { ...(v.embed_key ? { pk: v.embed_key } : {}), ...(agent ? { agent } : {}) });
    if (json(ctx, { snippet, runtime: v.embed_base, embed_builder: on, ...(v.embed_key ? { pk: v.embed_key } : {}) })) return 0;
    io.out(`${snippet}\n\n  ${ui.grey(BUILDER_PK_NOTE)}\n`);
    if (!on) io.out(`  ${ui.needs('Embedding is off: aka keys embed on')}\n`);
    else if (!v.embed_key) io.out(`  ${ui.needs(EMBED_NO_KEY)}\n`);
    if (!origins.length) io.out(`  ${ui.needs(EMBED_NO_ORIGINS)}\n`);
  }
  return 0;
}
