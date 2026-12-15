// Hand-off teams (capability 15, Teams): Project team › Hand-off teams. The server keeps the rules (which teams.yaml the
// current project edits, the id of a new team, the checks before saving with the console's texts, the YAML written in
// place, who may); these only call it, with `?scope=project` and the current project, as the console does.
import type { Client } from './client.js';
import * as R from './http/routes.js';
import { words } from '@agentkubeapp/spec';

export interface HandoffTeam {
  id: string; name: string; members: string[]; channels: Array<'chat' | 'email' | 'teams'>; email?: string; hours?: string; pick: 'queue' | 'round-robin';
  wait?: unknown; project?: string;
  /** G3: the directory group the team takes its members from (`<directory>:<group id>`; teams.yaml `members_from`). */
  membersFrom?: string;
}
/** The form's fields (no id, no `wait:`). TP10: `membersFrom` links the team to a directory group (`entra:<group id>`):
 *  its members then come from the group (the typed `members` are not used) at each directory sync; `null` (or '') clears
 *  the link, and the typed `members` become the team's members again; left out, the link stays as it is. */
export type HandoffTeamInput = Pick<HandoffTeam, 'name' | 'members' | 'channels' | 'email' | 'hours' | 'pick'> & { membersFrom?: string | null };
export interface TeamsDiagnostic { level: string; message: string; line?: number }
/** GET /api/teams?scope=project&view=1: the teams, the file, and the agents handing off to each team. */
export interface HandoffTeamsView {
  teams: HandoffTeam[]; members: string[]; yaml: string | null; diagnostics: TeamsDiagnostic[];
  scope?: 'organization' | 'project'; project?: string; file?: string; usedBy?: Record<string, string[]>;
  /** Team id → Remove's question (the console's confirm). */
  removeQuestions?: Record<string, string>;
  /** Whether the caller may use New team, Edit team and Remove: refuse with `title` before asking or sending anything. */
  can?: { newTeam: TeamAllowed; editTeam: TeamAllowed; removeTeam: TeamAllowed; need: { area: string; op: string } };
}
export interface TeamAllowed { allowed: boolean; title: string }
/** The answer of one team's Save or Remove: the note the console shows, and the file's diagnostics. */
export interface HandoffTeamWrite { ok: boolean; teams: HandoffTeam[]; diagnostics: TeamsDiagnostic[]; /** S2-108: the notes about this team only. */ notes?: TeamsDiagnostic[]; scope?: string; team: { id: string; name: string; /** TP10 */ membersFrom?: string }; message: string }

/** Project team › Hand-off teams as the console loads it. */
export const handoffTeams = (c: Client) => R.teams<HandoffTeamsView>(c, { scope: 'project', view: true });
/** The form's Save (New team: `isNew`, the id as typed; Edit team: the team's id). */
export const saveHandoffTeam = (c: Client, id: string, team: HandoffTeamInput, isNew: boolean) =>
  // S2-108: an empty id is never sent (it went as one space); the server's words, nothing sent
  id.trim()
    ? R.saveTeam<HandoffTeamWrite>(c, id, team, { isNew, scope: 'project' })
    : Promise.reject(new Error(words('teams.needsId', 'sdk')));
/** The form's Remove. */
export const removeHandoffTeam = (c: Client, id: string) => R.removeTeam<HandoffTeamWrite>(c, id, { scope: 'project' });

// G3: a team's members (also for an `api` key that lists the team) and the directory sync (`members_from: <provider>:<group>`).
export interface TeamMembers { team: string; name?: string; members: string[]; membersFrom?: string; scope?: string; project?: string }
/** The answer of a change; no `added`/`removed` when nothing changed. */
export interface TeamMembersWrite extends TeamMembers { added?: string[]; removed?: string[] }
export interface TeamSyncAnswer { teams: Array<{ id: string; from: string; project?: string; members?: string[]; added?: string[]; removed?: string[]; error?: string }>; changed?: number; synced?: string; message?: string }
/** GET /api/teams/<id>/members. */
export const teamMembers = (c: Client, id: string) => R.teamMembers<TeamMembers>(c, id);
/** PUT /api/teams/<id>/members: the members become exactly these. */
export const setTeamMembers = (c: Client, id: string, members: string[]) => R.setTeamMembers<TeamMembersWrite>(c, id, members);
/** PATCH /api/teams/<id>/members: adds and removes. */
export const changeTeamMembers = (c: Client, id: string, change: { add?: string[]; remove?: string[] }) => R.changeTeamMembers<TeamMembersWrite>(c, id, change);
/** POST /api/teams/sync: the teams with `members_from` take their members from the directory now. */
export const syncTeams = (c: Client) => R.syncTeams<TeamSyncAnswer>(c);
// G5: a team's channel settings (write-only: the answers say whether each is set, never its value), and the channel plugs'
// own settings (Settings › Channels' Connect, here for the Microsoft Teams bot).
/** GET /api/teams/:id/notify: per channel with settings, whether each is set. */
export interface TeamNotifyView { team: string; channels: Record<string, { name: string; settings: Record<string, { label: string; set: boolean }> }> }
export const teamNotify = (c: Client, id: string) => R.teamNotify<TeamNotifyView>(c, id);
/** PUT /api/teams/:id/notify/:channel { settings }. */
export const setTeamNotify = (c: Client, id: string, channel: string, settings: Record<string, string>) =>
  R.setTeamNotify<{ team: string; channel: string; saved: string[] }>(c, id, channel, settings);
/** DELETE /api/teams/:id/notify/:channel: the channel's settings for the team removed. */
export const removeTeamNotify = (c: Client, id: string, channel: string) =>
  R.removeTeamNotify<{ team: string; channel: string; removed: boolean }>(c, id, channel);
/** GET /api/channels/:kind: a channel plug's state (its secrets are never answered). */
export interface ChannelState { kind: string; connected: boolean; account?: string; detail?: string }
export const channelState = (c: Client, kind: string) => R.channelState<ChannelState>(c, kind);
/** POST /api/channels/:kind/connect { settings }. */
export const connectChannel = (c: Client, kind: string, settings: Record<string, string>) =>
  R.connectChannel<{ kind: string; connected: boolean; account: string }>(c, kind, settings);
/** DELETE /api/channels/:kind. */
export const disconnectChannel = (c: Client, kind: string) => R.disconnectChannel<{ kind: string; connected: boolean }>(c, kind);
