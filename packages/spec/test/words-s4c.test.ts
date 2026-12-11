// Step 4C's words section: the CLI's lines for aka teams members|notify|sync|bot and aka agent-types <type>, now read by the
// console's Hand-off teams panel, Channels drawer and "About this type" drawer too (one wording on both sides).
import { describe, expect, it } from 'vitest';
import { WORD_SECTIONS, words } from '../src/index.js';

describe('words: section s4c', () => {
  it('is its own section, after the four', () => {
    expect(Object.keys(WORD_SECTIONS).slice(-1)).toEqual(['s4c']);
    expect(Object.keys(WORD_SECTIONS.s4c).length).toBeGreaterThan(0);
  });

  it('keeps the CLI\'s wording, filled the same on every surface', () => {
    for (const s of ['console', 'cli'] as const) {
      expect(words('teams.members.changed', s, { id: 'tier1', changes: '+bo@acme.test -ana@acme.test' })).toBe('Team tier1: +bo@acme.test -ana@acme.test');
      expect(words('teams.members.noChange', s, { id: 'tier1' })).toBe('Team tier1: no change.');
      expect(words('teams.sync.changed', s, { teams: '1 team' })).toBe('1 team changed; each change is in the audit log.');
      expect(words('teams.sync.noChange', s, { members: '2 members' })).toBe('no change (2 members)');
      expect(words('teams.notify.none', s)).toBe('No channel takes team settings.');
      expect(words('teams.notify.saved', s, { team: 'Billing', channel: 'Microsoft Teams' })).toBe('Billing receives hand-offs on Microsoft Teams');
      expect(words('teams.notify.neverShown', s, { setting: 'Teams Workflows webhook address' })).toBe('(Teams Workflows webhook address saved; it is never shown again)');
      expect(words('teams.notify.off', s, { team: 'Billing', channel: 'Microsoft Teams' })).toBe('Billing no longer receives hand-offs on Microsoft Teams');
      expect(words('channels.bot.connected', s, { name: 'Microsoft Teams', account: 'abc' })).toBe('Microsoft Teams bot connected · App ID abc');
      expect(words('channels.bot.neverShown', s)).toBe('(the password is never shown again)');
      expect(words('channels.bot.removed', s, { name: 'Microsoft Teams' })).toBe('Microsoft Teams bot removed');
      expect([words('agentType.mustHave', s), words('agentType.newProject', s), words('agentType.from', s)]).toEqual(['Must have', 'New project', 'From']);
    }
  });
});
