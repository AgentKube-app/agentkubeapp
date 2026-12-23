// What an agent file's steps use, read from the parsed file (parse.ts, the parser the engine and the builder use): its
// skills, its tools (the frontmatter's `tools:` and every `- do` row, in rules, else and Inbox decisions too) and its
// knowledge sources (the frontmatter's and each step's). `aka agent <name> check` compares it with what exists.
import type { AgentFile, DoAction, Sequence } from './types.js';

/** The engine's own tools: an agent may use them without a tool file. */
export const AGENT_BUILT_IN_TOOLS: readonly string[] = ['read_page', 'save_files', 'read_files'];

/** `agents`: the other agents the file names: the agents its run rows start (`- run agents [a, b] … -> step N`) and a step's `- handoff: agent <name>` reviewer. */
export interface AgentUses { skills: string[]; tools: string[]; knowledge: string[]; agents: string[] }

const uniq = (xs: Iterable<unknown>) => [...new Set([...xs].filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean))];
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The skills, tools (not the engine's own) and knowledge sources an agent file names. */
export function agentUses(agent: AgentFile): AgentUses {
  const fm = agent.frontmatter;
  const rows: DoAction[] = [];
  for (const s of agent.steps) {
    const seqs: Sequence[] = [...s.branches.map((b) => b.then), ...(s.else ? [s.else] : []), ...(s.decisions?.approved ? [s.decisions.approved] : []), ...(s.decisions?.changes ? [s.decisions.changes] : [])];
    rows.push(...s.actions, ...seqs.flatMap((q) => q.actions));
  }
  return {
    skills: uniq(listOf(fm.skills)),
    tools: uniq([...listOf(fm.tools), ...rows.map((r) => r.skill)]).filter((t) => !AGENT_BUILT_IN_TOOLS.includes(t)),
    knowledge: uniq([...listOf(fm.knowledge), ...agent.steps.flatMap((s) => listOf(s.knowledge))]),
    agents: uniq(agent.steps.flatMap((s) => [...(s.runs ?? []).flatMap((r) => r.agents), ...(s.handoffAgent ? [s.handoffAgent.name] : [])])),
  };
}
