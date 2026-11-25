// Gallery's "Create this agent": the plan of names, the clash check and the files to write. Pure, shared by the
// harness (what to show) and the gateway (what it writes, POST /api/catalog/create). Nothing existing is overwritten: a
// name already taken must be renamed first (a tool or skill whose file is exactly the same is reused), and every write
// is create-only on the store, so a file made meanwhile is refused, not replaced.
import { agentFilePath, skillFilePath, toolFilePath, type CatalogTemplateBody } from './catalog.js';

export const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/** What to call each thing in this project: the agent, and each tool and skill that has a file (original → new). */
export interface CreatePlan { agent: string; tools: Record<string, string>; skills: Record<string, string> }
/** free: nothing there; same: the very same file is already there (reused, not written); taken: another file has the name. */
export type NameState = 'free' | 'same' | 'taken' | 'invalid';
export interface PlanCheck { agent: NameState; tools: Record<string, NameState>; skills: Record<string, NameState>; ok: boolean }

const withFile = (b: CatalogTemplateBody, kind: 'tool' | 'skill') => b.files.filter((f) => f.path.startsWith(kind === 'tool' ? 'tools/' : 'skills/')).map((f) => f.path.split('/')[1]);
const fileOf = (b: CatalogTemplateBody, path: string) => b.files.find((f) => f.path === path)?.content ?? '';

export function initialPlan(b: CatalogTemplateBody): CreatePlan {
  return { agent: b.agent, tools: Object.fromEntries(withFile(b, 'tool').map((t) => [t, t])), skills: Object.fromEntries(withFile(b, 'skill').map((s) => [s, s])) };
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const setName = (text: string, to: string) => text.replace(/^(---\r?\n[\s\S]*?^name:[ \t]*)["']?[^\r\n"']*["']?[ \t]*$/m, `$1${to}`);

/** The agent file with its new name and the renamed tools and skills (frontmatter lists and rules, and `do <tool>(…)`). */
export function renameAgentFile(text: string, to: string, tools: Record<string, string>, skills: Record<string, string>): string {
  let out = setName(text, to);
  const m = /^(---\r?\n)([\s\S]*?)(\r?\n---)/.exec(out);
  let front = m ? m[2] : '';
  let body = m ? out.slice(m[0].length) : out;
  for (const [from, next] of [...Object.entries(tools), ...Object.entries(skills)]) {
    if (from === next) continue;
    front = front.replace(new RegExp(`^(\\s*-\\s*)["']?${esc(from)}["']?\\s*$`, 'gm'), `$1${next}`).replace(new RegExp(`^(\\s+)["']?${esc(from)}((?:\\.[A-Za-z0-9_-]+)?)["']?(\\s*:)`, 'gm'), `$1${next}$2$3`);
  }
  for (const [from, next] of Object.entries(tools)) if (from !== next) body = body.replace(new RegExp(`(\\bdo\\s+)${esc(from)}(?=[.(\\s])`, 'g'), `$1${next}`);
  for (const [from, next] of Object.entries(skills)) if (from !== next) body = body.replace(new RegExp(`(\\bskill:\\s*)${esc(from)}\\b`, 'g'), `$1${next}`);
  if (m) out = `${m[1]}${front}${m[3]}${body}`;
  return out;
}
/** A tool's or skill's file under its new name. */
export const renameNamedFile = (text: string, to: string) => setName(text, to);

/** Whether each name can be used in this project. `read` answers a file's content, or null when there is none. */
export async function checkPlan(b: CatalogTemplateBody, p: CreatePlan, read: (path: string) => Promise<string | null>): Promise<PlanCheck> {
  const state = async (path: string, mine: string, valid: boolean, reuse: boolean): Promise<NameState> => {
    if (!valid) return 'invalid';
    const cur = await read(path);
    if (cur === null) return 'free';
    return reuse && cur === mine ? 'same' : 'taken';
  };
  const agent = await state(agentFilePath(p.agent), '', NAME_RE.test(p.agent), false);
  const tools: Record<string, NameState> = {}; const skills: Record<string, NameState> = {};
  for (const [from, to] of Object.entries(p.tools)) tools[from] = await state(toolFilePath(to), renameNamedFile(fileOf(b, toolFilePath(from)), to), NAME_RE.test(to), true);
  for (const [from, to] of Object.entries(p.skills)) skills[from] = await state(skillFilePath(to), renameNamedFile(fileOf(b, skillFilePath(from)), to), NAME_RE.test(to), true);
  const okAll = (s: NameState) => s === 'free' || s === 'same';
  return { agent, tools, skills, ok: okAll(agent) && Object.values(tools).every(okAll) && Object.values(skills).every(okAll) };
}

/** The files to write, tools and skills first and the agent last (skipping those already there and the same). */
export function planFiles(b: CatalogTemplateBody, p: CreatePlan, check: PlanCheck): Array<{ path: string; content: string }> {
  const out: Array<{ path: string; content: string }> = [];
  for (const [from, to] of Object.entries(p.tools)) if (check.tools[from] === 'free') out.push({ path: toolFilePath(to), content: renameNamedFile(fileOf(b, toolFilePath(from)), to) });
  for (const [from, to] of Object.entries(p.skills)) if (check.skills[from] === 'free') out.push({ path: skillFilePath(to), content: renameNamedFile(fileOf(b, skillFilePath(from)), to) });
  out.push({ path: agentFilePath(p.agent), content: renameAgentFile(fileOf(b, agentFilePath(b.agent)), p.agent, p.tools, p.skills) });
  return out;
}
