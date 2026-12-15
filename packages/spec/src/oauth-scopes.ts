// MCP sign-in: the scopes an AI app (Claude, Claude Code, ChatGPT, Codex) may ask for, one list for the sign-in server, the
// console, the CLI and the SDK. A scope narrows what the app may do; the person's role still decides.
export const OAUTH_SCOPES = ['account:read', 'agents:read', 'agents:write', 'inbox:read', 'inbox:decide'] as const;
export type OAuthScope = (typeof OAUTH_SCOPES)[number];
export const isOAuthScope = (s: unknown): s is OAuthScope => typeof s === 'string' && (OAUTH_SCOPES as readonly string[]).includes(s);
