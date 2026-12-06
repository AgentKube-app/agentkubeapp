// `aka teams` (capability 15, Teams): Project team › Hand-off teams, the teams that receive an agent's hand-offs in the Inbox
// or by email (teams.yaml). Not the organization's people and groups (`aka members`, `aka groups`), nor a project's roles
// (`aka project <name> team`).
//   aka teams [--json]                                       the cards: name, pick, hours, id, members, channels, agents handing off
//   aka teams add <id> [--name …] [--members a,b] [--channels chat,email] [--email …] [--hours "…"] [--pick queue|round-robin]
//                                                            the form's Save: New team, or Edit team for an id that exists
//   aka teams remove <id> [--yes]                            the form's Remove (asks first, the console's question)
// Everything is the server's (GET /api/teams?scope=project&view=1, PUT / DELETE /api/teams/:id): which teams.yaml the current
// project edits, a new team's id, the checks before saving and their texts, the YAML written in place, who may, the notes.
import { ApiError, handoffTeams, removeHandoffTeam, saveHandoffTeam, type HandoffTeam, type HandoffTeamInput, type TeamsDiagnostic } from '@agentkubeapp/core';
import { client, json, plural, type Ctx } from './context.js';

const USAGE = 'Usage: aka teams [add <id> [--name <name>] [--members <email>,…] [--channels chat,email] [--email <address>] [--hours "<hours>"] [--pick queue|round-robin] | remove <id> [--yes]]';
/** The form's Members Add: split on commas and spaces, kept once each, in the order typed. */
const listOf = (v: string) => Array.from(new Set(v.split(/[,\s]+/).map((m) => m.trim()).filter(Boolean)));
/** The card's "Receives hand-offs on" tags. */
const channelLabels = (t: HandoffTeam) => [...(t.channels.includes('chat') ? ['Inbox'] : []), ...(t.channels.includes('email') ? [t.email ? `Email · ${t.email}` : 'Email'] : [])];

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

export async function teams(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, sub, id, ...extra] = ctx.words;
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
