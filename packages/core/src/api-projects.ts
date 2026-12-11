// Step 3C: a project's settings (PATCH /api/projects/:slug), as the console's client calls it: its name, type, human
// approval, environments and agents. Team write on the project; every check and refusal is the server's.
import type { Client } from './client.js';
import * as R from './http/routes.js';

/** What a project change may set (only what is given changes). */
export interface ProjectPatch { name?: string; type?: string; requireApproval?: boolean; environments?: string[]; agents?: string[]; repo?: string }
/** PATCH /api/projects/:slug: the project as saved. */
export const updateProject = (c: Client, slug: string, patch: ProjectPatch) => R.updateProject<{ project: Record<string, unknown> }>(c, slug, patch);
