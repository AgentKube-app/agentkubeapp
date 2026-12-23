import YAML from 'yaml';
import type { AgentFile, DoAction, Sequence, Step, Target } from './types.js';
import { waitToString } from './wait.js';

export function targetToString(t: Target): string {
  switch (t.kind) {
    case 'step': return `step ${t.n}`;
    case 'end': return 'end';
    case 'resolve': return 'resolve';
    case 'handoff': return 'handoff';
    case 'agent': return `agent ${t.name}`;
  }
}

export function doToString(d: DoAction): string {
  const args = Object.entries(d.args);
  if (args.length === 0) return `do ${d.skill}`;
  return `do ${d.skill}(${args.map(([k, v]) => (v === 'true' ? k : `${k}=${/[\s,()]/.test(v) ? JSON.stringify(v) : v}`)).join(', ')})`;
}

export function sequenceToString(s: Sequence): string {
  return [...s.actions.map(doToString), targetToString(s.target)].join(', ');
}

const SAY_EXACTLY_LINE = /^\s*Say exactly:\s*"[^"]*"/i;

/** S2-18: a scripted step's `sayExactly` is written into its prose, so an edited "Say exactly" text survives Save
 *  (the parser reads it back from that line). The existing line is replaced in place; with none, it goes first. */
export function proseWithSayExactly(s: Pick<Step, 'mode' | 'prose' | 'sayExactly'>): string {
  const prose = s.prose || '';
  if (s.mode !== 'scripted' || s.sayExactly === undefined || !s.sayExactly.trim()) return prose;
  const line = `Say exactly: "${s.sayExactly.replace(/"/g, '”')}"`;
  const lines = prose ? prose.split('\n') : [];
  const at = lines.findIndex((l) => SAY_EXACTLY_LINE.test(l));
  if (at >= 0) lines[at] = lines[at].replace(SAY_EXACTLY_LINE, line);
  else lines.unshift(line);
  return lines.join('\n');
}

export function stepToMarkdown(s: Step): string {
  const out: string[] = [`# Step ${s.n}: ${s.name}`];
  if (s.mode !== 'guided') out.push(`mode: ${s.mode}`);
  if (s.instructionsFile) out.push(`instructions: ${s.instructionsFile}`);
  if (s.acknowledge) out.push(`acknowledge: ${s.acknowledge}`);
  const prose = proseWithSayExactly(s);
  if (prose) out.push(prose);
  if (s.capture.length) out.push(`- capture: ${s.capture.join(', ')}`);
  for (const b of s.branches) out.push(`- if ${b.match} "${b.text}" -> ${sequenceToString(b.then)}`);
  for (const a of s.actions) out.push(`- ${doToString(a)}`);
  for (const r of s.runs) {
    const order = r.order === 'in-order' ? 'in order' : 'together';
    if (r.each) out.push(`- run agent ${r.agents[0]} for each ${r.each.list}${r.each.max ? ` (max ${r.each.max})` : ''} ${order} -> step ${r.then.n}`);
    else out.push(`- run agents [${r.agents.join(', ')}] ${order} -> step ${r.then.n}`);
  }
  for (const c of s.collects) out.push(`- collect: ${c.fact} -> ${c.into}`);
  if (s.knowledge?.length) out.push(`- knowledge: ${s.knowledge.join(', ')}`);
  if (s.onFailure) out.push(`- on failure: ${s.onFailure}`);
  if (s.handoff) out.push(`- handoff: ${s.handoff}`);
  if (s.handoffAgent) out.push(`- handoff: agent ${s.handoffAgent.name}${s.handoffAgent.maxRounds !== 3 ? ` (max ${s.handoffAgent.maxRounds} rounds)` : ''}`);
  if (s.wait) out.push(`- wait: ${waitToString(s.wait)}`);
  if (s.decisions?.approved) out.push(`- if approved -> ${sequenceToString(s.decisions.approved)}`);
  if (s.decisions?.changes) out.push(`- if changes -> ${sequenceToString(s.decisions.changes)}`);
  if (s.else) out.push(`- else -> ${sequenceToString(s.else)}`);
  if (s.guardrails.length) { out.push('## Guardrails'); for (const g of s.guardrails) out.push(`- ${g.text}`); }
  return out.join('\n');
}

export function serializeAgent(a: AgentFile): string {
  const fm = YAML.stringify(a.frontmatter).trimEnd();
  const parts: string[] = [`---\n${fm}\n---`, ''];
  if (a.guardrails.length) parts.push(['# Guardrails', ...a.guardrails.map((g) => `- ${g.text}`)].join('\n'), '');
  for (const p of a.prose) parts.push(`# ${p.heading}\n${p.body}`, '');
  for (const s of a.steps) parts.push(stepToMarkdown(s), '');
  return parts.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}
