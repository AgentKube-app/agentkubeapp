// Environments and deploy (capability 23) and Go live (capability 24): functions that take the client, on the same routes as
// the console. The rules and words are spec's (environments.ts, golive.ts, channels.ts), as the console's.
import { ApiError, type Client } from './client.js';
import * as R from './http/routes.js';
import type { DefinedEnvironments, DeployTargetInfo, EnvironmentFileInfo, EnvRow, GoLiveAgentView, GoLiveSwitchesInfo, ReachabilityInfo, RuntimeInfo } from '@agentkubeapp/spec';

export {
  GOLIVE_OFF_ANSWER, goLiveOffText, goLiveSwitchesFor, isProdEnvironment, DEPLOY_OFF_TEXT, type GoLiveSwitchesInfo,
  imageFor, targetCards, deployActionLabel, environmentsErrorText, NO_ENVIRONMENTS_YET, NO_ENVIRONMENTS_YET_CLI, DEPLOY_FILES_NOTE, DEPLOY_HOW_NOTE, deployCommandLead, AWS_PLACEHOLDER_NOTE, slugEnv,
  goLiveFile, WIDGET_CARD_NOTE, HOSTED_PAGE_NOTE, HOSTED_PAGE_ALWAYS_ON, ALLOWED_ORIGINS_NOTE, NO_SNIPPET_ENVIRONMENTS, noSchedulesText, scheduleLine, defaultSnippetEnvironment, hostOf,
  CHANNEL_VENDORS, channelVendor, unknownChannelText,
  type DeployTargetInfo, type EnvRow, type TargetCard, type GoLiveAgentView, type DefinedEnvironments, type EnvironmentDefinition, type RuntimeInfo,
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
export const environmentsView = (c: Client) => R.environments<EnvironmentsViewInfo>(c, { view: true });
/** PUT /api/org/environments/:name: + Define environment (the console's body: the target, the runtime component). */
export const defineEnvironment = (c: Client, name: string, body: { target: string; components: string[] }) => R.putEnvironment<Record<string, unknown>>(c, name, body);
// Step 3A: the rest of the console's environments (its Deploy › Environments, Settings › Organization and Engine pages).
/** GET /api/org/environments: the organization's environment names and those declared (Settings › Organization). */
export const orgEnvironmentNames = (c: Client) => R.orgEnvironments<{ environments: string[]; declared: string[] }>(c);
/** GET /api/org/environments/defined: the definitions with their runtimes, and the runtimes no definition has. */
export const definedEnvironments = (c: Client) => R.definedEnvironments<DefinedEnvironments>(c);
/** GET /api/org/runtimes: every runtime that checked in, with its environment tag. */
export const orgRuntimes = (c: Client) => R.orgRuntimes<{ runtimes: RuntimeInfo[]; environments: string[] }>(c);
/** DELETE /api/org/environments/:name: the console's Delete (its runtime keeps running; only the definition goes). */
export const deleteEnvironment = (c: Client, name: string) => R.deleteEnvironment<{ ok: boolean }>(c, name);
export const deployTargets = (c: Client) => R.deployTargets<DeployTargetInfo[]>(c);
export const deployLatest = (c: Client) => R.deployLatest<{ version: string | null }>(c);
export const deployComponents = (c: Client) => R.deployComponents<Array<{ id: string; name: string; note: string }>>(c);
export interface DeployRenderedInfo { target: DeployTargetInfo; components: string[]; files: Array<{ name: string; content: string }>; commands: string[]; steps: string[]; envKeys: string[] }
/** GET /api/deploy/:target: the rendered deploy files and commands, as the console asks (no image: the server's, which is
 *  the one the console shows). Database URLs are never sent (they would sit in the query string). */
export function renderDeploy(c: Client, target: string, q: { port?: number; components?: string[]; environment?: string; image?: string }) {
  return R.renderDeploy<DeployRenderedInfo>(c, target, q);
}
/** GET /api/golive?view=1: per agent, the snippets (with the widget key as the console shows it, for someone who may read
 *  Settings), the hosted link, the base per environment and Live / Draft. `origin`: the address the CLI talks to. */
export interface GoLiveViewInfo {
  project: string; scope: string; environments: Array<{ name: string; path?: string; golive: { path: string; widget: boolean; hostedPage: boolean } | null }>;
  channels: unknown[]; ignored: string[]; reachability: ReachabilityInfo; agents: GoLiveAgentView[]; environmentNames: string[];
  /** Step 2 (S2-73): this runtime's environment and each environment's switches (golive/<env>.yaml). */
  currentEnvironment?: string; switches?: Record<string, GoLiveSwitchesInfo>;
}
export const goLiveView = (c: Client, origin: string, agent?: string) => R.goLiveView<GoLiveViewInfo>(c, origin, agent);

// ---- golive/<env>.yaml: Publish / Update / Unpublish (console-review/go-live-after.html), through the files route --------

export {
  goLivePath, readGoLiveSettings, goLivePublished, publishGoLive, unpublishGoLive, goLiveCommitMessage, goLiveCliLines, goLiveEnvProblem, GOLIVE_FILE_WORDS, GOLIVE_COMING_SOON, widgetSnippet, hostedPage, snippetAccess, type GoLiveSettings,
} from '@agentkubeapp/spec';
/** GET /api/files/<golive/env.yaml>: its text; null when there is none (404). */
export async function readGoLiveText(c: Client, path: string): Promise<string | null> {
  try {
    const r = await R.getFile<{ content?: string }>(c, path);
    return typeof r?.content === 'string' ? r.content : '';
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}
/** PUT /api/files/<golive/env.yaml> (the console's Publish / Update / Unpublish; the files route's gate: write on Go live). */
export const saveGoLiveText = (c: Client, path: string, content: string, message: string) => R.putFile<{ path: string; mtime: string }>(c, path, { content, message });
