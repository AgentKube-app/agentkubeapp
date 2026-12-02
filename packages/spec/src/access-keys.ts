// Capability 22, Keys and access: the rules and words of Settings › API keys and Settings › Domain restrictions, in one place
// for the server (the AccessKeys interface), the console and the CLI. The origin normalising and the duplicate check were the
// browser's (harness Access.tsx); the server applies them now, with the same words. Key security (step 2, S2-63): the server
// keeps secret keys sealed, lists every key masked with its id, and revokes by id.

export type AccessKeyScope = 'widget' | 'mcp' | 'api';
/** The scopes a key may have, in the console's pill order. */
export const KEY_SCOPES: readonly AccessKeyScope[] = ['widget', 'mcp', 'api'];
/** The scope pills' words. */
export const KEY_SCOPE_LABELS: Record<AccessKeyScope, string> = { widget: 'widget', mcp: 'MCP', api: 'API' };
export const isKeyScope = (s: unknown): s is AccessKeyScope => s === 'widget' || s === 'mcp' || s === 'api';

/** The one default label of a key created without one (the console showed "Key", the server wrote "key"). */
export const DEFAULT_KEY_LABEL = 'Key';
/** A key's label as created: trimmed, the default when empty. */
export const keyLabelOf = (label: unknown) => String(label ?? '').trim() || DEFAULT_KEY_LABEL;
/** The Agents column: the agents a key is limited to, or "all". */
export const keyAgents = (k: { agents: readonly string[] }) => (k.agents.length ? k.agents.join(', ') : 'all');

/** Create key's refusal when the organization is not set (the console's line beside the faded Create). */
export const NO_ORG_FOR_KEY = 'Set the organization first (General and profile).';
/** The server's 400 for the same case (unchanged). */
export const NO_ORG_FOR_KEY_ERROR = 'set the organization id first (Settings › General)';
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
  const r = rest.replace(/\/+$/, '');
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
export const NO_KEYS_YET = 'No keys yet. Without a key or a domain restriction, anyone who finds the snippet can open sessions.';

/** The enforce switch: the console's warning while it is off, which is what turning it off exposes. */
export const ENFORCE_OFF_WARNING = 'Domain restrictions are disabled: any site with a key can embed your agents. For development only.';
export const ENFORCE_OFF_EXPOSES = 'Turning domain restrictions off lets any site with a key embed your agents (keys are still required). For development only.';
export const enforceStatusText = (on: boolean) => (on ? 'Domain restrictions enabled' : 'Domain restrictions disabled');
