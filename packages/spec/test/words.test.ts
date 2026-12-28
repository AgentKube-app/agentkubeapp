// The words file (words.ts):one entry per message, each surface's own wording where it differs, looked up with
// words(key, surface, vars?).
import { describe, expect, it } from 'vitest';
import { words, wordPlaceholders, WORDS, WORD_SECTIONS, type WordEntry, type WordKey } from '../src/index.js';

const entries = Object.entries(WORDS) as Array<[WordKey, WordEntry]>;
const SURFACES = ['console', 'cli', 'sdk'] as const;

describe('words()', () => {
  it('reads the shared text when no surface has its own', () => {
    for (const [key, e] of entries) if (!e.console && !e.cli && !e.sdk) for (const s of SURFACES) expect(words(key, s)).toBe(e.text);
  });

  it('falls back console → text, cli → text, sdk → cli → text', () => {
    // A test entry outside the file: the fallback order, checked with every override present and absent.
    const pick = (e: WordEntry, s: (typeof SURFACES)[number]) => (s === 'console' ? (e.console ?? e.text) : s === 'cli' ? (e.cli ?? e.text) : (e.sdk ?? e.cli ?? e.text));
    expect(pick({ text: 't', console: 'c', cli: 'l', sdk: 's' }, 'sdk')).toBe('s');
    expect(pick({ text: 't', cli: 'l' }, 'sdk')).toBe('l');
    expect(pick({ text: 't' }, 'sdk')).toBe('t');
    expect(pick({ text: 't', cli: 'l' }, 'console')).toBe('t');
    expect(pick({ text: 't', console: 'c' }, 'cli')).toBe('t');
    // And words() follows the same order on every real entry.
    for (const [key, e] of entries) for (const s of SURFACES) expect(words(key, s)).toBe(pick(e, s));
  });

  it('fills {placeholders} from vars and leaves one not given as written', () => {
    expect(words('wait.message.second', 'console', { team: 'Support' })).toBe('Someone from Support will reach out to you as soon as possible.');
    expect(words('wait.message.second', 'cli')).toBe('Someone from {team} will reach out to you as soon as possible.');
    expect(words('wait.message.second', 'sdk', { other: 'x' })).toBe('Someone from {team} will reach out to you as soon as possible.');
    expect(words('knowledge.uploadSkipped', 'cli', { types: '.md .txt' })).toBe('the API does not read this file type (.md .txt)');
    expect(words('knowledge.uploadSkipped', 'console', { types: 3 })).toBe('the API does not read this file type (3)');
  });

  it('every surface override names the same placeholders as its text', () => {
    for (const [key, e] of entries) {
      // one message each surface says with its own values (ownVars) is the exception, checked in words-leftovers.test.ts
      if (e.ownVars) continue;
      const want = wordPlaceholders(e.text).sort();
      for (const s of SURFACES) {
        const o = e[s];
        if (o !== undefined) expect([key, s, wordPlaceholders(o).sort()]).toEqual([key, s, want]);
      }
    }
  });

  it('no override repeats its text (an override is only for wording that differs), and none is empty', () => {
    for (const [key, e] of entries) {
      expect([key, e.text.length > 0]).toEqual([key, true]);
      for (const s of SURFACES) if (e[s] !== undefined) expect([key, s, e[s] !== e.text && e[s] !== '']).toEqual([key, s, true]);
    }
  });

  it('has its sections (the four areas, then the step sections) and each key is in one section only', () => {
    // the four area sections first; the step sections (each worker's own, e.g. s3a, s3b, s3c, s4a-webhooks, s4b, s4c) come after them
    expect(Object.keys(WORD_SECTIONS).slice(0, 4)).toEqual(['models-gateway', 'agents-chat-files', 'inbox-policy-tests-knowledge', 'account-keys-teams-gallery']);
    expect(Object.keys(WORD_SECTIONS)).toEqual(expect.arrayContaining(['s3a', 's3b', 's3c', 's4a-webhooks', 's4b', 's4c']));
    const all = Object.values(WORD_SECTIONS).flatMap((s) => Object.keys(s));
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBe(entries.length);
  });
});

describe('the constants moved from spec-cloud keep their words', () => {
  it('reads them from @agentkubeapp/spec, unchanged', async () => {
    const s = await import('../src/index.js');
    expect(s.ENDED_TEXT).toEqual({ waiting_human: 'Waiting for a person · what you type now goes to the team’s Inbox, and their replies show up here.', ended: 'The agent closed the conversation.', resolved: 'The agent finished.' });
    expect(s.SECRET_SOURCE_LABEL).toEqual({ env: 'gateway environment', '.env': 'gateway .env' });
    expect(s.MOVE_STEP_LABELS).toEqual({ plan: 'planning', copy: 'copying the files', verify: 'checking the copy', point: 'recording the repository', remove: 'removing the old copy', done: 'done' });
    expect(Object.keys(s.REPO_WORDS).filter((k) => !/^(chang|savedDuringChange)/.test(k))).toHaveLength(41); // + the words of Change repository
    expect(s.DEFAULT_WAIT_MESSAGES).toEqual({
      first: "Thanks for waiting. I'm still getting someone to help you.",
      second: 'Someone from {team} will reach out to you as soon as possible.',
      contact: 'Could you leave an email or phone number so they can reach you?',
    });
    expect(s.AGENT_RUNTIME_LABEL).toEqual({ agentkubeapp: 'AgentKubeApp', claude: 'Claude' });
    expect(s.KEEP_TRYING).toBe('Keep trying the agent…');
    expect(s.SECRETS_NONE).toBe('No agent, tool, MCP server, provider or channel file names a key yet.');
  });
});
