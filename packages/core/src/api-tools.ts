// Tools, skills and MCP servers (api-operations.md §4). Capability 18: the server keeps the rules (New tool's TOOL.md from
// the form, Add server's .mcp.json entry, the demo MCP, who may use each control with the console's faded title); these only
// call it, as Settings › MCP and Settings › Skills do.
import type { Client } from './client.js';
import { ApiError } from './client.js';
import type { McpKeyView, McpSignInView } from '@agentkubeapp/spec';
import * as R from './http/routes.js';

export interface ToolEntry { name: string; path?: string; tool?: { name?: string; description?: string; kind?: string; needs?: string[]; hosts?: string[]; [k: string]: unknown }; usedBy?: string[]; diagnostics?: unknown[]; inProject?: string | null; [k: string]: unknown }
export interface SkillEntry { name: string; path?: string; description?: string; usedBy?: string[]; diagnostics?: Array<{ level?: string; message?: string }>; inProject?: string | null; changed?: string | null; [k: string]: unknown }
/** `state` and `count`: the MCP screen's words for the row ("connected" / "needs attention", "N tools"), from the server
 *  (on `?view=1` and Reconnect's answer). */
export interface McpServer { name: string; /** Only on a server whose company offers a sign-in: its state, words, and whether the caller may. */ signIn?: McpSignInView; /** Only on a server that needs a key: its name, its header when the server says it, and whether the caller may add it. */ keyNeeded?: McpKeyView; kind?: string; target?: string; status?: string; error?: string; tools?: Array<{ name: string; description?: string }>; state?: string; count?: string; /** Its key is still written in .mcp.json: how to move it. */ keyNote?: string }
export interface ToolTest { ok: boolean; result?: unknown; error?: string; ms?: number; [k: string]: unknown }
/** Whether the caller may use a control, and the console's title (its faded title when not). */
export interface ToolsAllowed { allowed: boolean; title: string }

/** Settings lists every project's items, each labelled (the console's `allProjects`: no project header); a person who is a
 *  member of some projects only is answered from the current project (the console's JR45 retry). */
async function allProjects<T>(c: Client, call: (c: Client) => Promise<T>): Promise<T> {
  const project = c.project;
  c.project = undefined;
  try { return await call(c); } catch (e) {
    if (!project || !(e instanceof ApiError) || e.status !== 403 || !(e.body && typeof e.body === 'object' && 'need' in e.body)) throw e;
  } finally { c.project = project; }
  return call(c);
}

/** GET /api/tools. */
export const toolList = (c: Client) => R.tools<{ tools?: ToolEntry[]; dir?: string }>(c);
/** Settings › MCP's tool files (every project's, each labelled) with who may use + New tool and Test this tool. */
export const toolsView = (c: Client) => allProjects(c, (t) => R.tools<{ tools?: ToolEntry[]; dir?: string; can?: { newTool: ToolsAllowed; testTool: ToolsAllowed } }>(t, { view: true }));
/** POST /api/tools/:name/test: runs the tool once with these arguments. */
export const testTool = (c: Client, name: string, args: Record<string, unknown> = {}) => R.testTool<ToolTest>(c, name, args);
/** New tool's form as the console sends it (the server cleans it and builds TOOL.md). */
export interface ToolForm {
  name: string; description: string; kind: 'http' | 'sql' | 'command' | 'a2a';
  args: Array<{ name: string; type: 'string' | 'number' | 'boolean'; description: string; required: boolean }>;
  http?: { method: string; url: string; headers: Record<string, string>; body: string; pick: string };
  sql?: string; command?: string; connection?: string; notes: string;
  /** kind a2a: the remote agent's Agent Card, the key as a secret name (${NAME}), the timeout in seconds. */
  a2a?: { card: string; key?: string; timeout?: number };
}
/** POST /api/tools: New tool's Save (an existing tool of that name is replaced, as the console's Save does). */
export const saveTool = (c: Client, form: ToolForm) => R.saveTool<{ ok: boolean; path: string; content: string; diagnostics?: Array<{ level: string; message: string }>; message: string }>(c, form);
/** GET /api/skills. */
export const skillList = (c: Client) => R.skills<{ skills?: SkillEntry[] }>(c);
/** Settings › Skills: every project's skills, each labelled, with when each SKILL.md last changed. */
export const skillsView = (c: Client) => allProjects(c, (t) => R.skills<{ skills?: SkillEntry[] }>(t, { view: true }));
/** POST /api/skills: + New skill › Create skill. The server makes skills/<name>/SKILL.md with a starter body (`body`
 *  replaces it) and keeps the refusals: a name and a one-line description needed, an existing skill not replaced. */
export const addSkill = (c: Client, skill: { name: string; description: string; body?: string }) => R.createSkill<{ ok: boolean; path: string }>(c, skill);
/** GET /api/actions: the MCP servers and the actions each offers. */
export const mcpServers = (c: Client) => R.mcpServers<{ servers?: McpServer[]; [k: string]: unknown }>(c);
/** Settings › MCP's servers with who may use + Add server, Add the demo MCP and Reconnect all, and whether the demo is offered. */
export const mcpView = (c: Client) => R.mcpServers<{ servers?: McpServer[]; demo?: { name: string; offered: boolean }; can?: { addServer: ToolsAllowed; addDemo: ToolsAllowed; reconnectAll: ToolsAllowed }; [k: string]: unknown }>(c, { view: true });
/** POST /api/actions/reconnect: reconnects every MCP server. */
export const reconnectMcp = (c: Client) => R.reconnectMcp<{ servers?: McpServer[]; message?: string }>(c);
/** Sign in to an MCP server's company: open `url`, the company's own page, in the person's browser, then read mcpView again
 *  (`signIn.state`). The sign-in is kept on the organization's gateway; no token is ever returned. Owners and Admins. */
export const mcpSignIn = (c: Client, server: string) => R.mcpSignIn<{ url: string; server: string; company: string }>(c, server);
/** Sign out: the gateway deletes the sign-in and ends it at the company. */
export const mcpSignOut = (c: Client, server: string) => R.mcpSignOut<{ ok: boolean; server: string; /** The company confirmed that it ended it; `message` says it when not. */ revoked?: boolean; message: string }>(c, server);
/** Add an MCP server's form, or Add the demo MCP. `header`: a secret one is its name alone or with a scheme
 *  (`Authorization: Bearer`), and its value is added on the gateway next (setGatewaySecret); `secret: false` says it is not a
 *  secret, and it is written as it is (`X-Region: eu`). */
export type McpServerInput = { name: string; kind: 'http' | 'stdio'; target: string; header?: string; secret?: boolean } | { demo: true };
/** POST /api/actions/servers: one more entry in .mcp.json (the server makes it and writes it; connect with reconnectMcp). */
export const addMcpServer = (c: Client, input: McpServerInput) => R.addMcpServer<{ ok: boolean; name: string; server: Record<string, unknown>; path: string; message: string }>(c, input);
