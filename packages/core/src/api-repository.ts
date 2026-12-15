// A project's repository (capability 6, Project repository): the console's Project › Project repository line, Connect
// GitHub for this project and Disconnect. The same routes on hosted and self-hosted; every check, refusal and word is the
// server's (`line`, `organization`).
import type { Client } from './client.js';
import * as R from './http/routes.js';

/** The project's line, in the console's words (worked out by the server). */
export interface ProjectRepoLine {
  state: 'hidden' | 'org-not-connected' | 'not-connected' | 'connected';
  kind: 'github' | 'dir' | 'hosted';
  title: string;
  note?: string;
  repository?: { label: string; url?: string };
  connect?: { label: string; allowed: boolean; title: string };
  disconnect?: { label: string; allowed: boolean; title: string; question: string };
  interrupted?: string;
  github?: string;
}
/** The organization's GitHub line (hosted). */
export interface OrgGitHubLine { state: 'unconfigured' | 'not-connected' | 'connected'; title: string; note?: string; repository?: { label: string; url: string }; connect?: { label: string; allowed: boolean; title: string } }
/** GET /api/projects/:slug/repo. */
export interface ProjectRepoStatus {
  project: string;
  stored: 'own' | 'organization';
  repo?: { kind: 'github' | 'dir' | 'hosted'; owner?: string; repo?: string; branch?: string; dir?: string; path?: string };
  label?: string;
  source?: 'config' | 'api';
  where: string;
  connect: { available: boolean; kind: 'github' | 'dir' | 'hosted'; allowed: boolean; reason?: string; message?: string };
  move?: { direction: 'in' | 'out'; step: string; repo: string; [k: string]: unknown };
  line?: ProjectRepoLine;
  organization?: OrgGitHubLine;
  [k: string]: unknown;
}
/** One repository the project may be connected to. */
export interface RepoChoice { id: string; label: string; owner?: string; repo?: string; branch?: string; dir?: string; url?: string; private?: boolean; inUse?: string }
/** PUT/DELETE answers (with the move). */
export interface ProjectRepoMoved { ok: boolean; project: string; stored: 'own' | 'organization'; label?: string; removed?: boolean; moved?: { direction: 'in' | 'out'; files: number; agents: string[]; skills: string[]; tools: string[]; knowledge: string[]; teams: string[] }; commits?: { project: string | null; organization: string | null }; [k: string]: unknown }

/** GET /api/projects/:slug/repo (any member who sees the project). */
export const projectRepo = (c: Client, slug: string) => R.projectRepo<ProjectRepoStatus>(c, slug);
/** GET /api/projects/:slug/repo/choices (a Project manager or Developer of the project, or an Owner or Admin). */
export const projectRepoChoices = (c: Client, slug: string) => R.projectRepoChoices<{ project: string; choices: RepoChoice[] }>(c, slug);
/** PUT /api/projects/:slug/repo with `move: true`: the console's Connect (the files move into the repository). */
export const connectProjectRepo = (c: Client, slug: string, body: { github?: { owner: string; repo: string; branch?: string }; dir?: string }) => R.connectProjectRepo<ProjectRepoMoved>(c, slug, body);
/** The same as `connectProjectRepo` (its name in the release route table, beside the ALM functions). */
export const connectProjectRepository = connectProjectRepo;
/** DELETE /api/projects/:slug/repo?move=1: the console's Disconnect (the files move back). */
export const disconnectProjectRepo = (c: Client, slug: string) => R.disconnectProjectRepo<ProjectRepoMoved>(c, slug);
