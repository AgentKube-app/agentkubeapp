// The approval rules file: its shape (titles and gates are words.ts entries, channels all named), the AI-app list the
// owner set, and the title and facts a line gives.
import { describe, expect, it } from 'vitest';
import { APPROVAL_CHANNELS, APPROVAL_RULES, WORDS, approvalFactsOf, approvalRuleFor, approvalTitleOf, isWordKey, wordPlaceholders } from '../src/index.js';

describe('approval rules', () => {
  it('every entry: a words title, a policy gate, every channel said, facts', () => {
    for (const r of APPROVAL_RULES) {
      expect(isWordKey(r.title), r.command).toBe(true);
      expect(isWordKey(`action.${r.gate}`), `${r.command} gate ${r.gate}`).toBe(true);
      expect(Object.keys(r.channels).sort()).toEqual([...APPROVAL_CHANNELS].sort());
      expect(r.facts.length).toBeGreaterThan(0);
      // the title's placeholders are the ones its vars give
      expect(Object.keys(r.vars({ words: [] })).sort()).toEqual(wordPlaceholders(WORDS[r.title].text).sort());
    }
  });

  it('AI apps need approval for the owner\'s list; the console, the CLI and the SDK for none (today)', () => {
    const ai = [...new Set(APPROVAL_RULES.filter((r) => r.channels['ai-app']).map((r) => r.command))].sort();
    expect(ai).toEqual(['conversation delete', 'conversation files', 'conversation reset', 'delete', 'groups add', 'groups create', 'groups delete', 'groups remove', 'groups role',
      'knowledge remove', 'members invite', 'members remove', 'members role', 'project connect github', 'project disconnect', 'project set', 'project team add', 'project team remove', 'publish'].sort());
    for (const c of ['console', 'cli', 'sdk'] as const) expect(APPROVAL_RULES.filter((r) => r.channels[c])).toEqual([]);
  });

  it('a when-rule applies only to its lines', () => {
    expect(approvalRuleFor('project set', 'ai-app', { words: ['project', 'support', 'set'], flags: { approval: 'off' } })).toBeDefined();
    expect(approvalRuleFor('project set', 'ai-app', { words: ['project', 'support', 'set'], flags: { approval: 'on' } })).toBeUndefined();
    expect(approvalRuleFor('project set', 'ai-app', { words: ['project', 'support', 'set'], flags: { name: 'Help' } })).toBeUndefined();
    expect(approvalRuleFor('conversation files', 'ai-app', { words: ['conversation', 's_1', 'files', 'delete-unsaved'] })).toBeDefined();
    expect(approvalRuleFor('conversation files', 'ai-app', { words: ['conversation', 's_1', 'files'] })).toBeUndefined();
    // connecting a project's repository names one; without it the command only lists
    expect(approvalRuleFor('project connect github', 'ai-app', { words: ['project', 'support', 'connect', 'github', 'acme/support'] })).toBeDefined();
    expect(approvalRuleFor('project connect github', 'ai-app', { words: ['project', 'support', 'connect', 'github'] })).toBeUndefined();
    expect(approvalRuleFor('delete', 'cli', { words: ['agent', 'x', 'delete'] })).toBeUndefined();
    expect(approvalRuleFor('show', 'ai-app', { words: ['agent', 'x', 'show'] })).toBeUndefined();
  });

  it('the title and facts of a line', () => {
    const line = { words: ['agent', 'short-video-maker', 'delete'], flags: { project: 'support' } };
    const r = approvalRuleFor('delete', 'ai-app', line)!;
    expect(approvalTitleOf(r, line)).toBe('delete agent short-video-maker');
    expect(approvalFactsOf(r, line, { from: 'Claude' })).toEqual({ Command: 'aka agent short-video-maker delete --project support', Project: 'support', 'Asked from': 'Claude' });
    const off = { words: ['project', 'support', 'set'], flags: { approval: 'off' } };
    expect(approvalTitleOf(approvalRuleFor('project set', 'ai-app', off)!, off)).toBe('turn approval off for the support project');
    const add = { words: ['groups', 'add', 'release-managers', 'ana@acme.com'] };
    expect(approvalTitleOf(approvalRuleFor('groups add', 'ai-app', add)!, add)).toBe('add ana@acme.com to group release-managers');
    const pub = { words: ['agent', 'support', 'publish'], flags: { scope: 'org' } };
    expect(approvalTitleOf(approvalRuleFor('publish', 'ai-app', pub)!, pub)).toBe('publish agent support to the organization Gallery');
  });
});
