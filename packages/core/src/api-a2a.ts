// A2A (Agent2Agent 1.0, @agentkubeapp/spec a2a.ts) from the SDK, on the routes the console and the CLI use: an agent's Agent
// Card, turning A2A on or off in the agent's file (the Steps page's Save, `a2a:` in its frontmatter), and calling another
// organization's A2A agent through a tool of kind a2a (Settings › Tools › Test's route). No route of its own.
import type { A2AAgentCard } from '@agentkubeapp/spec';
import type { Client } from './client.js';
import * as R from './http/routes.js';
import { agentSteps, saveAgentSteps, type AgentConfigWrite } from './api-agent-config.js';
import { testTool, type ToolTest } from './api-tools.js';

/** GET /api/agents/:name/agent-card.json: the agent's Agent Card (an ApiError 404 while A2A is off). */
export const a2aCard = (c: Client, name: string) => R.agentCard<A2AAgentCard>(c, name);

/** Whether the agent's file says `a2a: true` (GET /api/agents/:name/steps). */
export async function agentA2a(c: Client, name: string): Promise<boolean> {
  const v = await agentSteps(c, name);
  return (v.file?.frontmatter as Record<string, unknown> | undefined)?.a2a === true;
}

/** Turn A2A on or off: the agent's file with `a2a: true` (or without `a2a`), saved as Steps › Save saves it. `changed: false`
 *  when the file already said so (nothing is saved). */
export async function setAgentA2a(c: Client, name: string, on: boolean): Promise<{ changed: boolean; write?: AgentConfigWrite }> {
  const v = await agentSteps(c, name);
  if (!v.file) throw new Error(v.notice ?? `No agent file for ${name}`);
  const fm = { ...((v.file.frontmatter as Record<string, unknown> | undefined) ?? {}) };
  if ((fm.a2a === true) === on) return { changed: false };
  if (on) fm.a2a = true; else delete fm.a2a;
  return { changed: true, write: await saveAgentSteps(c, name, { file: { ...v.file, frontmatter: fm } }) };
}

/** What an a2a tool answers (its `result`): the remote task's state, its answer, its artifacts and ids. `input-required`:
 *  the remote agent asks for more; call again with `task` to answer it. */
export interface A2AToolAnswer {
  state: 'completed' | 'input-required' | 'working'; text: string; artifacts?: unknown[]; task: string; context?: string; pending?: boolean;
}
/** Call another organization's A2A agent through the tool (kind a2a) that names it: POST /api/tools/:name/test, the same
 *  run, rules and secrets as `do <tool>(message=…)` in a step. */
export const callA2aTool = (c: Client, tool: string, message: string, task?: string) =>
  testTool(c, tool, { message, ...(task ? { task } : {}) }) as Promise<ToolTest & { result?: A2AToolAnswer }>;
