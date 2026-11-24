// The fixed vocabulary of roles and access: the 13 role ids and their design labels, the 14 areas in the design's
// column order. The matrix itself (which role has which cell) is not here: it comes from the signed roles policy
// (policy.ts, `.agentkubeapp/policy/roles.md`, ), with the signed default compiled in (policy-default.ts).
// Kept apart from roles.ts so the policy parser can use these names without an import cycle.

/** The design's areas, in its column order (`PM_SECTIONS`). */
export const PM_SECTIONS = ['Requirements', 'Agents', 'Tests', 'Deploy', 'Go live', 'Conversations', 'Skills', 'MCP and tools', 'Memory', 'Knowledge', 'Channels', 'Team', 'Settings', 'Repository'] as const;

export const ROLES = ['owner', 'admin', 'project-manager', 'stakeholder', 'business-analyst', 'builder', 'developer', 'qa', 'release-manager', 'infrastructure', 'security', 'billing', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner', admin: 'Admin', 'project-manager': 'Project manager', stakeholder: 'Stakeholder', 'business-analyst': 'Business analyst', builder: 'Builder',
  developer: 'Developer', qa: 'QA', 'release-manager': 'Release manager', infrastructure: 'Infrastructure', security: 'Security', billing: 'Billing', viewer: 'Viewer',
};

export const AREAS = ['requirements', 'agents', 'tests', 'deploy', 'golive', 'conversations', 'skills', 'mcp', 'memory', 'knowledge', 'channels', 'team', 'settings', 'repository'] as const;
export type Area = (typeof AREAS)[number];

/** A cell: three letters, 'r'/'w'/'d' or '-' in that order ("rw-"). */
export type Cell = string;
export type AreaPermissions = Record<Area, Cell>;
/** A whole matrix: every role's cells by area. */
export type Matrix = Record<Role, AreaPermissions>;

/** A cell as the policy writes it: exactly three characters, r or -, w or -, d or -. */
export const CELL_RE = /^[r-][w-][d-]$/;
