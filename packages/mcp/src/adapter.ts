// The registry-to-tool adapter: a tool call runs its `aka` command's own code in this process, with `--json` (and `--yes`
// where the command asks), as the caller: their Bearer token, no device key. The command's JSON is the tool's
// structuredContent; its refusal is the tool's error, in the command's own words. No route, rule or word is copied here.
import { createRequire } from 'node:module';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { AgentKubeApp, ApiError, words, type CliConfig } from '@agentkubeapp/core';
import { command, helpLabel, type CommandInfo } from 'agentkubeapp/dist/commands.js';
import { FIRST_WORDS, type Flags, type Io } from 'agentkubeapp/dist/cli.js';
import { translate } from 'agentkubeapp/dist/grammar.js';
import { runAreaCommand } from 'agentkubeapp/dist/commands/index.js';
import { UsageError, type Ctx } from 'agentkubeapp/dist/commands/context.js';
import { makeUi } from 'agentkubeapp/dist/ui/index.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { Scope, ToolEntry } from './tool.js';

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
/** The tool's title and description: the registry entry's own. */
export const titleOf = (t: ToolEntry) => `aka ${helpLabel(registryEntry(t))}`;
export const descriptionOf = (t: ToolEntry) => registryEntry(t).does;

const text = (s: string): CallToolResult['content'] => [{ type: 'text', text: s }];
const refusedText = (s: string): CallToolResult => ({ content: text(s), isError: true });
/** At most this much JSON in the text part; all of it is in structuredContent. */
const SHORT = 2000;

/** Runs one tool call as the caller. */
export async function runTool(t: ToolEntry, input: Record<string, unknown>, token: string, calls: DoorCalls): Promise<ToolRun> {
  const problems = t.check?.(input) ?? [];
  if (problems.length) return { result: refusedText(problems.join('\n')) };
  const project = t.project && typeof input.project === 'string' && input.project.trim() ? input.project.trim() : undefined;
  const sdk = callerSdk(calls, token, project);
  let out = '';
  let err = '';
  let folder: string | undefined;
  try {
    let data: unknown;
    if (t.core) {
      data = await t.core({ client: sdk.client, sdk, input });
    } else {
      const line = t.line(input);
      const flags: Flags = { ...(line.flags as Flags | undefined), json: true, ...(t.yes ? { yes: true } : {}), ...(project ? { project } : {}) };
      // text the command reads from a file: written for this call only, readable by this process only
      const texts = Object.entries(t.files?.(input) ?? {});
      if (texts.length) {
        folder = await mkdtemp(join(tmpdir(), 'agentkubeapp-mcp-'));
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
      if (code !== 0) return { result: refusedText((err || out).trim()) };
      try { data = JSON.parse(out); } catch { return { result: { content: text(out.trim()) } }; }
    }
    const structured = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : { result: data };
    const json = JSON.stringify(data) ?? 'null';
    return { result: { content: text(json.length > SHORT ? `${json.slice(0, SHORT)}…` : json), structuredContent: structured } };
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return { result: refusedText(words('account.aiAppSignIn', 'sdk')), refusal: { status: 401 } };
    if (e instanceof ApiError && e.status === 403 && (e.body as { error?: unknown } | undefined)?.error === 'insufficient_scope') {
      const scope = String((e.body as { scope?: unknown }).scope ?? t.scope);
      return { result: refusedText(words('account.aiAppNeedsScope', 'sdk', { scope })), refusal: { status: 403, scope } };
    }
    if (e instanceof ApiError) {
      const diags = (e.body as { diagnostics?: Array<{ line?: number; message?: string }> } | undefined)?.diagnostics;
      return { result: refusedText([e.message, ...(Array.isArray(diags) ? diags.map((d) => `${d.line ? `Line ${d.line}: ` : ''}${d.message ?? ''}`) : [])].join('\n')) };
    }
    return { result: refusedText([(err || '').trim(), (e as Error).message].filter(Boolean).join('\n')) };
  } finally {
    if (folder) await rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
}
