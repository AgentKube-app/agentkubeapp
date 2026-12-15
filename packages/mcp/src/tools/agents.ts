// Agents group: projects, agents, agent files, skills and tools. One entry per tool (see ../tool.ts and account.ts's whoami).
// A file's text comes in the tool's input and reaches the command as its --file (the adapter's `files`). New agent and skill
// files use `aka files save <path> --new` (the existing PUT /api/files/:path).
import { z } from 'zod';
import { agentSteps, repositoryFile, words } from '@agentkubeapp/core';
import { parseAgent, validate } from '@agentkubeapp/spec';
import { COMMANDS } from 'agentkubeapp/dist/commands.js';
import { FIRST_WORDS } from 'agentkubeapp/dist/cli.js';
import { RESERVED_AGENT_NAMES } from 'agentkubeapp/dist/grammar.js';
import { tool, type ToolEntry } from '../tool.js';

/** Every word aka reads as a command: the first words of the registry's commands, every word of their names
 *  (`approve`, `publish`, `pick` …), and the words an agent can't be called. `aka agent <name> show` runs
 *  `<name> show`, so a name among these would run another command. */
const COMMAND_WORDS: ReadonlySet<string> = new Set([...FIRST_WORDS, ...RESERVED_AGENT_NAMES, ...COMMANDS.flatMap((c) => c.name.split(' ')), 'gateway', 'agent']);

/** A name the CLI reads as an option (`-…`), a folder step or a path. */
const notPlain = (s: string) => !s.trim() || s.startsWith('-') || /[/\\]/.test(s) || s === '.' || s === '..';
const refuse = (name: string) => [words('account.aiAppNameIsCommand', 'sdk', { name })];
/** An agent's name: refused when aka would read it as a command, an option or a path; nothing is sent. */
export const agentNameProblems = (name: unknown): string[] => (typeof name === 'string' && (notPlain(name) || COMMAND_WORDS.has(name.toLowerCase())) ? refuse(name) : []);
/** Any other name (a skill, a tool, an agent type): refused when it is an option or a path. */
export const nameProblems = (name: unknown): string[] => (typeof name === 'string' && notPlain(name) ? refuse(name) : []);
/** A repository path: never an option. */
const pathProblems = (path: unknown): string[] => (typeof path === 'string' && (!path.trim() || path.startsWith('-')) ? refuse(path) : []);

/** @agentkubeapp/spec's checks of an agent file (parseAgent, then validate): its errors, as the console's notice lists them. */
export function agentFileErrors(markdown: string): string[] {
  const parsed = parseAgent(markdown);
  const all = [...parsed.diagnostics, ...(parsed.agent ? validate(parsed.agent) : [])].filter((d) => d.level === 'error');
  return all.length ? [words('account.aiAppAgentFileErrors', 'sdk'), ...all.map((d) => `${d.line !== undefined ? `Line ${d.line}: ` : ''}${d.message}`)] : [];
}

const opt = (v: unknown) => (typeof v === 'string' && v !== '' ? v : undefined);

export const AGENT_TOOLS: ToolEntry[] = [
  tool({ name: 'list_projects', command: 'projects', scope: 'account:read', hint: 'read', input: {}, line: () => ({ words: ['projects'] }) }),
  // `aka agents` runs in main(): its core call, sdk.agents()
  tool({ name: 'list_agents', command: 'agents', scope: 'agents:read', hint: 'read', project: true, input: {}, line: () => ({ words: ['agents'] }),
    core: ({ sdk }) => sdk.agents() }),
  tool<{ name: string }>({ name: 'show_agent', command: 'show', scope: 'agents:read', hint: 'read', project: true,
    input: { name: z.string() }, check: (i) => agentNameProblems(i.name), line: (i) => ({ words: ['agent', i.name, 'show'] }) }),
  tool<{ type?: string }>({ name: 'agent_type_rules', command: 'agent-types', scope: 'agents:read', hint: 'read',
    input: { type: z.string().optional() }, check: (i) => nameProblems(i.type), line: (i) => ({ words: ['agent-types', ...(i.type ? [i.type] : [])] }) }),
  // an agent's file by its name (`aka agent <name> steps` names the path, then `aka files show <path>`), or any file by its path
  tool<{ name?: string; path?: string }>({ name: 'get_agent_file', command: 'files show', scope: 'agents:read', hint: 'read', project: true,
    input: { name: z.string().optional(), path: z.string().optional() },
    check: (i) => (!i.name === !i.path ? [words('account.aiAppNameOrPath', 'sdk')] : [...agentNameProblems(i.name), ...pathProblems(i.path)]),
    line: (i) => ({ words: ['files', 'show', i.path ?? ''] }),
    core: async ({ client, input }) => {
      if (input.path) return await repositoryFile(client, input.path);
      const steps = await agentSteps(client, input.name!);
      return { ...(await repositoryFile(client, steps.path)), steps };
    } }),
  // an agent that exists: `aka agent <name> steps set --file agent.md --yes`; a new one: `aka files save agents/<name>.md --new`
  tool<{ name: string; markdown: string; new?: boolean }>({ name: 'save_agent_file', command: 'steps set', scope: 'agents:write', hint: 'destructive', yes: true, project: true,
    input: { name: z.string(), markdown: z.string(), new: z.boolean().optional() },
    check: (i) => { const n = agentNameProblems(i.name); return n.length ? n : agentFileErrors(i.markdown); },
    line: (i) => (i.new ? { words: ['files', 'save', `agents/${i.name}.md`], flags: { new: true } } : { words: ['agent', i.name, 'steps', 'set'] }),
    files: (i) => ({ file: { name: 'agent.md', text: i.markdown } }) }),
  // a skill's whole SKILL.md: `aka files save skills/<name>/SKILL.md --file SKILL.md --yes` (a new one with --new)
  tool<{ name: string; content: string; new?: boolean }>({ name: 'save_skill', command: 'files save', scope: 'agents:write', hint: 'destructive', yes: true, project: true,
    input: { name: z.string(), content: z.string(), new: z.boolean().optional() },
    check: (i) => nameProblems(i.name),
    line: (i) => ({ words: ['files', 'save', `skills/${i.name}/SKILL.md`], ...(i.new ? { flags: { new: true } } : {}) }),
    files: (i) => ({ file: { name: 'SKILL.md', text: i.content } }) }),
  tool<{ name: string; description: string; kind?: string; method?: string; url?: string; headers?: string; body?: string; pick?: string; sql?: string; connection?: string; command?: string; notes?: string; inputs?: Array<Record<string, unknown>> }>({
    name: 'save_tool', command: 'tools save', scope: 'agents:write', hint: 'destructive', project: true,
    input: {
      name: z.string(), description: z.string(), kind: z.enum(['http', 'sql', 'command']).optional(),
      method: z.string().optional(), url: z.string().optional(), headers: z.string().optional(), body: z.string().optional(), pick: z.string().optional(),
      sql: z.string().optional(), connection: z.string().optional(), command: z.string().optional(), notes: z.string().optional(),
      inputs: z.array(z.object({ name: z.string(), type: z.enum(['string', 'number', 'boolean']).optional(), description: z.string().optional(), required: z.boolean().optional() })).optional(),
    },
    check: (i) => nameProblems(i.name),
    line: (i) => ({ words: ['tools', 'save', i.name], flags: {
      description: i.description, kind: opt(i.kind), method: opt(i.method), url: opt(i.url), headers: opt(i.headers), body: opt(i.body), pick: opt(i.pick),
      sql: opt(i.sql), connection: opt(i.connection), command: opt(i.command), notes: opt(i.notes), inputs: i.inputs ? JSON.stringify(i.inputs) : undefined,
    } }) }),
  // runs the organization's own tool once: it may reach outside systems, so the chat app asks first
  tool<{ tool: string; args?: Record<string, unknown> }>({ name: 'test_tool', command: 'tools test', scope: 'agents:write', hint: 'destructive', project: true,
    input: { tool: z.string(), args: z.record(z.unknown()).optional() },
    check: (i) => nameProblems(i.tool),
    line: (i) => ({ words: ['tools', 'test', i.tool], ...(i.args ? { flags: { args: JSON.stringify(i.args) } } : {}) }) }),
];
