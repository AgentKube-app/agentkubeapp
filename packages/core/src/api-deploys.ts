// TP14 / TP16 / TP18 / R1–R9: a gateway's deploys through an ALM provider: Start deploy (`aka gateway deploy`), the deploys
// list, and the change (update to a version, roll back) the way the gateway was deployed. Thin wrappers on the shared
// routes (spec RELEASE_ROUTES gateway.deploy, gateway.deploys, gateway.change); who may start, the builder-is-not-the-
// deployer rule, the override and the audit are the server's. A refusal throws `DeployRefusedError` (an ApiError) with
// the contract's refusal code; its message is the words' text the server sent.
import { DEPLOY_REFUSALS, type DeployRefusal, type GatewayChangeAnswer, type GatewayChangeBody, type GatewayDeploy, type GatewayDeployAnswer, type GatewayDeploysAnswer, type StartDeployAnswer, type StartDeployBody } from '@agentkubeapp/spec';
import type { AgentKubeApp } from './api.js';
import { gatewayStatus, gatewayTags } from './api-gateway.js';
import { ApiError } from './client.js';
import * as R from './http/routes.js';

export type { DeployCan, DeployRefusal, GatewayChangeAnswer, GatewayDeploy, GatewayDeployMethod, GatewayDeployStatus, GatewayRowDeployFields, StartDeployBody, UpdatedOutside } from '@agentkubeapp/spec';
export { DEPLOY_REFUSALS, GATEWAY_DEPLOY_STATUSES } from '@agentkubeapp/spec';

/** A deploy (or change) the server refused: `refusal` is the contract's code (`not_release_manager`,
 *  `builder_cannot_deploy`, `override_needs_reason`, `override_not_allowed`, `not_connected`, `permission_missing`);
 *  `status` (403), `message` (the words' text) and `body` (`{ error, refusal }`) as every ApiError. */
export class DeployRefusedError extends ApiError {
  refusal: DeployRefusal;
  constructor(status: number, message: string, body: unknown, refusal: DeployRefusal) {
    super(status, message, body);
    this.name = 'DeployRefusedError';
    this.refusal = refusal;
  }
}

/** The refusal code an error carries (a DeployRefusedError, or an ApiError whose body is a DeployRefusalAnswer). */
export function deployRefusalOf(e: unknown): DeployRefusal | undefined {
  if (e instanceof DeployRefusedError) return e.refusal;
  if (!(e instanceof ApiError) || !e.body || typeof e.body !== 'object') return undefined;
  const r = (e.body as { refusal?: unknown }).refusal;
  return typeof r === 'string' && (DEPLOY_REFUSALS as readonly string[]).includes(r) ? (r as DeployRefusal) : undefined;
}

/** A call through the deploy routes, its refusal (a 4xx with a known `refusal`) thrown as a DeployRefusedError. */
async function refusing<T>(f: () => Promise<T>): Promise<T> {
  try { return await f(); } catch (e) {
    const refusal = deployRefusalOf(e);
    if (refusal && e instanceof ApiError && !(e instanceof DeployRefusedError)) throw new DeployRefusedError(e.status, e.message, e.body, refusal);
    throw e;
  }
}

/** A paired gateway's id from what a person types: its id (or the first 12 characters, as `aka gateway status` shows it),
 *  its name in gateways.yaml, or its label (the machine name). Unknown or matching two gateways: an Error. */
export async function gatewayIdOf(aka: AgentKubeApp, name: string): Promise<string> {
  const want = name.trim();
  const st = await gatewayStatus(aka);
  const byId = st.connectors.find((g) => g.id === want) ?? (want.length >= 6 ? st.connectors.find((g) => g.id.slice(0, 12) === want) : undefined);
  if (byId) return byId.id;
  let file: Awaited<ReturnType<typeof gatewayTags>> = {};
  try { file = await gatewayTags(aka); } catch { /* names only: labels below */ }
  const named = st.connectors.filter((g) => file[g.id]?.name?.trim() === want);
  const found = named.length ? named : st.connectors.filter((g) => (g.label ?? '').trim() === want);
  if (found.length === 1) return found[0].id;
  if (found.length > 1) throw new Error(`${found.length} gateways are called ${want}: name one by its id (${found.map((g) => g.id.slice(0, 12)).join(', ')}).`);
  throw new Error(`No paired gateway ${want}.`);
}

/** What `deployGateway` takes: the environment, the provider (absent: the one the gateway was deployed with), the image
 *  version, and an Owner's or Admin's override of AgentKube's rules with its reason (R9; never the provider's own). */
export interface DeployGatewayOptions { env: string; via?: string; to?: string; override?: { reason: string } }

/** POST /api/connector/:id/deploy: Start deploy for a gateway in an environment (`name`: its id, gateways.yaml name or
 *  label). The answer is the deploy as started (`waiting_for_approval` while the provider's reviewers decide). A refusal
 *  throws DeployRefusedError. TP14: with the answer's `commands` (the lines the person runs, in order) and, for an
 *  Owner or Admin, `why` (why the protection setup line is theirs to run), as the console shows them. */
export async function deployGateway(aka: AgentKubeApp, name: string, o: DeployGatewayOptions): Promise<StartedDeploy> {
  const id = await gatewayIdOf(aka, name);
  const body: StartDeployBody = { environment: o.env, ...(o.via ? { via: o.via } : {}), ...(o.to ? { to: o.to } : {}), ...(o.override ? { override: { reason: o.override.reason } } : {}) };
  const a = await refusing(() => R.startGatewayDeploy<StartDeployAnswer>(aka.client, id, body));
  return { ...a.deploy, ...(a.commands?.length ? { commands: a.commands } : {}), ...(a.why ? { why: a.why } : {}) };
}
/** deployGateway's answer: the deploy as started, with the answer's `commands` and `why` when it has them. */
export type StartedDeploy = GatewayDeploy & Pick<StartDeployAnswer, 'commands' | 'why'>;

/** GET /api/connector/:id/deploys: the gateway's deploys, newest first. */
export async function gatewayDeploys(aka: AgentKubeApp, name: string): Promise<GatewayDeploy[]> {
  const id = await gatewayIdOf(aka, name);
  const a = await R.gatewayDeploys<Partial<GatewayDeploysAnswer>>(aka.client, id);
  return Array.isArray(a?.deploys) ? a.deploys : [];
}

/** GET /api/connector/:id/deploys/:deployId: one deploy, to follow it until it is online, failed or refused. */
export async function gatewayDeploy(aka: AgentKubeApp, name: string, deployId: string): Promise<GatewayDeploy> {
  const id = await gatewayIdOf(aka, name);
  return (await R.gatewayDeploy<GatewayDeployAnswer>(aka.client, id, deployId)).deploy;
}
/** Whether a deploy has finished (online, failed or refused); the others are still moving. */
export const deployFinished = (d: Pick<GatewayDeploy, 'status'>): boolean => d.status === 'online' || d.status === 'failed' || d.status === 'refused';

/** What a change takes: the provider (`via`), the version (`to`, absent: the latest) and the environment. */
export type GatewayChangeOptions = Omit<GatewayChangeBody, 'action'> & {
  /** 'update' (the default) or 'rollback' (back to the version before the last update). */
  action?: GatewayChangeBody['action'];
};

/** POST /api/connector/:id/change: update the gateway (default) or roll it back, the way it was deployed: through a
 *  provider the answer has the change it opened (`change.url`, a pull request on GitHub), else the commands to run. U1: an
 *  update needs Owner, Admin or Release manager (a refusal throws an ApiError, a DeployRefusedError when it has a code). */
export async function changeGateway(aka: AgentKubeApp, name: string, o: GatewayChangeOptions = {}): Promise<GatewayChangeAnswer> {
  const id = await gatewayIdOf(aka, name);
  const body: GatewayChangeBody = { action: o.action ?? 'update', ...(o.to ? { to: o.to } : {}), ...(o.via ? { via: o.via } : {}), ...(o.environment ? { environment: o.environment } : {}) };
  return refusing(() => R.gatewayChange<GatewayChangeAnswer>(aka.client, id, body));
}
/** `changeGateway` with action 'update' (its name in the contract's route table). */
export const updateGateway = (aka: AgentKubeApp, name: string, o: Omit<GatewayChangeOptions, 'action'> = {}) => changeGateway(aka, name, { ...o, action: 'update' });
/** `changeGateway` with action 'rollback': back to the version before the last update. */
export const rollbackGateway = (aka: AgentKubeApp, name: string, o: Omit<GatewayChangeOptions, 'action' | 'to'> = {}) => changeGateway(aka, name, { ...o, action: 'rollback' });
