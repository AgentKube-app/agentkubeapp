// MCP sign-in: the scopes an AI app (Claude, Claude Code, ChatGPT, Codex) may ask for, one list for the sign-in server, the
// console, the CLI and the SDK. A scope narrows what the app may do; the person's role still decides.
import { words, type WordKey, type WordSurface } from './words.js';

export const OAUTH_SCOPES = [
  'account:read', 'agents:read', 'agents:write', 'agents:run', 'inbox:read', 'inbox:decide', 'monitor:read', 'gateways:write', 'members:write', 'org:settings:read',
] as const;
export type OAuthScope = (typeof OAUTH_SCOPES)[number];
export const isOAuthScope = (s: unknown): s is OAuthScope => typeof s === 'string' && (OAUTH_SCOPES as readonly string[]).includes(s);
/** What apps may ask for in an organization whose Owner never changed the list ("What apps may ask for"): running agents
 *  (model credits), changing gateways, managing members and groups and reading organization settings stay off until an
 *  Owner ticks them. */
export const OAUTH_DEFAULT_SCOPES: readonly OAuthScope[] = ['account:read', 'agents:read', 'agents:write', 'inbox:read', 'inbox:decide', 'monitor:read'];

/** The MCP door's server instructions (sent in its initialize result): how an AI app works with AgentKube.app. */
export const mcpServerInstructions = (): string => words('account.aiAppInstructions', 'sdk');

/** A scope's short label ("Run your agents (uses model credits)"); an unknown scope as written. */
export const oauthScopeLabel = (scope: string): string => (isOAuthScope(scope) ? words(`oauthScope.short.${scope}` as WordKey, 'cli') : scope);

/** Why an AI app's call was refused for `scope`, in one message for the door, the site and the console: `org` when the
 *  organization's "What apps may ask for" does not allow it (`orgScopes`: that list, when known), else `signin` (the sign-in
 *  did not give it). The org message names the CLI line that keeps what is allowed today and adds the scope; without the
 *  console (`consoleOpen` false, ways-in.ts) it says who turns that on. */
export function aiAppScopeRefusal(scope: string, orgScopes?: readonly string[] | null, surface: WordSurface = 'sdk', consoleOpen = true): { reason: 'org' | 'signin'; text: string } {
  const label = oauthScopeLabel(scope);
  if (!orgScopes || orgScopes.includes(scope)) return { reason: 'signin', text: words('account.aiAppNeedsScope', surface, { label }) };
  if (!consoleOpen) return { reason: 'org', text: words('account.aiAppScopeOffNoConsole', surface, { label }) };
  const keep = new Set([...orgScopes, scope]);
  const scopes = OAUTH_SCOPES.filter((s) => keep.has(s)).join(',');
  return { reason: 'org', text: words('account.aiAppScopeOff', surface, { label, scopes }) };
}
