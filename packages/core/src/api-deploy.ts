// Environments and deploy (capability 23) and Go live (capability 24): functions that take the client, on the same routes as
// the console. The rules and words are spec's (environments.ts, golive.ts, channels.ts), as the console's.
import type { Client } from './client.js';
import type { DefinedEnvironments, DeployTargetInfo, EnvironmentFileInfo, EnvRow, GoLiveAgentView, GoLiveSwitchesInfo, ReachabilityInfo } from '@agentkubeapp/spec';

export {
  GOLIVE_OFF_ANSWER, goLiveOffText, goLiveSwitchesFor, isProdEnvironment, DEPLOY_OFF_TEXT, type GoLiveSwitchesInfo,
  imageFor, targetCards, deployActionLabel, environmentsErrorText, NO_ENVIRONMENTS_YET, NO_ENVIRONMENTS_YET_CLI, DEPLOY_FILES_NOTE, DEPLOY_HOW_NOTE, deployCommandLead, AWS_PLACEHOLDER_NOTE, slugEnv,
  goLiveFile, WIDGET_CARD_NOTE, HOSTED_PAGE_NOTE, HOSTED_PAGE_ALWAYS_ON, ALLOWED_ORIGINS_NOTE, NO_SNIPPET_ENVIRONMENTS, noSchedulesText, scheduleLine, defaultSnippetEnvironment, hostOf,
  CHANNEL_VENDORS, channelVendor, unknownChannelText,
  type DeployTargetInfo, type EnvRow, type TargetCard, type GoLiveAgentView, type DefinedEnvironments, type EnvironmentDefinition,
} from '@agentkubeapp/spec';

export interface EnvAllowed { allowed: boolean; title: string }
export interface EnvAllowedReason { allowed: boolean; reason: string }
/** GET /api/environments?view=1: the console's environments (definitions, names, rows, Env choices) and who may Define /
 *  Deploy (a production environment needs the production role: `prod` lists which names are production). */
export interface EnvironmentsViewInfo {
  current: string; environments: EnvironmentFileInfo[]; scope?: string; project?: string; listed?: string[];
  defined: DefinedEnvironments | null; definedError?: string; names: string[] | null;
  rows: EnvRow[]; choices: { local: string[]; cloud: string[] }; prod: string[];
  can?: { define: EnvAllowed; defineProd: EnvAllowed; deploy: EnvAllowedReason; deployProd: EnvAllowedReason };
}
export const environmentsView = (c: Client) => c.request<EnvironmentsViewInfo>('GET', '/api/environments?view=1');
/** PUT /api/org/environments/:name: + Define environment (the console's body: the target, the runtime component). */
export const defineEnvironment = (c: Client, name: string, body: { target: string; components: string[] }) => c.request<Record<string, unknown>>('PUT', `/api/org/environments/${encodeURIComponent(name)}`, body);
export const deployTargets = (c: Client) => c.request<DeployTargetInfo[]>('GET', '/api/deploy/targets');
export const deployLatest = (c: Client) => c.request<{ version: string | null }>('GET', '/api/deploy/latest');
export const deployComponents = (c: Client) => c.request<Array<{ id: string; name: string; note: string }>>('GET', '/api/deploy/components');
export interface DeployRenderedInfo { target: DeployTargetInfo; components: string[]; files: Array<{ name: string; content: string }>; commands: string[]; steps: string[]; envKeys: string[] }
/** GET /api/deploy/:target: the rendered deploy files and commands, as the console asks (no image: the server's, which is
 *  the one the console shows). Database URLs are never sent (they would sit in the query string). */
export function renderDeploy(c: Client, target: string, q: { port?: number; components?: string[]; environment?: string; image?: string }) {
  const qs = new URLSearchParams();
  if (q.image) qs.set('image', q.image);
  if (q.port) qs.set('port', String(q.port));
  if (q.components?.length) qs.set('components', q.components.join(','));
  if (q.environment) qs.set('environment', q.environment);
  const tail = qs.toString();
  return c.request<DeployRenderedInfo>('GET', `/api/deploy/${encodeURIComponent(target)}${tail ? `?${tail}` : ''}`);
}
/** GET /api/golive?view=1: per agent, the snippets (with the widget key as the console shows it, for someone who may read
 *  Settings), the hosted link, the base per environment and Live / Draft. `origin`: the address the CLI talks to. */
export interface GoLiveViewInfo {
  project: string; scope: string; environments: Array<{ name: string; path?: string; golive: { path: string; widget: boolean; hostedPage: boolean } | null }>;
  channels: unknown[]; ignored: string[]; reachability: ReachabilityInfo; agents: GoLiveAgentView[]; environmentNames: string[];
  /** Step 2 (S2-73): this runtime's environment and each environment's switches (golive/<env>.yaml). */
  currentEnvironment?: string; switches?: Record<string, GoLiveSwitchesInfo>;
}
export const goLiveView = (c: Client, origin: string, agent?: string) => c.request<GoLiveViewInfo>('GET', `/api/golive?view=1&origin=${encodeURIComponent(origin)}${agent ? `&agent=${encodeURIComponent(agent)}` : ''}`);
