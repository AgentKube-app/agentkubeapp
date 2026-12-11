// A project's copies of the organization's shared skills, tools and steps (2-4, SharedCopies): the console's CopyLine (Settings ›
// MCP, Settings › Skills, the Build page): "Copied from org · commit <short>", Update available, Copy into project, See changes,
// Take org update, Keep mine. The server keeps every rule (which project, the provenance, the three-way comparison, the
// conflicts, who may); these only call it with the current project, as the console does.
import type { Client } from './client.js';
import * as R from './http/routes.js';

export type CopyKind = 'skill' | 'tool' | 'step';
export const COPY_KINDS: readonly CopyKind[] = ['skill', 'tool', 'step'];
/** One copy's row. */
export interface CopyInfo {
  project: string; kind: CopyKind; name: string; path: string;
  origin: { from: string; path: string; commit: string | null; short: string | null; copied: string } | null;
  /** The project's files differ from the organization version it was copied from. */
  edited: boolean;
  /** Update available: the organization has another version than the one this copy started from. */
  behind: boolean;
  orgGone: boolean; orgCommit: string | null;
}
export interface CopyLineInfo { kind: string; text: string; conflict?: number }
export interface CopyFileInfo { path: string; status: 'same' | 'clean' | 'conflict' | 'added' | 'removed'; lines: CopyLineInfo[]; conflicts: number; binary?: boolean }
/** See changes. */
export interface CopyChanges {
  project: string; kind: CopyKind; name: string; path: string; mode: 'three-way' | 'two-way'; note?: string;
  conflicts: number; unresolved: number; files: CopyFileInfo[]; base?: 'commit' | 'kept' | null; orgCommit?: string | null;
  origin?: { commit: string | null } & Record<string, unknown>;
}
export type CopyResolutions = Record<string, Record<string, 'org' | 'project'>>;

/** The copies of the current project, or the copies agent `agent` uses (the Build page). */
export const listCopies = (c: Client, agent?: string) => R.sharedCopies<{ project: string | null; copies: CopyInfo[] }>(c, agent);
/** Copy into project. */
export const copyIntoProject = (c: Client, kind: CopyKind, name: string) => R.copyIntoProject<{ ok: boolean; copied: boolean; commit: string | null; copy: CopyInfo }>(c, kind, name);
/** See changes. */
export const copyChanges = (c: Client, kind: CopyKind, name: string) => R.copyChanges<CopyChanges>(c, kind, name);
/** Take org update (with the conflicts' choices). */
export const takeOrgUpdate = (c: Client, kind: CopyKind, name: string, resolutions: CopyResolutions = {}) => R.takeOrgUpdate<{ ok: boolean; commit: string | null; copy: CopyInfo }>(c, kind, name, { resolutions });
/** Keep mine. */
export const keepMyCopy = (c: Client, kind: CopyKind, name: string) => R.keepMyCopy<{ ok: boolean; commit: string | null; copy: CopyInfo }>(c, kind, name);
