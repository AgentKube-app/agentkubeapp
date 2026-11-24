// @agentkubeapp/api: the public API contract.
// - openapi.yaml: the /v1 Platform API every runtime, surface and the hosted frontend call. AgentKubeApp generates its API
//   Gateway configuration from it, so the contract and the service cannot drift apart.
// - STEP_OPERATIONS: the one operations list agent steps, channels and the builder share. A step names who and what, never
//   how; an engine carries an effect out only through these operations.
import { fileURLToPath } from 'node:url';

/** The OpenAPI file's path inside this package. */
export const OPENAPI_PATH = fileURLToPath(new URL('../openapi.yaml', import.meta.url));

export interface StepOperation {
  /** Operation id, the same in the step vocabulary, channel commands and the API. */
  id: 'handoff' | 'approval' | 'notify' | 'decision';
  /** How a step line spells it (spec: agent file steps). */
  line: string;
  summary: string;
  status: 'exists' | 'new';
}

export const STEP_OPERATIONS: readonly StepOperation[] = [
  { id: 'handoff', line: '- handoff: <team>', summary: 'Hand the conversation to a team (Inbox, packet and files) and wait.', status: 'exists' },
  { id: 'approval', line: '- approval: <role or team>', summary: 'Ask a role or team to approve before the step goes on.', status: 'new' },
  { id: 'notify', line: '- notify: <channel, team or person> "<text>"', summary: 'Post a message; delivery comes from channels.yaml, teams.yaml and linked accounts.', status: 'new' },
  { id: 'decision', line: '- if approved -> … / - if changes -> …', summary: "Where the team's decision goes; one endpoint for every surface.", status: 'exists' },
];
