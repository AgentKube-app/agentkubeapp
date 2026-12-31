// Agents group: projects, agents, agent files, skills and tools. One entry per tool (see ../tool.ts and account.ts's whoami).
// A file's text comes in the tool's input and reaches the command as its --file (the adapter's `files`). New agent and skill
// files use `aka files save <path> --new` (the existing PUT /api/files/:path).
import { z } from 'zod/v3';
import { agentSteps, repositoryFile, words } from '@agentkubeapp/core';
import { parseAgent, validate } from '@agentkubeapp/spec';
import { tool, type ToolEntry } from '../tool.js';

// Names aka would read as a command, an option or a path are refused by the adapter's name guard (`names`, adapter.ts).

/** @agentkubeapp/spec's checks of an agent file (parseAgent, then validate): its errors, as the console's notice lists them. */
export function agentFileErrors(markdown: string): string[] {
  const parsed = parseAgent(markdown);
  const all = [...parsed.diagnostics, ...(parsed.agent ? validate(parsed.agent) : [])].filter((d) => d.level === 'error');
  return all.length ? [words('account.aiAppAgentFileErrors', 'sdk'), ...all.map((d) => `${d.line !== undefined ? `Line ${d.line}: ` : ''}${d.message}`)] : [];
}

const opt = (v: unknown) => (typeof v === 'string' && v !== '' ? v : undefined);

/** A tool's script file: a path inside tools/<name>/ (no option, no absolute path, no `.` or `..` step). */
type Script = { path: string; content: string; new?: boolean };
const scriptProblems = (scripts: Script[] | undefined): string[] => (scripts ?? []).flatMap((s) =>
  (!s.path.trim() || s.path.startsWith('-') || s.path.split(/[/\\]/).some((p) => p === '' || p === '.' || p === '..') ? [words('account.aiAppNameIsCommand', 'sdk', { name: s.path })] : []));

export const AGENT_TOOLS: ToolEntry[] = [
  tool({ name: 'list_projects', command: 'projects', scope: 'account:read', hint: 'read', input: {}, line: () => ({ words: ['projects'] }) }),
  // `aka agents` runs in main(): its core call, sdk.agents()
  tool({ name: 'list_agents', command: 'agents', scope: 'agents:read', hint: 'read', project: true, input: {}, line: () => ({ words: ['agents'] }),
    core: ({ sdk }) => sdk.agents() }),
  tool<{ name: string }>({ name: 'show_agent', whole: true, command: 'show', scope: 'agents:read', hint: 'read', project: true,
    input: { name: z.string() }, names: { name: 'agent' }, line: (i) => ({ words: ['agent', i.name, 'show'] }) }),
  tool<{ type?: string }>({ name: 'agent_type_rules', command: 'agent-types', scope: 'agents:read', hint: 'read',
    input: { type: z.string().optional() }, names: { type: 'name' }, line: (i) => ({ words: ['agent-types', ...(i.type ? [i.type] : [])] }) }),
  // an agent's file by its name (`aka agent <name> steps` names the path, then `aka files show <path>`), or any file by its path
  tool<{ name?: string; path?: string }>({ name: 'get_agent_file', whole: true, command: 'files show', scope: 'agents:read', hint: 'read', project: true,
    input: { name: z.string().optional(), path: z.string().optional() },
    names: { name: 'agent', path: 'path' },
    check: (i) => (!i.name === !i.path ? [words('account.aiAppNameOrPath', 'sdk')] : []),
    line: (i) => ({ words: ['files', 'show', i.path ?? ''] }),
    core: async ({ client, input }) => {
      if (input.path) return await repositoryFile(client, input.path);
      const steps = await agentSteps(client, input.name!);
      return { ...(await repositoryFile(client, steps.path)), steps };
    } }),
  // an agent that exists: `aka agent <name> steps set --file agent.md --yes`; a new one: `aka files save agents/<name>.md --new`.
  // A new agent joins its project as the builder's do: the save names the project (`project`, x-agentkubeapp-project) and
  // the same PUT /api/files route lists a new agent in that project's project.yaml (the default project needs no listing).
  tool<{ name: string; markdown: string; new?: boolean }>({ name: 'save_agent_file', command: 'steps set', scope: 'agents:write', hint: 'destructive', guide: 'smallEdits', yes: true, project: true,
    input: { name: z.string(), markdown: z.string(), new: z.boolean().optional() },
    // a new agent is built in this chat (new_agent: the build guide, then the next list); an AI app never saves one here
    names: { name: 'agent' }, check: (i) => (i.new ? [words('buildInChat.newAgentHere', 'sdk')] : agentFileErrors(i.markdown)),
    line: (i) => (i.new ? { words: ['files', 'save', `agents/${i.name}.md`], flags: { new: true } } : { words: ['agent', i.name, 'steps', 'set'] }),
    files: (i) => ({ file: { name: 'agent.md', text: i.markdown } }) }),
  // a skill's whole SKILL.md: `aka files save skills/<name>/SKILL.md --file SKILL.md --yes`. A new one is first made as
  // + New skill makes it (`aka skills add <name> --description …`, POST /api/skills: its folder and SKILL.md), then saved so
  tool<{ name: string; description?: string; content: string; new?: boolean }>({ name: 'save_skill', command: 'files save', scope: 'agents:write', hint: 'destructive', guide: 'smallEdits', yes: true, project: true,
    input: { name: z.string(), description: z.string().optional(), content: z.string(), new: z.boolean().optional() },
    names: { name: 'name' },
    check: (i) => (i.new && !i.description?.trim() ? ['A new skill needs a description: one line saying when it is used.'] : []),
    line: (i) => (i.new ? { words: ['skills', 'add', i.name], flags: { description: (i.description ?? '').trim() } } : { words: ['files', 'save', `skills/${i.name}/SKILL.md`] }),
    files: (i): Record<string, { name: string; text: string }> => (i.new ? {} : { file: { name: 'SKILL.md', text: i.content } }),
    then: (i) => (i.new ? [{ line: { words: ['files', 'save', `skills/${i.name}/SKILL.md`] }, files: { file: { name: 'SKILL.md', text: i.content } } }] : []) }),
  // the tool's form: `aka tools save <name> …`; then each script file: `aka files save tools/<name>/<path> --file <path> --yes`
  // (a new one with --new), as save_skill saves SKILL.md
  tool<{ name: string; description: string; kind?: string; method?: string; url?: string; headers?: string; body?: string; pick?: string; sql?: string; connection?: string; command?: string; notes?: string; inputs?: Array<Record<string, unknown>>; scripts?: Script[] }>({
    name: 'save_tool', command: 'tools save', scope: 'agents:write', hint: 'destructive', guide: 'smallEdits', project: true,
    input: {
      name: z.string(), description: z.string(), kind: z.enum(['http', 'sql', 'command']).optional(),
      method: z.string().optional(), url: z.string().optional(), headers: z.string().optional(), body: z.string().optional(), pick: z.string().optional(),
      sql: z.string().optional(), connection: z.string().optional(), command: z.string().optional(), notes: z.string().optional(),
      inputs: z.array(z.object({ name: z.string(), type: z.enum(['string', 'number', 'boolean']).optional(), description: z.string().optional(), required: z.boolean().optional() })).optional(),
      scripts: z.array(z.object({ path: z.string(), content: z.string(), new: z.boolean().optional() })).optional(),
    },
    names: { name: 'name' },
    check: (i) => scriptProblems(i.scripts),
    line: (i) => ({ words: ['tools', 'save', i.name], flags: {
      description: i.description, kind: opt(i.kind), method: opt(i.method), url: opt(i.url), headers: opt(i.headers), body: opt(i.body), pick: opt(i.pick),
      sql: opt(i.sql), connection: opt(i.connection), command: opt(i.command), notes: opt(i.notes), inputs: i.inputs ? JSON.stringify(i.inputs) : undefined,
    } }),
    then: (i) => (i.scripts ?? []).map((s) => ({
      line: { words: ['files', 'save', `tools/${i.name}/${s.path}`], ...(s.new ? { flags: { new: true } } : {}) },
      files: { file: { name: s.path, text: s.content } },
    })) }),
  // runs the organization's own tool once: it may reach outside systems, so the chat app asks first
  tool<{ tool: string; args?: Record<string, unknown> }>({ name: 'test_tool', command: 'tools test', scope: 'agents:write', hint: 'destructive', world: true, project: true,
    input: { tool: z.string(), args: z.record(z.unknown()).optional() },
    names: { tool: 'name' },
    line: (i) => ({ words: ['tools', 'test', i.tool], ...(i.args ? { flags: { args: JSON.stringify(i.args) } } : {}) }),
    slow: (i) => words('agentChat.testRunning', 'sdk', { tool: i.tool }) }),
];
