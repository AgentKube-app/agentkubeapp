// The AI apps a chat can run in (ai-apps.ts): one entry each; an unknown one keeps its name; none reads "Your AI app".
import { describe, expect, it } from 'vitest';
import { AI_APPS, aiAppOf } from '../src/index.js';

describe('aiAppOf', () => {
  it('a known app: its name and whose account its answers use', () => {
    expect(aiAppOf('Claude Code')).toEqual({ name: 'Claude Code', account: 'your Claude account', autoSave: false });
    expect(aiAppOf('Codex').account).toBe('your ChatGPT account');
    for (const a of Object.values(AI_APPS)) expect(aiAppOf(a.name)).toEqual(a);
  });
  it('an unknown app keeps its name; no name is "Your AI app"', () => {
    expect(aiAppOf('Gemini')).toEqual({ name: 'Gemini', account: 'your own account', autoSave: false });
    expect(aiAppOf(undefined).name).toBe('Your AI app');
    expect(aiAppOf(' ').name).toBe('Your AI app');
  });
});
