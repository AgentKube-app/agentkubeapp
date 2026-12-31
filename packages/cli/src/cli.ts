// The `agentkubeapp` / `aka` CLI, Cloud mode (open-source-cli.md §5, §5b). Every command calls one operation of the API
// through @agentkubeapp/core and prints what comes back; the API decides everything. How it looks is
// cli-look-and-feel.md; the drawing helpers are in ./ui.
import { jsonText } from './ui/json.js';
import { nextLine, table, titleLine, type TableColumn } from './ui/layout.js';
import { readFileSync, statSync } from 'node:fs';
import nodePath from 'node:path';
import {
  AgentKubeApp, ApiError, conversation as readConversation, SIGNIN_TIMEOUT_MS, agentTypeOfFile, browserSignIn, callbackListenOf, builderSessionKey, channelVendor, clearToken, configDir, healthView, inboxList, servicesReport, SERVICE_STATE_LABEL, servicesNeedingAttention, heldAdvisoriesText, heldApprovedText, heldNeedsText, heldPackagesText, inboxApprovalWaitText, loadOrCreateKey, readConfig, resolveBase, unknownChannelText, updateConfig, words,
  type BuilderBlock, type BuilderSessionInfo, type PendingApproval, type StreamEvent,
  // building in your chat (`--in-chat`, `--session`)
  AI_APP_CALLER, type NextItem,
  mcpSignInNeed,
  // the words file (words.ts) under another name: `words` here is the command's words
  words as wordText,
  // step 3B: the builder's New conversation (`edit --new`, `/new`) keeps the last chat on the runtime first
  archiveBuilderSession,
} from '@agentkubeapp/core';
import { COMMANDS, HELP_GROUPS, NOT_AVAILABLE, command, exampleLines, helpLabel, usageOf } from './commands.js';
import { gatewayFlagsFor } from './commands/gateway.js';
import { projectSummary } from './commands/projects.js';
import { connectGitHub } from './commands/repository.js';
import { projectRequirementsCommand } from './commands/requirements.js';
import { gatewayOffline, isGatewayOffline, isPlanLimit, planLimit, runAreaCommand } from './commands/index.js';
import { UsageError, cliClient, cliSdk, lastChangeText, nearest, plural } from './commands/context.js';
import { deliverFiles } from './chat/files.js';
import { SYM, clockTime, cliVersion, collectedText, header, headerLine, lineWrapper, liveTeam, makeUi, markdownStream, padEnd, renderMarkdown, spinner, visibleWidth, wordWrap, type HeaderInfo, type MarkdownStream, type SlashItem, type TeamRead, type Ui, type WordWrap } from './ui/index.js';
import { chatScreen } from './chat/chat.js';
import { runJson } from './chat/run-json.js';
import { translate, GrammarError, RESERVED_AGENT_NAMES, form } from './grammar.js';
import { completeCommand, completion } from './commands/completion.js';
import { createTelemetryTracker } from '@agentkubeapp/core/http';
/** The first word of every command (from the one command list), so `aka <name> <verb>` is told apart from a command. */
export const FIRST_WORDS: ReadonlySet<string> = new Set([...COMMANDS.map((c) => c.usage.split(' ')[1]).filter((w): w is string => !!w && !w.startsWith('<')), 'gateway', 'help', 'agent']);

/** What the CLI touches outside itself, so tests can drive it. */
export interface Io {
  out: (text: string) => void;
  err: (text: string) => void;
  /** One line from the person; null at end of input. */
  ask: (prompt: string) => Promise<string | null>;
  /** A secret value: typed without showing it, or all of a piped stdin. Never echoed or kept in the history; several lines
   *  come joined. Null at end of input. */
  askHidden?: (prompt: string) => Promise<string | null>;
  /** Opens a URL in the browser. */
  open: (url: string) => void | Promise<void>;
  /** Calls `fn` on Ctrl-C until the returned function is called. */
  onInterrupt: (fn: () => void) => () => void;
  env: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  /** The sign-in wait (10 minutes). */
  signinTimeoutMs?: number;
  /** False when stdin isn't a terminal (piped): typed lines are echoed. Default true. */
  interactive?: boolean;
  /** True when stdout is a terminal: colours, the one-line header, spinners. Default false (plain). */
  tty?: boolean;
  /** The terminal width. */
  columns?: number;
  /** True inside the `aka` app, which shows the header itself. */
  inApp?: boolean;
  /** Inside the app: lines under the input line (the chat's settings bar); null puts the status bar back. */
  setStatus?: (lines: string[] | null) => void;
  /** Inside the app: a list chosen with ↑ ↓ and Enter. */
  pick?: (count: number, render: (i: number, selected: boolean) => string, initial?: number) => Promise<number | null>;
  /** Inside the app: a chat's own slash commands for the menu (AppIo.setCommands); null: none. */
  setCommands?: (list: SlashItem[] | null) => void;
  /** Where ./out/ and /attach paths are; default the process's folder. */
  cwd?: string;
  /** 2-1b (P7): the lines that came with the last answer (a paste into a terminal), taken off the input; none when piped.
   *  `early`: everything typed before the next question instead, until the keys are quiet; it is dropped. */
  drain?: (early?: 'early') => Promise<string[]>;
}

/** The message for a model that isn't set up (§22); other messages pass through. */
const noModel = (ui: Ui) => `No model is set up for your account yet.\n  Add your key: ${ui.blue('aka connect models')} ${ui.grey('(opens Settings › Models and providers)')}`;
export const NO_MODEL_MESSAGE = noModel(makeUi({ tty: false, env: {} }));
const plainMessage = (ui: Ui, message: string) => (/no provider for model/i.test(message) ? noModel(ui) : isGatewayOffline(message) ? gatewayOffline(ui).replace(/^\S+ /, '') : message);
/** S2-110: the first agent's name the console's New project suggests: the project's name as a slug, without a trailing year
 *  ("Open enrollment 2027" → "open-enrollment"). */
export const suggestedAgentName = (project: string): string => String(project ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63).replace(/-+$/, '').replace(/-?\d{4}$/, '');
/** 2-10: the answers the console shows as a refusal in the server's words (no "Error N:"): not allowed, a conflict, a
 *  file the server would not save. */
export const isRefusal = (status: number) => status === 403 || status === 409 || status === 422;
/** Exit code of a "not available yet" command, so a script can tell it did nothing. */
export const EXIT_NOT_AVAILABLE = 2;

export interface Flags { base?: string; project?: string; file?: string; filter?: string; step?: string; type?: string; agent?: string; role?: string; args?: string; members?: string; example?: boolean; 'require-approval'?: boolean; 'keep-memory'?: boolean; 'remove-memory'?: boolean; branch?: string; yes?: boolean; help?: boolean; plain?: boolean; json?: boolean;
  /** capability 12: `aka conversations` filters (the console's Conversations list). */
  source?: string; channel?: string; status?: string; search?: string; date?: string; environment?: string;
  /** capability 13: where `aka conversation <id> files save` keeps a file in the repository. */
  path?: string;
  /** capability 15: `aka teams add` (the Hand-off teams form's fields). */
  name?: string; channels?: string; email?: string; hours?: string; pick?: string;
  /** capability 18: `aka tools save` (New tool's form) and `aka mcp add` (Add an MCP server's form, Add the demo MCP). */
  description?: string; kind?: string; method?: string; url?: string; headers?: string; body?: string; sql?: string; connection?: string; command?: string; inputs?: string; notes?: string; header?: string; demo?: boolean;
  /** capability 16: `aka knowledge add-source` (the Add source form's Id, Only under and Refresh); `--all`: Index now
   *  (`aka knowledge refresh --all`) and capability 17's Accept all / Dismiss all. */
  id?: string; include?: string; refresh?: string; all?: boolean;
  /** capability 22: `aka keys create` (the New key form's Label and Scopes; its Agents are `--agent a,b`). */
  label?: string; scope?: string;
  /** `aka keys create --scope full --expires <days>`: a full-access key's lifetime (90 unless given, at most 365). */
  expires?: string;
  /** G1: `aka keys token <email> --ttl <minutes>`: a widget token's life (10 unless given, 5 to 15). */
  ttl?: string;
  /** M6: `aka keys token <email> --audience builder`: who the token is for (widget unless given). */
  audience?: string;
  /** capability 23: `aka env define` / `aka deploy` (the Where card, the folder the deploy files are saved in); capability
   *  24: `aka golive --env` (Widget snippet per environment's chip). */
  target?: string; out?: string; env?: string;
  /** capability 27: `aka gallery` (the category chip) and `aka publish` (the dialog's Title, Category, Sample output; its
   *  Description is `--description`, its Who sees it `--scope`); `aka gallery create` renames (`--tool a=b,…`, `--skill a=b,…`). */
  category?: string; title?: string; sample?: string; tool?: string; skill?: string;
  /** `aka publish` setup notes (template v2): typed (`--readme "<text>"`) or read from a local file (`--readme-file <path>`);
   *  the repository's agents/<name>/README.md comes first. */
  readme?: string; 'readme-file'?: string;
  /** `aka publish --unverified` (for everyone, without AgentKubeApp's review); `aka gallery create --accept-unverified` (the
   *  person's acceptance of an unverified template: `--yes` never gives it). */
  unverified?: boolean; 'accept-unverified'?: boolean;
  /** capability 26: `aka monitor` (the organization's view; the By project and By model tables). */
  org?: boolean; 'by-project'?: boolean; 'by-model'?: boolean;
  /** step 3A: `aka monitor --by-environment` (per environment) and `aka monitor --stats` (counted conversations per agent). */
  'by-environment'?: boolean; stats?: boolean;
  /** S2-110: `aka new project --no-agent` (the console's First agent unticked). */
  'no-agent'?: boolean;
  /** step 2 (S2-86): `aka monitor --window 7d|30d|90d|all`. */
  window?: string;
  /** 2-4: `aka copies take --resolve <file>#<n>=org|project,…` (See changes' conflict choices). */
  resolve?: string;
  /** 2-3b: `aka conversation <id> files view <name> --open` (opens the saved file or the site's link). */
  open?: boolean;
  /** `aka conversation <id> files download --all --zip`: the files in one zip made on the spot (folders kept). */
  zip?: boolean;
  /** G2: `aka webhooks` (an endpoint's events; the delivery log's filters; `rotate --now` ends the old secret at once). */
  events?: string; endpoint?: string; state?: string; event?: string; limit?: string; now?: boolean;
  /** G3: `aka login --sso <org>`; `aka sso set` (the organization's identity provider: its preset, tenant or issuer, client
   *  id, the secret read from a file or $AKA_SSO_CLIENT_SECRET, never typed; email domains, on|off switches, the role a
   *  new person joins with, the groups claim); `aka keys create --team <id>,…` (an api key's teams). */
  sso?: string; provider?: string; tenant?: string; issuer?: string; 'client-id'?: string; 'client-secret-file'?: string; domains?: string;
  require?: string; join?: string; 'default-role'?: string; 'groups-claim'?: string; team?: string;
  /** G5: `aka teams bot set --app-id <guid> [--tenant <guid>]` (the Teams bot's settings; its password is asked). */
  'app-id'?: string;
  /** TP10: `aka teams add <id> --members-from entra:<group id>|off` (the team's directory group; off removes it). */
  'members-from'?: string;
  /** Go live's rows: `aka golive publish <env> --hosted-page on|off` (the row's Hosted chat page switch). */
  'hosted-page'?: string;
  /** `aka gateway …` (commands/gateway.ts): install's image, local image, container, volume and network; logs' --tail and
   *  --follow; tag's --remove; install's seccomp sandbox; packages' SBOM. */
  image?: string; 'image-tag'?: string; 'replace-code'?: string; volume?: string; network?: string; tail?: string; remove?: string; follow?: boolean;
  sandbox?: boolean; 'no-sandbox'?: boolean; sbom?: boolean;
  /** Step 3B: `aka agent <name> edit --new` (the console's New conversation on Build); `aka agent <name> chat-setup --new`
   *  (another chat although one is open). */
  new?: boolean;
  /** Step 3C: `aka gallery approve|reject --note`; `aka project <name> set --approval on|off --environments --agents`;
   *  `aka cloud-accounts add --region --secret-ref` (its --status is the one above). */
  note?: string; approval?: string; environments?: string; agents?: string; region?: string; 'secret-ref'?: string;
  /** Skills import: `aka skills import <url> --accept-responsibility` (the person's acceptance of a third-party skill: `--yes`
   *  never gives it); `--version <tag or commit>` after `skills import` / `tools import` is the version picked (a string
   *  there; elsewhere `--version` is the CLI's own version: `aka --version`, true). */
  'accept-responsibility'?: boolean; version?: boolean | string;
  /** `aka github unlink --member <email>`: an Owner or Admin removes that member's linked account. */
  member?: string;
  /** MCP sign-in: `aka org apps allowed on --scopes <scope>,…` (the scopes AI apps may ask for). */
  scopes?: string;
  /** Run in the chat: `aka conversation <id> knowledge "<query>" --top <n>` (how many passages, 1 to 20). */
  top?: string;
  /** Run in the chat, a team: `aka agent <name> chat-setup --parent <id>` (a chat linked to that conversation); `aka
   *  conversation <id> turn --from <linked id> [--failed] [--decision approved|changes --by-agent <reviewer> --note …]`
   *  (a linked chat's result, or its reviewer's decision). */
  /** Run in the chat: the person's message a saved answer or a tool run is for, and the position the setup gave. */
  message?: string; position?: string;
  /** Run in the chat: the largest file (MB) a tool run may make, when over 10. */
  'max-file-mb'?: string;
  parent?: string; failed?: boolean; decision?: string; 'by-agent'?: string; from?: string;
  /** The MCP door only, never typed (not in VALUE_FLAGS or BOOL_FLAGS, so parseArgs refuses it): `aka deploy` answers the
   *  rendered files' contents in its JSON and writes nothing. */
  'files-inline'?: boolean;
  /** Building in your chat: `aka agent new <name> --in-chat` (the build guide and a session), `aka agent <name> edit --session
   *  <id> --propose <file…>` (send the files; --yes applies them). */
  'in-chat'?: boolean; session?: string; propose?: string;
  /** `aka mcp add … --header "X-Region: eu" --not-secret`; `aka gateway secrets set <NAME> --confirm-address`. */
  'not-secret'?: boolean; 'confirm-address'?: boolean }
const VALUE_FLAGS = new Set(['sso', 'provider', 'tenant', 'issuer', 'client-id', 'client-secret-file', 'domains', 'require', 'join', 'default-role', 'groups-claim', 'team', 'base', 'project', 'file', 'filter', 'step', 'type', 'agent', 'role', 'args', 'members', 'branch', 'source', 'channel', 'status', 'search', 'path', 'date', 'environment', 'name', 'channels', 'email', 'hours', 'pick',
  'description', 'kind', 'method', 'url', 'headers', 'body', 'sql', 'connection', 'command', 'inputs', 'notes', 'header', 'id', 'include', 'refresh', 'label', 'scope', 'expires', 'ttl', 'audience', 'target', 'out', 'env', 'category', 'title', 'sample', 'tool', 'skill', 'window', 'resolve', 'readme', 'readme-file',
  'events', 'endpoint', 'state', 'event', 'limit', 'app-id', 'hosted-page', 'note', 'approval', 'environments', 'agents', 'region', 'secret-ref', 'members-from']);
// R10: `aka audit`'s filters and its Excel export (`--export xlsx --out <file>`)
for (const f of ['from', 'to', 'actor', 'action', 'gateway', 'cursor', 'export']) VALUE_FLAGS.add(f);
// `aka github unlink --member <email>`
VALUE_FLAGS.add('member');
// `aka org apps allowed on --scopes <scope>,…`
VALUE_FLAGS.add('scopes');
// `aka conversation <id> knowledge "<query>" --top <n>`
VALUE_FLAGS.add('top');
// building in your chat: `aka agent <name> edit --session <id> --propose <file…>`
VALUE_FLAGS.add('session'); VALUE_FLAGS.add('propose');
// run in the chat, a team: `chat-setup --parent <id>`; `turn --from <id> --decision … --by-agent <name>`
for (const f of ['parent', 'decision', 'by-agent']) VALUE_FLAGS.add(f);
// run in the chat: `turn --message "<the person's message>" --position <p>`, `tool … --message … --position <p>`
for (const f of ['message', 'position', 'max-file-mb']) VALUE_FLAGS.add(f);
const BOOL_FLAGS = new Set(['failed', 'example', 'require-approval', 'keep-memory', 'remove-memory', 'yes', 'help', 'version', 'plain', 'json', 'demo', 'all', 'org', 'by-project', 'by-model', 'no-agent', 'open', 'zip', 'unverified', 'accept-unverified', 'now', 'new', 'by-environment', 'stats', 'accept-responsibility', 'in-chat', 'not-secret']);
/** Skills import: after `skills import` or `tools import`, `--version` takes the version picked (a tag, branch or commit). */
const takesVersion = (words: string[]) => (words[0] === 'skills' || words[0] === 'tools') && words[1] === 'import';

export function parseArgs(argv: string[], known: { value: ReadonlySet<string>; bool: ReadonlySet<string> } = { value: VALUE_FLAGS, bool: BOOL_FLAGS }): { words: string[]; flags: Flags } {
  const words: string[] = []; const flags: Flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { words.push(...argv.slice(i + 1)); break; }
    if (a === '-y') { flags.yes = true; continue; }
    if (a === '-h') { flags.help = true; continue; }
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a);
    if (!m) { words.push(a); continue; }
    const [, name, inline] = m;
    if (known.value.has(name) || (name === 'version' && takesVersion(words))) {
      const v = inline ?? argv[++i];
      if (v === undefined) throw new UsageError(`--${name} needs a value`);
      (flags as Record<string, unknown>)[name] = v;
    } else if (known.bool.has(name)) (flags as Record<string, unknown>)[name] = true;
    else throw new UsageError(`unknown option --${name}`);
  }
  return { words, flags };
}

/** Signed out (§22). */
const signedOut = (ui: Ui) => wordText('account.signedOutRun', 'cli', { login: ui.blue('aka login') });

/** `aka help` (§4.3): the commands by group. */
export function helpText(ui: Ui, inApp = false): string {
  const groups = HELP_GROUPS.map((g) => ({ title: g.title, labels: g.items.filter(([n]) => command(n)).map(([n, l]) => l ?? helpLabel(command(n)!)) })).filter((g) => g.labels.length);
  const w = Math.max(...groups.map((g) => g.title.length)) + 2;
  const notYet = COMMANDS.filter((c) => c.operation === null).map((c) => c.name);
  return [
    `${ui.blue(`${SYM.brand} AgentKubeApp CLI`)}  ${ui.grey(inApp ? 'type a command, with or without / · help <command> for details · /exit leaves' : 'aka <command> · aka help <command> for details')}`,
    '',
    ...groups.map((g) => `${ui.white(g.title)}${' '.repeat(w - g.title.length)}${g.labels.join(' · ')}`),
    '',
    ui.grey(`Marked "${NOT_AVAILABLE}" in the list: ${notYet.join(', ')}.`),
    ui.grey('Options: --base <url> (or AGENTKUBEAPP_BASE), --project <slug>, --yes, --plain, --version'),
  ].join('\n');
}

/** `aka help <command>`: the usage, what it does and examples, for every command that starts with those words. */
function commandHelp(ui: Ui, words: string[]): string | null {
  const q = words.join(' ');
  const found = COMMANDS.filter((c) => c.name === q || c.name.startsWith(`${q} `) || c.usage.startsWith(`aka ${q} `) || (words[0] === 'connect' && c.name === 'connect'));
  if (!found.length) return null;
  return found.map((c) => `${ui.blue(c.usage)}\n  ${c.does}${c.operation === null ? ` ${ui.grey(`(${NOT_AVAILABLE})`)}` : ''}${exampleLines(ui, c)}`).join('\n');
}

/** Runs one command line. Resolves with the exit code. */
export async function main(argv: string[], io0: Io): Promise<number> {
  const io = withWrap(withEcho(io0), argv.includes('--plain') || argv.includes('--json'));
  // 2-10: `aka --project p gateway status` is `aka gateway status --project p` (the options before the command go with it)
  let at = 0;
  while (at < argv.length && argv[at].startsWith('-')) at += /^--[a-z-]+$/.test(argv[at]) && VALUE_FLAGS.has(argv[at].slice(2)) ? 2 : 1;
  // `aka gateway …` takes its own options (the rest are refused), and --sbom prints plain
  const gatewayLine = argv[at] === 'gateway';
  // the shell completion scripts' hidden helper: candidates for the last word, one per line (never in `aka help`)
  if (argv[0] === '__complete') return completeCommand(argv.slice(1), io0);
  let parsed: ReturnType<typeof parseArgs>;
  const dir = configDir(io.env);
  const cfg = readConfig(dir);
  // `aka config colour off` works as NO_COLOR.
  const ui0 = makeUi({ tty: io.tty === true, env: cfg.colour === 'off' ? { ...io.env, NO_COLOR: '1' } : io.env, plain: argv.includes('--plain') || argv.includes('--json') || (gatewayLine && argv.includes('--sbom')), columns: io.columns });
  try { parsed = gatewayLine ? parseArgs(['gateway', ...argv.slice(at + 1), ...argv.slice(0, at)], gatewayFlagsFor(argv.slice(at + 1))) : parseArgs(argv); } catch (e) { io.err(`${ui0.fail((e as Error).message)}\n`); return 2; }
  const { flags } = parsed;
  // feature telemetry: a command that runs locally is one `cmd:` event (spec TELEMETRY_COMMANDS), sent when it ends well
  const local = (id: string, code: number) => countLocal(id, code, cfg, () => cliSdk({ dir, base: resolveBase({ flag: flags.base, env: io.env, config: cfg }), cfg, project: flags.project ?? cfg.project, fetch: io.fetch, org: cfg.org }));
  // `aka --version`: the version alone, for people and scripts (the header shows it too)
  if (flags.version && !parsed.words.length) { io.out(`${cliVersion()}\n`); return await local('cmd:version', 0); }
  // one grammar: what people type is translated to the routes below; an old form is refused with the new one
  let words: string[];
  try { words = translate(parsed.words, FIRST_WORDS); } catch (e) { if (e instanceof GrammarError) { io.err(`${ui0.fail(e.message)}\n`); return 2; } throw e; }
  const ui = ui0;
  const base = resolveBase({ flag: flags.base, env: io.env, config: cfg });
  const sdk = () => cliSdk({ dir, base, cfg, project: flags.project ?? cfg.project, fetch: io.fetch, org: cfg.org });
  const needSignIn = () => { if (!cfg.token) throw new UsageError(signedOut(ui)); };
  const notYet = (name: string) => { io.err(`${ui.grey(`aka ${name}: ${NOT_AVAILABLE}`)}\n`); return EXIT_NOT_AVAILABLE; };
  const [w0, w1, ...rest] = words;

  // A command run from the shell on a terminal starts with the one-line header (§1a); help, signup and login have their own.
  // `aka gateway` alone is its help.
  if (!ui.plain && !io.inApp && w0 && !flags.help && w0 !== 'help' && w0 !== 'signup' && w0 !== 'login' && !(w0 === 'gateway' && !w1)) io.out(`${headerLine(ui, cliVersion(), cfg.token ? cfg.org : undefined)}\n\n`);

  try {
    // `aka gateway <sub> --help` is the gateway's own (commands/gateway.ts)
    if (!w0 || w0 === 'help' || (flags.help && w0 !== 'gateway')) {
      const asked = w0 === 'help' ? [w1, ...rest].filter(Boolean) : words;
      io.out(`${(asked.length && commandHelp(ui, asked)) || helpText(ui, io.inApp === true)}\n`);
      return await local('cmd:help', 0);
    }
    const areaCtx = () => ({ words, flags, ui, io, cfg, base, dir, sdk, needSignIn, usage: (m: string) => new UsageError(m) });
    const area = await runAreaCommand(areaCtx());
    if (area !== undefined) {
      // the area commands that run locally: `aka config`, `aka sso steps`, `aka gateway stop`, `aka gateway logs`
      const id = w0 === 'config' ? 'cmd:config' : w0 === 'sso' && w1 === 'steps' ? 'cmd:sso.steps'
        : w0 === 'gateway' && (w1 === 'stop' || w1 === 'logs') ? `cmd:gateway.${w1}` : undefined;
      return id ? await local(id, area) : area;
    }
    switch (w0) {
      case 'signup': case 'login': {
        const signup = w0 === 'signup';
        // G3: `aka login --sso <org>`: the organization's single sign-on (its identity provider), then the same hand-back
        const ssoOrg = !signup && typeof flags.sso === 'string' ? flags.sso.trim().toLowerCase() : undefined;
        if (!signup && flags.sso !== undefined && !ssoOrg) throw new UsageError('Usage: aka login --sso <organization id>');
        // a fixed port for the sign-in listener (the container image sets it; the aka wrapper publishes it on 127.0.0.1)
        const listen = callbackListenOf(io.env);
        if ('error' in listen) throw new UsageError(listen.error);
        const key = loadOrCreateKey(dir);
        // §3.1 and §3.2: the same header, only the title differs.
        io.out(`${ui.blue(`${SYM.brand} AgentKubeApp`)}  ${signup ? 'Sign up' : 'Sign in'}\n`);
        io.out('  Opening your browser…');
        const minutes = Math.max(1, Math.round((io.signinTimeoutMs ?? SIGNIN_TIMEOUT_MS) / 60_000));
        const onUrl = (u: string) => {
          io.out(`  ${ui.grey(`If it doesn't open: ${u}`)}\n`);
          io.out(`  ${ui.grey(`Finish signing ${signup ? 'up' : 'in'} there. Waiting up to ${plural(minutes, 'minute')}…`)}\n`);
          // S2-95: said as a condition; the person has not signed up yet, and the browser shows the approval page if it applies
          if (signup) io.out(`\n  ${ui.needs('If your new account waits for approval, the browser says so.')}\n  ${ui.amber(`${SYM.needs} Then run`)} ${ui.blue('aka login')} ${ui.amber("once it's approved. You'll get an email.")}\n`);
        };
        const g = await browserSignIn({ base, mode: signup ? 'signup' : 'signin', publicKey: key.publicKey, open: io.open, fetch: io.fetch, timeoutMs: io.signinTimeoutMs, onUrl, listen, client: cliClient(), ...(ssoOrg ? { sso: ssoOrg } : {}) });
        updateConfig({ base, token: g.token, org: g.org, email: g.email, keyPath: key.keyPath }, dir);
        io.out(`${signup ? '\n' : ''}  ${ui.ok(`Signed in as ${ui.white(g.email)} ${ui.grey(`(${g.org})`)}`)}\n`);
        if (signup) io.out(`\n  Next: ${ui.blue('aka connect models')} to add your model key, then ${ui.blue(form.newAgent())}\n`);
        return 0;
      }
      case 'logout': {
        if (!cfg.token) { io.out(`  ${wordText('account.logoutNotSignedIn', 'cli')}\n`); return 0; }
        let revoked = true;
        try { await sdk().revokeToken(); } catch (e) { revoked = false; io.err(`  ${ui.fail(`Could not revoke the token on the server: ${(e as Error).message}`)}\n`); }
        clearToken(dir);
        io.out(`  ${ui.ok(revoked ? 'Signed out. The token is revoked and removed from this computer.' : 'Removed the token from this computer.')}\n`);
        return 0;
      }
      case 'status': return await status(sdk(), cfg, ui, io, needSignIn, !!flags.json);
      case 'agents': {
        needSignIn();
        const list = await sdk().agents();
        if (flags.json) { io.out(jsonText(list, io)); return 0; }
        if (!list.length) { io.out(`  No agents yet. Build one: ${ui.blue(form.newAgent())}\n`); return 0; }
        io.out(agentRows(ui, list).map((l) => `${l}\n`).join(''));
        return 0;
      }
      case 'new': {
        if (w1 !== 'project') throw new UsageError(usageOf('new project'));
        const name = rest.join(' ').trim();
        if (!name) throw new UsageError(`Usage: ${command('new project')!.usage}`);
        // the console shows "Require human approval" for a Workflow only; the CLI refuses it elsewhere instead of dropping it
        if (flags['require-approval'] && (flags.type ?? 'steps') !== 'workflow') throw new UsageError('--require-approval needs --type workflow (human approval is a Workflow option)');
        if (flags['no-agent'] && flags.agent) throw new UsageError('--agent and --no-agent: pick one');
        needSignIn();
        // S2-110: the first agent is optional, on by default (the console's First agent ticked, its name following the
        // project's). --no-agent leaves it out; asked: Enter takes the suggested name, "-" leaves it out.
        let agent = flags['no-agent'] ? '' : flags.agent?.trim() ?? '';
        if (!agent && !flags['no-agent']) {
          const suggested = suggestedAgentName(name);
          const typed = ((await io.ask(`  ${ui.needs(`First agent name ${suggested ? `[${suggested}] (- for none)` : '(Enter for none)'}:`)} `)) ?? '').trim();
          agent = typed === '-' ? '' : typed || suggested;
        }
        // Capability 5: the console's New project form ("Require human approval": --require-approval; the server keeps it for
        // a Workflow only), then the new project becomes the current one, as the console opens it. S2-110: the first agent
        // is named, not written: it is built with the builder's questions (aka agent <name> edit, the console's New agent).
        const r = await sdk().createProject({ name, type: flags.type ?? 'steps', ...(agent ? { agent, agentFile: false } : {}), start: flags.example ? 'example' : 'empty', ...(flags['require-approval'] ? { requireApproval: true } : {}) });
        const slug = String(r.project.slug ?? name);
        io.out(`  ${ui.ok(`Created project ${ui.white(slug)}`)}\n${(r.files ?? []).map((f) => `    ${ui.grey(f)}\n`).join('')}`);
        updateConfig({ project: slug }, dir);
        io.out(`  ${ui.ok(`Project: ${ui.white(slug)} for every command (--project overrides it)`)}\n`);
        io.out(agent ? `\n  Next: build its first agent: ${ui.blue(form.newAgent(agent, '"What it should do"'))}\n` : `\n  Next: ${ui.blue(form.newAgent('<name>', '"What it should do"'))}\n`);
        return 0;
      }
      case 'project': {
        if (!w1) throw new UsageError(`Usage: ${command('project')!.usage}`);
        // capability 7: the project's requirements (the console's Requirements); approve stays "not available yet", as before
        if (rest[0] === 'requirements') return await projectRequirementsCommand(areaCtx(), w1, rest.slice(1), () => notYet('project requirements'));
        // team (TP15), repo / connect / disconnect (capability 6) and set (step 3C) run in runAreaCommand above (commands/index.ts)
        if (rest.length) throw new UsageError(`Usage: ${command('project')!.usage}`);
        needSignIn();
        const { project } = await sdk().project(w1);
        // C19: opening a project switches to it, as the console's project picker does (a 404 above switches nothing)
        const slug = String((project as { slug?: unknown }).slug ?? w1);
        updateConfig({ project: slug }, dir);
        // Capability 5: a readable summary like the other show commands; --json the raw object
        if (flags.json) { io.out(jsonText(project, io)); return 0; }
        io.out(projectSummary(ui, project));
        io.out(`  ${ui.ok(`Project: ${ui.white(slug)} for every command (--project overrides it)`)}\n`);
        return 0;
      }
      // capability 10: `aka agent new <name>` is the same command (the alias names what is built)
      case 'build': return w1 === 'agent'
        ? await build(sdk, rest[0], rest.slice(1).join(' ').trim(), flags, ui, io, needSignIn, 'build agent')
        : await build(sdk, w1, rest.join(' ').trim(), flags, ui, io, needSignIn);
      // capability 23: `aka env` and `aka deploy` are commands/release.ts (runAreaCommand above); promote and rollback stay
      // "not available yet" (a real deploy, promote or rollback is a separate product decision)
      case 'promote': case 'rollback': case 'notify': return notYet(w0);
      // capability 14: inbox, pick, approve and changes are commands/inbox.ts (runAreaCommand above)
      // capability 19: schedule (one schedule's Pause / Resume) is commands/schedules.ts (runAreaCommand above)
      case 'completion': return await local('cmd:completion', completion(w1, io, ui));
      case 'connect': {
        if (!w1) throw new UsageError(`Usage: ${command('connect')!.usage}`);
        // capability 6: GitHub is linked for the organization on the console's Repository page (not Channels)
        if (w1 === 'github' && !rest.length) return await connectGitHub(areaCtx());
        if (w1 === 'models' && !rest.length) {
          const modelsUrl = `${base}/settings/models-and-providers`;
          io.out(`Opening ${modelsUrl} to add your model key. Keys are entered there, never in the terminal.\n`);
          try { await io.open(modelsUrl); } catch { /* printed above */ }
          return await local('cmd:connect.models', 0);
        }
        // capability 24: only a channel Settings › Channels offers (its cards and its Pick a channel list); another word is
        // refused with that list, before anything opens
        if (!channelVendor(w1)) throw new UsageError(unknownChannelText(w1));
        const url = `${base}/settings/channels`;
        io.out(`Opening ${url} to connect ${w1}. Secrets are entered there, never in the terminal.\n`);
        try { await io.open(url); } catch { /* printed above */ }
        // one id for every channel: the channel's name never travels
        return await local('cmd:connect.channel', 0);
      }
    }
    // aka agent <name> chat | run "message"
    if (w1 === 'chat' || w1 === 'run') {
      needSignIn();
      if (flags.file) { const t = agentTypeOfFile(flags.file); io.out(`  ${ui.grey(`Agent type: ${t ?? 'unknown (the file has errors)'} (from ${flags.file})`)}\n`); }
      if (w1 === 'run') {
        const message = rest.join(' ').trim();
        if (!message) throw new UsageError(`Usage: ${command('run')!.usage}`);
        return flags.json ? await runJson(sdk(), w0, message, flags, io) : await runOnce(sdk(), w0, message, flags, ui, io);
      }
      return await chatScreen(sdk(), w0, ui, io);
    }
    throw new UsageError(`Unknown command: ${words.join(' ')}. Run ${ui.blue('aka help')}.`);
  } catch (e) {
    if (e instanceof UsageError) { io.err(`${ui.fail(e.message)}\n`); return 2; }
    if (e instanceof ApiError && isPlanLimit(e.message, e.body)) { io.err(`${planLimit(ui, e.message)}\n`); return 1; }
    if (e instanceof ApiError && isGatewayOffline(e.message)) { io.err(`${gatewayOffline(ui)}\n`); return 1; }
    // hosted: an organization without its workspace yet (409 {setup} on GET /api/agents): the server's message, then the
    // setup address it sent (the console goes there)
    const setup = e instanceof ApiError && e.status === 409 ? setupAddress(e.body, base) : undefined;
    if (e instanceof ApiError && setup) { io.err(`${ui.fail(plainMessage(ui, e.message))}\n  ${ui.blue(setup)}\n`); return 1; }
    if (e instanceof ApiError) {
      // 2-10: a refusal (403, 409, 422) is the server's message alone, as the console shows it; other errors keep their status
      io.err(`${ui.fail(e.status === 401 ? signedOut(ui) : isRefusal(e.status) ? plainMessage(ui, e.message) : `Error ${e.status}: ${plainMessage(ui, e.message)}`)}\n`);
      return 1;
    }
    io.err(`${ui.fail(plainMessage(ui, (e as Error).message))}\n`);
    return 1;
  }
}

/** Feature telemetry for a command that runs locally (a command that calls the server is counted there, by its route): one
 *  `cmd:` event through the one tracker, sent before the command returns, only when it ended well (exit 0) and this device
 *  is signed in (the events route is a signed-in member's). Best effort: the tracker waits briefly, drops what fails and
 *  never throws; the server keeps nothing when the organization's telemetry is off. Resolves with the command's exit code. */
export async function countLocal(id: string, code: number, cfg: ReturnType<typeof readConfig>, sdk: () => AgentKubeApp): Promise<number> {
  if (code !== 0 || !cfg.token) return code;
  try {
    const tracker = createTelemetryTracker(sdk().client, { enabled: () => !!cfg.token });
    tracker.track(id);
    await tracker.flush();
  } catch { /* never fails a command */ }
  return code;
}

/** The full setup address of a 409 `{setup: '/welcome'}` answer (a path on the server, as the console follows it). */
export function setupAddress(body: unknown, base: string): string | undefined {
  const setup = body && typeof body === 'object' ? (body as { setup?: unknown }).setup : undefined;
  if (typeof setup !== 'string' || !setup.startsWith('/')) return undefined;
  try { const u = new URL(setup, base); return u.origin === new URL(base).origin ? u.toString() : undefined; } catch { return undefined; }
}

/** S2-112 (2-10): on a terminal, a whole printed line longer than its width is broken at spaces (indented as it starts),
 *  never mid-word by the terminal. Plain output (--plain, --json, piped) is left as it is. */
function withWrap(io: Io, plain: boolean): Io {
  if (plain || io.tty !== true || !(io.columns && io.columns > 0)) return io;
  const wrap = lineWrapper(() => io.columns ?? 0);
  return { ...io, out: (t) => io.out(wrap(t)), err: (t) => io.err(wrap(t)) };
}

/** When stdin isn't a terminal, each line read is printed after its prompt, so a scripted transcript shows what was asked. */
function withEcho(io: Io): Io {
  if (io.interactive !== false) return io;
  return { ...io, ask: async (prompt) => { const l = await io.ask(prompt); if (l !== null) io.out(`${l}\n`); return l; } };
}

/** `aka agents` (§7.1): a table under headings: name, type, project (when there are several), the last change (the
 *  console's Committed line: who · vN · when; capability 8) and what it does, which wraps under its column and is never
 *  cut. */
function agentRows(ui: Ui, list: Array<Record<string, unknown>>): string[] {
  const s = (v: unknown) => (v === undefined || v === null ? '' : String(v));
  const changed = (a: Record<string, unknown>) => lastChangeText(a.lastChange as { by?: string; version?: string; at?: string } | undefined);
  const projects = new Set(list.map((a) => s(a.project)).filter(Boolean));
  // G9 + M7: public, signed-in, members or teams (with the teams), as the server answers it (a runtime before G9 sends none:
  // no column; a runtime before M7 may say private, shown as members)
  const ACCESS_WORDS = ['public', 'signed-in', 'members', 'teams', 'private'];
  const access = list.some((a) => ACCESS_WORDS.includes(String(a.access)));
  const accessCell = (a: Record<string, unknown>) => {
    const w = a.access === 'private' ? 'members' : s(a.access);
    return w === 'teams' && Array.isArray(a.accessTeams) ? `teams: ${(a.accessTeams as unknown[]).map(String).join(', ')}` : w;
  };
  const cols: TableColumn[] = [{ head: 'NAME', style: ui.white }, { head: 'TYPE', style: ui.grey }, ...(projects.size > 1 ? [{ head: 'PROJECT', style: ui.grey }] : []), ...(access ? [{ head: 'ACCESS', style: ui.grey }] : []), { head: 'UPDATED', style: ui.grey }, { head: 'WHAT IT DOES' }];
  const rows = list.map((a) => [s(a.name), s(a.type), ...(projects.size > 1 ? [s(a.project)] : []), ...(access ? [accessCell(a)] : []), changed(a), s(a.description)]);
  return [
    titleLine(ui, 'Agents', projects.size === 1 ? [...projects][0] : undefined, list.length),
    '',
    ...table(ui, cols, rows),
    '',
    nextLine(ui, ['Open one', form.agent('<name>', 'show')], ['New', form.newAgent()]),
  ];
}

async function status(api: AgentKubeApp, cfg: ReturnType<typeof readConfig>, ui: Ui, io: Io, needSignIn: () => void, asJson = false): Promise<number> {
  needSignIn();
  // --json: the server's health view as it answers it (GET /api/health?view=1), as the other commands' --json
  if (asJson) {
    const h = await healthView(api.client);
    // hosted, the services report rides along (what the console's Services panel shows)
    const services = h.mode === 'hosted' ? await servicesReport(api.client).then((r) => r.services).catch(() => undefined) : undefined;
    io.out(jsonText(services ? { ...h, services } : h, io)); return 0;
  }
  // capability 29: the fixed "Cloud mode" goes; the console's connection line (sidebar), Update and Licence rows (Settings ›
  // Engine and gateway) come from the server's one rule (GET /api/health?view=1)
  io.out(`${ui.white(cfg.email ?? '?')} ${ui.grey(`· ${cfg.org ?? '?'}`)}\n\n`);
  const row = (label: string, value: string) => io.out(`  ${ui.grey(label.padEnd(15))}${value}\n`);
  const line = async (label: string, f: () => Promise<string>) => { try { row(label, await f()); } catch (e) { row(label, ui.red((e as Error).message)); } };
  try {
    const h = await healthView(api.client);
    row('Connection', h.connection.ok ? ui.green(`● ${h.connection.label}`) : ui.amber(`● ${h.connection.label}`));
    // hosted, each service that isn't active, with what to do (the console's Services panel, from the same report)
    if (h.mode === 'hosted' && !h.connection.ok) {
      const need = servicesNeedingAttention(await servicesReport(api.client).catch(() => null));
      for (const x of need) {
        row('', `${x.state === 'unavailable' ? ui.red('✗') : ui.amber('!')} ${x.name} ${ui.grey(`· ${SERVICE_STATE_LABEL[x.state]} · ${x.place}`)}`);
        if (x.action) row('', `  ${ui.grey(x.action)}`);
      }
    }
    row('Version', h.update);
    row('Licence', h.licence);
  } catch (e) { row('Connection', ui.red(`● ${(e as Error).message}`)); }
  await line('Projects', async () => (await api.projects()).projects.map((p) => String(p.slug ?? p.name)).join(', ') || ui.grey('none'));
  await line('Agents', async () => (await api.agents()).map((a) => String(a.name)).join(', ') || ui.grey('none'));
  try { row('Environments', (await api.environments()).environments.map((e) => e.name).join(', ') || ui.grey('none')); } catch { row('Environments', ui.grey(NOT_AVAILABLE)); }
  await line('Waiting on you', async () => {
    // capability 14: the server's waiting count (to do only, the console's badge); an older server: as before
    const l = await inboxList(api.client, cfg.email ?? '');
    const n = l.counts?.waiting ?? l.items.filter((i) => i.state !== 'done').length;
    return n ? `${ui.amber(String(n))} ${ui.grey('· aka inbox')}` : ui.grey('0');
  });
  return 0;
}

const MAX_AUTO_ROUNDS = 5;
const yes = (s: string | null) => !!s && /^y(es)?$/i.test(s.trim());
/** A bare y/n answer: an approval, never a message to the builder. */
const yesOrNo = (s: string) => /^(y(es)?|no?)$/i.test(s.trim());
const you = (ui: Ui) => `${ui.blue(`you ${SYM.prompt}`)} `;

/** §9.4: what the agent wants to run, in an amber box. */
export function describeApproval(ui: Ui, agent: string, a: PendingApproval): string {
  const skills = a.items.map((i) => i.skill);
  const lines = [
    ...skills.map((s) => `${ui.grey(`  ${SYM.tool} ${s}`)} ${ui.amber('waiting for you')}`),
    ui.needs(`${agent} wants to run ${skills.join(', ') || 'a step'}${a.text ? `: ${a.text}` : ''}`),
    ...a.items.map((i) => {
      const args = Object.entries(i.args ?? {}).map(([k, v]) => `${k}: ${v}`).join(' · ');
      const extra = i.packages?.length ? `${args ? ' ' : ''}${words('chat.usesPackages', 'cli', { packages: i.packages.join(', ') })}` : '';
      return args || extra ? ui.needs(`  ${args}${extra}`) : '';
    }).filter(Boolean),
  ];
  return `\n${lines.join('\n')}\n`;
}
/** A tool run's own request, for whoever may approve it: the packages the gateway held with their advisories (an older gateway:
 *  the request's title and facts). */
export function describeRequest(ui: Ui, a: PendingApproval): string {
  const r = a.request;
  const packages = r?.packages ?? [];
  const rows = packages.length ? packages.map((p) => [`${p.name} ${p.version}`, heldAdvisoriesText(p)]) : Object.entries(r?.facts ?? {});
  const wide = Math.max(0, ...rows.map(([n]) => n.length)) + 3;
  const lines = [
    ...a.items.map((i) => `${ui.grey(`  ${SYM.tool} ${i.skill}`)} ${ui.amber('waiting for you')}`),
    ui.needs(packages.length ? heldPackagesText(packages, 'cli') : `Approval needed: ${r?.title ?? ''}`),
    ...rows.map(([n, why]) => `    ${n.padEnd(wide)}${ui.grey(why)}`),
  ];
  return `\n${lines.join('\n')}\n`;
}
/** The line of a request that waits in the Inbox: who has to approve it when that is someone else, else the shared line. */
export const requestWaitText = (r: { title?: string; approver?: { you: boolean; who: string } }): string => (r.approver && !r.approver.you ? heldNeedsText(r.approver.who, 'cli') : inboxApprovalWaitText(r.title || undefined));
/** A request is asked only of a person at a terminal, never with --yes. */
export const mayAskRequests = (io: Io): boolean => io.interactive !== false && io.tty !== false;
export const approvalPrompt = (ui: Ui) => `${ui.needs('Approve? (y/n)')} `;
/** Asks about a tool run's own request and says what became of it. It may be decided in the Inbox while the question is open:
 *  the turn then goes on, and the line typed next is the next prompt's (`io`), so nothing typed is lost. */
export function requestAsker(ui: Ui, on: Io) {
  let open: Promise<string | null> | undefined;
  let said: 'asking' | 'yes' | undefined;
  let count = 0;
  const asker = {
    /** The Inbox item left waiting (the answer was no). */
    left: undefined as string | undefined,
    /** `on` itself but for `ask` (inherited, not copied: the app's width is read live). */
    io: Object.assign(Object.create(on) as Io, { ask: (prompt: string) => { if (!open) return on.ask(prompt); const line = open; open = undefined; on.out(prompt); return line; } }),
    ask: async (a: PendingApproval): Promise<boolean> => {
      on.out(describeRequest(ui, a));
      asker.left = undefined; said = 'asking'; count = a.request?.packages?.length ?? 0;
      const line = open = on.ask(approvalPrompt(ui));
      const ok = yes(await line);
      if (said !== 'asking') return false;
      open = undefined;
      if (ok) said = 'yes'; else { said = undefined; asker.left = a.request?.inbox; }
      return ok;
    },
    /** Every event of the turn: a refused decision, and the turn going on (true: a line was printed). */
    heard: (ev: StreamEvent, before: () => void): boolean => {
      if (!said) return false;
      if (ev.type === 'error') { said = 'asking'; return false; }
      if (ev.type !== 'handback') return false;
      before();
      if (said === 'yes') on.out(`${ui.green(`  ${heldApprovedText(count, true, 'cli')}`)}\n`);
      else on.out(`${open ? '\n' : ''}${ui.grey(`  ${words('heldApproval.chat.decidedElsewhere', 'cli')}`)}\n`);
      said = undefined;
      return true;
    },
    /** What the person reads after saying no. */
    leftLine: () => ui.grey(`  ${words('heldApproval.chat.left', 'cli', { id: asker.left ?? '' })}`),
  };
  return asker;
}

/** C4 c (step 2-2): one line per worker event: started (agent, item, n of m), done or failed, and what was collected; with
 *  when it came (`at`) and what was handed over (the worker's task, its result).
 *  `names` keeps each worker's agent (and item) from its start for its end line. */
export function workerLine(ui: Ui, ev: StreamEvent, names: Map<string, string>, at = new Date()): string {
  const and = (...more: string[]) => ui.grey(['', clockTime(at), ...more.filter(Boolean)].join('  '));
  const id = typeof ev.id === 'string' ? ev.id : '';
  if (ev.type === 'worker_start') {
    const who = `${typeof ev.agent === 'string' ? ev.agent : 'worker'}${typeof ev.item === 'string' && ev.item ? ` · ${ev.item}` : ''}`;
    names.set(id, who);
    const task = typeof ev.task === 'string' && ev.task ? ev.task : typeof ev.item === 'string' ? ev.item : '';
    const n = typeof ev.index === 'number' && typeof ev.of === 'number' ? ` (${ev.index + 1} of ${ev.of})` : '';
    return `${ui.grey(`  ${SYM.tool} worker ${who}${n}`)} ${ui.grey('started')}${and(task && wordText('teamStatus.view.task', 'cli', { task: task.replace(/\s+/g, ' ').trim() }))}`;
  }
  if (ev.type === 'worker_end') {
    const who = names.get(id) ?? 'worker';
    return ev.ok === true ? `${ui.grey(`  ${SYM.tool} worker ${who}`)} ${ui.green(`${SYM.ok} done`)}${and(collectedText(ev))}` : `${ui.grey(`  ${SYM.tool} worker ${who}`)} ${ui.red(`${SYM.fail} failed`)}${and(typeof ev.error === 'string' ? ev.error : '')}`;
  }
  if (ev.type === 'collect' && typeof ev.into === 'string') return ui.grey(`  ${SYM.result} collected ${typeof ev.count === 'number' ? plural(ev.count, 'result') : 'results'} into ${ev.into}`);
  return '';
}

/** A failed error's one line: its last meaningful line (a Python or Node traceback ends with the exception; an installer's
 *  line comes before the error), at most 200 characters. */
export function errorLine(text: string): string {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return '';
  const pick = [...lines].reverse().find((l) => !/^(at |File "|\^+$|~+$|Traceback|…)/.test(l)) ?? lines[lines.length - 1];
  return pick.length > 200 ? `${pick.slice(0, 199)}…` : pick;
}
/** P11 (2-3b): an action event's failure (null: it worked): its error, or its own result saying ok: false. */
export function actionError(ev: { error?: unknown; result?: unknown; [k: string]: unknown }): string | null {
  if (typeof ev.error === 'string' && ev.error) return errorLine(ev.error);
  let r = ev.result;
  if (typeof r === 'string') { try { r = JSON.parse(r); } catch { /* text: worked */ } }
  if (r && typeof r === 'object' && !Array.isArray(r) && (r as { ok?: unknown }).ok === false) {
    const o = r as { error?: unknown; message?: unknown; stderr?: unknown };
    const why = [o.error, o.message, o.stderr].find((x): x is string => typeof x === 'string' && !!x.trim());
    return why ? errorLine(why) : '';
  }
  return null;
}

/** Prints a turn's stream (§9.1, §9.5): the reply after `name ›`, tool runs, errors, files. `failed.errors` counts the errors. */
export function printer(ui: Ui, io: Io, o: { failed?: { errors: number }; prefix?: string; tools?: boolean; missing?: { agent?: string }; memory?: { agent: string }; /** The conversation's read, for its team's block. */ team?: () => Promise<TeamRead> } = {}) {
  const failed = o.failed ?? { errors: 0 };
  let inText = false;
  // The moving line while the agent works (the console's status line): "<agent> is reviewing · 4s" (the builder thinks),
  // or the tool it runs. Repeated runs of one tool are one line that counts up and stays when something else comes.
  const who = o.prefix && o.prefix !== 'Builder' ? `${o.prefix} is reviewing` : `${o.prefix ?? 'Builder'} is thinking`;
  let since = Date.now();
  const secs = () => `${Math.max(0, Math.floor((Date.now() - since) / 1000))}s`;
  type ToolRun = { skill: string; ok: number; failed: number; err: string | null; running: boolean };
  let tool: ToolRun | null = null;
  const times = (n: number) => (n > 1 ? ` ×${n}` : '');
  const label = () => {
    if (!tool) return `${who} · ${secs()}`;
    if (tool.running) return `${SYM.tool} ${tool.skill}${times(tool.ok + tool.failed + 1)} · ${secs()}`;
    return `${SYM.tool} ${tool.skill} ${SYM.ok}${times(tool.ok + tool.failed)} · ${who} · ${secs()}`;
  };
  // the agent's team while it works: one block over the moving line, drawn again in place
  const team = liveTeam(ui, { out: io.out, read: o.team, redraw: () => { if (wait) { settle(); busy(); } } });
  let wait: { stop: () => void; draw: () => void } | null = spinner(ui, io.out, 80, label);
  const settle = () => { wait?.stop(); wait = null; team.erase(); };
  const busy = () => { if (wait) wait.draw(); else if (!inText) { team.draw(); wait = spinner(ui, io.out, 80, label); } };
  /** The tool's one line, kept: "◆ app-preview-write ✓ ×8", "✓ ×7 ✗ ×1 <the last error>". */
  const toolLine = (t: ToolRun) => {
    const ok = t.ok ? ui.green(`${SYM.ok}${t.failed ? ` ×${t.ok}` : times(t.ok)}`) : '';
    const bad = t.failed ? `${ui.red(`${SYM.fail} ${t.ok || t.failed > 1 ? `×${t.failed}` : wordText('chat.toolFailed', 'cli')}`)}${t.err ? ` ${ui.grey(t.err)}` : ''}` : '';
    return `${ui.grey(`  ${SYM.tool} ${wordText('chat.toolRan', 'cli', { skill: t.skill })}`)} ${[ok, bad].filter(Boolean).join(' ')}`;
  };
  const flushTool = () => { if (!tool) return; settle(); if (tool.ok || tool.failed) io.out(`${toolLine(tool)}\n`); tool = null; };
  /** On a terminal the reply wraps on word boundaries at its width; piped, it passes through. C18 (2-10): on a terminal
   *  its Markdown is drawn (bold, lists, tables, code); plain output (--plain, --json, piped, NO_COLOR) keeps the raw text. */
  const width = io.tty && io.columns ? io.columns : 0;
  let wrap: WordWrap | MarkdownStream = wordWrap(0);
  const endText = () => {
    if (!inText) return;
    const rest = wrap.flush();
    io.out('atLineStart' in wrap && (rest ? rest.endsWith('\n') : wrap.atLineStart()) ? rest : `${rest}\n`);
    inText = false;
  };
  const workers = new Map<string, string>();
  const fn = (ev: StreamEvent) => {
    if (ev.type === 'text' && typeof ev.delta === 'string') {
      flushTool(); settle();
      if (!inText) {
        team.keep(true);
        const prefix = o.prefix ? `${ui.white(`${o.prefix} ${SYM.prompt}`)} ` : '';
        if (prefix) io.out(prefix);
        wrap = ui.plain ? wordWrap(width, visibleWidth(prefix)) : markdownStream(ui, width, visibleWidth(prefix));
        inText = true;
      }
      const text = wrap.push(ev.delta);
      if (text) io.out(text);
    } else if (ev.type === 'status') {
      if (!tool?.running) since = Date.now();
    } else if (ev.type === 'action_start' && typeof ev.skill === 'string' && o.tools) {
      endText();
      if (tool && tool.skill !== ev.skill) flushTool();
      tool ??= { skill: ev.skill, ok: 0, failed: 0, err: null, running: false };
      tool.running = true; since = Date.now(); busy();
    } else if (ev.type === 'error' && typeof ev.message === 'string') {
      flushTool(); settle(); failed.errors++;
      const nf = /^agent "(.+)" not found$/.exec(ev.message);
      if (nf && o.missing) { o.missing.agent = nf[1]; return; }
      endText(); io.err(`${ui.fail(plainMessage(ui, ev.message))}\n`);
    } else if (ev.type === 'runtime') {
      // 2-12: the console's notice (the server's warning when ours runs instead of Claude) or its "runs on Claude" line
      flushTool(); settle(); endText();
      if (typeof ev.warning === 'string' && ev.warning) io.out(`${ui.amber(`  ! ${ev.warning}`)}\n`);
      else if (ev.runtime === 'claude') io.out(`${ui.grey('  runs on Claude')}\n`);
      busy();
    } else if (ev.type === 'files' && Array.isArray(ev.files)) {
      flushTool(); settle(); endText();
      io.out(`${ui.grey(`  ${SYM.result} files`)} ${(ev.files as Array<{ name: string }>).map((f) => f.name).join(', ')}\n`);
      busy();
    } else if (ev.type === 'action' && typeof ev.skill === 'string' && o.tools) {
      endText();
      // P11 (2-3b): a tool whose own result says it failed ({ ok: false }) is a failure too, and a traceback is cut to its
      // last line (the exception), as the console's tool row does. The same tool again counts on its one line.
      const need = mcpSignInNeed(ev.signIn);
      if (need) { // nobody is signed in to the MCP server's company: said, not a failure of the tool
        if (tool) { tool.running = false; if (tool.skill === ev.skill && !tool.ok && !tool.failed) tool = null; }
        flushTool(); settle();
        io.out(`${ui.grey(`  ${SYM.tool} ${wordText('chat.toolRan', 'cli', { skill: ev.skill })}`)} ${ui.amber(wordText('mcp.signIn.label.needed', 'cli'))}\n${ui.needs(wordText('mcp.signIn.tool', 'cli', { company: need.company, tool: need.tool }))}\n`);
        busy(); return;
      }
      const err = actionError(ev);
      if (tool && tool.skill !== ev.skill) flushTool();
      tool ??= { skill: ev.skill, ok: 0, failed: 0, err: null, running: false };
      tool.running = false; since = Date.now();
      if (err !== null) { tool.failed++; tool.err = err || null; } else tool.ok++;
      busy();
    } else if (ev.type === 'memory_proposed' && o.memory && typeof ev.id === 'string' && typeof ev.text === 'string') {
      // capability 17 (M3): the console's proposal card ("Wants to remember: …" with Accept / Dismiss) as a line with the
      // two commands; the chat goes on (nothing waits for an answer)
      flushTool(); settle(); endText();
      const a = o.memory.agent;
      io.out(`${ui.grey(`  ${SYM.result}`)} Wants to remember: ${ui.white(ev.text)}\n${ui.grey(`    ${form.agent(a, 'memory', 'accept', ev.id)} · ${form.agent(a, 'memory', 'dismiss', ev.id)}`)}\n`);
    } else if (o.tools && (ev.type === 'worker_start' || ev.type === 'worker_end' || ev.type === 'collect')) {
      // C4 c (step 2-2): the workers' progress, as the console's run row shows it (who, which item, n of m, done or failed)
      flushTool(); settle(); endText();
      const line = workerLine(ui, ev, workers);
      if (line) io.out(`${line}\n`);
      team.event(ev);
      busy();
    } else if (o.tools && (ev.type === 'worker_update' || ev.type === 'worker_question')) {
      // on a terminal the block says it; else a question is a line of its own
      if (ui.plain && ev.type === 'worker_question') { flushTool(); settle(); endText(); team.event(ev); busy(); } else { team.event(ev); if (wait) { settle(); busy(); } }
    } else if (ev.type === 'stopped') { flushTool(); settle(); endText(); team.stopped(); team.keep(); io.out(`${ui.grey(words('chat.stopped', 'cli'))}\n`); }
    else if (ev.type === 'approval_needed' || ev.type === 'done') { flushTool(); settle(); endText(); team.keep(); }
  };
  return Object.assign(fn, { end: () => { flushTool(); settle(); endText(); team.keep(); team.end(); } });
}

/** §22: `No agent called "x". Did you mean y?  (aka agents)`. */
export async function noSuchAgent(api: AgentKubeApp, ui: Ui, io: Io, name: string): Promise<void> {
  let near: string | undefined;
  try { near = nearest(name, (await api.agents()).map((a) => String(a.name))); } catch { /* the line without a suggestion */ }
  io.err(`${ui.fail(`No agent called "${name}".${near ? ` Did you mean ${ui.white(near)}?` : ''}`)}  ${ui.grey('(aka agents)')}\n`);
}

async function runOnce(api: AgentKubeApp, agent: string, message: string, flags: Flags, ui: Ui, on: Io): Promise<number> {
  const requests = requestAsker(ui, on);
  const io = requests.io;
  const missing: { agent?: string } = {};
  const { id } = await api.createSession(agent);
  const team = () => readConversation(api.client, id);
  let p = printer(ui, io, { tools: !ui.plain, missing, memory: { agent }, team });
  const r = await api.chat(id).send(message, {
    askRequests: flags.yes !== true && mayAskRequests(io),
    onEvent: (ev) => {
      if (requests.heard(ev, () => p.end())) p = printer(ui, io, { tools: !ui.plain, missing, memory: { agent }, team });
      p(ev);
    },
    onApproval: async (a) => {
      if (a.request) {
        p.end();
        const ok = await requests.ask(a);
        if (ok) p = printer(ui, io, { tools: !ui.plain, missing, memory: { agent }, team });
        return ok;
      }
      p.end(); io.out(describeApproval(ui, agent, a));
      const ok = flags.yes ? true : yes(await io.ask(approvalPrompt(ui)));
      p = printer(ui, io, { tools: !ui.plain, missing, memory: { agent }, team });
      return ok;
    },
  });
  p.end();
  if (missing.agent) await noSuchAgent(api, ui, io, missing.agent);
  // the run waits for an approval decided in the Inbox (nothing to answer here); it goes on by itself after it
  if (r.approval?.request && requests.left) io.out(`${requests.leftLine()}\n`);
  else if (r.approval?.request) io.out(`${ui.needs(requestWaitText(r.approval.request))} ${ui.grey(`(aka inbox · aka conversation ${r.session})`)}\n`);
  // C12 (2-3b): the files the run made are saved to ./out/, as in the chat (--yes saves without asking; piped input never
  // waits on a question and says how to get them later)
  const made = r.files.filter((f) => f.from === 'agent');
  if (made.length) {
    if (flags.yes || io.interactive !== false) await deliverFiles(api, r.session, made, flags.yes ? 'always' : 'ask', ui, io, io.cwd ?? process.cwd());
    else io.out(`${ui.grey(`  ${SYM.result} files`)} ${[...new Set(made.map((f) => f.name))].join(', ')} ${ui.grey(`(get them: aka conversation ${r.session} files download --all)`)}\n`);
  }
  return r.errors.length ? 1 : 0;
}

/** Lines added and removed in a unified diff. */
function diffCounts(diff: string): { add: number; del: number } {
  let add = 0; let del = 0;
  for (const l of diff.split('\n')) { if (l.startsWith('+') && !l.startsWith('+++')) add++; else if (l.startsWith('-') && !l.startsWith('---')) del++; }
  return { add, del };
}

/** §8.3: the changes `d` shows, from the blocks the builder sent. */
function showChanges(ui: Ui, blocks: BuilderBlock[]): string {
  type Shown = { path: string; content?: string; diff?: string };
  const files: Shown[] = blocks.flatMap((b): Shown[] => (b.type === 'proposal' ? [...b.agents, ...b.files].map((f) => ({ path: f.path, content: f.content })) : b.type === 'source' ? [{ path: b.path, content: b.content }] : [{ path: b.path, diff: b.diff }]));
  return files.map((f) => {
    const head = `  ${ui.grey(`─── ${f.path} ───`)}`;
    const body = f.diff !== undefined
      ? f.diff.split('\n').filter((l) => l !== '').map((l) => `  ${l.startsWith('+') && !l.startsWith('+++') ? ui.green(l) : l.startsWith('-') && !l.startsWith('---') ? ui.red(l) : ui.grey(l)}`)
      : (f.content ?? '').replace(/\n$/, '').split('\n').map((l) => `  ${ui.green(`+ ${l}`)}`);
    return [head, ...body].join('\n');
  }).join('\n') + '\n';
}

/** §8.3, §8.4: one line per proposed file. */
function proposedRows(ui: Ui, blocks: BuilderBlock[]): string[] {
  const rows = blocks.flatMap((b) => {
    if (b.type === 'proposal') return [...b.agents, ...b.files].map((f) => ({ mark: ui.green('+'), path: f.path, note: 'new' }));
    if (b.type === 'source') {
      const errors = (b.diagnostics ?? []).filter((d) => d.level === 'error').map((d) => d.message);
      return [{ mark: ui.green('+'), path: b.path, note: errors.length ? `new · ${errors.join('; ')}` : 'new' }];
    }
    const n = 'add' in b && typeof (b as { add?: unknown }).add === 'number' ? { add: (b as unknown as { add: number }).add, del: Number((b as unknown as { del?: number }).del ?? 0) } : diffCounts(b.diff);
    return [{ mark: ui.amber('~'), path: b.path, note: `+${n.add} −${n.del}` }];
  });
  const w = Math.max(...rows.map((r) => r.path.length)) + 3;
  return rows.map((r) => `  ${r.mark} ${r.path.padEnd(w)}${ui.grey(r.note)}`);
}

const STRUCTURE_LINE = /^\**\s*structure\s*\**\s*:\s*\**\s*/i;
/** The playback as the console's card shows it: the structure once (the block's own, else the summary's "Structure:" line),
 *  then every other summary line, each indented (2-1a's record showed the structure twice and only the first line indented). */
export function playbackLines(ui: Ui, pb: { summary?: string; structure?: string }): string {
  const lines = String(pb.summary ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  const own = (pb.structure ?? '').trim().replace(STRUCTURE_LINE, '');
  const inSummary = lines.find((l) => STRUCTURE_LINE.test(l.replace(/^[-*•]\s*/, '')));
  const structure = own || (inSummary ? inSummary.replace(/^[-*•]\s*/, '').replace(STRUCTURE_LINE, '').replace(/\*+$/, '').trim() : '');
  const rest = lines.filter((l) => !STRUCTURE_LINE.test(l.replace(/^[-*•]\s*/, '')));
  // C18, S2-112 (2-10): on a terminal each line's Markdown is drawn and wrapped on words at its width; plain: as written
  const line = (l: string) => (ui.plain ? `  ${l}\n` : renderMarkdown(ui, l, ui.columns, 2));
  return `${structure ? `  ${ui.grey('Structure')}  ${structure}\n` : ''}${rest.map(line).join('')}`;
}

/** The builder chat's slash commands, as the app's menu shows them while it asks for the next message. */
export const BUILDER_SLASH = (): SlashItem[] => [
  { words: '/attach', rest: '', does: wordText('cliMenu.builder.attach', 'cli'), needsArg: true },
  { words: '/new', rest: '', does: wordText('cliMenu.builder.new', 'cli'), needsArg: false },
  { words: '/exit', rest: '', does: wordText('cliMenu.exit', 'cli'), needsArg: false },
];

/** Text files /attach sends in the builder chat (an agent definition, notes, requirements). */
const ATTACH_TEXT = /\.(?:md|markdown|txt|ya?ml|json|csv|prompt|instructions)$/i;
/** The most /attach sends in one message. */
export const ATTACH_MAX_BYTES = 200_000;
/** P7 (2-1b): `/attach <file> [what to do]` in the builder chat: the file's text, sent as the message. */
function attachedMessage(file: string, ask: string | undefined, cwd: string, ui: Ui, io: Io): string {
  const full = nodePath.resolve(cwd, file);
  const st = statSync(full);
  if (!st.isFile()) throw new Error(`${file} is not a file`);
  if (!ATTACH_TEXT.test(full)) throw new Error(`${nodePath.basename(full)}: the builder reads text files (.md, .txt, .yaml, .json, .csv)`);
  if (st.size > ATTACH_MAX_BYTES) throw new Error(`${nodePath.basename(full)} is ${Math.round(st.size / 1024)} KB; the builder reads up to ${ATTACH_MAX_BYTES / 1000} KB at once`);
  const name = nodePath.basename(full);
  const text = readFileSync(full, 'utf8').replace(/\r\n/g, '\n');
  const n = text.split('\n').length;
  io.out(`  ${ui.ok(`Attached ${name} (${plural(n, 'line')})`)}\n`);
  return `${ask?.trim() || `Build an agent from ${name}.`}\n\n${name}:\n${text}`;
}

/** Step 3B: the console's New conversation keeps the last builder chat on the runtime (.agentkubeapp/chats/<id>.json) before
 *  the next starts; best effort, as the console's (a runtime that cannot keep it starts the next one all the same). */
async function keepBuilderChat(api: AgentKubeApp, id: string, ui: Ui, io: Io): Promise<void> {
  const r = await archiveBuilderSession(api, id).catch(() => null);
  if (r?.path) io.out(`  ${ui.grey(wordText('builder.archived', 'cli', { path: r.path }))}\n`);
}

/** The next list as the CLI prints it: Ready, or what is still to build, one line each. */
function nextLines(ui: Ui, next: NextItem[] | undefined, text?: string): string {
  if (!next) return '';
  if (!next.length) return `  ${ui.ok(text || wordText('buildInChat.ready', 'cli'))}\n`;
  return `  ${ui.needs(wordText('buildInChat.nextHeading', 'cli'))}\n${next.map((i) => `    - ${i.text}\n`).join('')}`;
}

/** Building in your chat: `aka agent new <name> --in-chat` prints the build guide and the session; `aka agent <name> edit
 *  --session <id> --propose <file…>` sends the files (their paths in the repository are their paths here) and prints what
 *  was taken, what was refused and what is still to build; --yes then applies them (nothing is written while something is
 *  still to build). The same routes and fields as the MCP door's new_agent, builder_message and apply_build_proposal. */
async function buildInChat(api: AgentKubeApp, name: string, description: string, flags: Flags, ui: Ui, io: Io, cmd: 'build' | 'build agent'): Promise<number> {
  const usage = `Usage: ${command(cmd)!.usage}`;
  if (!flags.session) {
    // as the MCP door's new_agent: a new agent's name must be free
    if (cmd === 'build agent' && (await api.agents()).some((a) => a.name === name)) throw new UsageError(`An agent called "${name}" exists already. Change it: aka agent ${name} edit --in-chat`);
    const made = await api.createBuilderSession(name, { caller: AI_APP_CALLER });
    let next = made.next; let text = made.text;
    if (description) await api.builderSend(made.id, description, (ev) => {
      const b = ev.type === 'block' ? ev.block as { type?: string; items?: NextItem[]; text?: string } : null;
      if (b?.type === 'next') { next = b.items; text = b.text; }
    });
    if (flags.json) { io.out(jsonText({ id: made.id, guide: made.guide ?? '', next: next ?? [] }, io)); return 0; }
    io.out(`${made.guide ?? ''}\n\n${ui.white(wordText('buildInChat.session', 'cli', { id: made.id }))}\n${nextLines(ui, next, text)}`);
    io.out(`  ${ui.grey(`Send files: aka agent ${name} edit --session ${made.id} --propose <file…>`)}\n`);
    return 0;
  }
  const session = flags.session;
  const cwd = io.cwd ?? process.cwd();
  const paths = flags.propose ? [flags.propose, ...description.split(/\s+/)].flatMap((x) => x.split(',')).map((x) => x.trim()).filter(Boolean) : [];
  const text = flags.propose ? '' : description;
  if (!paths.length && !text && !flags.yes) throw new UsageError(usage);
  const files = paths.map((p) => {
    const rel = nodePath.relative(cwd, nodePath.resolve(cwd, p)).split(nodePath.sep).join('/');
    if (!rel || rel.startsWith('..') || nodePath.isAbsolute(rel)) throw new UsageError(`${p}: ${wordText('buildInChat.problem.notRelative', 'cli')}`);
    return { path: rel, content: readFileSync(nodePath.resolve(cwd, p), 'utf8').replace(/\r\n/g, '\n') };
  });
  const out: { taken: string[]; refused: string[]; notes?: string[]; next?: NextItem[]; text?: string; applied?: unknown } = { taken: [], refused: [] };
  if (files.length || text) {
    await api.builderSend(session, text, (ev) => {
      if (ev.type === 'error' && typeof ev.message === 'string') out.refused.push(ev.message);
      if (ev.type !== 'block' || !ev.block || typeof ev.block !== 'object') return;
      const b = ev.block as { type?: string; path?: string; text?: string; tone?: string; items?: NextItem[] };
      if ((b.type === 'source' || b.type === 'diff') && b.path) out.taken.push(b.path);
      else if (b.type === 'notice' && b.tone === 'warn' && b.text) out.refused.push(b.text);
      else if (b.type === 'notice' && b.tone === 'note' && b.text) (out.notes ??= []).push(b.text);
      else if (b.type === 'next') { out.next = b.items ?? []; out.text = b.text; }
    }, undefined, files.length ? { files } : {});
  }
  if (flags.yes) {
    const s = await api.builderSession(session);
    const blocks = (s.pending ?? []).map((p): BuilderBlock => (p.type === 'diff' ? { type: 'diff', path: p.path, diff: p.diff, applies: true } : { type: 'source', path: p.path, content: p.content }));
    if (blocks.length) {
      const r = await api.applyProposals(session, blocks);
      out.applied = r;
      if (r.next) { out.next = r.next; out.text = r.text; }
    }
  }
  if (flags.json) { io.out(jsonText(out, io)); return 0; }
  if (out.taken.length) io.out(`  ${ui.ok(wordText('buildInChat.taken', 'cli', { paths: out.taken.join(', ') }))}\n`);
  for (const r of out.refused) io.out(`  ${ui.fail(r)}\n`);
  for (const n of out.notes ?? []) io.out(`  ${n}\n`);
  const applied = out.applied as { created?: string[]; applied?: string[]; next?: NextItem[]; notices?: Array<{ text: string; tone?: string }> } | undefined;
  if (applied?.next?.length) for (const n of applied.notices ?? []) io.out(`  ${ui.fail(n.text)}\n`);
  if (applied?.created?.length) io.out(`  ${ui.ok(`Created ${applied.created.join(', ')}`)}\n`);
  if (applied?.applied?.length) io.out(`  ${ui.ok(`Applied ${applied.applied.join(', ')}`)}\n`);
  if (!applied?.next?.length) for (const n of applied?.notices ?? []) {
    if (/ is also used by /.test(n.text)) io.out(`  ${ui.needs(n.text)}\n`);
    else if (n.tone === 'ok') io.out(`  ${ui.grey(n.text)}\n`);
  }
  io.out(nextLines(ui, out.next, out.text));
  return out.refused.length ? 1 : 0;
}

async function build(sdk: () => AgentKubeApp, nameArg: string | undefined, description: string, flags: Flags, ui: Ui, io: Io, needSignIn: () => void, cmd: 'build' | 'build agent' = 'build'): Promise<number> {
  needSignIn();
  const name = (nameArg ?? (await io.ask(`  ${ui.needs('Agent name:')} `)) ?? '').trim();
  if (!name) throw new UsageError(`Usage: ${command(cmd)!.usage}`);
  // one grammar: `aka agent <name> <verb>` must never read a name as a verb, so those words can't name an agent
  if (RESERVED_AGENT_NAMES.has(name.toLowerCase())) throw new UsageError(`"${name}" can't be an agent's name: it is a word of the commands (${[...RESERVED_AGENT_NAMES].join(', ')}).`);
  const api = sdk();
  // Building in your chat: `--in-chat` starts a conversation an AI app (or a script) builds with its own model; `--session
  // <id>` sends it files (`--propose`) and, with --yes, applies them. AgentKube.app's builder is not used, so its agents
  // need not be installed.
  if (flags['in-chat'] || flags.session) return buildInChat(api, name, description, flags, ui, io, cmd);
  // §22: a runtime without its builder agents can't build; say so and exit 1, before a builder session starts.
  const health = await api.health().catch(() => undefined);
  if (health?.builder === false) {
    io.err(`${ui.fail(health.builderSource?.error || wordText('builder.notInstalled', 'cli'))}\n`);
    return 1;
  }
  // An existing agent opens the builder on it (change); a new name opens a new-agent builder, as the console's New agent
  // does, and the first message names the agent.
  const exists = (await api.agents()).some((a) => a.name === name);
  // 2-1b (C10): the builder conversation of this agent is remembered (as the console keeps it per organization and agent),
  // so `aka agent new X` again continues it, with any proposal not applied yet offered again.
  const dir = configDir(io.env);
  const cfg = readConfig(dir);
  const memo = builderSessionKey(cfg.org, flags.project ?? cfg.project, name);
  let resumed: BuilderSessionInfo | null = null;
  const savedId = cfg.builderSessions?.[memo];
  // step 3B: `--new`, the console's New conversation: the kept chat is archived on the runtime (best effort, as the
  // console's), then a new one starts
  if (savedId && flags.new) await keepBuilderChat(api, savedId, ui, io);
  else if (savedId) resumed = await api.builderSession(savedId).catch(() => null);
  const id = resumed ? resumed.id : (await api.createBuilderSession(exists ? name : undefined, { surface: 'cli' })).id;
  if (!resumed || savedId !== id) updateConfig({ builderSessions: { ...(cfg.builderSessions ?? {}), [memo]: id } }, dir);
  // A conversation that has spoken before is no longer "new": the agent's name was given in its first message.
  const continuing = !!resumed && resumed.transcript.length > 0;
  io.out(`${ui.blue(`${SYM.brand} Builder`)}  ${exists ? 'Changing' : 'Creating'} ${ui.white(name)}  ${ui.grey(`· ${continuing ? 'continuing your conversation · /new starts over · ' : ''}paste or /attach a file · empty line or Ctrl-D ends`)}\n\n`);
  if (!exists && !continuing && description) description = `Create a new agent named ${name}. ${description}`;
  // the builder chat's own slash commands, for the app's menu
  io.setCommands?.(BUILDER_SLASH());
  const failed = { errors: 0 };
  /** The options of the builder's last question: a bare number answers with that option (§8.2). */
  let options: string[] = [];
  /** 2-1b (C1/P4): the last playback's guardrails, as the console's ticks: required ones on, suggestions picked by number. */
  let rails: Array<{ text: string; required: boolean }> = [];
  const suggestions = () => rails.filter((g) => !g.required);
  /** The next builder message; a bare y/n here has nothing to approve, so it isn't sent. */
  const askMessage = async (): Promise<string | null> => {
    for (;;) {
      const l = await io.ask(you(ui));
      if (l === null) return null;
      // P7: a pasted text (an agent definition) is one message, its empty lines included; """ … """ does the same when
      // typed or piped; /attach <file> sends a text file's content.
      let text = l;
      if (l.trim() === '"""') {
        const lines: string[] = [];
        for (;;) { const m = await io.ask(''); if (m === null || m.trim() === '"""') break; lines.push(m); }
        text = lines.join('\n');
      } else {
        const more = (await io.drain?.()) ?? [];
        if (more.length) text = [l, ...more].join('\n');
      }
      if (text.includes('\n')) { io.out(`  ${ui.grey(`(${text.split('\n').length} lines pasted)`)}\n`); return text; }
      if (!text.trim()) return text;
      const attach = /^\/attach\s+(\S+)(?:\s+([\s\S]+))?$/.exec(text.trim());
      if (attach) {
        try { return attachedMessage(attach[1], attach[2], io.cwd ?? process.cwd(), ui, io); } catch (e) { io.err(`  ${ui.fail((e as Error).message)}\n`); continue; }
      }
      if (/^\/new\s*$/.test(text.trim())) return '/new';
      // /exit leaves, as an empty line does (the menu offers it)
      if (/^\/exit\s*$/.test(text.trim())) return null;
      if (/^\/attach\b/.test(text.trim())) { io.err(`  ${ui.fail('Usage: /attach <file> [what to do with it]')}\n`); continue; }
      // the playback's guardrails: "go ahead 1 3" (or y 1 3, or just 1 3) keeps those suggestions, as ticking them
      if (rails.length) {
        const pick = /^(?:(?:y(?:es)?|go ahead|ok(?:ay)?|confirm(?:ed)?|looks good)\b[\s,.:]*)?((?:\d[\d\s,]*)?)$/i.exec(text.trim());
        if (pick && (pick[1].trim() || !yesOrNo(text) || /^y(es)?$/i.test(text.trim()))) {
          const nums = (pick[1].match(/\d+/g) ?? []).map(Number);
          const sug = suggestions();
          const bad = nums.filter((n) => n < 1 || n > sug.length);
          if (bad.length) { io.err(`  ${ui.fail(`No guardrail ${bad.join(', ')}: pick from 1 to ${sug.length}.`)}\n`); continue; }
          const ticked = [...rails.filter((g) => g.required).map((g) => g.text), ...nums.map((n) => sug[n - 1].text)];
          rails = [];
          // the console's "Go ahead" (Playback.tsx goAheadText)
          return ticked.length ? `Go ahead. Guardrails: ${[...new Set(ticked)].join('; ')}` : 'go ahead';
        }
      }
      if (!yesOrNo(text)) {
        const n = Number(text.trim());
        return Number.isInteger(n) && n >= 1 && n <= options.length ? options[n - 1] : text;
      }
      io.out(`  ${ui.grey('Nothing to approve.')}\n`);
    }
  };
  const builderSays = `${ui.white(`Builder ${SYM.prompt}`)} `;
  const optionRow = (opts: string[]) => `  ${opts.map((x, i) => `${ui.blue(String(i + 1))} ${x}`).join('   ')}`;
  /** Follow-ups sent without the person typing (the console's automatic mode allows 5 rounds). */
  let autoRounds = 0;
  /** The cap: the server's (its answer to applying proposals), else 5. */
  let maxRounds = MAX_AUTO_ROUNDS;
  /** Apply the proposals, as Apply all; the next message (the builder's follow-up), or null. */
  const offer = async (blocks: BuilderBlock[], messageOf: Map<BuilderBlock, { text: string }>, spoke: boolean, title?: string): Promise<string | null> => {
    const changes = blocks.some((b) => b.type === 'diff');
    io.out(`${spoke ? '\n' : ''}${builderSays}${title ?? (changes ? 'Proposed changes:' : 'Proposed files:')}\n${proposedRows(ui, blocks).join('\n')}\n\n`);
    let apply = !!flags.yes;
    if (!apply) {
      let prompt = `  ${ui.needs('Apply all? (y/n · d to see the changes)')} `;
      for (;;) {
        const a = await io.ask(prompt);
        if (a !== null && /^d$/i.test(a.trim())) { io.out(showChanges(ui, blocks)); prompt = `  ${ui.needs('Apply all? (y/n)')} `; continue; }
        // C10: leaving here (Ctrl-D, the end of input) is not a "no": nothing is dismissed, and the next aka agent new of this
        // agent offers it again
        if (a === null) { io.out(`\n  ${ui.grey(`Not applied yet: ${form.newAgent(name)} offers it again.`)}\n`); return null; }
        apply = yes(a);
        break;
      }
    }
    if (!apply) {
      for (const b of blocks) if (b.type !== 'proposal') await api.builderReject(id, { blockType: b.type, path: b.path });
      io.out(`  ${ui.grey('Not applied.')}\n`);
      return null;
    }
    // Capability 10: the server applies them (the Proposals interface, the console's rules) and words the follow-ups.
    const r = await api.applyProposals(id, blocks.map((x) => (x.type === 'diff' ? { ...x, text: messageOf.get(x)?.text ?? '' } : x)));
    maxRounds = r.maxAutoRounds || MAX_AUTO_ROUNDS;
    let after: string | null = null;
    // the console's words: new files are Created, changes are Applied
    if (r.created.length) io.out(`  ${ui.ok(`Created ${r.created.join(', ')}`)}\n`);
    if (r.applied.length) io.out(`  ${ui.ok(`Applied ${r.applied.join(', ')}`)}\n`);
    // 2-4 (C6): an organization tool or skill other projects use was copied into this project, not changed: the console's note
    for (const n of r.notices ?? []) if (/ is also used by /.test(n.text)) io.out(`  ${ui.needs(n.text)}\n`);
    // where the files were saved, when a project has its own repository
    for (const n of r.notices ?? []) if (n.tone === 'ok') io.out(`  ${ui.grey(n.text)}\n`);
    if (r.failed.length) io.out(`  ${ui.fail(`Not applied: ${r.failed.join('; ')}.`)} ${ui.grey('Everything else was applied.')}\n`);
    for (const h of r.held) io.out(`  ${ui.fail(words('build.notCreated', 'cli', { items: h.path }))} ${ui.grey(`· waits for ${h.waitsFor.join(', ')}`)}\n`);
    if (r.skipped.length) {
      for (const s of r.skipped) io.out(`  ${ui.fail(words('build.notCreated', 'cli', { items: s.path }))} ${ui.grey(`· ${s.reason}`)}\n`);
      io.out(`  ${ui.grey('The builder was told and is fixing it…')}\n`);
      after = r.followUp ?? null;
    } else if (r.written.length) after = r.carryOn ?? null;
    // only for an agent this apply created (the console then opens it, or lists it with Open), never for a change
    for (const a of r.agents) io.out(`\n  Try it: ${ui.blue(form.agent(a, 'chat'))}\n`);
    return after;
  };
  // C10: what the last visit proposed and was not applied comes back first.
  if (continuing && resumed?.pending?.length) {
    const blocks = resumed.pending.map((p): BuilderBlock => (p.type === 'diff' ? { type: 'diff', path: p.path, diff: p.diff, applies: true } : { type: 'source', path: p.path, content: p.content }));
    const followUp = await offer(blocks, new Map(), false, 'Still waiting from last time:');
    io.out('\n');
    if (followUp && !description) description = followUp;
  }
  let next: string | null = description || (await askMessage());
  // a pasted definition keeps its first line (its `---`) on a line of its own
  if (!exists && !continuing && next && !description && next !== '/new') next = `Create a new agent named ${name}.${next.includes('\n') ? '\n\n' : ' '}${next}`;
  while (next && next.trim()) {
    // C10: /new starts the builder conversation of this agent over (the console's New conversation)
    if (next.trim() === '/new') {
      await keepBuilderChat(api, id, ui, io);
      const fresh = (await api.createBuilderSession(exists ? name : undefined, { surface: 'cli' })).id;
      updateConfig({ builderSessions: { ...(readConfig(dir).builderSessions ?? {}), [memo]: fresh } }, dir);
      io.out(`  ${ui.grey('A new builder conversation.')}\n\n`);
      return build(sdk, name, '', { ...flags, new: false }, ui, io, () => undefined, cmd);
    }
    const blocks: BuilderBlock[] = [];
    /** Capability 10: the text of the builder message each block came in (a change's commit message is its first line, as in the console). */
    let message = { text: '' }; const messageOf = new Map<BuilderBlock, { text: string }>();
    options = []; rails = [];
    let stopping: Promise<unknown> | null = null;
    const off = io.onInterrupt(() => { stopping ??= api.builderStop(id).catch(() => undefined); });
    const p = printer(ui, io, { failed, prefix: 'Builder' });
    /** True once this turn printed `Builder ›`. */
    let spoke = false;
    const say = (text: string) => { p.end(); io.out(`${spoke ? '\n  ' : builderSays}${text}\n`); spoke = true; };
    try {
      await api.builderSend(id, next, (ev) => {
        if (ev.type === 'message_start') message = { text: '' };
        if (ev.type === 'text') { spoke = true; if (typeof ev.delta === 'string') message.text += ev.delta; }
        p(ev);
        if (ev.type !== 'block' || !ev.block || typeof ev.block !== 'object') return;
        const b = ev.block as { type: string; text?: string; options?: string[]; questions?: Array<{ question: string; options: string[] }> };
        if (b.type === 'source' || b.type === 'diff' || b.type === 'proposal') { blocks.push(ev.block as BuilderBlock); messageOf.set(ev.block as BuilderBlock, message); }
        else if (b.type === 'question') { say(ui.needs(b.text ?? '')); if (b.options?.length) { options = b.options; io.out(`${optionRow(b.options)}\n`); } }
        else if (b.type === 'notice') { say(ui.plain ? b.text ?? '' : renderMarkdown(ui, b.text ?? '', 0).replace(/\n$/, '')); if (b.options?.length) io.out(`${optionRow(b.options)}\n`); }
        else if (b.type === 'ask') {
          const qs = b.questions ?? [];
          for (const q of qs) { say(ui.needs(q.question)); io.out(`${optionRow(q.options)}\n`); }
          if (qs.length === 1) options = qs[0].options;
        } else if (b.type === 'playback') {
          // The builder's summary of what it will build, played back for confirmation before any file is written.
          const pb = ev.block as { summary?: string; structure?: string; guardrails?: Array<{ text: string; required: boolean }> };
          p.end();
          if (!spoke) { io.out(`${builderSays}${words('build.planHeading', 'cli')}\n`); spoke = true; }
          io.out(playbackLines(ui, pb));
          // C1/P4: the console's ticks: required ones always kept; suggestions kept by number with the go-ahead
          rails = (pb.guardrails ?? []).filter((g) => g && typeof g.text === 'string' && g.text.trim());
          const sug = rails.filter((g) => !g.required);
          if (rails.length) {
            io.out(`\n  ${ui.white('Guardrails')}\n${rails.map((g) => (g.required ? `    ${ui.ok(g.text)} ${ui.grey(words('build.guardrailRequired', 'cli'))}` : `    ${ui.blue(String(sug.indexOf(g) + 1))} ${g.text}`)).join('\n')}\n`);
          }
          io.out(`\n  ${ui.needs(sug.length ? 'Reply "go ahead" (add the numbers of the guardrails to keep, e.g. go ahead 1 2), or say what to change.' : 'Reply to confirm, or say what to change.')}\n`);
        }
      });
    } finally { p.end(); off(); await stopping; }
    next = null;
    if (blocks.length) next = await offer(blocks, messageOf, spoke);
    io.out('\n');
    if (next && ++autoRounds > maxRounds) next = null;
    if (!next) { autoRounds = 0; next = await askMessage(); }
  }
  return failed.errors ? 1 : 0;
}

// ---- the `aka` app (§4.1) -------------------------------------------------------------------------------------------

/** What the app's header shows: who is signed in, their workspace, default project, agents and what waits on them. */
export async function appHeaderInfo(io: Pick<Io, 'env' | 'fetch'>): Promise<HeaderInfo> {
  const version = cliVersion();
  const dir = configDir(io.env);
  const cfg = readConfig(dir);
  if (!cfg.token) return { kind: 'signed-out', version };
  const api = cliSdk({ dir, base: resolveBase({ env: io.env, config: cfg }), cfg, fetch: io.fetch });
  const info: HeaderInfo = { kind: 'welcome', version, name: (cfg.email ?? '').split('@')[0] || 'you', workspace: cfg.org ?? '?' };
  const [projects, agents, inbox] = await Promise.allSettled([api.projects(), api.agents(), inboxList(api.client, cfg.email ?? '')]);
  if (projects.status === 'fulfilled') info.project = projects.value.default ?? String(projects.value.projects[0]?.slug ?? '–');
  if (agents.status === 'fulfilled') info.agents = agents.value.length;
  // capability 14: the server's waiting count (to do only), the same number as the console's badge and aka status
  if (inbox.status === 'fulfilled') info.waiting = inbox.value.counts?.waiting ?? inbox.value.items.filter((i) => i.state !== 'done').length;
  return info;
}

/** The app's header lines for a width. */
export function appHeader(ui: Ui, info: HeaderInfo, columns: number): string[] { return header(ui, info, columns); }

/** The status bar (§4.1), with the default model when it is known. */
export function appStatus(io: Pick<Io, 'env'>, model?: string): string {
  const cfg = readConfig(configDir(io.env));
  // S2-111 (2-10): the fixed "Cloud mode" goes, as it went from aka status (capability 29)
  return `${cfg.token ? cfg.org ?? '?' : wordText('account.notSignedIn', 'cli')}${model ? ` · ${model}` : ''} · / for commands`;
}

/** Commands after which the app reads its header again. */
export const refreshesHeader = (words: string[]) => ['signup', 'login', 'logout', 'build', 'new', 'approve', 'changes', 'pick', 'inbox'].includes(words[0]);
