// The key scopes (access-keys.ts): widget, mcp, api, builder (the embedded builder's key) and full (full access, expiring),
// plus `all`, the shorthand for the four everyday scopes. One list for the server, the console and the CLI.
import { describe, expect, it } from 'vitest';
import {
  ALL_SCOPES, ALL_SCOPES_WARNING, FULL_KEY_DAYS_DEFAULT, FULL_KEY_DAYS_MAX, FULL_KEY_WARNING, KEY_SCOPES, KEY_SCOPES_TEXT, KEY_SCOPE_LABELS,
  expandKeyScopes, fullKeyDays, fullKeyExpiry, fullKeyWarning, isKeyScope, keyExpired,
} from '../src/index.js';

describe('key scopes', () => {
  it('builder and full are scopes, after widget, mcp and api', () => {
    expect(KEY_SCOPES).toEqual(['widget', 'mcp', 'api', 'builder', 'full']);
    for (const s of KEY_SCOPES) expect(isKeyScope(s), s).toBe(true);
    for (const s of ['nope', '', 'Builder', 'admin', 'all', undefined, null, 1]) expect(isKeyScope(s), String(s)).toBe(false);
    expect(KEY_SCOPE_LABELS.builder).toBe('builder');
    expect(KEY_SCOPE_LABELS.full).toBe('full access');
    expect(KEY_SCOPES_TEXT).toBe('widget, mcp, api, builder, full or all');
  });

  it('all expands to the four everyday scopes, never full', () => {
    expect(ALL_SCOPES).toEqual(['widget', 'mcp', 'api', 'builder']);
    expect(expandKeyScopes(['all'])).toEqual(['widget', 'mcp', 'api', 'builder']);
    expect(expandKeyScopes(['api', 'all'])).toEqual(['api', 'widget', 'mcp', 'builder']);
    expect(expandKeyScopes(['mcp'])).toEqual(['mcp']);
    expect(ALL_SCOPES_WARNING).toBe('This key can open chats from websites, call your MCP servers, run your agents and change them with the builder. Keep it secret; prefer one scope per use.');
  });

  it('a full key always expires: 90 days unless asked, 1 to 365', () => {
    expect(FULL_KEY_DAYS_DEFAULT).toBe(90);
    expect(FULL_KEY_DAYS_MAX).toBe(365);
    expect(fullKeyDays(undefined).days).toBe(90);
    expect(fullKeyDays('30').days).toBe(30);
    expect(fullKeyDays(365).days).toBe(365);
    for (const v of [0, 366, -1, 1.5, 'x']) expect(fullKeyDays(v).days, String(v)).toBeNull();
    const from = new Date('2026-12-06T10:00:00Z');
    expect(fullKeyExpiry(90, from)).toBe('2027-03-06');
    expect(keyExpired('2027-03-06', new Date('2027-03-05T23:59:00Z'))).toBe(false);
    expect(keyExpired('2027-03-06', new Date('2027-03-06T00:00:00Z'))).toBe(true);
    expect(keyExpired(undefined)).toBe(false);
    expect(fullKeyWarning('2027-03-06')).toBe('Full access: this key can do almost everything an Owner can — change settings, members, roles and policy, run and change agents — except manage API keys. Treat it like an Owner\'s password; it expires on 2027-03-06.');
    expect(FULL_KEY_WARNING).toContain('<date>');
  });
});
