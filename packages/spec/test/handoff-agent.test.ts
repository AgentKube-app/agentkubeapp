// `- handoff: agent <name> (max N rounds)`: another agent reviews a step's work on the existing hand-off row.
import { describe, expect, it } from 'vitest';
import { agentUses, parseAgent, parseHandoffAgent, serializeAgent } from '../src/index.js';

const flow = (handoff: string, extra = '- if approved -> step 3\n- if changes -> step 2\n') => `---
name: writer
description: Drafts and sends for review
builder:
  handoff: { team: support }
---

# Step 1: Draft
Write the draft.
- else -> step 2

# Step 2: Review
Send the draft for review.
${handoff}
${extra}- else -> step 2

# Step 3: Done
Thank them.
- else -> resolve
`;

const errors = (src: string) => parseAgent(src).diagnostics.filter((d) => d.level === 'error').map((d) => d.message);
const warnings = (src: string) => parseAgent(src).diagnostics.filter((d) => d.level === 'warning').map((d) => d.message);

describe('handoff: agent <name>', () => {
  it('parses the reviewer with the default of 3 rounds, and keeps team hand-offs as they were', () => {
    const { agent, diagnostics } = parseAgent(flow('- handoff: agent brand-checker'));
    expect(diagnostics.filter((d) => d.level === 'error')).toEqual([]);
    const s2 = agent!.steps[1];
    expect(s2.handoffAgent).toEqual({ name: 'brand-checker', maxRounds: 3 });
    expect(s2.handoff).toBeUndefined();
    expect(s2.decisions?.approved?.target).toEqual({ kind: 'step', n: 3 });
    const team = parseAgent(flow('- handoff: reviewers')).agent!.steps[1];
    expect(team.handoff).toBe('reviewers');
    expect(team.handoffAgent).toBeUndefined();
  });

  it('reads (max N rounds) from 1 to 10; anything else is an error', () => {
    expect(parseAgent(flow('- handoff: agent checker (max 1 round)')).agent!.steps[1].handoffAgent).toEqual({ name: 'checker', maxRounds: 1 });
    expect(parseAgent(flow('- handoff: Agent checker (MAX 10 rounds)')).agent!.steps[1].handoffAgent).toEqual({ name: 'checker', maxRounds: 10 });
    expect(errors(flow('- handoff: agent checker (max 0 rounds)')).join('\n')).toMatch(/max rounds must be 1 to 10, not 0/);
    expect(errors(flow('- handoff: agent checker (max 11 rounds)')).join('\n')).toMatch(/max rounds must be 1 to 10, not 11/);
    expect(errors(flow('- handoff: agent')).join('\n')).toMatch(/needs the agent's name/);
    expect(errors(flow('- handoff: agent two words')).join('\n')).toMatch(/needs the agent's name/);
    expect(errors(flow('- handoff: agent checker (max three rounds)')).join('\n')).toMatch(/needs the agent's name/);
    expect(parseHandoffAgent('x (max 4 rounds)')).toEqual({ name: 'x', maxRounds: 4 });
  });

  it('a step hands off to a team or an agent, never both, and never with run rows', () => {
    expect(errors(flow('- handoff: reviewers\n- handoff: agent checker')).join('\n')).toMatch(/a team or an agent, not both/);
    expect(errors(flow('- handoff: agent checker\n- handoff: reviewers')).join('\n')).toMatch(/a team or an agent, not both/);
    expect(errors(flow('- handoff: agent checker\n- handoff: agent other')).join('\n')).toMatch(/only one handoff per step/);
    expect(errors(flow('- handoff: agent checker\n- run agents [a] together -> step 3')).join('\n')).toMatch(/cannot both hand off and run workers/);
  });

  it('needs both decision rules, another agent as the reviewer, and warns when no team takes over', () => {
    expect(errors(flow('- handoff: agent checker', '- if approved -> step 3\n')).join('\n')).toMatch(/needs both "- if approved -> …" and "- if changes -> …"/);
    expect(errors(flow('- handoff: agent writer')).join('\n')).toMatch(/which is this agent/);
    const noTeam = flow('- handoff: agent checker').replace('builder:\n  handoff: { team: support }\n', '');
    expect(errors(noTeam)).toEqual([]);
    expect(warnings(noTeam).join('\n')).toMatch(/builder.handoff.team, which is not set/);
    // decision rules with an agent hand-off are not "rules without a hand-off"
    expect(warnings(flow('- handoff: agent checker')).join('\n')).not.toMatch(/no "- handoff: <team>"/);
  });

  it('round-trips through serializeAgent, and agentUses lists the reviewer under agents', () => {
    const a = parseAgent(flow('- handoff: agent checker (max 5 rounds)')).agent!;
    const again = parseAgent(serializeAgent(a)).agent!;
    expect(again.steps[1].handoffAgent).toEqual({ name: 'checker', maxRounds: 5 });
    const plain = parseAgent(serializeAgent(parseAgent(flow('- handoff: agent checker')).agent!)).agent!;
    expect(plain.steps[1].handoffAgent).toEqual({ name: 'checker', maxRounds: 3 });
    expect(agentUses(a).agents).toEqual(['checker']);
    expect(agentUses(parseAgent(flow('- handoff: reviewers')).agent!).agents).toEqual([]);
  });
});
