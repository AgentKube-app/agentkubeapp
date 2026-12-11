// The words file (option A): every message a person reads, in one place, read by the console, the SDK and the
// CLI, so a word changes here once.
//
// Each message is one entry: { text, console?, cli?, sdk? }. `text` is the shared default. A surface override holds that
// surface's own current wording where it differs today (each side keeps its words: no visible change). Placeholders are
// written {name} and filled from `vars`. Look one up with words(key, surface, vars?): 'console' reads console, then text;
// 'cli' reads cli, then text; 'sdk' reads sdk, then cli, then text.
//
// The entries sit in four sections, one per area, each between its own marker comments. A constant that already had an
// export name keeps it, as a thin alias into its entry (spec-cloud re-exports the ones that used to live there).

import { INSTALLED_REMOVE_NOTE } from './verified-packages.js';

/** One message: the shared default and each surface's own wording where it differs. */
export interface WordEntry {
  /** The shared default (the console's wording when the surfaces differ). */
  text: string;
  console?: string;
  cli?: string;
  sdk?: string;
  /** One message that each surface says with its own values (the CLI names the item, the console the agent): its overrides
   *  name other {placeholders} than its text, and each caller fills its own. */
  ownVars?: true;
}
/** Where a message is shown. */
export type WordSurface = 'console' | 'cli' | 'sdk';
/** The values a message's {placeholders} are filled from. */
export type WordVars = Readonly<Record<string, string | number>>;

/** The section's entries under one prefix, the prefix taken off, as a record of strings (the old constant's shape). */
type TextsOf<S, P extends string> = { readonly [K in keyof S as K extends `${P}${infer R}` ? R : never]: string };
function textsOf<S extends Record<string, WordEntry>, P extends string>(section: S, prefix: P): TextsOf<S, P> {
  const out: Record<string, string> = {};
  for (const [k, e] of Object.entries(section)) if (k.startsWith(prefix)) out[k.slice(prefix.length)] = e.text;
  return out as TextsOf<S, P>;
}

// ==== section: models-gateway ====
const MODELS_GATEWAY = {
  // Agent runtime (was spec-cloud agent-runtime.ts)
  'runtime.label.agentkubeapp': { text: 'AgentKubeApp' },
  'runtime.label.claude': { text: 'Claude' },
  'runtime.note.agentkubeapp': { text: 'AgentKubeApp’s engine runs every step, with any model' },
  'runtime.note.claude': { text: 'Anthropic’s agent SDK runs each step’s model and tool loop; approvals, hand-offs, guardrails, costs and files stay ours' },
  'runtime.setting': { text: 'Agent runtime' },
  'runtime.source.agent': { text: 'the agent file' },
  'runtime.source.org': { text: 'runtime.yaml' },
  'runtime.source.default': { text: 'the default' },
  'runtime.off': { text: 'The agent runtime choice is turned off for this organization: every agent runs on AgentKubeApp.' },
  'runtime.claudeNeedsKey': { text: 'Claude needs an Anthropic key: add one in Settings › Models and providers first.' },
  'runtime.claudeNotInEngine': { text: 'This engine has no Claude runtime.' },
  'runtime.claudeNeedsModel': { text: 'Claude needs a Claude model: list one under the Anthropic provider in Settings › Models and providers.' },
  'runtime.bad': { text: 'The agent runtime is agentkubeapp or claude.' },
  // Engine builder (was spec-cloud engine-builder.ts)
  'engine.noSuchAgentType': { text: 'no such agent type' },
  'engine.agentTypeOnHold': { text: 'on hold' },
  // Gateway: keys and secrets (was spec-cloud gateway.ts)
  'gateway.secretsNoGateway': { text: 'Secrets & Credentials are checked on your own gateway, and none is connected. Connect your gateway (the AgentKubeApp gateway) in Execution & Gateway, then scan again.' },
  'gateway.secretsUnavailable': { text: 'This engine does not check keys and secrets: it has no gateway support here, or it is older than this console.' },
  'gateway.secretsUnreachable': { text: 'The console could not reach AgentKubeApp. Check your connection and scan again.' },
  'gateway.secretSource.env': { text: 'gateway environment' },
  'gateway.secretSource..env': { text: 'gateway .env' },
  'gateway.updateAuto': { text: 'Update automatically' },
  'gateway.secretsNone': { text: 'No agent, tool, MCP server, provider or channel file names a key yet.' },
  'gateway.secretsNeedsOnline': { text: 'The scan runs on your own gateway, so it needs the gateway online.' },
  // Tools, skills and MCP (was spec-cloud tools.ts)
  'tools.needsName': { text: 'tool needs a name (letters, digits, dashes)' },
  'tools.hasErrors': { text: 'tool file has errors' },
  'tools.noSuchTool': { text: 'no such tool, or it does not parse' },
  'skills.needsName': { text: 'skill needs a name (letters, digits, dashes)' },
  'skills.needsDescription': { text: 'skill needs a one-line description' },
  'mcp.jsonInvalid': { text: '.mcp.json is not valid JSON; fix it in the Repository first' },
  'mcp.serverNeeds': { text: 'A name and a URL or command are needed' },
  'mcp.toolsWord': { text: 'tools' },
  'mcp.reconnected': { text: 'Reconnected to every server in .mcp.json' },
  // Models and providers: the card's states (spec CARD_STATE_WORDS is the CLI's), the role
  // labels (spec MODEL_ROLE_LABELS is the console's), the pickers' "not set", a key's set or missing, Also available.
  'models.state.connected': { text: 'Connected', cli: 'connected' },
  'models.state.checking': { text: 'Checking…', cli: 'checking…' },
  'models.state.unreachable': { text: 'Not reachable', cli: 'not reachable' },
  'models.state.rejected': { text: 'Key rejected', cli: 'key rejected' },
  'models.state.no-key': { text: 'No key', cli: 'no key' },
  'models.role.default': { text: 'Default model', cli: 'Default' },
  'models.role.builder': { text: 'Builder model', cli: 'Builder' },
  'models.role.embedding': { text: 'Embedding model', cli: 'Embedding' },
  'models.notSet': { text: 'not set' },
  'models.keySet': { text: 'set' },
  'models.keyMissing': { text: 'missing' },
  'models.alsoAvailable': { text: 'Also available' },
  // Test connection failed: the console's "Failed · {error}", the CLI's "✗ failed {error}" (the error is drawn apart).
  'models.testFailed': { text: 'Failed', cli: 'failed' },
  // Gateway (rows 7-14, table 2): its state, when it was last seen, none paired, not on the plan, a newer version, the images,
  // the isolation (the CLI prints the server's raw words).
  'gateway.state.online': { text: 'online' },
  'gateway.state.offline': { text: 'offline' },
  'gateway.lastSeen': { text: 'last seen', cli: 'Last seen' },
  'gateway.nonePaired': { text: 'No gateway paired yet', cli: 'No gateway paired yet.' },
  'gateway.notOnPlan': { text: 'not available on this plan', cli: "The gateway isn't available for this account." },
  'gateway.latestAvailable': { text: '{latest} available', cli: 'Gateway {latest} is available.' },
  'gateway.image.standard': { text: 'Standard' },
  'gateway.image.dev': { text: 'Standard + app development' },
  'gateway.image.slim': { text: 'Slim' },
  'gateway.image.custom': { text: 'Your own image' },
  'gateway.isolation.sealed': { text: 'Sealed', cli: 'sealed' },
  'gateway.isolation.weak': { text: 'Weaker isolation: this host does not allow sandboxes', cli: 'weak' },
  // Gateway: Disconnect, Switch image and Update (was spec-cloud gateway.ts's functions; the CLI's fallbacks typed them again)
  'gateway.disconnectQuestion': { text: 'Disconnect {label}? It stops at once; to use it again you pair it with a new code.' },
  'gateway.thisConnector': { text: 'this connector' },
  'gateway.disconnected': { text: 'Disconnected {label}' },
  'gateway.yourGateway': { text: 'your gateway' },
  'gateway.switchText': { text: 'Switches the running gateway to {label}, keeping its data (no new pairing):' },
  'gateway.updateText': { text: 'Gateway {latest} is available: pull its image again and start it, keeping its pairing and data (aka gateway update does both).' },
  'gateway.updateAvailable': { text: 'Update available · {latest}' },
  'gateway.updatedTo': { text: 'Updated to {version}' },
  // The secrets scan (row 19, table 2): the gateway line's titles and summary, a key's second line (was spec-cloud gateway.ts;
  // the CLI typed the titles and the summary again).
  'gateway.secretsTitle.loading': { text: 'Checking your gateway' },
  'gateway.secretsTitle.ok': { text: 'Local gateway connected' },
  'gateway.secretsTitle.no-connector': { text: 'No gateway connected' },
  'gateway.secretsTitle.offline': { text: 'Gateway offline' },
  'gateway.secretsTitle.update': { text: 'Gateway needs an update' },
  'gateway.secretsTitle.timeout': { text: 'Gateway did not answer' },
  'gateway.secretsTitle.unavailable': { text: 'Gateway not available here' },
  'gateway.secretsTitle.failed': { text: 'Scan failed' },
  'gateway.secretsScanning': { text: 'scanning your agent files…' },
  'gateway.secretsFound': { text: 'found {keys} in your agent files' },
  'gateway.secretsAuto': { text: '{n} added automatically by the builder' },
  'gateway.secretNotUsed': { text: 'not used' },
  'gateway.secretNotSet': { text: 'not set on your gateway' },
  // Verified packages (row 15): Remove's question, read from spec's INSTALLED_REMOVE_NOTE (the console capitalises the note,
  // the CLI does not).
  'packages.removeQuestion': { text: `Remove {what}? ${INSTALLED_REMOVE_NOTE.charAt(0).toUpperCase()}${INSTALLED_REMOVE_NOTE.slice(1)}.`, cli: `Remove {what}? ${INSTALLED_REMOVE_NOTE}.` },
  // Time ago (row 9): the words both sides share, then each side's own last step (the console's seconds before a date, the
  // CLI's days).
  'time.never': { text: 'never', cli: '–' },
  'time.justNow': { text: 'just now' },
  'time.minAgo': { text: '{n} min ago' },
  'time.hoursAgo': { text: '{n} h ago' },
  'time.otherAgo': { text: '{n} s ago', cli: '{n} days ago' },
  // Settings › Engine and gateway: the Connection row's value, a gateway's heartbeat tag, its version tag when it is current
  'gateway.connection.connected': { text: 'connected · heartbeat {ago}' },
  'gateway.connection.nonePaired': { text: 'no gateway paired yet' },
  'gateway.connection.online': { text: 'online · {ago}' },
  'gateway.connection.heartbeat': { text: 'heartbeat {ago}' },
  'gateway.versionUpToDate': { text: '{version} · up to date' },
  // Secret missing (row 87): how to add it (the console's guide title; the CLI's one line names the key and the two places)
  'gateway.secretAddHow': { text: 'Add the value on your gateway', cli: 'Add a value on your gateway (AgentKubeApp never sees it): a line {name}=… in /data/.env on its volume, or -e {name}=… when it starts. Then run aka gateway secrets again.', ownVars: true },
  'gateway.secretStays': { text: 'The value stays on your gateway: AgentKubeApp never asks for it and never sees it.' },
  'gateway.secretSetEither': { text: 'Set it in either place, then Scan again.' },
  // A model left at the default (row 34): the console's "default · {model}", the CLI's "default ({model})"
  'models.leftAtDefault': { text: 'default · {model}', cli: 'default ({model})' },
  // Tools, skills and MCP (rows 17-18, table 2): the empty lists (each side's line goes on after them), a tool test's failure.
  'tools.none': { text: 'No tools yet.' },
  'skills.none': { text: 'No skills yet.' },
  'mcp.none': { text: 'No servers yet.', cli: 'No MCP servers yet.' },
  'tools.testFailed': { text: 'failed' },
  // Engine (row 20): the line under the orchestration rows (spec-cloud orchestrationCostText, the SDK's orchestrationCostLine).
  'engine.orchestrationCost': { text: 'Cost scales with workers: {n} workers on your default model use about {n} times the tokens of one turn. Set the limits in runtime.yaml.' },
  // Health (spec SERVICE_STATE_LABEL: the console's Services panel and `aka status`).
  'health.service.active': { text: 'Active' },
  'health.service.unavailable': { text: 'Unavailable' },
  'health.service.setup': { text: 'Not set up' },
  // Version (spec updateText: `aka status` and the console's Update rows, which typed them again). "{latest} available" is
  // gateway.latestAvailable's (one entry for both).
  'health.noVersion': { text: 'this runtime does not report a version' },
  'health.upToDate': { text: 'up to date · {version}' },
} satisfies Record<string, WordEntry>;

export const AGENT_RUNTIME_LABEL = textsOf(MODELS_GATEWAY, 'runtime.label.');
export const AGENT_RUNTIME_NOTE = textsOf(MODELS_GATEWAY, 'runtime.note.');
export const AGENT_RUNTIME_SETTING = MODELS_GATEWAY['runtime.setting'].text;
export const AGENT_RUNTIME_SOURCE_WORDS = textsOf(MODELS_GATEWAY, 'runtime.source.');
export const AGENT_RUNTIME_OFF = MODELS_GATEWAY['runtime.off'].text;
export const CLAUDE_NEEDS_KEY = MODELS_GATEWAY['runtime.claudeNeedsKey'].text;
export const CLAUDE_NOT_IN_ENGINE = MODELS_GATEWAY['runtime.claudeNotInEngine'].text;
export const CLAUDE_NEEDS_MODEL = MODELS_GATEWAY['runtime.claudeNeedsModel'].text;
export const AGENT_RUNTIME_BAD = MODELS_GATEWAY['runtime.bad'].text;
export const NO_SUCH_AGENT_TYPE = MODELS_GATEWAY['engine.noSuchAgentType'].text;
export const AGENT_TYPE_ON_HOLD = MODELS_GATEWAY['engine.agentTypeOnHold'].text;
export const SECRETS_NO_GATEWAY = MODELS_GATEWAY['gateway.secretsNoGateway'].text;
export const SECRETS_UNAVAILABLE = MODELS_GATEWAY['gateway.secretsUnavailable'].text;
export const SECRETS_UNREACHABLE = MODELS_GATEWAY['gateway.secretsUnreachable'].text;
export const SECRET_SOURCE_LABEL: Record<string, string> = { ...textsOf(MODELS_GATEWAY, 'gateway.secretSource.') };
export const GATEWAY_UPDATE_AUTO = MODELS_GATEWAY['gateway.updateAuto'].text;
export const SECRETS_NONE = MODELS_GATEWAY['gateway.secretsNone'].text;
export const SECRETS_NEEDS_ONLINE = MODELS_GATEWAY['gateway.secretsNeedsOnline'].text;
export const TOOL_NEEDS_NAME = MODELS_GATEWAY['tools.needsName'].text;
export const TOOL_HAS_ERRORS = MODELS_GATEWAY['tools.hasErrors'].text;
export const NO_SUCH_TOOL = MODELS_GATEWAY['tools.noSuchTool'].text;
export const SKILL_NEEDS_NAME = MODELS_GATEWAY['skills.needsName'].text;
export const SKILL_NEEDS_DESCRIPTION = MODELS_GATEWAY['skills.needsDescription'].text;
export const MCP_JSON_INVALID = MODELS_GATEWAY['mcp.jsonInvalid'].text;
export const MCP_SERVER_NEEDS = MODELS_GATEWAY['mcp.serverNeeds'].text;
export const MCP_TOOLS_WORD = MODELS_GATEWAY['mcp.toolsWord'].text;
export const MCP_RECONNECTED = MODELS_GATEWAY['mcp.reconnected'].text;
// ==== end: models-gateway ====

// ==== section: agents-chat-files ====
const AGENTS_CHAT_FILES = {
  // Agents and their configuration (was spec-cloud agents.ts, agent-config.ts)
  'agents.keepMemoryLabel': { text: "Keep this agent's memory" },
  'agents.stepsSaveMessage': { text: 'Edited steps in the builder' },
  'agents.atLeastOneStep': { text: 'An agent needs at least one step.' },
  'agents.fileDoesNotParse': { text: 'This file does not parse. Fix it in the Project repository.' },
  'agents.fileHasNoSteps': { text: 'This file has no steps. Add one ("# Step 1: …") in the Project repository.' },
  // Builder proposals (was spec-cloud proposals.ts)
  'proposals.superseded': { text: 'A newer change to this file was applied' },
  // Conversations (was spec-cloud conversations.ts)
  'conversations.source.slack': { text: 'Slack' },
  'conversations.source.teams': { text: 'Teams' },
  'conversations.source.whatsapp': { text: 'WhatsApp' },
  'conversations.source.sms': { text: 'SMS' },
  'conversations.source.voice': { text: 'Voice' },
  'conversations.source.email': { text: 'Email' },
  'conversations.source.extension': { text: 'Extension' },
  'conversations.source.members': { text: 'Members' },
  'conversations.source.public': { text: 'Public' },
  'conversations.source.scheduled': { text: 'Scheduled' },
  'conversations.source.try': { text: 'Try' },
  'conversations.source.test': { text: 'Test suite' },
  'conversations.status.open': { text: 'open' },
  'conversations.status.waiting': { text: 'waiting on team' },
  'conversations.status.finished': { text: 'finished' },
  'conversations.status.failed': { text: 'failed check' },
  'conversations.channel.slack': { text: 'Slack' },
  'conversations.channel.teams': { text: 'Teams' },
  'conversations.channel.whatsapp': { text: 'WhatsApp' },
  'conversations.channel.sms': { text: 'SMS' },
  'conversations.channel.voice': { text: 'Voice' },
  'conversations.channel.email': { text: 'Email' },
  'conversations.channel.extension': { text: 'Extension' },
  'conversations.channel.cli': { text: 'CLI' },
  'conversations.channel.api': { text: 'API' },
  'conversations.keepTrying': { text: 'Keep trying the agent…' },
  'conversations.askFollowUp': { text: 'Ask about this conversation…' },
  'conversations.followUpHint': { text: 'Ask about what happened here, or start a new conversation for new work.', cli: 'Ask about what happened here, or /new to start a new conversation for new work.' },
  'conversations.newConversation': { text: 'Start new conversation' },
  'conversations.deleteQuestion': { text: 'Delete this conversation? Its messages and its files that are not saved to the repository are removed. This cannot be undone.' },
  'conversations.deleteInInbox': { text: 'A team has this conversation in the Inbox. Close the Inbox item first, then delete it.' },
  'conversations.deleted': { text: 'Deleted the conversation.' },
  'conversations.messageAgent': { text: 'Message the agent…' },
  'conversations.messageTeam': { text: 'Message the team as the customer…' },
  'conversations.ended.waiting_human': { text: 'Waiting for a person · what you type now goes to the team’s Inbox, and their replies show up here.' },
  'conversations.ended.ended': { text: 'The agent closed the conversation.' },
  'conversations.ended.resolved': { text: 'The agent finished.' },
  // The hand-off's waits (was spec-cloud wait.ts)
  'wait.message.first': { text: "Thanks for waiting. I'm still getting someone to help you." },
  'wait.message.second': { text: 'Someone from {team} will reach out to you as soon as possible.' },
  'wait.message.contact': { text: 'Could you leave an email or phone number so they can reach you?' },
  // Conversation files (was spec-cloud conversation-files.ts)
  'files.everyFileSaved': { text: 'Every file is saved', cli: 'nothing to delete.' },
  // Schedules (was spec-cloud schedules.ts)
  'schedules.none': { text: 'No schedules. Ask the builder to add one.' },
  'schedules.openConversation': { text: 'Open conversation' },
  'schedules.catchUpTitle': { text: 'Catch-up run' },
  // Conversations list and view (W2: console work1/Conversations.tsx, chat/Chat.tsx; CLI commands/conversations.ts)
  'conversations.date.30': { text: 'last 30 days' },
  'conversations.date.7': { text: 'last 7 days' },
  'conversations.date.1': { text: 'today' },
  'conversations.date.all': { text: 'all time' },
  'conversations.noneMatch': { text: 'No conversations match', cli: 'No conversations match.' },
  'conversations.noneMatchHint': { text: 'Clear a filter, or widen the date range.' },
  'conversations.noMessagesYet': { text: 'No messages yet' },
  'conversations.decision.approved': { text: 'approved' },
  'conversations.decision.changes': { text: 'asked for changes' },
  // A person on the team with no name: the conversation view's (console and `aka conversation <id>`), and the chat's
  // (the console's "Team"; `aka agent <name> chat`'s "A person").
  'conversations.personNoName': { text: 'Team' },
  'chat.personNoName': { text: 'Team', cli: 'A person' },
  // The chat (W2: console chat/Chat.tsx, chat/Panel.tsx, legacy state/events.ts, blocks, chrome; CLI cli.ts printer, chat/)
  'chat.waitingForPerson': { text: 'Waiting for a person · {detail}', cli: 'Waiting for a person{detail}. Their reply will appear here.' },
  'chat.handedBack': { text: 'handed back to the agent · step {step}' },
  'chat.hasConversationAgain': { text: '{agent} has the conversation again.' },
  'chat.stopped': { text: 'stopped by you', cli: '[stopped]' },
  'chat.usesPackages': { text: 'uses {packages}', cli: '(installs {packages})' },
  'chat.modeHint.auto': { text: 'Tools run as the steps say' },
  'chat.modeHint.manual': { text: 'Ask before any tool runs', cli: 'approve each tool' },
  'chat.modeHint.plan': { text: 'Show the plan first, then run it', cli: 'approve the plan' },
  'chat.testModeOn': { text: 'tagged Try · not counted or remembered', cli: "test conversations aren't counted" },
  'chat.costLabel': { text: 'Cost and model calls', cli: 'Cost so far' },
  'chat.costNone': { text: 'Starts with the first message', cli: 'no model calls yet' },
  'chat.clearFiles': { text: 'The agent stops seeing the files. They stay in Files and the chat.', cli: 'Cleared the files from what the agent sees (they stay in the conversation).' },
  // The builder (W2: console legacy/blocks/Playback.tsx; CLI cli.ts build chat and Apply all)
  'build.planHeading': { text: 'Here is the flow', cli: "Here's what I'll build:" },
  'build.guardrailRequired': { text: 'required', cli: '(required, always kept)' },
  'build.notCreated': { text: 'Not created: {items}' },
  // Conversation files (W2: console chat/Panel.tsx, work1/ConversationView.tsx; CLI commands/conversation-files.ts)
  'files.none': { text: 'No files in this conversation', cli: 'No files in this conversation.' },
  'files.storage.saved': { text: 'In your repository', cli: 'saved to' },
  'files.storage.unsaved': { text: 'On your gateway', cli: 'not saved' },
  'files.saveToRepository': { text: 'Save to repository' },
  // …and once saved (row 23): the console's card says where, the CLI names the file too
  'files.savedTo': { text: 'Saved to {path}', cli: 'Saved {name} to {path}', ownVars: true },
  // A tool ran / failed (row 29): the console's "ran {skill}" and "ran {skill} · failed: {error}", the CLI's "⚙ {skill} ✓" and
  // "⚙ {skill} ✗ failed {error}" (the symbols and the error are drawn apart)
  'chat.toolRan': { text: 'ran {skill}', cli: '{skill}' },
  'chat.toolFailed': { text: 'failed' },
  // Repository files and requirements (W2: console files/Repository.tsx, files/Requirements.tsx; CLI commands/files.ts,
  // commands/requirements.ts; SDK api-requirements.ts)
  'repository.nothingHere': { text: 'Nothing here yet.' },
  'repository.nothingToSave': { text: 'Nothing to save: the text is the same as {path}.' },
  'requirements.saveMessage': { text: 'Requirements edited' },
  // The forms that own a repository file, by path ("This file is managed as a form. Open in <label> →"; was spec-cloud
  // repository-files.ts REPOSITORY_FORMS, which reads them here)
  'repository.form..mcp.json': { text: 'MCP' },
  'repository.form.providers.yaml': { text: 'Settings › Models and providers' },
  'repository.form.teams.yaml': { text: 'Team › Hand-off teams' },
} satisfies Record<string, WordEntry>;

export const KEEP_MEMORY_LABEL = AGENTS_CHAT_FILES['agents.keepMemoryLabel'].text;
export const STEPS_SAVE_MESSAGE = AGENTS_CHAT_FILES['agents.stepsSaveMessage'].text;
export const AT_LEAST_ONE_STEP = AGENTS_CHAT_FILES['agents.atLeastOneStep'].text;
export const AGENT_FILE_DOES_NOT_PARSE = AGENTS_CHAT_FILES['agents.fileDoesNotParse'].text;
export const AGENT_FILE_HAS_NO_STEPS = AGENTS_CHAT_FILES['agents.fileHasNoSteps'].text;
export const SUPERSEDED = AGENTS_CHAT_FILES['proposals.superseded'].text;
export const CONVERSATION_SOURCE_LABELS = textsOf(AGENTS_CHAT_FILES, 'conversations.source.');
export const CONVERSATION_STATUS_LABELS = textsOf(AGENTS_CHAT_FILES, 'conversations.status.');
export const CONVERSATION_CHANNEL_LABELS: Readonly<Record<string, string>> = textsOf(AGENTS_CHAT_FILES, 'conversations.channel.');
export const KEEP_TRYING = AGENTS_CHAT_FILES['conversations.keepTrying'].text;
export const ASK_FOLLOW_UP = AGENTS_CHAT_FILES['conversations.askFollowUp'].text;
export const FOLLOW_UP_HINT = AGENTS_CHAT_FILES['conversations.followUpHint'].text;
export const NEW_CONVERSATION_LABEL = AGENTS_CHAT_FILES['conversations.newConversation'].text;
export const DELETE_CONVERSATION_QUESTION = AGENTS_CHAT_FILES['conversations.deleteQuestion'].text;
export const DELETE_CONVERSATION_IN_INBOX = AGENTS_CHAT_FILES['conversations.deleteInInbox'].text;
export const DELETED_CONVERSATION = AGENTS_CHAT_FILES['conversations.deleted'].text;
export const MESSAGE_AGENT = AGENTS_CHAT_FILES['conversations.messageAgent'].text;
export const MESSAGE_TEAM = AGENTS_CHAT_FILES['conversations.messageTeam'].text;
export const ENDED_TEXT: Readonly<Record<string, string>> = textsOf(AGENTS_CHAT_FILES, 'conversations.ended.');
export const DEFAULT_WAIT_MESSAGES = textsOf(AGENTS_CHAT_FILES, 'wait.message.');
export const EVERY_FILE_SAVED = AGENTS_CHAT_FILES['files.everyFileSaved'].text;
export const NO_SCHEDULES = AGENTS_CHAT_FILES['schedules.none'].text;
export const OPEN_CONVERSATION = AGENTS_CHAT_FILES['schedules.openConversation'].text;
export const CATCH_UP_TITLE = AGENTS_CHAT_FILES['schedules.catchUpTitle'].text;
/** The Conversations Date filter's words, by the server's `date` value ('30', '7', '1', 'all'). */
export const CONVERSATION_DATE_WORDS: Readonly<Record<string, string>> = textsOf(AGENTS_CHAT_FILES, 'conversations.date.');
/** The repository forms' labels, by the file's path (spec-cloud REPOSITORY_FORMS). */
export const REPOSITORY_FORM_LABELS = textsOf(AGENTS_CHAT_FILES, 'repository.form.');
// ==== end: agents-chat-files ====

// ==== section: inbox-policy-tests-knowledge ====
// Two entries that also answer to their CLI wording's old key (one entry, two keys).
const INBOX_HANDED_BACK = { text: 'Handed back to {agent} at step {step}', cli: 'Handed back {id} to {agent} at step {step}{stepName}.', ownVars: true } as const satisfies WordEntry;
const KNOWLEDGE_INDEXING = { text: 'Indexing {name}', cli: 'Re-indexing {name}{job}.', ownVars: true } as const satisfies WordEntry;
const INBOX_POLICY_TESTS_KNOWLEDGE = {
  // Inbox (was spec-cloud roles.ts)
  'inbox.rule': { text: 'Inbox: pick up, reply and decide follow membership of the hand-off team (teams.yaml), whatever the role.' },
  // Roles policy (was spec-cloud policy.ts)
  'policy.status.ok': { text: 'signed · verified' },
  'policy.status.default': { text: 'signed default (from the image)' },
  'policy.status.tampered': { text: 'changed · not signed by AgentKubeApp' },
  'policy.source.repo': { text: 'your org repository' },
  'policy.source.image': { text: 'the runtime image' },
  'policy.source.licence': { text: 'the licence' },
  // Memory (was spec-cloud memory.ts)
  'memory.nothingWaiting': { text: 'Nothing waiting. Agents propose what to remember during conversations; you accept or dismiss it here.' },
  'memory.wants': { text: 'Wants to remember' },
  // Knowledge (was spec-cloud knowledge.ts)
  'knowledge.uploadSkipped': { text: 'the API does not read this file type ({types})' },
  'knowledge.check.embeddings': { text: 'Embedding model reachable' },
  'knowledge.check.index': { text: 'Index reachable' },
  'knowledge.check.write-find': { text: 'Test passage written and found' },
  'knowledge.check.memory': { text: 'Memory written, read and deleted' },
  // Inbox: the filters, an item's state and type (the CLI prints the raw values), the empty lines (W3)
  'inbox.filter.all': { text: 'All' },
  'inbox.filter.forme': { text: 'For me' },
  'inbox.filter.team': { text: 'Team' },
  'inbox.filter.done': { text: 'Done' },
  'inbox.state.todo': { text: 'To do', cli: 'todo' },
  'inbox.state.in_progress': { text: 'In progress', cli: 'in_progress' },
  'inbox.state.done': { text: 'Done', cli: 'done' },
  'inbox.type.approval': { text: 'Approval', cli: 'approval' },
  'inbox.type.handoff': { text: 'Hand-off', cli: 'handoff' },
  'inbox.type.schedule': { text: 'Scheduled', cli: 'schedule' },
  'inbox.nothingWaiting': { text: 'Nothing waiting', cli: 'Nothing waiting.' },
  'inbox.noResults': { text: 'No results for “{q}”' },
  'inbox.noResultsHint': { text: 'Try another word, or clear the search.' },
  'inbox.noItems': { text: 'No items' },
  'inbox.noFilterItems': { text: 'No {filter} items' },
  'inbox.noLongerKept': { text: 'The conversation is no longer kept.' },
  'inbox.privateNote': { text: 'Private note to {agent}: {note}' },
  // Inbox: who holds an item (was spec inbox-words.ts) and the actions' words. Where the CLI names the item ({id}) and the
  // console names the agent, it is still one entry: the CLI's override with its own values (ownVars).
  'inbox.tookOver': { text: '{name} took this over' },
  'inbox.handling': { text: '{name} is handling this' },
  'inbox.pickedUpBy': { text: 'Picked up by {name}' },
  'inbox.approvalWait': { text: 'Waiting for approval in the Inbox…' },
  'inbox.approvalQueued': { text: 'Your message was added; it goes on after the decision in the Inbox.' },
  'inbox.takeOver': { text: 'Take over', cli: 'Take it' },
  'inbox.pickedUp': { text: 'Picked up', cli: 'Picked {id}.', ownVars: true },
  'inbox.approved': { text: 'Approved · {agent} carries on', cli: 'Approved {id}.', ownVars: true },
  'inbox.changesRequested': { text: 'Changes requested · back to {agent}', cli: 'Requested changes on {id}.', ownVars: true },
  'inbox.handedBack': INBOX_HANDED_BACK,
  // the old key of the CLI's wording, kept as an alias of the one entry
  'inbox.handedBackId': INBOX_HANDED_BACK,
  'inbox.closed': { text: 'Conversation closed', cli: 'Closed {id}.', ownVars: true },
  // Roles policy: Sync now, Import, the pending grant changes and the scheduled changes
  'policy.synced': { text: 'Synced: the latest signed policy is in force' },
  'policy.offline': { text: 'Offline: the latest signed policy could not be fetched. Import it instead.' },
  'policy.imported': { text: 'Imported {file}' },
  'policy.approved': { text: 'Approved: {file} applied' },
  'policy.rejected': { text: 'Rejected: {file} restored' },
  'policy.noPending': { text: 'No pending grant changes', console: 'none' },
  'policy.allThroughAka': { text: 'every grant change went through AgentKubeApp' },
  'policy.pendingNote': { text: 'changed in the repository, outside AgentKubeApp · not applied until an Owner approves', cli: 'Changed in the repository, outside AgentKubeApp · not applied until an Owner approves' },
  'policy.noScheduled': { text: 'No scheduled changes.' },
  'policy.cancelQuestion': { text: 'Cancel the scheduled change {id}?' },
  'policy.cancelled': { text: 'Cancelled {id}' },
  // Schedules: a schedule's next and last run (the card's line)
  'schedules.next': { text: 'next {when}' },
  'schedules.noNext': { text: 'none' },
  'schedules.last': { text: 'last {when} {status}' },
  // Tests
  'tests.notOn': { text: 'Tests are not part of your plan yet', cli: 'Tests are not turned on for this workspace.' },
  'tests.passed': { text: 'passed' },
  'tests.failed': { text: '{n} failed' },
  'tests.neverRun': { text: 'Not run · history →', cli: 'never run' },
  'tests.notRun': { text: 'Not run' },
  'tests.runningOf': { text: 'Running {done} of {total}…', cli: 'Running {case} on {agent}…', ownVars: true },
  'tests.noCases': { text: 'No test cases yet' },
  'tests.noFile': { text: 'There is no tests/{name}.yaml in your Git yet.' },
  'tests.noRuns': { text: 'No runs yet.' },
  'tests.runTitle': { text: 'Test suite · {case} · run {run}' },
  'tests.checkFailed': { text: 'A check failed · waiting for you' },
  'tests.everyCheckPassed': { text: 'Every check passed.' },
  // Monitor: section titles and the per-agent table's heads
  'monitor.conversationsPerDay': { text: 'Conversations per day' },
  'monitor.costByActivity': { text: 'Model cost by activity' },
  'monitor.costBySource': { text: 'Cost by source' },
  'monitor.perAgent': { text: 'Cost per agent', cli: 'Per agent' },
  'monitor.byModel': { text: 'By model' },
  'monitor.environments': { text: 'Environments' },
  'monitor.testRunsAdd': { text: 'Test suite runs add {cost}.' },
  'monitor.col.agent': { text: 'Agent' },
  'monitor.col.conversations': { text: 'Conversations' },
  'monitor.col.calls': { text: 'Calls' },
  'monitor.col.cache': { text: 'Cache' },
  'monitor.col.cost': { text: 'Cost' },
  'monitor.col.saved': { text: 'Saved' },
  'monitor.col.perConversation': { text: '$/conversation' },
  // Memory
  'memory.factsTitle': { text: 'Approved', cli: 'Facts' },
  'memory.pendingTitle': { text: 'Pending' },
  'memory.proposalsWaiting': { text: '{proposals} waiting' },
  'memory.pendingProposals': { text: 'Pending proposals' },
  'memory.noFiles': { text: '{agent} has no memory files yet.', cli: 'none yet', ownVars: true },
  'memory.nothingProposed': { text: 'Nothing proposed. Memories are proposed from real conversations (Test mode off).' },
  'memory.accepted': { text: '✓ accepted' },
  'memory.dismissed': { text: 'dismissed' },
  'memory.remembered': { text: 'Remembered · written to the memory folder', cli: 'Remembered. {agent} will use it from the next conversation.', ownVars: true },
  'memory.dismissedId': { text: 'Dismissed {id}.' },
  'memory.nothingWaitingShort': { text: 'Nothing waiting.' },
  // Knowledge
  'knowledge.noSources': { text: 'No sources yet. Add a website or a folder, or upload documents.', cli: 'No knowledge sources yet.' },
  'knowledge.noPassage': { text: 'No passage answers this yet.', cli: 'No passages found.' },
  'knowledge.noAgentPassages': { text: 'No passages found in this agent’s sources.' },
  'knowledge.fix': { text: 'Fix: {fix}' },
  'knowledge.failed': { text: 'failed' },
  'knowledge.stale': { text: 'needs re-index' },
  'knowledge.indexingFailed': { text: 'indexing failed' },
  'knowledge.indexingName': KNOWLEDGE_INDEXING,
  // the old key of the CLI's wording, kept as an alias of the one entry
  'knowledge.reindexing': KNOWLEDGE_INDEXING,
  'knowledge.removeQuestion': { text: 'Remove {name} from knowledge.yaml?' },
  'knowledge.removed': { text: 'Removed {name} from knowledge.yaml' },
  'knowledge.indexStarted': { text: 'Indexing started' },
  'knowledge.noSourcesToIndex': { text: 'No sources to index' },
} satisfies Record<string, WordEntry>;

export const INBOX_RULE = INBOX_POLICY_TESTS_KNOWLEDGE['inbox.rule'].text;
export const POLICY_STATUS_LABELS = textsOf(INBOX_POLICY_TESTS_KNOWLEDGE, 'policy.status.');
export const POLICY_SOURCE_LABELS = textsOf(INBOX_POLICY_TESTS_KNOWLEDGE, 'policy.source.');
export const MEMORY_NOTHING_WAITING = INBOX_POLICY_TESTS_KNOWLEDGE['memory.nothingWaiting'].text;
export const MEMORY_WANTS = INBOX_POLICY_TESTS_KNOWLEDGE['memory.wants'].text;
export const KNOWLEDGE_CHECK_LABEL = textsOf(INBOX_POLICY_TESTS_KNOWLEDGE, 'knowledge.check.');
/** Monitor's per-agent table heads, in order (the console's columns and `aka monitor`'s). */
export const MONITOR_AGENT_COLUMNS: readonly string[] = Object.values(textsOf(INBOX_POLICY_TESTS_KNOWLEDGE, 'monitor.col.'));
// ==== end: inbox-policy-tests-knowledge ====

// ==== section: account-keys-teams-gallery ====
const ACCOUNT_KEYS_TEAMS_GALLERY = {
  // The organization's and a project's repository (was spec-cloud repository.ts)
  'repo.orgUnconfigured': { text: 'GitHub is not set up on this deployment. Your agent files are kept in your hosted workspace.' },
  'repo.orgNotConnected': { text: 'GitHub not connected' },
  'repo.orgNotConnectedNote': { text: 'Connect GitHub to keep your agent files in your own repository.' },
  'repo.orgConnected': { text: 'Connected to GitHub' },
  'repo.orgConnectedNote': { text: "Your agent files are saved to your organization's repository." },
  'repo.connectGitHub': { text: 'Connect GitHub' },
  'repo.ownerOnly': { text: "Only your organization's Owner can connect GitHub" },
  'repo.storedInOrg': { text: 'Stored in the organization repository' },
  'repo.orgFirst': { text: 'Connect GitHub for the organization first (Settings › Repository); then this project can keep its own repository.' },
  'repo.connectedGitHub': { text: 'Connected to GitHub' },
  'repo.inOwnRepo': { text: 'In its own repository' },
  'repo.ownNote': { text: "This project's files are saved to its own repository." },
  'repo.connectProjectGitHub': { text: 'Connect GitHub for this project' },
  'repo.connectProjectRepo': { text: 'Connect a repository for this project' },
  'repo.connectGitHubNote': { text: 'Connect GitHub for this project to keep its files in its own repository.' },
  'repo.connectRepoNote': { text: "Connect a repository to keep this project's files apart from the organization's." },
  'repo.disconnect': { text: 'Disconnect' },
  'repo.disconnectTitle': { text: 'Move the files back into the organization repository' },
  // The picker (Connect GitHub for this project › choose).
  'repo.noGitHubRepos': { text: 'The GitHub App reaches no repository yet. Add one to the installation on GitHub, then try again.' },
  'repo.noFolders': { text: 'No folder is available for projects.' },
  'repo.connectAndMove': { text: 'Connect and move the files' },
  'repo.moveNote': { text: "The project's agents, skills, tools, knowledge, tests and files move into the repository in one commit; the organization repository keeps a pointer." },
  // Connect GitHub for this project where the deployment has no GitHub (the first words of the organization's line).
  'repo.noGitHub': { text: 'GitHub is not set up on this deployment.' },
  'repoMove.plan': { text: 'planning' },
  'repoMove.copy': { text: 'copying the files' },
  'repoMove.verify': { text: 'checking the copy' },
  'repoMove.point': { text: 'recording the repository' },
  'repoMove.remove': { text: 'removing the old copy' },
  'repoMove.done': { text: 'done' },
  // Sign-in and whoami. The console's profile and the CLI's status line say the same; the CLI's other two
  // lines are its own.
  'account.notSignedIn': { text: 'not signed in' },
  'account.logoutNotSignedIn': { text: 'Not signed in.' },
  'account.signedOutRun': { text: "You're signed out. Run {login}" },
  // Members (rows 88-89, and the words both sides type)
  'members.none': { text: 'No members yet.' },
  'members.removeQuestion': { text: 'Remove {who} from the organization?' },
  'members.withdrawQuestion': { text: 'Withdraw the invitation for {who}?' },
  'members.removed': { text: 'Removed {who}' },
  'members.withdrew': { text: 'Withdrew {who}' },
  'members.rolesSaved': { text: 'Saved the roles of {who}' },
  'members.invitedAs': { text: 'Invited {email} as {role}' },
  'members.invitationEmailed': { text: 'invitation emailed' },
  'members.noEmailSent': { text: 'no email sent (email is not set up): tell them to sign in' },
  'members.inviteStatus': { text: 'waiting for first sign-in', cli: 'invited' },
  // Roles a person has through a group (row 91): the console's title, the CLI's field
  'members.throughGroups': { text: 'Also from groups', cli: 'Through groups' },
  // Groups (rows 92-93)
  'groups.none': { text: 'No groups yet.' },
  'groups.noRoles': { text: 'No default role', cli: 'no roles' },
  'groups.rolesColumn': { text: 'Default roles', cli: 'ROLES' },
  'groups.deleteQuestion': { text: 'Delete the group {name}? Its members lose the roles it gives.' },
  'groups.created': { text: 'Created {name}' },
  'groups.saved': { text: 'Saved {name}' },
  'groups.deleted': { text: 'Deleted {name}' },
  // The roles' design labels (was spec-cloud roles-base.ts ROLE_LABELS, which reads them here under the same name)
  'role.label.owner': { text: 'Owner' },
  'role.label.admin': { text: 'Admin' },
  'role.label.project-manager': { text: 'Project manager' },
  'role.label.stakeholder': { text: 'Stakeholder' },
  'role.label.business-analyst': { text: 'Business analyst' },
  'role.label.builder': { text: 'Builder' },
  'role.label.developer': { text: 'Developer' },
  'role.label.qa': { text: 'QA' },
  'role.label.release-manager': { text: 'Release manager' },
  'role.label.infrastructure': { text: 'Infrastructure' },
  'role.label.security': { text: 'Security' },
  'role.label.billing': { text: 'Billing' },
  'role.label.viewer': { text: 'Viewer' },
  // The permissions legend (row 94)
  'roles.legend': { text: 'R read · W write (create, edit, approve) · D delete', cli: 'r read, w write, d delete' },
  // Single sign-on (rows 75-78, and the words both sides type). The provider names are spec's SSO_PROVIDER_NAMES.
  'sso.notSetUp': { text: 'No single sign-on yet. People sign in with AgentKubeApp.', cli: 'Single sign-on is not set up.' },
  'sso.provider.entra': { text: 'Microsoft Entra ID' },
  'sso.provider.oidc': { text: 'OpenID Connect' },
  'sso.provider.okta': { text: 'Okta' },
  'sso.provider.google': { text: 'Google Workspace' },
  'sso.field.tenant': { text: 'Directory (tenant) ID', cli: 'Tenant' },
  'sso.field.issuer': { text: 'Issuer URL', cli: 'Issuer' },
  'sso.field.clientId': { text: 'Application (client) ID', cli: 'Client id' },
  'sso.field.clientSecret': { text: 'Client secret' },
  'sso.field.domains': { text: 'Allowed email domains', cli: 'Domains' },
  'sso.field.newPeople': { text: 'New people' },
  'sso.field.groupsClaim': { text: 'Groups claim' },
  'sso.field.signinLink': { text: 'Sign-in link' },
  'sso.requireNote': { text: 'Members sign in only this way. Owners keep their other sign-in as a backup way in.', cli: 'yes: members sign in only this way (Owners keep their other sign-in)' },
  'sso.secretReplaced': { text: 'client secret replaced' },
  'sso.saved': { text: 'Single sign-on saved{replaced}. Open it again to test the connection.', cli: 'Single sign-on saved{replaced}.' },
  'sso.works': { text: 'Single sign-on works.' },
  'sso.notReady': { text: 'Single sign-on is not ready; see the checks above.' },
  'sso.removeQuestion': { text: 'Turn single sign-on off? Its settings and client secret are removed; people sign in the other ways again.' },
  'sso.off': { text: 'Single sign-on is off.' },
  'sso.groupAdded': { text: '{group} may now give teams their members.' },
  'sso.groupRemoved': { text: '{group} is off the list; teams naming it stop syncing.' },
  'sso.noSyncGroups': { text: 'No syncable directory groups.' },
  'sso.membersFromHint': { text: 'teams.yaml: members_from: <one of these>' },
  // New people (row 79): the console's checkbox, the CLI's field with the role they join as
  'sso.newPeopleJoin': { text: 'join on their first sign-in (else only invited members)', cli: 'join as {role} unless a claim mapping gives roles', ownVars: true },
  // The group search with no match (row 80): the console's ({query} is ' "x"' or nothing), the CLI's names the directory
  'sso.noGroupsMatch': { text: 'No security groups match{query}.', cli: 'No {directory} security groups match "{text}".', ownVars: true },
  'sso.trustedRemoveQuestion': { text: "Stop trusting {app}? Its users' sign-in tokens no longer open the embedded builder (builder tokens already made end within 15 minutes)." },
  // Hand-off teams (row 95; was spec-cloud teams.ts, and the card's words both sides type)
  'teams.needsId': { text: 'The team needs an id (letters, digits, dashes)' },
  'teams.exists': { text: 'A team named {id} already exists' },
  'teams.emailNeedsAddress': { text: 'Email delivery needs a team email address' },
  'teams.directory': { text: 'Team {id} takes its members from the directory group {ref}; change the group in the directory, then run aka teams sync' },
  'teams.saved': { text: 'Saved team {name}' },
  'teams.removed': { text: 'Removed team {name}' },
  'teams.removeQuestion': { text: 'Remove the team {name}? Agents that hand off to it will land in the unassigned queue.', cli: 'Remove the team {name}?' },
  'teams.noTeam': { text: 'No team called "{id}"' },
  'teams.none': { text: 'No hand-off teams yet. A team receives the conversations an agent hands off, in its Inbox queue or by email.' },
  'teams.anyTime': { text: 'any time' },
  'teams.inFile': { text: '· in teams.yaml' },
  'teams.receivesOn': { text: 'Receives hand-offs on' },
  'teams.agentsHandingOff': { text: 'Agents handing off here ·' },
  'teams.noneYet': { text: 'none yet' },
  'teams.channel.inbox': { text: 'Inbox' },
  'teams.channel.email': { text: 'Email' },
  'teams.channel.teams': { text: 'Microsoft Teams' },
  // Channels (rows 96-97): the console's channel card, the CLI's Microsoft Teams bot
  'channels.status.connected': { text: 'Connected', cli: 'connected' },
  'channels.status.needs attention': { text: 'Needs attention' },
  'channels.status.off': { text: 'Not connected', cli: 'not set' },
  'channels.removeQuestion': { text: 'Disconnect and delete this channel? Conversations stay; new messages stop.', cli: 'Remove the Microsoft Teams bot? Its cards stop arriving and deciding in Teams stops.' },
  // API keys and domain restrictions (rows 82-86, 107; spec access-keys.ts keeps its names as aliases)
  'keys.none': { text: 'No keys yet. Without a key or a domain restriction, anyone who finds the snippet can open sessions.', cli: 'No API keys.' },
  'keys.noneHint': { text: 'Create one in Settings › API keys.' },
  'keys.noOrg': { text: 'Set the organization first (General and profile).' },
  'keys.noOrgError': { text: 'set the organization id first (Settings › General)' },
  'keys.allAgents': { text: 'all', cli: 'all agents' },
  'keys.col.label': { text: 'Label', cli: 'KEY' },
  'keys.col.scopes': { text: 'Scopes', cli: 'SCOPE' },
  'keys.col.agents': { text: 'Agents', cli: 'AGENTS · ID' },
  'keys.col.created': { text: 'Created', cli: 'CREATED' },
  'origins.col.origin': { text: 'Origin', cli: 'ALLOWED ORIGIN' },
  'origins.col.usedBy': { text: 'Used by', cli: 'USED BY' },
  'origins.col.added': { text: 'Added', cli: 'ADDED' },
  // Gallery (rows 98-100, and the create and publish words both sides type). Not found: each side says it with its own
  // values (the console has no name to show), so two entries.
  'gallery.notFound': { text: 'This template is not in the Gallery (it may have been unpublished).' },
  'gallery.noTemplateCalled': { text: 'No template called "{name}".' },
  'gallery.notPackage': { text: 'This is not a Gallery package.' },
  'gallery.agentName': { text: 'Agent name' },
  'gallery.builtinExpects': { text: 'Built-in tools it expects' },
  'gallery.secretsItNeeds': { text: 'Secrets it needs' },
  'gallery.noneListed': { text: 'None' },
  'gallery.secretNotChecked': { text: 'not checked (no gateway connected)', cli: 'not checked' },
  'gallery.whatIsSent': { text: 'What is sent' },
  'gallery.builtinNamesOnly': { text: 'Built-in tools (names only):' },
  'gallery.secretsNamesOnly': { text: 'Secrets it needs (names only):' },
  'gallery.noneSent': { text: 'none' },
  // Go live and environments (rows 102, 104-105)
  'golive.widgetSection': { text: 'Website widget' },
  'golive.widgetHosted': { text: 'Website widget', cli: 'Intranet widget' },
  'golive.hostedPage': { text: 'Hosted chat page' },
  'golive.updated': { text: 'Updated' },
  'golive.unpublished': { text: 'Unpublished' },
  'golive.comingSoon': { text: 'Coming soon' },
  'env.col.env': { text: 'Env', cli: 'ENVIRONMENT' },
  'env.col.where': { text: 'Target and region', cli: 'WHERE IT RUNS' },
  'env.field.where': { text: 'Target and region' },
  'env.containers': { text: 'Containers' },
  // A project's copies of the organization's items (the CopyLine both sides draw)
  'copies.fromCommit': { text: 'Copied from org · commit {commit}' },
  'copies.from': { text: 'Copied from org' },
  'copies.originUnknown': { text: "Copy of the org's (origin not recorded)" },
  'copies.edited': { text: 'edited in this project' },
  'copies.upToDate': { text: 'up to date' },
  'copies.updateAvailable': { text: 'Update available' },
  'copies.removedFromOrg': { text: 'removed from org' },
  // The names of the actions a person can be refused (was spec-cloud actions.ts ACTION_LABELS, which reads them here under
  // the same name and ids): the console's own button and section labels, also the server's refusals and so the CLI's errors.
  // the signed roles policy (Project team › Roles and permissions)
  'action.policy.sync': { text: 'Sync now' },
  'action.policy.import': { text: 'Import signed policy' },
  'action.policy.pending': { text: 'Pending grant changes' },
  'action.policy.approve': { text: 'Approve' },
  'action.policy.reject': { text: 'Reject' },
  'action.policy.scheduled': { text: 'Scheduled changes' },
  'action.policy.cancel': { text: 'Cancel' },
  // the organization's people (Project team, Settings › Teams and groups)
  'action.team.invite': { text: 'Invite' },
  'action.team.editRoles': { text: 'Edit roles' },
  'action.team.newGroup': { text: 'New group' },
  'action.team.editGroup': { text: 'Edit group' },
  'action.team.deleteGroup': { text: 'Delete group' },
  'action.team.remove': { text: 'Remove from organization' },
  'action.team.withdraw': { text: 'Withdraw invitation' },
  // projects (Gallery › New project; capability 5)
  'action.project.new': { text: 'New project' },
  // S2-102: PATCH /api/projects/:slug (no console control yet, parked); the route's own words for it
  'action.project.change': { text: 'Change the project' },
  // a project's own repository (Project › Project repository; capability 6): the console's button labels
  'action.repo.connect': { text: 'Connect a repository for this project' },
  'action.repo.connectGitHub': { text: 'Connect GitHub for this project' },
  'action.repo.disconnect': { text: 'Disconnect' },
  // a project's requirements (Project › Requirements; capability 7): the console's Edit button
  'action.requirements.edit': { text: 'Edit' },
  // an agent (Agent actions › Delete agent; Steps › Tool packages › Remove; capability 8): the console's labels
  'action.agent.delete': { text: 'Delete agent' },
  'action.agent.removePackages': { text: 'Remove package from this tool' },
  // an agent's configuration (Agent › Steps › Save; Agent › Knowledge › Attach, Detach; capability 9): the console's labels
  'action.agent.saveSteps': { text: 'Save' },
  'action.agent.attachKnowledge': { text: 'Attach' },
  'action.agent.detachKnowledge': { text: 'Detach' },
  // the builder chat (Agent › Build, New agent; capability 10): the console's buttons on the proposals, Dismiss (which
  // rejects a proposal) and the status line's Stop
  'action.builder.create': { text: 'Create' },
  'action.builder.createAll': { text: 'Create all' },
  'action.builder.apply': { text: 'Apply' },
  'action.builder.applyAll': { text: 'Apply all' },
  'action.builder.reject': { text: 'Dismiss' },
  'action.builder.stop': { text: 'Stop' },
  // the Repository editor (Repository, Project repository › a file › Editor › Save…; capability 11): the console's Save
  'action.repository.save': { text: 'Save' },
  // a conversation (Agent › Try, Conversations › a conversation; capability 12): the composer's Send (which starts the
  // conversation on its first message) and the status line's Stop
  'action.conversation.send': { text: 'Send' },
  'action.conversation.stop': { text: 'Stop' },
  // a conversation's files (the Files panel; capability 13): the console's Save to repository
  'action.conversation.saveFile': { text: 'Save to repository' },
  // …and Delete unsaved files (faded on the route's real need, write on Conversations: the server's rule, as capability 11's Save)
  'action.conversation.deleteUnsaved': { text: 'Delete unsaved files' },
  // step 2 (S2-05): one conversation's Delete conversation (Context › Details; `aka conversation <id> delete`), on delete for
  // Conversations (the route table's DELETE /api/sessions/… need)
  'action.conversation.delete': { text: 'Delete conversation' },
  // hand-off teams (Project team › Hand-off teams; capability 15): the console's New team, Edit team and the form's Remove
  'action.handoff.newTeam': { text: 'New team' },
  'action.handoff.editTeam': { text: 'Edit team' },
  'action.handoff.removeTeam': { text: 'Remove' },
  // tools, skills and MCP (Settings › MCP; capability 18): the console's + Add server, Add the demo MCP, Reconnect all,
  // + New tool and a tool row's Test this tool
  'action.mcp.addServer': { text: '+ Add server' },
  'action.mcp.addDemo': { text: 'Add the demo MCP' },
  'action.mcp.reconnectAll': { text: 'Reconnect all' },
  'action.mcp.newTool': { text: '+ New tool' },
  'action.mcp.testTool': { text: 'Test this tool' },
  // knowledge (Settings › Knowledge; capability 16): the header's Upload documents and Add source, a source's Refresh (its
  // button and its refresh choice), Remove, and the Indexing jobs card's Index now
  'action.knowledge.upload': { text: 'Upload documents' },
  'action.knowledge.addSource': { text: 'Add source' },
  'action.knowledge.refresh': { text: 'Refresh' },
  // …a failed source's button says Retry (the same route; the call says so with `retry: true`)
  'action.knowledge.retry': { text: 'Retry' },
  'action.knowledge.remove': { text: 'Remove' },
  'action.knowledge.indexNow': { text: 'Index now' },
  // memory (Settings › Memory, Agent › Knowledge, the chat's card; capability 17): a proposal's Accept and Dismiss, and the
  // pending card's Accept all and Dismiss all
  'action.memory.accept': { text: 'Accept' },
  'action.memory.dismiss': { text: 'Dismiss' },
  'action.memory.acceptAll': { text: 'Accept all' },
  'action.memory.dismissAll': { text: 'Dismiss all' },
  // an agent's schedules (Agent › Steps › Schedules; capability 19): a row's Pause and Resume
  'action.schedule.pause': { text: 'Pause' },
  'action.schedule.resume': { text: 'Resume' },
  // models and providers (Settings › Models and providers; capability 21): the three pickers, a card's Test connection and
  // Remove provider, and Add a provider's Add with key
  'action.models.default': { text: 'Default model' },
  'action.models.builder': { text: 'Builder model' },
  'action.models.embedding': { text: 'Embedding model' },
  'action.models.test': { text: 'Test connection' },
  'action.models.remove': { text: 'Remove provider' },
  'action.models.addWithKey': { text: 'Add with key' },
  // …and the page itself: reading Models and providers (the console's banner, readRefusal)
  'action.models.page': { text: 'Models and providers' },
  // keys and access (Settings › API keys, Settings › Domain restrictions; capability 22): Create key, a key's Revoke, Add
  // origin, an origin's Remove origin and the Disable domain restrictions switch
  'action.keys.create': { text: 'Create key' },
  'action.keys.revoke': { text: 'Revoke' },
  'action.keys.addOrigin': { text: 'Add origin' },
  'action.keys.removeOrigin': { text: 'Remove origin' },
  'action.keys.enforce': { text: 'Disable domain restrictions' },
  // G4: embedding the builder on other sites (PUT /api/access/embed; the CLI's aka keys embed on|off)
  'action.keys.embed': { text: 'Embed the builder' },
  // …and the page itself: reading the access settings (the API keys tab's name, as models.page)
  'action.keys.page': { text: 'API keys' },
  // the gateway (Settings › Engine and gateway; capability 20): the Pairing row's button (Pair a gateway, or Re-pair when one
  // is paired), and the other changes (placement, sandbox, the demo switch, disconnect), named as the relay always named them
  'action.gateway.pair': { text: 'Pair a gateway' },
  'action.gateway.repair': { text: 'Re-pair' },
  'action.gateway.manage': { text: 'Pair, change or disconnect your gateway' },
  // …the Connection row's Disconnect (the old console's button; `aka gateway disconnect`), and the Files keep-days row
  // (faded for someone who may not read the organization's settings, GET /api/access's need)
  'action.gateway.disconnect': { text: 'Disconnect' },
  'action.gateway.keepDays': { text: 'Files keep-days' },
  // S2-47: the console controls the other gateway changes come from, so the API's refusal names them as the console fades
  // them: Settings › MCP's per-tool "Runs on" (placement); Engine and gateway › Installed's Remove, Approve and the
  // Project dependencies setting (2-3a's labels); the Image row's Switch (S2-44, `aka gateway switch`)
  'action.gateway.placement': { text: 'Runs on' },
  'action.gateway.packageRemove': { text: 'Remove' },
  // the gates of the approvals a tool run asks for in the Inbox (`aka approve`): project dependencies waiting for approval
  // (the setting), and packages the gateway refused for a security advisory (the one gate, PACKAGE_APPROVE_REFUSED_ROLES)
  'action.gateway.packageApprove': { text: 'Approve' },
  'action.gateway.packageApproveRefused': { text: 'Approve install' },
  'action.gateway.dependencies': { text: 'Change project dependencies' },
  'action.gateway.switchStandard': { text: 'Switch to standard' },
  'action.gateway.switchDev': { text: 'Switch to standard + app development' },
  // S2-49: Keys and secrets' Add value (guidance only; Settings write, as the console fades it)
  'action.gateway.addValue': { text: 'Add value' },
  // environments and deploy (Deploy and its 4 · Environments; capability 23): + Define environment and the form's Define,
  // the local action button, and the page itself (reading the targets, the rendered files, the control plane's environments)
  'action.deploy.defineEnvironment': { text: '+ Define environment' },
  'action.deploy.define': { text: 'Define' },
  'action.deploy.startLocally': { text: 'Start locally' },
  'action.deploy.page': { text: 'Deploy' },
  // go live (capability 24): the page itself (its view and reachability)
  'action.golive.page': { text: 'Go live' },
  // channels (Settings › Channels; capability 24): the page, Connect a channel and a channel's Delete channel
  'action.channels.page': { text: 'Channels' },
  'action.channels.connect': { text: 'Connect a channel' },
  'action.channels.disconnect': { text: 'Delete channel' },
  // the Gallery (Gallery › Templates, an agent's ⋯ menu; capability 27): a template card's Create this agent and the menu's
  // Publish to Gallery (the workspace's catalog routes refuse with these, as before; `aka gallery create`, `aka publish`)
  'action.gallery.create': { text: 'Create this agent' },
  'action.gallery.publish': { text: 'Publish to Gallery' },
  // cloud accounts (Deploy's Account line; capability 28): reading the records (GET /api/cloud-accounts), the page's name as
  // models.page and keys.page (`aka cloud-accounts`)
  'action.cloudAccounts.page': { text: 'Cloud accounts' },
  // tests (capability 25): the page itself (the suite, a case, a run)
  'action.tests.page': { text: 'Tests' },
  // monitor (capability 26): the page itself (its counts, the per-environment numbers, the summary)
  'action.monitor.page': { text: 'Monitor' },
  // …and its organization view: cost by project and the org-wide By model, the organization's Owner or Admin only
  'action.monitor.organization': { text: 'Cost by project' },
  // 2-12: Settings › Engine and gateway › Agent runtime's Change (`aka engine runtime set`), the organization's Owner or Admin
  'action.engine.runtime': { text: 'Agent runtime' },
} satisfies Record<string, WordEntry>;

export const REPO_WORDS = textsOf(ACCOUNT_KEYS_TEAMS_GALLERY, 'repo.');
export const MOVE_STEP_LABELS = textsOf(ACCOUNT_KEYS_TEAMS_GALLERY, 'repoMove.');
/** The roles' labels, by role id (spec-cloud ROLE_LABELS). */
export const ROLE_LABEL_WORDS = textsOf(ACCOUNT_KEYS_TEAMS_GALLERY, 'role.label.');
/** The refusable actions' labels, by action id (spec-cloud ACTION_LABELS; its ActionId is this record's keys). */
export const ACTION_LABEL_WORDS = textsOf(ACCOUNT_KEYS_TEAMS_GALLERY, 'action.');
// ==== end: account-keys-teams-gallery ====

// ==== section: s4a-webhooks ====
// Settings › Integrations › Webhooks and `aka webhooks` (step 4A): the CLI's words for the same states, the questions asked
// first, and the console screen's labels (design step4/webhooks.html). The event texts and the secret's note are the server's.
const S4A_WEBHOOKS = {
  // the CLI's words, shown by both sides
  'webhooks.state.enabled': { text: 'enabled' },
  'webhooks.state.disabled': { text: 'disabled' },
  'webhooks.allEvents': { text: 'all events', cli: 'all' },
  'webhooks.previousSecret': { text: 'The previous secret also signs until {until}' },
  'webhooks.removeQuestion': { text: 'Remove the webhook endpoint {id}? It gets no more events; its waiting deliveries end.' },
  'webhooks.rotateQuestion': { text: 'Make a new secret for {id}? The old one also signs for 24 hours.' },
  'webhooks.rotateNowQuestion': { text: 'Make a new secret for {id} and stop the old one now? Deliveries fail verification until your receiver has the new one.' },
  'webhooks.nothingChanged': { text: 'Nothing changed.' },
  'webhooks.noEndpoints': { text: 'No webhook endpoints yet.' },
  'webhooks.noDeliveries': { text: 'No deliveries.' },
  'webhooks.added': { text: 'Endpoint {id} added' },
  'webhooks.saved': { text: 'Endpoint {id} saved' },
  'webhooks.enabledDone': { text: 'Endpoint {id} enabled' },
  'webhooks.disabledDone': { text: 'Endpoint {id} disabled' },
  'webhooks.removed': { text: 'Endpoint {id} removed' },
  'webhooks.newSecret': { text: 'New secret for {id}' },
  'webhooks.attempt': { text: '{n} attempt' },
  'webhooks.attempts': { text: '{n} attempts' },
  'webhooks.next': { text: 'next {at}' },
  // the console screen
  'webhooks.add': { text: 'Add endpoint' },
  'webhooks.endpoints': { text: 'Endpoints' },
  'webhooks.count': { text: '{n} of {max}' },
  'webhooks.col.endpoint': { text: 'Endpoint' },
  'webhooks.col.events': { text: 'Events' },
  'webhooks.col.state': { text: 'State' },
  'webhooks.col.lastDelivery': { text: 'Last delivery' },
  'webhooks.noDeliveriesYet': { text: 'No deliveries yet' },
  'webhooks.sendTest': { text: 'Send test' },
  'webhooks.edit': { text: 'Edit' },
  'webhooks.rotate': { text: 'Rotate secret' },
  'webhooks.rotateConfirm': { text: 'Rotate' },
  'webhooks.rotateNow': { text: 'Stop the old secret now' },
  'webhooks.enable': { text: 'Enable' },
  'webhooks.disable': { text: 'Disable' },
  'webhooks.remove': { text: 'Remove' },
  'webhooks.removeTitle': { text: 'Remove endpoint' },
  'webhooks.cancel': { text: 'Cancel' },
  'webhooks.copy': { text: 'Copy' },
  'webhooks.copied': { text: 'Copied' },
  'webhooks.done': { text: 'Done' },
  'webhooks.secretOnce': { text: 'New secret for {id} · shown once' },
  'webhooks.form.new': { text: 'New endpoint' },
  'webhooks.form.edit': { text: 'Edit endpoint' },
  'webhooks.form.save': { text: 'Save' },
  'webhooks.form.url': { text: 'URL' },
  'webhooks.form.urlNote': { text: 'https:// (or http://), no user name or password: the signature proves the sender.' },
  'webhooks.form.events': { text: 'Events' },
  'webhooks.form.allEvents': { text: 'All events' },
  'webhooks.form.allEventsNote': { text: 'every event below, and any added later (*)' },
  'webhooks.form.description': { text: 'Description' },
  'webhooks.form.descriptionNote': { text: 'Optional, up to {n} characters.' },
  'webhooks.deliveries': { text: 'Deliveries' },
  'webhooks.deliveriesNote': { text: 'the delivery log · newest first' },
  'webhooks.filter.endpoint': { text: 'All endpoints' },
  'webhooks.filter.state': { text: 'Any state' },
  'webhooks.filter.event': { text: 'Any event' },
  'webhooks.filter.limit': { text: 'Last {n}' },
  'webhooks.col.delivery': { text: 'Delivery' },
  'webhooks.col.event': { text: 'Event' },
  'webhooks.col.lastAttempt': { text: 'Last attempt' },
  'webhooks.col.attempts': { text: 'Attempts' },
  'webhooks.col.created': { text: 'Created' },
  'webhooks.redeliver': { text: 'Redeliver' },
  /** The server's answer (409) to Send test on a disabled endpoint, and the console's Send test tooltip there. */
  'webhooks.testDisabled': { text: 'endpoint is disabled; enable it first' },
  /** A delivery whose endpoint is gone (the server's endpointRemoved): shown in place of Redeliver, and as a CLI tag. */
  'webhooks.endpointRemoved': { text: 'Endpoint removed' },
  'webhooks.hide': { text: 'Hide' },
  'webhooks.open': { text: 'Open {id}' },
  'webhooks.detail.event': { text: 'Event' },
  'webhooks.detail.data': { text: 'Data' },
  'webhooks.detail.attempts': { text: 'Attempts' },
  'webhooks.detail.at': { text: 'At' },
  'webhooks.detail.answer': { text: 'Answer' },
  'webhooks.detail.took': { text: 'Took' },
  'webhooks.redeliveryOf': { text: 'Redelivery of {id}' },
  'webhooks.redeliverNote': { text: 'Redeliver sends the same event again (the same event id, so your receiver can dedupe on X-AgentKubeApp-Delivery). The new delivery shows here with "Redelivery of {id}".' },
  'webhooks.how.title': { text: 'How deliveries are signed' },
  'webhooks.how.body': { text: 'Each delivery is a POST with a JSON body `{ id, type, created, data }` and the headers `X-AgentKubeApp-Event`, `X-AgentKubeApp-Delivery`, `X-AgentKubeApp-Timestamp`, `X-AgentKubeApp-Signature` (`v1=` HMAC-SHA256 of `<timestamp>.<body>`).' },
  'webhooks.how.grace': { text: 'While a rotated secret is in its 24-hour grace, two `v1=` values are sent: either one verifying is enough. Timestamps older than 5 minutes are refused by `verifyWebhook`.' },
  'webhooks.how.retries': { text: 'A failed delivery is tried 6 times over about 7 hours (30 s, 2 min, 10 min, 1 h, 6 h), then marked failed.' },
} satisfies Record<string, WordEntry>;
// ==== end: s4a-webhooks ====

/** Every message, by key. */
export const WORDS = { ...MODELS_GATEWAY, ...AGENTS_CHAT_FILES, ...INBOX_POLICY_TESTS_KNOWLEDGE, ...ACCOUNT_KEYS_TEAMS_GALLERY, ...s3aWords(), ...s3bWords(), ...s3cWords(), ...S4A_WEBHOOKS, ...s4bWords(), ...s4cWords(), ...skillsImportWords(), ...cliMenuWords() };
/** The four sections, for checks (a key is in one section only). */
export const WORD_SECTIONS: Readonly<Record<string, Readonly<Record<string, WordEntry>>>> = {
  'models-gateway': MODELS_GATEWAY,
  'agents-chat-files': AGENTS_CHAT_FILES,
  'inbox-policy-tests-knowledge': INBOX_POLICY_TESTS_KNOWLEDGE,
  'account-keys-teams-gallery': ACCOUNT_KEYS_TEAMS_GALLERY,
  s3a: s3aWords(),
  's3b': s3bWords(),
  's3c': s3cWords(),
  's4a-webhooks': S4A_WEBHOOKS,
  s4b: s4bWords(),
  // skills import sits before s4c, which its own check keeps last
  'skills-import': skillsImportWords(),
  // the CLI screen's slash menu, before s4c too
  'cli-menu': cliMenuWords(),
  's4c': s4cWords(),
};
/** A message's key. */
export type WordKey = keyof typeof WORDS;

/** The {placeholders} a message names, in order of first use. */
export function wordPlaceholders(text: string): string[] {
  return [...new Set([...text.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map((m) => m[1]))];
}

/** A message as `surface` shows it ('sdk' falls back to 'cli', then the shared text), its {placeholders} filled from
 *  `vars` (one not given stays as written). */
export function words(key: WordKey, surface: WordSurface, vars?: WordVars): string {
  const e: WordEntry = WORDS[key];
  const raw = surface === 'console' ? (e.console ?? e.text) : surface === 'cli' ? (e.cli ?? e.text) : (e.sdk ?? e.cli ?? e.text);
  if (!vars) return raw;
  return raw.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (m, name: string) => (Object.hasOwn(vars, name) ? String(vars[name]) : m));
}

/** A message as a server's answer carries it (one interface): the key and its values, so every surface shows the same
 *  message in its own wording with wordOf(ref, surface). A value may itself be a message ("Look closely: {what}" with what
 *  = "3 scripts"), worded for the same surface. */
export interface WordRef { key: string; vars?: { readonly [name: string]: string | number | WordRef } }
/** Whether `key` is a message's key. */
export function isWordKey(key: unknown): key is WordKey {
  return typeof key === 'string' && Object.hasOwn(WORDS, key);
}
/** A WordRef (no `vars` when there are none). */
export function wordRef(key: WordKey, vars?: WordRef['vars']): WordRef {
  return vars ? { key, vars } : { key };
}
/** A WordRef as `surface` shows it; `fallback` when it is missing or names no message (an older or newer server). */
export function wordOf(ref: WordRef | null | undefined, surface: WordSurface, fallback = ''): string {
  if (!ref || typeof ref !== 'object' || !isWordKey(ref.key)) return fallback;
  if (!ref.vars || typeof ref.vars !== 'object') return words(ref.key, surface);
  const vars: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(ref.vars)) vars[k] = v && typeof v === 'object' ? wordOf(v, surface) : v;
  return words(ref.key, surface, vars);
}

// ==== section: s3a ====
// Step 3A: the CLI's environments (delete, names, runtimes), Monitor's counts per agent and per environment, and the feature
// flags, in the console's words (Deploy › Environments' Delete confirm; Engine's gateway rows; Go live's per-environment
// numbers). A function, so WORDS above can spread it (declarations are hoisted; a const here would not be set yet).
function s3aWords() {
  return {
    'env.notFound': { text: 'No environment named {name}.' },
    'env.delete.question': { text: 'Delete the environment {name}? Its runtime keeps running; only the definition goes.' },
    'delete.not': { text: 'Not deleted.' },
    'env.delete.done': { text: 'Deleted the environment {name}. Its runtime keeps running; only the definition went.' },
    'env.delete.implicit': { text: '{name} is reported by its runtime and has no definition: there is nothing to delete.' },
    'env.names.col.declared': { text: 'Declared', cli: 'DECLARED' },
    'env.names.col.runtimes': { text: 'Runtimes', cli: 'RUNTIMES' },
    'env.runtimes.col.name': { text: 'Name', cli: 'NAME' },
    'env.runtimes.col.environment': { text: 'Environment', cli: 'ENVIRONMENT' },
    'env.runtimes.col.version': { text: 'Version', cli: 'VERSION' },
    'env.runtimes.col.heartbeat': { text: 'Heartbeat', cli: 'HEARTBEAT' },
    'env.runtimes.col.host': { text: 'Host', cli: 'HOST' },
    'env.runtimes.none': { text: 'No runtime has checked in yet.' },
    'monitor.byEnv.current': { text: 'this runtime: {name}' },
    'monitor.byEnv.unrecorded': { text: 'not recorded' },
    'monitor.none': { text: 'No conversations yet.' },
    'monitor.col.lastActivity': { text: 'Last activity' },
    'monitor.stats.title': { text: 'Conversations per agent' },
    'monitor.col.lastConversation': { text: 'Last conversation' },
    'monitor.col.sources': { text: 'Sources' },
    'features.title': { text: 'Feature flags' },
    'features.col.flag': { text: 'Feature', cli: 'FEATURE' },
    'features.col.state': { text: 'State', cli: 'STATE' },
    'features.none': { text: 'The server answers no feature flags.' },
    'features.missing': { text: 'This runtime does not serve feature flags; the console keeps its own defaults.' },
  } satisfies Record<string, WordEntry>;
}
// ==== end: s3a ====

// ==== section: s3b ====
// Step 3B: conversation reset, the builder's New conversation (archive), an Inbox item's files, add a skill. A function
// declaration (hoisted), so WORDS above can take the section in although it is written at the end of the file.
function s3bWords() {
  return {
    // The console's Reset (a Try conversation) asks nothing; the CLI asks first, as its other clearing commands do.
    'conversation.reset.question': { text: 'Reset conversation {id}? Its messages, what it captured and its files are cleared, and it starts again at step {step}.' },
    'conversation.reset.ask': { text: 'Reset?' },
    'conversation.reset.no': { text: 'Not reset.' },
    'conversation.reset.done': { text: 'Conversation {id} reset · step {step}.' },
    // Build › More options › New conversation: the chat is kept on the runtime, then the next one starts
    'builder.archived': { text: 'The last builder conversation is kept in {path}.' },
    // The console's Inbox: the conversation's files under the review files
    'inbox.files.all': { text: 'All files in this conversation, newest first' },
    // Settings › Skills › + New skill: the form's hint, and the note after Create skill
    'skills.add.hint': { text: 'Creates skills/<name>/SKILL.md with a starter body and opens it under Files.', cli: 'Creates skills/<name>/SKILL.md with a starter body.' },
    'skills.created': { text: 'Created {path}' },
  } satisfies Record<string, WordEntry>;
}
// ==== end: s3b ====

// ==== section: s3c ====
// Step 3C: owner recovery, organization settings, file keep days, project edit, the conversation sandbox, cloud accounts
// and Gallery submissions review, in the console's words (the CLI's own only where the medium needs it). A function, so
// WORDS above can take it in (a declaration is hoisted; a const here would not be ready yet).
function s3cWords() {
  return {
    // Break-glass recovery (POST /api/policy/recover, /recover/end; the account's recovery contacts)
    'recovery.tokenPrompt': { text: 'Recovery token:' },
    'recovery.tokenRequired': { text: 'The recovery token is required; nothing was done.' },
    'recovery.inForce': { text: 'Recovery in force until {until}: you are a temporary Owner for team and owner management.' },
    'recovery.endQuestion': { text: 'End the recovery now?' },
    'recovery.ended': { text: 'Recovery ended.' },
    'recovery.contacts': { text: 'Recovery contacts' },
    'recovery.contactsNote': { text: 'The organization’s 1–2 recovery contacts, carried in its licences (an Owner only).' },
    'recovery.noContacts': { text: 'No recovery contacts.' },
    'recovery.contactsMax': { text: 'Up to 2 recovery contacts.' },
    'recovery.contactsQuestion': { text: 'Set the recovery contacts to {contacts}?' },
    'recovery.clearQuestion': { text: 'Remove every recovery contact?' },
    'recovery.contactsSaved': { text: 'Recovery contacts saved.' },
    // Settings › Organization (PUT /api/org)
    'org.title': { text: 'Organization' },
    'org.nameLabel': { text: 'Organization name' },
    'org.idLabel': { text: 'Organization id' },
    'org.idFixed': { text: 'Fixed once API keys exist' },
    'org.none': { text: 'No organization yet. Set the id and name to enable API keys and the widget gate; the id is fixed once keys exist.' },
    'org.saved': { text: 'Organization saved' },
    'org.nameRequired': { text: 'The organization name is required.' },
    'org.idRequired': { text: 'No organization yet: its id is needed too.', cli: 'No organization yet: give its id too (--id <id>).' },
    'org.idIsFixed': { text: 'The organization id is {id}: it is fixed once API keys exist.' },
    // Settings › Execution & Gateway › Files keep-days (PUT /api/access/files)
    'keepDays.label': { text: 'Files keep-days' },
    'keepDays.note': { text: 'What agents make and people share in a conversation stays on your gateway. Keep it until the conversation is deleted, or remove it after a number of days without activity. Files saved to your organization’s files are never removed.' },
    'keepDays.untilDeleted': { text: 'until the conversation is deleted' },
    'keepDays.days': { text: '{days} days after last activity' },
    'keepDays.year': { text: '1 year after last activity' },
    'keepDays.saved': { text: 'File retention saved' },
    'keepDays.same': { text: 'Already {label}; nothing to save.' },
    // A project's settings (PATCH /api/projects/:slug)
    'projectEdit.saved': { text: 'Project {slug} saved' },
    'projectEdit.nothing': { text: 'Nothing to change.', cli: 'Nothing to change: name one of --name, --type, --approval, --environments, --agents.' },
    // Conversation sandbox (PUT /api/connector/sandbox)
    'sandbox.title': { text: 'Conversation sandbox' },
    'sandbox.sealed': { text: 'Sealed' },
    'sandbox.weak': { text: 'Weaker isolation: this host does not allow sandboxes' },
    'sandbox.budgetPct': { text: 'Memory budget for sandboxes' },
    'sandbox.budgetPct.unit': { text: '% of the gateway' },
    'sandbox.idleMinutes': { text: 'Close an idle conversation sandbox after' },
    'sandbox.idleMinutes.unit': { text: 'minutes' },
    'sandbox.callMemoryMb': { text: 'Memory per tool call' },
    'sandbox.callMemoryMb.unit': { text: 'MB' },
    'sandbox.callSeconds': { text: 'Time per tool call' },
    'sandbox.callSeconds.unit': { text: 'seconds' },
    'sandbox.bad': { text: '{label} must be a whole number from {lo} to {hi}.' },
    'sandbox.saved': { text: 'Saved.' },
    'sandbox.offline': { text: 'No gateway is online: the conversation sandbox settings are your gateway’s.' },
    // Cloud accounts (POST, DELETE /api/cloud-accounts)
    'cloudAccounts.added': { text: 'Cloud account added · {provider} {account}' },
    'cloudAccounts.removeQuestion': { text: 'Remove the cloud account {provider} {account}? Deploy no longer reads it.' },
    'cloudAccounts.removed': { text: 'Cloud account removed · {provider} {account}' },
    'cloudAccounts.noSuch': { text: 'No cloud account {id}.' },
    // Gallery › submissions: Waiting for your approval, Your submissions, Review
    'gallerySubmissions.status.pending': { text: 'Waiting for approval' },
    'gallerySubmissions.status.published': { text: 'Published' },
    'gallerySubmissions.status.rejected': { text: 'Not approved' },
    'gallerySubmissions.status.superseded': { text: 'Replaced by a newer version' },
    'gallerySubmissions.waitingTitle': { text: 'Waiting for your approval' },
    'gallerySubmissions.waitingText': { text: 'Agents submitted for this organization\'s Gallery. Approve to publish them as templates here, or reject with a note.' },
    'gallerySubmissions.mineTitle': { text: 'Your submissions' },
    'gallerySubmissions.mineText': { text: 'What you sent to the Gallery and what was decided.' },
    'gallerySubmissions.for': { text: 'for {scope} · {by} · {date}' },
    'gallerySubmissions.noteFrom': { text: 'Note from {by}: {note}' },
    'gallerySubmissions.globalReview': { text: 'AgentKubeApp reviews submissions for everyone.' },
    'gallerySubmissions.review': { text: 'Review' },
    'gallerySubmissions.hide': { text: 'Hide' },
    'gallerySubmissions.replaces': { text: 'Replaces the published "{title}". Changes:' },
    'gallerySubmissions.allNew': { text: 'Nothing published from this agent yet: every file is new.' },
    'gallerySubmissions.contents': { text: 'Tools: {tools}{builtIn} · Teams: {teams} · Secrets: {secrets}' },
    'gallerySubmissions.builtIn': { text: ' (built in: {tools})' },
    'gallerySubmissions.notePlaceholder': { text: 'Note to the submitter (needed to reject)' },
    'gallerySubmissions.approve': { text: 'Approve and publish' },
    'gallerySubmissions.reject': { text: 'Reject' },
    'gallerySubmissions.noteNeeded': { text: 'A note is needed to reject.', cli: 'A note is needed to reject (--note "<text>").' },
    'gallerySubmissions.notApprover': { text: 'Only the organization’s Owner or Admin approves or rejects submissions.' },
    'gallerySubmissions.notWaiting': { text: 'This submission is not waiting for this organization’s approval.' },
    'gallerySubmissions.approveQuestion': { text: 'Approve and publish "{title}" in this organization\'s Gallery?' },
    'gallerySubmissions.rejectQuestion': { text: 'Reject "{title}"? The submitter reads your note.' },
    'gallerySubmissions.approved': { text: 'Approved and published · {title}' },
    'gallerySubmissions.rejected': { text: 'Rejected · {title}' },
    'gallerySubmissions.notDecided': { text: 'Nothing decided.' },
    // What the CLI says when a question is declined or a value is not understood
    'recovery.notEnded': { text: 'Not ended.' },
    'recovery.notChanged': { text: 'Not changed.' },
    'recovery.noOrg': { text: 'No organization: recovery contacts belong to an organization (an Owner only).' },
    'cloudAccounts.notRemoved': { text: 'Not removed.' },
    'projectEdit.approvalOnOff': { text: '--approval is on or off.' },
    'keepDays.wholeNumber': { text: '<days> is a whole number of days (0: until the conversation is deleted).' },
  } satisfies Record<string, WordEntry>;
}
// ==== end: s3c ====

// ==== section: s4b ====
// Step 4B (console): Settings › Security and governance › Embed the builder (the tab once named Domain restrictions; the
// embed card on top), API keys' Builder sign-in column, and Go live's "Test the widget as yourself". The rules and the
// refusals stay in spec embed-keys.ts and widget-tokens.ts; these are the screens' own words, the CLI's where it has them.
// A function (hoisted), so the section can sit at the end of the file and still be read by WORDS above.
function s4bWords() {
  return {
    // Settings › Security and governance › Embed the builder (aka keys embed)
    'embed.tab': { text: 'Embed the builder' },
    'embed.sub': { text: 'the <agent-builder> element on your own sites' },
    'embed.switch': { text: 'Embed the builder on your allowed origins' },
    'embed.switchNote': { text: 'Pages on your exact allowed origins may show the builder. Each person signs in and acts with their own role; nothing is done as a key.' },
    'embed.publicKey': { text: 'Public key' },
    'embed.runtime': { text: 'Runtime' },
    'embed.allowedOrigins': { text: 'Allowed origins' },
    'embed.snippet': { text: 'Snippet' },
    'embed.agent': { text: 'Agent' },
    'embed.agentNone': { text: 'none (the person picks)' },
    'embed.copySnippet': { text: 'Copy snippet' },
    'embed.rotate': { text: 'Rotate' },
    'embed.askOnTitle': { text: 'Turning embedding on' },
    'embed.askRotateTitle': { text: 'Rotate the public key' },
    'embed.updatePages': { text: 'Update your pages: copy the snippet again.', cli: 'Update your pages: aka keys embed snippet' },
    'embed.noBase': { text: 'This runtime does not say its address; set AGENTKUBEAPP_PUBLIC_URL (self-hosted) and try again.' },
    'embed.ways': { text: 'How people sign in to the embedded builder' },
    'embed.way.button': { text: 'Sign in button' },
    'embed.way.buttonText': { text: 'The builder\'s own button opens a pop-up where the person signs in.' },
    'embed.way.sso': { text: 'Your app\'s single sign-on' },
    'embed.way.ssoText': { text: 'The page passes its own sign-in token. Trusted apps are set in' },
    'embed.way.ssoLink': { text: 'Identity & SSO › Trusted apps' },
    'embed.way.minted': { text: 'A token your server mints' },
    'embed.way.mintedText': { text: 'With an API key allowed to sign people in to the builder:' },
    'embed.way.mintedLink': { text: 'API keys › Builder sign-in' },
    'embed.domainsSection': { text: 'Domain restrictions' },
    // Settings › API keys: the Builder sign-in column (aka keys builder-signin <label>|<id> on|off)
    'keys.col.builderSignin': { text: 'Builder sign-in', cli: 'builder sign-in' },
    'keys.builderSignin.helpTitle': { text: 'What "Builder sign-in" means' },
    'keys.builderSignin.help': { text: 'With it on, your server may use this key to mint a builder token for a person (POST /api/widget/tokens with audience builder). Off by default.' },
    'keys.builderSignin.ownRole': { text: 'The person then acts with their own role, never Owner or Admin through a key, and within the key\'s agents.' },
    // Go live: Test the widget as yourself (aka keys token <your email>), a widget token for your own email
    'widgetTest.button': { text: 'Test the widget as yourself' },
    'widgetTest.note': { text: 'A widget token for your own email ({email}), {minutes} minutes: the widget\'s Inbox actions then act as you. Visitors get theirs from your server.' },
    'widgetToken.shownOnce': { text: 'Widget token for {email} · shown once' },
    'widgetToken.expires': { text: 'Expires {expires} ({ttl} min) · {agents}. Pass it to the widget: data-token="…" or AgentKube.identify(token).' },
  } satisfies Record<string, WordEntry>;
}
// ==== end: s4b ====

// ==== section: s4c ====
// Step 4C: Project team › Hand-off teams (members, notify, Sync from directory), Settings › Channels' plug drawer and the
// agent page's "About this type" drawer, with the CLI's words for the same states (aka teams members|notify|sync|bot,
// aka agent-types <type>). A function, so the WORDS above can take it in (a declaration is read before this line runs).
function s4cWords() {
  return {
    'teams.sync': { text: 'Sync from directory' },
    'teams.sync.after': { text: 'After Sync from directory' },
    'teams.sync.noChange': { text: 'no change ({members})' },
    'teams.sync.changed': { text: '{teams} changed; each change is in the audit log.' },
    'teams.members.count': { text: '{count} · their sign-in emails' },
    'teams.members.fromGroup': { text: '{count} · from the directory group' },
    'teams.members.changed': { text: 'Team {id}: {changes}' },
    'teams.members.noChange': { text: 'Team {id}: no change.' },
    'teams.notify.title': { text: 'Notify on channels' },
    'teams.notify.sub': { text: "where this team's hand-offs arrive besides the Inbox" },
    'teams.notify.none': { text: 'No channel takes team settings.' },
    'teams.notify.set': { text: 'set' },
    'teams.notify.notSet': { text: 'not set' },
    'teams.notify.saved': { text: '{team} receives hand-offs on {channel}' },
    'teams.notify.neverShown': { text: '({setting} saved; it is never shown again)' },
    'teams.notify.off': { text: '{team} no longer receives hand-offs on {channel}' },
    'teams.notify.help': { text: "The value is written once and never shown again. Setting it adds {channel} to the team's channels; Turn off removes both." },
    'teams.notify.teamsBot': { text: 'With the Microsoft Teams bot connected (Settings › Channels), the bot posts instead, in the conversation a member linked with "link {id}".' },
    'channels.bot.connected': { text: '{name} bot connected · App ID {account}' },
    'channels.bot.neverShown': { text: '(the password is never shown again)' },
    'channels.bot.removed': { text: '{name} bot removed' },
    'channels.secretHint': { text: "Entered only here, kept in your organization's secrets ({env}); never shown again, never typed in a terminal." },
    'channels.noneConnected': { text: 'No channels connected yet.' },
    'agentType.about': { text: 'About this type' },
    'agentType.mustHave': { text: 'Must have' },
    'agentType.newProject': { text: 'New project' },
    'agentType.from': { text: 'From' },
  } satisfies Record<string, WordEntry>;
}
// ==== end: s4c ====

// ==== section: skills-import ====
// Skills import (approved, one interface): the import panel (screens sk-03..sk-11), `aka skills sources |
// browse | import` (docs/design/skills-import-cli.txt) and the server's answers (the gateway's skills-import capability), in
// one set of words. The CLI's own only where the medium differs (headings in capitals, a flag instead of a tick box). The
// Skills page's footer is here too: + New skill opens the import panel now, not the Build chat. A function (hoisted), so
// WORDS above can take it in.
function skillsImportWords() {
  return {
    // Settings › Skills: the footer and the empty list's line
    'skills.footer': { text: 'A skill is a folder with a SKILL.md. Editing opens the Repository editor. New skill creates one or imports one.' },
    'skills.noneHint': { text: '+ New skill creates one, or imports one from a public GitHub folder that holds a SKILL.md.' },
    // + New skill's panel, its first tab: Create a skill, the form `aka skills add <name> --description <text>`
    // sends (its hint, the note and the refusals are s3b's and models-gateway's)
    'skills.add.title': { text: 'Create a skill' },
    'skills.add.name': { text: 'Name' },
    'skills.add.description': { text: 'Description' },
    'skills.add.create': { text: 'Create skill' },
    // The panel's head; Paste a GitHub link; the Sources list (aka skills sources)
    'skillsImport.title': { text: 'Import a skill' },
    'skillsImport.titleTool': { text: 'Import a tool' },
    'skillsImport.sub': { text: 'From a public GitHub folder that holds a SKILL.md' },
    'skillsImport.subTool': { text: 'From AgentKubeApp’s official repository' },
    'skillsImport.paste': { text: 'Paste a GitHub link' },
    'skillsImport.placeholder': { text: 'https://github.com/owner/repo/tree/main/skills/name' },
    'skillsImport.find': { text: 'Find skills' },
    'skillsImport.findTools': { text: 'Find tools' },
    'skillsImport.directories': { text: 'For skills.sh, skillsmp.com, smithery.ai and other directories: find a skill there, then paste its GitHub link here.' },
    // the sources footer and the Copilot note: each surface's approved wording, unchanged; which one wording both surfaces
    // share is the founder's call, then the `cli` override goes and `text` is that wording
    'skillsImport.anyOther': { text: 'Any other public GitHub folder with a SKILL.md works: paste its link.', cli: 'Any other public GitHub link works too. Found a skill on skills.sh or another directory? Paste its GitHub link.' },
    'skillsImport.sources': { text: 'Sources' },
    'skillsImport.sources.title': { text: 'Skill sources' },
    'skillsImport.group.official': { text: 'Official', cli: 'OFFICIAL' },
    'skillsImport.group.vendors': { text: 'Vendors', cli: 'VENDORS' },
    'skillsImport.group.thirdParty': { text: 'Third party', cli: 'THIRD PARTY' },
    'skillsImport.official.kinds': { text: 'skills and tools' },
    'skillsImport.official.notSet': { text: 'No official repository for AgentKube.app yet.' },
    'skillsImport.source.copilot': { text: "skills, plus any repo's .github/skills/", cli: "any repo's .github/skills/" },
    'skillsImport.cancel': { text: 'Cancel' },
    'skillsImport.back': { text: 'Back' },
    // the chosen repository's row: back to the sources (was "Change")
    'skillsImport.change': { text: 'Go back' },
    // The CLI's "what next" lines (labels and commands)
    'skillsImport.next.browse': { text: 'Browse:' },
    'skillsImport.next.import': { text: 'Import:' },
    'skillsImport.next.importOne': { text: 'Import one:' },
    'skillsImport.next.version': { text: 'A tag or commit:' },
    'skillsImport.next.versionDefault': { text: '(default: the latest)' },
    'skillsImport.next.open': { text: 'Open it:' },
    'skillsImport.cmd.browse': { text: 'aka skills browse <github link>' },
    'skillsImport.cmd.import': { text: 'aka skills import <github link>' },
    'skillsImport.cmd.importOne': { text: 'aka skills import {url}' },
    'skillsImport.cmd.importTool': { text: 'aka tools import {url}' },
    'skillsImport.cmd.pickSkill': { text: '<skill>' },
    'skillsImport.cmd.pickTool': { text: '<tool>' },
    'skillsImport.cmd.version': { text: '--version <tag or commit>' },
    'skillsImport.cmd.rerun': { text: 'aka skills import <url> --version {sha} --accept-responsibility' },
    'skillsImport.cmd.name': { text: '--name <name>' },
    'skillsImport.cmd.open': { text: 'aka files show {path}' },
    // Browse: the versions and the skills found (aka skills browse)
    'skillsImport.version': { text: 'Version' },
    'skillsImport.versions': { text: 'Versions', cli: 'VERSIONS' },
    'skillsImport.version.at': { text: '{ref} @ {sha}' },
    'skillsImport.version.ago': { text: '{version} ({ago})' },
    'skillsImport.version.latest': { text: 'Latest:', cli: 'Latest' },
    'skillsImport.version.tags': { text: 'Tags' },
    'skillsImport.version.defaultBranch': { text: 'default branch' },
    'skillsImport.version.tag': { text: 'tag' },
    'skillsImport.version.latestMark': { text: 'latest' },
    'skillsImport.pinned': { text: 'The skill is pinned to the commit you pick. To update it later, import it again.' },
    'skillsImport.pinnedTool': { text: 'The tool is pinned to the commit you pick. To update it later, import it again.' },
    // the count of what was found: one and many (skillImportFoundWord picks the key; the server's answer carries it)
    'skillsImport.found': { text: 'Skills found ({n})', cli: '{n} skills' },
    'skillsImport.foundOne': { text: 'Skills found ({n})', cli: '{n} skill' },
    'skillsImport.foundTools': { text: 'Tools found ({n})', cli: '{n} tools' },
    'skillsImport.foundToolsOne': { text: 'Tools found ({n})', cli: '{n} tool' },
    'skillsImport.found.sub': { text: 'Each folder with a SKILL.md, with its name and description' },
    'skillsImport.foundTools.sub': { text: 'Each folder with a TOOL.md, with its name and description' },
    'skillsImport.noneFound': { text: 'No folder with a SKILL.md in this repository.' },
    'skillsImport.noneFoundTools': { text: 'No folder with a TOOL.md in this repository.' },
    'skillsImport.col.skill': { text: 'Skill', cli: 'SKILL' },
    'skillsImport.col.tool': { text: 'Tool', cli: 'TOOL' },
    'skillsImport.col.for': { text: 'What it is for', cli: 'WHAT IT IS FOR' },
    // the search over the skills found (the console's box, aka skills browse --search): by name and description
    'skillsImport.search': { text: 'Search skills' },
    'skillsImport.search.none': { text: 'No skills match "{query}".' },
    'skillsImport.tooLargeBadge': { text: 'Too large' },
    // The check, shown before anything is written (aka skills import without the flag)
    'skillsImport.checkedBefore': { text: 'Checked before anything is written.' },
    'skillsImport.files': { text: 'Files' },
    'skillsImport.files.count': { text: '{files}, {size}' },
    'skillsImport.viewFiles': { text: 'View files' },
    'skillsImport.licence': { text: 'Licence' },
    'skillsImport.licence.found': { text: 'Licence file found: {file}.' },
    'skillsImport.licence.none': { text: 'No licence file found in this repository.' },
    'skillsImport.licence.notice': { text: "Check this skill's licence yourself. AgentKubeApp isn't responsible for third-party skills." },
    'skillsImport.licence.official': { text: 'AgentKubeApp’s own licence.' },
    'skillsImport.licence.open': { text: 'Open' },
    'skillsImport.replaces': { text: 'Replaces' },
    'skillsImport.check.title': { text: 'Security check' },
    'skillsImport.check.sub': { text: 'Every file is read on the server before anything is written. No model call.' },
    'skillsImport.check.toLookAt': { text: '{n} to look at' },
    'skillsImport.row.look': { text: 'Look closely: {what}' },
    'skillsImport.row.found': { text: '{label}: {n} found' },
    'skillsImport.row.none': { text: '{label}: none found' },
    'skillsImport.label.scripts': { text: 'Scripts' },
    'skillsImport.label.network': { text: 'Network calls' },
    'skillsImport.label.destructive': { text: 'Destructive shell' },
    'skillsImport.label.secrets': { text: 'Reads secrets' },
    'skillsImport.label.decode': { text: 'Decode and run' },
    'skillsImport.label.hidden': { text: 'Hidden text or instructions to override the agent' },
    'skillsImport.what.network': { text: 'network call' },
    'skillsImport.what.networks': { text: 'network calls' },
    'skillsImport.what.destructive': { text: 'destructive shell' },
    'skillsImport.what.secrets': { text: 'reads secrets' },
    'skillsImport.what.decode': { text: 'decode and run' },
    'skillsImport.what.hidden': { text: 'hidden text or instructions to override the agent' },
    'skillsImport.item.network': { text: '{tool} to an external host ({host})', cli: '{tool} to {host} (an external host)' },
    'skillsImport.item.networkCall': { text: '{tool} call' },
    'skillsImport.item.destructive': { text: 'runs {command}' },
    'skillsImport.item.secret': { text: 'reads {name}' },
    'skillsImport.item.decode': { text: 'decodes and runs code ({code})' },
    'skillsImport.item.zeroWidth': { text: 'zero-width characters' },
    'skillsImport.item.tagChars': { text: 'invisible tag characters' },
    'skillsImport.item.bidi': { text: 'text direction controls' },
    'skillsImport.item.comment': { text: 'an HTML comment' },
    'skillsImport.item.override': { text: 'tells the agent "{phrase}"' },
    'skillsImport.item.more': { text: '…and {n} more' },
    // The tick box, Import and Replace, and what an import says when done
    'skillsImport.accept': { text: 'I reviewed the licence and the check, and I take responsibility for this skill.' },
    'skillsImport.import': { text: 'Import {name}' },
    'skillsImport.replace': { text: 'Replace {name} ({from} → {to})' },
    'skillsImport.replaceNote': { text: '{name} is already imported from {repo} @ {from}. Replacing writes every file of the new version into {dir}.' },
    'skillsImport.imported': { text: 'Imported {name} into {dir} · {repo} @ {sha}' },
    'skillsImport.replaced': { text: 'Replaced {name} ({from} → {to}) · {dir} · {repo} @ {to}' },
    // The name field (a name clash)
    'skillsImport.name.label': { text: 'Name' },
    'skillsImport.name.hint': { text: 'Imported as skills/<name>/. Lowercase letters, numbers and dashes.' },
    'skillsImport.name.hintTool': { text: 'Imported as tools/<name>/. Lowercase letters, numbers and dashes.' },
    'skillsImport.name.bad': { text: 'A name is lowercase letters, numbers and dashes (at most 64).' },
    // The server's refusals
    'skillsImport.nameTaken': { text: 'A skill called {name} already exists; choose another name.', cli: 'A skill called {name} already exists; choose another name' },
    'skillsImport.nameTakenTool': { text: 'A tool called {name} already exists; choose another name.', cli: 'A tool called {name} already exists; choose another name' },
    'skillsImport.tooLarge': { text: 'Too large to import: {files} files, {size}. A skill can have at most {maxFiles} files and {maxSize}.', cli: 'Too big to import: {files} files, {size}. A skill can have at most {maxFiles} files and {maxSize}.' },
    'skillsImport.tooLargeTool': { text: 'Too large to import: {files} files, {size}. A tool can have at most {maxFiles} files and {maxSize}.', cli: 'Too big to import: {files} files, {size}. A tool can have at most {maxFiles} files and {maxSize}.' },
    // the one "no SKILL.md" rule: browse's notice and import's refusal say it the same way
    'skillsImport.noSkillMdIn': { text: "No SKILL.md in {path}/. A skill's folder needs a SKILL.md with a name and description." },
    'skillsImport.noToolMdIn': { text: "No TOOL.md in {path}/. A tool's folder needs a TOOL.md with a name and description." },
    'skillsImport.notAccepted': {
      text: 'Tick "I reviewed the licence and the check, and I take responsibility for this skill." to import.',
      cli: 'Run again with --accept-responsibility to import.',
      sdk: 'Import needs acceptResponsibility: true, saying the person reviewed the licence and the check and takes responsibility for this skill.',
    },
    'skillsImport.toolsOfficialOnly': { text: 'Only the official repository offers tools; third-party sources offer skills.' },
    'skillsImport.notGithub': { text: 'Paste a link to a public GitHub repository or folder, like https://github.com/owner/repo/tree/main/skills/name.' },
    'skillsImport.repoNotFound': { text: 'No public GitHub repository {repo}.' },
    'skillsImport.versionNotFound': { text: 'No version {version} in {repo}.' },
    'skillsImport.skillNotFound': { text: 'No skill {skill} in {repo}.' },
    'skillsImport.githubLimit': { text: "GitHub's limit for this server is used up (60 calls an hour without a token). Try again later." },
    'skillsImport.githubUnreachable': { text: 'GitHub could not be reached from this server. Try again later.' },
    // Sizes, counts and how long ago a commit was made
    'skillsImport.size.kb': { text: '{n} KB' },
    'skillsImport.size.mb': { text: '{n} MB' },
    'skillsImport.n.file': { text: '1 file' },
    'skillsImport.n.files': { text: '{n} files' },
    'skillsImport.n.script': { text: '1 script' },
    'skillsImport.n.scripts': { text: '{n} scripts' },
    'skillsImport.n.skill': { text: '1 skill' },
    'skillsImport.n.skills': { text: '{n} skills' },
    'skillsImport.n.tool': { text: '1 tool' },
    'skillsImport.n.tools': { text: '{n} tools' },
    'skillsImport.ago.today': { text: 'today' },
    'skillsImport.ago.hour': { text: '1 hour ago' },
    'skillsImport.ago.hours': { text: '{n} hours ago' },
    'skillsImport.ago.day': { text: '1 day ago' },
    'skillsImport.ago.days': { text: '{n} days ago' },
    'skillsImport.ago.week': { text: '1 week ago' },
    'skillsImport.ago.weeks': { text: '{n} weeks ago' },
    'skillsImport.ago.month': { text: '1 month ago' },
    'skillsImport.ago.months': { text: '{n} months ago' },
    'skillsImport.ago.year': { text: '1 year ago' },
    'skillsImport.ago.years': { text: '{n} years ago' },
    // The tag on an imported row (Skills, Tools, aka skills)
    'skillsImport.tag.imported': { text: 'Imported · {repo} @ {sha}' },
    'skillsImport.tag.official': { text: 'Official · @ {sha}' },
    // Settings › MCP with no server yet: the line after mcp.none (+ New tool imports Official tools)
    'mcp.noneImportHint': { text: 'Add one above; your own MCP serves the tools you import with + New tool.' },
  } satisfies Record<string, WordEntry>;
}
// ==== end: skills-import ====

// ==== section: cli-menu ====
// The `aka` screen's slash menu (cli-issues C2): the rows' words the command registry and the chats' lists
// don't already have. The CLI's only (the console has no slash menu). A function (hoisted), so WORDS above can take it in.
function cliMenuWords() {
  return {
    'cliMenu.noMatch': { text: 'no matching command' },
    'cliMenu.more': { text: '{n} more' },
    'cliMenu.exit': { text: 'leave' },
    // the builder chat's own list (aka agent <name> edit, aka agent new <name>)
    'cliMenu.builder.attach': { text: 'send a text file to the builder' },
    'cliMenu.builder.new': { text: 'start the builder conversation over' },
  } satisfies Record<string, WordEntry>;
}
// ==== end: cli-menu ====
