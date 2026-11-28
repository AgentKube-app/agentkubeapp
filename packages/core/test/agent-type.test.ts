import { describe, expect, it } from 'vitest';
import { agentTypeOf } from '../src/agent-type.js';

describe('agent type from the local file', () => {
  it('reads engine:, else the shape', () => {
    expect(agentTypeOf('---\nname: a\ndescription: d\nengine: aka-licensed\n---\nYou answer.\n')).toBe('aka-licensed');
    expect(agentTypeOf('---\nname: a\ndescription: d\n---\nYou answer.\n')).toBe('prompt');
    expect(agentTypeOf('---\nname: a\ndescription: d\n---\n# Step 1: Greet\nSay hello.\n- else -> resolve\n')).toBe('steps');
    expect(agentTypeOf('no frontmatter')).toBeNull();
  });
});
