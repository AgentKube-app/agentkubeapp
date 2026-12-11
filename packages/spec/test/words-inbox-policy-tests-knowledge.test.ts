// The words file's section inbox-policy-tests-knowledge (W3): the constants that now read it keep their words,
// and each surface reads its own wording where the console and the CLI differ.
import { describe, expect, it } from 'vitest';
import * as s from '../src/index.js';
import { words } from '../src/index.js';

describe('inbox-policy-tests-knowledge: the old names keep their words', () => {
  it('the Inbox words (inbox-words.ts) read the words file, unchanged', () => {
    expect(s.INBOX_FILTERS).toEqual([['all', 'All'], ['forme', 'For me'], ['team', 'Team'], ['done', 'Done']]);
    expect(s.inboxTookOverText('Ana')).toBe('Ana took this over');
    expect(s.inboxHandlingText('Ana')).toBe('Ana is handling this');
    expect(s.inboxPickedUpText('Ana')).toBe('Picked up by Ana');
    expect(s.inboxRefusalText('picked by Ana')).toBe('Picked up by Ana');
    expect(s.INBOX_APPROVAL_WAIT).toBe('Waiting for approval in the Inbox…');
    expect(s.INBOX_APPROVAL_QUEUED).toBe('Your message was added; it goes on after the decision in the Inbox.');
    expect(s.inboxApprovalWaitText('x')).toBe('Waiting for approval in the Inbox… Approval needed: x. The run goes on by itself after the decision; messages you send now wait with it.');
  });
  it('the Tests words (tests.ts) read the words file, unchanged', () => {
    expect(s.TESTS_NOT_ON).toBe('Tests are not turned on for this workspace.');
    expect(s.verdictText({ built: false, usePass: 2, useFail: 0, useTotal: 2 })).toBe('passed');
    expect(s.verdictText({ built: false, usePass: 1, useFail: 1, useTotal: 2 })).toBe('1 failed');
    expect(s.MONITOR_AGENT_COLUMNS).toEqual(['Agent', 'Conversations', 'Calls', 'Cache', 'Cost', 'Saved', '$/conversation']);
  });
  it('a name with braces or $ goes in as written', () => {
    expect(s.inboxTookOverText('A {name} $&')).toBe('A {name} $& took this over');
  });
});

describe('inbox-policy-tests-knowledge: each surface keeps its wording', () => {
  it('console and CLI where they differ', () => {
    expect([words('inbox.state.in_progress', 'console'), words('inbox.state.in_progress', 'cli')]).toEqual(['In progress', 'in_progress']);
    expect([words('inbox.takeOver', 'console'), words('inbox.takeOver', 'cli'), words('inbox.takeOver', 'sdk')]).toEqual(['Take over', 'Take it', 'Take it']);
    expect([words('tests.notOn', 'console'), words('tests.notOn', 'cli')]).toEqual(['Tests are not part of your plan yet', 'Tests are not turned on for this workspace.']);
    expect([words('monitor.perAgent', 'console'), words('monitor.perAgent', 'cli')]).toEqual(['Cost per agent', 'Per agent']);
    expect([words('memory.factsTitle', 'console'), words('memory.factsTitle', 'cli')]).toEqual(['Approved', 'Facts']);
    expect([words('knowledge.noSources', 'console'), words('knowledge.noSources', 'cli')]).toEqual(['No sources yet. Add a website or a folder, or upload documents.', 'No knowledge sources yet.']);
    expect([words('policy.noPending', 'console'), words('policy.noPending', 'cli')]).toEqual(['none', 'No pending grant changes']);
  });
  it('the gap fill: the CLI says no proposal waiting in the console\'s words (row 65)', () => {
    expect(words('memory.nothingProposed', 'cli')).toBe(words('memory.nothingProposed', 'console'));
    expect(words('memory.nothingProposed', 'cli')).toBe('Nothing proposed. Memories are proposed from real conversations (Test mode off).');
  });
  it('the messages with the item named or the agent named', () => {
    expect(words('inbox.handedBackId', 'cli', { id: 'i1', agent: 'a', step: 2, stepName: ' · Ask' })).toBe('Handed back i1 to a at step 2 · Ask.');
    expect(words('inbox.handedBack', 'console', { agent: 'a', step: 2 })).toBe('Handed back to a at step 2');
    expect(words('knowledge.reindexing', 'cli', { name: 'docs', job: '' })).toBe('Re-indexing docs.');
  });
});
