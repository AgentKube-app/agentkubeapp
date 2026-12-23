// Building in your chat: the build guide (the public file formats, the agent types given, teams of agents, how to build) and
// the next list (what the files so far still miss, each with what to build and why).
import { describe, expect, it } from 'vitest';
import { AI_APP_CALLER, buildGuide, buildNext, nextText, parseAgent, words } from '../src/index.js';

const TYPES = [
  { type: 'support', title: 'Prompt', summary: 'The standard agent.', status: 'active' as const, steps: { min: 1, max: 1 }, mustHave: ['Exactly one step.'], ask: ['What should it answer?'] },
  { type: 'workflow', title: 'Workflow', summary: 'Several steps.', status: 'active' as const, steps: { min: 2 }, mustHave: ['Two or more steps.'], ask: [] },
  { type: 'sales', title: 'Sales', summary: 'On hold.', status: 'on-hold' as const, steps: { min: 1 }, mustHave: [], ask: [] },
];

const MANAGER = parseAgent(`---
name: manager
description: Runs the marketing team
tools: [read_page, read_website]
skills: [brand-voice]
knowledge: [brand-book]
builder:
  type: workflow
---

# Step 1: Draft
mode: autonomous
Have the writer draft the post, then the reviewer check it.
- run agents [linkedin-writer, qa-reviewer] in order -> step 2
- else -> step 2

# Step 2: Approve
mode: guided
Read the site, then hand the post to the marketing team.
- do read_website(url={site})
- handoff: marketing
- if approved -> resolve
- if changes -> step 1
- else -> step 2
`).agent!;

describe('the build guide', () => {
  const g = buildGuide(TYPES);
  it('how to build, teams of agents, the types given (on hold ones marked), and the agent, skill and tool formats', () => {
    for (const k of ['buildInChat.guide.intro', 'buildInChat.guide.process', 'buildInChat.guide.teams', 'buildInChat.guide.agentFile', 'buildInChat.guide.skillFile', 'buildInChat.guide.toolFile', 'buildInChat.guide.send'] as const) expect(g).toContain(words(k, 'sdk'));
    expect(g).toContain('- support (Prompt): The standard agent. Steps: exactly 1.');
    expect(g).toContain('  Must have: Exactly one step.');
    expect(g).toContain('  Ask: What should it answer?');
    expect(g).toContain('- workflow (Workflow): Several steps. Steps: 2 or more.');
    expect(g).toContain('- sales (Sales), on hold: never choose it for a new agent.');
    // the process the owner decided: the questions that matter, roles, types, every file, test_tool
    for (const k of ['the goal', 'audience', 'sources', 'who approves', 'Design the roles', 'test_tool', 'run agents [writer, reviewer] in order', 'reviewer (QA)', 'handoff: <team>']) expect(g).toContain(k);
    expect(g).not.toMatch(/AgentKube(?!\.app)/);
  });
  it('the caller', () => { expect(AI_APP_CALLER).toBe('ai-app'); });
});

describe('the next list', () => {
  const none = { agents: new Set<string>(), skills: new Set<string>(), tools: new Set<string>(), knowledge: new Set<string>() };
  it('a step reviewed by an agent (- handoff: agent <name> (max N rounds)): the missing reviewer is in next, once; the guide shows the row', () => {
    const m = parseAgent('---\nname: marketing-manager\ndescription: Runs the marketing team\nbuilder:\n  type: workflow\n  handoff:\n    team: marketing\n---\n\n# Step 1: Draft\nHave the writer draft the post.\n- run agents [linkedin-writer] in order -> step 2\n- else -> step 2\n\n# Step 2: Review\nHave the post reviewed.\n- handoff: agent qa-reviewer (max 2 rounds)\n- if approved -> resolve\n- if changes -> step 1\n- else -> resolve\n').agent!;
    const items = buildNext({ agents: [{ name: 'marketing-manager', file: m }], have: { ...none, agents: new Set(['marketing-manager']) } });
    expect(items.map((i) => [i.kind, i.name])).toEqual([['agent', 'linkedin-writer'], ['agent', 'qa-reviewer']]);
    expect(items[1].text).toBe('build agent qa-reviewer: step 2 of marketing-manager hands its work to it for review (handoff: agent qa-reviewer, max 2 rounds)');
    expect(buildNext({ agents: [{ name: 'marketing-manager', file: m }], have: { ...none, agents: new Set(['marketing-manager', 'linkedin-writer', 'qa-reviewer']) } })).toEqual([]);
    expect(buildGuide(TYPES)).toContain('handoff: agent <name> (max N rounds)');
    expect(buildGuide(TYPES)).toContain('handoff: agent qa-reviewer (max 2 rounds)');
  });
  it('the manager alone: the agents its run row names, its tool (with the step that uses it), skill and knowledge; read_page is the engine\'s own', () => {
    const items = buildNext({ agents: [{ name: 'manager', file: MANAGER }], have: { ...none, agents: new Set(['manager']) } });
    expect(items.map((i) => [i.kind, i.name])).toEqual([['agent', 'linkedin-writer'], ['agent', 'qa-reviewer'], ['tool', 'read_website'], ['skill', 'brand-voice'], ['knowledge', 'brand-book']]);
    expect(items[0].text).toBe('build agent linkedin-writer: step 1 of manager runs it (run agents [linkedin-writer, qa-reviewer] in order)');
    expect(items[2].text).toBe('build tool read_website: step 2 of manager (Approve) uses it; then test it with test_tool');
    expect(nextText(items)).toBe([words('buildInChat.nextHeading', 'sdk'), ...items.map((i) => `- ${i.text}`)].join('\n'));
  });
  it('the type\'s and the file\'s problems; the agent file itself when there is none; Ready when nothing is missing', () => {
    const items = buildNext({ agents: [{ name: 'manager', file: MANAGER }], have: { agents: new Set(['manager', 'linkedin-writer', 'qa-reviewer']), skills: new Set(['brand-voice']), tools: new Set(['read_website']), knowledge: new Set(['brand-book']) }, typeProblems: { manager: ['a workflow agent has at least 2 steps; this one has 1.'] }, fileProblems: { manager: ['step 1 points at agents/manager/x.md, which is not there yet: send it'] } });
    expect(items.map((i) => i.text)).toEqual(['fix manager for its type workflow: a workflow agent has at least 2 steps; this one has 1.', 'fix manager: step 1 points at agents/manager/x.md, which is not there yet: send it']);
    expect(buildNext({ agents: [], have: none, missingAgentFile: 'marketing' }).map((i) => i.text)).toEqual(['send agents/marketing.md: the agent this conversation builds has no file yet']);
    const ready = buildNext({ agents: [{ name: 'manager', file: MANAGER }], have: { agents: new Set(['manager', 'linkedin-writer', 'qa-reviewer']), skills: new Set(['brand-voice']), tools: new Set(['read_website']), knowledge: new Set(['brand-book']) } });
    expect(ready).toEqual([]);
    expect(nextText(ready)).toBe('Ready: show the proposal and apply it when the person agrees.');
  });
  it('an MCP server\'s tool (server.tool) is check_agent\'s, never on the list; each missing thing once', () => {
    const a = parseAgent('---\nname: a\ndescription: d\ntools: [crm.lookup, x]\n---\n\n# Step 1: S\nDo.\n- do x(a=1)\n- else -> resolve\n').agent!;
    const b = parseAgent('---\nname: b\ndescription: d\ntools: [x]\n---\n\n# Step 1: S\nDo.\n- else -> resolve\n').agent!;
    expect(buildNext({ agents: [{ name: 'a', file: a }, { name: 'b', file: b }], have: none }).map((i) => [i.kind, i.name, i.agent])).toEqual([['tool', 'x', 'a']]);
  });
});
