// `aka teams` (capability 15, Teams): Project team › Hand-off teams, the teams that receive an agent's hand-offs in the Inbox
// or by email (teams.yaml). Not the organization's people and groups (`aka members`, `aka groups`), nor a project's roles
// (`aka project <name> team`).
//   aka teams [--json]                                       the cards: name, pick, hours, id, members, channels, agents handing off
//   aka teams add <id> [--name …] [--members a,b] [--channels chat,email] [--email …] [--hours "…"] [--pick queue|round-robin]
//                                                            the form's Save: New team, or Edit team for an id that exists
//   aka teams remove <id> [--yes]                            the form's Remove (asks first, the console's question)
//   aka teams notify <id> [teams [<webhook url> | off]]      G5: the team's channel settings (Teams: its Workflows webhook,
//                                                            write-only); setting it adds teams to the team's channels
//   aka teams bot [show | set --app-id … [--tenant …] | remove]   G5: the Microsoft Teams bot (Channels' Connect for teams)
// Everything is the server's (GET /api/teams?scope=project&view=1, PUT / DELETE /api/teams/:id): which teams.yaml the current
// project edits, a new team's id, the checks before saving and their texts, the YAML written in place, who may, the notes.
//   aka teams members <id> [set|add|remove <email>,…]         G3: a team's members (also with an api key listing the team)
//   aka teams sync                                           G3: the teams with members_from take their directory group's members
import {
  ApiError, changeTeamMembers, channelState, connectChannel, disconnectChannel, handoffTeams, removeHandoffTeam, removeTeamNotify, saveHandoffTeam,
  setTeamMembers, setTeamNotify, syncTeams, teamMembers, teamNotify,
  type HandoffTeam, type HandoffTeamInput, type TeamMembersWrite, type TeamsDiagnostic,
} from '@agentkubeapp/core';
import { client, json, plural, type Ctx } from './context.js';

const USAGE = 'Usage: aka teams [add <id> [--name <name>] [--members <email>,…] [--channels chat,email,teams] [--email <address>] [--hours "<hours>"] [--pick queue|round-robin] | remove <id> [--yes] | members <id> [set|add|remove <email>,…] | sync | notify <id> [teams [<webhook url> | off]] | bot [show | set --app-id <id> [--tenant <id>] | remove [--yes]]]';
const NOTIFY_USAGE = 'Usage: aka teams notify <id> [teams [<webhook url> | off]]';
const BOT_USAGE = 'Usage: aka teams bot [show | set --app-id <Microsoft App ID> [--tenant <tenant id>] | remove [--yes]]';
/** The form's Members Add: split on commas and spaces, kept once each, in the order typed. */
const listOf = (v: string) => Array.from(new Set(v.split(/[,\s]+/).map((m) => m.trim()).filter(Boolean)));
/** The card's "Receives hand-offs on" tags. */
const channelLabels = (t: HandoffTeam) => [...(t.channels.includes('chat') ? ['Inbox'] : []), ...(t.channels.includes('email') ? [t.email ? `Email · ${t.email}` : 'Email'] : []), ...(t.channels.includes('teams') ? ['Microsoft Teams'] : [])];

/** The form's notes after a save or remove: the server's diagnostics, `Line n: …`. */
function diagnosticLines(ctx: Ctx, diags: TeamsDiagnostic[] | undefined): string {
  return (diags ?? []).map((d) => `  ${ctx.ui.needs(`${d.line ? `Line ${d.line}: ` : ''}${d.message}`)}\n`).join('');
}

/** A refused or failed Save / Remove, as the console's note shows it (the server's text, then the 422's diagnostics); a
 *  signed-out answer goes to the usual handler. */
function failed(ctx: Ctx, e: unknown): number {
  if (!(e instanceof ApiError) || e.status === 401) throw e;
  ctx.io.err(`${ctx.ui.fail(e.message)}\n`);
  ctx.io.err(diagnosticLines(ctx, (e.body as { diagnostics?: TeamsDiagnostic[] } | undefined)?.diagnostics));
  return 1;
}

/** G5: `aka teams notify <id> [<channel> [<value> | off]]`: a team's channel settings (Microsoft Teams: its Workflows
 *  webhook). Setting one also adds the channel to the team's channels (the form's Save); `off` removes both. The value is
 *  written once and never shown again. */
async function notify(ctx: Ctx, id: string | undefined, channel: string | undefined, value: string | undefined): Promise<number> {
  const { ui, io } = ctx;
  if (!id) throw ctx.usage(NOTIFY_USAGE);
  const c = client(ctx);
  let view;
  try { view = await teamNotify(c, id); } catch (e) { return failed(ctx, e); }
  if (!channel) {
    if (json(ctx, view)) return 0;
    const rows = Object.entries(view.channels);
    let out = '';
    for (const [k, ch] of rows) for (const s of Object.values(ch.settings)) out += `  ${ui.white(ch.name)} ${ui.grey(`(${k}) · ${s.label} ·`)} ${s.set ? ui.green('set') : ui.amber('not set')}\n`;
    io.out(out || `  ${ui.grey('No channel takes team settings.')}\n`);
    return 0;
  }
  const ch = view.channels[channel.toLowerCase()];
  if (!ch) throw ctx.usage(`${NOTIFY_USAGE}\n  Channels with team settings: ${Object.keys(view.channels).join(', ') || 'none'}`);
  const key = channel.toLowerCase();
  const fields = Object.keys(ch.settings);
  const teamsView = await handoffTeams(c);
  const team = teamsView.teams.find((t) => t.id === id);
  if (!team) { io.err(`${ui.fail(`No team called "${id}"`)}\n`); return 1; }
  if (teamsView.can && !teamsView.can.editTeam.allowed) { io.err(`${ui.fail(teamsView.can.editTeam.title)}\n`); return 1; }
  const input = { name: team.name, members: [...team.members], channels: [...team.channels], email: team.email, hours: team.hours, pick: team.pick };
  if (value === 'off') {
    let w;
    try {
      await removeTeamNotify(c, id, key);
      w = team.channels.includes(key as 'teams') ? await saveHandoffTeam(c, id, { ...input, channels: input.channels.filter((x) => x !== key) }, false) : null;
    } catch (e) { return failed(ctx, e); }
    if (json(ctx, { team: id, channel: key, removed: true })) return 0;
    io.out(`  ${ui.ok(`${team.name} no longer receives hand-offs on ${ch.name}`)}\n${w ? diagnosticLines(ctx, w.notes ?? w.diagnostics) : ''}`);
    return 0;
  }
  // the one setting (a webhook address): as typed, else asked; never printed back
  const v = (value ?? (fields.length === 1 ? (await io.ask(`  ${ui.needs(`${ch.settings[fields[0]].label}:`)} `)) ?? '' : '')).trim();
  if (fields.length !== 1 || !v) throw ctx.usage(NOTIFY_USAGE);
  let w;
  try {
    await setTeamNotify(c, id, key, { [fields[0]]: v });
    w = team.channels.includes(key as 'teams') ? null : await saveHandoffTeam(c, id, { ...input, channels: [...input.channels, key as 'teams'] }, false);
  } catch (e) { return failed(ctx, e); }
  if (json(ctx, { team: id, channel: key, saved: [fields[0]] })) return 0;
  io.out(`  ${ui.ok(`${team.name} receives hand-offs on ${ch.name}`)} ${ui.grey(`(${ch.settings[fields[0]].label} saved; it is never shown again)`)}\n${w ? diagnosticLines(ctx, w.notes ?? w.diagnostics) : ''}`);
  return 0;
}

/** G5: `aka teams bot [show | set --app-id <id> [--tenant <id>] | remove [--yes]]`: the Microsoft Teams bot (the Teams
 *  channel plug's settings, as Settings › Channels' Connect). The app password is asked, never taken as an argument. */
async function bot(ctx: Ctx, sub: string | undefined, extra: string[]): Promise<number> {
  const { ui, io } = ctx;
  if (extra.length) throw ctx.usage(BOT_USAGE);
  const c = client(ctx);
  if (!sub || sub === 'show') {
    let s;
    try { s = await channelState(c, 'teams'); } catch (e) { return failed(ctx, e); }
    if (json(ctx, s)) return 0;
    io.out(`  ${ui.white('Microsoft Teams bot')} ${s.connected ? ui.green('connected') : ui.amber('not set')}\n${s.account ? `    ${ui.grey('App ID')} ${s.account}\n` : ''}${s.detail ? `    ${ui.grey(s.detail)}\n` : ''}`);
    if (!s.connected) io.out(`  ${ui.grey('Set it: aka teams bot set --app-id <Microsoft App ID> [--tenant <tenant id>]')}\n`);
    return 0;
  }
  if (sub === 'set') {
    const appId = ctx.flags['app-id']?.trim();
    if (!appId) throw ctx.usage(BOT_USAGE);
    const password = ((await io.ask(`  ${ui.needs('App password (client secret):')} `)) ?? '').trim();
    if (!password) { io.err(`${ui.fail('The app password is required; nothing was saved')}\n`); return 1; }
    let r;
    try { r = await connectChannel(c, 'teams', { app_id: appId, app_password: password, ...(ctx.flags.tenant?.trim() ? { tenant: ctx.flags.tenant.trim() } : {}) }); } catch (e) { return failed(ctx, e); }
    if (json(ctx, r)) return 0;
    io.out(`  ${ui.ok(`Microsoft Teams bot connected · App ID ${r.account}`)} ${ui.grey('(the password is never shown again)')}\n`);
    return 0;
  }
  if (sub === 'remove') {
    if (!ctx.flags.yes) {
      const a = ((await io.ask(`  ${ui.needs('Remove the Microsoft Teams bot? Its cards stop arriving and deciding in Teams stops.')} ${ui.grey('[y/N]')} `)) ?? '').trim().toLowerCase();
      if (a !== 'y' && a !== 'yes') { io.out(`  ${ui.grey('Not removed.')}\n`); return 1; }
    }
    let r;
    try { r = await disconnectChannel(c, 'teams'); } catch (e) { return failed(ctx, e); }
    if (json(ctx, r)) return 0;
    io.out(`  ${ui.ok('Microsoft Teams bot removed')}\n`);
    return 0;
  }
  throw ctx.usage(BOT_USAGE);
}

export async function teams(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, sub, id, ...extra] = ctx.words;
  if (sub === 'notify') { if (extra.length > 2) throw ctx.usage(NOTIFY_USAGE); return notify(ctx, id, extra[0], extra[1]); }
  if (sub === 'bot') return bot(ctx, id, extra);
  const c = client(ctx);
  if (sub === 'add') {
    if (!id || extra.length) throw ctx.usage(USAGE);
    const f = ctx.flags;
    if (f.pick !== undefined && f.pick !== 'queue' && f.pick !== 'round-robin') throw ctx.usage('--pick is queue or round-robin');
    const view = await handoffTeams(c);
    const existing = view.teams.find((t) => t.id === id);
    // who may not: the console's faded New team / Edit team title, nothing sent
    const may = existing ? view.can?.editTeam : view.can?.newTeam;
    if (may && !may.allowed) { io.err(`${ui.fail(may.title)}\n`); return 1; }
    // the form as it opens: Edit team with the team's values, or New team with the defaults (Inbox, Queue)
    const team: HandoffTeamInput = existing
      ? { name: existing.name, members: [...existing.members], channels: [...existing.channels], email: existing.email, hours: existing.hours, pick: existing.pick }
      : { name: '', members: [], channels: ['chat'], pick: 'queue' };
    if (f.name !== undefined) team.name = f.name;
    if (f.members !== undefined) team.members = listOf(f.members);
    if (f.channels !== undefined) team.channels = listOf(f.channels).map((x) => (x.toLowerCase() === 'inbox' ? 'chat' : x.toLowerCase())) as HandoffTeamInput['channels'];
    if (f.email !== undefined) team.email = f.email;
    if (f.hours !== undefined) team.hours = f.hours;
    if (f.pick !== undefined) team.pick = f.pick as HandoffTeamInput['pick'];
    let w;
    try { w = await saveHandoffTeam(c, id, team, !existing); } catch (e) { return failed(ctx, e); }
    if (json(ctx, w)) return 0;
    // S2-108: the notes about this team (the server's `notes`), not every warning of the whole file again
    io.out(`  ${ui.ok(w.message)}\n${diagnosticLines(ctx, w.notes ?? w.diagnostics)}`);
    return 0;
  }
  if (sub === 'remove') {
    if (!id || extra.length) throw ctx.usage('Usage: aka teams remove <id> [--yes]');
    const view = await handoffTeams(c);
    // who may not (the console offers them no Remove): its refusal, before asking, nothing sent
    if (view.can && !view.can.removeTeam.allowed) { io.err(`${ui.fail(view.can.removeTeam.title)}\n`); return 1; }
    const team = view.teams.find((t) => t.id === id);
    // a team this file does not have: the server's answer, nothing removed
    if (team && !ctx.flags.yes) {
      const q = view.removeQuestions?.[team.id] ?? `Remove the team ${team.name}?`;
      const a = ((await io.ask(`  ${ui.needs(q)} ${ui.grey('[y/N]')} `)) ?? '').trim().toLowerCase();
      if (a !== 'y' && a !== 'yes') { io.out(`  ${ui.grey('Not removed.')}\n`); return 1; }
    }
    let w;
    try { w = await removeHandoffTeam(c, id); } catch (e) { return failed(ctx, e); }
    if (json(ctx, w)) return 0;
    io.out(`  ${ui.ok(w.message)}\n${diagnosticLines(ctx, w.notes ?? w.diagnostics)}`);
    return 0;
  }
  // G3: a team's members (GET, PUT, PATCH /api/teams/:id/members), also with an api key that lists the team
  if (sub === 'members') {
    const [what, emails, ...more] = extra;
    const MUSAGE = 'Usage: aka teams members <id> [set|add|remove <email>,…]';
    if (!id || more.length || (what && !['set', 'add', 'remove'].includes(what)) || (what && !emails)) throw ctx.usage(MUSAGE);
    let r;
    try {
      r = !what ? await teamMembers(c, id)
        : what === 'set' ? await setTeamMembers(c, id, listOf(emails))
          : await changeTeamMembers(c, id, what === 'add' ? { add: listOf(emails) } : { remove: listOf(emails) });
    } catch (e) { return failed(ctx, e); }
    if (json(ctx, r)) return 0;
    const w = r as TeamMembersWrite;
    if (what) {
      const changes = [...(w.added ?? []).map((m) => `+${m}`), ...(w.removed ?? []).map((m) => `-${m}`)];
      io.out(`  ${changes.length ? ui.ok(`Team ${id}: ${changes.join(' ')}`) : ui.grey(`Team ${id}: no change.`)}\n`);
    }
    io.out(`  ${ui.white(r.name ?? r.team)}  ${ui.grey(`${plural(r.members.length, 'member')}${r.membersFrom ? ` · from ${r.membersFrom}` : ''}`)}\n${r.members.map((m) => `    ${m}\n`).join('')}`);
    return 0;
  }
  // G3: teams with members_from take their members from the directory group now
  if (sub === 'sync') {
    if (id || extra.length) throw ctx.usage('Usage: aka teams sync');
    let r;
    try { r = await syncTeams(c); } catch (e) { return failed(ctx, e); }
    if (json(ctx, r)) return r.teams.some((t) => t.error) ? 1 : 0;
    if (r.message) { io.out(`  ${r.message}\n`); return 0; }
    for (const t of r.teams) {
      const changes = [...(t.added ?? []).map((m) => `+${m}`), ...(t.removed ?? []).map((m) => `-${m}`)];
      io.out(`  ${t.error ? ui.fail(t.id) : ui.ok(t.id)} ${ui.grey(`· ${t.from}${t.project ? ` · ${t.project}` : ''}`)}  ${t.error ?? (changes.length ? changes.join(' ') : ui.grey(`no change (${plural(t.members?.length ?? 0, 'member')})`))}\n`);
    }
    io.out(`  ${ui.grey(`${plural(r.changed ?? 0, 'team')} changed; each change is in the audit log.`)}\n`);
    return r.teams.some((t) => t.error) ? 1 : 0;
  }
  if (sub) throw ctx.usage(USAGE);
  const view = await handoffTeams(c);
  if (json(ctx, view)) return 0;
  if (!view.teams.length) {
    io.out(`  No hand-off teams yet. A team receives the conversations an agent hands off, in its Inbox queue or by email.\n  ${ui.grey('Add one: aka teams add <id> --members <email>,…')}\n`);
    return 0;
  }
  let out = '';
  for (const t of view.teams) {
    const agents = view.usedBy?.[t.id] ?? [];
    out += `  ${ui.white(t.name)}  ${ui.grey(`${t.pick} · ${t.hours ?? 'any time'}`)}\n`;
    out += `    ${ui.grey('Team')} ${t.id} ${ui.grey('· in teams.yaml')}\n`;
    out += `    ${plural(t.members.length, 'member')}${t.members.length ? ` ${ui.grey(`· ${t.members.join(', ')}`)}` : ''}\n`;
    out += `    ${ui.grey('Receives hand-offs on')} ${channelLabels(t).join(', ')}\n`;
    out += `    ${ui.grey('Agents handing off here ·')} ${agents.length ? agents.join(', ') : 'none yet'}\n\n`;
  }
  out += `  ${ui.grey('Stored in teams.yaml. A person only sees the queues of the teams they belong to; members are their sign-in emails.')}\n`;
  io.out(out);
  return 0;
}
