import { describe, it, expect } from 'vitest';
import { parseAgent, parseProviders, resolveModel, serializeAgent } from '../src/index.js';
import { parseDo } from '../src/parse.js';

const GOOD = `---
name: intake-desk
description: Greets new patients and collects visit details
model: default
skills: [create-ticket, send-email]
builder:
  type: intake
  memory: local
  channels: [chat]
  handoff: { team: on-call, via: [chat] }
---

# Guardrails
- Never quote a repair cost.
- Must say: "A technician will contact you within 2 hours." before ending.

# Step 1: Greet and triage
Ask whether they are calling about maintenance, a showing, or something else.
- if like "maintenance" -> step 2
- if like "showing" -> step 3
- if like "speak to someone" -> handoff
- else -> step 1

# Step 2: Maintenance intake
mode: guided
instructions: steps/maintenance-intake.md
Ask for the unit number and a short description. Ask whether it is an emergency.
- capture: unit, issue, urgency
- if like "emergency" -> do create-ticket(priority=urgent), handoff
- if specific "no" -> step 4
- else -> step 2
## Guardrails
- Confirm the unit number before creating a ticket.

# Step 3: Book a showing
mode: scripted
Say exactly: "Which property, and what day and time works for you?"
- capture: property, name, preferred_time
- do send-email(to=leasing@acme.com, template=showing-request)
- run agents [site-reader, competitor-finder] together -> step 4
- run agent page-reader for each pages (max 10) in order -> step 4
- collect: findings -> research
- on failure: wait
- else -> step 4

# Step 4: Wrap up
Read back what you captured and confirm it.
- if specific "no" -> resolve
- if like "another agent please" -> agent billing-questions
- else -> step 1
`;

describe('parseAgent', () => {
  it('parses a full agent', () => {
    const { agent, diagnostics } = parseAgent(GOOD);
    expect(diagnostics.filter((d) => d.level === 'error')).toEqual([]);
    expect(agent).not.toBeNull();
    const a = agent!;
    expect(a.frontmatter.name).toBe('intake-desk');
    expect(a.guardrails).toHaveLength(2);
    expect(a.guardrails[1].mustSay).toBe('A technician will contact you within 2 hours.');
    expect(a.steps).toHaveLength(4);
    const s2 = a.steps[1];
    expect(s2.mode).toBe('guided');
    expect(s2.instructionsFile).toBe('steps/maintenance-intake.md');
    expect(s2.capture).toEqual(['unit', 'issue', 'urgency']);
    expect(s2.branches[0].then.actions[0]).toEqual({ skill: 'create-ticket', args: { priority: 'urgent' } });
    expect(s2.branches[0].then.target).toEqual({ kind: 'handoff' });
    expect(s2.branches[1].match).toBe('specific');
    expect(s2.guardrails).toHaveLength(1);
    const s3 = a.steps[2];
    expect(s3.mode).toBe('scripted');
    expect(s3.sayExactly).toBe('Which property, and what day and time works for you?');
    expect(s3.actions[0].args).toEqual({ to: 'leasing@acme.com', template: 'showing-request' });
    expect(s3.runs).toHaveLength(2);
    expect(s3.runs[1].each).toEqual({ list: 'pages', max: 10 });
    expect(s3.runs[1].order).toBe('in-order');
    expect(s3.collects[0]).toEqual({ fact: 'findings', into: 'research' });
    expect(s3.onFailure).toBe('wait');
    expect(a.steps[1].onFailure).toBeUndefined();
    expect(a.steps[3].branches[1].then.target).toEqual({ kind: 'agent', name: 'billing-questions' });
  });

  it('round-trips through serialize', () => {
    const a = parseAgent(GOOD).agent!;
    const again = parseAgent(serializeAgent(a));
    expect(again.diagnostics.filter((d) => d.level === 'error')).toEqual([]);
    const strip = (x: unknown) => JSON.parse(JSON.stringify(x, (k, v) => (k === "line" || k === "raw" ? undefined : v)));
    expect(strip(again.agent)).toEqual(strip(a));
  });

  it('parses "on failure" as a step rule and rejects other values', () => {
    const base = (rule: string) => `---\nname: x\ndescription: y\n---\n# Step 1: A\nhi\n- run agents [a, b] together -> step 2\n- collect: result -> results\n${rule}\n- else -> step 2\n# Step 2: B\n- else -> end\n`;
    expect(parseAgent(base('- on failure: continue')).agent!.steps[0].onFailure).toBe('continue');
    expect(parseAgent(base('- on failure: WAIT')).agent!.steps[0].onFailure).toBe('wait');
    const bad = parseAgent(base('- on failure: explode'));
    expect(bad.agent).toBeNull();
    expect(bad.diagnostics.map((d) => d.message).join('\n')).toMatch(/unrecognized rule "- on failure: explode"/);
    const twice = parseAgent(base('- on failure: wait\n- on failure: continue'));
    expect(twice.diagnostics.map((d) => d.message).join('\n')).toMatch(/only one "on failure"/);
    expect(serializeAgent(parseAgent(base('- on failure: wait')).agent!)).toContain('- on failure: wait');
  });

  it('rejects missing else, gaps, too many ifs, bad targets', () => {
    const bad = `---\nname: x\ndescription: y\n---\n# Step 1: A\nhi\n- if like "a" -> step 3\n# Step 3: C\n- if like "1" -> end\n- if like "2" -> end\n- if like "3" -> end\n- if like "4" -> end\n- if like "5" -> end\n- if like "6" -> end\n- else -> step 9\n`;
    const { agent, diagnostics } = parseAgent(bad);
    expect(agent).toBeNull();
    const msgs = diagnostics.map((d) => d.message).join('\n');
    expect(msgs).toMatch(/needs an "- else/);
    expect(msgs).toMatch(/without gaps/);
    expect(msgs).toMatch(/limit is 5/);
    expect(msgs).toMatch(/step 9, which does not exist/);
  });

  it('parses knowledge: frontmatter default and the per-step rule, and serializes both', () => {
    const src = `---\nname: x\ndescription: y\nknowledge: [website, policies]\n---\n# Step 1: A\nhi\n- knowledge: policies, faq\n- else -> step 2\n# Step 2: B\n- else -> end\n`;
    const { agent, diagnostics } = parseAgent(src);
    expect(diagnostics.filter((d) => d.level === 'error')).toEqual([]);
    expect(agent!.frontmatter.knowledge).toEqual(['website', 'policies']);
    expect(agent!.steps[0].knowledge).toEqual(['policies', 'faq']);
    expect(agent!.steps[1].knowledge).toEqual([]);
    const out = serializeAgent(agent!);
    expect(out).toContain('knowledge:\n  - website\n  - policies');
    expect(out).toContain('- knowledge: policies, faq');
    expect(parseAgent(out).agent!.steps[0].knowledge).toEqual(['policies', 'faq']);
    // A comma string in frontmatter is accepted; a mapping is not.
    expect(parseAgent(src.replace('[website, policies]', 'website, policies')).agent!.frontmatter.knowledge).toEqual(['website', 'policies']);
    const bad = parseAgent(src.replace('[website, policies]', '{ a: 1 }'));
    expect(bad.agent).toBeNull();
    expect(bad.diagnostics.map((d) => d.message).join('\n')).toMatch(/"knowledge" must be a list/);
  });

  it('providers.yaml: embedding and embedding_model resolve through resolveModel', () => {
    const { providers } = parseProviders('default: a/m1\nembedding: b/emb\nproviders:\n  a:\n    base_url: https://a\n    embedding_model: text-embedding-3-small\n  b:\n    base_url: https://b\n');
    expect(providers!.embedding).toBe('b/emb');
    expect(providers!.providers.a.embedding_model).toBe('text-embedding-3-small');
    expect(resolveModel('embedding', providers!)).toEqual({ provider: 'b', model: 'emb' });
    const noEmb = parseProviders('default: a/m1\nproviders:\n  a:\n    base_url: https://a\n').providers!;
    expect(resolveModel('embedding', noEmb)).toEqual({ provider: 'a', model: 'm1' });
  });

  it('providers.yaml: search names brave or serpapi with a key', () => {
    const ok = parseProviders('providers: {}\nsearch:\n  provider: brave\n  api_key: ${BRAVE_KEY}\n', { BRAVE_KEY: 'k1' });
    expect(ok.providers!.search).toEqual({ provider: 'brave', api_key: 'k1' });
    expect(ok.diagnostics).toEqual([]);
    const bad = parseProviders('providers: {}\nsearch:\n  provider: bing\n  api_key: x\n');
    expect(bad.providers!.search).toBeUndefined();
    expect(bad.diagnostics.map((d) => d.message).join('\n')).toMatch(/brave or serpapi/);
    const noKey = parseProviders('providers: {}\nsearch:\n  provider: serpapi\n');
    expect(noKey.diagnostics.map((d) => d.message).join('\n')).toMatch(/api_key is required/);
  });

  it('fails without frontmatter', () => {
    expect(parseAgent('# Step 1: A\n- else -> end\n').agent).toBeNull();
  });
});

describe('acknowledge', () => {
  it('parses quiet or brief as a step property, round-trips it, and rejects other values', async () => {
    const { parseAgent, serializeAgent } = await import('../src/index.js');
    const src = '---\nname: a\ndescription: d\n---\n# Step 1: Look up\nmode: guided\nacknowledge: brief\nFind the order.\n- else -> do lookup(id={id}), step 2\n\n# Step 2: Tell\nmode: guided\nSay what you found.\n- else -> end\n';
    const { agent, diagnostics } = parseAgent(src);
    expect(diagnostics.filter((d) => d.level === 'error')).toEqual([]);
    expect(agent!.steps[0].acknowledge).toBe('brief');
    expect(agent!.steps[1].acknowledge).toBeUndefined();
    expect(serializeAgent(agent!)).toContain('acknowledge: brief');
    const bad = parseAgent(src.replace('acknowledge: brief', 'acknowledge: loud'));
    expect(bad.diagnostics.some((d) => /acknowledge must be quiet or brief/.test(d.message))).toBe(true);
  });
});

describe('parseDo: comma lists in a value (item 1 E2E)', () => {
  it('format=png,pdf,html stays one value and never turns html into a flag', () => {
    expect(parseDo('do render(html=?, size=1440x900, name=home-final, format=png,pdf,html)')).toEqual({ skill: 'render', args: { html: '?', size: '1440x900', name: 'home-final', format: 'png,pdf,html' } });
  });
  it('a bare word first is still a flag', () => {
    expect(parseDo('do lookup(verbose, id=7)')).toEqual({ skill: 'lookup', args: { verbose: 'true', id: '7' } });
  });
});

describe('parseDo: dotted tool names', () => {
  it('undotted names parse as before', () => {
    expect(parseDo('do lookup')).toEqual({ skill: 'lookup', args: {} });
    expect(parseDo('do find-patient(name={name})')).toEqual({ skill: 'find-patient', args: { name: '{name}' } });
    expect(parseDo('do workday_get_rates')).toEqual({ skill: 'workday_get_rates', args: {} });
  });
  it('dots inside a name are kept, and do: reads as do', () => {
    expect(parseDo('do workday.get_rates')).toEqual({ skill: 'workday.get_rates', args: {} });
    expect(parseDo('do workday.submit_election(plan={plan})')).toEqual({ skill: 'workday.submit_election', args: { plan: '{plan}' } });
    expect(parseDo('do: workday.get_rates')).toEqual({ skill: 'workday.get_rates', args: {} });
  });
  it('a dot at either end, or two in a row, is still refused', () => {
    expect(parseDo('do .rates')).toBeNull();
    expect(parseDo('do workday.')).toBeNull();
    expect(parseDo('do workday..rates')).toBeNull();
  });
  it('an agent file with dotted do rules parses, in a step and in a branch, and serializes back', () => {
    const src = [
      '---', 'name: oe', 'description: enrollment', '---', '',
      '# Step 1: Rates', 'mode: guided', 'Show the rates.', '- do: workday.get_rates', '- do entra.verify_user(id={id})',
      '- if like "done" -> do workday.submit_election, step 2', '- else -> step 1', '',
      '# Step 2: Done', 'mode: scripted', 'Say exactly: "Thanks."', '- else -> end', '',
    ].join('\n');
    const { agent, diagnostics } = parseAgent(src);
    expect(diagnostics.filter((d) => d.level === 'error')).toEqual([]);
    expect(agent!.steps[0].actions.map((a) => a.skill)).toEqual(['workday.get_rates', 'entra.verify_user']);
    expect(agent!.steps[0].branches[0].then.actions[0].skill).toBe('workday.submit_election');
    const again = parseAgent(serializeAgent(agent!));
    expect(again.diagnostics.filter((d) => d.level === 'error')).toEqual([]);
    expect(again.agent!.steps[0].actions.map((a) => a.skill)).toEqual(['workday.get_rates', 'entra.verify_user']);
  });
});
