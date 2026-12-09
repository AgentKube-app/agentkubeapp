// G1, signed user identity in the widget: the rules and words of a widget token, in one place for the server
// (POST /api/widget/tokens, the session routes), the SDK (`widgetToken()`), the CLI (`aka keys token`) and the widget.
//
// A widget token is minted by the customer's server with an `api` key for one user's email, or by a signed-in person who may
// change Go live (from the CLI) for their own email only. It is signed by the runtime (HMAC-SHA256), lives 5 to 15 minutes,
// and carries no key material: the page passes it to the widget (`data-token`, `AgentKube.identify(token)` to refresh), so
// the conversation carries a verified user, and the widget's Inbox actions act as that user (never an `as` the page chose).
// Every use checks it again: the key that minted it still valid, and (where the runtime knows its members) the person who
// minted it still a member allowed to, and a member it was minted for still a member.

/** A widget token starts with this, so it is never taken for an API key (`ak_…`) or a CLI token (`aka_…`). */
export const WIDGET_TOKEN_PREFIX = 'awt_';
/** A widget token's shape: the prefix, a base64url body, a dot and a base64url signature. */
export const WIDGET_TOKEN_PATTERN = /^awt_[A-Za-z0-9_-]{16,4000}\.[A-Za-z0-9_-]{43}$/;
/** Whether a value looks like a widget token (its signature is the server's to check). */
export const isWidgetToken = (v: unknown): v is string => typeof v === 'string' && WIDGET_TOKEN_PATTERN.test(v);

/** A token's life in minutes: 10 unless asked, from 5 to 15. */
export const WIDGET_TOKEN_MINUTES_DEFAULT = 10;
export const WIDGET_TOKEN_MINUTES_MIN = 5;
export const WIDGET_TOKEN_MINUTES_MAX = 15;
export const WIDGET_TOKEN_TTL_ERROR = `A widget token lives ${WIDGET_TOKEN_MINUTES_MIN} to ${WIDGET_TOKEN_MINUTES_MAX} minutes (${WIDGET_TOKEN_MINUTES_DEFAULT} unless you say).`;
/** The minutes asked for (absent: the default), or the refusal's words. */
export function widgetTokenMinutes(v: unknown): { minutes: number; error?: undefined } | { minutes: null; error: string } {
  if (v === undefined || v === null || v === '') return { minutes: WIDGET_TOKEN_MINUTES_DEFAULT };
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  return Number.isInteger(n) && n >= WIDGET_TOKEN_MINUTES_MIN && n <= WIDGET_TOKEN_MINUTES_MAX ? { minutes: n } : { minutes: null, error: WIDGET_TOKEN_TTL_ERROR };
}

/** An email as a token names it: trimmed and lower case; null when it is not an email. */
export function widgetTokenEmail(v: unknown): string | null {
  const e = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return e.length <= 254 && /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[^\s@<>()[\],;:"]+$/.test(e) ? e : null;
}

/** The server's refusals and answers (the same words on every surface). */
export const WIDGET_TOKEN_EMAIL_ERROR = 'body needs { email }: the signed-in user the token is for';
export const WIDGET_TOKEN_AGENTS_ERROR = 'agents must be a list of agent names';
export const widgetTokenUnknownAgent = (a: string) => `no agent named "${a}"`;
export const widgetTokenKeyAgent = (a: string) => `this API key is not allowed the agent "${a}"`;
/** H3: a signed-in person mints a token for their own email only; any other user's needs an api key. */
export const WIDGET_TOKEN_OWN_EMAIL_ONLY = 'A signed-in person mints a widget token for their own email only. For another user, your server mints it with an api key (POST /api/widget/tokens).';
/** H3: how a change made with a key-minted token is attributed (builder commits, logs): never as the user alone. */
export const widgetTokenViaKey = (email: string, keyId: string) => `${email} via API key ${keyId}`;
/** N1: a key signs people in to the builder (`audience: 'builder'`) only with its "may sign people in to the builder"
 *  switch (`builder_signin`), off by default; only an Owner turns it on or off. The person then acts with their own role,
 *  never Owner or Admin through a key, and within the key's agents. */
export const KEY_BUILDER_SIGNIN_OFF = 'This API key may not sign people in to the builder. An Owner turns that on for the key: aka keys builder-signin <key id> on (PUT /api/access/keys/<id>/builder-signin { on: true }).';
export const KEY_BUILDER_SIGNIN_PRIVILEGED = 'An API key never signs in an Owner or Admin to the builder; they sign in themselves (the builder\'s Sign in button or your single sign-on).';
export const KEY_BUILDER_SIGNIN_NOT_MEMBER = 'An API key signs in to the builder only a member of the organization (they act with their own role).';
export const KEY_BUILDER_SIGNIN_ROLES_UNKNOWN = 'This runtime cannot check the person\'s roles (it needs sign-in and a licence), so an API key cannot sign them in to the builder.';
export const KEY_BUILDER_SIGNIN_OWNER_ONLY = 'Only an Owner lets an API key sign people in to the builder, or turns that off.';
export const KEY_BUILDER_SIGNIN_SCOPE = 'Only an api or full-access key can sign people in to the builder.';
export const KEY_BUILDER_SIGNIN_BODY = 'body needs { on: true } or { on: false }';
export const keyBuilderSigninText = (label: string, on: boolean) => (on ? `${label} may sign people in to the builder` : `${label} may no longer sign people in to the builder`);
/** A token the server cannot verify (bad signature, another organization's, its key revoked) or one that expired. */
export const WIDGET_TOKEN_INVALID = 'This widget token is not valid. Ask your server for a new one (POST /api/widget/tokens).';
export const WIDGET_TOKEN_EXPIRED = 'This widget token has expired. Ask your server for a new one and pass it with AgentKube.identify(token).';
export const widgetTokenAgentRefused = (agent: string) => `this widget token does not open the agent "${agent}"`;
/** identify on a conversation another user's token already signed. */
export const WIDGET_TOKEN_OTHER_USER = 'This conversation belongs to another signed-in user; start a new conversation.';
/** The Inbox routes a widget token may call (a token acts only as its own user). */
export const WIDGET_TOKEN_FORBIDDEN = 'A widget token only opens its user\'s Inbox items in the widget: list, read, pick and decide.';
export const widgetTokenAsRefused = (email: string) => `this widget token is for ${email}; the Inbox acts only as that user`;
