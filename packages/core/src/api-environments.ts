// R7: an environment's Protected switch (the console's Environments › Protected, `aka env protect | unprotect`). On by
// default for prod, production, prd and live names and tags; Owner or Admin turns it on, only the Owner turns it off;
// every change is audited. One route (spec RELEASE_ROUTES environment.protected); the rule is the server's.
import type { EnvironmentProtectedAnswer } from '@agentkubeapp/spec';
import type { AgentKubeApp } from './api.js';
import * as R from './http/routes.js';

export type { EnvironmentProtectedAnswer, ProtectableEnvironment } from '@agentkubeapp/spec';
export { isProtectedEnvironment } from '@agentkubeapp/spec';
/** R7: an environment whose switch is set in its file (hosted: `protectedEditable: false` on the view's definition):
 *  the word and values that say where (environment.protectFromFile / unprotectFromFile); null when it is changed here. */
export { protectedFileHint } from '@agentkubeapp/spec';

/** PUT /api/org/environments/:name/protected: turn the switch on or off. A person the rule refuses gets a 403 ApiError
 *  with the action's words. */
export const setEnvironmentProtected = (aka: AgentKubeApp, name: string, on: boolean): Promise<EnvironmentProtectedAnswer> =>
  R.setEnvironmentProtected<EnvironmentProtectedAnswer>(aka.client, name, on);
/** `setEnvironmentProtected(aka, name, true)` (its name in the contract's route table). */
export const protectEnvironment = (aka: AgentKubeApp, name: string) => setEnvironmentProtected(aka, name, true);
/** `setEnvironmentProtected(aka, name, false)` (Owner only). */
export const unprotectEnvironment = (aka: AgentKubeApp, name: string) => setEnvironmentProtected(aka, name, false);
