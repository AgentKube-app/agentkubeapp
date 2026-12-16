// MCP sign-in: the scopes an AI app (Claude, Claude Code, ChatGPT, Codex) may ask for, one list for the sign-in server, the
// console, the CLI and the SDK. A scope narrows what the app may do; the person's role still decides.
export const OAUTH_SCOPES = [
  'account:read', 'agents:read', 'agents:write', 'agents:run', 'inbox:read', 'inbox:decide', 'monitor:read', 'gateways:write', 'members:write', 'org:settings:read',
] as const;
export type OAuthScope = (typeof OAUTH_SCOPES)[number];
export const isOAuthScope = (s: unknown): s is OAuthScope => typeof s === 'string' && (OAUTH_SCOPES as readonly string[]).includes(s);
/** What apps may ask for in an organization whose Owner never changed the list ("What apps may ask for"): running agents
 *  (model credits), changing gateways, managing members and groups and reading organization settings stay off until an
 *  Owner ticks them. */
export const OAUTH_DEFAULT_SCOPES: readonly OAuthScope[] = ['account:read', 'agents:read', 'agents:write', 'inbox:read', 'inbox:decide', 'monitor:read'];
