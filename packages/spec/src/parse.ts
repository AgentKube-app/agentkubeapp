import YAML from 'yaml';
import { checkSchedules } from './schedules.js';
import { parseWait } from './wait.js';
import { AGENT_ACCESS_INVALID, parseAgentAccess } from './agent-access.js';
import { parseA2aFlag } from './a2a.js';
import { headingText } from './linear.js';
import type {
  AgentFile, Branch, Diagnostic, DoAction, Frontmatter, Guardrail, ParseResult,
  RunRow, Sequence, Step, StepMode, Target, ToolRule,
} from './types.js';

/** Item 6 F1: parse one rule value (`needs-ok`, `after-approval`, `after-confirm`, `after-step N`); null when unknown. */
export function parseRule(v: string): ToolRule | null {
  const t = String(v ?? '').trim().toLowerCase();
  if (t === 'needs-ok') return { kind: 'needs-ok' };
  if (t === 'after-approval') return { kind: 'after-approval' };
  if (t === 'after-confirm') return { kind: 'after-confirm' };
  const m = t.match(/^after-step\s+(\d+)$/);
  return m && Number(m[1]) >= 1 ? { kind: 'after-step', n: Number(m[1]) } : null;
}

/** "save_files runs only after the person approves": a rule as a plain sentence (console, refusals). */
export function ruleSentence(key: string, rule: ToolRule): string {
  switch (rule.kind) {
    case 'needs-ok': return `${key} always asks the person's OK before it runs`;
    case 'after-approval': return `${key} runs only after the person approves`;
    case 'after-confirm': return `${key} runs only after the person confirms the details`;
    case 'after-step': return `${key} runs only once the conversation reaches step ${rule.n}`;
  }
}

const STEP_MARK = /^#\s+Step\s+(\d+)\s*:/i;
/** "# Step 2: Name" → its number and name; null for any other line. */
function stepHeading(line: string): { n: number; name: string } | null {
  const mark = STEP_MARK.exec(line);
  const name = mark && headingText(line.slice(mark[0].length), 0);
  return mark && name ? { n: Number(mark[1]), name } : null;
}
/** "# Name" → the name; null for any other line. */
const h1Text = (line: string): string | null => (line.startsWith('#') ? headingText(line.slice(1), 1) : null);
const H2_GUARD = /^##\s+Guardrails\s*$/i;
const MUST_SAY = /^Must say:\s*"([^"]+)"/i;
const SAY_EXACTLY = /^Say exactly:\s*"([^"]+)"/i;
const MODES: StepMode[] = ['scripted', 'guided', 'autonomous'];

export function splitFrontmatter(src: string): { fm: string | null; body: string; bodyStartLine: number } {
  const lines = src.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return { fm: null, body: src, bodyStartLine: 1 };
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') {
      return { fm: lines.slice(1, i).join('\n'), body: lines.slice(i + 1).join('\n'), bodyStartLine: i + 2 };
    }
  }
  return { fm: null, body: src, bodyStartLine: 1 };
}

export function parseTarget(s: string): Target | null {
  const t = s.trim();
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^step\s+(\d+)$/i))) return { kind: 'step', n: Number(m[1]) };
  if (/^end$/i.test(t)) return { kind: 'end' };
  if (/^resolve$/i.test(t)) return { kind: 'resolve' };
  if (/^handoff$/i.test(t)) return { kind: 'handoff' };
  if ((m = t.match(/^agent\s+([A-Za-z0-9_-]+)$/i))) return { kind: 'agent', name: m[1] };
  return null;
}

export function parseDo(s: string): DoAction | null {
  // a tool name may have dots inside (`workday.get_rates`, as the v3 design writes MCP tools), and `do:` reads as `do`.
  const m = s.trim().match(/^do(?::\s*|\s+)([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*)(?:\((.*)\))?$/i);
  if (!m) return null;
  const args: Record<string, string> = {};
  if (m[2] && m[2].trim()) {
    // A bare word right after `key=value` continues that value: `format=png,pdf,html` is one list, not format=png plus the flags
    // pdf and html (R7/item 1 E2E: the `html` flag overwrote `html=?` with "true" and the final page rendered blank). A bare word
    // first, or after another bare word, is still a flag.
    let last: string | undefined;
    for (const part of splitTopLevel(m[2], ',')) {
      const eq = part.indexOf('=');
      if (eq === -1) {
        const word = part.trim();
        if (last !== undefined && /^[^\s"'=]+$/.test(word)) { args[last] = `${args[last]},${word}`; continue; }
        args[word] = 'true'; last = undefined; continue;
      }
      last = part.slice(0, eq).trim();
      args[last] = stripQuotes(part.slice(eq + 1).trim());
    }
  }
  return { skill: m[1], args };
}

function stripQuotes(v: string): string {
  return v.length >= 2 && ((v[0] === '"' && v.at(-1) === '"') || (v[0] === "'" && v.at(-1) === "'")) ? v.slice(1, -1) : v;
}

function splitTopLevel(s: string, sep: string): string[] {
  const out: string[] = []; let depth = 0; let cur = ''; let q: string | null = null;
  for (const ch of s) {
    if (q) { cur += ch; if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === sep && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

export function parseSequence(s: string): { seq: Sequence | null; error?: string } {
  const parts = splitTopLevel(s, ',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return { seq: null, error: 'empty sequence' };
  const actions: DoAction[] = [];
  let target: Target | null = null;
  for (const p of parts) {
    if (/^do(\s|:)/i.test(p)) {
      const d = parseDo(p);
      if (!d) return { seq: null, error: `bad action "${p}"` };
      if (target) return { seq: null, error: 'actions must come before the target' };
      actions.push(d);
      continue;
    }
    const t = parseTarget(p);
    if (!t) return { seq: null, error: `unknown target "${p}"` };
    if (target) return { seq: null, error: 'only one target per sequence' };
    target = t;
  }
  if (!target) return { seq: null, error: 'sequence has no target' };
  return { seq: { actions, target } };
}

function parseRun(rest: string, line: number): { run: RunRow | null; error?: string } {
  // run agents [a, b] together -> step 3
  // run agent x for each pages (max 10) together -> step 3
  const arrow = rest.lastIndexOf('->');
  if (arrow === -1) return { run: null, error: 'run row needs "-> step N"' };
  const left = rest.slice(0, arrow).trim();
  const target = parseTarget(rest.slice(arrow + 2));
  if (!target || target.kind !== 'step') return { run: null, error: 'run row must target a step' };
  const stepTarget = target as { kind: 'step'; n: number };
  let m: RegExpMatchArray | null;
  if ((m = left.match(/^agents\s*\[([^\]]*)\]\s*(together|in order)?$/i))) {
    const agents = m[1].split(',').map((a) => a.trim()).filter(Boolean);
    if (agents.length === 0) return { run: null, error: 'run agents list is empty' };
    return { run: { agents, order: m[2]?.toLowerCase() === 'in order' ? 'in-order' : 'together', then: stepTarget, line } };
  }
  if ((m = left.match(/^agent\s+([A-Za-z0-9_-]+)\s+for each\s+([A-Za-z0-9_-]+)\s*(?:\(max\s+(\d+)\))?\s*(together|in order)?$/i))) {
    return {
      run: {
        agents: [m[1]], each: { list: m[2], max: m[3] ? Number(m[3]) : undefined },
        order: m[4]?.toLowerCase() === 'in order' ? 'in-order' : 'together', then: stepTarget, line,
      },
    };
  }
  return { run: null, error: `bad run row "${left}"` };
}

/** the rounds of changes an agent reviewer may ask for before a person decides: the default and the limits. */
export const HANDOFF_AGENT_ROUNDS = { default: 3, min: 1, max: 10 } as const;

/** the part after `- handoff: agent`: `<name>` and an optional `(max N rounds)`, N 1–10 (default 3). */
export function parseHandoffAgent(rest: string): { name: string; maxRounds: number } | { error: string } {
  const example = '"- handoff: agent reviewer" or "- handoff: agent reviewer (max 3 rounds)"';
  const m = rest.trim().match(/^([A-Za-z0-9_-]+)\s*(?:\(\s*max\s+(\d+)\s+rounds?\s*\))?$/i);
  if (!m) return { error: `handoff to an agent needs the agent's name, for example ${example}` };
  const n = m[2] === undefined ? HANDOFF_AGENT_ROUNDS.default : Number(m[2]);
  if (!Number.isInteger(n) || n < HANDOFF_AGENT_ROUNDS.min || n > HANDOFF_AGENT_ROUNDS.max) return { error: `handoff to agent ${m[1]}: max rounds must be ${HANDOFF_AGENT_ROUNDS.min} to ${HANDOFF_AGENT_ROUNDS.max}, not ${m[2]}` };
  return { name: m[1], maxRounds: n };
}

export function parseAgent(src: string): ParseResult {
  const diagnostics: Diagnostic[] = [];
  const { fm, body, bodyStartLine } = splitFrontmatter(src);
  if (fm === null) {
    diagnostics.push({ level: 'error', message: 'missing frontmatter (--- block) at top of file', line: 1 });
    return { agent: null, diagnostics };
  }
  let frontmatter: Frontmatter;
  try {
    const parsed = YAML.parse(fm) ?? {};
    if (typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('frontmatter must be a mapping');
    frontmatter = parsed as Frontmatter;
  } catch (e) {
    diagnostics.push({ level: 'error', message: `frontmatter YAML: ${(e as Error).message}`, line: 2 });
    return { agent: null, diagnostics };
  }
  if (!frontmatter.name || typeof frontmatter.name !== 'string') diagnostics.push({ level: 'error', message: 'frontmatter needs "name"', line: 2 });
  if (!frontmatter.description || typeof frontmatter.description !== 'string') diagnostics.push({ level: 'error', message: 'frontmatter needs "description"', line: 2 });
  if (frontmatter.knowledge !== undefined) {
    const k = frontmatter.knowledge as unknown;
    if (typeof k === 'string') frontmatter.knowledge = k.split(',').map((x) => x.trim()).filter(Boolean);
    else if (!Array.isArray(k) || k.some((x) => typeof x !== 'string')) {
      diagnostics.push({ level: 'error', message: 'frontmatter "knowledge" must be a list of source ids', line: 2 });
      delete frontmatter.knowledge;
    }
  }
  // Public sites the agent may read with read_page: host names; a site allows its subdomains.
  if (frontmatter.web !== undefined) {
    const w = frontmatter.web as unknown;
    const list = typeof w === 'string' ? w.split(',').map((x) => x.trim()).filter(Boolean) : w;
    const host = /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;
    if (!Array.isArray(list) || list.some((x) => typeof x !== 'string' || !host.test(x.replace(/^https?:\/\//i, '').replace(/\/.*$/, '')))) {
      diagnostics.push({ level: 'error', message: 'frontmatter "web" must be a list of site names, for example [example.org]', line: 2 });
      delete frontmatter.web;
    } else frontmatter.web = (list as string[]).map((x) => x.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase());
  }

  // The agent runtime: agentkubeapp or claude (absent: the organization's default). Another value is a warning and is dropped, so
  // the agent still runs (on the default).
  if (frontmatter.runtime !== undefined) {
    const v = typeof frontmatter.runtime === 'string' ? (frontmatter.runtime as string).trim().toLowerCase() : frontmatter.runtime;
    if (v === 'agentkubeapp' || v === 'claude') frontmatter.runtime = v; else if (v === 'ours') frontmatter.runtime = 'agentkubeapp'; // an agent file saved before the rename
    else {
      diagnostics.push({ level: 'warning', message: 'frontmatter "runtime" must be agentkubeapp or claude; using the organization\'s default', line: 2 });
      delete frontmatter.runtime;
    }
  }

  // G9 + M7: who may talk to the agent (public, signed-in, members or private, { teams: [...] }). An unknown word is a
  // warning and is dropped (the default applies); a teams form that names no team is an error (the agent does not run).
  if (frontmatter.access !== undefined) {
    const r = parseAgentAccess(frontmatter.access);
    if (r.value !== undefined) frontmatter.access = r.value;
    else {
      diagnostics.push({ level: r.error ? 'error' : 'warning', message: r.error ?? r.warning ?? AGENT_ACCESS_INVALID, line: 2 });
      delete frontmatter.access;
    }
  }

  // A2A: `a2a: true` turns the agent's Agent Card and A2A endpoint on. Another value is a warning and is dropped (off).
  if (frontmatter.a2a !== undefined) {
    const r = parseA2aFlag(frontmatter.a2a);
    if (r.value !== undefined) frontmatter.a2a = r.value;
    else {
      diagnostics.push({ level: 'warning', message: r.warning!, line: 2 });
      delete frontmatter.a2a;
    }
  }

  // Item 6 F1: tool rules. Keys are a tool name or `tool.preset`; values one of the four rules.
  if (frontmatter.rules !== undefined) {
    const r = frontmatter.rules as unknown;
    if (!r || typeof r !== 'object' || Array.isArray(r)) {
      diagnostics.push({ level: 'error', message: 'frontmatter "rules" must be a mapping of tool → rule, for example { save_files: after-approval }', line: 2 });
      delete frontmatter.rules;
    } else {
      const clean: Record<string, string> = {};
      for (const [k, v] of Object.entries(r as Record<string, unknown>)) {
        if (!/^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)?$/.test(k)) { diagnostics.push({ level: 'error', message: `rules: "${k}" must be a tool name or tool.preset`, line: 2 }); continue; }
        const rule = typeof v === 'string' ? parseRule(v) : null;
        if (!rule) { diagnostics.push({ level: 'error', message: `rules: "${k}: ${String(v)}" must be needs-ok, after-approval, after-confirm or after-step N`, line: 2 }); continue; }
        clean[k] = rule.kind === 'after-step' ? `after-step ${rule.n}` : rule.kind;
      }
      frontmatter.rules = clean;
    }
  }

  // `builder.handoff.wait`: the waits before the automatic follow-ups. Bad values are warnings and are dropped.
  const ho = (frontmatter.builder as { handoff?: unknown } | undefined)?.handoff;
  if (ho && typeof ho === 'object' && !Array.isArray(ho) && (ho as { wait?: unknown }).wait !== undefined) {
    const h = ho as { wait?: unknown };
    const { wait, errors } = parseWait(h.wait);
    for (const e of errors) diagnostics.push({ level: 'warning', message: `builder.handoff.wait: ${e}; the team's or the default waits apply`, line: 2 });
    if (wait) h.wait = wait; else delete h.wait;
  }

  // scheduled runs. Bad entries are errors; the clean list replaces the raw one.
  if (frontmatter.schedules !== undefined) {
    const { schedules, errors } = checkSchedules(frontmatter.schedules);
    for (const e of errors) diagnostics.push({ level: 'error', message: e, line: 2 });
    if (schedules.length) frontmatter.schedules = schedules; else delete frontmatter.schedules;
  }

  const lines = body.split(/\r?\n/);
  const guardrails: Guardrail[] = [];
  const prose: { heading: string; body: string }[] = [];
  const steps: Step[] = [];

  type Section = { kind: 'guardrails' | 'step' | 'prose'; heading: string; n?: number; start: number; lines: string[] };
  const sections: Section[] = [];
  let cur: Section | null = null;
  lines.forEach((raw, i) => {
    const lineNo = bodyStartLine + i;
    const sm = stepHeading(raw);
    const hm = h1Text(raw);
    if (sm) { cur = { kind: 'step', heading: sm.name, n: sm.n, start: lineNo, lines: [] }; sections.push(cur); return; }
    if (hm && !raw.startsWith('##')) {
      const kind = /^guardrails$/i.test(hm) ? 'guardrails' : 'prose';
      cur = { kind, heading: hm, start: lineNo, lines: [] }; sections.push(cur); return;
    }
    if (!cur) { if (raw.trim()) diagnostics.push({ level: 'warning', message: 'text before the first heading is ignored', line: lineNo }); return; }
    cur.lines.push(raw);
  });

  const parseGuardLine = (raw: string, line: number): Guardrail => {
    const text = raw.replace(/^-\s*/, '').trim();
    const m = text.match(MUST_SAY);
    return m ? { text, mustSay: m[1], line } : { text, line };
  };

  for (const sec of sections) {
    if (sec.kind === 'guardrails') {
      sec.lines.forEach((raw, j) => { if (raw.trim().startsWith('-')) guardrails.push(parseGuardLine(raw, sec.start + 1 + j)); });
      continue;
    }
    if (sec.kind === 'prose') { prose.push({ heading: sec.heading, body: sec.lines.join('\n').trim() }); continue; }

    const step: Step = {
      n: sec.n!, name: sec.heading, mode: 'guided', prose: '', capture: [], branches: [], actions: [], runs: [], collects: [], knowledge: [], guardrails: [], line: sec.start,
    };
    const proseLines: string[] = [];
    let inGuard = false; let propsDone = false;
    sec.lines.forEach((raw, j) => {
      const line = sec.start + 1 + j;
      const t = raw.trim();
      if (!t) return;
      if (H2_GUARD.test(t)) { inGuard = true; return; }
      if (inGuard) { if (t.startsWith('-')) step.guardrails.push(parseGuardLine(t, line)); return; }
      let m: RegExpMatchArray | null;
      if (!propsDone && (m = t.match(/^mode:\s*(\w+)\s*$/i))) {
        const mode = m[1].toLowerCase() as StepMode;
        if (MODES.includes(mode)) step.mode = mode; else diagnostics.push({ level: 'error', message: `unknown mode "${m[1]}"`, line });
        return;
      }
      if (!propsDone && (m = t.match(/^instructions:\s*(\S+)\s*$/i))) { step.instructionsFile = m[1]; return; }
      if (!propsDone && (m = t.match(/^acknowledge:\s*(\w+)\s*$/i))) {
        const v = m[1].toLowerCase();
        if (v === 'quiet' || v === 'brief') step.acknowledge = v; else diagnostics.push({ level: 'error', message: `acknowledge must be quiet or brief, not "${m[1]}"`, line });
        return;
      }
      propsDone = true;
      if (!t.startsWith('-')) {
        const se = t.match(SAY_EXACTLY);
        if (se) step.sayExactly = se[1];
        proseLines.push(t);
        return;
      }
      const rule = t.replace(/^-\s*/, '');
      if ((m = rule.match(/^capture:\s*(.+)$/i))) { step.capture.push(...m[1].split(',').map((s) => s.trim()).filter(Boolean)); return; }
      if ((m = rule.match(/^knowledge:\s*(.+)$/i))) { step.knowledge.push(...m[1].split(',').map((s) => s.trim()).filter(Boolean)); return; }
      if ((m = rule.match(/^collect:\s*([A-Za-z0-9_-]+)\s*->\s*([A-Za-z0-9_-]+)\s*$/i))) { step.collects.push({ fact: m[1], into: m[2] }); return; }
      if ((m = rule.match(/^on failure:\s*(wait|continue)\s*$/i))) {
        if (step.onFailure) diagnostics.push({ level: 'error', message: 'only one "on failure" per step', line });
        step.onFailure = m[1].toLowerCase() as Step['onFailure']; return;
      }
      // `- handoff: agent <name> (max N rounds)`: an agent reviews instead of a team (read before the team form,
      // which would take "agent x" as a team's name)
      if ((m = rule.match(/^handoff:\s*agent\b\s*(.*)$/i))) {
        const r = parseHandoffAgent(m[1]);
        if ('error' in r) { diagnostics.push({ level: 'error', message: r.error, line }); return; }
        if (step.handoff || step.handoffAgent) diagnostics.push({ level: 'error', message: 'only one handoff per step: a team or an agent, not both', line });
        step.handoffAgent = r; return;
      }
      if ((m = rule.match(/^handoff:\s*(.*)$/i))) {
        const team = m[1].trim();
        if (!/^[A-Za-z0-9][A-Za-z0-9 _.-]*$/.test(team)) { diagnostics.push({ level: 'error', message: `handoff needs a team name, for example "- handoff: reviewers"`, line }); return; }
        if (step.handoffAgent) diagnostics.push({ level: 'error', message: 'only one handoff per step: a team or an agent, not both', line });
        else if (step.handoff) diagnostics.push({ level: 'error', message: 'only one handoff per step', line });
        step.handoff = team; return;
      }
      if ((m = rule.match(/^wait:\s*(.*)$/i))) {
        if (step.wait) diagnostics.push({ level: 'warning', message: 'only one "wait" per step; the first is used', line });
        else {
          const { wait, errors } = parseWait(m[1].trim() || undefined);
          for (const e of errors) diagnostics.push({ level: 'warning', message: `wait: ${e}; the team's or the default waits apply`, line });
          if (!m[1].trim()) diagnostics.push({ level: 'warning', message: 'wait needs durations, for example "- wait: 60s - 180s", or off', line });
          if (wait) step.wait = wait;
        }
        return;
      }
      if ((m = rule.match(/^if\s+(approved|changes)\s*->\s*(.+)$/i))) {
        const which = m[1].toLowerCase() as 'approved' | 'changes';
        const { seq, error } = parseSequence(m[2]);
        if (!seq) { diagnostics.push({ level: 'error', message: `if ${which}: ${error}`, line }); return; }
        step.decisions = step.decisions ?? {};
        if (step.decisions[which]) diagnostics.push({ level: 'error', message: `only one "if ${which}" per step`, line });
        step.decisions[which] = seq; return;
      }
      if ((m = rule.match(/^if\s+(like|specific)\s+"([^"]+)"\s*->\s*(.+)$/i))) {
        const { seq, error } = parseSequence(m[3]);
        if (!seq) { diagnostics.push({ level: 'error', message: `branch: ${error}`, line }); return; }
        step.branches.push({ match: m[1].toLowerCase() as Branch['match'], text: m[2], then: seq, line });
        return;
      }
      if ((m = rule.match(/^else\s*->\s*(.+)$/i))) {
        if (step.else) diagnostics.push({ level: 'error', message: 'only one else per step', line });
        const { seq, error } = parseSequence(m[1]);
        if (!seq) { diagnostics.push({ level: 'error', message: `else: ${error}`, line }); return; }
        step.else = seq; return;
      }
      if (/^do(\s|:)/i.test(rule)) {
        const d = parseDo(rule);
        if (!d) { diagnostics.push({ level: 'error', message: `bad action "${rule}"`, line }); return; }
        step.actions.push(d); return;
      }
      if ((m = rule.match(/^run\s+(.+)$/i))) {
        const { run, error } = parseRun(m[1], line);
        if (!run) { diagnostics.push({ level: 'error', message: error!, line }); return; }
        step.runs.push(run); return;
      }
      diagnostics.push({ level: 'error', message: `unrecognized rule "- ${rule}"`, line });
    });
    step.prose = proseLines.join('\n');
    steps.push(step);
  }

  steps.sort((a, b) => a.n - b.n);
  const agent: AgentFile = { frontmatter, guardrails, prose, steps, raw: src };
  diagnostics.push(...validate(agent));
  const hasError = diagnostics.some((d) => d.level === 'error');
  return { agent: hasError ? null : agent, diagnostics };
}

/** Does any of the step's rules route to a hand-off (`-> handoff`)? */
function stepHandsOff(s: Step): boolean {
  const seqs = [...s.branches.map((b) => b.then), ...(s.else ? [s.else] : []), ...(s.decisions?.approved ? [s.decisions.approved] : []), ...(s.decisions?.changes ? [s.decisions.changes] : [])];
  return seqs.some((q) => q.target.kind === 'handoff');
}

export function validate(agent: AgentFile): Diagnostic[] {
  const out: Diagnostic[] = [];
  const { steps } = agent;
  if (steps.length === 0) out.push({ level: 'error', message: 'agent has no steps (add "# Step 1: ...")' });
  const nums = new Set<number>();
  // Item 6 F1: a rule names a tool the agent has, and after-step names a step that exists.
  for (const [k, v] of Object.entries(agent.frontmatter.rules ?? {})) {
    const r = parseRule(v);
    if (r?.kind === 'after-step' && steps.length && r.n > steps.length) out.push({ level: 'error', message: `rules: "${k}: ${v}" names step ${r.n}, but the agent has ${steps.length} step${steps.length === 1 ? '' : 's'}` });
    const tool = k.split('.')[0];
    const has = new Set([...(agent.frontmatter.tools ?? []), ...steps.flatMap((s) => s.actions.map((a) => a.skill)), 'save_files', ...(agent.frontmatter.web?.length ? ['read_page'] : [])]);
    if (!has.has(tool)) out.push({ level: 'warning', message: `rules: "${k}" names ${tool}, which is not one of this agent's tools` });
  }
  steps.forEach((s, i) => {
    if (nums.has(s.n)) out.push({ level: 'error', message: `duplicate step ${s.n}`, line: s.line });
    nums.add(s.n);
    if (s.n !== i + 1) out.push({ level: 'error', message: `steps must be numbered 1..N without gaps (found ${s.n} at position ${i + 1})`, line: s.line });
    if (!s.else) out.push({ level: 'error', message: `step ${s.n} needs an "- else -> ..." rule`, line: s.line });
    if (s.branches.length > 5) out.push({ level: 'error', message: `step ${s.n} has ${s.branches.length} if rules; the limit is 5`, line: s.line });
    if (s.mode === 'scripted' && !s.sayExactly) out.push({ level: 'warning', message: `step ${s.n} is scripted but has no 'Say exactly: "..."' line`, line: s.line });
    const decisionSeqs: Sequence[] = [s.decisions?.approved, s.decisions?.changes].filter((x): x is Sequence => !!x);
    const seqs: Sequence[] = [...s.branches.map((b) => b.then), ...(s.else ? [s.else] : []), ...decisionSeqs];
    if (decisionSeqs.length && !s.handoff && !s.handoffAgent) out.push({ level: 'warning', message: `step ${s.n} has "if approved" or "if changes" but no "- handoff: <team>"; the rules apply only after a team's decision`, line: s.line });
    if (s.wait && !s.handoff && !s.handoffAgent && !stepHandsOff(s)) out.push({ level: 'warning', message: `step ${s.n} has "- wait:" but never hands off; the wait applies only to a hand-off`, line: s.line });
    if ((s.handoff || s.handoffAgent) && s.runs.length) out.push({ level: 'error', message: `step ${s.n} cannot both hand off and run workers`, line: s.line });
    // an agent reviewer decides by the step's `if approved` / `if changes` rules; a person decides after it
    if (s.handoffAgent) {
      const ha = s.handoffAgent;
      if (ha.name === agent.frontmatter.name) out.push({ level: 'error', message: `step ${s.n} hands off to agent ${ha.name}, which is this agent; a reviewer must be another agent`, line: s.line });
      if (!s.decisions?.approved || !s.decisions?.changes) out.push({ level: 'error', message: `step ${s.n} hands off to agent ${ha.name} and needs both "- if approved -> …" and "- if changes -> …"`, line: s.line });
      if (!agent.frontmatter.builder?.handoff?.team) out.push({ level: 'warning', message: `step ${s.n}: when agent ${ha.name} cannot decide (after ${ha.maxRounds} rounds of changes, or an unclear reply) the work goes to builder.handoff.team, which is not set; it goes to the owners' unassigned queue`, line: s.line });
    }
    for (const seq of seqs) {
      const tgt = seq.target;
      if (tgt.kind === 'step' && !steps.some((x) => x.n === tgt.n)) {
        out.push({ level: 'error', message: `step ${s.n} targets step ${(seq.target as { n: number }).n}, which does not exist`, line: s.line });
      }
    }
    for (const r of s.runs) {
      if (!steps.some((x) => x.n === r.then.n)) out.push({ level: 'error', message: `run row targets step ${r.then.n}, which does not exist`, line: r.line });
      if (r.each && r.each.max !== undefined && r.each.max < 1) out.push({ level: 'error', message: 'run max must be at least 1', line: r.line });
    }
    // read_page is built in for an agent that lists the sites it may read under web:; save_files is built in for every
    // agent (harness v2 fixes r5a, F-A 6).
    const known = new Set([...(agent.frontmatter.skills ?? []), ...(agent.frontmatter.tools ?? []), ...(agent.frontmatter.web?.length ? ['read_page'] : [])]);
    for (const a of [...s.actions, ...seqs.flatMap((q) => q.actions)]) {
      if (known.size && !known.has(a.skill) && a.skill !== 'save_files') out.push({ level: 'warning', message: `step ${s.n} uses "${a.skill}" which is not listed in skills or tools`, line: s.line });
    }
  });
  return out;
}
