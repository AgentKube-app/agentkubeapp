// The registry-to-tool adapter: a tool call runs its `aka` command's own code in this process, with `--json` (and `--yes`
// where the command asks), as the caller: their Bearer token, no device key. The command's JSON is the tool's
// structuredContent; its refusal is the tool's error, in the command's own words. No route, rule or word is copied here.
import { createRequire } from 'node:module';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { AgentKubeApp, ApiError, words, type CliConfig } from '@agentkubeapp/core';
import { APPROVAL_RULES, approvalRuleFor, approvalTitleOf, type ApprovalLine } from '@agentkubeapp/spec';
import { COMMANDS, command, helpLabel, type CommandInfo } from 'agentkubeapp/dist/commands.js';
import { FIRST_WORDS, type Flags, type Io } from 'agentkubeapp/dist/cli.js';
import { RESERVED_AGENT_NAMES, translate } from 'agentkubeapp/dist/grammar.js';
import { runAreaCommand } from 'agentkubeapp/dist/commands/index.js';
import { UsageError, type Ctx } from 'agentkubeapp/dist/commands/context.js';
import { makeUi } from 'agentkubeapp/dist/ui/index.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { CommandLine, NameKind, Scope, ToolEntry } from './tool.js';
import { NOT_DONE, branded, confirmMessageOf, projectNameOf } from './branding.js';
import type { Ask } from './confirm.js';

/** This package's version: the door's client tag is `mcp/<version>`. */
export const DOOR_VERSION: string = (createRequire(import.meta.url)('../package.json') as { version: string }).version;
export const DOOR_CLIENT = `mcp/${DOOR_VERSION}`;
/** The header that tells the site a call comes from the door (the OAuth contract's audience binding). */
export const DOOR_HEADER = 'x-agentkubeapp-door';

/** Where the door's calls go and how they are marked. */
export interface DoorCalls {
  /** The console API base the CLI uses, e.g. https://agentkube.app/console. */
  base: string;
  /** The door's shared secret, sent as x-agentkubeapp-door on every call. Never logged. */
  secret: string;
  fetch?: typeof fetch;
}

/** The SDK as the caller: their token, no signing key, the door's client tag and secret on every call. */
export function callerSdk(calls: DoorCalls, token: string, project?: string): AgentKubeApp {
  const f = calls.fetch ?? fetch;
  const withSecret: typeof fetch = (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set(DOOR_HEADER, calls.secret);
    return f(input, { ...init, headers });
  };
  return new AgentKubeApp({ base: calls.base, token, privateKey: null, project, fetch: withSecret, client: DOOR_CLIENT });
}

/** A refusal the door answers at the HTTP level (401 sign in again, 403 a scope the connection lacks). */
export interface Refusal { status: 401 | 403; scope?: Scope | string }
export interface ToolRun { result: CallToolResult; refusal?: Refusal }

/** The registry entry a tool runs (throws for a tool naming no command: the parity test keeps this from happening). */
export function registryEntry(t: ToolEntry): CommandInfo {
  const c = command(t.command);
  if (!c) throw new Error(`tool ${t.name}: no command "${t.command}" in the aka registry`);
  return c;
}
/** The tool's title and description: the registry entry's own (the description adds read/changes, the CLI form and the docs link). */
export const titleOf = (t: ToolEntry) => `aka ${helpLabel(registryEntry(t))}`;
export { descriptionOf } from './describe.js';

// ---- the name guard: every tool's inputs that become words of the command line, checked before anything is sent ----------
/** Every word aka reads as a command: the first words of the registry's commands, every word of their names (`approve`,
 *  `publish`, `pick` …), and the words an agent can't be called. `aka agent <name> show` runs `<name> show`, so a name among
 *  these would run another command. */
const COMMAND_WORDS: ReadonlySet<string> = new Set([...FIRST_WORDS, ...RESERVED_AGENT_NAMES, ...COMMANDS.flatMap((c) => c.name.split(' ')), 'gateway', 'agent', 'new', 'list', 'unpublish']);
/** A name the CLI reads as an option (`-…`), a folder step or a path. */
const notPlain = (s: string) => !s.trim() || s.startsWith('-') || /[/\\]/.test(s) || s === '.' || s === '..';
const refuse = (name: string) => [words('account.aiAppNameIsCommand', 'sdk', { name })];
/** An agent's name: refused when aka would read it as a command, an option or a path. */
export const agentNameProblems = (name: unknown): string[] => (typeof name === 'string' && (notPlain(name) || COMMAND_WORDS.has(name.toLowerCase())) ? refuse(name) : []);
/** Any other name (a skill, a tool, an agent type): refused when it is an option or a path. */
export const nameProblems = (name: unknown): string[] => (typeof name === 'string' && notPlain(name) ? refuse(name) : []);
/** A repository path, an id or a source: never an option. */
const optionProblems = (v: unknown): string[] => (typeof v === 'string' && (!v.trim() || v.startsWith('-')) ? refuse(v) : []);
const GUARDS: Record<NameKind, (v: unknown) => string[]> = { agent: agentNameProblems, name: nameProblems, path: optionProblems, option: optionProblems };
/** The name guard for one call: the problems of each input the tool names (tool.ts `names`). */
export const namesProblems = (t: ToolEntry, input: Record<string, unknown>): string[] =>
  Object.entries(t.names ?? {}).flatMap(([key, kind]) => (kind ? GUARDS[kind](input[key]) : []));

const text = (s: string): CallToolResult['content'] => [{ type: 'text', text: s }];
const refusedText = (s: string): CallToolResult => ({ content: text(s), isError: true });
/** At most this much JSON in the text part; all of it is in structuredContent. */
const SHORT = 2000;

/** The approval gate (spec approval-rules.ts, channel `ai-app`): a tool whose command needs an Inbox approval from AI apps
 *  is never run directly. Parking a standalone action in the Inbox is not built yet, so it is refused in those words (the
 *  rule's title says what was asked). Undefined: no rule, the tool runs as before. Works for any tool by its command name. */
export function approvalHold(t: ToolEntry, input: Record<string, unknown>, project?: string): string | undefined {
  if (!APPROVAL_RULES.some((r) => r.command === t.command && r.channels['ai-app'])) return undefined;
  let line: ApprovalLine | undefined;
  try { const l = t.line(input); line = { words: l.words, flags: { ...l.flags, ...(project ? { project } : {}) } }; } catch { line = undefined; }
  const rule = approvalRuleFor(t.command, 'ai-app', line);
  if (!rule) return undefined;
  const title = line ? approvalTitleOf(rule, line) : t.command;
  return words('approvalRules.notAvailable', 'sdk', { title });
}

/** Runs one tool call as the caller. `ask`: the confirm question for a change (confirm.ts), when the client can be asked. */
export async function runTool(t: ToolEntry, input: Record<string, unknown>, token: string, calls: DoorCalls, ask?: Ask): Promise<ToolRun> {
  const named = namesProblems(t, input);
  const problems = named.length ? named : t.check?.(input) ?? [];
  if (problems.length) return { result: refusedText(problems.join('\n')) };
  const project = t.project && typeof input.project === 'string' && input.project.trim() ? input.project.trim() : undefined;
  const held = approvalHold(t, input, project);
  if (held) return { result: refusedText(held) };
  const sdk = callerSdk(calls, token, project);
  // a change: where it happens (the project's name), asked first when the client can ask; no / cancel → nothing runs
  const projectName = t.hint !== 'read' && t.project ? await projectNameOf(sdk, token, calls.base, project) : undefined;
  if (t.hint !== 'read' && ask) {
    const answer = await ask(confirmMessageOf(t, input, projectName)).catch(() => 'cancel' as const);
    if (answer !== 'accept') return { result: { content: text(NOT_DONE) } };
  }
  const ok = (r: CallToolResult): ToolRun => ({ result: branded(t, r, projectName) });
  let out = '';
  let err = '';
  const folders: string[] = [];
  /** One command line run in-process with --json (and --yes): its exit code and what it printed. */
  const runLine = async (line: CommandLine, fileTexts: Record<string, { name: string; text: string }> | undefined, yes: boolean): Promise<number> => {
    out = ''; err = '';
    const flags: Flags = { ...(line.flags as Flags | undefined), json: true, ...(yes ? { yes: true } : {}), ...(project ? { project } : {}) };
    // text the command reads from a file: written for this call only, readable by this process only
    const texts = Object.entries(fileTexts ?? {});
    if (texts.length) {
      const folder = await mkdtemp(join(tmpdir(), 'agentkubeapp-mcp-'));
      folders.push(folder);
      for (const [option, f] of texts) {
        const file = join(folder, basename(f.name));
        await writeFile(file, f.text, { mode: 0o600 });
        (flags as Record<string, unknown>)[option] = file;
      }
    }
    const io: Io = {
      out: (s) => { out += s; }, err: (s) => { err += s; },
      ask: async () => null, open: () => undefined, onInterrupt: () => () => undefined,
      env: {}, tty: false, interactive: false, columns: 120,
    };
    const ui = makeUi({ tty: false, env: {}, plain: true, columns: 120 });
    const cfg: CliConfig = { base: calls.base, token, ...(project ? { project } : {}) };
    const ctx: Ctx = {
      words: translate(line.words, FIRST_WORDS), flags, ui, io, cfg, base: calls.base, dir: '/nonexistent-agentkubeapp-config',
      sdk: () => sdk, needSignIn: () => undefined, usage: (m) => new UsageError(m),
    };
    const code = await runAreaCommand(ctx);
    if (code === undefined) throw new Error(`tool ${t.name}: "aka ${line.words.join(' ')}" does not run in-process; give the entry the core call it makes`);
    return code;
  };
  try {
    let data: unknown;
    if (t.core) {
      data = await t.core({ client: sdk.client, sdk, input });
    } else {
      const code = await runLine(t.line(input), t.files?.(input), !!t.yes);
      if (code !== 0) return { result: refusedText((err || out).trim()) };
      try { data = JSON.parse(out); } catch { return ok({ content: text(out.trim()) }); }
    }
    let structured = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : { result: data };
    // further commands of the same call (`then`), in order; a refusal stops there (what ran before it stays done)
    const more = t.then?.(input) ?? [];
    if (more.length) {
      const answers: unknown[] = [];
      for (const m of more) {
        const code = await runLine(m.line, m.files, true);
        if (code !== 0) return { result: refusedText((err || out).trim()) };
        try { answers.push(JSON.parse(out)); } catch { answers.push(out.trim()); }
      }
      structured = { ...structured, then: answers };
      data = structured;
    }
    const json = JSON.stringify(data) ?? 'null';
    return ok({ content: text(json.length > SHORT ? `${json.slice(0, SHORT)}…` : json), structuredContent: structured });
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return { result: refusedText(words('account.aiAppSignIn', 'sdk')), refusal: { status: 401 } };
    if (e instanceof ApiError && e.status === 403 && (e.body as { error?: unknown } | undefined)?.error === 'insufficient_scope') {
      const given = (e.body as { scope?: unknown; error_description?: unknown }).scope;
      // no scope named: AI apps may not call that route at all, so connecting again cannot help: a plain tool error in the
      // site's words, no re-auth answer
      if (typeof given !== 'string' || !given) {
        const said = (e.body as { error_description?: unknown }).error_description;
        return { result: refusedText(typeof said === 'string' && said.trim() ? said : 'AI apps cannot use this.') };
      }
      const scope = given;
      return { result: refusedText(words('account.aiAppNeedsScope', 'sdk', { scope })), refusal: { status: 403, scope } };
    }
    if (e instanceof ApiError) {
      const diags = (e.body as { diagnostics?: Array<{ line?: number; message?: string }> } | undefined)?.diagnostics;
      return { result: refusedText([e.message, ...(Array.isArray(diags) ? diags.map((d) => `${d.line ? `Line ${d.line}: ` : ''}${d.message ?? ''}`) : [])].join('\n')) };
    }
    return { result: refusedText([(err || '').trim(), (e as Error).message].filter(Boolean).join('\n')) };
  } finally {
    for (const folder of folders) await rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
}
