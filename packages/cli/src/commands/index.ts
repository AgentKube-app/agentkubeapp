// The commands of this folder, picked by their words. main() asks here first; undefined: not one of these.
import { COMMANDS } from '../commands.js';
import { groups, keys, members, roles, whoami } from './account.js';
import { check, packages, remove, show } from './agent.js';
import { knowledge as agentKnowledge, steps } from './agent-config.js';
import { chatSetup } from './agent-chat.js';
import { a2a } from './agent-a2a.js';
import { config } from './config.js';
import { policy } from './policy.js';
import { files } from './files.js';
import { decide, inbox, pick } from './inbox.js';
import { conversation, conversations } from './conversations.js';
import { knowledge } from './knowledge.js';
import { memory, memoryAll } from './memory.js';
import { models } from './models.js';
import { projects } from './projects.js';
import { teams } from './teams.js';
import { sso } from './sso.js';
import { copies } from './copies.js';
import { tests } from './tests.js';
import { test } from './test.js';
import { monitor } from './monitor.js';
import { mcp, skills, tools } from './tools.js';
import { schedule, schedules } from './schedules.js';
import { deploy, env, golive } from './release.js';
import { gallery, publish } from './gallery.js';
import { cloudAccountsCommand } from './cloud-accounts.js';
import { org } from './org.js';
import { agentTypes, engine } from './engine.js';
import { webhooks } from './webhooks.js';
import { features } from './features.js';
import { gatewayCommand } from './gateway.js';
import { alm } from './alm.js';
import { audit } from './audit.js';
import { github } from './github.js';
import { projectSetCommand, projectTeamCommand } from './projects.js';
import { projectRepository } from './repository.js';
import type { Ctx } from './context.js';

export type { Ctx } from './context.js';
export { gatewayOffline, isGatewayOffline, isPlanLimit, planLimit } from './messages.js';

type Run = (ctx: Ctx) => Promise<number>;
const TOP: Record<string, Run> = { whoami, models, config, projects, conversations, conversation, tests, test, knowledge, memory: memoryAll, tools, skills, mcp, members, groups, roles, keys, policy, files, teams, sso, copies, inbox, pick, approve: decide, changes: decide, schedule, env, deploy, golive, gallery, publish, 'cloud-accounts': cloudAccountsCommand, org, monitor, 'agent-types': agentTypes, engine, webhooks, gateway: gatewayCommand, features };
// TP14 / R10: the ALM providers and the audit log
Object.assign(TOP, { alm, audit } satisfies Record<string, Run>);
// your GitHub account linked to your AgentKube account (identity only)
Object.assign(TOP, { github } satisfies Record<string, Run>);
/** `aka agent <name> <word>`. */
const AGENT: Record<string, Run> = { show, delete: remove, memory, check, packages, steps, knowledge: agentKnowledge, schedules, 'chat-setup': chatSetup, a2a };

/** `aka project <name> set|team|repo|connect|disconnect`: run here (so wherever the area commands run, the MCP door too);
 *  `aka project <name>` alone and its requirements stay in main(). */
const PROJECT: Record<string, (ctx: Ctx, slug: string, args: string[]) => Promise<number>> = {
  set: projectSetCommand, team: projectTeamCommand,
  repo: (ctx, slug, args) => projectRepository(ctx, slug, 'repo', args),
  connect: (ctx, slug, args) => projectRepository(ctx, slug, 'connect', args),
  disconnect: (ctx, slug, args) => projectRepository(ctx, slug, 'disconnect', args),
};

/** The first words of the registry's commands (and the gateway's): never an agent name in `aka agent <name> show`. */
const reserved = () => new Set([...COMMANDS.map((c) => c.usage.split(' ')[1]).filter((w) => w && !w.startsWith('<')), 'gateway']);

export async function runAreaCommand(ctx: Ctx): Promise<number | undefined> {
  const [w0, w1, w2] = ctx.words;
  if (!w0) return undefined;
  if (w0 === 'project' && w1 && w2 && Object.hasOwn(PROJECT, w2)) return await PROJECT[w2](ctx, w1, ctx.words.slice(3));
  if (Object.hasOwn(TOP, w0)) return await TOP[w0](ctx);
  if (w1 && Object.hasOwn(AGENT, w1) && !reserved().has(w0)) return await AGENT[w1](ctx);
  return undefined;
}
