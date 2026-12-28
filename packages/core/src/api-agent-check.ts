// `aka agent <name> check` and the MCP tool check_agent: what an agent's steps use that does not exist. Read only, from the
// GET routes the console's pages read (the agent file, Skills, MCP's tool files and servers, Knowledge); the agent file is
// read with spec's parser (agentUses), the one the engine and the builder use.
import { agentUses, parseAgent, type AgentFile } from '@agentkubeapp/spec';
import type { Client } from './client.js';
import { agentDetail } from './api-agents.js';
import { knowledgeSources } from './api-knowledge.js';
import { mcpServers, skillList, toolList } from './api-tools.js';

/** What an agent uses that does not exist: skills, tools and knowledge sources, and the MCP servers it names (`server.tool`)
 *  or whose tools it uses that are not there or not connected. `ok`: nothing missing. */
export interface AgentCheck { agent: string; ok: boolean; missing: { skills: string[]; tools: string[]; knowledge: string[]; mcp: string[] } }

const names = (xs: Array<{ name?: unknown }> | undefined) => new Set((xs ?? []).map((x) => (typeof x?.name === 'string' ? x.name : '')).filter(Boolean));

/** Checks one agent (GET /api/agents/:name, /api/skills, /api/tools, /api/actions, /api/knowledge). */
export async function checkAgent(c: Client, name: string): Promise<AgentCheck> {
  const d = await agentDetail(c, name);
  const parsed = typeof d.raw === 'string' ? parseAgent(d.raw).agent : (d.parsed as unknown as AgentFile | undefined) ?? null;
  const uses = parsed ? agentUses(parsed) : { skills: [], tools: [], knowledge: [] };
  // one after another, in the order the console's pages read them
  const skills = await skillList(c);
  const tools = await toolList(c);
  const servers = await mcpServers(c);
  const knowledge = await knowledgeSources(c);
  const haveSkills = names(skills.skills);
  const haveTools = names(tools.tools);
  const haveKnowledge = new Set((knowledge.sources ?? []).map((s) => s.id));
  const mcp = new Set<string>();
  const missingTools: string[] = [];
  const all = servers.servers ?? [];
  for (const t of uses.tools) {
    if (haveTools.has(t)) continue;
    // `server.tool` (spec's parseDo: how an agent file names an MCP server's tool): that server must be there and connected
    const dot = t.indexOf('.');
    if (dot > 0) {
      const server = all.find((s) => s.name === t.slice(0, dot));
      // no server has that name: an MCP server's own tool name may have a dot in it
      if (!server && all.some((s) => s.status === 'ok' && (s.tools ?? []).some((x) => x.name === t))) continue;
      if (!server || server.status !== 'ok') { mcp.add(t.slice(0, dot)); continue; }
      if (!(server.tools ?? []).some((x) => x.name === t.slice(dot + 1) || x.name === t)) missingTools.push(t);
      continue;
    }
    const offering = all.filter((s) => (s.tools ?? []).some((x) => x.name === t));
    if (!offering.length) { missingTools.push(t); continue; }
    // offered by an MCP server: missing only while none of them is connected
    if (!offering.some((s) => s.status === 'ok')) for (const s of offering) mcp.add(s.name);
  }
  const missing = {
    skills: uses.skills.filter((s) => !haveSkills.has(s)),
    tools: missingTools,
    knowledge: uses.knowledge.filter((k) => !haveKnowledge.has(k)),
    mcp: [...mcp],
  };
  return { agent: name, ok: !missing.skills.length && !missing.tools.length && !missing.knowledge.length && !missing.mcp.length, missing };
}
