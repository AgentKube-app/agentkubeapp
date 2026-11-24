import { describe, expect, it } from 'vitest';
import {
  CONFLICT_PROJECT, agentConflicts, normalizePath, agentOfPath, canSeeProject, defaultProject, explicitProject, fileArea, firstAgentFile, parseAgent, parseProjectYaml, policyPathKind, projectOfAgent, projectOfPath, projectPaths, projectRoot,
  renderProjectYaml, requiredNeed, requirementsTemplate, slugify, PROJECT_TYPES,
} from '../src/index.js';

describe('projects', () => {
  it('paths: every project path comes from projectRoot, and paths are read back to their project or agent', () => {
    expect(projectRoot('open-enrollment-2027')).toBe('projects/open-enrollment-2027');
    expect(projectPaths('alpha')).toEqual({ root: 'projects/alpha', file: 'projects/alpha/project.yaml', requirements: 'projects/alpha/requirements.md', grants: 'projects/alpha/.agentkubeapp/policy/grants.yaml' });
    expect(() => projectRoot('../x')).toThrow();
    expect(projectOfPath('projects/alpha/requirements.md')).toBe('alpha');
    expect(projectOfPath('agents/alpha.md')).toBeNull();
    expect(agentOfPath('agents/intake.md')).toBe('intake');
    expect(agentOfPath('agents/intake/memory/MEMORY.md')).toBe('intake');
    expect(agentOfPath('agents/steps/triage.md')).toBeNull();
    expect(slugify('Open enrollment 2027')).toBe('open-enrollment-2027');
    expect(slugify('  Café · PTO!  ')).toBe('cafe-pto');
  });

  it('project.yaml: parsed, rendered stably with repo: recorded, unknown keys kept', () => {
    const p = parseProjectYaml('name: Alpha\ntype: workflow\nrequireApproval: true\ncreated: 2026-11-23T10:00:00.000Z\nagents: [a, b, a]\nteam: { lead: pm@acme.com }\n', 'alpha');
    expect(p.errors).toEqual([]);
    expect(p.project).toMatchObject({ slug: 'alpha', name: 'Alpha', type: 'workflow', requireApproval: true, agents: ['a', 'b'], default: false });
    const text = renderProjectYaml({ ...p.project, name: 'Alpha one' }, 'name: Alpha\nteam: { lead: pm@acme.com }\n');
    expect(text).toMatch(/^repo: ""$/m);
    expect(text).toMatch(/team:\n  lead: pm@acme.com/);
    expect(parseProjectYaml(text, 'alpha').project).toMatchObject({ name: 'Alpha one', requireApproval: true });
    // approval only means something on a workflow
    expect(parseProjectYaml('type: steps\nrequireApproval: true\n', 'x').project.requireApproval).toBe(false);
    expect(parseProjectYaml('type: chat\n', 'x').errors).toEqual(['type must be one of requirements, steps, workflow, prompt, task']);
    expect(parseProjectYaml(': : :', 'x').project.slug).toBe('x');
    expect(defaultProject('Acme', ['b', 'a'], 't')).toMatchObject({ slug: 'default', name: 'Acme', default: true, agents: ['a', 'b'] });
  });

  it('round 3: every spelling of a path is one path for the rules (projects, agents, areas, policy)', () => {
    for (const f of ['projects//aaa/project.yaml', 'projects/./aaa/project.yaml', 'projects/aaa/./project.yaml', './projects/aaa/project.yaml', 'projects/x/../aaa/project.yaml', 'projects\\aaa\\project.yaml', 'projects%2Faaa%2Fproject.yaml', 'projects%252Faaa%252Fproject.yaml']) {
      expect(normalizePath(f), f).toBe('projects/aaa/project.yaml');
      expect(projectOfPath(f), f).toBe('aaa');
      expect(fileArea(f).area, f).toBe('team');
    }
    expect(agentOfPath('agents%2Fb-agent.md')).toBe('b-agent');
    expect(normalizePath('../x')).toBeNull();
    expect(policyPathKind('projects%2Faaa%2F.agentkubeapp%2Fpolicy%2Fgrants.yaml')).toBe('grants');
    expect(requiredNeed('POST', '/api/files/apply', { path: 'projects%2Faaa%2Frequirements.md' })).toEqual({ area: 'requirements', op: 'write' });
  });

  it('membership: a project that lists an agent owns it; everything else is the default project\'s', () => {
    const ps = [{ slug: 'default', agents: ['a', 'b'], default: true }, { slug: 'zeta', agents: ['b'], default: false }, { slug: 'alpha', agents: ['b', 'c'], default: false }];
    expect(projectOfAgent(ps, 'a')).toBe('default');
    // round 2: listed by two projects, it is in neither (organization roles only), and it is an alert
    expect(projectOfAgent(ps, 'b')).toBe(CONFLICT_PROJECT);
    expect(projectOfAgent(ps, 'c')).toBe('alpha');
    expect(agentConflicts(ps)).toEqual([{ agent: 'b', projects: ['alpha', 'zeta'] }]);
    expect(canSeeProject([{ role: 'builder', scope: 'project', via: 'member', project: 'alpha' }], CONFLICT_PROJECT)).toBe(false);
    expect(canSeeProject([{ role: 'viewer', scope: 'org', via: 'member' }], CONFLICT_PROJECT)).toBe(true);
    expect(projectOfAgent(ps, 'new')).toBe('default');
  });

  it('visibility: a project role shows that project; an organization role that reads project work shows all; Billing none', () => {
    const only = [{ role: 'billing' as const, scope: 'org' as const, via: 'member' as const }, { role: 'builder' as const, scope: 'project' as const, via: 'member' as const, project: 'alpha' }];
    expect(canSeeProject(only, 'alpha')).toBe(true);
    expect(canSeeProject(only, 'beta')).toBe(false);
    expect(canSeeProject(only, 'default')).toBe(false);
    expect(canSeeProject([{ role: 'viewer', scope: 'org', via: 'member' }], 'beta')).toBe(true);
    expect(canSeeProject('all', 'beta')).toBe(true);
  });

  it('the project a call names; guarded and owned files; the route needs', () => {
    expect(explicitProject('/api/projects/alpha', 'beta')).toBe('alpha');
    expect(explicitProject('/api/agents', 'Beta')).toBe('beta');
    expect(explicitProject('/api/agents', '', 'gamma')).toBe('gamma');
    expect(explicitProject('/api/agents', '../x')).toBeNull();
    expect(explicitProject('/api/projects', null)).toBeNull();
    expect(policyPathKind('projects/alpha/.agentkubeapp/policy/grants.yaml')).toBe('grants');
    expect(policyPathKind('projects/alpha/.agentkubeapp/policy/roles.md')).toBe('other');
    expect(policyPathKind('PROJECTS/alpha/./.agentkubeapp/runtime.json')).toBe('other');
    expect(policyPathKind('projects/alpha/requirements.md')).toBeNull();
    expect(fileArea('projects/alpha/requirements.md').area).toBe('requirements');
    expect(fileArea('projects/alpha/project.yaml').area).toBe('team');
    expect(requiredNeed('GET', '/api/projects')).toBeNull();
    expect(requiredNeed('POST', '/api/projects')).toEqual({ area: 'team', op: 'write' });
    expect(requiredNeed('PATCH', '/api/projects/alpha')).toEqual({ area: 'team', op: 'write' });
    expect(requiredNeed('PUT', '/api/files/projects/alpha/requirements.md')).toEqual({ area: 'requirements', op: 'write' });
  });

  it('first files: every type, Empty and Example, is a valid agent file; Workflow approval is recorded', () => {
    for (const type of PROJECT_TYPES) for (const example of [false, true]) {
      const text = firstAgentFile({ agent: 'first', type, example, requireApproval: true, project: 'P' });
      const r = parseAgent(text);
      expect(r.diagnostics.filter((d) => d.level === 'error'), `${type} ${example}`).toEqual([]);
      expect(r.agent?.frontmatter.builder?.approval).toBe(type === 'workflow' ? 'required' : undefined);
    }
    expect(requirementsTemplate({ name: 'Alpha', type: 'steps', agent: 'a' })).toMatch(/^# Alpha · Requirements\n/);
    expect(requirementsTemplate({ name: 'Alpha', type: 'steps', agent: 'a', example: true })).toMatch(/open enrollment/);
  });
});
