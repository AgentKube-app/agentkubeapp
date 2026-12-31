// Monitor group: usage and cost, the audit log, webhook deliveries, the gateway's server side (status, secrets' names,
// what is installed, the sandbox, tags, where tools run, deploys), environments and the single sign-on check. One entry per
// tool (see ../tool.ts and account.ts's whoami); each runs its `aka` command in-process with --json.
// The gateway commands get `in-process`: the caller's SDK and never Docker or this machine's files (commands/gateway.ts).
// Not here (they run Docker or write files where aka runs, start or change a deploy, or resend): gateway add, add --via,
// install, start, stop, logs, update, switch, disconnect, deploy, rollback; packages dependencies; audit export; webhooks
// redeliver.
import { z } from 'zod/v3';
import { words } from '@agentkubeapp/core';
import { secretsLink } from '../held.js';
import { tool, type ToolEntry } from '../tool.js';

const id = z.string().min(1);
const windowOf = z.enum(['7d', '30d', '90d', 'all']).optional();
/** The gateway command line the door runs: `aka gateway <words…>` in this process, as the caller. */
const gw = (line: string[], flags: Record<string, string | boolean | undefined> = {}) => ({ words: ['gateway', ...line], flags: { ...flags, 'in-process': true } });
const num = (n: unknown) => (n === undefined || n === null ? undefined : String(n));

/** The sandbox's settings as `aka gateway sandbox set` types them (the input's names, then the command's words). */
const SANDBOX = [['budgetPct', 'budget-pct'], ['idleMinutes', 'idle-minutes'], ['callMemoryMb', 'call-memory-mb'], ['callSeconds', 'call-seconds']] as const;
type SandboxInput = Partial<Record<(typeof SANDBOX)[number][0], number>>;

export const MONITOR_TOOLS: ToolEntry[] = [
  // ---- Monitor: usage and cost ----------------------------------------------------------------------------------------
  tool<{ agent?: string; window?: string; byModel?: boolean }>({
    name: 'monitor', command: 'monitor', scope: 'monitor:read', hint: 'read', project: true,
    input: { agent: z.string().optional(), window: windowOf, byModel: z.boolean().optional() }, names: { agent: 'agent' },
    line: (i) => ({ words: ['monitor', ...(i.agent ? [i.agent] : [])], flags: { window: i.window, 'by-model': i.byModel || undefined } }),
  }),
  tool<{ window?: string }>({
    name: 'monitor_org', command: 'monitor org', scope: 'monitor:read', hint: 'read',
    input: { window: windowOf },
    line: (i) => ({ words: ['monitor'], flags: { org: true, window: i.window } }),
  }),
  tool<{ agent?: string }>({
    name: 'monitor_environments', command: 'monitor environments', scope: 'monitor:read', hint: 'read', project: true,
    input: { agent: z.string().optional() }, names: { agent: 'agent' },
    line: (i) => ({ words: ['monitor', ...(i.agent ? [i.agent] : [])], flags: { 'by-environment': true } }),
  }),
  tool({
    name: 'monitor_stats', command: 'monitor stats', scope: 'monitor:read', hint: 'read', project: true,
    input: {}, line: () => ({ words: ['monitor'], flags: { stats: true } }),
  }),
  // ---- the audit log (its `project` is a filter, not the project commands act in) ----------------------------------------
  tool<{ limit?: number; from?: string; to?: string; actor?: string; action?: string; gateway?: string; project?: string; cursor?: string }>({
    name: 'audit_log', command: 'audit', scope: 'monitor:read', hint: 'read',
    input: {
      limit: z.number().int().positive().optional(), from: z.string().optional(), to: z.string().optional(), actor: z.string().optional(),
      action: z.string().optional(), gateway: z.string().optional(), project: z.string().optional(), cursor: z.string().optional(),
    },
    names: { limit: 'option' },
    line: (i) => ({ words: ['audit', ...(i.limit !== undefined ? [String(i.limit)] : [])], flags: { from: i.from, to: i.to, actor: i.actor, action: i.action, gateway: i.gateway, project: i.project, cursor: i.cursor } }),
  }),
  // ---- webhook deliveries --------------------------------------------------------------------------------------------------
  tool<{ endpoint?: string; state?: string; event?: string; limit?: number }>({
    name: 'list_webhook_deliveries', command: 'webhooks deliveries', scope: 'monitor:read', hint: 'read',
    input: { endpoint: z.string().optional(), state: z.enum(['pending', 'delivered', 'failed']).optional(), event: z.string().optional(), limit: z.number().int().positive().optional() },
    line: (i) => ({ words: ['webhooks', 'deliveries'], flags: { endpoint: i.endpoint, state: i.state, event: i.event, limit: num(i.limit) } }),
  }),
  tool<{ id: string }>({
    name: 'show_webhook_delivery', command: 'webhooks delivery', scope: 'monitor:read', hint: 'read',
    input: { id }, names: { id: 'option' },
    line: (i) => ({ words: ['webhooks', 'delivery', i.id] }),
  }),
  // ---- the gateway: the server's side only -------------------------------------------------------------------------------
  tool({
    name: 'gateway_status', command: 'gateway status', scope: 'monitor:read', hint: 'read', world: true,
    input: {}, line: () => gw(['status']),
  }),
  tool({
    name: 'gateway_secrets', command: 'gateway secrets', scope: 'monitor:read', hint: 'read', world: true,
    does: 'the names of the keys the agents, tools and channels need, each set or missing on the gateway; never a value, and never takes one',
    input: {}, line: () => gw(['secrets']),
    // names only: a value is added by a person on that page, never through an app
    first: (data, _input, { consoleOpen, publicUrl }) => {
      const names = ((data as { keys?: Array<{ name: string; status: string }> }).keys ?? []).filter((k) => k.status === 'missing').map((k) => k.name).join(', ');
      if (!names) return undefined;
      return consoleOpen && publicUrl ? words('gateway.secretMissingForApp', 'sdk', { names, link: secretsLink(publicUrl) }) : words('gateway.secretMissingForAppNoConsole', 'sdk', { names });
    },
  }),
  tool({
    name: 'gateway_packages', command: 'gateway packages', scope: 'monitor:read', hint: 'read', world: true,
    input: {}, line: () => gw(['packages']),
  }),
  tool({
    name: 'gateway_sbom', command: 'gateway packages', scope: 'monitor:read', hint: 'read', world: true,
    input: {}, line: () => gw(['packages'], { sbom: true }),
  }),
  // the command asks y/N first: run with --yes, so the chat app asks instead
  tool<{ id: string }>({
    name: 'remove_gateway_package', command: 'gateway packages', scope: 'gateways:write', hint: 'destructive', world: true, yes: true,
    input: { id }, names: { id: 'option' },
    line: (i) => gw(['packages', 'remove', i.id]),
  }),
  tool<{ name: string; tool: string }>({
    name: 'remove_agent_packages', command: 'packages remove', scope: 'gateways:write', hint: 'destructive', world: true, project: true,
    input: { name: z.string().min(1), tool: z.string().min(1) }, names: { name: 'agent', tool: 'name' },
    line: (i) => ({ words: ['agent', i.name, 'packages', 'remove', i.tool] }),
  }),
  tool({
    name: 'gateway_sandbox', command: 'gateway sandbox', scope: 'monitor:read', hint: 'read', world: true,
    input: {}, line: () => gw(['sandbox']),
  }),
  tool<SandboxInput>({
    name: 'set_gateway_sandbox', command: 'gateway sandbox', scope: 'gateways:write', hint: 'write', world: true,
    input: Object.fromEntries(SANDBOX.map(([k]) => [k, z.number().int().optional()])),
    line: (i) => gw(['sandbox', 'set', ...SANDBOX.filter(([k]) => typeof i[k] === 'number').map(([k, w]) => `${w}=${i[k]}`)]),
  }),
  tool({
    name: 'gateway_tags', command: 'gateway tag', scope: 'monitor:read', hint: 'read', world: true,
    input: {}, line: () => gw(['tag']),
  }),
  tool<{ gateway: string; tags?: Record<string, string>; remove?: string[] }>({
    name: 'set_gateway_tags', command: 'gateway tag', scope: 'gateways:write', hint: 'write', world: true,
    input: { gateway: id, tags: z.record(z.string()).optional(), remove: z.array(z.string().min(1)).optional() }, names: { gateway: 'option' },
    line: (i) => gw(['tag', i.gateway, ...Object.entries(i.tags && typeof i.tags === 'object' ? i.tags : {}).map(([k, v]) => `${k}=${v}`)],
      { remove: Array.isArray(i.remove) && i.remove.length ? i.remove.join(',') : undefined }),
  }),
  tool<{ gateway: string }>({
    name: 'list_gateway_deploys', command: 'gateway deploys', scope: 'monitor:read', hint: 'read', world: true,
    input: { gateway: id }, names: { gateway: 'option' },
    line: (i) => gw(['deploys', i.gateway]),
  }),
  tool<{ gateway: string; deploy: string }>({
    name: 'show_gateway_deploy', command: 'gateway deploys', scope: 'monitor:read', hint: 'read', world: true,
    input: { gateway: id, deploy: id }, names: { gateway: 'option', deploy: 'option' },
    line: (i) => gw(['deploys', i.gateway, i.deploy]),
  }),
  // ---- where the gateway's tools run (Settings › MCP › Runs on) ------------------------------------------------------------
  tool({
    name: 'tool_runs_on', command: 'tools runs-on', scope: 'agents:read', hint: 'read',
    input: {}, line: () => ({ words: ['tools', 'runs-on'] }),
  }),
  tool<{ tool: string; place: string }>({
    name: 'set_tool_runs_on', command: 'tools runs-on', scope: 'gateways:write', hint: 'write',
    input: { tool: z.string().min(1), place: z.enum(['agentkubeapp', 'my-server']) }, names: { tool: 'name', place: 'name' },
    line: (i) => ({ words: ['tools', 'runs-on', i.tool, i.place] }),
  }),
  // ---- environments and the single sign-on check ---------------------------------------------------------------------------
  tool({
    name: 'env_runtimes', command: 'env runtimes', scope: 'monitor:read', hint: 'read',
    input: {}, line: () => ({ words: ['env', 'runtimes'] }),
  }),
  tool({
    name: 'env_names', command: 'env names', scope: 'monitor:read', hint: 'read',
    input: {}, line: () => ({ words: ['env', 'names'] }),
  }),
  tool({
    name: 'sso_test', command: 'sso test', scope: 'monitor:read', hint: 'read', world: true,
    input: {}, line: () => ({ words: ['sso', 'test'] }),
  }),
];
