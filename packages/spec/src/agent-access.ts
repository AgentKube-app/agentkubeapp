// G9 + M7, who may talk to an agent: `access:` in the agent file, and the one rule every way in applies (the widget, the
// hosted chat page and its preview, API sessions, members' own conversations, channels, approvals in a conversation).
// One place for the server, the SDK, the CLI (`aka agents`) and the docs.
//
//   access: public                  # anyone, no sign-in (also when `access:` is absent)
//   access: signed-in               # anyone authenticated: a widget token (G1), an SSO or AgentKube sign-in, or a verified
//                                   # channel identity
//   access: members                 # members of the organization (`private`, the G9 word, is the same)
//   access: { teams: [hr, finance] } # only people in those teams (teams.yaml; a team may take its members from a directory
//                                   # group with members_from)
//
// Channels: an agent that is not public answers a channel user only when the channel gives a verified identity (Microsoft
// Teams on a single-tenant bot); Slack, WhatsApp, SMS and email are not verified today and are refused.

export type AgentAccess = 'public' | 'signed-in' | 'members' | 'teams';
export const AGENT_ACCESS_VALUES: readonly AgentAccess[] = ['public', 'signed-in', 'members', 'teams'];
/** The G9 word kept for agent files written before M7: `private` is `members`. */
export const AGENT_ACCESS_ALIASES: Readonly<Record<string, AgentAccess>> = { private: 'members' };
/** An agent file without `access:`. Public, so agents written before G9 keep working on the widgets that use them today. */
export const AGENT_ACCESS_DEFAULT: AgentAccess = 'public';
/** The frontmatter value as the parser keeps it: one of the words, or the teams form. */
export type AgentAccessValue = 'public' | 'signed-in' | 'members' | 'private' | { teams: string[] };
/** The rule an agent's `access:` says: its level and, for `teams`, the team ids. */
export interface AgentAccessRule { level: AgentAccess; teams: string[] }

const TEAM_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const AGENT_ACCESS_INVALID = `frontmatter "access" must be public, signed-in, members (or private) or { teams: [<team id>, …] }; using ${AGENT_ACCESS_DEFAULT}`;
export const AGENT_ACCESS_TEAMS_INVALID = 'frontmatter "access" teams must name at least one team id from teams.yaml, for example access: { teams: [hr, finance] }';

/** Read the frontmatter's `access` value. `value`: what to keep (undefined: drop it); `error`/`warning`: the diagnostic.
 *  An unknown word is a warning and the default applies (as before M7); a teams form (or `access: teams`) that names no
 *  valid team is an error, so an agent meant for a few people never runs for everyone by mistake. */
export function parseAgentAccess(raw: unknown): { value?: AgentAccessValue; error?: string; warning?: string } {
  if (typeof raw === 'string') {
    const v = raw.trim().toLowerCase();
    if (v === 'public' || v === 'signed-in' || v === 'members' || v === 'private') return { value: v };
    if (v === 'teams') return { error: AGENT_ACCESS_TEAMS_INVALID };
    return { warning: AGENT_ACCESS_INVALID };
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const o = raw as Record<string, unknown>;
    if (o.teams === undefined || Object.keys(o).some((k) => k !== 'teams')) return { error: AGENT_ACCESS_TEAMS_INVALID };
    const list = typeof o.teams === 'string' ? o.teams.split(',') : o.teams;
    if (!Array.isArray(list)) return { error: AGENT_ACCESS_TEAMS_INVALID };
    const ids = list.map((t) => (typeof t === 'string' ? t.trim().toLowerCase() : ''));
    if (!ids.length || ids.some((t) => !TEAM_ID.test(t))) return { error: AGENT_ACCESS_TEAMS_INVALID };
    return { value: { teams: [...new Set(ids)] } };
  }
  return { warning: AGENT_ACCESS_INVALID };
}

/** The agent's rule from its front matter (absent or unknown: the default; `private`: members). */
export function agentAccessRuleOf(frontmatter: { access?: unknown } | null | undefined): AgentAccessRule {
  const v = frontmatter?.access;
  if (typeof v === 'string') {
    const w = AGENT_ACCESS_ALIASES[v] ?? v;
    if (w === 'public' || w === 'signed-in' || w === 'members') return { level: w, teams: [] };
    return { level: AGENT_ACCESS_DEFAULT, teams: [] };
  }
  if (v && typeof v === 'object' && Array.isArray((v as { teams?: unknown }).teams)) {
    const teams = ((v as { teams: unknown[] }).teams).filter((t): t is string => typeof t === 'string' && !!t);
    // a teams form with no team (only reachable from a hand-built value): nobody but the organization's integrations
    return { level: 'teams', teams };
  }
  return { level: AGENT_ACCESS_DEFAULT, teams: [] };
}
/** The agent's access level from its front matter (absent or unknown: the default; `private`: members). */
export function agentAccessOf(frontmatter: { access?: unknown } | null | undefined): AgentAccess {
  return agentAccessRuleOf(frontmatter).level;
}

export const AGENT_ACCESS_LABELS: Record<AgentAccess, string> = { public: 'Public', 'signed-in': 'Signed-in', members: 'Members', teams: 'Teams' };
/** One line for a person: what the level means. */
export const AGENT_ACCESS_MEANING: Record<AgentAccess, string> = {
  public: 'anyone, no sign-in',
  'signed-in': 'anyone signed in (a widget token, SSO or AgentKube sign-in, or a verified channel)',
  members: 'members of the organization only',
  teams: 'people in the named teams only',
};
/** "Teams: hr, finance" or the level's label. */
export function agentAccessText(rule: AgentAccessRule): string {
  return rule.level === 'teams' ? `${AGENT_ACCESS_LABELS.teams}: ${rule.teams.join(', ') || '(none)'}` : AGENT_ACCESS_LABELS[rule.level];
}

/** Who is asking, as the server resolved it.
 *  - `integration`: the organization's own integration (an API key; a runtime with sign-in turned off): any level.
 *  - `person`: a verified person (a console or SSO sign-in, a widget token's user, a verified channel identity), whether
 *    they are a member of the organization, and their teams. `until` (ISO): a widget token's end; past it, the person is
 *    no longer signed in.
 *  - `unverified`: a channel that cannot say who is writing (Slack, WhatsApp, SMS, email today).
 *  - null: nobody signed in. */
export type AgentAccessCaller =
  | { kind: 'integration' }
  | { kind: 'person'; email: string; member: boolean; teams: string[]; until?: string }
  | { kind: 'unverified'; channel: string }
  | null;

/** Why this caller may not talk to this agent, or null when they may. */
export type AgentAccessRefusal = { status: 401 | 403; error: string; access: AgentAccess; private: true; expired?: true };
export function agentAccessRefusal(rule: AgentAccessRule | AgentAccess, who: AgentAccessCaller, now = Date.now()): AgentAccessRefusal | null {
  const r: AgentAccessRule = typeof rule === 'string' ? { level: rule, teams: [] } : rule;
  if (r.level === 'public') return null;
  if (who?.kind === 'integration') return null;
  const no = (error: string, status: 401 | 403 = 403, expired = false): AgentAccessRefusal => ({ status, error, access: r.level, private: true, ...(expired ? { expired: true as const } : {}) });
  if (who?.kind === 'unverified') return no(agentAccessUnverifiedChannel(r.level));
  if (!who) return no(r.level === 'signed-in' ? AGENT_SIGNED_IN_NEEDS_USER : AGENT_PRIVATE_NEEDS_USER);
  if (who.until !== undefined) {
    const until = Date.parse(who.until);
    if (!Number.isFinite(until) || until <= now) return no(AGENT_PRIVATE_EXPIRED, 401, true);
  }
  if (r.level === 'signed-in') return null;
  if (r.level === 'members') return who.member ? null : no(AGENT_MEMBERS_ONLY);
  const mine = new Set(who.teams.map((t) => t.toLowerCase()));
  return r.teams.some((t) => mine.has(t.toLowerCase())) ? null : no(AGENT_TEAMS_ONLY);
}

export const AGENT_SIGNED_IN_NEEDS_USER = 'This agent answers only signed-in people: sign in, or pass a widget token from your site (data-token).';
export const AGENT_PRIVATE_NEEDS_USER = 'This agent is private: it answers only signed-in members of the organization (a widget token from your site, data-token).';
export const AGENT_PRIVATE_EXPIRED = 'The signed-in user has expired: pass a fresh widget token (AgentKube.identify(token)).';
export const AGENT_MEMBERS_ONLY = 'This agent answers only members of the organization.';
export const AGENT_TEAMS_ONLY = 'This agent answers only people in the teams it is for.';
/** A channel that cannot say who is writing, on an agent that is not public. */
export function agentAccessUnverifiedChannel(level: AgentAccess): string {
  return `This agent answers only ${level === 'signed-in' ? 'signed-in people' : level === 'teams' ? 'people in the teams it is for' : 'members of the organization'}, and this channel cannot confirm who you are. Use the chat on the organization's site, or Microsoft Teams in the organization's tenant.`;
}

/** Re-check agent access every: how long a "this person may use this agent" decision is remembered before it is checked
 *  again, in minutes (0: every call). One organization setting; console, CLI, SDK and the server read this one list. */
export const ACCESS_CHECK_MINUTES = [0, 5, 15, 60] as const;
export type AccessCheckMinutes = (typeof ACCESS_CHECK_MINUTES)[number];
/** The default, also for organizations that never set it. */
export const ACCESS_CHECK_DEFAULT: AccessCheckMinutes = 15;
export const isAccessCheckMinutes = (v: unknown): v is AccessCheckMinutes => typeof v === 'number' && (ACCESS_CHECK_MINUTES as readonly number[]).includes(v);
