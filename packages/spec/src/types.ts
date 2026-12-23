export type StepMode = 'scripted' | 'guided' | 'autonomous';
/** An agent type's id (`builder.type`). Work package 2-1a: the types are files read through the AgentTypes interface (the
 *  shipped ones are intake, support, scheduler, sales (on hold), custom and workflow; an organization may add its own), so
 *  any id is a string here. */
export type AgentType = string;

export interface Frontmatter {
  name: string;
  description: string;
  model?: string;
  tools?: string[];
  skills?: string[];
  /** Knowledge source ids (knowledge.yaml) every step may answer from unless the step lists its own. */
  knowledge?: string[];
  /** Public sites read_page may read; a site allows its subdomains. Runs on the customer's MCP server. */
  web?: string[];
  /** Item 6 F1: tool rules where order matters. Key = tool name or `tool.preset`; value = a ToolRule string:
   *  `needs-ok` | `after-approval` | `after-confirm` | `after-step N`. Absent = every tool runs whenever needed. */
  rules?: Record<string, string>;
  /** scheduled runs, fired by the gateway's clock (schedules.ts). */
  schedules?: import('./schedules.js').Schedule[];
  /** v3: the engine that runs the agent (default agentkubeapp, this runtime's own). Informational. */
  engine?: string;
  /** The agent runtime that runs this agent's steps (`ours` or `claude`); absent: the organization's default. Read only
   *  where the runtime choice is switched on. */
  runtime?: 'agentkubeapp' | 'claude';
  /** G9 + M7: who may talk to the agent: `public`, `signed-in`, `members` (`private` is the same) or `{ teams: [...] }`;
   *  absent: AGENT_ACCESS_DEFAULT (agent-access.ts). */
  access?: import('./agent-access.js').AgentAccessValue;
  /** A2A (a2a.ts): true answers the agent's Agent Card and A2A endpoint (GET …/agent-card.json, POST …/a2a); absent or
   *  false: off (both 404). */
  a2a?: boolean;
  /** v3: the channels the agent is used through (harness, widget, teams, sms…). Informational; `builder.channels` is read when absent. */
  channels?: string[];
  builder?: {
    type?: AgentType | string;
    memory?: 'local' | 'cloud';
    /** M2: also read the project's shared memory (projects/<slug>/memory/). Default false. See memorySettings. */
    memoryProject?: boolean;
    /** M2: write one digest a day under memory/daily/ (the org's default model). Default false. */
    memoryDaily?: boolean;
    channels?: string[];
    /** `wait` is how long the agent waits before each automatic follow-up while the customer waits for the team
     *  ("60s - 180s", { first, second } or off); parsed into a WaitSetting. */
    handoff?: { team?: string; via?: string[]; wait?: import('./wait.js').WaitSetting };
    stats?: string[];
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

export type Target =
  | { kind: 'step'; n: number }
  | { kind: 'end' }
  | { kind: 'resolve' }
  | { kind: 'handoff' }
  | { kind: 'agent'; name: string };

export interface DoAction {
  skill: string;
  args: Record<string, string>;
}

export interface Sequence {
  actions: DoAction[];
  target: Target;
}

export interface Branch {
  match: 'like' | 'specific';
  text: string;
  then: Sequence;
  line: number;
}

export interface RunRow {
  agents: string[];
  each?: { list: string; max?: number };
  order: 'together' | 'in-order';
  then: { kind: 'step'; n: number };
  line: number;
}

export interface Guardrail {
  text: string;
  mustSay?: string;
  line: number;
}

export interface Step {
  n: number;
  name: string;
  mode: StepMode;
  instructionsFile?: string;
  /** What the step says when a `do` action runs and the destination step speaks in the same turn: nothing (default, `quiet`) or a short line first (`brief`). */
  acknowledge?: 'quiet' | 'brief';
  prose: string;
  sayExactly?: string;
  capture: string[];
  branches: Branch[];
  else?: Sequence;
  actions: DoAction[];
  runs: RunRow[];
  collects: { fact: string; into: string }[];
  /** Knowledge source ids this step answers from (`- knowledge: a, b`). Empty means the agent default applies. */
  knowledge: string[];
  /** What the parent does when a worker fails: keep waiting with Retry/Skip, or move on with a null result (default). */
  onFailure?: 'wait' | 'continue';
  /** Harness v2: `- handoff: <team>`: arriving at this step hands the conversation to that team (Inbox, packet and files) and waits. */
  handoff?: string;
  /** `- handoff: agent <name> (max N rounds)`: arriving at this step parks the work as a hand-off whose reviewer is
   *  that agent (run as a worker on the server runtime). Its decision routes by `if approved` / `if changes`, as a person's;
   *  after `maxRounds` rounds of changes (or an unclear reply) the work goes to `builder.handoff.team` in the Inbox. A step
   *  has `handoff` (a team) or `handoffAgent`, never both. `maxRounds`: 1–10, default 3. */
  handoffAgent?: { name: string; maxRounds: number };
  /** `- wait: 30s - 2m` (or off): the waits before the automatic follow-ups when this step hands off. Beats the
   *  frontmatter's `builder.handoff.wait` and the team's. */
  wait?: import('./wait.js').WaitSetting;
  /** Harness v2: where the team's Inbox decision goes (`- if approved -> …` / `- if changes -> …`), matched in code, not by the model. */
  decisions?: { approved?: Sequence; changes?: Sequence };
  guardrails: Guardrail[];
  line: number;
}

export interface AgentFile {
  frontmatter: Frontmatter;
  guardrails: Guardrail[];
  prose: { heading: string; body: string }[];
  steps: Step[];
  raw: string;
}

export interface Diagnostic {
  level: 'error' | 'warning';
  message: string;
  line?: number;
}

export interface ParseResult {
  agent: AgentFile | null;
  diagnostics: Diagnostic[];
}

export interface SkillFile {
  name: string;
  description: string;
  body: string;
  dir: string;
  /** Commands it needs on the MCP server to be carried out (D4), e.g. [python3]. Instructions alone run nothing: the builder pairs
   *  such a skill with a command tool that does the work. */
  needs?: string[];
}

/** Item 6 F1: a parsed tool rule (see Frontmatter.rules). */
export type ToolRule =
  | { kind: 'needs-ok' }
  | { kind: 'after-approval' }
  | { kind: 'after-confirm' }
  | { kind: 'after-step'; n: number };

export interface ProviderConfig {
  protocol: 'openai-chat' | 'anthropic-messages' | 'gemini' | 'bedrock-converse';
  base_url: string;
  api_key?: string;
  auth?: { type: 'bearer' | 'header'; name?: string };
  headers?: Record<string, string>;
  capabilities?: { tools?: boolean; json_schema?: boolean; streaming?: boolean; vision?: boolean };
  models?: string[];
  /** bedrock-converse: AWS region (the endpoint is derived from it when base_url is empty). */
  region?: string;
  /** bedrock-converse: explicit credentials (values usually `${AWS_...}`); the AWS_* environment variables are the default. */
  aws?: { access_key_id?: string; secret_access_key?: string; session_token?: string };
  /** Free text shown on the Models page (shipped registry entries carry setup hints here). */
  note?: string;
  /** Embedding model used when `embedding:` names this provider without a model, or this provider is the default. */
  embedding_model?: string;
  /** Requested embedding size, for providers that support it (Gemini). Keep at or under 2000 for pgvector indexes. */
  embedding_dimensions?: number;
}

/** `email:` block in providers.yaml: SMTP settings the runtime uses to send handoff packets to a team address. */
export interface EmailConfig {
  host: string;
  port: number;
  user?: string;
  password?: string;
  from: string;
}

/** `search:` block in providers.yaml: the web search provider AgentKubeApp's own research agents use (`web_search`). */
export interface SearchConfig {
  provider: 'brave' | 'serpapi';
  api_key: string;
}

export interface ProvidersFile {
  default?: string;
  /** Model used when building agents in chat. Falls back to `default`. */
  builder?: string;
  /** `<provider>/<model>` used to embed knowledge. Falls back to `default`'s provider and its embedding default. */
  embedding?: string;
  providers: Record<string, ProviderConfig>;
  /** SMTP settings for handoff email. Absent means handoffs to email teams record `emailed: false`. */
  email?: EmailConfig;
  /** Web search for the engine. Absent means web search reports itself unavailable. */
  search?: SearchConfig;
}
