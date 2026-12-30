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
  it('steer to building in this chat, start_agent_chat for every chat or run, the Inbox and check_agent after building; no builder to choose, no talk of accounts or credits', () => {
    const s = mcpServerInstructions();
    expect(s).toContain('Build agents in this chat: new_agent or edit_agent gives the guide, builder_message sends files');
    expect(s).toContain('then show_build_proposal and apply_build_proposal');
    expect(s).toContain('Chat with, run, ask or use an agent: start_agent_chat, the real chat; stay in it. A try: only if the person asks to try or demo.');
    expect(s).not.toMatch(/builder "agentkube"|AgentKube\.app's builder|own key|in the plan/);
    expect(s).toContain('save_agent_file, save_skill and save_tool: small edits to existing files only');
    expect(s).toContain("run_agent, rerun_test and test_model run on your organization's model: call them only when the person asks for exactly that.");
    expect(s).toContain('do not ask or explain which account, model or credits are used unless the person asks');
    expect(s).toContain(words('buildInChat.onlyHere', 'sdk'));
    expect(s).toContain('run check_agent');
    expect(s).toContain('check_approvals');
    expect(s).not.toMatch(/AgentKube(?!\.app)/);
  });
  it('the first 512 characters stand alone (some AI apps read no more): every key point but check_agent, in whole lines', () => {
    const s = mcpServerInstructions();
    const head = s.slice(0, 512);
    const whole = head.slice(0, head.lastIndexOf('\n'));
    for (const k of ['new_agent', 'builder_message', 'apply_build_proposal', "Never build on the person's computer", 'Chat with, run, ask or use an agent: start_agent_chat', 'small edits', 'Inbox', 'check_approvals']) expect(whole, k).toContain(k);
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
    expect(agentUses(agent!)).toEqual({ skills: ['tone'], tools: ['lookup_order', 'refund_order', 'crm.log_call', 'pay_out'], knowledge: ['faq', 'returns'], agents: [] });
  });
  it('agents: the agents its run rows start, each once', () => {
    const { agent } = parseAgent('---\nname: manager\ndescription: Runs the team\n---\n\n# Step 1: Write\nWrite it.\n- run agents [linkedin-writer, qa-reviewer] in order -> step 2\n- else -> step 2\n\n# Step 2: Check\nCheck it.\n- run agent qa-reviewer for each drafts (max 3) together -> step 3\n- else -> step 3\n\n# Step 3: Done\nDone.\n- else -> resolve\n');
    expect(agentUses(agent!).agents).toEqual(['linkedin-writer', 'qa-reviewer']);
  });
  it('agents: run-row agents and handoff reviewers together, each once', () => {
    const { agent } = parseAgent('---\nname: manager\ndescription: Runs the team\n---\n\n# Step 1: Write\nWrite it.\n- run agents [linkedin-writer] in order -> step 2\n- else -> step 2\n\n# Step 2: Check\nCheck the draft.\n- handoff: agent qa-reviewer (max 2 rounds)\n- if approved -> resolve\n- if changes -> step 1\n- else -> resolve\n');
    expect(agentUses(agent!).agents).toEqual(['linkedin-writer', 'qa-reviewer']);
  });
});
