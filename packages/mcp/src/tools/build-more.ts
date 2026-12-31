// More build tools: the organization's knowledge, tools, skills, repository files, MCP servers, models, the Gallery, the
// feature flags and the engine. One entry per tool (see ../tool.ts and account.ts's whoami); each runs its `aka` command
// in-process with --json. Nothing here reads or writes a local file: commands that do (knowledge add, files view, gallery
// download / import) are not tools. Never --accept-unverified or --accept-responsibility: an unverified template or a
// third-party skill stays the person's own step in the console or the CLI.
import { z } from 'zod/v3';
import { serverNeedsText } from '../held.js';
import { tool, type ToolEntry } from '../tool.js';

const id = z.string().min(1);
/** `{ from: to }` → `from=to,…` (the CLI's --tool / --skill renames); undefined when there are none. */
const pairs = (v: unknown): string | undefined => {
  if (!v || typeof v !== 'object') return undefined;
  const s = Object.entries(v as Record<string, unknown>).map(([a, b]) => `${a}=${String(b)}`).join(',');
  return s || undefined;
};

/** Said where an app reads about MCP servers: it never writes a key. */
const NO_KEYS = 'never write a key, token or password in a file or in this chat: a header of .mcp.json holds only a name such as ${MY_CRM_KEY}, and a person adds the value on their gateway';

export const BUILD_MORE_TOOLS: ToolEntry[] = [
  // ---- knowledge (Settings › Knowledge) ----
  tool({ name: 'list_knowledge_sources', command: 'knowledge', scope: 'agents:read', hint: 'read', project: true, input: {},
    line: () => ({ words: ['knowledge'] }) }),
  tool<{ name: string; source: string }>({
    name: 'detach_knowledge', command: 'agent knowledge detach', scope: 'agents:write', hint: 'write', project: true,
    input: { name: id, source: id }, names: { name: 'agent', source: 'option' },
    line: (i) => ({ words: ['agent', i.name, 'knowledge', 'detach', i.source] }) }),
  tool<{ question: string }>({ name: 'test_org_knowledge', command: 'knowledge test', scope: 'agents:read', hint: 'read',
    input: { question: id }, line: (i) => ({ words: ['knowledge', 'test', i.question] }) }),
  // a website only (a folder is a path on the person's machine)
  tool<{ url: string; id?: string; include?: string; refresh?: string }>({
    name: 'add_knowledge_source', command: 'knowledge add-source', scope: 'agents:write', hint: 'write', world: true, project: true,
    input: { url: id, id: z.string().optional(), include: z.string().optional(), refresh: z.enum(['manual', 'daily', 'weekly']).optional() },
    names: { url: 'option' },
    check: (i) => (/^https?:\/\/\S+$/i.test(i.url ?? '') ? [] : ['Only a website (an http:// or https:// address) can be added as a source here.']),
    line: (i) => ({ words: ['knowledge', 'add-source', i.url], flags: { id: i.id || undefined, include: i.include || undefined, refresh: i.refresh } }) }),
  tool<{ source: string }>({ name: 'refresh_knowledge_source', command: 'knowledge refresh', scope: 'agents:write', hint: 'write', world: true, project: true,
    input: { source: id }, names: { source: 'option' }, line: (i) => ({ words: ['knowledge', 'refresh', i.source] }) }),
  tool({ name: 'refresh_all_knowledge', command: 'knowledge refresh', scope: 'agents:write', hint: 'write', world: true, project: true, input: {},
    line: () => ({ words: ['knowledge', 'refresh'], flags: { all: true } }) }),
  tool<{ source: string; every: string }>({ name: 'set_knowledge_refresh', command: 'knowledge refresh-schedule', scope: 'agents:write', hint: 'write', project: true,
    input: { source: id, every: z.enum(['manual', 'daily', 'weekly']) }, names: { source: 'option', every: 'option' },
    line: (i) => ({ words: ['knowledge', 'refresh-schedule', i.source, i.every] }) }),
  // writes a test passage and a memory, then deletes them
  tool({ name: 'check_knowledge', command: 'knowledge check', scope: 'agents:write', hint: 'write', input: {},
    line: () => ({ words: ['knowledge', 'check'] }) }),

  // ---- tools and skills (Settings › MCP, Settings › Skills) ----
  tool({ name: 'list_tools', whole: true, command: 'tools', scope: 'agents:read', hint: 'read', project: true, input: {}, line: () => ({ words: ['tools'] }) }),
  // only the official repository offers tools; the same source again replaces the tool, so the chat app asks first
  tool<{ url: string; tool?: string; version?: string; name?: string }>({
    name: 'import_official_tool', command: 'tools import', scope: 'agents:write', hint: 'destructive', world: true, project: true,
    input: { url: id, tool: z.string().optional(), version: z.string().optional(), name: z.string().optional() },
    names: { url: 'option' },
    line: (i) => ({ words: ['tools', 'import', i.url], flags: { tool: i.tool || undefined, version: i.version || undefined, name: i.name || undefined } }) }),
  tool({ name: 'list_skills', whole: true, command: 'skills', scope: 'agents:read', hint: 'read', project: true, input: {}, line: () => ({ words: ['skills'] }) }),
  tool({ name: 'list_skill_sources', command: 'skills sources', scope: 'agents:read', hint: 'read', input: {}, line: () => ({ words: ['skills', 'sources'] }) }),
  tool<{ url: string; search?: string }>({ name: 'browse_skills', command: 'skills browse', scope: 'agents:read', hint: 'read', world: true,
    input: { url: id, search: z.string().optional() }, names: { url: 'option' },
    line: (i) => ({ words: ['skills', 'browse', i.url], flags: { search: i.search || undefined } }) }),
  tool<{ name: string; description: string }>({ name: 'add_skill', command: 'skills add', scope: 'agents:write', hint: 'write', project: true,
    input: { name: id, description: id }, names: { name: 'name' },
    line: (i) => ({ words: ['skills', 'add', i.name], flags: { description: i.description } }) }),

  // ---- the repository (files show is get_agent_file) ----
  tool<{ path?: string }>({ name: 'list_files', command: 'files', scope: 'agents:read', hint: 'read',
    input: { path: z.string().optional() }, names: { path: 'path' },
    line: (i) => ({ words: ['files', ...(i.path ? [i.path] : [])] }) }),
  tool<{ path: string }>({ name: 'file_history', command: 'files history', scope: 'agents:read', hint: 'read',
    input: { path: id }, names: { path: 'path' }, line: (i) => ({ words: ['files', 'history', i.path] }) }),

  // ---- MCP servers ----
  tool({ name: 'list_mcp_servers', command: 'mcp', scope: 'agents:read', hint: 'read', project: true, does: `MCP servers and their actions; ${NO_KEYS}`, input: {}, line: () => ({ words: ['mcp'] }),
    first: (d, _i, o) => serverNeedsText(d, o.consoleOpen ? o.publicUrl : undefined) }),
  tool<{ server?: string }>({ name: 'reconnect_mcp', command: 'mcp reconnect', scope: 'agents:write', hint: 'write', world: true, project: true, does: `Reconnect every MCP server (a name only picks the one to report); ${NO_KEYS}`,
    input: { server: z.string().optional() }, names: { server: 'name' },
    line: (i) => ({ words: ['mcp', 'reconnect', ...(i.server ? [i.server] : [])] }), first: (d, _i, o) => serverNeedsText(d, o.consoleOpen ? o.publicUrl : undefined) }),

  // ---- models ----
  tool({ name: 'list_models', command: 'models', scope: 'org:settings:read', hint: 'read', input: {}, line: () => ({ words: ['models'] }) }),
  tool({ name: 'model_provider_registry', command: 'models registry', scope: 'org:settings:read', hint: 'read', input: {}, line: () => ({ words: ['models', 'registry'] }) }),
  // one tiny paid call to the provider
  tool<{ model: string }>({ name: 'test_model', command: 'models test', scope: 'agents:run', hint: 'write', world: true,
    does: 'Test the connection to one of your organization\'s models with one tiny call, using its model credits. Only when the person asks to test a model',
    input: { model: id }, names: { model: 'option' }, line: (i) => ({ words: ['models', 'test', i.model] }) }),

  // ---- the Gallery ----
  tool<{ kind?: string; category?: string }>({ name: 'list_gallery', command: 'gallery', scope: 'agents:read', hint: 'read', project: true,
    input: { kind: z.enum(['all', 'agents', 'tools']).optional(), category: z.string().optional() },
    line: (i) => ({ words: ['gallery'], flags: { kind: i.kind, category: i.category || undefined } }) }),
  // `aka gallery <template>`: a template named like a gallery command (create, review …) is refused by the agent-name guard
  tool<{ template: string }>({ name: 'preview_gallery_template', whole: true, command: 'gallery preview', scope: 'agents:read', hint: 'read', project: true,
    input: { template: id }, names: { template: 'agent' }, line: (i) => ({ words: ['gallery', i.template] }) }),
  // Create this agent asks y/N (so --yes, destructive); an unverified template is refused (never --accept-unverified)
  tool<{ template: string; agent?: string; tools?: Record<string, string>; skills?: Record<string, string> }>({
    name: 'create_from_gallery', command: 'gallery create', scope: 'agents:write', hint: 'destructive', yes: true, project: true,
    input: { template: id, agent: z.string().optional(), tools: z.record(z.string()).optional(), skills: z.record(z.string()).optional() },
    names: { template: 'option' },
    line: (i) => ({ words: ['gallery', 'create', i.template], flags: { agent: i.agent || undefined, tool: pairs(i.tools), skill: pairs(i.skills) } }) }),
  tool({ name: 'list_gallery_submissions', command: 'gallery submissions', scope: 'org:settings:read', hint: 'read', input: {},
    line: () => ({ words: ['gallery', 'submissions'] }) }),
  tool<{ submission: string }>({ name: 'review_gallery_submission', whole: true, command: 'gallery review', scope: 'org:settings:read', hint: 'read',
    input: { submission: id }, names: { submission: 'option' }, line: (i) => ({ words: ['gallery', 'review', i.submission] }) }),

  // ---- feature flags and the engine ----
  tool({ name: 'list_features', command: 'features', scope: 'account:read', hint: 'read', input: {}, line: () => ({ words: ['features'] }) }),
  tool({ name: 'engine_settings', command: 'engine settings', scope: 'monitor:read', hint: 'read', input: {}, line: () => ({ words: ['engine', 'settings'] }) }),
  tool({ name: 'engine_runtime', command: 'engine runtime', scope: 'monitor:read', hint: 'read', input: {}, line: () => ({ words: ['engine', 'runtime'] }) }),
];
