// @agentkubeapp/core: the SDK on AgentKubeApp's token-authenticated API (open-source-cli.md §3). A thin client: all logic
// (turns, steps, routing, the builder, prompts) runs on the API.
export { ApiError, Client, parseFrame, type ClientOptions, type StreamEvent } from './client.js';
export { AgentKubeApp, type BuilderBlock, type FileRef, type PendingApproval, type RunOptions, type TurnResult } from './api.js';
export { browserSignIn, listenForCallback, newState, sameState, signinUrl, deviceLabel, SIGNED_IN_PAGE, SIGNIN_TIMEOUT_MS, TIMEOUT_MESSAGE, type Callback, type TokenGrant } from './auth.js';
export { DEFAULT_BASE, clearToken, configDir, keyFile, loadKey, loadOrCreateKey, readConfig, resolveBase, updateConfig, writeConfig, type CliConfig } from './config.js';
export { CLI_HEADERS, MAX_CLOCK_SKEW_MS, checkCliRequest, newCliKey, privateKeyFromPem, publicKeyFromRaw, rawPublicKey, requestText, signCliRequest, signText, verifyText } from './sign.js';
export { agentTypeOf, agentTypeOfFile } from './agent-type.js';

import { AgentKubeApp } from './api.js';
import { loadKey, readConfig, resolveBase } from './config.js';
/** The SDK signed in as the CLI is: the token, key and base from ~/.agentkubeapp/ (or AGENTKUBEAPP_HOME). */
export function fromConfig(o: { base?: string; project?: string; dir?: string } = {}): AgentKubeApp {
  const cfg = o.dir ? readConfig(o.dir) : readConfig();
  return new AgentKubeApp({ base: resolveBase({ flag: o.base, config: cfg }), token: cfg.token, privateKey: o.dir ? loadKey(o.dir) : loadKey(), project: o.project });
}
