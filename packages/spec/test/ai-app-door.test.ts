// The MCP door's words: the two scope refusals (off in the organization, not given at sign-in), the server instructions,
// and what an agent file's steps use (agentUses, read with parseAgent).
import { describe, expect, it } from 'vitest';
import { agentUses, aiAppScopeRefusal, mcpServerInstructions, oauthScopeLabel, parseAgent, words } from '../src/index.js';

describe('a tool refused for a scope', () => {
  it('off for AI apps in the organization: who turns it on, where, the CLI line that keeps today\'s list, then sign in again', () => {
    expect(aiAppScopeRefusal('agents:run', ['account:read', 'agents:read', 'agents:write', 'inbox:read', 'inbox:decide', 'monitor:read'])).toEqual({
      reason: 'org',
      text: 'Run your agents (uses model credits) is off for AI apps in your organization. An Owner turns it on in Settings › Models and providers › Connected apps › What apps may ask for (CLI: aka org apps allowed on --scopes account:read,agents:read,agents:write,agents:run,inbox:read,inbox:decide,monitor:read). Then sign in again from this app.',
    });
  });
  it('allowed by the organization, not given at sign-in (or the list unknown): sign in again and allow it', () => {
    const text = 'Run your agents (uses model credits) was not allowed when this app signed in. Sign in again from this app and allow it.';
    expect(aiAppScopeRefusal('agents:run', ['account:read', 'agents:run'])).toEqual({ reason: 'signin', text });
    expect(aiAppScopeRefusal('agents:run')).toEqual({ reason: 'signin', text });
  });
  it('labels are the scope words', () => {
    expect(oauthScopeLabel('gateways:write')).toBe(words('oauthScope.short.gateways:write', 'cli'));
    expect(oauthScopeLabel('nope')).toBe('nope');
  });
});

describe('the door\'s server instructions', () => {
  it('steer to the builder, check_agent after it, start_agent_chat and the Inbox', () => {
    const s = mcpServerInstructions();
    expect(s).toContain('use the AgentKube.app builder: new_agent');
    expect(s).toContain('then show_build_proposal, then apply_build_proposal');
    expect(s).toContain("creates the agent's steps, skills and tools");
    expect(s).toContain('save_agent_file, save_skill and save_tool are for small edits to files that already exist');
    expect(s).toContain('run check_agent');
    expect(s).toContain('start_agent_chat');
    expect(s).toContain('check_approvals');
    expect(s).not.toMatch(/AgentKube(?!\.app)/);
  });
});

describe('agentUses', () => {
  it('skills, tools (do rows in rules, else and decisions too; not the engine\'s own) and knowledge, each once', () => {
    const { agent } = parseAgent(`---
name: support
description: Helps
skills: [tone]
tools: [lookup_order, save_files]
knowledge: [faq]
---

# Step 1: Ask
Ask.
- knowledge: faq, returns
- do lookup_order(id=?)
- if like "refund" -> do refund_order(id=?), step 2
- else -> do crm.log_call, resolve

# Step 2: Approve
Hand it to finance.
- handoff: finance
- if approved -> do pay_out, resolve
- else -> resolve
`);
    expect(agentUses(agent!)).toEqual({ skills: ['tone'], tools: ['lookup_order', 'refund_order', 'crm.log_call', 'pay_out'], knowledge: ['faq', 'returns'] });
  });
});
