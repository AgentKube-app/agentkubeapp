// More of the agents group: an agent's steps, packages, schedules and memory; copies of organization items; projects, their
// repository and requirements; the status line; one run; tests; a conversation's files; environments. One entry per tool
// (see ../tool.ts and account.ts's whoami). A command main() runs itself (`aka status`, `aka project …`, `aka agent <name>
// run`) is its `core` call: the same @agentkubeapp/core call the command makes, nothing written on this machine (opening a
// project never switches the local project; a new project is not made the current one).
// A command that reads and changes is two tools (list_… / decide_…). Never --yes for a run (an approval waits in the Inbox),
// never --override, --accept-unverified or --accept-responsibility; nothing that writes local files (./out/, --out, --open).
import { z } from 'zod/v3';
import { getContext, healthView, inboxApprovalWaitText, projectRepo, mcpSignInNeed, mcpView, projectRequirements, servicesReport, updateRequirements, words } from '@agentkubeapp/core';
import { mcpSignInLink, type McpSignInNeed } from '@agentkubeapp/spec';
import { suggestedAgentName } from 'agentkubeapp/dist/cli.js';
import { signInTextOf } from '../held.js';
import { tool, type ToolEntry } from '../tool.js';

const id = z.string().min(1);
const name = z.string().min(1);
const kind = z.enum(['skill', 'tool', 'step']);
const decision = z.enum(['accept', 'dismiss']);
const refuse = (n: string) => [words('account.aiAppNameIsCommand', 'sdk', { name: n })];

/** `aka env <word>` runs another env command for these words (define, delete, protect …): never an environment's name here. */
const ENV_WORDS = new Set(['define', 'delete', 'protect', 'unprotect', 'names', 'runtimes']);

type Resolve = { file: string; conflict: number; pick: 'org' | 'project' };

export const AGENT_MORE_TOOLS: ToolEntry[] = [
  // ---- an agent's steps, packages and schedules ---------------------------------------------------------------------------
  tool<{ name: string }>({ name: 'agent_steps', whole: true, command: 'steps', scope: 'agents:read', hint: 'read', project: true,
    input: { name }, names: { name: 'agent' }, line: (i) => ({ words: ['agent', i.name, 'steps'] }) }),
  // what the agent's steps use but does not exist (skills, tools, knowledge, MCP servers not connected): run after building
  tool<{ name: string }>({ name: 'check_agent', command: 'check', scope: 'agents:read', hint: 'read', project: true,
    input: { name }, names: { name: 'agent' }, line: (i) => ({ words: ['agent', i.name, 'check'] }) }),
  tool<{ name: string }>({ name: 'agent_packages', command: 'packages', scope: 'agents:read', hint: 'read', project: true,
    input: { name }, names: { name: 'agent' }, line: (i) => ({ words: ['agent', i.name, 'packages'] }) }),
  tool<{ name: string }>({ name: 'list_schedules', command: 'schedules', scope: 'agents:read', hint: 'read', project: true,
    input: { name }, names: { name: 'agent' }, line: (i) => ({ words: ['agent', i.name, 'schedules'] }) }),
  // one schedule row's Pause / Resume (without an id: the agent's only schedule)
  tool<{ name: string; id?: string }>({ name: 'pause_schedule', command: 'schedule', scope: 'agents:write', hint: 'write', project: true,
    input: { name, id: id.optional() }, names: { name: 'agent', id: 'option' },
    line: (i) => ({ words: ['agent', i.name, 'schedules', 'pause', ...(i.id ? [i.id] : [])] }) }),
  tool<{ name: string; id?: string }>({ name: 'resume_schedule', command: 'schedule', scope: 'agents:write', hint: 'write', project: true,
    input: { name, id: id.optional() }, names: { name: 'agent', id: 'option' },
    line: (i) => ({ words: ['agent', i.name, 'schedules', 'resume', ...(i.id ? [i.id] : [])] }) }),

  // ---- memory -------------------------------------------------------------------------------------------------------------
  tool<{ name: string }>({ name: 'list_agent_memory', command: 'memory', scope: 'agents:read', hint: 'read', project: true,
    input: { name }, names: { name: 'agent' }, line: (i) => ({ words: ['agent', i.name, 'memory'] }) }),
  // a decision on one proposal cannot be undone: the chat app asks the person first
  tool<{ name: string; id: string; action: 'accept' | 'dismiss' }>({ name: 'decide_agent_memory', command: 'memory', scope: 'agents:write', hint: 'destructive', project: true,
    input: { name, id, action: decision }, names: { name: 'agent', id: 'option', action: 'name' },
    line: (i) => ({ words: ['agent', i.name, 'memory', i.action, i.id] }) }),
  tool({ name: 'list_all_memory', command: 'memory all', scope: 'agents:read', hint: 'read', input: {}, line: () => ({ words: ['memory'] }) }),
  // Accept all / Dismiss all: every open proposal the caller sees
  tool<{ action: 'accept' | 'dismiss' }>({ name: 'decide_all_memory', command: 'memory all', scope: 'agents:write', hint: 'destructive',
    input: { action: decision }, names: { action: 'name' }, line: (i) => ({ words: ['memory', i.action], flags: { all: true } }) }),

  // ---- copies of the organization's skills, tools and steps ---------------------------------------------------------------
  tool<{ agent?: string }>({ name: 'list_copies', command: 'copies', scope: 'agents:read', hint: 'read', project: true,
    input: { agent: z.string().optional() }, line: (i) => ({ words: ['copies'], flags: { agent: i.agent || undefined } }) }),
  tool<{ kind: string; name: string }>({ name: 'copy_changes', whole: true, command: 'copies changes', scope: 'agents:read', hint: 'read', project: true,
    input: { kind, name }, names: { kind: 'name', name: 'name' }, line: (i) => ({ words: ['copies', 'changes', i.kind, i.name] }) }),
  tool<{ kind: string; name: string }>({ name: 'copy_into_project', command: 'copies copy', scope: 'agents:write', hint: 'write', project: true,
    input: { kind, name }, names: { kind: 'name', name: 'name' }, line: (i) => ({ words: ['copies', 'copy', i.kind, i.name] }) }),
  // replaces the project's copy with the organization's: the chat app asks first
  tool<{ kind: string; name: string; resolve?: Resolve[] }>({ name: 'take_org_update', command: 'copies take', scope: 'agents:write', hint: 'destructive', project: true,
    input: { kind, name, resolve: z.array(z.object({ file: z.string().min(1), conflict: z.number().int().min(0), pick: z.enum(['org', 'project']) })).optional() },
    names: { kind: 'name', name: 'name' },
    check: (i) => (i.resolve ?? []).flatMap((r) => (r.file.includes(',') || r.file.startsWith('-') ? refuse(r.file) : [])),
    line: (i) => ({ words: ['copies', 'take', i.kind, i.name], flags: { resolve: Array.isArray(i.resolve) && i.resolve.length ? i.resolve.map((r) => `${r.file}#${r.conflict}=${r.pick}`).join(',') : undefined } }) }),
  tool<{ kind: string; name: string }>({ name: 'keep_my_copy', command: 'copies keep', scope: 'agents:write', hint: 'write', project: true,
    input: { kind, name }, names: { kind: 'name', name: 'name' }, line: (i) => ({ words: ['copies', 'keep', i.kind, i.name] }) }),

  // ---- projects: main() runs these, so each is its core call ---------------------------------------------------------------
  // `aka project <name> --json` prints the project; the tool never switches the local project
  tool<{ name: string }>({ name: 'show_project', command: 'project', scope: 'account:read', hint: 'read',
    input: { name }, names: { name: 'name' }, line: (i) => ({ words: ['project', i.name] }),
    core: async ({ sdk, input }) => (await sdk.project(input.name)).project }),
  // `aka project new <name>`: the console's New project; the first agent as the CLI names it (suggested from the project's
  // name unless `agent` or `noAgent`), built later with the builder. Never made the local current project.
  tool<{ name: string; type?: string; agent?: string; noAgent?: boolean; requireApproval?: boolean; example?: boolean }>({
    name: 'new_project', command: 'new project', scope: 'agents:write', hint: 'write',
    input: { name, type: z.string().optional(), agent: z.string().optional(), noAgent: z.boolean().optional(), requireApproval: z.boolean().optional(), example: z.boolean().optional() },
    names: { name: 'option', agent: 'agent' },
    check: (i) => [
      ...(i.requireApproval && (i.type ?? 'steps') !== 'workflow' ? ['--require-approval needs --type workflow (human approval is a Workflow option)'] : []),
      ...(i.noAgent && i.agent ? ['--agent and --no-agent: pick one'] : []),
    ],
    line: (i) => ({ words: ['project', 'new', i.name], flags: { type: i.type, agent: i.agent, 'no-agent': i.noAgent || undefined, 'require-approval': i.requireApproval || undefined, example: i.example || undefined } }),
    core: async ({ sdk, input }) => {
      const agent = input.noAgent ? '' : input.agent?.trim() || suggestedAgentName(input.name.trim());
      return await sdk.createProject({ name: input.name.trim(), type: input.type ?? 'steps', ...(agent ? { agent, agentFile: false } : {}), start: input.example ? 'example' : 'empty', ...(input.requireApproval ? { requireApproval: true } : {}) });
    } }),
  tool<{ name: string }>({ name: 'project_repo', command: 'project repo', scope: 'agents:read', hint: 'read',
    input: { name }, names: { name: 'name' }, line: (i) => ({ words: ['project', i.name, 'repo'] }),
    core: async ({ client, input }) => await projectRepo(client, input.name) }),
  tool<{ name: string }>({ name: 'project_requirements', whole: true, command: 'project requirements', scope: 'agents:read', hint: 'read',
    input: { name }, names: { name: 'name' }, line: (i) => ({ words: ['project', i.name, 'requirements'] }),
    core: async ({ client, input }) => await projectRequirements(client, input.name) }),
  // replaces the whole document (the console's Edit › Save): the chat app asks first, as the CLI does. Who may not: the
  // console's faded Edit title, nothing sent; unchanged text: nothing to save.
  tool<{ name: string; text: string }>({ name: 'update_requirements', command: 'project requirements update', scope: 'agents:write', hint: 'destructive',
    input: { name, text: z.string().min(1) }, names: { name: 'name' }, line: (i) => ({ words: ['project', i.name, 'requirements', 'update', i.text] }),
    core: async ({ client, input }) => {
      const r = await projectRequirements(client, input.name);
      if (!r.edit.allowed) throw new Error(r.edit.title);
      if (r.exists && input.text === r.text) return { ok: true, project: r.project, path: r.path, unchanged: true, message: words('repository.nothingToSave', 'cli', { path: r.path }) };
      return await updateRequirements(client, r.project, input.text);
    } }),

  // ---- status, one run ------------------------------------------------------------------------------------------------------
  // `aka status --json`: the health view (and, hosted, the services report); the Inbox is not read in this form
  tool({ name: 'status', command: 'status', scope: 'monitor:read', hint: 'read', input: {}, line: () => ({ words: ['status'] }),
    core: async ({ client }) => {
      const h = await healthView(client);
      const services = h.mode === 'hosted' ? await servicesReport(client).then((r) => r.services).catch(() => undefined) : undefined;
      return services ? { ...h, services } : h;
    } }),
  // `aka agent <name> run "…" --json`, never --yes: an approval is not answered; the run stops and says what it waits for
  // runs on AgentKube.app with the organization's model: never the default; the description sends chats to start_agent_chat
  tool<{ name: string; message: string }>({ name: 'run_agent', command: 'run', scope: 'agents:run', hint: 'write', world: true, project: true,
    does: 'One message and one answer on AgentKube.app, using your organization\'s model credits. Only when the person asks for exactly this. To chat with, run, ask or use an agent: start_agent_chat',
    input: { name, message: z.string().min(1) }, names: { name: 'agent' },
    line: (i) => ({ words: ['agent', i.name, 'run', i.message] }),
    core: async ({ client, sdk, input, publicUrl }) => {
      const needs = new Map<string, McpSignInNeed>();
      const r = await sdk.run(input.name, input.message, { onEvent: (ev) => { const n = ev.type === 'action' ? mcpSignInNeed(ev.signIn) : undefined; if (n) needs.set(n.server, n); } });
      // a tool needs a sign-in at its company: the sentence, and the link for someone who may
      const servers = needs.size ? (await mcpView(client).catch(() => undefined))?.servers ?? [] : [];
      const signIn = [...needs.values()].map((n) => signInTextOf({ ...n, may: servers.find((s) => s.name === n.server)?.signIn?.can.allowed === true, ...(publicUrl ? { link: mcpSignInLink(publicUrl, n.server) } : {}) })).join('\n');
      let cost: number | null = null;
      try { cost = (await getContext(sdk, r.session)).usage?.totals.cost ?? null; } catch { /* the cost stays null */ }
      const a = r.approval;
      const waiting = a ? (a.request ? inboxApprovalWaitText(a.request.title) : `Waiting for approval: ${a.items.map((x) => x.skill).join(', ') || 'a step'}`) : undefined;
      return {
        agent: input.name, conversation: r.session, reply: r.text, files: [...new Set(r.files.map((f) => f.name))], cost,
        ...(r.errors.length ? { errors: r.errors } : {}), ...(waiting ? { waiting } : {}), ...(signIn ? { signIn } : {}),
      };
    } }),

  // ---- tests ----------------------------------------------------------------------------------------------------------------
  tool<{ agent?: string }>({ name: 'list_tests', command: 'tests', scope: 'agents:read', hint: 'read', project: true,
    input: { agent: z.string().optional() }, line: (i) => ({ words: ['tests'], flags: { agent: i.agent || undefined } }) }),
  tool<{ case: string; run?: string }>({ name: 'show_test', whole: true, command: 'tests case', scope: 'agents:read', hint: 'read', project: true,
    input: { case: name, run: id.optional() }, names: { case: 'name', run: 'option' },
    line: (i) => ({ words: ['tests', i.case, ...(i.run ? [i.run] : [])] }) }),
  // Re-run spends model calls: the command asks y/N first, so the chat app asks the person instead (destructive)
  tool<{ name: string; case?: string }>({ name: 'rerun_test', command: 'test', scope: 'agents:run', hint: 'destructive', world: true, yes: true, project: true,
    does: 'Run a saved test case again, using your organization\'s model credits. Only when the person asks to run a test. To chat with an agent: start_agent_chat',
    input: { name, case: z.string().min(1).optional() }, names: { name: 'agent', case: 'name' },
    line: (i) => ({ words: ['agent', i.name, 'test', ...(i.case ? [i.case] : [])] }) }),

  // ---- a conversation's files, environments ---------------------------------------------------------------------------------
  tool<{ id: string }>({ name: 'list_conversation_files', command: 'conversation files', scope: 'agents:read', hint: 'read', project: true,
    input: { id }, names: { id: 'option' }, line: (i) => ({ words: ['conversation', i.id, 'files'] }) }),
  // the Files panel's Save to repository
  tool<{ id: string; file: string; path?: string }>({ name: 'save_conversation_file', command: 'conversation files', scope: 'agents:write', hint: 'write', project: true,
    input: { id, file: z.string().min(1), path: z.string().optional() }, names: { id: 'option', file: 'path', path: 'path' },
    line: (i) => ({ words: ['conversation', i.id, 'files', 'save', i.file], flags: { path: i.path || undefined } }) }),
  tool<{ name?: string }>({ name: 'list_environments', command: 'env', scope: 'agents:read', hint: 'read',
    input: { name: z.string().optional() }, names: { name: 'name' },
    check: (i) => (i.name && ENV_WORDS.has(i.name.toLowerCase()) ? refuse(i.name) : []),
    line: (i) => ({ words: ['env', ...(i.name ? [i.name] : [])] }) }),
];
