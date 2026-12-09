// Hand-off teams (capability 15, Teams): Project team › Hand-off teams. The server keeps the rules (which teams.yaml the
// current project edits, the id of a new team, the checks before saving with the console's texts, the YAML written in
// place, who may); these only call it, with `?scope=project` and the current project, as the console does.
import type { Client } from './client.js';

const enc = encodeURIComponent;
export interface HandoffTeam {
  id: string; name: string; members: string[]; channels: Array<'chat' | 'email' | 'teams'>; email?: string; hours?: string; pick: 'queue' | 'round-robin';
  wait?: unknown; project?: string;
}
/** The form's fields (no id, no `wait:`). */
export type HandoffTeamInput = Pick<HandoffTeam, 'name' | 'members' | 'channels' | 'email' | 'hours' | 'pick'>;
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
export interface HandoffTeamWrite { ok: boolean; teams: HandoffTeam[]; diagnostics: TeamsDiagnostic[]; /** S2-108: the notes about this team only. */ notes?: TeamsDiagnostic[]; scope?: string; team: { id: string; name: string }; message: string }

/** Project team › Hand-off teams as the console loads it. */
export const handoffTeams = (c: Client) => c.request<HandoffTeamsView>('GET', '/api/teams?scope=project&view=1');
/** The form's Save (New team: `isNew`, the id as typed; Edit team: the team's id). */
export const saveHandoffTeam = (c: Client, id: string, team: HandoffTeamInput, isNew: boolean) =>
  // S2-108: an empty id is never sent (it went as one space); the server's words, nothing sent
  id.trim()
    ? c.request<HandoffTeamWrite>('PUT', `/api/teams/${enc(id)}?scope=project`, { team, ...(isNew ? { new: true } : {}) })
    : Promise.reject(new Error('The team needs an id (letters, digits, dashes)'));
/** The form's Remove. */
export const removeHandoffTeam = (c: Client, id: string) => c.request<HandoffTeamWrite>('DELETE', `/api/teams/${enc(id)}?scope=project`);

// G3: a team's members (also for an `api` key that lists the team) and the directory sync (`members_from: <provider>:<group>`).
export interface TeamMembers { team: string; name?: string; members: string[]; membersFrom?: string; scope?: string; project?: string }
/** The answer of a change; no `added`/`removed` when nothing changed. */
export interface TeamMembersWrite extends TeamMembers { added?: string[]; removed?: string[] }
export interface TeamSyncAnswer { teams: Array<{ id: string; from: string; project?: string; members?: string[]; added?: string[]; removed?: string[]; error?: string }>; changed?: number; synced?: string; message?: string }
/** GET /api/teams/<id>/members. */
export const teamMembers = (c: Client, id: string) => c.request<TeamMembers>('GET', `/api/teams/${enc(id)}/members`);
/** PUT /api/teams/<id>/members: the members become exactly these. */
export const setTeamMembers = (c: Client, id: string, members: string[]) => c.request<TeamMembersWrite>('PUT', `/api/teams/${enc(id)}/members`, { members });
/** PATCH /api/teams/<id>/members: adds and removes. */
export const changeTeamMembers = (c: Client, id: string, change: { add?: string[]; remove?: string[] }) => c.request<TeamMembersWrite>('PATCH', `/api/teams/${enc(id)}/members`, change);
/** POST /api/teams/sync: the teams with `members_from` take their members from the directory now. */
export const syncTeams = (c: Client) => c.request<TeamSyncAnswer>('POST', '/api/teams/sync');
// G5: a team's channel settings (write-only: the answers say whether each is set, never its value), and the channel plugs'
// own settings (Settings › Channels' Connect, here for the Microsoft Teams bot).
/** GET /api/teams/:id/notify: per channel with settings, whether each is set. */
export interface TeamNotifyView { team: string; channels: Record<string, { name: string; settings: Record<string, { label: string; set: boolean }> }> }
export const teamNotify = (c: Client, id: string) => c.request<TeamNotifyView>('GET', `/api/teams/${enc(id)}/notify`);
/** PUT /api/teams/:id/notify/:channel { settings }. */
export const setTeamNotify = (c: Client, id: string, channel: string, settings: Record<string, string>) =>
  c.request<{ team: string; channel: string; saved: string[] }>('PUT', `/api/teams/${enc(id)}/notify/${enc(channel)}`, { settings });
/** DELETE /api/teams/:id/notify/:channel: the channel's settings for the team removed. */
export const removeTeamNotify = (c: Client, id: string, channel: string) =>
  c.request<{ team: string; channel: string; removed: boolean }>('DELETE', `/api/teams/${enc(id)}/notify/${enc(channel)}`);
/** GET /api/channels/:kind: a channel plug's state (its secrets are never answered). */
export interface ChannelState { kind: string; connected: boolean; account?: string; detail?: string }
export const channelState = (c: Client, kind: string) => c.request<ChannelState>('GET', `/api/channels/${enc(kind)}`);
/** POST /api/channels/:kind/connect { settings }. */
export const connectChannel = (c: Client, kind: string, settings: Record<string, string>) =>
  c.request<{ kind: string; connected: boolean; account: string }>('POST', `/api/channels/${enc(kind)}/connect`, { settings });
/** DELETE /api/channels/:kind. */
export const disconnectChannel = (c: Client, kind: string) => c.request<{ kind: string; connected: boolean }>('DELETE', `/api/channels/${enc(kind)}`);
