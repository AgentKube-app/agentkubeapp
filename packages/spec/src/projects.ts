// Projects: several per organization, each a folder in the organization repository.
//
//   projects/<slug>/project.yaml                         the project: name, type, approval, agents, environments, channels
//   projects/<slug>/requirements.md                      the requirements document (Requirements, the project's first step)
//   projects/<slug>/.agentkubeapp/policy/grants.yaml     self-hosted: the project's roles (project_roles only)
//
// Every path of a project goes through `projectRoot` / `projectPaths` (the project store's one place for paths), so
// moving a project to its own Git repository later (`repo:`, recorded but unused) changes where the root is, not the code.
//
// Agents belong to a project through `project.yaml` `agents:` (a list of agent names, the files stay in agents/). The
// default project (`default: true`, slug `default`, named after the organization) holds every agent no other project
// lists. Two projects never list the same agent (writing such a project.yaml is refused, 409); a repository where they
// do anyway (a hand edit) puts that agent in no project (`CONFLICT_PROJECT`): only organization-wide roles reach it, and
// the projects list carries an alert until one of the files is fixed.
//
//   # projects/open-enrollment-2027/project.yaml
//   name: Open enrollment 2027
//   type: workflow                # requirements | steps | workflow | prompt | task
//   requireApproval: true         # workflow only: steps that change a system wait in the Inbox
//   created: 2026-11-23T10:00:00.000Z
//   agents: [open-enrollment]
//   environments: [dev, prod]     # optional: the environments this project deploys to (all when absent)
//   channels: []                  # optional: channel bindings, e.g. { channel: slack-benefits, agent: open-enrollment }
//   repo: ""                      # optional, unused for now: the project's own Git repository later

import YAML from 'yaml';
import { DEFAULT_PROJECT, roleCan, type AccessGrant, type Area, type Matrix } from './roles.js';

export const PROJECT_TYPES = ['requirements', 'steps', 'workflow', 'prompt', 'task'] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];
/** The header that names the project a call is about (the harness sends it on every call). */
export const PROJECT_HEADER = 'x-agentkubeapp-project';
/** A project slug: lowercase letters, digits and dashes, 1 to 63 characters, as project ids in grants. */
export const PROJECT_SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
export const PROJECTS_DIR = 'projects';
export const PROJECT_FILE = 'project.yaml';
export const REQUIREMENTS_FILE = 'requirements.md';

export interface ChannelBinding { channel: string; agent?: string }
export interface Project {
  slug: string;
  name: string;
  type: ProjectType;
  /** Workflow: steps that change a system wait in the Inbox for a person. */
  requireApproval: boolean;
  created: string;
  /** Agent names (files in agents/). */
  agents: string[];
  /** The organization's default project: every agent no other project lists. */
  default: boolean;
  environments: string[];
  channels: ChannelBinding[];
  /** the project's own Git repository, later. Recorded, unused. */
  repo?: string;
}

/** Where a project's files are (the one place that knows; a project in its own repository changes this only). */
export function projectRoot(slug: string): string {
  if (!PROJECT_SLUG.test(slug)) throw new Error(`invalid project slug "${slug}"`);
  return `${PROJECTS_DIR}/${slug}`;
}
export function projectPaths(slug: string): { root: string; file: string; requirements: string; grants: string } {
  const root = projectRoot(slug);
  return { root, file: `${root}/${PROJECT_FILE}`, requirements: `${root}/${REQUIREMENTS_FILE}`, grants: `${root}/.agentkubeapp/policy/grants.yaml` };
}
/**
 * A workspace path in its one canonical form, as the store resolves it (round 3): percent-encoding decoded, backslashes as
 * slashes, empty and "." segments dropped, ".." applied. null when it climbs out of the workspace (the store refuses it).
 * Every path rule (projects, agents, policy) is matched on this form, never on the path as sent.
 */
export function normalizePath(path: string | null | undefined): string | null {
  let p = String(path ?? '');
  for (let i = 0; i < 3 && /%[0-9a-f]{2}/i.test(p); i++) { try { p = decodeURIComponent(p); } catch { break; } }
  const out: string[] = [];
  for (const seg of p.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (!out.length) return null; out.pop(); continue; }
    out.push(seg);
  }
  return out.join('/');
}
/** The project a workspace path sits in (projects/<slug>/…), or null. */
export function projectOfPath(path: string | null | undefined): string | null {
  // round 4: the canonical key is lowercase (folders mounted from macOS or Windows ignore case)
  const parts = (normalizePath(path) ?? '').toLowerCase().split('/').filter(Boolean);
  if (parts[0] !== PROJECTS_DIR || !parts[1]) return null;
  const slug = parts[1].toLowerCase();
  return PROJECT_SLUG.test(slug) ? slug : null;
}
/** The agent a workspace path belongs to (agents/<name>.md, agents/<name>/…), or null. */
export function agentOfPath(path: string | null | undefined): string | null {
  const parts = (normalizePath(path) ?? '').toLowerCase().split('/').filter(Boolean);
  if (parts[0] !== 'agents' || !parts[1] || parts[1] === 'steps') return null;
  return parts.length === 2 ? (/^(.+)\.md$/i.exec(parts[1])?.[1] ?? null) : parts[1];
}

/** "Open enrollment 2027" → "open-enrollment-2027" (empty when nothing is left). */
export function slugify(name: string): string {
  return String(name ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63).replace(/-+$/, '');
}
export const isProjectType = (x: unknown): x is ProjectType => typeof x === 'string' && (PROJECT_TYPES as readonly string[]).includes(x);

const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean) : []);

/** Parse a project.yaml. Unknown keys are kept by `renderProjectYaml(…, previous)`. Never throws. */
export function parseProjectYaml(text: string | null | undefined, slug: string): { project: Project; errors: string[] } {
  const errors: string[] = [];
  let raw: unknown = {};
  try { raw = text ? YAML.parse(text) ?? {} : {}; } catch (e) { errors.push(`project.yaml: ${(e as Error).message.split('\n')[0]}`); raw = {}; }
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  if (raw !== r) errors.push('project.yaml must be a mapping');
  const type = isProjectType(r.type) ? r.type : 'steps';
  if (r.type !== undefined && !isProjectType(r.type)) errors.push(`type must be one of ${PROJECT_TYPES.join(', ')}`);
  const channels = Array.isArray(r.channels) ? r.channels.flatMap((c): ChannelBinding[] => (c && typeof c === 'object' && typeof (c as { channel?: unknown }).channel === 'string' ? [{ channel: (c as { channel: string }).channel, ...(typeof (c as { agent?: unknown }).agent === 'string' ? { agent: (c as { agent: string }).agent } : {}) }] : [])) : [];
  const project: Project = {
    slug,
    name: typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 120) : slug,
    type,
    requireApproval: type === 'workflow' && r.requireApproval === true,
    created: typeof r.created === 'string' ? r.created : r.created instanceof Date ? r.created.toISOString() : '',
    agents: [...new Set(strList(r.agents))],
    default: r.default === true,
    environments: strList(r.environments),
    channels,
    ...(typeof r.repo === 'string' && r.repo.trim() ? { repo: r.repo.trim() } : {}),
  };
  return { project, errors };
}

const KEY_ORDER = ['name', 'type', 'requireApproval', 'default', 'created', 'agents', 'environments', 'channels', 'repo'];
/** project.yaml text for a project; `previous` keeps the keys this file does not know (team, notes…). */
export function renderProjectYaml(p: Project, previous?: string | null): string {
  let extra: Record<string, unknown> = {};
  try { const prev = previous ? YAML.parse(previous) : null; if (prev && typeof prev === 'object' && !Array.isArray(prev)) extra = Object.fromEntries(Object.entries(prev).filter(([k]) => !KEY_ORDER.includes(k))); } catch { extra = {}; }
  const doc: Record<string, unknown> = {
    name: p.name,
    type: p.type,
    ...(p.type === 'workflow' ? { requireApproval: p.requireApproval } : {}),
    ...(p.default ? { default: true } : {}),
    created: p.created,
    agents: p.agents,
    ...(p.environments.length ? { environments: p.environments } : {}),
    ...(p.channels.length ? { channels: p.channels } : {}),
    repo: p.repo ?? '',
    ...extra,
  };
  const head = `# ${p.name} (AgentKubeApp project). Agents listed here belong to this project${p.default ? '; as the default project it also holds every agent no other project lists' : ''}.\n# repo: the project's own Git repository, later (unused for now).\n`;
  return head + YAML.stringify(doc, { lineWidth: 0 });
}

/** Where an agent listed by two projects is (never a slug: no project role reaches it, organization roles do). */
export const CONFLICT_PROJECT = '!conflict';
/** The project an agent belongs to: the non-default project that lists it, else the default project; listed by two or
 *  more: `CONFLICT_PROJECT` (fail closed). */
export function projectOfAgent(projects: Pick<Project, 'slug' | 'agents' | 'default'>[], agent: string): string {
  const own = projects.filter((p) => !p.default && p.agents.includes(agent));
  if (own.length > 1) return CONFLICT_PROJECT;
  return own[0]?.slug ?? projects.find((p) => p.default)?.slug ?? DEFAULT_PROJECT;
}
/** Agents listed by more than one non-default project, with those projects (an alert). */
export function agentConflicts(projects: Pick<Project, 'slug' | 'agents' | 'default'>[]): Array<{ agent: string; projects: string[] }> {
  const by = new Map<string, string[]>();
  for (const p of projects) if (!p.default) for (const a of p.agents) by.set(a, [...(by.get(a) ?? []), p.slug]);
  return [...by].filter(([, ps]) => ps.length > 1).map(([agent, ps]) => ({ agent, projects: ps.sort() }));
}

/** The areas whose read shows a project's work: an organization role with read on any of them sees every project. */
const PROJECT_AREAS: readonly Area[] = ['requirements', 'agents', 'tests', 'deploy', 'golive', 'conversations', 'repository'];
/**
 * who sees a project. A role on the project shows it; an organization role shows every project when it reads any
 * of the project areas (Billing, with Settings only, sees none). `all`: no roles apply (an unlicensed runtime, an api key).
 */
export function canSeeProject(grants: AccessGrant[] | 'all', slug: string, matrix?: Matrix): boolean {
  if (grants === 'all') return true;
  return grants.some((g) => (g.scope === 'project' ? g.project === slug : PROJECT_AREAS.some((a) => roleCan(g.role, a, 'read', matrix))));
}

/** The project a call names: the path's own (/api/projects/<slug>), else the header (or ?project=), else null. */
export function explicitProject(path: string, header: string | null | undefined, query?: string | null): string | null {
  const m = /^\/api\/projects\/([^/?#]+)/.exec(path);
  const raw = m ? decodeURIComponent(m[1]) : (header ?? '').trim() || (query ?? '').trim();
  const v = raw.toLowerCase();
  return v && PROJECT_SLUG.test(v) ? v : null;
}

// ---- new projects: the first files -----------------------------------------------------------------------------------

/** The requirements document a new project starts with. `example`: the design's open enrollment sample. */
export function requirementsTemplate(o: { name: string; type: ProjectType; agent: string; example?: boolean }): string {
  if (o.example) {
    return `# ${o.name} · Requirements

Version v0.1 · draft. Edit this document; when it is agreed, build the agent from it.

## 1. Overview
An assistant that helps employees choose and confirm their benefits during open enrollment, and hands complex cases to HR Benefits.

## 2. Scope
In scope: medical, dental and vision plan questions, plan comparison, enrollment status, deadlines. Out of scope: payroll changes and leave.

## 3. Data sources
The 2027 benefits guide and plan summaries (knowledge), and the enrollment system (read only).

## 4. Guardrails
- Never give tax or legal advice.
- Never change an election without the employee's confirmation.

## 5. Hand-offs
Life events, appeals and anything the guide does not answer go to HR Benefits through the Inbox.

## 6. Test cases
1. Compare two medical plans for a family of four.
2. Ask for the enrollment deadline.
3. Report a life event (a new child): hand off to HR Benefits.

## 7. Agents
- ${o.agent}

## 8. Open questions
- Who approves the final plan comparisons text?
`;
  }
  return `# ${o.name} · Requirements

Version v0.1 · draft. Write what the project must do; when it is agreed, build the agent from it.

## 1. Overview
What the project is for, and who uses it.

## 2. Scope
In scope:
Out of scope:

## 3. Data sources

## 4. Guardrails

## 5. Hand-offs

## 6. Test cases

## 7. Agents
- ${o.agent}

## 8. Open questions
`;
}

/** The first agent's file for a project type (Empty or the Example). It parses as a valid agent file. */
export function firstAgentFile(o: { agent: string; type: ProjectType; requireApproval?: boolean; example?: boolean; project: string }): string {
  const ex = !!o.example;
  const desc: Record<ProjectType, string> = {
    requirements: ex ? 'Answers open enrollment questions, built from the project requirements' : `First agent of ${o.project}, built from its requirements`,
    steps: ex ? 'Guides employees through open enrollment in ordered steps' : `First agent of ${o.project}`,
    workflow: ex ? 'Moves enrollment changes through the enrollment system' : `First agent of ${o.project}: a workflow`,
    prompt: ex ? 'Answers open enrollment questions from the benefits guide' : `First agent of ${o.project}: one instruction`,
    task: ex ? 'Reminds employees about the enrollment deadline' : `First agent of ${o.project}: runs on a schedule`,
  };
  const builderType: Record<ProjectType, string> = { requirements: 'custom', steps: 'intake', workflow: 'workflow', prompt: 'support', task: 'scheduler' };
  const approval = o.type === 'workflow' && o.requireApproval;
  const fm = [
    '---',
    `name: ${o.agent}`,
    `description: ${JSON.stringify(desc[o.type])}`,
    'model: default',
    'builder:',
    `  type: ${builderType[o.type]}`,
    '  memory: local',
    '  channels: [chat]',
    ...(approval ? ['  approval: required'] : []),
    ...(o.type === 'task' ? ['# schedules: add one when it is ready, e.g. [{ id: weekly, cron: "0 9 * * 1", say: "Send the weekly reminder" }]'] : []),
    '---',
    '',
  ];
  const guard = ['# Guardrails', ...(approval ? ['- Before any step changes a system, a team member approves it in the Inbox.'] : []), ex ? '- Never give tax or legal advice.' : '- Stay on the topic of this project.', ''];
  let steps: string[];
  switch (o.type) {
    case 'prompt':
      steps = ['# Step 1: Answer', 'mode: autonomous', ex ? 'Answer questions about open enrollment from the benefits guide. If the guide does not say, say so.' : 'Answer the question using the knowledge this agent may use. If it is not there, say so.', '- else -> resolve'];
      break;
    case 'task':
      steps = ['# Step 1: Run the task', 'mode: autonomous', ex ? 'Write a short reminder of the open enrollment deadline and what to bring.' : 'Do the scheduled task and write the result as a file.', '- else -> resolve'];
      break;
    case 'workflow':
      steps = [
        '# Step 1: Collect the request', 'mode: guided', ex ? 'Ask for the employee ID and the enrollment change they want.' : 'Ask what needs to change and collect what the next step needs.', '- capture: request', '- else -> step 2', '',
        '# Step 2: Make the change', 'mode: guided', approval ? 'Hand the change to a team member to approve before it is made.' : 'Make the change in the system and confirm it.', ...(approval ? ['- else -> handoff'] : ['- else -> resolve']),
      ];
      break;
    default:
      steps = [
        '# Step 1: Greet', 'mode: guided', ex ? 'Say hello and ask which benefit they want to look at.' : 'Say hello and ask what they need.', '- capture: need', '- else -> step 2', '',
        '# Step 2: Help', 'mode: guided', ex ? 'Explain the plan options and confirm the choice before ending.' : 'Help with what they asked for.', '- else -> resolve',
      ];
  }
  return [...fm, ...guard, ...steps, ''].join('\n');
}

/** The default project for an organization that has none yet (the migration's project.yaml). */
export function defaultProject(name: string, agents: string[], created: string): Project {
  return { slug: DEFAULT_PROJECT, name: name.trim() || 'Default project', type: 'steps', requireApproval: false, created, agents: [...agents].sort(), default: true, environments: [], channels: [], repo: '' };
}
