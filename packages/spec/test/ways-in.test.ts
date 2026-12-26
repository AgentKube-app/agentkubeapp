// The words for an organization without the console (its `access` list has no "console"), beside today's for all others.
import { describe, expect, it } from 'vitest';
import { CLAUDE_NEEDS_KEY, CLAUDE_NEEDS_KEY_NO_CONSOLE, CLAUDE_NEEDS_MODEL, CLAUDE_NEEDS_MODEL_NO_CONSOLE, NEEDS_CONSOLE, SET_UP_GATEWAY, aiAppScopeRefusal, installedAlertText, wayOpen, words } from '../src/index.js';

describe('an organization without the console', () => {
  it('wayOpen: no list is everything open, a list only what it names', () => {
    expect([wayOpen(undefined, 'console'), wayOpen(null, 'cli'), wayOpen([], 'console'), wayOpen(['cli'], 'console'), wayOpen(['cli'], 'cli')]).toEqual([true, true, false, false, true]);
  });
  it('the words', () => {
    expect(NEEDS_CONSOLE).toBe('This needs the console. Ask us to turn it on: hello@agentkube.app');
    expect(SET_UP_GATEWAY).toBe('Set one up at agentkube.app/setup');
    expect(CLAUDE_NEEDS_KEY_NO_CONSOLE).toBe('Claude needs an Anthropic key. This needs the console. Ask us to turn it on: hello@agentkube.app');
    expect(CLAUDE_NEEDS_KEY).toBe('Claude needs an Anthropic key: add one in Settings › Models and providers first.');
    expect(CLAUDE_NEEDS_MODEL_NO_CONSOLE).toBe('Claude needs a Claude model. This needs the console. Ask us to turn it on: hello@agentkube.app');
    expect(CLAUDE_NEEDS_MODEL).toBe('Claude needs a Claude model: list one under the Anthropic provider in Settings › Models and providers.');
    expect(words('agentChat.hereNeedsModelNoConsole', 'console')).toBe('Here needs a model. This needs the console. Ask us to turn it on: hello@agentkube.app');
    expect(words('agentChat.hereNeedsModel', 'console')).toBe('Here needs a model: an Owner or Admin adds one in Settings › Models and providers.');
    expect(words('agentChat.memoryProposedNoConsole', 'sdk', { fact: 'Opens at nine' })).toBe('Proposed to remember: Opens at nine. Say yes here to keep it.');
    expect(words('agentChat.memoryProposed', 'sdk', { fact: 'Opens at nine' })).toBe('Proposed to remember: Opens at nine. A person confirms it in Settings › Memory.');
  });
  it('a scope off for AI apps: who turns it on; the sign-in refusal is the same for everyone', () => {
    expect(aiAppScopeRefusal('agents:run', ['agents:read'], 'sdk', false)).toEqual({ reason: 'org', text: 'Run your agents (uses model credits) is off for AI apps in your organization. This needs the console. Ask us to turn it on: hello@agentkube.app' });
    expect(aiAppScopeRefusal('agents:run', ['agents:run'], 'sdk', false)).toEqual(aiAppScopeRefusal('agents:run', ['agents:run']));
    expect(aiAppScopeRefusal('agents:run', ['agents:read'], 'sdk', true)).toEqual(aiAppScopeRefusal('agents:run', ['agents:read']));
  });
  it('a package to review', () => {
    expect(installedAlertText(1, false)).toBe('1 package installed on your gateway has a new security advisory. This needs the console. Ask us to turn it on: hello@agentkube.app');
    expect(installedAlertText(2, false)).toBe('2 packages installed on your gateway have a new security advisory. This needs the console. Ask us to turn it on: hello@agentkube.app');
    expect(installedAlertText(1, true)).toBe('1 package installed on your gateway has a new security advisory. Review them in Settings › Engine and gateway › Installed (aka gateway packages).');
  });
});
