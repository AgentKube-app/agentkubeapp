// Item 6 follow-ups F1: agent-wide tools with `rules:` in the frontmatter (tool or tool.preset → needs-ok | after-approval |
// after-confirm | after-step N).
import { describe, expect, it } from 'vitest';
import { parseAgent, parseRule, ruleSentence, serializeAgent } from '../src/index.js';

const file = (rules: string) => `---
name: shop
description: Takes orders
tools: [create-order, charge-card, render]
${rules}
---

# Step 1: Take
Take the order.
- capture: item
- else -> step 2

# Step 2: Done
Wrap up.
- else -> resolve
`;

describe('rules', () => {
  it('parses the four rules, keyed by tool or tool.preset, and round-trips', () => {
    const r = parseAgent(file('rules:\n  create-order: after-confirm\n  charge-card: needs-ok\n  save_files: after-approval\n  render.final: After-Approval\n  render: after-step 2'));
    expect(r.diagnostics.filter((d) => d.level === 'error')).toEqual([]);
    expect(r.agent!.frontmatter.rules).toEqual({ 'create-order': 'after-confirm', 'charge-card': 'needs-ok', save_files: 'after-approval', 'render.final': 'after-approval', render: 'after-step 2' });
    const again = parseAgent(serializeAgent(r.agent!));
    expect(again.agent!.frontmatter.rules).toEqual(r.agent!.frontmatter.rules);
  });

  it('bad values, bad keys, a missing step and an unknown tool are reported', () => {
    const r = parseAgent(file('rules:\n  create-order: later\n  "bad key!": needs-ok\n  render: after-step 7\n  fax: needs-ok'));
    const msgs = r.diagnostics.map((d) => `${d.level}: ${d.message}`);
    expect(msgs).toContain('error: rules: "create-order: later" must be needs-ok, after-approval, after-confirm or after-step N');
    expect(msgs).toContain('error: rules: "bad key!" must be a tool name or tool.preset');
    expect(msgs).toContain('error: rules: "render: after-step 7" names step 7, but the agent has 2 steps');
    expect(msgs).toContain('warning: rules: "fax" names fax, which is not one of this agent\'s tools');
    expect(parseAgent(file('rules: [save_files]')).diagnostics.map((d) => d.message)).toContain('frontmatter "rules" must be a mapping of tool → rule, for example { save_files: after-approval }');
  });

  it('parseRule and ruleSentence', () => {
    expect(parseRule('after-step 3')).toEqual({ kind: 'after-step', n: 3 });
    expect(parseRule('after-step 0')).toBeNull();
    expect(parseRule('nope')).toBeNull();
    expect(ruleSentence('save_files', { kind: 'after-approval' })).toBe('save_files runs only after the person approves');
  });
});
