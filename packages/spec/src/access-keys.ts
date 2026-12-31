// Capability 22, Keys and access: the rules and words of Settings › API keys and Settings › Domain restrictions, in one place
// for the server (the AccessKeys interface), the console and the CLI. The origin normalising and the duplicate check were the
// browser's (harness Access.tsx); the server applies them now, with the same words. Key security (step 2, S2-63): the server
// keeps secret keys sealed, lists every key masked with its id, and revokes by id.
// Some of the words are entries of the words file (words.ts, section account-keys-teams-gallery); their names here stay.
import { words } from './words.js';
import { cutEnd } from './linear.js';

/** `builder`: the embedded builder's key (`<agent-builder key="…">`): the builder chat and what the element reads to show it,
 *  nothing else. A secret key, shown once, like `mcp` and `api`; an `api` key never reaches the builder.
 *  `full`: full access, everything an Owner can do through /api/* except managing API keys (create, revoke, origins, the
 *  keys list). Only an Owner makes one, it always expires (FULL_KEY_DAYS_DEFAULT, at most FULL_KEY_DAYS_MAX), and it acts
 *  with the Owner role. */
export type AccessKeyScope = 'widget' | 'mcp' | 'api' | 'builder' | 'full';
/** The scopes a key may have, in the console's pill order. */
export const KEY_SCOPES: readonly AccessKeyScope[] = ['widget', 'mcp', 'api', 'builder', 'full'];
/** The scope pills' words. */
export const KEY_SCOPE_LABELS: Record<AccessKeyScope, string> = { widget: 'widget', mcp: 'MCP', api: 'API', builder: 'builder', full: 'full access' };
export const isKeyScope = (s: unknown): s is AccessKeyScope => s === 'widget' || s === 'mcp' || s === 'api' || s === 'builder' || s === 'full';
/** The words a wrong scope is refused with: "widget, mcp, api, builder, full or all" (`all`: the four everyday scopes). */
export const KEY_SCOPES_TEXT = `${KEY_SCOPES.join(', ')} or all`;

/** "All scopes" (`aka keys create --scope all`): a convenience, not a new power. The four everyday scopes; never `full`. */
export const ALL_SCOPES: readonly AccessKeyScope[] = ['widget', 'mcp', 'api', 'builder'];
/** The word that asks for ALL_SCOPES. */
export const ALL_SCOPES_WORD = 'all';
/** Asked before an all-scopes key is made (the CLI's y/N; the console's amber warning). */
export const ALL_SCOPES_WARNING = 'This key can open chats from websites, call your MCP servers, run your agents and change them with the builder. Keep it secret; prefer one scope per use.';
/** Scopes as typed, `all` expanded to ALL_SCOPES (in order, each once). */
export function expandKeyScopes(scopes: readonly string[]): string[] {
  const out: string[] = [];
  for (const s of scopes) for (const x of s === ALL_SCOPES_WORD ? ALL_SCOPES : [s]) if (!out.includes(x)) out.push(x);
  return out;
}

/** A full-access key's lifetime in days: 90 unless asked, at most 365. */
export const FULL_KEY_DAYS_DEFAULT = 90;
export const FULL_KEY_DAYS_MAX = 365;
export const FULL_KEY_DAYS_ERROR = `A full-access key expires after 1 to ${FULL_KEY_DAYS_MAX} days (${FULL_KEY_DAYS_DEFAULT} unless you say).`;
/** The days a full key is asked for (absent: the default), or the refusal's words. */
export function fullKeyDays(v: unknown): { days: number; error?: undefined } | { days: null; error: string } {
  if (v === undefined || v === null || v === '') return { days: FULL_KEY_DAYS_DEFAULT };
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  return Number.isInteger(n) && n >= 1 && n <= FULL_KEY_DAYS_MAX ? { days: n } : { days: null, error: FULL_KEY_DAYS_ERROR };
}
/** Asked before a full-access key is made (the CLI's y/N; the console's red warning); `<date>` is its expiry. */
export const FULL_KEY_WARNING = 'Full access: this key can do almost everything an Owner can — change settings, members, roles and policy, run and change agents — except manage API keys. Treat it like an Owner\'s password; it expires on <date>.';
export const fullKeyWarning = (date: string) => FULL_KEY_WARNING.replace('<date>', date);
/** A full key's expiry: `days` after `from`, as YYYY-MM-DD (it stops working at the start of that day, UTC). */
export const fullKeyExpiry = (days: number, from = new Date()) => new Date(from.getTime() + days * 86_400_000).toISOString().slice(0, 10);
/** Whether a key with this expiry (YYYY-MM-DD) has expired at `now`. */
export const keyExpired = (expires: string | undefined, now = new Date()) => !!expires && now.toISOString().slice(0, 10) >= expires;
/** The server's refusals for full keys. */
export const FULL_KEY_OWNER_ONLY = 'Only an Owner can create a full-access key.';
export const FULL_KEY_NO_AGENTS = 'A full-access key is for every agent; leave its agents empty.';
export const FULL_KEY_ONLY = 'A full-access key has the full scope only; make other keys for the other scopes.';
export const keyExpiredText = (date: string) => `This API key expired on ${date}. Make a new one under Settings › API keys.`;

/** The one default label of a key created without one (the console showed "Key", the server wrote "key"). */
export const DEFAULT_KEY_LABEL = 'Key';
/** A key's label as created: trimmed, the default when empty. */
export const keyLabelOf = (label: unknown) => String(label ?? '').trim() || DEFAULT_KEY_LABEL;
/** The Agents column: the agents a key is limited to, or "all". */
export const keyAgents = (k: { agents: readonly string[] }) => (k.agents.length ? k.agents.join(', ') : words('keys.allAgents', 'console'));

/** Create key's refusal when the organization is not set (the console's line beside the faded Create). */
export const NO_ORG_FOR_KEY = words('keys.noOrg', 'console');
/** The server's 400 for the same case (unchanged). */
export const NO_ORG_FOR_KEY_ERROR = words('keys.noOrgError', 'console');
export const KEY_CREATED = 'Key created';
export const NEW_KEY_TITLE = 'Your new key · shown once';
export const NEW_KEY_NOTE = 'Copy it now. You won’t see it again.';
/** Revoke's question (the console's confirm; the CLI's y/N). */
export const revokeKeyQuestion = (label: string) => `Revoke the key ${label}? Sites using it stop working.`;
export const revokedKeyText = (label: string) => `Revoked ${label}`;
export const NO_SUCH_KEY = 'no such key';

/** A typed origin, normalised as the runtime expects it (scheme and host, no path or trailing slash): `https://` added
 *  when there is no scheme. */
export function normalizeOrigin(s: string): string {
  const t = String(s ?? '').trim();
  // S2-70: only a scheme ("https://", "http:") is the scheme alone, never "https://https:"; S2-71: the scheme and the host are
  // case-insensitive, so they are written in lower case ("HTTPS://X.example" is https://x.example); a path is kept for the
  // pattern to refuse
  const scheme = /^(https?):\/*$/i.exec(t);
  if (scheme) return `${scheme[1].toLowerCase()}://`;
  const m = /^(https?):\/\/(.*)$/i.exec(t);
  const [proto, rest] = m ? [m[1].toLowerCase(), m[2]] : ['https', t];
  const r = cutEnd(rest, '/');
  if (!r) return m ? `${proto}://` : '';
  const cut = r.indexOf('/');
  const host = cut < 0 ? r : r.slice(0, cut);
  return `${proto}://${host.toLowerCase()}${cut < 0 ? '' : r.slice(cut)}`;
}
/** Nothing to add: an empty box, or only the scheme (the console's Add origin does nothing then). */
export const isEmptyOrigin = (s: string) => { const o = normalizeOrigin(s); return !o || o === 'https://' || o === 'http://'; };
/** What runtime.yaml accepts as an origin. */
export const ORIGIN_PATTERN = /^https?:\/\/[^/\s]+$/;
export const notAnOriginText = (o: string) => `"${o}" is not an origin; use https://example.com or https://*.example.com`;
export const originAlreadyAllowedText = (o: string) => `${o} is already allowed`;
export const originNotListedText = (o: string) => `${o} is not an allowed origin`;
export const addedOriginText = (o: string) => `Added ${o}`;
export const removedOriginText = (o: string) => `Removed ${o}`;
export const ORIGIN_ADD_OR_REMOVE = 'Name an origin to add or remove: { add } or { remove }';
/** The Used by column (fixed). */
export const ORIGIN_USED_BY = 'widget, embed';
export const NO_ORIGINS_YET = 'No domains yet: any site can embed once it has a key, and without keys anyone can.';
/** The embedded builder's snippet carries a builder key (`<agent-builder key="…">`): this placeholder until the person
 *  pastes one, and the line under the snippet that says where to make it. */
export const BUILDER_KEY_PLACEHOLDER = 'YOUR_BUILDER_KEY';
export const BUILDER_KEY_NOTE = `Replace ${BUILDER_KEY_PLACEHOLDER} with a builder key: Settings › API keys › Create key, scope builder. It sits in your page, so put the builder only where the people you mean can open it.`;
/** G4: embedding the builder on other sites (runtime.yaml `access.embed_builder`). Off: builder.js is not served (hosted) and
 *  no other site's page may call the builder. On: the builder routes answer cross-origin calls from the allowed origins only
 *  (Domain restrictions, exact or `https://*.example.com`; never "any site"), with a builder key, never cookies. */
export const embedStatusText = (on: boolean) => (on ? 'Embedding the builder is on' : 'Embedding the builder is off');
/** What turning it on opens (the CLI's y/N). */
export const EMBED_ON_EXPOSES = 'Turning embedding on lets pages on your allowed origins open the builder with a builder key. Changes they apply are made as the signed-in user (a widget token) or as the key.';
/** Said while it is on and no origin is allowed: nothing can embed it yet. */
export const EMBED_NO_ORIGINS = 'No allowed origins yet: add the site that embeds the builder (aka keys origins add https://example.com).';
/** A builder chat tied to a signed-in user (a widget token, `<agent-builder token="…">` or `identify(token)`): what it
 *  applies is made as that user. Their token ended: apply waits for a new one. */
export const BUILDER_TOKEN_EXPIRED = 'The signed-in user\'s token for this builder chat has expired. Ask your server for a new one and pass it to the builder (the token attribute or identify(token)).';
/** One builder chat, one user: a token for someone else never takes it over. */
export const BUILDER_TOKEN_OTHER_USER = 'This builder chat belongs to another signed-in user; start a new builder chat.';
/** The builder snippet: builder.js from the runtime's embed base and one `<agent-builder>` with a builder key placeholder. */
export function embedBuilderSnippet(base: string, o: { agent?: string } = {}): string {
  const q = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const attrs = [`runtime="${q(base)}"`, `key="${BUILDER_KEY_PLACEHOLDER}"`, o.agent ? `agent="${q(o.agent)}"` : ''].filter(Boolean).join(' ');
  return `<script src="${q(base)}/builder.js"></script>\n<agent-builder ${attrs}></agent-builder>`;
}
export const NO_KEYS_YET = words('keys.none', 'console');

/** The enforce switch: the console's warning while it is off, which is what turning it off exposes. */
export const ENFORCE_OFF_WARNING = 'Domain restrictions are disabled: any site with a key can embed your agents. For development only.';
export const ENFORCE_OFF_EXPOSES = 'Turning domain restrictions off lets any site with a key embed your agents (keys are still required). For development only.';
export const enforceStatusText = (on: boolean) => (on ? 'Domain restrictions enabled' : 'Domain restrictions disabled');
