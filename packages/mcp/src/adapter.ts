// The registry-to-tool adapter: a tool call runs its `aka` command's own code in this process, with `--json` (and `--yes`
// where the command asks), as the caller: their Bearer token, no device key. The command's JSON is the tool's
// structuredContent; its refusal is the tool's error, in the command's own words. No route, rule or word is copied here.
import { createRequire } from 'node:module';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { AgentKubeApp, ApiError, appActionsList, parkAppAction, postAppActionResult, words, type CliConfig } from '@agentkubeapp/core';
import { APPROVAL_RULES, DEFAULT_PROJECT, aiAppScopeRefusal, approvalFactsOf, approvalLineOf, approvalRuleFor, approvalRuleOfLine, approvalStoredCommand, approvalTitleOf, type ApprovalLine, type ApprovalRule } from '@agentkubeapp/spec';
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
import { inboxLink } from './held.js';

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
  /** The site's public address (the door's own), for a command the AI app runs itself (send_conversation_file). */
  publicUrl?: string;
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
export interface ToolRun { result: CallToolResult; refusal?: Refusal; /** The proof of a person's press (held.ts): for the card only, never in `result`. */ press?: string }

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
/** At most this much JSON in the text part, for a list and for a tool that reads files (`whole`). Many AI apps show only
 *  the text, never structuredContent (which has all of it), so a longer answer says first that it is not complete. */
export const TEXT_MAX = { list: 20_000, whole: 80_000 } as const;
/** A file's bytes (base64) say nothing as text: only their size is shown. */
const readable = (_key: string, v: unknown): unknown => (v && typeof v === 'object' && (v as { encoding?: unknown }).encoding === 'base64' ? { ...v, content: words('account.aiAppBinary', 'sdk') } : v);
/** The answer's JSON as the AI app reads it. */
export function shownJson(data: unknown, whole = false): string {
  const json = JSON.stringify(data, readable) ?? 'null';
  const max = whole ? TEXT_MAX.whole : TEXT_MAX.list;
  return json.length > max ? `${words('account.aiAppCut', 'sdk', { shown: max, total: json.length })}\n${json.slice(0, max)}…` : json;
}

/** A gated call (spec approval-rules.ts, channel `ai-app`): its rule, the exact line it would run, the Inbox title, and
 *  the words it is refused in when it cannot be parked. */
export interface Gated { rule: ApprovalRule; line?: ApprovalLine; title: string; refusal: string; parkable: boolean }

/** The approval gate: a tool whose command needs an Inbox approval from AI apps is never run directly. Undefined: no rule,
 *  the tool runs as before. Works for any tool by its command name. Parkable: one plain command line (no core call, no
 *  local file, no further commands), so the very same line can be run after Approve. */
export function approvalGate(t: ToolEntry, input: Record<string, unknown>, project?: string): Gated | undefined {
  if (!APPROVAL_RULES.some((r) => r.command === t.command && r.channels['ai-app'])) return undefined;
  let line: ApprovalLine | undefined;
  try { const l = t.line(input); line = { words: l.words, flags: { ...l.flags, ...(project ? { project } : {}) } }; } catch { line = undefined; }
  const rule = approvalRuleFor(t.command, 'ai-app', line);
  if (!rule) return undefined;
  const title = line ? approvalTitleOf(rule, line) : t.command;
  let parkable = !!line && !t.core;
  try { if (Object.keys(t.files?.(input) ?? {}).length || (t.then?.(input) ?? []).length) parkable = false; } catch { parkable = false; }
  return { rule, line, title, refusal: words('approvalRules.notAvailable', 'sdk', { title }), parkable };
}
/** The approval gate's refusal (when the call cannot be parked), else undefined. */
export const approvalHold = (t: ToolEntry, input: Record<string, unknown>, project?: string): string | undefined => approvalGate(t, input, project)?.refusal;

/** The connection a call comes through, as the site's whoami says (door.ts). */
export interface Connection { app?: string; id?: string; /** Whether the organization has the console; absent: it has. */ consoleOpen?: boolean; /** The app's card may approve a held package (held.ts CARD_APPROVE_APPS). */ cards?: boolean }

/** One command line run in-process as the caller, with --json (and --yes); its exit code and what it printed. */
type LineRunner = (line: CommandLine, fileTexts: Record<string, { name: string; text: string }> | undefined, yes: boolean) => Promise<{ code: number; out: string; err: string }>;
/** The in-process runner for one call: the command's own code, as the caller (their token), in `project`. */
function lineRunner(toolName: string, calls: DoorCalls, token: string, sdk: AgentKubeApp, project: string | undefined, folders: string[], printed: { out: string; err: string } = { out: '', err: '' }): LineRunner {
  return async (line, fileTexts, yes) => {
    printed.out = ''; printed.err = '';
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
      out: (s) => { printed.out += s; }, err: (s) => { printed.err += s; },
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
    if (code === undefined) throw new Error(`tool ${toolName}: "aka ${line.words.join(' ')}" does not run in-process; give the entry the core call it makes`);
    return { code, out: printed.out, err: printed.err };
  };
}

/** Actions that ran after approval but whose result the site did not take: never run again by this door (reported instead). */
const RAN_UNSAVED = new Map<string, { ok: boolean; output: string }>();

/** The pick-up, at the start of every tool call on a connection: the connection's approved actions are run now, as the
 *  current caller (their token and role, checked now), each only when the stored line is still exactly what its rule
 *  parks; the result goes back to the site. Requested changes are told once. Nothing is cached: the site is asked each time.
 *  Returns the lines the tool's result starts with. */
export async function pickUpApprovals(calls: DoorCalls, token: string, connection: Connection = {}): Promise<string[]> {
  const site = callerSdk(calls, token).client;
  const lines: string[] = [];
  const list = async (state: string) => { try { const a = await appActionsList(site, { connection: connection.id, state }); return Array.isArray(a) ? a : []; } catch { return []; } };
  const post = async (id: string, ok: boolean, output: string) => { try { await postAppActionResult(site, id, ok, output); return true; } catch { return false; } };
  for (const a of await list('approved')) {
    if (!a || typeof a.action !== 'string' || typeof a.command !== 'string') continue;
    const title = typeof a.title === 'string' ? a.title : a.command;
    const unsaved = RAN_UNSAVED.get(a.action);
    if (unsaved) {
      if (await post(a.action, unsaved.ok, unsaved.output)) { RAN_UNSAVED.delete(a.action); lines.push(words(unsaved.ok ? 'approvalRules.done' : 'approvalRules.failed', 'sdk', { title, reason: unsaved.output })); }
      else lines.push(words('approvalRules.notSaved', 'sdk', { title }));
      continue;
    }
    // never anything not parked: the stored line must read as a gated command whose title is the parked one
    const line = approvalLineOf(a.command);
    const rule = line ? approvalRuleOfLine(line, 'ai-app') : undefined;
    if (!line || !rule || approvalTitleOf(rule, line) !== title) {
      const said = words('approvalRules.notParked', 'sdk', { title });
      await post(a.action, false, said);
      lines.push(said);
      continue;
    }
    // still approved and not yet run (another call may have picked it up): still in the asked list's approved items
    if (!(await list('approved')).some((x) => x?.action === a.action)) continue;
    const { project, ...flags } = line.flags;
    const where = typeof project === 'string' ? project : undefined;
    const folders: string[] = [];
    let ok = false;
    let output = '';
    try {
      const r = await lineRunner('check_approvals', calls, token, callerSdk(calls, token, where), where, folders)({ words: line.words, flags }, undefined, true);
      ok = r.code === 0;
      output = (ok ? r.out : r.err || r.out).trim();
    } catch (e) {
      output = e instanceof ApiError && e.status === 401 ? words('account.aiAppSignIn', 'sdk') : (e as Error).message;
    }
    const reason = output.split('\n')[0] || output;
    if (await post(a.action, ok, output)) lines.push(ok ? words('approvalRules.done', 'sdk', { title }) : words('approvalRules.failed', 'sdk', { title, reason }));
    else { RAN_UNSAVED.set(a.action, { ok, output }); lines.push(words('approvalRules.notSaved', 'sdk', { title })); }
  }
  for (const a of await list('changes')) {
    if (!a || typeof a.action !== 'string') continue;
    const said = words('approvalRules.changes', 'sdk', { title: typeof a.title === 'string' ? a.title : a.command, note: typeof a.note === 'string' && a.note.trim() ? a.note.trim() : '-' });
    // told once: the result marks it seen (nothing ran)
    await post(a.action, false, said);
    lines.push(said);
  }
  return lines;
}

/** Parks a gated call in the Inbox (POST /api/inbox): the waiting words and the ids, or undefined when the site
 *  did not take it. */
async function park(g: Gated, calls: DoorCalls, token: string, project: string | undefined, connection: Connection): Promise<CallToolResult | undefined> {
  if (!g.parkable || !g.line) return undefined;
  try {
    const from = connection.app;
    const r = await parkAppAction(callerSdk(calls, token, project).client, {
      // the site needs the project: none named is the default one, as every other call without a project
      ...(from ? { app: from } : {}), ...(connection.id ? { connection: connection.id } : {}), project: project ?? DEFAULT_PROJECT,
      command: approvalStoredCommand(g.line), title: g.title, facts: approvalFactsOf(g.rule, g.line, { from, project }), gate: g.rule.gate,
    });
    if (!r || typeof r.action !== 'string') return undefined;
    const ids = { action: r.action, conversation: r.conversation, inboxItem: r.inboxItem };
    return { content: text(`${words('approvalRules.waiting', 'sdk', { title: g.title })}\n${JSON.stringify(ids)}`), structuredContent: { waiting: true, title: g.title, ...ids } };
  } catch {
    return undefined;
  }
}

/** Runs one tool call as the caller. `ask`: the confirm question for a change (confirm.ts), when the client can be asked.
 *  `connection`: given by the door, the call picks up the connection's approved actions first (pickUpApprovals). */
export async function runTool(t: ToolEntry, input: Record<string, unknown>, token: string, calls: DoorCalls, ask?: Ask, connection?: Connection): Promise<ToolRun> {
  const picked = connection || t.approvals ? await pickUpApprovals(calls, token, connection) : [];
  const run = await runOne(t, input, token, calls, ask, connection ?? {}, picked);
  if (!picked.length || t.approvals) return run;
  return { ...run, result: { ...run.result, content: [{ type: 'text', text: picked.join('\n') }, ...run.result.content] } };
}

async function runOne(t: ToolEntry, input: Record<string, unknown>, token: string, calls: DoorCalls, ask: Ask | undefined, connection: Connection, picked: string[]): Promise<ToolRun> {
  if (t.approvals) {
    const said = picked.length ? picked : [words('approvalRules.none', 'sdk')];
    return { result: { content: text(said.join('\n')), structuredContent: { approvals: picked } } };
  }
  const named = namesProblems(t, input);
  const problems = named.length ? named : t.check?.(input) ?? [];
  if (problems.length) return { result: refusedText(problems.join('\n')) };
  const project = t.project && typeof input.project === 'string' && input.project.trim() ? input.project.trim() : undefined;
  const gated = approvalGate(t, input, project);
  if (gated) return { result: (await park(gated, calls, token, project, connection)) ?? refusedText(gated.refusal) };
  const sdk = callerSdk(calls, token, project);
  // a change: where it happens (the project's name), asked first when the client can ask; no / cancel → nothing runs
  const projectName = t.hint !== 'read' && t.project ? await projectNameOf(sdk, token, calls.base, project) : undefined;
  if (t.hint !== 'read' && ask) {
    const answer = await ask(confirmMessageOf(t, input, projectName)).catch(() => 'cancel' as const);
    if (answer !== 'accept') return { result: { content: text(NOT_DONE) } };
  }
  const ok = (r: CallToolResult): ToolRun => ({ result: branded(t, r, projectName) });
  const folders: string[] = [];
  const printed = { out: '', err: '' };
  const runner = lineRunner(t.name, calls, token, sdk, project, folders, printed);
  const runLine = async (line: CommandLine, fileTexts: Record<string, { name: string; text: string }> | undefined, yes: boolean): Promise<number> => (await runner(line, fileTexts, yes)).code;
  try {
    let data: unknown;
    const core = t.card?.when(input, connection.cards === true) ? t.card.call : t.core;
    if (core) {
      data = await core({ client: sdk.client, sdk, input, publicUrl: calls.publicUrl });
    } else {
      const code = await runLine(t.line(input), t.files?.(input), !!t.yes);
      if (code !== 0) return { result: refusedText((printed.err || printed.out).trim()) };
      try { data = JSON.parse(printed.out); } catch { return ok({ content: text(printed.out.trim()) }); }
    }
    let structured = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : { result: data };
    // the proof of a person's press leaves the answer here, before any of it becomes text or structured content
    const waiting = structured.waiting && typeof structured.waiting === 'object' ? (structured.waiting as Record<string, unknown>) : undefined;
    let press: string | undefined;
    if (waiting && 'press' in waiting) {
      const { press: given, ...rest } = waiting;
      if (typeof given === 'string' && given && connection.cards) press = given;
      data = structured = { ...structured, waiting: rest };
    }
    // further commands of the same call (`then`), in order; a refusal stops there (what ran before it stays done)
    const more = t.then?.(input) ?? [];
    if (more.length) {
      const answers: unknown[] = [];
      for (const m of more) {
        const code = await runLine(m.line, m.files, true);
        if (code !== 0) return { result: refusedText((printed.err || printed.out).trim()) };
        try { answers.push(JSON.parse(printed.out)); } catch { answers.push(printed.out.trim()); }
      }
      structured = { ...structured, then: answers };
      data = structured;
    }
    const site = { consoleOpen: connection.consoleOpen !== false, ...(calls.publicUrl ? { publicUrl: calls.publicUrl } : {}) };
    if (t.text) {
      const said: CallToolResult = { content: text(t.text(data, input, site)), structuredContent: structured };
      // waiting for approval in the Inbox: nothing done yet, so no "Done" header (as a parked call)
      // (nor while the same run is still going, nor when a start named the open chat and created nothing)
      // (nor when the tool needs a sign-in first: it did not run)
      if (!structured.waiting && !structured.signIn && !structured.running && structured.created !== false) return ok(said);
      // held packages: some apps give their model only the structured content, so the words are there too
      const w = structured.waiting as { held?: unknown[] } | undefined;
      if (w?.held?.length) said.structuredContent = { ...structured, waiting: { ...w, message: (said.content[0] as { text: string }).text } };
      return { result: said, ...(press ? { press } : {}) };
    }
    const first = t.first?.(data, input, site);
    return ok({ content: text(`${first ? `${first}\n\n` : ''}${shownJson(data, t.whole)}`), structuredContent: structured });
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
      // off for AI apps in the organization (the site says reason "org"): the tool's error in the site's words, no re-auth
      // answer (signing in again cannot give it until an Owner turns it on); else not given at sign-in: sign in again
      const body = e.body as { reason?: unknown; error_description?: unknown };
      if (body.reason === 'org') {
        return { result: refusedText(typeof body.error_description === 'string' && body.error_description.trim() ? body.error_description : aiAppScopeRefusal(scope, [], 'sdk', connection.consoleOpen !== false).text) };
      }
      return { result: refusedText(aiAppScopeRefusal(scope).text), refusal: { status: 403, scope } };
    }
    // a held package only a person approves: the server's words, and where the person does it
    const alone = e instanceof ApiError && e.status === 403 ? (e.body as { needsPerson?: unknown; link?: unknown } | undefined) : undefined;
    if (alone?.needsPerson === true) {
      const link = connection.consoleOpen === false ? undefined : typeof alone.link === 'string' && alone.link ? alone.link : calls.publicUrl && typeof input.id === 'string' ? inboxLink(calls.publicUrl, input.id) : undefined;
      const said = (e as Error).message;
      return { result: refusedText([said, ...(link && !said.includes(link) ? [words('heldApproval.app.open', 'sdk', { link })] : [])].join('\n')) };
    }
    if (e instanceof ApiError) {
      const diags = (e.body as { diagnostics?: Array<{ line?: number; message?: string }> } | undefined)?.diagnostics;
      return { result: refusedText([e.message, ...(Array.isArray(diags) ? diags.map((d) => `${d.line ? `Line ${d.line}: ` : ''}${d.message ?? ''}`) : [])].join('\n')) };
    }
    return { result: refusedText([(printed.err || '').trim(), (e as Error).message].filter(Boolean).join('\n')) };
  } finally {
    for (const folder of folders) await rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
}
