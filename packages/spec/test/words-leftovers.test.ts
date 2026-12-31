// The words project's leftovers (W5): table 1 rows 23, 29, 34, 79, 80, 87, the last hand-typed strings, the pairs that were
// two entries for one message (now one, the CLI's own values through ownVars), and the word constants moved from spec-cloud.
// Each side keeps its words byte for byte.
import { describe, expect, it } from 'vitest';
import { ACTION_LABEL_WORDS, INSTALLED_REMOVE_NOTE, REPOSITORY_FORM_LABELS, ROLE_LABEL_WORDS, WORDS, wordPlaceholders, words, type WordEntry, type WordKey } from '../src/index.js';

const both = (key: WordKey, consoleVars?: Record<string, string | number>, cliVars?: Record<string, string | number>) => [words(key, 'console', consoleVars), words(key, 'cli', cliVars)];

describe('table 1 rows moved', () => {
  it('row 23: saved to the repository', () => {
    expect(both('files.savedTo', { path: 'out/a.pdf' }, { name: 'a.pdf', path: 'out/a.pdf' })).toEqual(['Saved to out/a.pdf', 'Saved a.pdf to out/a.pdf']);
    expect(words('files.savedTo', 'console', { path: '' })).toBe('Saved to ');
  });
  it('row 29: a tool ran / failed', () => {
    expect(both('chat.toolRan', { skill: 'search' }, { skill: 'search' })).toEqual(['ran search', 'search']);
    expect(both('chat.toolFailed')).toEqual(['failed', 'failed']);
  });
  it('row 34: a model left at the default', () => {
    expect(both('models.leftAtDefault', { model: 'gpt' }, { model: 'gpt' })).toEqual(['default · gpt', 'default (gpt)']);
  });
  it('rows 79-80: SSO new people and the group search with no match', () => {
    expect(both('sso.newPeopleJoin', undefined, { role: 'Builder' })).toEqual(['join on their first sign-in (else only invited members)', 'join as Builder unless a claim mapping gives roles']);
    expect(both('sso.noGroupsMatch', { query: ' "ops"' }, { directory: 'Entra', text: 'ops' })).toEqual(['No security groups match "ops".', 'No Entra security groups match "ops".']);
    expect(words('sso.noGroupsMatch', 'console', { query: '' })).toBe('No security groups match.');
  });
  it('row 87: a missing secret, how to add it', () => {
    expect(both('gateway.secretAddHow', undefined, { name: 'K' })).toEqual(['Add the value on your gateway', 'Add a value on your gateway (AgentKubeApp never sees it): aka gateway secrets set K, or a line K=… in /data/.env on its volume, or -e K=… when it starts. Then run aka gateway secrets again.']);
    expect(`${words('gateway.secretStays', 'console')} ${words('gateway.secretSetEither', 'console')}`).toBe('The value stays on your gateway: AgentKubeApp never sees it. Set it in either place, then Scan again.');
  });
});

describe('the hand-typed strings left', () => {
  it('Engine and gateway: the Connection row and the gateway tags', () => {
    expect(words('gateway.connection.connected', 'console', { ago: 'just now' })).toBe('connected · heartbeat just now');
    expect(words('gateway.connection.nonePaired', 'console')).toBe('no gateway paired yet');
    expect(words('gateway.connection.online', 'console', { ago: '4 min ago' })).toBe('online · 4 min ago');
    expect(words('gateway.connection.heartbeat', 'console', { ago: '4 min ago' })).toBe('heartbeat 4 min ago');
    expect(words('gateway.versionUpToDate', 'console', { version: '1.2.0' })).toBe('1.2.0 · up to date');
  });
  it('time ago: one entry, the console\'s seconds and the CLI\'s days', () => {
    expect(both('time.otherAgo', { n: 12 }, { n: 3 })).toEqual(['12 s ago', '3 days ago']);
  });
});

describe('one entry per message', () => {
  it('the pairs are one entry each, the CLI\'s wording as its override', () => {
    expect(both('inbox.approved', { agent: 'a' }, { id: 'i1' })).toEqual(['Approved · a carries on', 'Approved i1.']);
    expect(both('inbox.changesRequested', { agent: 'a' }, { id: 'i1' })).toEqual(['Changes requested · back to a', 'Requested changes on i1.']);
    expect(both('inbox.handedBack', { agent: 'a', step: 2 }, { id: 'i1', agent: 'a', step: 2, stepName: '' })).toEqual(['Handed back to a at step 2', 'Handed back i1 to a at step 2.']);
    expect(both('inbox.closed', undefined, { id: 'i1' })).toEqual(['Conversation closed', 'Closed i1.']);
    expect(both('inbox.pickedUp', undefined, { id: 'i1' })).toEqual(['Picked up', 'Picked i1.']);
    expect(both('tests.runningOf', { done: 1, total: 3 }, { case: 'c', agent: 'a' })).toEqual(['Running 1 of 3…', 'Running c on a…']);
    expect(both('memory.remembered', undefined, { agent: 'a' })).toEqual(['Remembered · written to the memory folder', 'Remembered. a will use it from the next conversation.']);
    expect(both('memory.noFiles', { agent: 'a' })).toEqual(['a has no memory files yet.', 'none yet']);
    expect(both('knowledge.indexingName', { name: 'docs' }, { name: 'docs', job: ' (job j1)' })).toEqual(['Indexing docs', 'Re-indexing docs (job j1).']);
  });
  it('the old keys still used are aliases of the same entry; the others are gone', () => {
    expect(WORDS['inbox.handedBackId']).toBe(WORDS['inbox.handedBack']);
    expect(WORDS['knowledge.reindexing']).toBe(WORDS['knowledge.indexingName']);
    for (const k of ['inbox.approvedId', 'inbox.changesRequestedId', 'inbox.closedId', 'inbox.pickedId', 'tests.runningOn', 'memory.rememberedAgent', 'memory.noneYet', 'health.latestAvailable']) expect(Object.hasOwn(WORDS, k)).toBe(false);
  });
  it('an entry with its own values per surface is marked, and only such entries are', () => {
    const own = (Object.entries(WORDS) as Array<[string, WordEntry]>).filter(([, e]) => e.ownVars).map(([k]) => k).sort();
    expect(own).toEqual([
      'alm.notConnected', 'deploy.refusal.not_connected', 'files.savedTo', 'gateway.secretAddHow', 'gateway.secretBox.label', 'heldApproval.chat.approvedByYou', 'inbox.approved', 'inbox.changesRequested', 'inbox.closed', 'inbox.handedBack', 'inbox.handedBackId', 'inbox.pickedUp',
      'knowledge.indexingName', 'knowledge.reindexing', 'memory.noFiles', 'memory.remembered', 'sso.newPeopleJoin', 'sso.noGroupsMatch', 'tests.runningOf',
    ]);
    for (const k of own) {
      const e = WORDS[k as WordKey] as WordEntry;
      expect([k, e.cli !== undefined, wordPlaceholders(e.cli ?? '').sort().join() !== wordPlaceholders(e.text).sort().join()]).toEqual([k, true, true]);
    }
  });
  it('gateway and health share "{latest} available"; policy.noPending is a sentence with the console\'s fragment', () => {
    expect(both('gateway.latestAvailable', { latest: '2' }, { latest: '2' })).toEqual(['2 available', 'Gateway 2 is available.']);
    expect(WORDS['policy.noPending'].text).toBe('No pending grant changes');
    expect(both('policy.noPending')).toEqual(['none', 'No pending grant changes']);
  });
  it('packages.removeQuestion reads INSTALLED_REMOVE_NOTE', () => {
    expect(WORDS['packages.removeQuestion'].cli).toBe(`Remove {what}? ${INSTALLED_REMOVE_NOTE}.`);
    expect(words('packages.removeQuestion', 'console', { what: 'x' })).toBe('Remove x? The next run that needs it installs it again.');
  });
});

describe('the word constants moved from spec-cloud', () => {
  it('role labels, action labels and the repository forms\' labels', () => {
    expect(ROLE_LABEL_WORDS).toEqual({
      owner: 'Owner', admin: 'Admin', 'project-manager': 'Project manager', stakeholder: 'Stakeholder', 'business-analyst': 'Business analyst', builder: 'Builder',
      developer: 'Developer', qa: 'QA', 'release-manager': 'Release manager', infrastructure: 'Infrastructure', security: 'Security', billing: 'Billing', viewer: 'Viewer',
    });
    expect(Object.keys(ACTION_LABEL_WORDS)).toHaveLength(113);
    expect(ACTION_LABEL_WORDS['policy.sync']).toBe('Sync now');
    expect(ACTION_LABEL_WORDS['gateway.disconnect']).toBe('Disconnect');
    expect(ACTION_LABEL_WORDS['engine.runtime']).toBe('Agent runtime');
    expect(REPOSITORY_FORM_LABELS).toEqual({ '.mcp.json': 'MCP', 'providers.yaml': 'Settings › Models and providers', 'teams.yaml': 'Team › Hand-off teams' });
  });
});
