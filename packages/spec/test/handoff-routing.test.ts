// Harness v2: a step may hand off to a named team and say where the team's decision goes.
import { describe, expect, it } from 'vitest';
import { parseAgent, serializeAgent } from '../src/index.js';

const WF = `---
name: reviewer-flow
description: Drafts and sends for review
builder:
  handoff: { team: support }
---

# Step 1: Draft
Write the draft.
- else -> step 2

# Step 2: Fix
Make the changes.
- else -> step 3

# Step 3: Review
Send the draft to the reviewers.
- handoff: reviewers
- if approved -> step 4
- if changes -> step 2
- else -> step 3

# Step 4: Done
Thank them.
- else -> resolve
`;

describe('per-step hand-off with decision routing (harness v2)', () => {
  it('parses handoff, if approved and if changes', () => {
    const { agent, diagnostics } = parseAgent(WF);
    expect(diagnostics.filter((d) => d.level === 'error')).toEqual([]);
    const s3 = agent!.steps[2];
    expect(s3.handoff).toBe('reviewers');
    expect(s3.decisions?.approved?.target).toEqual({ kind: 'step', n: 4 });
    expect(s3.decisions?.changes?.target).toEqual({ kind: 'step', n: 2 });
    expect(s3.branches).toEqual([]);
    expect(agent!.steps[0].handoff).toBeUndefined();
  });

  it('round-trips through serializeAgent', () => {
    const a = parseAgent(WF).agent!;
    const again = parseAgent(serializeAgent(a));
    expect(again.agent!.steps[2].handoff).toBe('reviewers');
    expect(again.agent!.steps[2].decisions).toEqual(a.steps[2].decisions);
  });

  it('reports a missing target step, duplicates, a bad team and decisions without a handoff', () => {
    const d0 = parseAgent(WF.replace('- if changes -> step 2', '- if changes -> step 9')).diagnostics.map((d) => d.message).join('\n');
    expect(d0).toContain('targets step 9');
    const d1 = parseAgent(WF.replace('- if changes -> step 2', '- if changes -> step 1\n- if changes -> step 2')).diagnostics.map((d) => d.message).join('\n');
    expect(d1).toContain('only one "if changes"');
    const d2 = parseAgent(WF.replace('- handoff: reviewers', '- handoff:')).diagnostics;
    expect(d2.some((d) => d.level === 'error' && /handoff needs a team/.test(d.message))).toBe(true);
    const d3 = parseAgent(WF.replace('- handoff: reviewers\n', '')).diagnostics;
    expect(d3.some((d) => d.level === 'warning' && /no "- handoff: <team>"/.test(d.message))).toBe(true);
  });
});
