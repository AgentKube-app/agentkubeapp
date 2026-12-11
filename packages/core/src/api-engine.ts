// Work package 2-1a: the agent types (GET /api/agent-types[/:type]) and the engine settings (GET /api/engine-settings), as
// the server words them (labelled rows); the CLI prints them as the console shows them.
import type { Client } from './client.js';
import * as R from './http/routes.js';
import { words } from '@agentkubeapp/spec';

export interface AgentTypeRowInfo { type: string; title: string; summary: string; requires: string; status: string; projectType: string | null; source: string }
export interface AgentTypeInfo extends AgentTypeRowInfo { sections: Record<string, string>; path: string; firstAgent: boolean }
export interface AgentTypesInfo { types: AgentTypeRowInfo[]; problems: Array<{ path: string; message: string }> }
export interface EngineSettingsInfo {
  limits: Record<string, number>;
  words: Record<string, string>;
  orchestration: { max_workers_at_once: number; max_workers_per_conversation: number; worker_step_budget: number; parallel_workers: 'on' | 'off'; workers_min_jobs: number };
  /** Settings › Orchestration's rows: name, what it does, value. */
  rows: Array<{ k: string; d: string; v: string }>;
  sources: Record<string, string>;
  diagnostics: Array<{ level: string; message: string }>;
  files: Record<string, string>;
}

/** GET /api/agent-types. */
export const agentTypesList = (c: Client) => R.agentTypes<AgentTypesInfo>(c);
/** GET /api/agent-types/:type. */
export const agentTypeView = (c: Client, type: string) => R.agentType<AgentTypeInfo>(c, type);
/** GET /api/engine-settings. */
export const engineSettingsView = (c: Client) => R.engineSettings<EngineSettingsInfo>(c);

/** Work package 2-12: the agent runtime (GET /api/engine/runtime), as the server words it: the organization's setting,
 *  whether Claude is offered and why not, who may change it; with an agent, its Runtime line. */
export interface EngineRuntimeInfo {
  available: boolean;
  message?: string;
  setting: 'agentkubeapp' | 'claude';
  label: string;
  source: 'runtime.yaml' | 'default';
  runtimes: Array<{ kind: 'agentkubeapp' | 'claude'; label: string; installed: boolean; offered: boolean; reason?: string }>;
  claude: { offered: boolean; reason?: string };
  rows: Array<{ k: string; v: string; d: string }>;
  can: { set: { allowed: boolean; title: string } };
  agent?: { name: string; runtime: 'agentkubeapp' | 'claude'; requested: 'agentkubeapp' | 'claude'; source: string; label: string; line: string; warning?: string };
}
/** GET /api/engine/runtime[?agent=]. */
export const engineRuntimeView = (c: Client, agent?: string) => R.engineRuntime<EngineRuntimeInfo>(c, agent);
/** PUT /api/engine/runtime: the console's Agent runtime › Save. The server refuses with the console's words. */
export const setEngineRuntime = (c: Client, runtime: string) => R.setEngineRuntime<EngineRuntimeInfo & { message: string }>(c, runtime);

/** The line under the orchestration rows (the console's words). */
export const orchestrationCostLine = (atOnce: number) => words('engine.orchestrationCost', 'sdk', { n: atOnce });
