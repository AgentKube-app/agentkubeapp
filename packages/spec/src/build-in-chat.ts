// Building in your chat (option B): an AI app (Claude, ChatGPT, Codex, Copilot through the MCP door, or a script through the
// SDK or `aka agent new <name> --in-chat`) builds the agent with its own model, so the person's AI app plan pays and
// AgentKube.app's builder and key are not used. Same interfaces as the builder (POST /api/builder/sessions, …/messages,
// …/apply), a new implementation: the session never calls a model. These are its pure parts, shared by the server, the SDK,
// the CLI and the door: the build guide (the public file formats, the organization's agent types, teams of agents and the
// analyst/tester process; never the hosted builder's own prompt or agent files) and the next list (what the files sent so
// far still miss, each with what to build and why).
import { agentUses } from './agent-uses.js';
import type { AgentFile, Sequence, Step } from './types.js';
import { words } from './words.js';

/** The `caller` of a builder session built in an AI app's chat (POST /api/builder/sessions `{ caller: 'ai-app' }`). */
export const AI_APP_CALLER = 'ai-app' as const;
export type BuilderCaller = typeof AI_APP_CALLER;

/** A file an AI app sends on its turn: the whole file, or a unified diff for a file that exists. */
export type BuildFile = { path: string; content: string; diff?: undefined } | { path: string; diff: string; content?: undefined };

/** One agent type as the guide shows it (the AgentTypes interface's template: its id, title, summary, step counts, its
 *  "Required parts" and "Questions the builder must ask" lines). */
export interface BuildGuideType {
  type: string;
  title: string;
  summary: string;
  status: 'active' | 'on-hold';
  steps: { min: number; max?: number };
  mustHave: string[];
  ask: string[];
}

const w = (k: Parameters<typeof words>[0], vars?: Record<string, string | number>) => words(k, 'sdk', vars);

const stepsText = (s: { min: number; max?: number }) => (s.max !== undefined && s.max === s.min ? `exactly ${s.min}` : s.max !== undefined ? `${s.min} to ${s.max}` : `${s.min} or more`);

/** The build guide: how to build (ask, design, pick types, build, test), teams of agents, the organization's agent types,
 *  and the agent, skill and tool file formats. */
export function buildGuide(types: readonly BuildGuideType[]): string {
  const rows = types.map((t) => (t.status === 'on-hold'
    ? `- ${t.type} (${t.title}), ${w('buildInChat.guide.typeOnHold')}`
    : [
        `- ${t.type} (${t.title}): ${t.summary} ${w('buildInChat.guide.steps', { steps: stepsText(t.steps) })}`,
        ...(t.mustHave.length ? [`  ${w('buildInChat.guide.mustHave')} ${t.mustHave.join(' ')}`] : []),
        ...(t.ask.length ? [`  ${w('buildInChat.guide.ask')} ${t.ask.join(' ')}`] : []),
      ].join('\n')));
  return [
    w('buildInChat.guide.intro'),
    w('buildInChat.guide.process'),
    w('buildInChat.guide.teams'),
    [w('buildInChat.guide.types'), ...rows].join('\n'),
    w('buildInChat.guide.agentFile'),
    w('buildInChat.guide.skillFile'),
    w('buildInChat.guide.toolFile'),
    w('buildInChat.guide.send'),
  ].join('\n\n');
}

/** One thing still to build, with what and why (`text`). */
export interface NextItem {
  kind: 'agent-file' | 'agent' | 'skill' | 'tool' | 'knowledge' | 'type' | 'file';
  /** What to build or fix (an agent, skill, tool or source name; the agent for a type or file problem). */
  name: string;
  /** The agent that needs it. */
  agent: string;
  text: string;
}

/** What the next list is made from: the agent files to check (proposed in this conversation, or the agent it changes), and
 *  what exists or is proposed. */
export interface BuildState {
  agents: ReadonlyArray<{ name: string; file: AgentFile }>;
  have: { agents: ReadonlySet<string>; skills: ReadonlySet<string>; tools: ReadonlySet<string>; knowledge: ReadonlySet<string> };
  /** Each agent's problems against its type (step counts, a task without tools …), from the AgentTypes interface. */
  typeProblems?: Readonly<Record<string, readonly string[]>>;
  /** Each agent's other problems (an instructions file that is not there …). */
  fileProblems?: Readonly<Record<string, readonly string[]>>;
  /** The agent this conversation builds, when neither a proposal nor the repository has its file. */
  missingAgentFile?: string;
}

const seqsOf = (s: Step): Sequence[] => [...s.branches.map((b) => b.then), ...(s.else ? [s.else] : []), ...(s.decisions?.approved ? [s.decisions.approved] : []), ...(s.decisions?.changes ? [s.decisions.changes] : [])];
/** The first step whose rows run this tool. */
const stepUsing = (a: AgentFile, tool: string): Step | undefined => a.steps.find((s) => [...s.actions, ...seqsOf(s).flatMap((q) => q.actions)].some((x) => x.skill === tool));

/** What is still missing, agent by agent: the agents its run rows and agent reviewers name, its tools (not the engine's own, not an MCP
 *  server's `server.tool`), skills and knowledge sources, then its type's and its file's problems. Each item once. */
export function buildNext(s: BuildState): NextItem[] {
  const out: NextItem[] = [];
  const seen = new Set<string>();
  const add = (i: NextItem) => { const k = `${i.kind}:${i.name}:${i.kind === 'type' || i.kind === 'file' ? i.text : ''}`; if (!seen.has(k)) { seen.add(k); out.push(i); } };
  if (s.missingAgentFile) add({ kind: 'agent-file', name: s.missingAgentFile, agent: s.missingAgentFile, text: w('buildInChat.next.agentFile', { agent: s.missingAgentFile }) });
  for (const { name: agent, file } of s.agents) {
    const uses = agentUses(file);
    for (const step of file.steps) for (const r of step.runs ?? []) for (const a of r.agents) {
      if (s.have.agents.has(a)) continue;
      const row = r.each ? `run agent ${a} for each ${r.each.list}` : `run agents [${r.agents.join(', ')}] ${r.order === 'in-order' ? 'in order' : 'together'}`;
      add({ kind: 'agent', name: a, agent, text: w('buildInChat.next.agent', { name: a, step: step.n, agent, row }) });
    }
    // a step's agent reviewer (`- handoff: agent <name> (max N rounds)`) is an agent file of its own too
    for (const step of file.steps) {
      const ha = step.handoffAgent;
      if (!ha || s.have.agents.has(ha.name)) continue;
      add({ kind: 'agent', name: ha.name, agent, text: w('buildInChat.next.reviewer', { name: ha.name, step: step.n, agent, rounds: ha.maxRounds }) });
    }
    for (const t of uses.tools) {
      if (s.have.tools.has(t) || t.includes('.')) continue;
      const st = stepUsing(file, t);
      add({ kind: 'tool', name: t, agent, text: st ? w('buildInChat.next.toolStep', { name: t, step: st.n, agent, stepName: st.name }) : w('buildInChat.next.toolListed', { name: t, agent }) });
    }
    for (const k of uses.skills) if (!s.have.skills.has(k)) add({ kind: 'skill', name: k, agent, text: w('buildInChat.next.skill', { name: k, agent }) });
    for (const k of uses.knowledge) if (!s.have.knowledge.has(k)) add({ kind: 'knowledge', name: k, agent, text: w('buildInChat.next.knowledge', { name: k, agent }) });
    const type = String(file.frontmatter.builder?.type ?? '');
    for (const p of s.typeProblems?.[agent] ?? []) add({ kind: 'type', name: agent, agent, text: w('buildInChat.next.type', { agent, type, problem: p }) });
    for (const p of s.fileProblems?.[agent] ?? []) add({ kind: 'file', name: agent, agent, text: w('buildInChat.next.file', { agent, problem: p }) });
  }
  return out;
}

/** The next list in a few lines: Ready, or what is still to build. */
export function nextText(items: readonly NextItem[]): string {
  return items.length ? [w('buildInChat.nextHeading'), ...items.map((i) => `- ${i.text}`)].join('\n') : w('buildInChat.ready');
}
