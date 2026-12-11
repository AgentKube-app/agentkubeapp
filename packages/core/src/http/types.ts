// The shapes the SDK and the console both read, written once (each side re-exports them under its own names).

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
