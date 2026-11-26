// Memory isolation (M1): the path rules that keep one agent's memory away from every other agent.
// An agent's memory folder is agents/<agent>/memory/ (file mode, and the memory docs of). Nothing but the memory store
// itself reads it: not a step's instructions file, not a knowledge folder source.

/** The shared steps folder: instructions files every agent may use. */
export const SHARED_STEPS_DIR = 'agents/steps';

/** True when a repo-relative path is an agent memory folder or inside one (agents/<agent>/memory/…). JM1: "." and empty
 *  segments are dropped first and letters are compared without case (a case-insensitive disk reads Memory/ as memory/). */
export function isMemoryPath(rel: string): boolean {
  const norm = rel.replace(/\\/g, '/').split('/').filter((p, i) => (p || i === 0) && p !== '.').join('/');
  // M2: a project's shared memory folder (projects/<slug>/memory/…) is a memory folder too.
  return /(^|\/)agents\/[^/]+\/memory(\/|$)/i.test(norm) || /(^|\/)projects\/[^/]+\/memory(\/|$)/i.test(norm);
}

/** JM1: the agent whose memory folder holds a path (agents/<agent>/memory/…, the innermost match), or null. */
export function memoryOwner(rel: string): string | null {
  const norm = rel.replace(/\\/g, '/').split('/').filter((p, i) => (p || i === 0) && p !== '.').join('/');
  // M2: project memory (projects/<slug>/memory/…) is owned by `project:<slug>`, never by an agent.
  const all = [...norm.matchAll(/(?:^|\/)(agents|projects)\/([^/]+)\/memory(?:\/|$)/gi)].sort((a, b) => a.index! - b.index!);
  if (!all.length) return null;
  const last = all[all.length - 1];
  return last[1].toLowerCase() === 'projects' ? `project:${last[2].toLowerCase()}` : last[2].toLowerCase();
}

/** M2: the memory settings of an agent file (agent-file reference, "Memory"):
 *
 *      builder:
 *        memory: local          # on (local | cloud), as before; absent = no memory
 *        memoryProject: true    # also read this project's shared memory (projects/<slug>/memory/); default false
 *        memoryDaily: true      # write one digest a day under memory/daily/; default false
 *
 *  `memoryProject` and `memoryDaily` count only when `memory` is on. */
export interface MemorySettings { on: boolean; project: boolean; daily: boolean }
export function memorySettings(frontmatter: { builder?: Record<string, unknown> } | null | undefined): MemorySettings {
  const b = frontmatter?.builder ?? {};
  const on = !!b.memory;
  const yes = (v: unknown) => v === true || (typeof v === 'string' && ['true', 'yes', 'on'].includes(v.trim().toLowerCase()));
  return { on, project: on && yes(b.memoryProject), daily: on && yes(b.memoryDaily) };
}

/** True when a repo-relative folder would include an agent memory folder: the repo root, agents/, agents/<agent>/, or a
 *  memory folder itself. */
export function containsMemoryFolder(rel: string): boolean {
  const parts = rel.replace(/\\/g, '/').split('/').filter((p) => p && p !== '.');
  if (parts.length === 0) return true;
  if (parts[0] !== 'agents') return isMemoryPath(parts.join('/'));
  if (parts.length <= 2) return true;
  return isMemoryPath(parts.join('/'));
}

export type InstructionsPath = { ok: true; path: string } | { ok: false; error: string };

/** Where a step's `instructions:` file is read from, or why it is refused. A path is relative to the agent file (agents/),
 *  or from the repository root when it starts with "/". Only the agent's own folder (agents/<agent>/) and the shared steps
 *  folder (agents/steps/) are allowed; never ".." and never a memory folder, of this agent or another. */
export function instructionsFilePath(agent: string, agentPath: string, file: string): InstructionsPath {
  const raw = file.trim();
  const refuse = (why: string): InstructionsPath => ({ ok: false, error: `instructions file "${raw}" ${why}; use agents/${agent}/<topic>.md (written ${agent}/<topic>.md) or ${SHARED_STEPS_DIR}/<topic>.md (written steps/<topic>.md)` });
  if (!raw) return refuse('is empty');
  if (raw.includes('\\')) return refuse('may not contain "\\"');
  const parts = raw.split('/');
  if (parts.includes('..')) return refuse('may not contain ".."');
  const dir = agentPath.includes('/') ? agentPath.slice(0, agentPath.lastIndexOf('/')) : '';
  const joined = raw.startsWith('/') ? raw.replace(/^\/+/, '') : (dir ? `${dir}/${raw}` : raw);
  const rel = joined.split('/').filter((p) => p && p !== '.').join('/');
  if (isMemoryPath(rel)) return refuse('is inside a memory folder, which only the memory store reads');
  if (!rel.startsWith(`agents/${agent}/`) && !rel.startsWith(`${SHARED_STEPS_DIR}/`)) return refuse(`is outside the agent's own folder (agents/${agent}/) and the shared steps folder (${SHARED_STEPS_DIR}/)`);
  return { ok: true, path: rel };
}
