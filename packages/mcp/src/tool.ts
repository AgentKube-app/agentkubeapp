// One MCP tool = one entry naming an `aka` command of the CLI's registry (commands.ts, commands/registry.ts). The entry
// says only what the registry does not: the scope, the hints, the input and how the input becomes the command line. The
// title and description are the registry entry's; the code that runs is the command's own (adapter.ts).
// zod 4's package through its zod/v3 entry, in every file here: the published schemas and the error texts stay the same
import type { ZodRawShape } from 'zod/v3';
import type { AgentKubeApp, Client } from '@agentkubeapp/core';

/** The OAuth scopes a connection can be given (the OAuth contract; `inbox:read` for Inbox reads): spec's OAUTH_SCOPES. */
export const SCOPES = ['account:read', 'agents:read', 'agents:write', 'agents:run', 'inbox:read', 'inbox:decide', 'monitor:read', 'gateways:write', 'members:write', 'org:settings:read'] as const;
export type Scope = (typeof SCOPES)[number];

/** What the chat app is told about a tool (with `world`, its openWorldHint). */
export type Hint =
  /** reads only */
  | 'read'
  /** writes, adds to what is there */
  | 'write'
  /** writes and replaces or decides something that cannot be undone: the chat app asks the person first */
  | 'destructive';

/** The command line a tool's input becomes: the command's words (as typed after `aka`) and its options. Options are
 *  set as values, never parsed from text, so an input can never add an option such as --yes. */
export interface CommandLine { words: string[]; flags?: Record<string, string | boolean | undefined> }

/** What an input that becomes a word of the command line is, for the adapter's name guard (adapter.ts), checked before
 *  anything is sent: `agent` an agent's name (never a word aka reads as a command, an option or a path), `name` a skill's,
 *  tool's or type's name (never an option or a path), `path` a repository path (never an option), `option` an id or a
 *  source (never an option). */
export type NameKind = 'agent' | 'name' | 'path' | 'option';

/** A command the CLI runs in main() rather than in commands/ (e.g. `aka agents`): the same `@agentkubeapp/core` call the
 *  command makes, given the caller's client. Its answer is the tool's JSON. Use only when the command cannot run
 *  in-process (adapter.ts says so in the tool's result) or has no option for one of the tool's inputs. */
export type CoreCall<I> = (o: { client: Client; sdk: AgentKubeApp; input: I; /** The address the AI app reaches the site at. */ publicUrl?: string }) => Promise<unknown>;

export interface ToolEntry<I extends Record<string, unknown> = Record<string, unknown>> {
  /** The tool's name, e.g. `whoami`. */
  name: string;
  /** The registry command it runs: its `name` in COMMANDS (commands.ts), e.g. 'whoami', 'show', 'steps set'. */
  command: string;
  scope: Scope;
  hint: Hint;
  /** The tool reaches systems outside AgentKube.app (runs an agent or its tools, a gateway, a website, a model provider,
   *  GitHub, the directory, sends a message or an email, publishes to the Gallery): its openWorldHint. Else false. */
  world?: boolean;
  /** How the AI app should use it, said in its description (describe.ts), for apps that never read the server instructions. */
  guide?: Guide;
  /** The tool's arguments (zod shape). `project` is added by the adapter when `project` is true. */
  input: ZodRawShape;
  /** A project-scoped command: the tool also takes an optional `project` (the CLI's --project). */
  project?: boolean;
  /** The command line for one call (without --json, --yes and --project: the adapter adds them). */
  line: (input: I) => CommandLine;
  /** The command asks y/N first: it is run with --yes, and the tool must be destructive so the chat app asks instead. */
  yes?: boolean;
  /** Only for a command main() runs itself: the core call it makes (see CoreCall). */
  core?: CoreCall<I>;
  /** The core call made instead of the command when `when` says so (`cards`: the app's card may approve, held.ts): for what
   *  only an AI app's card asks for or sends, which the command has no option for. */
  card?: { when: (input: I, cards: boolean) => boolean; call: CoreCall<I> };
  /** The inputs that become words of the command line, by kind: the adapter's name guard checks them first, for every tool. */
  names?: Partial<Record<keyof I & string, NameKind>>;
  /** Checked before anything is sent (after the name guard): each problem is a line of the tool's error, and nothing is called. */
  check?: (input: I) => string[];
  /** Text the command reads from a local file (its --file): option → the file's name (its kind, e.g. agent.md) and text.
   *  The adapter writes it to a private temporary folder for the one call, passes that path, then removes it. */
  files?: (input: I) => Record<string, { name: string; text: string }>;
  /** Further commands the same call runs after the first, in order, each with --json and --yes (so the tool must be
   *  destructive), their text files as `files`. Their JSON comes back as `then` in the tool's answer; a refusal stops there
   *  and comes back as the tool's error (what ran before it stays done). E.g. save_tool's script files. */
  then?: (input: I) => Array<{ line: CommandLine; files?: Record<string, { name: string; text: string }> }>;
  /** The door's own check of approved AI-app actions (check_approvals): runs nothing but the pick-up (adapter.ts). */
  approvals?: boolean;
  /** What it does, instead of the registry entry's `does`: a door-only tool, or one an AI app must be told when to use. */
  does?: string;
  /** The text the chat app reads instead of the answer's JSON (which stays whole in structuredContent), e.g. an agent's
   *  setup, clearly labelled as content written by the organization. */
  text?: (data: unknown, input: I, o: { consoleOpen: boolean; /** the site's address, for a link */ publicUrl?: string }) => string;
  /** Text above the answer's JSON, when there is something to say first (a conversation's team). */
  first?: (data: unknown, input: I, o: { consoleOpen: boolean; publicUrl?: string }) => string | undefined;
  /** Its answer may carry a team's report: the card shows it (team.ts). */
  team?: boolean;
  /** It may take longer than an AI app waits for an answer: what the door answers then (the call itself goes on). */
  slow?: (input: I) => string;
  /** It reads files or whole texts (an agent, skill, tool, conversation): shown up to TEXT_MAX.whole, not as a list. */
  whole?: boolean;
}

/** A tool entry, typed by its input. */
export const tool = <I extends Record<string, unknown>>(e: ToolEntry<I>): ToolEntry => e as unknown as ToolEntry;

/** The guidance a tool's description carries (spec words `account.aiAppTip.<guide>`): use the builder; small edits only;
 *  play the agent and save each turn. A gated tool's Inbox guidance comes from the approval rules (describe.ts). */
export type Guide = 'builder' | 'smallEdits' | 'chat';

/** The MCP annotations of a tool, all stated: read only, destructive and open-world. Only from the entry's `hint` and
 *  `world` (a bare hint: not open-world). */
export function annotationsOf(t: Hint | Pick<ToolEntry, 'hint' | 'world'>): { readOnlyHint: boolean; destructiveHint: boolean; openWorldHint: boolean } {
  const { hint, world } = typeof t === 'string' ? { hint: t, world: false } : t;
  return { readOnlyHint: hint === 'read', destructiveHint: hint === 'destructive', openWorldHint: world === true };
}
