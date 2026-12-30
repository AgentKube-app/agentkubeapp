// The shapes the SDK and the console both read, written once (each side re-exports them under its own names).
import type { TeamWorkerReport } from '@agentkubeapp/spec';

// ---- a conversation's settings, models and context --------------------------------------------------------------------
export type HarnessMode = 'auto' | 'manual' | 'plan';
export type Effort = 'low' | 'standard' | 'high';
/** A conversation's settings from the message box (PATCH /api/sessions/:id/settings): unset means the agent's own. */
export interface SessionSettings { model?: string; effort?: Effort; mode?: HarnessMode; folder?: string }
/** A model in providers.yaml, as the picker lists it (`provider/model`). */
export interface ModelChoice { id: string; provider: string; model: string }
/** Token counts of a set of model calls; `input` is new input (not read from or written to the cache). Dollars are
 *  estimates for priced calls. `tokens`: all of them together, from the server. */
export interface ContextUsageCounts { calls: number; input: number; cacheRead: number; cacheWrite: number; output: number; cost?: number; noCache?: number; unpriced?: number; tokens?: number }
export type ContextClear = 'results' | 'files' | 'transcript' | 'all';
/** A file sent with a message: the name, its type and the bytes in base64. */
export interface Upload { name: string; type: string; data: string }

// ---- files ------------------------------------------------------------------------------------------------------------
/** The server's one answer to "how do I show this file?" (a conversation's file or a repository file). */
export interface ViewAnswer {
  name: string;
  kind: 'text' | 'markdown' | 'table' | 'image' | 'pdf' | 'video' | 'audio' | 'html' | 'tree' | 'site' | 'download';
  /** What to fetch to show it (an API path), or a site's preview link (http…). */
  link: string;
  note: string; type: string; renderer: string; mode: string; size: number;
  /** The original bytes (an API path). */
  download: string;
  language?: string; encoding?: string; frontMatter?: boolean; cached?: boolean;
  entries?: Array<{ name: string; size: number; dir: boolean; view?: string }>;
  /** A zip a person sent holds a website: no link was made. The question to ask them, and its two buttons; the same view
   *  asked again with their yes (`openSite`) answers the site's link. */
  siteOffer?: { title: string; text: string; open: string; files: string };
  skipped?: Array<{ renderer: string; why: string }>;
}
/** An agent's last change as the Committed line shows it (file, who and version where the store keeps history). */
export interface AgentLastChange { file: string; by?: string; version?: string; at: string }

// ---- the gateway ------------------------------------------------------------------------------------------------------
/** Where a tool runs: AgentKubeApp (hosted) or the customer's gateway. */
export type ToolPlace = 'hosted' | 'connector';
/** The default and each tool's own choice. */
export interface GatewayPlacement { default: ToolPlace; tools: Record<string, ToolPlace> }

// ---- single sign-on (the client secret is write-only: `secret` says only whether one is set) --------------------------
export interface SsoView {
  configured: boolean;
  provider?: string; clientId?: string; tenant?: string; issuer?: string | null; domains?: string[]; require?: boolean; join?: boolean;
  defaultRole?: string; groupsClaim?: string; directory?: string | null; secret?: { set: boolean; at?: string }; updated?: string; by?: string;
  signin?: string; providers?: string[]; directories?: string[];
  [k: string]: unknown;
}
export interface SsoInput { provider?: string; tenant?: string; issuer?: string; clientId?: string; clientSecret?: string; domains?: string[]; require?: boolean; join?: boolean; defaultRole?: string; groupsClaim?: string }
export interface SsoCheck { check: string; ok: boolean; detail?: string }
export interface SsoTest { ok: boolean; checks: SsoCheck[]; signin?: string; [k: string]: unknown }
/** The directory groups teams may take members from. */
export interface SsoGroups { directory: string | null; groups: Array<{ id: string; ref: string; added: string; by: string; name?: string }>; [k: string]: unknown }
/** Directory groups found by name; `listed`: already on the syncable list. */
export interface SsoGroupSearch { directory: string | null; groups: Array<{ id: string; ref: string; name: string; description?: string; listed: boolean }>; [k: string]: unknown }
/** An app whose sign-in tokens the embedded builder takes (SSO pass-through). */
export interface TrustedApp { app: string; added: string; by: string }
export interface TrustedAppsView { apps: TrustedApp[]; sso: boolean; app?: string }

// ---- MCP sign-in: Settings › Models and providers › Connected apps and the "AI apps allowed" switch (hosted; the same for console, CLI, SDK) ----
/** The scopes an AI app may ask for (spec's one list). */
export { OAUTH_SCOPES, type OAuthScope } from '@agentkubeapp/spec';
/** The organization's switch: on or off, the scopes apps may ask for, who set it, the Owners to ask, who may do what. */
export interface AiAppsView {
  org?: { id: string; name: string };
  allowed: boolean; scopes_allowed: string[]; scopes?: string[]; set_by?: string; set_at?: string; owners?: string[];
  can_change?: boolean; can_see_all?: boolean;
  /** GET only: the organization's live connections and the people they belong to. */
  connections?: number; people?: number;
  [k: string]: unknown;
}
/** One connection: an app signed in as a person. `email`, `role` only in the Owner's and Admin's all-connections list. */
export interface ConnectedApp { id: string; app: string; client_id: string; client_host?: string; scopes: string[]; connected: string; last_used: string; email?: string; role?: string; role_label?: string; [k: string]: unknown }
/** `mcp_url`: the server address AI apps add (the site's `<public origin>/mcp`, as its protected-resource metadata); an
 *  older server does not send it. */
export interface ConnectedAppsView extends AiAppsView { all?: boolean; apps: ConnectedApp[]; mcp_url?: string }
export interface ConnectedAppRevoked { revoked: { id: string; app: string; email: string } }
/** PUT /api/org/ai-apps's answer: `removed` connections (of `people`) when turned off. */
export interface AiAppsChanged { allowed: boolean; scopes_allowed: string[]; removed?: number; people?: number; [k: string]: unknown }

// ---- block: skills-import ----
// Skills import: what GET /api/skills/sources, POST /api/skills/browse and POST /api/skills/import
// answer. The server computes all of it (sources, versions, files, licence, the security check, the limits); every text in
// these answers is from words.ts ('sdk'), and a surface shows its own wording of the same words from the ids and numbers.
//
// Words (one interface; additive): beside each text the answer carries the same message as a WordRef, words.ts's key
// and its values (a value may itself be a WordRef). A surface shows it with spec's wordOf(ref, 'console' | 'cli'), never
// mapping kinds, reasons or ids to keys itself: findings (`SkillCheckItem.word`), rows (`SkillCheckRow.word`, `.label`),
// every refusal (`SkillImportRefusal.word`, beside `error`), the Replace note and button (`replaces.word`, `.buttonWord`),
// the button (`buttonWord`), browse's notice, counts and empty lists (`noticeWord`, `found`), a too-large folder
// (`SkillFound.word`), and the sources' headings, lines and footer (`word`, `noteWord`, `officialWord`, `officialNoteWord`,
// `footerWord`).
/** A message by words.ts key and values (spec's WordRef): shown with wordOf(ref, surface). */
export interface WordRef { key: string; vars?: { readonly [name: string]: string | number | WordRef } }
export type SkillImportKind = 'skill' | 'tool';
/** `note: 'copilot'`: the line under the repository is words.ts's skillsImport.source.copilot (`noteWord`). Official's
 *  `noteWord`: "skills and tools". */
export interface SkillSourceInfo { id: string; name: string; repo: string; kinds: SkillImportKind[]; note?: 'copilot'; noteWord?: WordRef }
export interface SkillSourcesAnswer {
  /** AgentKubeApp's own repository (skills and tools); null when the server has none set (`officialNote` says so). */
  official: SkillSourceInfo | null;
  /** The Official group's heading. */
  officialWord?: WordRef;
  officialNote?: string;
  officialNoteWord?: WordRef;
  /** Each group by its id, with its heading (`word`: words.ts's skillsImport.group.<id>). */
  thirdParty: Array<{ group: 'vendors' | 'thirdParty'; word?: WordRef; sources: SkillSourceInfo[] }>;
  /** How many sources in all. */
  count: number;
  limits: { maxFiles: number; maxBytes: number };
  noteFile: string;
  /** The line under the sources: any other public GitHub link works too. */
  footerWord?: WordRef;
}
/** A refused call's body (400, 404, 409, 429, 502): `error` in the SDK's words, `word` the same message, `reason` its id
 *  ('not a GitHub link', 'tools official only', 'no repository', 'no version', 'no skill', 'no SKILL.md', 'too large',
 *  'bad name', 'name taken', 'responsibility not accepted', 'github limit', 'github unreachable'). A 409 and a
 *  'responsibility not accepted' carry the check (SkillImportView) too; 'too large' its files, bytes and limits. */
export interface SkillImportRefusal { error: string; word?: WordRef; reason: string; files?: number; bytes?: number; limits?: { maxFiles: number; maxBytes: number }; path?: string }
/** A version: a branch, tag or commit, pinned to its commit. `text`: "main @ a1b2c3d (3 days ago)". */
export interface SkillVersion { ref?: string; sha: string; short: string; date?: string; text: string; defaultBranch?: true; tag?: true; latest?: boolean }
export interface SkillBrowseRequest { url: string; kind?: SkillImportKind }
/** One folder found: its name (the folder's), its SKILL.md name and description, its files and size. */
/** `tooLarge`: `error` says so, `word` the same message (the skill's or the tool's limits). */
export interface SkillFound { name: string; title: string; path: string; description: string; files: number; bytes: number; size: string; tooLarge?: true; error?: string; word?: WordRef }
export interface SkillBrowseAnswer {
  repo: string; official: boolean; kinds: SkillImportKind[]; url: string; path?: string;
  versions: { latest: SkillVersion; picked?: SkillVersion; tags: SkillVersion[] };
  skills?: SkillFound[]; tools?: SkillFound[]; moreSkills?: number; moreTools?: number;
  /** The link's folder holds no SKILL.md (the repository's skills are listed instead): the one "no SKILL.md" rule. */
  notice?: string;
  noticeWord?: WordRef;
  /** Each list's heading ("Skills found (6)"; the CLI "6 skills", "1 skill"), and the line when it is empty. */
  found?: { skills?: WordRef; tools?: WordRef; noneSkills?: WordRef; noneTools?: WordRef };
  truncated?: true;
  limits: { maxFiles: number; maxBytes: number };
}
export interface SkillImportRequest {
  url: string;
  /** The folder in the repository (browse's `path`) or its name; absent: the link's folder. */
  skill?: string;
  /** A tag, branch or commit; absent: the link's, else the default branch's latest. */
  version?: string;
  /** The name to import as (skills/<name>/); absent: the folder's. */
  name?: string;
  kind?: SkillImportKind;
  dryRun?: boolean;
  /** Third party only: the person reviewed the licence and the check and takes responsibility. */
  acceptResponsibility?: boolean;
}
export type SkillCheckRowId = 'scripts' | 'network' | 'destructive' | 'secrets' | 'decode' | 'hidden';
/** One finding. `word`: its message, for every kind (a script of the scripts row is its `file` and has none). */
export interface SkillCheckItem { file: string; line?: number; text: string; word?: WordRef; kind?: string; tool?: string; host?: string; name?: string; command?: string; code?: string; phrase?: string }
/** One row: `word` its title ("Look closely: 3 scripts", "Network calls: none found"), `label` its label. */
export interface SkillCheckRow { id: SkillCheckRowId; look: boolean; n: number; title: string; word?: WordRef; label?: WordRef; items: SkillCheckItem[]; more?: number }
export interface SkillLicence { official?: true; found?: boolean; file?: string; path?: string; where?: 'folder' | 'repository'; text: string; notice?: string; content?: string }
/** The check (a dry run, a 409 name clash, a 400 without the acceptance): what would be written and what was found. */
export interface SkillImportView {
  official: boolean; kind: SkillImportKind; repo: string; path: string; name: string; dir: string; title: string;
  version: SkillVersion;
  files: { count: number; bytes: number; text: string; list: Array<{ path: string; bytes: number; binary?: true }> };
  licence: SkillLicence;
  check: { title: string; rows: SkillCheckRow[]; look: number; lookText?: string };
  accept: { needed: boolean; text?: string };
  /** "Import pdf" or "Replace pdf (a1b2c3d → e4f5g6h)"; `buttonWord` the same message. */
  button: string;
  buttonWord?: WordRef;
  /** The same source again: the Replace note (`text`, `word`) and button (`button`, `buttonWord`). */
  replaces?: { name: string; from: string; to: string; fromCommit: string; text: string; word?: WordRef; button: string; buttonWord?: WordRef };
  limits: { maxFiles: number; maxBytes: number };
}
/** The source note an import writes beside the skill, as the answer and the Skills list rows carry it. */
export interface SkillSourceRow { source: 'official' | 'third-party'; repo: string; path: string; commit: string; ref?: string; kind: SkillImportKind; importedBy: string; importedAt: string; short: string; tag: string }
export interface SkillImportDone {
  ok: true; name: string; kind: SkillImportKind; dir: string; official: boolean; repo: string; path: string; commit: string; written: string[];
  source: SkillSourceRow; replaced?: { from: string; to: string }; message: string;
}
/** A dry run's answer, or the import's. */
export type SkillImportAnswer = (SkillImportView & { ok: true; dryRun: true }) | SkillImportDone;
// ---- end: skills-import ----

// ---- block: s4a-webhooks ----
// Outbound webhooks (G2): the endpoints (never their secrets) and the delivery log, as GET/POST/PATCH /api/webhooks… answer.
/** One endpoint. `previousSecretUntil`: while a rotated secret still signs. */
export interface WebhookEndpointInfo { id: string; url: string; events: string[]; description?: string; enabled: boolean; created: string; updated: string; /** While a rotated secret still signs. */ previousSecretUntil?: string }
export interface WebhooksView { events: Array<{ type: string; text: string }>; endpoints: WebhookEndpointInfo[] }
/** Create and rotate: the secret is in this answer only. */
export interface WebhookSecretAnswer { endpoint: WebhookEndpointInfo; secret: string; note: string }
export interface WebhookAttemptInfo { at: string; ms: number; status?: number; error?: string }
/** One delivery; `event` is the body sent ({ id, type, created, data }). */
export interface WebhookDeliveryInfo { id: string; endpoint: string; event: { id: string; type: string; created: string; data: Record<string, unknown> }; state: 'pending' | 'delivered' | 'failed'; attempts: WebhookAttemptInfo[]; created: string; nextAt?: string; redeliveryOf?: string; /** Its endpoint was removed (Redeliver is refused). */ endpointRemoved?: true }
export interface WebhookEndpointInput { url?: string; events?: string[]; description?: string; enabled?: boolean }
// ---- end: s4a-webhooks ----

// ---- a conversation that started in an AI app, continued in another app or here ----
/** One entry of the saved conversation: a message, a tool run, a switch of place, or where a message may be missing. */
export type AgentChatHistoryEntry =
  | { type: 'message'; from: 'person' | 'agent' | 'team'; name: string; where: string; ts: string; text: string; files?: string[] }
  | { type: 'tool'; tool: string; args: Record<string, string>; ok: boolean; output: string; ts: string }
  | { type: 'move' | 'missing'; text: string };
/** `earlier`: the older messages left out of a long conversation; `more` says how to read them. */
export interface AgentChatHistory { entries: AgentChatHistoryEntry[]; total: number; earlier: number; more?: string }
/** A reviewer's decision, recorded as a person's Inbox decision is, by the agent. */
export interface AgentReviewDecision { decision: 'approved' | 'changes'; note?: string; by: { agent: string } }
/** A chat linked to this one (a worker's or a reviewer's), its state and what it returned, and what it is doing now
 *  (`state`, `activity`, `toolRuns`, `waiting`; an older server does not send them). */
export interface AgentChatLinked extends TeamWorkerReport { conversation: string; agent: string; status: string; step?: number; item?: string; result?: string; error?: string; decision?: AgentReviewDecision }
/** Where a conversation that started in an app is now, its switches (`at`: the message it came before), where a message may
 *  be missing, and the two ways to continue it. On GET /api/sessions/:id as `chat`, and in the reload's answer. */
export interface AgentChatView {
  startedIn: string;
  place: { where: 'app' | 'here'; app?: string; by: string; since: string };
  moves: Array<{ where: 'app' | 'here'; app?: string; by: string; ts: string; at: number; text: string }>;
  gaps: number[];
  choices: { app: { name: string; account: string; autoSave: boolean }; here: { allowed: boolean; model?: string; reason?: string } };
}
