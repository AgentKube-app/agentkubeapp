// W2 (words file, section agents-chat-files): each surface reads the wording it showed before the move, byte for byte, so
// no visible text changed (the console's, the CLI's and the SDK's literals as they were).
import { describe, expect, it } from 'vitest';
import { CONVERSATION_DATE_WORDS, EVERY_FILE_SAVED, FOLLOW_UP_HINT, words } from '../src/index.js';

describe('agents-chat-files: each surface keeps its words', () => {
  it('conversations', () => {
    expect(CONVERSATION_DATE_WORDS).toEqual({ '30': 'last 30 days', '7': 'last 7 days', '1': 'today', all: 'all time' });
    expect(words('conversations.noneMatch', 'console')).toBe('No conversations match');
    expect(`${words('conversations.noneMatch', 'cli')} ${words('conversations.noneMatchHint', 'cli')}`).toBe('No conversations match. Clear a filter, or widen the date range.');
    expect(words('conversations.noMessagesYet', 'cli')).toBe('No messages yet');
    expect(words('conversations.decision.approved', 'console')).toBe('approved');
    expect(words('conversations.decision.changes', 'cli')).toBe('asked for changes');
    expect(words('conversations.personNoName', 'cli')).toBe('Team');
    expect(words('chat.personNoName', 'console')).toBe('Team');
    expect(words('chat.personNoName', 'cli')).toBe('A person');
    expect(FOLLOW_UP_HINT).toBe('Ask about what happened here, or start a new conversation for new work.');
    expect(`${words('conversations.ended.ended', 'cli')} ${words('conversations.followUpHint', 'cli')}`).toBe('The agent closed the conversation. Ask about what happened here, or /new to start a new conversation for new work.');
  });

  it('chat', () => {
    expect(words('chat.waitingForPerson', 'console', { detail: 'refund' })).toBe('Waiting for a person · refund');
    expect(words('chat.waitingForPerson', 'cli', { detail: ' (Support team)' })).toBe('Waiting for a person (Support team). Their reply will appear here.');
    expect(words('chat.waitingForPerson', 'cli', { detail: '' })).toBe('Waiting for a person. Their reply will appear here.');
    expect(words('chat.handedBack', 'console', { step: 2 })).toBe('handed back to the agent · step 2');
    expect(words('chat.hasConversationAgain', 'cli', { agent: 'invoice' })).toBe('invoice has the conversation again.');
    expect(words('chat.stopped', 'console')).toBe('stopped by you');
    expect(words('chat.stopped', 'cli')).toBe('[stopped]');
    expect(words('chat.usesPackages', 'console', { packages: 'a, b' })).toBe('uses a, b');
    expect(words('chat.usesPackages', 'cli', { packages: 'a, b' })).toBe('(installs a, b)');
    expect([words('chat.modeHint.auto', 'console'), words('chat.modeHint.manual', 'console'), words('chat.modeHint.plan', 'console')]).toEqual(['Tools run as the steps say', 'Ask before any tool runs', 'Show the plan first, then run it']);
    expect(`auto · manual (${words('chat.modeHint.manual', 'cli')}) · plan (${words('chat.modeHint.plan', 'cli')})`).toBe('auto · manual (approve each tool) · plan (approve the plan)');
    expect(words('chat.testModeOn', 'console')).toBe('tagged Try · not counted or remembered');
    expect(words('chat.testModeOn', 'cli')).toBe("test conversations aren't counted");
    expect([words('chat.costLabel', 'console'), words('chat.costNone', 'console')]).toEqual(['Cost and model calls', 'Starts with the first message']);
    expect([words('chat.costLabel', 'cli'), words('chat.costNone', 'cli')]).toEqual(['Cost so far', 'no model calls yet']);
    expect(words('chat.clearFiles', 'console')).toBe('The agent stops seeing the files. They stay in Files and the chat.');
    expect(words('chat.clearFiles', 'cli')).toBe('Cleared the files from what the agent sees (they stay in the conversation).');
  });

  it('builder', () => {
    expect([words('build.planHeading', 'console'), words('build.planHeading', 'cli')]).toEqual(['Here is the flow', "Here's what I'll build:"]);
    expect([words('build.guardrailRequired', 'console'), words('build.guardrailRequired', 'cli')]).toEqual(['required', '(required, always kept)']);
    expect(words('build.notCreated', 'console', { items: 'a; b' })).toBe('Not created: a; b');
  });

  it('files, repository and requirements', () => {
    expect(words('files.none', 'console')).toBe('No files in this conversation');
    expect(words('files.none', 'cli')).toBe('No files in this conversation.');
    expect([words('files.storage.saved', 'console'), words('files.storage.unsaved', 'console')]).toEqual(['In your repository', 'On your gateway']);
    expect([words('files.storage.saved', 'cli'), words('files.storage.unsaved', 'cli')]).toEqual(['saved to', 'not saved']);
    expect(words('files.saveToRepository', 'cli')).toBe('Save to repository');
    expect(EVERY_FILE_SAVED).toBe('Every file is saved');
    expect(words('files.everyFileSaved', 'cli')).toBe('nothing to delete.');
    expect(words('repository.nothingHere', 'console')).toBe('Nothing here yet.');
    expect(words('repository.nothingToSave', 'cli', { path: 'a.md' })).toBe('Nothing to save: the text is the same as a.md.');
    expect([words('requirements.saveMessage', 'console'), words('requirements.saveMessage', 'sdk')]).toEqual(['Requirements edited', 'Requirements edited']);
  });
});
