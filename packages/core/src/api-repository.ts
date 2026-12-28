// A project's repository (capability 6, Project repository): the console's Project › Project repository line, Connect
// GitHub for this project and Disconnect. The same routes on hosted and self-hosted; every check, refusal and word is the
// server's (`line`, `organization`).
import type { Client } from './client.js';
import * as R from './http/routes.js';

/** The newest commit AgentKube.app has read or saved on the repository's branch, and its page on GitHub. */
export interface LastCommit { sha: string; url: string }
/** The project's line, in the console's words (worked out by the server). */
export interface ProjectRepoLine {
  state: 'hidden' | 'org-not-connected' | 'not-connected' | 'connected';
  kind: 'github' | 'dir' | 'hosted';
  title: string;
  note?: string;
  repository?: { label: string; url?: string; lastCommit?: LastCommit };
  connect?: { label: string; allowed: boolean; title: string };
  disconnect?: { label: string; allowed: boolean; title: string; question: string };
  interrupted?: string;
  /** Connected: GitHub no longer gives access to the project's repository; `other` is the way to add its account again. */
  problem?: string;
  other?: GitHubOtherLink;
  github?: string;
}
/** Add another GitHub organization (Owner): a page of the console's site, opened in a browser (`url` is relative to the site). */
export interface GitHubOtherLink { label: string; url: string; allowed: boolean; title: string }
/** Beside a project's repository list (hosted, with GitHub): the accounts it covers and the ways to another repository. */
export interface ProjectGitHubList {
  organization: string;
  /** The GitHub accounts the organization may use, its own first; `problem`: why one's repositories are not listed. */
  accounts: Array<{ account: string; problem?: string }>;
  /** Share another repository with the app, on GitHub's own page. */
  add: { label: string; url?: string; note: string };
  other: GitHubOtherLink;
  /** No repository is free: why. */
  note?: string;
}
/** The organization's GitHub line (hosted). */
export interface OrgGitHubLine { state: 'unconfigured' | 'not-connected' | 'connected'; title: string; note?: string; repository?: { label: string; url: string; lastCommit?: LastCommit }; connect?: { label: string; allowed: boolean; title: string }; /** Change repository: the organization's Owner. */ change?: { label: string; allowed: boolean; title: string } }
/** The question asked before the organization's repository is changed (names between ` are code). Send the same request again
 *  with `confirm`: the value of `confirm` or of the chosen answer. */
export interface OrgRepoQuestion {
  kind: 'copy' | 'choice';
  title: string;
  rows?: Array<{ label: string; text: string }>;
  choices?: Array<{ label: string; text: string; confirm?: 'theirs' }>;
  note: string;
  confirm: { label: string; value?: 'copy' };
  cancel: { label: string };
  files: number; agents: number; there: number;
}
/** The organization's repository was changed. */
export interface OrgRepoChanged { title: string; text: string; files: number; used: 'copied' | 'existing'; from: { owner: string; repo: string; branch: string }; to: { owner: string; repo: string; branch: string }; commit?: string }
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
export interface RepoChoice { id: string; label: string; owner?: string; repo?: string; branch?: string; dir?: string; url?: string; private?: boolean; inUse?: string;
  /** The GitHub account it is reached through (hosted). */
  account?: string }
/** PUT/DELETE answers (with the move). */
export interface ProjectRepoMoved { ok: boolean; project: string; stored: 'own' | 'organization'; label?: string; removed?: boolean; moved?: { direction: 'in' | 'out'; files: number; agents: string[]; skills: string[]; tools: string[]; knowledge: string[]; teams: string[] }; commits?: { project: string | null; organization: string | null }; /** The default project: asked first, nothing changed yet. */ question?: OrgRepoQuestion; changed?: OrgRepoChanged; organization?: OrgGitHubLine; [k: string]: unknown }

/** GET /api/projects/:slug/repo (any member who sees the project). */
export const projectRepo = (c: Client, slug: string) => R.projectRepo<ProjectRepoStatus>(c, slug);
/** GET /api/projects/:slug/repo/choices (a Project manager or Developer of the project, or an Owner or Admin). */
export const projectRepoChoices = (c: Client, slug: string) => R.projectRepoChoices<{ project: string; choices: RepoChoice[]; github?: ProjectGitHubList }>(c, slug);
/** PUT /api/projects/:slug/repo with `move: true`: the console's Connect (the files move into the repository). For the
 *  `default` project: change the organization's own repository (its Owner); without `confirm` it answers the question. */
export const connectProjectRepo = (c: Client, slug: string, body: { github?: { owner: string; repo: string; branch?: string }; dir?: string; confirm?: 'copy' | 'theirs' }) => R.connectProjectRepo<ProjectRepoMoved>(c, slug, body);
/** The same as `connectProjectRepo` (its name in the release route table, beside the ALM functions). */
export const connectProjectRepository = connectProjectRepo;
/** DELETE /api/projects/:slug/repo?move=1: the console's Disconnect (the files move back). */
export const disconnectProjectRepo = (c: Client, slug: string) => R.disconnectProjectRepo<ProjectRepoMoved>(c, slug);
