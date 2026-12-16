// MCP sign-in: the ten scopes AI apps may ask for, the defaults of "What apps may ask for", and each scope's words.
import { describe, expect, it } from 'vitest';
import { OAUTH_DEFAULT_SCOPES, OAUTH_SCOPES, isOAuthScope, words, type WordKey } from '../src/index.js';

describe('OAuth scopes', () => {
  it('ten, in the contract\'s order', () => {
    expect([...OAUTH_SCOPES]).toEqual(['account:read', 'agents:read', 'agents:write', 'agents:run', 'inbox:read', 'inbox:decide', 'monitor:read', 'gateways:write', 'members:write', 'org:settings:read']);
    for (const s of OAUTH_SCOPES) expect(isOAuthScope(s)).toBe(true);
    expect(isOAuthScope('admin:all')).toBe(false);
  });
  it('defaults: account:read, agents read and write, the Inbox and Monitor; not running agents, gateways, members or settings', () => {
    expect([...OAUTH_DEFAULT_SCOPES]).toEqual(['account:read', 'agents:read', 'agents:write', 'inbox:read', 'inbox:decide', 'monitor:read']);
    for (const s of ['agents:run', 'gateways:write', 'members:write', 'org:settings:read']) expect(OAUTH_DEFAULT_SCOPES).not.toContain(s);
    for (const s of OAUTH_DEFAULT_SCOPES) expect(OAUTH_SCOPES).toContain(s);
  });
  it('every scope has its short label and its line in Connected apps', () => {
    for (const s of OAUTH_SCOPES) {
      expect(words(`oauthScope.short.${s}` as WordKey, 'cli')).toBeTruthy();
      expect(words(`connectedAppsTab.scope.${s}` as WordKey, 'console')).toBeTruthy();
    }
    expect(words('oauthScope.short.agents:run' as WordKey, 'cli')).toBe('Run your agents (uses model credits)');
    expect(words('oauthScope.short.monitor:read' as WordKey, 'cli')).toBe('Monitor your workspace');
    expect(words('oauthScope.short.gateways:write' as WordKey, 'cli')).toBe('Manage your gateways');
    expect(words('oauthScope.short.members:write' as WordKey, 'cli')).toBe('Manage members and groups');
    expect(words('oauthScope.short.org:settings:read' as WordKey, 'cli')).toBe('See organization settings');
    expect(words('oauthScope.short.inbox:decide' as WordKey, 'cli')).toBe('Work your Inbox');
  });
});
