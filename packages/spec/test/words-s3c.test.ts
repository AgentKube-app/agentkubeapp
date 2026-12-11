// Step 3C: the words of owner recovery, organization settings, file keep days, project edit, the conversation sandbox,
// cloud accounts and Gallery submissions: their own section, the console's wording as it was written on its pages.
import { describe, expect, it } from 'vitest';
import { words, WORD_SECTIONS, WORDS } from '../src/index.js';

describe('words: section s3c', () => {
  it('is its own section, after the four area sections, and every key is in WORDS', () => {
    expect(Object.keys(WORD_SECTIONS).indexOf('s3c')).toBeGreaterThanOrEqual(4);
    const keys = Object.keys(WORD_SECTIONS['s3c'] ?? {});
    expect(keys.length).toBeGreaterThan(50);
    for (const k of keys) expect(Object.hasOwn(WORDS, k)).toBe(true);
  });

  it('keeps the console pages’ words (Gallery submissions, Files keep-days, Organization, Conversation sandbox)', () => {
    expect(words('gallerySubmissions.status.pending', 'console')).toBe('Waiting for approval');
    expect(words('gallerySubmissions.status.rejected', 'console')).toBe('Not approved');
    expect(words('gallerySubmissions.status.superseded', 'console')).toBe('Replaced by a newer version');
    expect(words('gallerySubmissions.waitingText', 'console')).toBe('Agents submitted for this organization\'s Gallery. Approve to publish them as templates here, or reject with a note.');
    expect(words('gallerySubmissions.for', 'console', { scope: 'this organization', by: 'a@acme.test', date: '2026-12-01' })).toBe('for this organization · a@acme.test · 2026-12-01');
    expect(words('gallerySubmissions.replaces', 'console', { title: 'Greeter' })).toBe('Replaces the published "Greeter". Changes:');
    expect(words('gallerySubmissions.approve', 'console')).toBe('Approve and publish');
    expect(words('keepDays.days', 'console', { days: 30 })).toBe('30 days after last activity');
    expect(words('keepDays.untilDeleted', 'console')).toBe('until the conversation is deleted');
    expect(words('keepDays.saved', 'console')).toBe('File retention saved');
    expect(words('org.saved', 'console')).toBe('Organization saved');
    expect(words('org.idFixed', 'console')).toBe('Fixed once API keys exist');
    expect(words('sandbox.bad', 'console', { label: 'Time per tool call', lo: 1, hi: 600 })).toBe('Time per tool call must be a whole number from 1 to 600.');
    expect(words('sandbox.weak', 'console')).toBe('Weaker isolation: this host does not allow sandboxes');
  });

  it('the CLI says where to type what the console asks in a field', () => {
    expect(words('gallerySubmissions.noteNeeded', 'cli')).toContain('--note');
    expect(words('gallerySubmissions.noteNeeded', 'console')).toBe('A note is needed to reject.');
    expect(words('org.idRequired', 'cli')).toContain('--id');
  });
});
