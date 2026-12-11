// The words file's account-keys-teams-gallery section (W4): the constants that now read their entries keep the words they had,
// and each surface reads its own wording where the console and the CLI differ (no visible change on either side).
import { describe, expect, it } from 'vitest';
import { GALLERY_SECRET_NOT_CHECKED, NO_KEYS_YET, NO_ORG_FOR_KEY, NO_ORG_FOR_KEY_ERROR, SSO_PROVIDER_NAMES, keyAgents, words } from '../src/index.js';

describe('words: account, keys, teams, gallery', () => {
  it('the spec constants keep their words', () => {
    expect(NO_KEYS_YET).toBe('No keys yet. Without a key or a domain restriction, anyone who finds the snippet can open sessions.');
    expect(NO_ORG_FOR_KEY).toBe('Set the organization first (General and profile).');
    expect(NO_ORG_FOR_KEY_ERROR).toBe('set the organization id first (Settings › General)');
    expect(GALLERY_SECRET_NOT_CHECKED).toBe('not checked (no gateway connected)');
    expect(SSO_PROVIDER_NAMES).toEqual({ entra: 'Microsoft Entra ID', oidc: 'OpenID Connect', okta: 'Okta', google: 'Google Workspace' });
    expect(keyAgents({ agents: [] })).toBe('all');
    expect(keyAgents({ agents: ['a', 'b'] })).toBe('a, b');
  });

  it('each side keeps its own wording where they differ', () => {
    expect(words('keys.none', 'cli')).toBe('No API keys.');
    expect(words('keys.none', 'console')).toBe(NO_KEYS_YET);
    expect(words('keys.allAgents', 'cli')).toBe('all agents');
    expect(words('teams.removeQuestion', 'console', { name: 'Billing' })).toBe('Remove the team Billing? Agents that hand off to it will land in the unassigned queue.');
    expect(words('teams.removeQuestion', 'cli', { name: 'Billing' })).toBe('Remove the team Billing?');
    expect(words('sso.saved', 'console', { replaced: '' })).toBe('Single sign-on saved. Open it again to test the connection.');
    expect(words('sso.saved', 'cli', { replaced: ` (${words('sso.secretReplaced', 'cli')})` })).toBe('Single sign-on saved (client secret replaced).');
    expect(words('golive.widgetHosted', 'cli')).toBe('Intranet widget');
    expect(words('golive.widgetHosted', 'console')).toBe('Website widget');
    expect(words('channels.status.off', 'cli')).toBe('not set');
    expect(words('roles.legend', 'sdk')).toBe('r read, w write, d delete');
  });

  it('the words both sides typed read the same everywhere', () => {
    for (const s of ['console', 'cli', 'sdk'] as const) {
      expect(words('members.removeQuestion', s, { who: 'a@b.c' })).toBe('Remove a@b.c from the organization?');
      expect(words('copies.fromCommit', s, { commit: 'abc1234' })).toBe('Copied from org · commit abc1234');
      expect(words('teams.needsId', s)).toBe('The team needs an id (letters, digits, dashes)');
    }
  });
});
