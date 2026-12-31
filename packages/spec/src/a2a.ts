// A2A (Agent2Agent, the open protocol of the Linux Foundation's A2A project: a2a-protocol.org, github.com/a2aproject/A2A),
// version 1.0: the wire shapes AgentKube.app speaks, in its JSON-RPC binding. One file for both ways:
//   inbound   an agent with `a2a: true` answers GET /api/agents/<name>/agent-card.json and POST /api/agents/<name>/a2a
//             (the gateway's a2a.ts maps them onto the Conversations interface: a task is a conversation)
//   outbound  a tool of kind `a2a` (@agentkubeapp/tools) sends a step's message to another organization's A2A agent
// Field names are the protocol's ProtoJSON names (lowerCamelCase); enums are their string names (TASK_STATE_WORKING).
import { cutEnd } from './linear.js';

/** The protocol version this runtime speaks (Major.Minor, as the spec versions it). */
export const A2A_PROTOCOL_VERSION = '1.0';
/** The request header a client names its protocol version with (absent: 0.3, per the spec). */
export const A2A_VERSION_HEADER = 'A2A-Version';
/** The only protocol binding served here. */
export const A2A_BINDING = 'JSONRPC';
/** The security scheme's name in our Agent Cards: an AgentKube.app API key, sent as a Bearer token. */
export const A2A_SECURITY_SCHEME = 'agentkubeappApiKey';

export type A2ATaskState =
  | 'TASK_STATE_UNSPECIFIED' | 'TASK_STATE_SUBMITTED' | 'TASK_STATE_WORKING' | 'TASK_STATE_COMPLETED' | 'TASK_STATE_FAILED'
  | 'TASK_STATE_CANCELED' | 'TASK_STATE_INPUT_REQUIRED' | 'TASK_STATE_REJECTED' | 'TASK_STATE_AUTH_REQUIRED';
export const A2A_TASK_STATES: readonly A2ATaskState[] = [
  'TASK_STATE_UNSPECIFIED', 'TASK_STATE_SUBMITTED', 'TASK_STATE_WORKING', 'TASK_STATE_COMPLETED', 'TASK_STATE_FAILED',
  'TASK_STATE_CANCELED', 'TASK_STATE_INPUT_REQUIRED', 'TASK_STATE_REJECTED', 'TASK_STATE_AUTH_REQUIRED',
];
/** States after which a task takes no more messages. */
export const A2A_TERMINAL_STATES: readonly A2ATaskState[] = ['TASK_STATE_COMPLETED', 'TASK_STATE_FAILED', 'TASK_STATE_CANCELED', 'TASK_STATE_REJECTED'];
/** States in which a task waits for its caller (a blocking SendMessage returns at these too). */
export const A2A_INTERRUPTED_STATES: readonly A2ATaskState[] = ['TASK_STATE_INPUT_REQUIRED', 'TASK_STATE_AUTH_REQUIRED'];
export type A2ARole = 'ROLE_USER' | 'ROLE_AGENT';

/** One piece of content: exactly one of text, raw (base64), url or data. */
export interface A2APart { text?: string; raw?: string; url?: string; data?: unknown; metadata?: Record<string, unknown>; filename?: string; mediaType?: string }
export interface A2AMessage {
  messageId: string; contextId?: string; taskId?: string; role: A2ARole; parts: A2APart[];
  metadata?: Record<string, unknown>; extensions?: string[]; referenceTaskIds?: string[];
}
export interface A2ATaskStatus { state: A2ATaskState; message?: A2AMessage; timestamp?: string }
export interface A2AArtifact { artifactId: string; name?: string; description?: string; parts: A2APart[]; metadata?: Record<string, unknown> }
export interface A2ATask { id: string; contextId: string; status: A2ATaskStatus; artifacts?: A2AArtifact[]; history?: A2AMessage[]; metadata?: Record<string, unknown> }
export interface A2AAgentInterface { url: string; protocolBinding: string; protocolVersion: string; tenant?: string }
export interface A2AAgentSkill { id: string; name: string; description: string; tags: string[]; examples?: string[]; inputModes?: string[]; outputModes?: string[] }
export interface A2ASecurityScheme {
  httpAuthSecurityScheme?: { scheme: string; bearerFormat?: string; description?: string };
  apiKeySecurityScheme?: { location: string; name: string; description?: string };
  [other: string]: unknown;
}
export interface A2AAgentCard {
  name: string; description: string; supportedInterfaces: A2AAgentInterface[]; version: string;
  provider?: { organization: string; url: string }; documentationUrl?: string;
  capabilities: { streaming?: boolean; pushNotifications?: boolean; extendedAgentCard?: boolean };
  securitySchemes?: Record<string, A2ASecurityScheme>;
  securityRequirements?: Array<{ schemes: Record<string, { list: string[] }> }>;
  defaultInputModes: string[]; defaultOutputModes: string[]; skills: A2AAgentSkill[]; iconUrl?: string;
}
/** SendMessage's params (SendMessageRequest). */
export interface A2ASendMessageRequest {
  message: A2AMessage;
  configuration?: { acceptedOutputModes?: string[]; historyLength?: number; returnImmediately?: boolean };
  metadata?: Record<string, unknown>;
}
/** One event of SendStreamingMessage (StreamResponse): exactly one of its fields. */
export interface A2AStreamResponse {
  task?: A2ATask; message?: A2AMessage;
  statusUpdate?: { taskId: string; contextId: string; status: A2ATaskStatus; metadata?: Record<string, unknown> };
  artifactUpdate?: { taskId: string; contextId: string; artifact: A2AArtifact; append?: boolean; lastChunk?: boolean };
}

/** The JSON-RPC methods of the protocol (1.0 names). */
export const A2A_METHODS = {
  send: 'SendMessage', stream: 'SendStreamingMessage', get: 'GetTask', list: 'ListTasks', cancel: 'CancelTask',
  subscribe: 'SubscribeToTask', extendedCard: 'GetExtendedAgentCard',
} as const;
/** Methods of the protocol this runtime does not offer (answered UnsupportedOperationError), push notifications included. */
export const A2A_UNSUPPORTED_METHODS: readonly string[] = [
  A2A_METHODS.list, A2A_METHODS.subscribe, A2A_METHODS.extendedCard,
  'CreateTaskPushNotificationConfig', 'GetTaskPushNotificationConfig', 'ListTaskPushNotificationConfigs', 'DeleteTaskPushNotificationConfig',
];
/** Version 0.3's method names: a caller using them is told which version is spoken here (VersionNotSupportedError). */
export const A2A_V03_METHODS: readonly string[] = ['message/send', 'message/stream', 'tasks/get', 'tasks/cancel', 'tasks/resubscribe', 'tasks/list', 'tasks/pushNotificationConfig/set', 'tasks/pushNotificationConfig/get', 'agent/getAuthenticatedExtendedCard'];

/** JSON-RPC error codes: the standard ones and the A2A ones. */
export const A2A_ERRORS = {
  parse: -32700, invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602, internal: -32603,
  taskNotFound: -32001, taskNotCancelable: -32002, pushNotificationNotSupported: -32003, unsupportedOperation: -32004,
  contentTypeNotSupported: -32005, invalidAgentResponse: -32006, extendedCardNotConfigured: -32007,
  extensionSupportRequired: -32008, versionNotSupported: -32009,
} as const;

/** Whether a client's `A2A-Version` (header or query value) is one this runtime speaks: 1.x, or none given with a 1.0
 *  method name (a client that sends PascalCase methods is a 1.0 client). */
export function a2aVersionSpoken(v: string | null | undefined): boolean {
  const s = (v ?? '').trim();
  return !s || /^1(\.\d+)?(\.\d+)?$/.test(s);
}

/** Version 0.3's lowercase state names (`completed`, `input-required`), and 1.0's, read as 1.0's. Unknown: UNSPECIFIED. */
export function a2aStateOf(v: unknown): A2ATaskState {
  const s = typeof v === 'string' ? v.trim() : '';
  if ((A2A_TASK_STATES as readonly string[]).includes(s)) return s as A2ATaskState;
  const old = `TASK_STATE_${s.toUpperCase().replace(/-/g, '_')}`;
  return (A2A_TASK_STATES as readonly string[]).includes(old) ? (old as A2ATaskState) : 'TASK_STATE_UNSPECIFIED';
}

/** A message's or artifact's parts as one text: text parts as written, data parts as JSON, files by their name or link. */
export function a2aTextOf(parts: readonly A2APart[] | null | undefined): string {
  const out: string[] = [];
  for (const p of parts ?? []) {
    if (!p || typeof p !== 'object') continue;
    if (typeof p.text === 'string') out.push(p.text);
    else if (p.data !== undefined) out.push(JSON.stringify(p.data));
    else if (typeof p.url === 'string') out.push(p.filename ? `${p.filename}: ${p.url}` : p.url);
    else if (typeof p.raw === 'string') out.push(p.filename ? `[file ${p.filename}]` : '[file]');
  }
  return out.join('\n');
}

/** The Agent Card's address for an agent, under a runtime's API base (`https://agentkube.app/console`, a self-hosted
 *  runtime's own address). */
export const a2aCardUrl = (apiBase: string, agent: string) => `${cutEnd(apiBase, '/')}/api/agents/${encodeURIComponent(agent)}/agent-card.json`;
/** The agent's JSON-RPC endpoint (its card's interface url). */
export const a2aEndpointUrl = (apiBase: string, agent: string) => `${cutEnd(apiBase, '/')}/api/agents/${encodeURIComponent(agent)}/a2a`;

/** `a2a:` in an agent file's frontmatter: true turns the agent's A2A card and endpoint on; absent or false: off. */
export function parseA2aFlag(v: unknown): { value?: boolean; warning?: string } {
  if (v === true || v === false) return { value: v };
  if (typeof v === 'string' && /^(true|on|yes)$/i.test(v.trim())) return { value: true };
  if (typeof v === 'string' && /^(false|off|no)$/i.test(v.trim())) return { value: false };
  return { warning: 'frontmatter "a2a" must be true or false; A2A stays off' };
}
