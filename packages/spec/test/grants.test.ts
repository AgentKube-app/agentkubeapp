import { describe, expect, it } from 'vitest';
import { accessFromRoles, emptyGrants, grantChange, grantRefusal, grantsDiff, grantsFor, hasOwner, parseGrantsYaml, renderGrantsYaml } from '../src/index.js';

const ORG = `
org_roles:
  - email: Owner@Acme.com
    roles: [owner]
  - email: dev@acme.com
    roles: [developer]
groups:
  - id: release-team
    name: Release team
    source: local
    external_id: null
    members: [rm@acme.com]
    roles: [release-manager]
claim_mappings:
  - { provider: entra, claim: groups, value: abc-123, group: release-team }
project_roles:
  - { project: default, person: qa@acme.com, roles: [qa] }
`;

describe('grants.yaml', () => {
  it('parses an organization file, normalising emails and roles, and renders it back stably', () => {
    const p = parseGrantsYaml(ORG, 'org');
    expect(p.errors).toEqual([]);
    expect(p.doc.org_roles[1]).toEqual({ email: 'owner@acme.com', roles: ['owner'] });
    expect(p.doc.groups[0].roles).toEqual(['release-manager']);
    const again = parseGrantsYaml(renderGrantsYaml(p.doc, 'org'), 'org');
    expect(again.doc).toEqual(p.doc);
    expect(renderGrantsYaml(again.doc, 'org')).toBe(renderGrantsYaml(p.doc, 'org'));
    expect(hasOwner(p.doc)).toBe(true);
  });

  it('refuses what it does not understand: unknown keys, roles, sources, bad emails, duplicates, YAML errors', () => {
    expect(parseGrantsYaml('superusers: [a@b.com]', 'org').errors.join()).toMatch(/unknown key/);
    expect(parseGrantsYaml('org_roles:\n  - { email: a@b.com, roles: [god] }', 'org').errors.join()).toMatch(/unknown role/);
    expect(parseGrantsYaml('org_roles:\n  - { email: nope, roles: [viewer] }', 'org').errors.join()).toMatch(/not an email/);
    expect(parseGrantsYaml('org_roles:\n  - { email: a@b.com, roles: [viewer] }\n  - { email: A@b.com, roles: [owner] }', 'org').errors.join()).toMatch(/twice/);
    expect(parseGrantsYaml('groups:\n  - { id: g, source: ldap, roles: [viewer] }', 'org').errors.join()).toMatch(/source/);
    expect(parseGrantsYaml('org_roles: [', 'org').errors.join()).toMatch(/does not parse/);
    expect(parseGrantsYaml('org_roles: {}\norg_roles: {}', 'org').errors.length).toBeGreaterThan(0);
  });

  it("a project's file: organization grants and organization-only roles are ignored, with an alert; project roles stay", () => {
    const p = parseGrantsYaml(`
org_roles:
  - { email: me@acme.com, roles: [owner] }
groups:
  - { id: sneaky, members: [me@acme.com], roles: [admin] }
project_roles:
  - { person: me@acme.com, roles: [admin, builder] }
  - { person: qa@acme.com, roles: [billing] }
  - { group: release-team, roles: [viewer] }
`, 'project', 'web');
    expect(p.errors).toEqual([]);
    expect(p.ignored.length).toBe(4);
    expect(p.ignored.join('\n')).toMatch(/org_roles/);
    expect(p.ignored.join('\n')).toMatch(/groups/);
    expect(p.ignored.join('\n')).toMatch(/Admin is an organization role/);
    expect(p.doc.org_roles).toEqual([]);
    expect(p.doc.groups).toEqual([]);
    expect(p.doc.project_roles).toEqual([{ project: 'web', group: 'release-team', roles: ['viewer'] }, { project: 'web', person: 'me@acme.com', roles: ['builder'] }]);
    expect(parseGrantsYaml('project_roles:\n  - { project: other, person: a@b.com, roles: [qa] }', 'project', 'web').errors.join()).toMatch(/names project other/);
  });

  it('works out one person\'s grants from the organization file and a project file', () => {
    const org = parseGrantsYaml(ORG, 'org').doc;
    const proj = parseGrantsYaml('project_roles:\n  - { group: release-team, roles: [qa] }\n  - { person: dev@acme.com, roles: [builder] }', 'project', 'default').doc;
    expect(grantsFor(org, proj, 'RM@acme.com')).toEqual([{ role: 'release-manager', scope: 'org', via: 'group', group: 'release-team' }, { role: 'qa', scope: 'project', via: 'group', project: 'default', group: 'release-team' }]);
    expect(grantsFor(org, proj, 'dev@acme.com').map((g) => `${g.scope}:${g.role}`)).toEqual(['org:developer', 'project:builder']);
    expect(grantsFor(org, null, 'stranger@acme.com')).toEqual([]);
  });

  it('a change: the roles given or taken, per scope, and whether the actor changes their own', () => {
    const before = parseGrantsYaml(ORG, 'org').doc;
    const after = structuredClone(before);
    after.org_roles.find((e) => e.email === 'dev@acme.com')!.roles = ['admin'];
    after.groups[0].members.push('dev2@acme.com');
    after.project_roles.push({ project: 'default', person: 'x@acme.com', roles: ['builder'] });
    const ch = grantChange({ org: before, project: null }, { org: after, project: null }, 'owner@acme.com', grantsFor(before, null, 'owner@acme.com'));
    expect(ch.org).toEqual(['admin', 'developer', 'release-manager']);
    expect(ch.projects).toEqual({ default: ['builder'] });
    expect(ch.self).toBe(false);
    const selfish = structuredClone(before); selfish.org_roles.find((e) => e.email === 'dev@acme.com')!.roles = ['developer', 'infrastructure'];
    expect(grantChange({ org: before, project: null }, { org: selfish, project: null }, 'dev@acme.com', grantsFor(before, null, 'dev@acme.com')).self).toBe(true);
    // An Admin may not hand out Owner through a file either.
    expect(grantRefusal(accessFromRoles(['admin']), ch.org.concat('owner'), 'org')?.role).toBe('owner');
    // Bootstrap: the first file an Owner writes keeps their own role, so it is not a change of their own grants.
    expect(grantChange({ org: null, project: null }, { org: before, project: null }, 'owner@acme.com', [{ role: 'owner', scope: 'org', via: 'member' }]).self).toBe(false);
  });

  it('describes a change as added and removed statements', () => {
    const before = parseGrantsYaml(ORG, 'org').doc;
    const after = structuredClone(before); after.org_roles.push({ email: 'new@acme.com', roles: ['viewer'] }); after.claim_mappings = [];
    expect(grantsDiff(before, after)).toEqual({ added: ['org role: new@acme.com · Viewer'], removed: ['claim mapping: entra groups=abc-123 → group release-team'] });
    expect(grantsDiff(emptyGrants(), emptyGrants())).toEqual({ added: [], removed: [] });
  });
});
