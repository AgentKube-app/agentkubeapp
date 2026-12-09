// G4 (H2): how the embedded builder (`<agent-builder>`) on another site signs a person in. The rules and words in
// one place for the server, the hosted frontend, the element, the SDK (@agentkubeapp/core) and the CLI.
//
// The builder shows only when the page gives BOTH:
//   - the organization's public key (`pk="pk_…"`): safe in a page. It names the organization's builder embed and works only
//     from the allowed origins (Domain restrictions, never a bare `*`); by itself it does nothing. An Owner rotates it
//     (`aka keys embed rotate`), and the old one stops at once (with every builder token made with it);
//   - a person's builder token: our own short-lived token (`awt_…`, audience `builder`, 15 minutes), from the pop-up
//     sign-in, from the host app's own single sign-on token (SSO pass-through, the organization's trusted apps), or minted by
//     the host's server with an `api` key (POST /api/widget/tokens `{ audience: 'builder' }`).
// The person then acts with their own role, as in the console. No API key is ever taken from a browser on the builder's routes.
//
// M6: every token says who it is for (`aud`): a widget token (the support widget's signed-in user) never opens the builder,
// and a builder token never opens the widget.

/** Who a token is for. Absent on a token made before audiences: `widget`. */
export type TokenAudience = 'widget' | 'builder';
export const TOKEN_AUDIENCES: readonly TokenAudience[] = ['widget', 'builder'];
/** The audience asked for (absent: widget), or null when it is not one. */
export function tokenAudience(v: unknown): TokenAudience | null {
  if (v === undefined || v === null || v === '') return 'widget';
  return v === 'widget' || v === 'builder' ? v : null;
}
export const TOKEN_AUDIENCE_ERROR = 'audience is widget (the support widget, the default) or builder (the embedded builder)';
/** A token used where its audience does not open. */
export const tokenWrongAudience = (want: TokenAudience): string => (want === 'builder'
  ? 'This token is for the support widget, not the builder. The builder needs a builder token (sign in, or mint one with audience builder).'
  : 'This token is for the embedded builder, not the widget. Mint a widget token for the widget.');

/** Our builder token's life: 15 minutes (refreshed by a new exchange before it ends). */
export const BUILDER_TOKEN_MINUTES = 15;

/** The organization's public key for the embedded builder. */
export const EMBED_KEY_PREFIX = 'pk_';
export const EMBED_KEY_PATTERN = /^pk_[a-z0-9][a-z0-9-]{0,62}_[A-Za-z0-9_-]{24,64}$/;
export const isEmbedKey = (v: unknown): v is string => typeof v === 'string' && EMBED_KEY_PATTERN.test(v);
/** The snippet's placeholder until the organization has a public key (embedding turned on makes one). */
export const BUILDER_PK_PLACEHOLDER = 'YOUR_PUBLIC_KEY';

/** The builder snippet: builder.js from the runtime's embed base and one `<agent-builder>` with the public key. No secret. */
export function builderEmbedSnippet(base: string, o: { pk?: string; agent?: string } = {}): string {
  const q = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const attrs = [`runtime="${q(base)}"`, `pk="${q(o.pk || BUILDER_PK_PLACEHOLDER)}"`, o.agent ? `agent="${q(o.agent)}"` : ''].filter(Boolean).join(' ');
  return `<script src="${q(base)}/builder.js"></script>\n<agent-builder ${attrs}></agent-builder>`;
}
/** The line under the snippet. */
export const BUILDER_PK_NOTE = 'The public key is safe in your page: it works only from your allowed origins and does nothing by itself. Each person signs in (the builder\'s Sign in button, your app\'s single sign-on token, or a token your server mints) and acts with their own role.';
/** What turning embedding on opens (the CLI's y/N). */
export const EMBED_ON_EXPOSES_PK = 'Turning embedding on lets pages on your allowed origins show the builder with your public key. Each person still signs in and acts with their own role; nothing is done as a key.';

/** Rotating the public key (an Owner only). */
export const EMBED_ROTATE_QUESTION = 'Rotate the builder\'s public key? Pages with the old key stop showing the builder, and every builder token made with it stops at once.';
export const EMBED_ROTATED = 'New public key made; the old one no longer works.';
export const EMBED_ROTATE_OWNER_ONLY = 'Rotating the builder\'s public key needs the Owner role.';
export const EMBED_NO_KEY = 'No public key yet: turn embedding on (aka keys embed on) to make one.';
/** N7: the allowed origins, the Disable domain restrictions switch, embedding the builder and its public key change only
 *  by an Owner (the API, the CLI and runtime.yaml through the files API); an Admin still reads them. */
export const EMBED_SETTINGS_OWNER_ONLY = 'Changing the allowed origins, domain restrictions or embedding the builder needs the Owner role.';

/** N7: the origins the builder (its CORS, the token exchange and the pop-up sign-in) answers: exact ones only,
 *  `https://host[:port]`, and `http://localhost[:port]` / `http://127.0.0.1[:port]` for local development. A pattern
 *  (`https://*.example.com`), a bare `*` or another `http://` origin never opens the builder (the widget's own rules stay). */
const BUILDER_EXACT_ORIGIN = /^(https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*|http:\/\/(localhost|127\.0\.0\.1))(:\d{1,5})?$/;
export const isBuilderExactOrigin = (o: string): boolean => BUILDER_EXACT_ORIGIN.test(o.trim().toLowerCase());

/** The builder's refusals (the same words on every surface). */
export const BUILDER_KEY_REFUSED = 'The embedded builder no longer takes an API key from a page. Give it your public key (pk="pk_…") and let each person sign in.';
export const BUILDER_PK_INVALID = 'This public key is not the organization\'s current one (it may have been rotated). Copy the snippet again: aka keys embed snippet.';
export const BUILDER_ORIGIN_NOT_ALLOWED = 'This site may not open the builder: add it to the allowed origins (aka keys origins add <origin>) and turn embedding on (aka keys embed on).';
export const BUILDER_SIGNIN_NEEDED = 'Sign in to use the builder.';
export const BUILDER_TOKEN_INVALID = 'This builder token is not valid. Sign in again.';
export const BUILDER_TOKEN_FORBIDDEN = 'A builder token only opens the embedded builder: its chats and what it reads and saves.';
export const BUILDER_TOKEN_ENDED = 'Your builder sign-in has expired. Sign in again (or let the page pass a new token).';
export const BUILDER_EXCHANGE_LIMITED = 'Too many builder sign-ins from this public key. Try again in a minute.';
export const BUILDER_CHATS_LIMITED = 'Too many new builder chats from this public key. Try again in a few minutes.';
export const BUILDER_EXCHANGE_BODY = 'body needs { pk } and one of { idToken } (your app\'s single sign-on token) or { token } (a builder token to refresh)';
export const BUILDER_PASSTHROUGH_UNAVAILABLE = 'Signing in with your app\'s own token is not available on this runtime; use the Sign in button or a token your server mints.';
/** How often the builder may exchange tokens / start chats per public key. */
export const BUILDER_EXCHANGE_LIMIT = { max: 60, windowMs: 60_000 } as const;
export const BUILDER_CHAT_LIMIT = { max: 30, windowMs: 10 * 60_000 } as const;

/** The pop-up sign-in's message to the page that opened it (postMessage to the exact allowed origin only). */
export const BUILDER_SIGNIN_MESSAGE = 'agentkube-builder-token';
/** The pop-up's state and nonce: the element makes them; the pop-up echoes them; anything else is ignored. */
export const BUILDER_SIGNIN_STATE = /^[A-Za-z0-9_-]{16,128}$/;

/** SSO pass-through: the apps whose sign-in tokens the organization trusts (their audience, an app/client id). Owner only. */
export const TRUSTED_APP_PATTERN = /^[A-Za-z0-9._:/-]{1,200}$/;
export const TRUSTED_APP_ERROR = 'app is the application (client) id the host app\'s tokens are issued for (their audience)';
export const TRUSTED_APPS_OWNER_ONLY = 'Trusted apps · needs the Owner role';
export const trustedAppAddedText = (app: string) => `Trusted ${app}: its users' sign-in tokens open the embedded builder.`;
export const trustedAppRemovedText = (app: string) => `No longer trusted: ${app}.`;
export const trustedAppAlreadyText = (app: string) => `${app} is trusted already.`;
export const trustedAppNotListedText = (app: string) => `${app} is not a trusted app.`;
export const NO_TRUSTED_APPS = 'No trusted apps: the embedded builder signs people in with its own Sign in button (or a token your server mints).';
