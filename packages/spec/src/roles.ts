// Roles and access. The v3 design's own "Roles and permissions" screen is the table: 13 roles, 14 areas,
// read / write (create, edit, approve) / delete per cell. Since the matrix is not hard-coded here: it is read from the
// signed roles policy (`.agentkubeapp/policy/roles.md`, policy.ts), and the AgentKubeApp default, signed, is compiled in
// (policy-default.ts) as the fallback. ROLE_MATRIX is that default; a runtime that verified another policy passes its
// matrix along (`effectiveAccess(…, matrix)`, carried on EffectiveAccess as `matrix`). Used by the account service
// (members, groups, project roles), the engine (every /api route) and the harness (what to fade, and why).
//
// A person may hold several roles (org roles, project roles, group roles); the union applies. Additions to the design:
//   - production deploys: Deploy write on a production environment also needs one of Owner, Admin, Release manager or
//     Infrastructure (Developer "deploys to dev"); the design's "approve prod with a second person" is `inbox.twoApprover`;
//   - Team write at organization level (members, groups, claim mappings) comes only from organization-level grants;
//     only an Owner grants or removes the Owner and Billing roles; plan, billing and the account stay with Owners;
//   - the Inbox follows hand-off team membership (teams.yaml), whatever the role, as today.

import { AREAS, PM_SECTIONS, ROLES, ROLE_LABELS, type Area, type AreaPermissions, type Cell, type Matrix, type Role } from './roles-base.js';
import { decodeMatrix, parseRolesMd, type RolesPolicy } from './policy.js';
import { DEFAULT_ROLES_MD } from './policy-default.js';
export { AREAS, PM_SECTIONS, ROLES, ROLE_LABELS, type Area, type AreaPermissions, type Cell, type Matrix, type Role };

/** The compiled-in AgentKubeApp default policy, parsed (its signature is checked by node.ts `imageDefault` at start and by
 *  the tests). It must parse: a build that breaks it fails here, at load. */
export const DEFAULT_POLICY: RolesPolicy = (() => {
  const p = parseRolesMd(DEFAULT_ROLES_MD);
  if (!p.ok) throw new Error(`the compiled-in roles policy does not parse: ${p.error}`);
  return p.policy;
})();

/** The design's matrix (`PM`) as the default policy has it: one 3-letter cell per area, r / w / d or '-'. */
export const PM: Record<string, string> = Object.fromEntries(DEFAULT_POLICY.roles.map((r) => [r.label, r.cells.join(' ')]));

/** Stored before the design's matrix (task R round 1, and `member` from before roles): read as their new role. */
export type LegacyRole = 'member' | 'release';
const LEGACY: Record<string, Role> = { member: 'developer', release: 'release-manager' };

/** The design's one-line descriptions, as the default policy has them. */
export const ROLE_DESCRIPTIONS: Record<Role, string> = Object.fromEntries(DEFAULT_POLICY.roles.map((r) => [r.id, r.description])) as Record<Role, string>;

export const AREA_LABELS: Record<Area, string> = Object.fromEntries(AREAS.map((a, i) => [a, PM_SECTIONS[i]])) as Record<Area, string>;
export type Op = 'read' | 'write' | 'delete';
const OP_LETTER: Record<Op, string> = { read: 'r', write: 'w', delete: 'd' };

/** The matrix by role id and area: the compiled-in default policy's. */
export const ROLE_MATRIX: Matrix = DEFAULT_POLICY.matrix;
/** Production deploys: Deploy write on a production environment also needs one of these. */
export const PROD_DEPLOY_ROLES: readonly Role[] = ['owner', 'admin', 'release-manager', 'infrastructure'];
/** Only an Owner grants or removes these roles (Admin is "not billing"). */
export const OWNER_GRANTED_ROLES: readonly Role[] = ['owner', 'billing'];
/** The organization's own members, groups and claim mappings: Team write at organization level from one of these. The
 *  matrix gives Project manager Team write too, which its description limits to "team of the project" (project roles). */
export const ORG_TEAM_ROLES: readonly Role[] = ['owner', 'admin'];
export const INBOX_RULE = 'Inbox: pick up, reply and decide follow membership of the hand-off team (teams.yaml), whatever the role.';
/** The default project every organization has until projects exist (`projects.multiple` is off). */
export const DEFAULT_PROJECT = 'default';

/** Highest first: the role shown when a person holds several. */
const RANK: Role[] = ['owner', 'admin', 'developer', 'project-manager', 'builder', 'infrastructure', 'release-manager', 'business-analyst', 'qa', 'stakeholder', 'security', 'viewer', 'billing'];

export const isRole = (x: unknown): x is Role => typeof x === 'string' && (ROLES as readonly string[]).includes(x);
export const isArea = (x: unknown): x is Area => typeof x === 'string' && (AREAS as readonly string[]).includes(x);

/** A stored or sent role: an id, a design label ("Release manager"), or a legacy value (member → developer, release →
 *  release-manager). Anything else is null. */
export function normalizeRole(x: unknown): Role | null {
  const v = typeof x === 'string' ? x.trim().toLowerCase().replace(/[\s_]+/g, '-') : '';
  if (v in LEGACY) return LEGACY[v];
  return isRole(v) ? v : null;
}
/** Several roles (an array, or one role), normalized, unknown ones dropped, no duplicates, highest first. */
export function normalizeRoles(x: unknown): Role[] {
  const list = Array.isArray(x) ? x : x === undefined || x === null || x === '' ? [] : [x];
  return sortRoles(list.map(normalizeRole).filter((r): r is Role => !!r));
}
export const sortRoles = (roles: Iterable<Role>): Role[] => [...new Set(roles)].sort((a, b) => RANK.indexOf(a) - RANK.indexOf(b));
export function highestRole(roles: Iterable<Role | null | undefined>): Role | null {
  return sortRoles([...roles].filter((r): r is Role => !!r))[0] ?? null;
}

const NONE: Cell = '---';
const merge = (a: Cell, b: Cell): Cell => ['r', 'w', 'd'].map((l, i) => (a[i] === l || b[i] === l ? l : '-')).join('');
/** The union of some roles' cells, per area. */
export function permissionsFor(roles: Iterable<Role | null | undefined>, matrix: Matrix = ROLE_MATRIX): AreaPermissions {
  const out = Object.fromEntries(AREAS.map((a) => [a, NONE])) as AreaPermissions;
  for (const r of roles) if (r) for (const a of AREAS) out[a] = merge(out[a], matrix[r][a]);
  return out;
}
export const cellCan = (cell: Cell | undefined, op: Op): boolean => !!cell && cell.includes(OP_LETTER[op]);
export const roleCan = (role: Role, area: Area, op: Op, matrix: Matrix = ROLE_MATRIX): boolean => cellCan(matrix[role][area], op);

/** One grant: an organization role (the person's own, or a group's), or a role on one project (the person's or a group's). */
export interface AccessGrant { role: Role; scope: 'org' | 'project'; via: 'member' | 'group'; project?: string; group?: string }

export interface EffectiveAccess {
  /** Every role that applies on this project, highest first. */
  roles: Role[];
  /** The highest of them: what the user menu shows. */
  role: Role | null;
  /** Organization-level roles (own and groups'), highest first, and the highest. */
  orgRoles: Role[];
  orgRole: Role | null;
  project: string;
  /** Area → "rwd" cell, the union over `roles`. */
  permissions: AreaPermissions;
  /** Area → cell from organization-level grants only (members, groups and claim mappings are managed with these). */
  orgPermissions: AreaPermissions;
  /** Deploy write may reach production (one of PROD_DEPLOY_ROLES applies). */
  prodDeploy: boolean;
  grants: AccessGrant[];
  /** The verified policy's matrix these were worked out with, when it is not the compiled-in default (grant limits and
   *  visibility then use it too). */
  matrix?: Matrix;
}

export function effectiveAccess(grants: AccessGrant[], project: string = DEFAULT_PROJECT, matrix: Matrix = ROLE_MATRIX): EffectiveAccess {
  const applies = grants.filter((g) => g.scope === 'org' || g.project === project);
  const roles = sortRoles(applies.map((g) => g.role));
  const orgRoles = sortRoles(applies.filter((g) => g.scope === 'org').map((g) => g.role));
  return {
    roles, role: roles[0] ?? null, orgRoles, orgRole: orgRoles[0] ?? null, project,
    permissions: permissionsFor(roles, matrix), orgPermissions: permissionsFor(orgRoles, matrix),
    prodDeploy: roles.some((r) => PROD_DEPLOY_ROLES.includes(r)), grants: applies,
    ...(matrix !== ROLE_MATRIX ? { matrix } : {}),
  };
}

/** Access from roles alone, all at organization level (a session's own role, or an older frontend's header). */
export const accessFromRoles = (roles: Role[], project: string = DEFAULT_PROJECT, matrix: Matrix = ROLE_MATRIX): EffectiveAccess => effectiveAccess(roles.map((role) => ({ role, scope: 'org', via: 'member' })), project, matrix);

/**
 * Grant limits (step 4R round 3): what a grantor may give or take away, on every grant path (an organization member's
 * roles, project roles, groups and their roles or members, claim mappings to a role or a group):
 *   - Owner and Billing: only an Owner (Admin is "not billing");
 *   - Admin: only an Owner or an Admin;
 *   - any other role: every cell of the role within the grantor's own permissions at that scope (organization grants are
 *     measured against organization-level permissions, project grants against the project's), and Release manager or
 *     Infrastructure (production deploys) only by a grantor who may deploy to production.
 * Changing one's own roles or grants is refused separately by the account service. Answers null when allowed, else why.
 */
export function grantRefusal(grantor: Pick<EffectiveAccess, 'orgRoles' | 'permissions' | 'orgPermissions' | 'prodDeploy' | 'matrix'>, roles: Iterable<Role>, scope: 'org' | 'project'): { role: Role; reason: string } | null {
  const M = grantor.matrix ?? ROLE_MATRIX;
  const perms = scope === 'org' ? grantor.orgPermissions : grantor.permissions;
  const prod = scope === 'org' ? grantor.orgRoles.some((r) => PROD_DEPLOY_ROLES.includes(r)) : grantor.prodDeploy;
  for (const role of roles) {
    if (OWNER_GRANTED_ROLES.includes(role)) { if (!grantor.orgRoles.includes('owner')) return { role, reason: `only an Owner grants or removes ${ROLE_LABELS[role]}` }; continue; }
    if (role === 'admin') { if (!grantor.orgRoles.some((r) => r === 'owner' || r === 'admin')) return { role, reason: 'only an Owner or an Admin grants or removes Admin' }; continue; }
    const over = AREAS.find((a) => [...M[role][a]].some((l) => l !== '-' && !perms[a].includes(l)));
    if (over) return { role, reason: `${ROLE_LABELS[role]} has ${M[role][over]} on ${AREA_LABELS[over]}, more than your ${perms[over]}` };
    if (PROD_DEPLOY_ROLES.includes(role) && !prod) return { role, reason: `${ROLE_LABELS[role]} deploys to production, which you cannot` };
  }
  return null;
}

/** visibility: a project role sees all of that project's work; organization roles see every project's. `area` is the
 *  part being looked at (Conversations by default). */
export function canSee(access: Pick<EffectiveAccess, 'grants' | 'matrix'>, opts: { project?: string; area?: Area } = {}): boolean {
  const project = opts.project ?? DEFAULT_PROJECT; const area = opts.area ?? 'conversations';
  return access.grants.some((g) => (g.scope === 'org' || g.project === project) && roleCan(g.role, area, 'read', access.matrix));
}

/** What a request needs: an operation on an area; `prod` when it deploys to production. */
export interface Need { area: Area; op: Op; prod?: boolean }
export const needKey = (n: Need): string => `${n.area}.${n.op}`;

/** Whether access covers a need (production deploys also need `prodDeploy`). */
export function allows(access: Pick<EffectiveAccess, 'permissions' | 'prodDeploy'>, n: Need): boolean {
  return cellCan(access.permissions[n.area], n.op) && (!n.prod || access.prodDeploy);
}

/** The design's faded-control title: "<label> · needs <write|delete> on <Area> (you are <Role>)". */
export function refusalText(label: string, n: Need, roles: Role[]): string {
  const you = roles.length ? roles.map((r) => ROLE_LABELS[r]).join(', ') : 'not a member';
  return `${label} · needs ${n.op} on ${AREA_LABELS[n.area]}${n.prod ? ' in production' : ''} (you are ${you})`;
}

// ---- production ------------------------------------------------------------------------------------------------------

const PROD_WORDS = new Set(['prod', 'production', 'prd', 'live']);
const PROD_TAG_KEYS = ['tier', 'env', 'environment', 'stage'];
/**
 * Whether an environment is production (task R round 1, kept by). Today's environment data is a name (control
 * `environments`, a runtime's AGENTKUBEAPP_ENVIRONMENT tag, `environments/<name>.yaml`) and the key:value tags given to it:
 *   - the name is prod, production, prd or live, or starts or ends with one of them as a word (prod-eu, eu-prod, live-2);
 *   - or a tag tier, env, environment or stage says prod, production, prd or live; or a tag `prod` says true or yes;
 *   - an environment with no name counts as production (the safe side).
 */
export function isProdEnvironment(name: string | null | undefined, tags?: Record<string, string> | null): boolean {
  const n = String(name ?? '').trim().toLowerCase();
  if (!n) return true;
  const words = n.split(/[^a-z0-9]+/).filter(Boolean);
  if (PROD_WORDS.has(n) || (words.length && (PROD_WORDS.has(words[0]) || PROD_WORDS.has(words[words.length - 1])))) return true;
  for (const [k, v] of Object.entries(tags ?? {})) {
    const key = k.trim().toLowerCase(); const val = String(v).trim().toLowerCase();
    if (PROD_TAG_KEYS.includes(key) && PROD_WORDS.has(val)) return true;
    if (key === 'prod' && (val === 'true' || val === 'yes')) return true;
  }
  return false;
}
/** Deploy write (or delete) on an environment. */
export const deployNeed = (name: string | null | undefined, op: Op = 'write', tags?: Record<string, string> | null): Need => ({ area: 'deploy', op, ...(isProdEnvironment(name, tags) ? { prod: true } : {}) });

// ---- the engine's routes ---------------------------------------------------------------------------------------------

/** A workspace path as the store resolves it ("." and ".." applied); null when it climbs out. */
function resolvePath(path: string | null | undefined): string | null {
  const parts: string[] = [];
  // round 3: percent-encoding decoded first (projects.ts normalizePath), so every spelling of a path needs the same
  for (const seg of (() => { let p = String(path ?? ''); for (let i = 0; i < 3 && /%[0-9a-f]{2}/i.test(p); i++) { try { p = decodeURIComponent(p); } catch { break; } } return p; })().trim().replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (!parts.length) return null; parts.pop(); continue; }
    parts.push(seg);
  }
  return parts.join('/');
}

/**
 * The area a workspace file belongs to (folder names match exactly):
 *   agents/**                                   Agents
 *   knowledge/**, knowledge.yaml                 Knowledge
 *   skills/**                                   Skills
 *   tools/**, .mcp.json                          MCP and tools
 *   memory/**                                   Memory
 *   tests/**                                    Tests
 *   requirements/**, REQUIREMENTS.md             Requirements
 *   projects/<slug>/requirements.md             Requirements; projects/<slug>/project.yaml: Team
 *   projects/<slug>/environments/, golive/, channels.yaml   Deploy, Go live, Channels (R4: the project's own)
 *   environments/<name>.yaml or /<name>/**, deploy/**   Deploy (production by the environment's name)
 *   channels/**, channels.yaml                   Channels
 *   widget.yaml, golive/**                       Go live
 *   teams.yaml                                  Team
 *   providers.yaml, runtime.yaml, .env*          Settings (providers, API keys, domains, secrets)
 *   anything else (AGENTS.md, files/**, …)       Repository
 */
export function fileArea(path: string | null | undefined): { area: Area; env?: string } {
  // round 4: matched on the lowercase form too (a case-insensitive folder writes Agents/x.md into agents/x.md)
  const p = resolvePath(path)?.toLowerCase() ?? null;
  if (p === null || !p) return { area: 'repository' };
  const parts = p.split('/'); const lower = p.toLowerCase();
  if (lower === 'runtime.yaml' || lower === 'runtime.yml' || lower === 'providers.yaml' || lower === 'providers.yml' || parts.some((s) => /^\.env(\..*)?$/i.test(s))) return { area: 'settings' };
  if (/^agents\//.test(p)) return { area: 'agents' };
  if (/^knowledge\//.test(p) || p === 'knowledge.yaml') return { area: 'knowledge' };
  if (/^skills\//.test(p)) return { area: 'skills' };
  if (/^tools\//.test(p) || p === '.mcp.json') return { area: 'mcp' };
  if (/^memory\//.test(p)) return { area: 'memory' };
  if (/^tests\//.test(p)) return { area: 'tests' };
  // a project's folder (projects.ts): its requirements, its project.yaml (Team: who and what is in the project), the rest
  if (/^projects\/[^/]+\/requirements\.md$/i.test(p)) return { area: 'requirements' };
  if (/^projects\/[^/]+\/project\.ya?ml$/i.test(p)) return { area: 'team' };
  // R4: a project's own environments, go-live and channels (projects/<slug>/…, its repository's root) are Deploy, Go live
  // and Channels exactly as the organization's are
  const own = /^projects\/[^/]+\/(.+)$/.exec(p)?.[1];
  if (own !== undefined) {
    const penv = /^environments\/([^/]+?)(\.ya?ml)?(\/|$)/.exec(own);
    if (penv) return { area: 'deploy', env: penv[1] };
    if (/^channels\//.test(own) || own === 'channels.yaml') return { area: 'channels' };
    if (/^golive\//.test(own) || own === 'widget.yaml') return { area: 'golive' };
  }
  if (/^requirements\//.test(p) || p === 'requirements.md') return { area: 'requirements' };
  const env = /^environments\/([^/]+?)(\.ya?ml)?(\/|$)/.exec(p);
  if (env) return { area: 'deploy', env: env[1] };
  if (/^deploy\//.test(p)) return { area: 'deploy', env: '' };
  if (/^channels\//.test(p) || p === 'channels.yaml') return { area: 'channels' };
  if (/^golive\//.test(p) || p === 'widget.yaml') return { area: 'golive' };
  if (p === 'teams.yaml') return { area: 'team' };
  return { area: 'repository' };
}
/** What writing (PUT, apply) or deleting a file needs. */
export function fileNeed(path: string | null | undefined, op: Op, content?: string): Need {
  const f = fileArea(path);
  if (f.env === undefined) return { area: f.area, op };
  // JR45 (R4): a project environment that `uses:` a production shared target runs in production, whatever its own name
  // (`content`: the file as written, or the diff that adds the line)
  const uses = typeof content === 'string' ? /^[+ ]?uses:[ \t]*["']?([^\s"'#]+)/m.exec(content)?.[1] : undefined;
  return uses && isProdEnvironment(uses) ? { area: 'deploy', op, prod: true } : deployNeed(f.env, op);
}

/** Routes whose body names what they act on, so the engine reads it before deciding. */
export function needsBody(method: string, path: string): boolean {
  const m = method.toUpperCase();
  // JR45: a project environment file's write is read too (its `uses:` may name a production target)
  return (m === 'POST' && (path === '/api/files/apply' || path === '/api/org/bundles')) || (m === 'PUT' && /^\/api\/files\/.*environments/i.test(path));
}

type Rule = [methods: string, pattern: RegExp, need: Need | null | ((m: RegExpExecArray, body: Record<string, unknown>, method: string) => Need | null)];
const W = (area: Area): Need => ({ area, op: 'write' });
const D = (area: Area): Need => ({ area, op: 'delete' });
const R = (area: Area): Need => ({ area, op: 'read' });
const dec = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

/**
 * The route → area table (first match wins). `null`: any member (sign-in, the shell's status calls, the Inbox, which
 * follows hand-off team membership). Reads need read on their area; unlisted writes need Repository write, unlisted
 * reads Repository read.
 */
export const ROUTE_TABLE: readonly Rule[] = [
  ['*', /^\/api\/auth(\/|$)/, null],
  // the roles policy: any member reads it; sync, import and pending carry their own Owner / Admin checks
  ['*', /^\/api\/policy(\/|$)/, null],
  // Gallery: the snapshot and Create check the caller's roles on the agent's own project and the target project
  ['POST', /^\/api\/catalog\/(snapshot|create)$/, null],
  ['*', /^\/api\/inbox(\/|$)/, null],
  ['GET', /^\/api\/(health|version|features|services|runtime-config|folder|models)$/, null],
  // projects: anyone lists and opens the projects they can see (filtered by the server); creating one is the organization's
  // Owner or Admin (checked in the route too), changing one is Team write on that project (a Project manager runs theirs)
  // R1: where a project is kept (its own repository's pointer): Repository read; changing it is Repository write on that
  // project, and the route itself allows only a Project manager or Developer of the project, or the organization's Owner or Admin
  ['GET', /^\/api\/projects\/[^/]+\/repo$/, R('repository')],
  // R2: the repositories a project may be connected to (the route itself also needs Project manager or Developer)
  ['GET', /^\/api\/projects\/[^/]+\/repo\/choices$/, R('repository')],
  ['*', /^\/api\/projects\/[^/]+\/repo$/, W('repository')],
  ['GET', /^\/api\/projects(\/[^/]+)?$/, null],
  ['POST', /^\/api\/projects$/, W('team')],
  ['PATCH', /^\/api\/projects\/[^/]+$/, W('team')],
  // files: by path
  ['POST', /^\/api\/files\/apply$/, (_m, b) => fileNeed(typeof b.path === 'string' ? b.path : '', 'write', typeof b.content === 'string' ? b.content : typeof b.diff === 'string' ? b.diff : undefined)],
  ['GET', /^\/api\/files\/(.+)$/, (m) => ({ area: fileArea(dec(m[1])).area, op: 'read' })],
  ['PUT', /^\/api\/files\/(.+)$/, (m, b) => fileNeed(dec(m[1]), 'write', typeof b.content === 'string' ? b.content : undefined)],
  ['DELETE', /^\/api\/files\/(.+)$/, (m) => fileNeed(dec(m[1]), 'delete')],
  ['GET', /^\/api\/files$/, R('repository')],
  // agents, the builder, schedules, packages
  ['DELETE', /^\/api\/agents\/[^/]+(\/packages\/[^/]+)?$/, D('agents')],
  ['*', /^\/api\/(agents|builder)(\/|$)/, (_m, _b, method) => (method === 'GET' ? R('agents') : W('agents'))],
  // knowledge, memory
  ['POST', /^\/api\/knowledge\/(test|check)$/, R('knowledge')],
  ['DELETE', /^\/api\/knowledge(\/|$)/, D('knowledge')],
  ['*', /^\/api\/knowledge(\/|$)/, (_m, _b, method) => (method === 'GET' ? R('knowledge') : W('knowledge'))],
  ['*', /^\/api\/memory(\/|$)/, (_m, _b, method) => (method === 'GET' ? R('memory') : W('memory'))],
  // conversations (Try, the agent's own conversations, their files)
  ['POST', /^\/api\/sessions\/[^/]+\/files\/[^/]+\/save$/, W('repository')],
  ['POST', /^\/api\/sessions\/cleanup$/, D('conversations')],
  ['*', /^\/api\/sessions(\/|$)/, (_m, _b, method) => (method === 'GET' ? R('conversations') : method === 'DELETE' ? D('conversations') : W('conversations'))],
  ['GET', /^\/api\/stats$/, R('conversations')],
  // tests
  ['DELETE', /^\/api\/tests(\/|$)/, D('tests')],
  ['*', /^\/api\/tests(\/|$)/, (_m, _b, method) => (method === 'GET' ? R('tests') : W('tests'))],
  // R3: copies of the organization's shared skills (Skills), tools (MCP) and steps (Agents) in a project's own repository:
  // reading a copy's status and changes needs read, Copy into project / Take org update / Keep mine need write, on the
  // project the request names
  ['GET', /^\/api\/shared$/, R('agents')],
  ['*', /^\/api\/shared\/(skill|tool|step)\/[^/]+\/(copy|changes|take|keep)$/, (m, _b, method) => ({ area: m[1] === 'skill' ? 'skills' : m[1] === 'tool' ? 'mcp' : 'agents', op: method === 'GET' ? 'read' : 'write' })],
  // skills, MCP and tools
  ['*', /^\/api\/skills(\/|$)/, (_m, _b, method) => (method === 'GET' ? R('skills') : method === 'DELETE' ? D('skills') : W('skills'))],
  ['*', /^\/api\/(tools|actions)(\/|$)/, (_m, _b, method) => (method === 'GET' ? R('mcp') : method === 'DELETE' ? D('mcp') : W('mcp'))],
  // deploy: targets, the connector (gateway pairing), cloud accounts, environments
  ['*', /^\/api\/(deploy|connector|cloud-accounts)(\/|$)/, (_m, _b, method) => (method === 'GET' ? R('deploy') : method === 'DELETE' ? D('deploy') : W('deploy'))],
  ['GET', /^\/api\/org\/(environments|runtimes|onboarding)(\/|$)/, R('deploy')],
  ['PUT', /^\/api\/org\/environments$/, { area: 'deploy', op: 'write', prod: true }],
  ['PUT', /^\/api\/org\/environments\/([^/]+)$/, (m) => deployNeed(dec(m[1]), 'write')],
  ['DELETE', /^\/api\/org\/environments\/([^/]+)$/, (m) => deployNeed(dec(m[1]), 'delete')],
  ['POST', /^\/api\/org\/bundles$/, (_m, b) => deployNeed(typeof b.environment === 'string' ? b.environment : '', 'write')],
  // go live, channels, requirements
  ['GET', /^\/api\/reachability$/, R('golive')],
  ['*', /^\/api\/(golive|widget)(\/|$)/, (_m, _b, method) => (method === 'GET' ? R('golive') : method === 'DELETE' ? D('golive') : W('golive'))],
  ['*', /^\/api\/channels(\/|$)/, (_m, _b, method) => (method === 'GET' ? R('channels') : method === 'DELETE' ? D('channels') : W('channels'))],
  ['*', /^\/api\/requirements(\/|$)/, (_m, _b, method) => (method === 'GET' ? R('requirements') : method === 'DELETE' ? D('requirements') : W('requirements'))],
  // team: hand-off teams, members (proxied by a self-hosted runtime)
  ['*', /^\/api\/teams(\/|$)/, (_m, _b, method) => (method === 'GET' ? R('team') : W('team'))],
  ['*', /^\/api\/org\/members(\/|$)/, (_m, _b, method) => (method === 'GET' ? R('team') : method === 'DELETE' ? D('team') : W('team'))],
  // settings: providers, organization settings, API keys, domains, files kept, the licence
  ['DELETE', /^\/api\/(access|providers|license)(\/|$)/, D('settings')],
  ['*', /^\/api\/(providers|access|license|org)(\/|$)/, (_m, _b, method) => (method === 'GET' ? R('settings') : W('settings'))],
];

/**
 * What a request to the engine's /api needs, or null when any member may make it. `body` is the JSON body for the routes
 * `needsBody` names.
 */
export function requiredNeed(method: string, path: string, body?: unknown): Need | null {
  const m = method.toUpperCase();
  const read = m === 'GET' || m === 'HEAD' || m === 'OPTIONS';
  const verb = m === 'HEAD' || m === 'OPTIONS' ? 'GET' : m;
  const p = path.replace(/\/+$/, '');
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  for (const [methods, re, need] of ROUTE_TABLE) {
    if (methods !== '*' && methods !== verb) continue;
    const hit = re.exec(p);
    if (!hit) continue;
    return typeof need === 'function' ? need(hit, b, verb) : need;
  }
  return read ? R('repository') : verb === 'DELETE' ? D('repository') : W('repository');
}

/** The matrix as data, for the "Roles and permissions" view. */
export function permissionMatrix(policy: Pick<RolesPolicy, 'roles' | 'matrix'> = DEFAULT_POLICY): Array<{ role: Role; label: string; description: string; cells: AreaPermissions }> {
  return ROLES.map((r) => ({ role: r, label: ROLE_LABELS[r], description: policy.roles.find((x) => x.id === r)?.description ?? ROLE_DESCRIPTIONS[r], cells: { ...policy.matrix[r] } }));
}

/** Area permissions as a header value ("agents:rwd,deploy:rw-,…"), and back (unknown areas or letters ignored). */
export const encodePermissions = (p: AreaPermissions): string => AREAS.map((a) => `${a}:${p[a]}`).join(',');
export function decodePermissions(s: string): AreaPermissions {
  const out = permissionsFor([]);
  for (const part of s.split(',')) {
    const [a, c = ''] = part.trim().split(':');
    if (isArea(a)) out[a] = ['r', 'w', 'd'].map((l, i) => (c[i] === l ? l : '-')).join('');
  }
  return out;
}

/** Grants as a header value, so the engine can apply `canSee` per project: "org:qa,p:default:builder" (roles by id). */
export const encodeGrants = (grants: AccessGrant[]): string => grants.map((g) => (g.scope === 'org' ? `org:${g.role}` : `p:${g.project}:${g.role}`)).join(',');
export function decodeGrants(s: string): AccessGrant[] {
  const out: AccessGrant[] = [];
  for (const part of s.split(',')) {
    const bits = part.trim().split(':');
    if (bits[0] === 'org' && bits.length === 2) { const role = normalizeRole(bits[1]); if (role) out.push({ role, scope: 'org', via: 'member' }); }
    else if (bits[0] === 'p' && bits.length === 3 && bits[1]) { const role = normalizeRole(bits[2]); if (role) out.push({ role, scope: 'project', via: 'member', project: bits[1] }); }
  }
  return out;
}

/** The caller's access from the relay's headers (hosted engine): `x-agentkubeapp-matrix` (the org's policy matrix, when
 *  not the default), then `x-agentkubeapp-grants` (every grant), else `x-agentkubeapp-role`
 *  (an older frontend: one or several organization roles; `member` reads as developer). null: no person (the widget's
 *  relay, internal callers), which keeps today's behaviour. */
export function accessFromHeaders(h: { header(n: string): string | undefined }, project: string = DEFAULT_PROJECT): EffectiveAccess | null {
  // The organization's verified policy matrix, which the frontend relays when it is not the default; a value that
  // does not decode falls back to the compiled-in default.
  const matrix = decodeMatrix(h.header('x-agentkubeapp-matrix')) ?? ROLE_MATRIX;
  const grants = h.header('x-agentkubeapp-grants');
  if (grants !== undefined) return effectiveAccess(decodeGrants(grants), project, matrix);
  const role = h.header('x-agentkubeapp-role');
  if (role !== undefined) { const roles = normalizeRoles(role.split(',')); return accessFromRoles(roles.length ? roles : ['viewer'], project, matrix); }
  return null;
}
