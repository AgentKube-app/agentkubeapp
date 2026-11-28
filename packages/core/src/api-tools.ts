// Tools, skills and MCP servers (api-operations.md §4).
import type { Client } from './client.js';

export interface ToolEntry { name: string; path?: string; tool?: { name?: string; description?: string; kind?: string; needs?: string[]; hosts?: string[]; [k: string]: unknown }; usedBy?: string[]; diagnostics?: unknown[]; [k: string]: unknown }
export interface SkillEntry { name: string; path?: string; description?: string; usedBy?: string[]; [k: string]: unknown }
export interface McpServer { name: string; kind?: string; target?: string; status?: string; error?: string; tools?: Array<{ name: string; description?: string }> }
export interface ToolTest { ok: boolean; result?: unknown; error?: string; ms?: number; [k: string]: unknown }

/** GET /api/tools. */
export const toolList = (c: Client) => c.request<{ tools?: ToolEntry[]; dir?: string }>('GET', '/api/tools');
/** POST /api/tools/:name/test: runs the tool once with these arguments. */
export const testTool = (c: Client, name: string, args: Record<string, unknown> = {}) => c.request<ToolTest>('POST', `/api/tools/${encodeURIComponent(name)}/test`, { args });
/** GET /api/skills. */
export const skillList = (c: Client) => c.request<{ skills?: SkillEntry[] }>('GET', '/api/skills');
/** GET /api/actions: the MCP servers and the actions each offers. */
export const mcpServers = (c: Client) => c.request<{ servers?: McpServer[]; [k: string]: unknown }>('GET', '/api/actions');
/** POST /api/actions/reconnect: reconnects every MCP server. */
export const reconnectMcp = (c: Client) => c.request<{ servers?: McpServer[] }>('POST', '/api/actions/reconnect', {});
