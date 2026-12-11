// Step 4B: the words of Embed the builder, the Builder sign-in column and Go live's "Test the widget as yourself". The CLI
// reads the same entries for the lines it already printed, so its output is unchanged.
import { describe, expect, it } from 'vitest';
import { words, WORD_SECTIONS, WORDS } from '../src/index.js';

describe('words: section s4b', () => {
  it('sits in its own section, every key once', () => {
    const mine = Object.keys(WORD_SECTIONS.s4b);
    expect(mine.length).toBeGreaterThan(0);
    for (const k of mine) expect(k in WORDS).toBe(true);
    const others = Object.entries(WORD_SECTIONS).filter(([id]) => id !== 's4b').flatMap(([, s]) => Object.keys(s));
    for (const k of mine) expect(others).not.toContain(k);
  });
  it('keeps the CLI\'s own lines word for word', () => {
    expect(words('widgetToken.shownOnce', 'cli', { email: 'priya@acme.example' })).toBe('Widget token for priya@acme.example · shown once');
    expect(words('widgetToken.expires', 'cli', { expires: '2026-12-09T14:16:00Z', ttl: 10, agents: 'all agents' }))
      .toBe('Expires 2026-12-09T14:16:00Z (10 min) · all agents. Pass it to the widget: data-token="…" or AgentKube.identify(token).');
    expect(words('embed.updatePages', 'cli')).toBe('Update your pages: aka keys embed snippet');
    expect(words('keys.col.builderSignin', 'cli')).toBe('builder sign-in');
  });
  it('gives the console the design\'s words', () => {
    expect(words('embed.tab', 'console')).toBe('Embed the builder');
    expect(words('keys.col.builderSignin', 'console')).toBe('Builder sign-in');
    expect(words('embed.updatePages', 'console')).toBe('Update your pages: copy the snippet again.');
    expect(words('widgetTest.button', 'console')).toBe('Test the widget as yourself');
  });
});
