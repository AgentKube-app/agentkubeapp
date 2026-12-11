// The words file's s3a section (step 3A): environments delete / names / runtimes, Monitor's counts, the feature flags.
import { describe, expect, it } from 'vitest';
import { words, WORDS, WORD_SECTIONS } from '../src/index.js';

describe('words: the s3a section', () => {
  it('holds its keys, each once in WORDS', () => {
    const keys = Object.keys(WORD_SECTIONS.s3a);
    for (const prefix of ['env.delete.', 'env.names.', 'env.runtimes.', 'monitor.byEnv.', 'monitor.stats.', 'features.']) expect(keys.some((k) => k.startsWith(prefix))).toBe(true);
    for (const k of keys) expect(Object.hasOwn(WORDS, k)).toBe(true);
  });

  it('says the console\'s Delete confirm, and the CLI\'s own column heads', () => {
    expect(words('env.delete.question', 'cli', { name: 'qa' })).toBe('Delete the environment qa? Its runtime keeps running; only the definition goes.');
    expect(words('env.delete.question', 'console', { name: 'qa' })).toBe(words('env.delete.question', 'cli', { name: 'qa' }));
    expect(words('env.runtimes.col.heartbeat', 'console')).toBe('Heartbeat');
    expect(words('env.runtimes.col.heartbeat', 'cli')).toBe('HEARTBEAT');
    expect(words('features.col.state', 'sdk')).toBe('STATE');
    expect(words('monitor.byEnv.current', 'cli', { name: 'local' })).toBe('this runtime: local');
  });

  it('holds no text twice (reuse: one "Not deleted.", one "No conversations yet.", Monitor\'s own Environments title)', () => {
    const texts = Object.values(WORD_SECTIONS.s3a).map((e) => e.text);
    expect(new Set(texts).size).toBe(texts.length);
    for (const k of ['monitor.byEnv.title', 'monitor.col.env', 'monitor.stats.none', 'env.delete.not']) expect(Object.hasOwn(WORDS, k)).toBe(false);
    expect(words('delete.not', 'cli')).toBe('Not deleted.');
    expect(words('monitor.none', 'cli')).toBe('No conversations yet.');
  });
});
