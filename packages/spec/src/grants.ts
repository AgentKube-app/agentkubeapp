// Who holds which role, as files: `.agentkubeapp/policy/grants.yaml`.
//   Organization repository: org_roles, groups, claim_mappings, and project_roles for projects kept in that same repository.
//   Each project repository: project_roles only. Organization grants there (org_roles, groups, claim_mappings, or the
//   organization-only roles Owner, Admin and Billing) are ignored, with an alert.
// The customer's data: not signed. A change made outside AgentKubeApp's API is held as pending until an Owner approves it
// (the runtime keeps enforcing the last applied file meanwhile); the API is where the grant rules (`grantRefusal`) run.
//
//   # Organization repository
//   org_roles:
//     - email: owner@acme.com
//       roles: [owner]
//   groups:
//     - id: release-team
//       name: Release team
//       source: local                # local, entra, okta, google, saml, oidc
//       external_id: null
//       members: [rm@acme.com]
//       roles: [release-manager]
//   claim_mappings:
//     - { provider: entra, claim: groups, value: 3f2a…, group: release-team }
//   project_roles:
//     - { project: default, person: dev@acme.com, roles: [builder] }
//
//   # A project repository
//   project_roles:
//     - { person: qa@acme.com, roles: [qa] }
//     - { group: release-team, roles: [viewer] }

import YAML from 'yaml';
import { normalizeRole, sortRoles, ROLE_LABELS, DEFAULT_PROJECT, type AccessGrant, type Role } from './roles.js';
import { MAX_POLICY_BYTES, tooLarge } from './policy.js';

export type GrantsKind = 'org' | 'project';
export const GROUP_SOURCES = ['local', 'entra', 'okta', 'google', 'saml', 'oidc'] as const;
export const CLAIM_PROVIDERS = ['entra', 'okta', 'google', 'saml', 'oidc'] as const;
/** Roles only an organization grants: never in a project's file. */
export const ORG_ONLY_ROLES: readonly Role[] = ['owner', 'admin', 'billing'];

export interface OrgRoleEntry { email: string; roles: Role[]; /** Invited, not signed up yet (hosted). */ invited?: boolean }
export interface GroupEntry { id: string; name: string; source: (typeof GROUP_SOURCES)[number]; external_id: string | null; members: string[]; roles: Role[] }
export interface ClaimMappingEntry { provider: (typeof CLAIM_PROVIDERS)[number]; claim: string; value: string; group?: string; role?: Role }
export interface ProjectRoleEntry { project: string; person?: string; group?: string; roles: Role[] }
export interface GrantsDoc { org_roles: OrgRoleEntry[]; groups: GroupEntry[]; claim_mappings: ClaimMappingEntry[]; project_roles: ProjectRoleEntry[] }

export const emptyGrants = (): GrantsDoc => ({ org_roles: [], groups: [], claim_mappings: [], project_roles: [] });
const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;
const ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const ORG_KEYS = ['version', 'org_roles', 'groups', 'claim_mappings', 'project_roles'];
const PROJECT_KEYS = ['version', 'project', 'project_roles'];

export interface GrantsParse {
  doc: GrantsDoc;
  /** Why the file cannot be used at all (it then never applies). */
  errors: string[];
  /** What was ignored and why (organization grants in a project file): raised as alerts. */
  ignored: string[];
}

/**
 * Parse a grants.yaml. `kind` says which repository it sits in; `project` names a project file's project (its entries say
 * nothing else). Strict: unknown keys, roles, sources or providers, a bad email or id, or the same subject twice are errors.
 */
export function parseGrantsYaml(text: string | null | undefined, kind: GrantsKind, project: string = DEFAULT_PROJECT): GrantsParse {
  const doc = emptyGrants(); const errors: string[] = []; const ignored: string[] = [];
  if (text === null || text === undefined || !String(text).trim()) return { doc, errors, ignored };
  if (tooLarge(String(text))) return { doc, errors: [`grants.yaml is larger than ${MAX_POLICY_BYTES / 1024} KB`], ignored };
  let raw: unknown;
  try { raw = YAML.parse(String(text), { uniqueKeys: true }); } catch (e) { return { doc, errors: [`grants.yaml does not parse: ${(e as Error).message.split('\n')[0]}`], ignored }; }
  if (raw === null || raw === undefined) return { doc, errors, ignored };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { doc, errors: ['grants.yaml must be a mapping (org_roles, groups, claim_mappings, project_roles)'], ignored };
  const top = raw as Record<string, unknown>;
  for (const k of Object.keys(top)) {
    if (kind === 'project' && ['org_roles', 'groups', 'claim_mappings', 'members'].includes(k)) { ignored.push(`a project's grants.yaml may not hold ${k} (organization grants); ignored`); continue; }
    if (!(kind === 'org' ? ORG_KEYS : PROJECT_KEYS).includes(k)) errors.push(`unknown key "${k}"`);
  }
  const list = (k: string): Array<Record<string, unknown>> => {
    const v = top[k];
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v) || v.some((x) => !x || typeof x !== 'object' || Array.isArray(x))) { errors.push(`${k} must be a list of entries`); return []; }
    return v as Array<Record<string, unknown>>;
  };
  const roles = (v: unknown, where: string): Role[] => {
    const arr = Array.isArray(v) ? v : v === undefined ? [] : [v];
    const out: Role[] = []; const had = errors.length;
    for (const x of arr) { const r = normalizeRole(x); if (!r) errors.push(`${where}: unknown role "${String(x)}"`); else out.push(r); }
    if (!out.length && errors.length === had) errors.push(`${where}: needs roles`);
    return sortRoles(out);
  };
  // Printable ASCII only (round 2): no zero-width, control or other look-alike characters, so one person is one email.
  const email = (v: unknown, where: string): string => { const e = String(v ?? '').replace(/^[ \t]+|[ \t]+$/g, '').toLowerCase(); if (!EMAIL.test(e)) errors.push(`${where}: "${String(v ?? '').replace(/[^\x20-\x7e]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`)}" is not an email (printable ASCII only)`); return e; };
  const str = (v: unknown, max: number) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');

  if (kind === 'org') {
    const seen = new Set<string>();
    for (const [i, e] of list('org_roles').entries()) {
      const where = `org_roles[${i}]`; const em = email(e.email, where);
      if (seen.has(em)) errors.push(`${where}: ${em} is listed twice`); seen.add(em);
      doc.org_roles.push({ email: em, roles: roles(e.roles ?? e.role, where), ...(e.invited === true ? { invited: true } : {}) });
    }
    const gseen = new Set<string>();
    for (const [i, g] of list('groups').entries()) {
      const where = `groups[${i}]`; const id = str(g.id, 64).toLowerCase();
      if (!ID.test(id)) errors.push(`${where}: id must be lowercase letters, digits and dashes`);
      if (gseen.has(id)) errors.push(`${where}: group ${id} is listed twice`); gseen.add(id);
      const source = (g.source ?? 'local') as GroupEntry['source'];
      if (!GROUP_SOURCES.includes(source)) errors.push(`${where}: source must be one of ${GROUP_SOURCES.join(', ')}`);
      const members = Array.isArray(g.members) ? g.members.map((m, j) => email(m, `${where}.members[${j}]`)) : g.members === undefined || g.members === null ? [] : (errors.push(`${where}: members must be a list`), []);
      doc.groups.push({ id, name: str(g.name, 80) || id, source, external_id: g.external_id === null || g.external_id === undefined ? null : str(g.external_id, 200) || null, members: [...new Set(members)].sort(), roles: g.roles === undefined || (Array.isArray(g.roles) && !g.roles.length) ? [] : roles(g.roles, where) });
    }
    const groupIds = new Set(doc.groups.map((g) => g.id));
    const mseen = new Set<string>();
    for (const [i, m] of list('claim_mappings').entries()) {
      const where = `claim_mappings[${i}]`;
      const provider = m.provider as ClaimMappingEntry['provider'];
      if (!CLAIM_PROVIDERS.includes(provider)) errors.push(`${where}: provider must be one of ${CLAIM_PROVIDERS.join(', ')}`);
      const claim = str(m.claim, 128); const value = str(m.value, 256);
      if (!claim || !value) errors.push(`${where}: needs a claim and a value`);
      const key = `${provider}|${claim}|${value}`;
      if (mseen.has(key)) errors.push(`${where}: the same claim is mapped twice`); mseen.add(key);
      if (m.group !== undefined && m.role !== undefined) errors.push(`${where}: maps to a group or a role, not both`);
      if (m.group !== undefined) { const gid = str(m.group, 64); if (!groupIds.has(gid)) errors.push(`${where}: no group ${gid}`); doc.claim_mappings.push({ provider, claim, value, group: gid }); }
      else { const r = normalizeRole(m.role); if (!r) errors.push(`${where}: role must be one of the 13 roles`); else doc.claim_mappings.push({ provider, claim, value, role: r }); }
    }
  }

  const pseen = new Set<string>();
  const groupIds = new Set(doc.groups.map((g) => g.id));
  for (const [i, e] of list('project_roles').entries()) {
    const where = `project_roles[${i}]`;
    const p = kind === 'org' ? (str(e.project, 64).toLowerCase() || DEFAULT_PROJECT) : project;
    if (kind === 'project' && e.project !== undefined && str(e.project, 64).toLowerCase() !== project) { errors.push(`${where}: names project ${String(e.project)}, but this file is project ${project}'s`); continue; }
    if (!ID.test(p)) errors.push(`${where}: project id must be lowercase letters, digits and dashes`);
    if ((e.person === undefined) === (e.group === undefined)) { errors.push(`${where}: names a person or a group`); continue; }
    const subject = e.person !== undefined ? `person:${email(e.person, where)}` : `group:${str(e.group, 64)}`;
    if (kind === 'org' && e.group !== undefined && !groupIds.has(str(e.group, 64))) errors.push(`${where}: no group ${String(e.group)}`);
    if (pseen.has(`${p}|${subject}`)) errors.push(`${where}: ${subject.replace(':', ' ')} is listed twice`); pseen.add(`${p}|${subject}`);
    let rs = roles(e.roles ?? e.role, where);
    if (kind === 'project') {
      const orgOnly = rs.filter((r) => ORG_ONLY_ROLES.includes(r));
      if (orgOnly.length) { ignored.push(`${where}: ${orgOnly.map((r) => ROLE_LABELS[r]).join(', ')} ${orgOnly.length > 1 ? 'are organization roles' : 'is an organization role'}, which a project's grants.yaml cannot grant; ignored`); rs = rs.filter((r) => !ORG_ONLY_ROLES.includes(r)); }
      if (!rs.length) continue;
    }
    doc.project_roles.push({ project: p, ...(e.person !== undefined ? { person: subject.slice(7) } : { group: subject.slice(6) }), roles: rs });
  }
  sortDoc(doc);
  return { doc, errors, ignored };
}

function sortDoc(doc: GrantsDoc): GrantsDoc {
  doc.org_roles.sort((a, b) => a.email.localeCompare(b.email));
  doc.groups.sort((a, b) => a.id.localeCompare(b.id));
  doc.claim_mappings.sort((a, b) => `${a.provider}|${a.claim}|${a.value}`.localeCompare(`${b.provider}|${b.claim}|${b.value}`));
  doc.project_roles.sort((a, b) => `${a.project}|${a.person ?? ''}|${a.group ?? ''}`.localeCompare(`${b.project}|${b.person ?? ''}|${b.group ?? ''}`));
  return doc;
}

/** The file AgentKubeApp writes: stable order, a header, only what the kind allows. */
export function renderGrantsYaml(doc: GrantsDoc, kind: GrantsKind): string {
  const d = sortDoc(structuredClone(doc));
  const head = kind === 'org'
    ? '# Who holds which role in this organization (AgentKubeApp). Change it in AgentKubeApp: a change made here by hand\n# is held as pending until an Owner approves it. The matrix itself is in roles.md, signed by AgentKubeApp.\n'
    : '# Roles in this project (AgentKubeApp): project_roles only. Change it in AgentKubeApp: a change made here by hand\n# is held as pending until an Owner approves it.\n';
  const body: Record<string, unknown> = kind === 'org'
    ? {
      version: 1,
      org_roles: d.org_roles.map((e) => ({ email: e.email, roles: e.roles, ...(e.invited ? { invited: true } : {}) })),
      groups: d.groups.map((g) => ({ id: g.id, name: g.name, source: g.source, external_id: g.external_id, members: g.members, roles: g.roles })),
      claim_mappings: d.claim_mappings.map((m) => ({ provider: m.provider, claim: m.claim, value: m.value, ...(m.group ? { group: m.group } : { role: m.role }) })),
      project_roles: d.project_roles.map((p) => ({ project: p.project, ...(p.person ? { person: p.person } : { group: p.group }), roles: p.roles })),
    }
    : { version: 1, project_roles: d.project_roles.map((p) => ({ ...(p.person ? { person: p.person } : { group: p.group }), roles: p.roles })) };
  return head + YAML.stringify(body, { lineWidth: 0 });
}

/** One person's grants from the organization's file and a project's (claims are not applied until SSO). */
export function grantsFor(orgDoc: GrantsDoc | null, projectDoc: GrantsDoc | null, email: string, project: string = DEFAULT_PROJECT): AccessGrant[] {
  const who = email.trim().toLowerCase();
  const out: AccessGrant[] = [];
  const mine = new Set<string>();
  for (const e of orgDoc?.org_roles ?? []) if (e.email === who && !e.invited) for (const role of e.roles) out.push({ role, scope: 'org', via: 'member' });
  for (const g of orgDoc?.groups ?? []) if (g.members.includes(who)) { mine.add(g.id); for (const role of g.roles) out.push({ role, scope: 'org', via: 'group', group: g.id }); }
  for (const p of [...(orgDoc?.project_roles ?? []), ...(projectDoc?.project_roles ?? [])]) {
    if (p.person === who) for (const role of p.roles) out.push({ role, scope: 'project', via: 'member', project: p.project });
    else if (p.group && mine.has(p.group)) for (const role of p.roles) out.push({ role, scope: 'project', via: 'group', project: p.project, group: p.group });
  }
  return out;
}

const roleKey = (gs: AccessGrant[], scope: 'org' | 'project', project?: string) => new Set(gs.filter((g) => g.scope === scope && (scope === 'org' || g.project === project)).map((g) => g.role));
const symDiff = (a: Set<Role>, b: Set<Role>): Role[] => [...a].filter((x) => !b.has(x)).concat([...b].filter((x) => !a.has(x)));

/**
 * What a change of grants files gives or takes away, for the grant rules: every role whose holders change, at organization
 * level and per project (the effective roles of every person named before or after; a group's or a claim mapping's roles
 * even when nobody holds them yet), and whether `actor`'s own grants change. `actorNow`: the actor's grants as enforced now
 * (before any file applied, the sign-in's role), compared with what the new files give them.
 */
export function grantChange(before: { org: GrantsDoc | null; project: GrantsDoc | null }, after: { org: GrantsDoc | null; project: GrantsDoc | null }, actor: string, actorNow: AccessGrant[]): { org: Role[]; projects: Record<string, Role[]>; self: boolean } {
  const people = new Set<string>();
  const projects = new Set<string>();
  for (const d of [before.org, before.project, after.org, after.project]) {
    for (const e of d?.org_roles ?? []) people.add(e.email);
    for (const g of d?.groups ?? []) g.members.forEach((m) => people.add(m));
    for (const p of d?.project_roles ?? []) { projects.add(p.project); if (p.person) people.add(p.person); }
  }
  const org = new Set<Role>(); const per: Record<string, Set<Role>> = {};
  const add = (p: string, rs: Role[]) => { (per[p] ??= new Set()); rs.forEach((r) => per[p].add(r)); };
  for (const who of people) {
    const b = grantsFor(before.org, before.project, who); const a = grantsFor(after.org, after.project, who);
    symDiff(roleKey(b, 'org'), roleKey(a, 'org')).forEach((r) => org.add(r));
    for (const p of projects) add(p, symDiff(roleKey(b, 'project', p), roleKey(a, 'project', p)));
  }
  // Groups' own roles and claim mappings, whoever is in them.
  const gb = new Map((before.org?.groups ?? []).map((g) => [g.id, new Set(g.roles)])); const ga = new Map((after.org?.groups ?? []).map((g) => [g.id, new Set(g.roles)]));
  for (const id of new Set([...gb.keys(), ...ga.keys()])) symDiff(gb.get(id) ?? new Set(), ga.get(id) ?? new Set()).forEach((r) => org.add(r));
  const mapRoles = (d: GrantsDoc | null, m: ClaimMappingEntry): Role[] => (m.role ? [m.role] : d?.groups.find((g) => g.id === m.group)?.roles ?? []);
  const mkey = (m: ClaimMappingEntry) => `${m.provider}|${m.claim}|${m.value}|${m.group ?? ''}|${m.role ?? ''}`;
  const mb = new Map((before.org?.claim_mappings ?? []).map((m) => [mkey(m), mapRoles(before.org, m)])); const ma = new Map((after.org?.claim_mappings ?? []).map((m) => [mkey(m), mapRoles(after.org, m)]));
  for (const [k, rs] of mb) if (!ma.has(k)) rs.forEach((r) => org.add(r));
  for (const [k, rs] of ma) if (!mb.has(k)) rs.forEach((r) => org.add(r));
  // Project grants to groups, whoever is in them.
  const pkey = (p: ProjectRoleEntry) => `${p.project}|${p.group}`;
  const pg = (d: { org: GrantsDoc | null; project: GrantsDoc | null }) => new Map([...(d.org?.project_roles ?? []), ...(d.project?.project_roles ?? [])].filter((p) => p.group).map((p) => [pkey(p), p]));
  const pb = pg(before); const pa = pg(after);
  for (const k of new Set([...pb.keys(), ...pa.keys()])) { const p = (pb.get(k) ?? pa.get(k))!; add(p.project, symDiff(new Set(pb.get(k)?.roles ?? []), new Set(pa.get(k)?.roles ?? []))); }
  // The actor's own grants, as enforced now and as the new files have them.
  const mineAfter = grantsFor(after.org, after.project, actor);
  const sig = (gs: AccessGrant[]) => [...new Set(gs.map((g) => `${g.scope}|${g.project ?? ''}|${g.role}`))].sort().join(',');
  const self = sig(actorNow) !== sig(mineAfter);
  return { org: sortRoles(org), projects: Object.fromEntries(Object.entries(per).filter(([, s]) => s.size).map(([p, s]) => [p, sortRoles(s)])), self };
}

/** The file as plain statements, for a pending change's diff ("org role: a@x.com · Owner"). */
export function grantStatements(doc: GrantsDoc): string[] {
  const out: string[] = [];
  for (const e of doc.org_roles) for (const r of e.roles) out.push(`org role: ${e.email} · ${ROLE_LABELS[r]}${e.invited ? ' (invited)' : ''}`);
  for (const g of doc.groups) {
    out.push(`group ${g.id}: ${g.name} (${g.source}${g.external_id ? ` ${g.external_id}` : ''})`);
    for (const r of g.roles) out.push(`group ${g.id}: role ${ROLE_LABELS[r]}`);
    for (const m of g.members) out.push(`group ${g.id}: member ${m}`);
  }
  for (const m of doc.claim_mappings) out.push(`claim mapping: ${m.provider} ${m.claim}=${m.value} → ${m.group ? `group ${m.group}` : `role ${ROLE_LABELS[m.role!]}`}`);
  for (const p of doc.project_roles) for (const r of p.roles) out.push(`project ${p.project}: ${p.person ? `person ${p.person}` : `group ${p.group}`} · ${ROLE_LABELS[r]}`);
  return out;
}
export function grantsDiff(before: GrantsDoc, after: GrantsDoc): { added: string[]; removed: string[] } {
  const b = new Set(grantStatements(before)); const a = new Set(grantStatements(after));
  return { added: [...a].filter((x) => !b.has(x)), removed: [...b].filter((x) => !a.has(x)) };
}
/** At least one Owner who has signed up stays (directly; a group's Owner role counts too). */
export const hasOwner = (doc: GrantsDoc): boolean => doc.org_roles.some((e) => !e.invited && e.roles.includes('owner')) || doc.groups.some((g) => g.members.length > 0 && g.roles.includes('owner'));

// ---- round 5: the 24-hour hold reaches through groups ----------------------------------------------------------
/** Each email's organization roles: directly (signed up, not `invited`) and as a member of a group. Claim mappings name no
 *  email and are not counted (a held person may not add an Owner through one: ownerByClaim). */
export function orgRolesByEmail(doc: GrantsDoc | null | undefined, withInvited = false): Map<string, Set<Role>> {
  const out = new Map<string, Set<Role>>();
  const add = (email: string, roles: Role[]) => { const k = email.toLowerCase(); let s = out.get(k); if (!s) { s = new Set(); out.set(k, s); } for (const r of roles) s.add(r); };
  for (const e of doc?.org_roles ?? []) if (!e.invited || withInvited) add(e.email, e.roles);
  for (const g of doc?.groups ?? []) for (const m of g.members) add(m, g.roles);
  return out;
}
/** Everyone holding the organization Owner role, directly or through a group (`withInvited`: invitations too). */
export function ownerEmails(doc: GrantsDoc | null | undefined, withInvited = false): Set<string> {
  return new Set([...orgRolesByEmail(doc, withInvited)].filter(([, r]) => r.has('owner')).map(([e]) => e));
}
/** Everyone who loses an organization role (directly or through a group) from `before` to `after`. */
export function orgRolesLost(before: GrantsDoc | null | undefined, after: GrantsDoc | null | undefined): string[] {
  const a = orgRolesByEmail(after);
  return [...orgRolesByEmail(before)].filter(([e, r]) => [...r].some((x) => !a.get(e)?.has(x))).map(([e]) => e);
}
/** Whether `after` grants Owner through a claim mapping (a role, or a group with the Owner role) that `before` did not. */
export function ownerByClaim(before: GrantsDoc | null | undefined, after: GrantsDoc): boolean {
  const owners = (d: GrantsDoc | null | undefined) => new Set((d?.claim_mappings ?? []).filter((m) => m.role === 'owner' || (m.group && (d?.groups ?? []).some((g) => g.id === m.group && g.roles.includes('owner')))).map((m) => `${m.provider}\u0000${m.claim}\u0000${m.value}`));
  const b = owners(before);
  return [...owners(after)].some((k) => !b.has(k));
}
