// Tools, skills and MCP servers (api-operations.md §4). Capability 18: the server keeps the rules (New tool's TOOL.md from
// the form, Add server's .mcp.json entry, the demo MCP, who may use each control with the console's faded title); these only
// call it, as Settings › MCP and Settings › Skills do.
import type { Client } from './client.js';
import { ApiError } from './client.js';

export interface ToolEntry { name: string; path?: string; tool?: { name?: string; description?: string; kind?: string; needs?: string[]; hosts?: string[]; [k: string]: unknown }; usedBy?: string[]; diagnostics?: unknown[]; inProject?: string | null; [k: string]: unknown }
export interface SkillEntry { name: string; path?: string; description?: string; usedBy?: string[]; diagnostics?: Array<{ level?: string; message?: string }>; inProject?: string | null; changed?: string | null; [k: string]: unknown }
/** `state` and `count`: the MCP screen's words for the row ("connected" / "needs attention", "N tools"), from the server
 *  (on `?view=1` and Reconnect's answer). */
export interface McpServer { name: string; kind?: string; target?: string; status?: string; error?: string; tools?: Array<{ name: string; description?: string }>; state?: string; count?: string }
export interface ToolTest { ok: boolean; result?: unknown; error?: string; ms?: number; [k: string]: unknown }
/** Whether the caller may use a control, and the console's title (its faded title when not). */
export interface ToolsAllowed { allowed: boolean; title: string }

/** Settings lists every project's items, each labelled (the console's `allProjects`: no project header); a person who is a
 *  member of some projects only is answered from the current project (the console's JR45 retry). */
async function allProjects<T>(c: Client, method: string, path: string): Promise<T> {
  const project = c.project;
  c.project = undefined;
  try { return await c.request<T>(method, path); } catch (e) {
    if (!project || !(e instanceof ApiError) || e.status !== 403 || !(e.body && typeof e.body === 'object' && 'need' in e.body)) throw e;
  } finally { c.project = project; }
  return c.request<T>(method, path);
}

/** GET /api/tools. */
export const toolList = (c: Client) => c.request<{ tools?: ToolEntry[]; dir?: string }>('GET', '/api/tools');
/** Settings › MCP's tool files (every project's, each labelled) with who may use + New tool and Test this tool. */
export const toolsView = (c: Client) => allProjects<{ tools?: ToolEntry[]; dir?: string; can?: { newTool: ToolsAllowed; testTool: ToolsAllowed } }>(c, 'GET', '/api/tools?view=1');
/** POST /api/tools/:name/test: runs the tool once with these arguments. */
export const testTool = (c: Client, name: string, args: Record<string, unknown> = {}) => c.request<ToolTest>('POST', `/api/tools/${encodeURIComponent(name)}/test`, { args });
/** New tool's form as the console sends it (the server cleans it and builds TOOL.md). */
export interface ToolForm {
  name: string; description: string; kind: 'http' | 'sql' | 'command';
  args: Array<{ name: string; type: 'string' | 'number' | 'boolean'; description: string; required: boolean }>;
  http?: { method: string; url: string; headers: Record<string, string>; body: string; pick: string };
  sql?: string; command?: string; connection?: string; notes: string;
}
/** POST /api/tools: New tool's Save (an existing tool of that name is replaced, as the console's Save does). */
export const saveTool = (c: Client, form: ToolForm) => c.request<{ ok: boolean; path: string; content: string; diagnostics?: Array<{ level: string; message: string }>; message: string }>('POST', '/api/tools', form);
/** GET /api/skills. */
export const skillList = (c: Client) => c.request<{ skills?: SkillEntry[] }>('GET', '/api/skills');
/** Settings › Skills: every project's skills, each labelled, with when each SKILL.md last changed. */
export const skillsView = (c: Client) => allProjects<{ skills?: SkillEntry[] }>(c, 'GET', '/api/skills?view=1');
/** GET /api/actions: the MCP servers and the actions each offers. */
export const mcpServers = (c: Client) => c.request<{ servers?: McpServer[]; [k: string]: unknown }>('GET', '/api/actions');
/** Settings › MCP's servers with who may use + Add server, Add the demo MCP and Reconnect all, and whether the demo is offered. */
export const mcpView = (c: Client) => c.request<{ servers?: McpServer[]; demo?: { name: string; offered: boolean }; can?: { addServer: ToolsAllowed; addDemo: ToolsAllowed; reconnectAll: ToolsAllowed }; [k: string]: unknown }>('GET', '/api/actions?view=1');
/** POST /api/actions/reconnect: reconnects every MCP server. */
export const reconnectMcp = (c: Client) => c.request<{ servers?: McpServer[]; message?: string }>('POST', '/api/actions/reconnect', {});
/** Add an MCP server's form, or Add the demo MCP. */
export type McpServerInput = { name: string; kind: 'http' | 'stdio'; target: string; header?: string } | { demo: true };
/** POST /api/actions/servers: one more entry in .mcp.json (the server makes it and writes it; connect with reconnectMcp). */
export const addMcpServer = (c: Client, input: McpServerInput) => c.request<{ ok: boolean; name: string; server: Record<string, unknown>; path: string; message: string }>('POST', '/api/actions/servers', input);
