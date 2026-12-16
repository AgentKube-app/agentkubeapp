// The approval rules: the ONE place that says which commands need an approval in the Inbox before they run, and where
// from. One entry per CLI command (its registry name, commands.ts / commands/registry.ts), with:
//   - channels: where it needs approval: `ai-app` (the MCP door), `console`, `cli`, `sdk` (turning one on is a one-line edit)
//   - when:     the command lines it applies to (absent: every line of the command), e.g. `project set --approval off`
//   - title:    the Inbox item's title (a words.ts entry: "Approval needed: <title>")
//   - vars:     the title's values, read from the command line
//   - facts:    the facts the Inbox item shows
//   - gate:     who may approve: a roles-policy action id (words.ts `action.<gate>`), as the other approvals' gates
// The Inbox item, Approve / Request changes and the carry-on are the existing approval flow's; nothing here is a new card.
import { words, type WordKey, type WordSurface, type WordVars } from './words.js';

/** Where a command was asked from. */
export type ApprovalChannel = 'ai-app' | 'console' | 'cli' | 'sdk';
export const APPROVAL_CHANNELS: readonly ApprovalChannel[] = ['ai-app', 'console', 'cli', 'sdk'];

/** A command line as typed after `aka`: its words and its options (the MCP door's CommandLine has this shape). */
export interface ApprovalLine { words: readonly string[]; flags?: Readonly<Record<string, unknown>> }

/** A fact the Inbox item shows: the full command, the project, where it was asked from. */
export type ApprovalFact = 'command' | 'project' | 'from';

export interface ApprovalRule {
  /** The CLI registry command's name, e.g. 'delete' (aka agent <name> delete), 'members invite'. */
  command: string;
  /** Which channels need the approval. */
  channels: Readonly<Record<ApprovalChannel, boolean>>;
  /** The lines of the command it applies to (absent: all). */
  when?: (line: ApprovalLine) => boolean;
  /** The Inbox title (words.ts). */
  title: WordKey;
  /** The title's {placeholders}, from the command line (a value not on the line reads `approvalRules.unnamed`). */
  vars: (line: ApprovalLine) => Record<string, string | undefined>;
  facts: readonly ApprovalFact[];
  /** Who may approve: a roles-policy action id (`action.<gate>` in words.ts). */
  gate: string;
}

/** Today: only AI apps need the approval; the console, the CLI and the SDK run these as before. */
const AI_APP: ApprovalRule['channels'] = { 'ai-app': true, console: false, cli: false, sdk: false };
const FACTS: readonly ApprovalFact[] = ['command', 'project', 'from'];

const word = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
/** The k-th word after `w` on the line (`aka agent <name> delete`: after('agent') is the name). */
export const wordAfter = (line: ApprovalLine, w: string, k = 1): string | undefined => {
  const i = line.words.indexOf(w);
  return i < 0 ? undefined : word(line.words[i + k]);
};
const flag = (line: ApprovalLine, name: string): string | undefined => {
  const v = line.flags?.[name];
  return typeof v === 'string' ? word(v) : typeof v === 'number' ? String(v) : undefined;
};
/** The project a line acts in: `aka project <name> …`, else its --project. */
export const projectOfLine = (line: ApprovalLine): string | undefined => wordAfter(line, 'project') ?? flag(line, 'project');
const project = (line: ApprovalLine) => projectOfLine(line);

export const APPROVAL_RULES: readonly ApprovalRule[] = [
  { command: 'delete', channels: AI_APP, title: 'approvalRules.title.agentDelete', vars: (l) => ({ name: wordAfter(l, 'agent') }), facts: FACTS, gate: 'agent.delete' },
  { command: 'conversation reset', channels: AI_APP, title: 'approvalRules.title.conversationReset', vars: (l) => ({ id: wordAfter(l, 'conversation') }), facts: FACTS, gate: 'conversation.delete' },
  { command: 'conversation delete', channels: AI_APP, title: 'approvalRules.title.conversationDelete', vars: (l) => ({ id: wordAfter(l, 'conversation') }), facts: FACTS, gate: 'conversation.delete' },
  { command: 'conversation files', channels: AI_APP, when: (l) => l.words.includes('delete-unsaved'), title: 'approvalRules.title.conversationDeleteUnsaved', vars: (l) => ({ id: wordAfter(l, 'conversation') }), facts: FACTS, gate: 'conversation.deleteUnsaved' },
  { command: 'project set', channels: AI_APP, when: (l) => flag(l, 'approval')?.toLowerCase() === 'off', title: 'approvalRules.title.projectApprovalOff', vars: (l) => ({ project: project(l) }), facts: FACTS, gate: 'project.change' },
  { command: 'project connect github', channels: AI_APP, title: 'approvalRules.title.projectConnectGithub', vars: (l) => ({ project: project(l) }), facts: FACTS, gate: 'repo.connectGitHub' },
  { command: 'project disconnect', channels: AI_APP, title: 'approvalRules.title.projectDisconnect', vars: (l) => ({ project: project(l) }), facts: FACTS, gate: 'repo.disconnect' },
  { command: 'project team add', channels: AI_APP, title: 'approvalRules.title.projectTeamAdd', vars: (l) => ({ who: wordAfter(l, 'add'), roles: wordAfter(l, 'add', 2), project: project(l) }), facts: FACTS, gate: 'team.editRoles' },
  { command: 'project team remove', channels: AI_APP, title: 'approvalRules.title.projectTeamRemove', vars: (l) => ({ who: wordAfter(l, 'remove'), project: project(l) }), facts: FACTS, gate: 'team.editRoles' },
  { command: 'members invite', channels: AI_APP, title: 'approvalRules.title.membersInvite', vars: (l) => ({ who: wordAfter(l, 'invite') ?? flag(l, 'file') }), facts: FACTS, gate: 'team.invite' },
  { command: 'members role', channels: AI_APP, title: 'approvalRules.title.membersRole', vars: (l) => ({ who: wordAfter(l, 'role'), roles: wordAfter(l, 'role', 2) }), facts: FACTS, gate: 'team.editRoles' },
  { command: 'members remove', channels: AI_APP, title: 'approvalRules.title.membersRemove', vars: (l) => ({ who: wordAfter(l, 'remove') }), facts: FACTS, gate: 'team.remove' },
  { command: 'groups create', channels: AI_APP, title: 'approvalRules.title.groupsCreate', vars: (l) => ({ name: wordAfter(l, 'create') }), facts: FACTS, gate: 'team.newGroup' },
  { command: 'groups delete', channels: AI_APP, title: 'approvalRules.title.groupsDelete', vars: (l) => ({ id: wordAfter(l, 'delete') }), facts: FACTS, gate: 'team.deleteGroup' },
  { command: 'groups add', channels: AI_APP, title: 'approvalRules.title.groupsAdd', vars: (l) => ({ id: wordAfter(l, 'add'), who: wordAfter(l, 'add', 2) }), facts: FACTS, gate: 'team.editGroup' },
  { command: 'groups remove', channels: AI_APP, title: 'approvalRules.title.groupsRemove', vars: (l) => ({ id: wordAfter(l, 'remove'), who: wordAfter(l, 'remove', 2) }), facts: FACTS, gate: 'team.editGroup' },
  { command: 'groups role', channels: AI_APP, title: 'approvalRules.title.groupsRole', vars: (l) => ({ id: wordAfter(l, 'role'), roles: wordAfter(l, 'role', 2) }), facts: FACTS, gate: 'team.editGroup' },
  { command: 'knowledge remove', channels: AI_APP, title: 'approvalRules.title.knowledgeRemove', vars: (l) => ({ source: wordAfter(l, 'remove') }), facts: FACTS, gate: 'knowledge.remove' },
  // aka agent <name> publish (AI apps: --scope org only); the console's Publish to Gallery gate
  { command: 'publish', channels: AI_APP, title: 'approvalRules.title.agentPublish', vars: (l) => ({ name: wordAfter(l, 'agent') }), facts: FACTS, gate: 'gallery.publish' },
];

/** The rule that makes `command` (a registry name) on `line` need approval when asked from `channel`, else undefined.
 *  A rule with a `when` and no line known applies (never run a gated command unchecked). */
export function approvalRuleFor(command: string, channel: ApprovalChannel, line?: ApprovalLine): ApprovalRule | undefined {
  return APPROVAL_RULES.find((r) => r.command === command && r.channels[channel] && (!r.when || !line || r.when(line)));
}

/** The Inbox title of a rule for one line (without "Approval needed: "). */
export function approvalTitleOf(rule: ApprovalRule, line: ApprovalLine, surface: WordSurface = 'sdk'): string {
  const vars: Record<string, string> = {};
  for (const [k, v] of Object.entries(rule.vars(line))) {
    vars[k] = v ?? (k === 'project' ? words('approvalRules.currentProject', surface) : words('approvalRules.unnamed', surface));
  }
  return words(rule.title, surface, vars as WordVars);
}

/** The command line as the CLI would be typed: `aka <words> --<flag> <value> …` (false and absent options left out). */
export function approvalCommandText(line: ApprovalLine): string {
  const opts = Object.entries(line.flags ?? {}).flatMap(([k, v]) => (v === undefined || v === false || v === null ? [] : v === true ? [`--${k}`] : [`--${k}`, String(v)]));
  return ['aka', ...line.words, ...opts].join(' ');
}

/** The facts the Inbox item shows for a rule and one line, labelled in words.ts. `from`: the app's name or the channel. */
export function approvalFactsOf(rule: ApprovalRule, line: ApprovalLine, o: { from?: string; project?: string } = {}, surface: WordSurface = 'sdk'): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of rule.facts) {
    const v = f === 'command' ? approvalCommandText(line) : f === 'project' ? (o.project ?? projectOfLine(line)) : o.from;
    if (v) out[words(`approvalRules.fact.${f}`, surface)] = v;
  }
  return out;
}
