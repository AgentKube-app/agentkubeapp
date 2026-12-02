// Hand-off teams (capability 15, Teams): Project team › Hand-off teams. The server keeps the rules (which teams.yaml the
// current project edits, the id of a new team, the checks before saving with the console's texts, the YAML written in
// place, who may); these only call it, with `?scope=project` and the current project, as the console does.
import type { Client } from './client.js';

const enc = encodeURIComponent;
export interface HandoffTeam {
  id: string; name: string; members: string[]; channels: Array<'chat' | 'email'>; email?: string; hours?: string; pick: 'queue' | 'round-robin';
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
