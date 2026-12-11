// Step 3B's words (words.ts section s3b): conversation reset, the builder's New conversation, an Inbox item's files and
// add a skill, the console's wording where the console says it.
import { describe, expect, it } from 'vitest';
import { WORD_SECTIONS, words } from '../src/index.js';

describe('words: section s3b', () => {
  it('is its own section, read through words()', () => {
    expect(Object.keys(WORD_SECTIONS.s3b).sort()).toEqual(['builder.archived', 'conversation.reset.ask', 'conversation.reset.done', 'conversation.reset.no', 'conversation.reset.question', 'inbox.files.all', 'skills.add.hint', 'skills.created']);
  });
  it("keeps the console's words: Create skill's note, the Inbox files line and the form's hint", () => {
    expect(words('skills.created', 'console', { path: 'skills/x/SKILL.md' })).toBe('Created skills/x/SKILL.md');
    expect(words('skills.created', 'cli', { path: 'skills/x/SKILL.md' })).toBe('Created skills/x/SKILL.md');
    expect(words('inbox.files.all', 'cli')).toBe('All files in this conversation, newest first');
    expect(words('skills.add.hint', 'console')).toBe('Creates skills/<name>/SKILL.md with a starter body and opens it under Files.');
    expect(words('skills.add.hint', 'cli')).toBe('Creates skills/<name>/SKILL.md with a starter body.');
  });
  it('fills the reset and archive words', () => {
    expect(words('conversation.reset.done', 'cli', { id: 's1', step: 2 })).toBe('Conversation s1 reset · step 2.');
    expect(words('builder.archived', 'sdk', { path: '.agentkubeapp/chats/b1.json' })).toBe('The last builder conversation is kept in .agentkubeapp/chats/b1.json.');
  });
});
