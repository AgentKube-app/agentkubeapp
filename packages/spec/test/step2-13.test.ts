// Step 2, package 2-13: the spec rows (S2-18 Say exactly on Save, S2-56 the key name from the file, S2-58 clearing the
// default / builder model, S2-09 the "picked by" refusal's words).
import { describe, expect, it } from 'vitest';
import { inboxPickedUpText, inboxRefusalText, parseAgent, providerKeyVars, roleClearRefusal, serializeAgent } from '../src/index.js';

const AGENT = `---
name: greeter
description: Greets
---

# Step 1: Hello
mode: scripted
Say exactly: "Hi there."
- else -> step 2

# Step 2: Ask
mode: guided
Ask what they need.
- else -> end
`;

describe('S2-18: an edited "Say exactly" text survives Save', () => {
  it('the edited sayExactly is written into the prose and read back', () => {
    const a = parseAgent(AGENT).agent!;
    expect(a.steps[0].sayExactly).toBe('Hi there.');
    // what the console's Steps editor does (applyBlockToStep sets sayExactly only)
    const edited = { ...a, steps: a.steps.map((s) => (s.n === 1 ? { ...s, sayExactly: 'Welcome back.' } : s)) };
    const text = serializeAgent(edited);
    expect(text).toContain('Say exactly: "Welcome back."');
    expect(text).not.toContain('Hi there.');
    expect(parseAgent(text).agent!.steps[0].sayExactly).toBe('Welcome back.');
  });
  it('an unchanged file is written byte for byte as before', () => {
    const a = parseAgent(AGENT).agent!;
    expect(parseAgent(serializeAgent(a)).agent!.steps[0].sayExactly).toBe('Hi there.');
    expect(serializeAgent(parseAgent(serializeAgent(a)).agent!)).toBe(serializeAgent(a));
  });
  it('a scripted step with no Say exactly line gets one first; a guided step is left alone', () => {
    const a = parseAgent(AGENT).agent!;
    const noLine = { ...a, steps: a.steps.map((s) => (s.n === 1 ? { ...s, prose: 'Greet them.', sayExactly: 'Hello!' } : s)) };
    const back = parseAgent(serializeAgent(noLine)).agent!;
    expect(back.steps[0].sayExactly).toBe('Hello!');
    expect(back.steps[0].prose.split('\n')).toEqual(['Say exactly: "Hello!"', 'Greet them.']);
    const guided = { ...a, steps: a.steps.map((s) => (s.n === 2 ? { ...s, sayExactly: 'ignored' } : s)) };
    expect(serializeAgent(guided)).not.toContain('ignored');
  });
  it('a quote inside the text does not break the line', () => {
    const a = parseAgent(AGENT).agent!;
    const q = { ...a, steps: a.steps.map((s) => (s.n === 1 ? { ...s, sayExactly: 'Say "hi"' } : s)) };
    expect(parseAgent(serializeAgent(q)).agent!.steps[0].sayExactly).toBe('Say ”hi”');
  });
});

describe('S2-56: the key variable is the one providers.yaml names', () => {
  it('reads ${VAR} from the text; literals and absent keys are left out', () => {
    const yaml = 'providers:\n  fake:\n    protocol: openai-chat\n    api_key: ${AZURE_OPENAI_KEY}\n  lit:\n    api_key: sk-plain\n  none:\n    protocol: anthropic-messages\n';
    expect(providerKeyVars(yaml)).toEqual({ fake: 'AZURE_OPENAI_KEY' });
    expect(providerKeyVars('providers: [')).toEqual({});
    expect(providerKeyVars('')).toEqual({});
  });
});

describe('S2-58: the default and builder model are not cleared', () => {
  it('refuses clearing a set default or builder; embedding and an unset role are fine', () => {
    expect(roleClearRefusal('default', { default: 'fake/m' })).toBe("The default model can't be cleared; choose another model.");
    expect(roleClearRefusal('builder', { builder: 'fake/m' })).toBe("The builder model can't be cleared; choose another model.");
    expect(roleClearRefusal('builder', { default: 'fake/m' })).toBeNull();
    expect(roleClearRefusal('embedding', { embedding: 'fake/e' })).toBeNull();
  });
});

describe('S2-09: the Conversation panel words the "picked by" refusal', () => {
  it('"picked by Jo Park" reads "Picked up by Jo Park"; other messages stay', () => {
    expect(inboxPickedUpText('Jo Park')).toBe('Picked up by Jo Park');
    expect(inboxRefusalText('picked by Jo Park')).toBe('Picked up by Jo Park');
    expect(inboxRefusalText('pick the conversation up first')).toBe('pick the conversation up first');
  });
});
