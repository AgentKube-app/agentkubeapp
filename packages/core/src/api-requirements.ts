// A project's requirements (capability 7, Requirements): the console's Project › Requirements document. The same routes on
// hosted and self-hosted; who may save, and the commit message, are the server's.
import type { Client } from './client.js';
import * as R from './http/routes.js';
import { words } from '@agentkubeapp/spec';

/** GET /api/projects/:slug/requirements. */
export interface RequirementsView {
  project: string;
  /** The project's name (the console's heading "<name> · Requirements"). */
  name: string;
  path: string;
  /** false: no requirements.md yet (`text` is ''). */
  exists: boolean;
  text: string;
  mtime?: string;
  /** Where the store keeps history (hosted GitHub): the newest commit that touched the file. */
  lastChange?: { commit: string; by: string; email?: string; at: string; revisions: number };
  /** Whether the caller may save, with the console's Edit title (its faded title when not). */
  edit: { allowed: boolean; title: string };
  [k: string]: unknown;
}

/** GET /api/projects/:slug/requirements (read on Requirements). */
export const projectRequirements = (c: Client, slug: string) => R.requirements<RequirementsView>(c, slug);
/** PUT /api/projects/:slug/requirements: the console's Save, the same body (the whole text, message "Requirements edited"). */
export const updateRequirements = (c: Client, slug: string, text: string) => R.putRequirements<{ ok: boolean; project: string; path: string; mtime: string }>(c, slug, text, words('requirements.saveMessage', 'sdk'));
