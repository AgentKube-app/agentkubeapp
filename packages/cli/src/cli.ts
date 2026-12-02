// The `agentkubeapp` / `aka` CLI, Cloud mode (open-source-cli.md §5, §5b). Every command calls one operation of the API
// through @agentkubeapp/core and prints what comes back; the API decides everything. How it looks is
// cli-look-and-feel.md; the drawing helpers are in ./ui.
import {
  AgentKubeApp, ApiError, SIGNIN_TIMEOUT_MS, agentTypeOfFile, browserSignIn, channelVendor, clearToken, configDir, healthView, loadKey, loadOrCreateKey, readConfig, resolveBase, unknownChannelText, updateConfig,
  type BuilderBlock, type PendingApproval, type StreamEvent,
} from '@agentkubeapp/core';
import { COMMANDS, HELP_GROUPS, NOT_AVAILABLE, command } from './commands.js';
import { gateway } from './commands/gateway.js';
import { projectSummary } from './commands/projects.js';
import { connectGitHub, projectRepository } from './commands/repository.js';
import { projectRequirementsCommand } from './commands/requirements.js';
import { gatewayOffline, isGatewayOffline, isPlanLimit, planLimit, runAreaCommand } from './commands/index.js';
import { lastChangeText } from './commands/context.js';
import { SYM, cliVersion, header, headerLine, makeUi, padEnd, spinner, visibleWidth, wordWrap, type HeaderInfo, type Ui, type WordWrap } from './ui/index.js';
import { chatScreen } from './chat/chat.js';
import { runJson } from './chat/run-json.js';

/** What the CLI touches outside itself, so tests can drive it. */
export interface Io {
  out: (text: string) => void;
  err: (text: string) => void;
  /** One line from the person; null at end of input. */
  ask: (prompt: string) => Promise<string | null>;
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
  /** Where ./out/ and /attach paths are; default the process's folder. */
  cwd?: string;
}

/** The message for a model that isn't set up (§22); other messages pass through. */
const noModel = (ui: Ui) => `No model is set up for your account yet.\n  Add your key: ${ui.blue('aka connect models')} ${ui.grey('(opens Settings › Models and providers)')}`;
export const NO_MODEL_MESSAGE = noModel(makeUi({ tty: false, env: {} }));
const plainMessage = (ui: Ui, message: string) => (/no provider for model/i.test(message) ? noModel(ui) : isGatewayOffline(message) ? gatewayOffline(ui).replace(/^\S+ /, '') : message);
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
  /** capability 23: `aka env define` / `aka deploy` (the Where card, the folder the deploy files are saved in); capability
   *  24: `aka golive --env` (Widget snippet per environment's chip). */
  target?: string; out?: string; env?: string;
  /** capability 27: `aka gallery` (the category chip) and `aka publish` (the dialog's Title, Category, Sample output; its
   *  Description is `--description`, its Who sees it `--scope`); `aka gallery create` renames (`--tool a=b,…`, `--skill a=b,…`). */
  category?: string; title?: string; sample?: string; tool?: string; skill?: string;
  /** capability 26: `aka monitor` (the organization's view; the By project and By model tables). */
  org?: boolean; 'by-project'?: boolean; 'by-model'?: boolean }
const VALUE_FLAGS = new Set(['base', 'project', 'file', 'filter', 'step', 'type', 'agent', 'role', 'args', 'members', 'branch', 'source', 'channel', 'status', 'search', 'path', 'date', 'environment', 'name', 'channels', 'email', 'hours', 'pick',
  'description', 'kind', 'method', 'url', 'headers', 'body', 'sql', 'connection', 'command', 'inputs', 'notes', 'header', 'id', 'include', 'refresh', 'label', 'scope', 'target', 'out', 'env', 'category', 'title', 'sample', 'tool', 'skill']);
const BOOL_FLAGS = new Set(['example', 'require-approval', 'keep-memory', 'remove-memory', 'yes', 'help', 'plain', 'json', 'demo', 'all', 'org', 'by-project', 'by-model']);

export function parseArgs(argv: string[]): { words: string[]; flags: Flags } {
  const words: string[] = []; const flags: Flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { words.push(...argv.slice(i + 1)); break; }
    if (a === '-y') { flags.yes = true; continue; }
    if (a === '-h') { flags.help = true; continue; }
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a);
    if (!m) { words.push(a); continue; }
    const [, name, inline] = m;
    if (VALUE_FLAGS.has(name)) {
      const v = inline ?? argv[++i];
      if (v === undefined) throw new UsageError(`--${name} needs a value`);
      (flags as Record<string, unknown>)[name] = v;
    } else if (BOOL_FLAGS.has(name)) (flags as Record<string, unknown>)[name] = true;
    else throw new UsageError(`unknown option --${name}`);
  }
  return { words, flags };
}

class UsageError extends Error {}
/** Signed out (§22). */
const signedOut = (ui: Ui) => `You're signed out. Run ${ui.blue('aka login')}`;

/** `aka help` (§4.3): the commands by group. */
export function helpText(ui: Ui): string {
  const groups = HELP_GROUPS.map((g) => ({ title: g.title, labels: g.items.filter(([n]) => command(n)).map(([, l]) => l) })).filter((g) => g.labels.length);
  const w = Math.max(...groups.map((g) => g.title.length)) + 2;
  const notYet = COMMANDS.filter((c) => c.operation === null).map((c) => c.name);
  return [
    `${ui.blue(`${SYM.brand} AgentKubeApp CLI`)}  ${ui.grey('aka <command> · aka help <command> for details')}`,
    '',
    ...groups.map((g) => `${ui.white(g.title)}${' '.repeat(w - g.title.length)}${g.labels.join(' · ')}`),
    '',
    ui.grey(`Marked "${NOT_AVAILABLE}" in the list: ${notYet.join(', ')}.`),
    ui.grey('Options: --base <url> (or AGENTKUBEAPP_BASE), --project <slug>, --yes, --plain'),
  ].join('\n');
}

/** `aka help <command>`: the usage and what it does, for every command that starts with those words. */
function commandHelp(ui: Ui, words: string[]): string | null {
  const q = words.join(' ');
  const found = COMMANDS.filter((c) => c.name === q || c.name.startsWith(`${q} `) || (words[0] === 'connect' && c.name === 'connect'));
  if (!found.length) return null;
  return found.map((c) => `${ui.blue(c.usage)}\n  ${c.does}${c.operation === null ? ` ${ui.grey(`(${NOT_AVAILABLE})`)}` : ''}`).join('\n');
}

/** Runs one command line. Resolves with the exit code. */
export async function main(argv: string[], io0: Io): Promise<number> {
  const io = withEcho(io0);
  if (argv[0] === 'gateway') return gateway(argv.slice(1), io);
  let parsed: ReturnType<typeof parseArgs>;
  const dir = configDir(io.env);
  const cfg = readConfig(dir);
  // `aka config colour off` works as NO_COLOR.
  const ui0 = makeUi({ tty: io.tty === true, env: cfg.colour === 'off' ? { ...io.env, NO_COLOR: '1' } : io.env, plain: argv.includes('--plain') || argv.includes('--json'), columns: io.columns });
  try { parsed = parseArgs(argv); } catch (e) { io.err(`${ui0.fail((e as Error).message)}\n`); return 2; }
  const { words, flags } = parsed;
  const ui = ui0;
  const base = resolveBase({ flag: flags.base, env: io.env, config: cfg });
  const sdk = () => new AgentKubeApp({ base, token: cfg.token, privateKey: loadKey(dir), project: flags.project ?? cfg.project, fetch: io.fetch });
  const needSignIn = () => { if (!cfg.token) throw new UsageError(signedOut(ui)); };
  const notYet = (name: string) => { io.err(`${ui.grey(`aka ${name}: ${NOT_AVAILABLE}`)}\n`); return EXIT_NOT_AVAILABLE; };
  const [w0, w1, ...rest] = words;

  // A command run from the shell on a terminal starts with the one-line header (§1a); help, signup and login have their own.
  if (!ui.plain && !io.inApp && w0 && !flags.help && w0 !== 'help' && w0 !== 'signup' && w0 !== 'login') io.out(`${headerLine(ui, cliVersion(), cfg.token ? cfg.org : undefined)}\n\n`);

  try {
    if (!w0 || w0 === 'help' || flags.help) {
      const asked = w0 === 'help' ? [w1, ...rest].filter(Boolean) : words;
      io.out(`${(asked.length && commandHelp(ui, asked)) || helpText(ui)}\n`);
      return 0;
    }
    const areaCtx = () => ({ words, flags, ui, io, cfg, base, dir, sdk, needSignIn, usage: (m: string) => new UsageError(m) });
    const area = await runAreaCommand(areaCtx());
    if (area !== undefined) return area;
    switch (w0) {
      case 'signup': case 'login': {
        const key = loadOrCreateKey(dir);
        const signup = w0 === 'signup';
        // §3.1 and §3.2: the same header, only the title differs.
        io.out(`${ui.blue(`${SYM.brand} AgentKubeApp`)}  ${signup ? 'Sign up' : 'Sign in'}\n`);
        io.out('  Opening your browser…');
        const minutes = Math.max(1, Math.round((io.signinTimeoutMs ?? SIGNIN_TIMEOUT_MS) / 60_000));
        const onUrl = (u: string) => {
          io.out(`  ${ui.grey(`If it doesn't open: ${u}`)}\n`);
          io.out(`  ${ui.grey(`Finish signing ${signup ? 'up' : 'in'} there. Waiting up to ${minutes} minute${minutes > 1 ? 's' : ''}…`)}\n`);
          if (signup) io.out(`\n  ${ui.needs('Your account is waiting for approval.')}\n  ${ui.amber(`${SYM.needs} Run`)} ${ui.blue('aka login')} ${ui.amber("once it's approved. You'll get an email.")}\n`);
        };
        const g = await browserSignIn({ base, mode: signup ? 'signup' : 'signin', publicKey: key.publicKey, open: io.open, fetch: io.fetch, timeoutMs: io.signinTimeoutMs, onUrl });
        updateConfig({ base, token: g.token, org: g.org, email: g.email, keyPath: key.keyPath }, dir);
        io.out(`${signup ? '\n' : ''}  ${ui.ok(`Signed in as ${ui.white(g.email)} ${ui.grey(`(${g.org})`)}`)}\n`);
        if (signup) io.out(`\n  Next: ${ui.blue('aka connect models')} to add your model key, then ${ui.blue('aka build <name>')}\n`);
        return 0;
      }
      case 'logout': {
        if (!cfg.token) { io.out('  Not signed in.\n'); return 0; }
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
        if (flags.json) { io.out(`${JSON.stringify(list)}\n`); return 0; }
        if (!list.length) io.out(`  No agents yet. Build one: ${ui.blue('aka build <agentname>')}\n`);
        io.out(agentRows(ui, list).map((l) => `${l}\n`).join(''));
        return 0;
      }
      case 'new': {
        if (w1 !== 'project') throw new UsageError('Usage: aka new project <name>');
        const name = rest.join(' ').trim();
        if (!name) throw new UsageError(`Usage: ${command('new project')!.usage}`);
        // the console shows "Require human approval" for a Workflow only; the CLI refuses it elsewhere instead of dropping it
        if (flags['require-approval'] && (flags.type ?? 'steps') !== 'workflow') throw new UsageError('--require-approval needs --type workflow (human approval is a Workflow option)');
        needSignIn();
        let agent = flags.agent?.trim();
        if (!agent) {
          // Piped: one line from stdin; empty or closed stdin gets the usage line.
          agent = ((await io.ask(`  ${ui.needs('First agent name:')} `)) ?? '').trim();
          if (!agent) throw new UsageError(`Usage: ${command('new project')!.usage}${io.interactive === false ? " (the first agent's name: --agent <name>)" : ''}`);
        }
        // Capability 5: the console's New project form ("Require human approval": --require-approval; the server keeps it for
        // a Workflow only), then the new project becomes the current one, as the console opens it.
        const r = await sdk().createProject({ name, type: flags.type ?? 'steps', agent, start: flags.example ? 'example' : 'empty', ...(flags['require-approval'] ? { requireApproval: true } : {}) });
        const slug = String(r.project.slug ?? name);
        io.out(`  ${ui.ok(`Created project ${ui.white(slug)}`)}\n${(r.files ?? []).map((f) => `    ${ui.grey(f)}\n`).join('')}`);
        updateConfig({ project: slug }, dir);
        io.out(`  ${ui.ok(`Project: ${ui.white(slug)} for every command (--project overrides it)`)}\n`);
        io.out(`\n  Next: ${ui.blue(`aka build ${agent} "What it should do"`)}\n`);
        return 0;
      }
      case 'project': {
        if (!w1) throw new UsageError(`Usage: ${command('project')!.usage}`);
        // capability 7: the project's requirements (the console's Requirements); approve stays "not available yet", as before
        if (rest[0] === 'requirements') return await projectRequirementsCommand(areaCtx(), w1, rest.slice(1), () => notYet('project requirements'));
        if (rest[0] === 'team') return notYet('project team');
        // capability 6: the project's repository (the console's Project › Project repository)
        if (rest[0] === 'repo' || rest[0] === 'connect' || rest[0] === 'disconnect') return await projectRepository(areaCtx(), w1, rest[0], rest.slice(1));
        if (rest.length) throw new UsageError(`Usage: ${command('project')!.usage}`);
        needSignIn();
        const { project } = await sdk().project(w1);
        // Capability 5: a readable summary like the other show commands; --json the raw object
        io.out(flags.json ? `${JSON.stringify(project)}\n` : projectSummary(ui, project));
        return 0;
      }
      // capability 10: `aka build agent <name>` is the same command (the alias names what is built)
      case 'build': return w1 === 'agent'
        ? await build(sdk, rest[0], rest.slice(1).join(' ').trim(), flags, ui, io, needSignIn, 'build agent')
        : await build(sdk, w1, rest.join(' ').trim(), flags, ui, io, needSignIn);
      // capability 23: `aka env` and `aka deploy` are commands/release.ts (runAreaCommand above); promote and rollback stay
      // "not available yet" (a real deploy, promote or rollback is a separate product decision)
      case 'test': case 'promote': case 'rollback': case 'notify': case 'audit': return notYet(w0);
      // capability 14: inbox, pick, approve and changes are commands/inbox.ts (runAreaCommand above)
      // capability 19: schedule (one schedule's Pause / Resume) is commands/schedules.ts (runAreaCommand above)
      case 'connect': {
        if (!w1) throw new UsageError(`Usage: ${command('connect')!.usage}`);
        // capability 6: GitHub is linked for the organization on the console's Repository page (not Channels)
        if (w1 === 'github' && !rest.length) return await connectGitHub(areaCtx());
        if (w1 === 'models' && !rest.length) {
          const modelsUrl = `${base}/settings/models-and-providers`;
          io.out(`Opening ${modelsUrl} to add your model key. Keys are entered there, never in the terminal.\n`);
          try { await io.open(modelsUrl); } catch { /* printed above */ }
          return 0;
        }
        // capability 24: only a channel Settings › Channels offers (its cards and its Pick a channel list); another word is
        // refused with that list, before anything opens
        if (!channelVendor(w1)) throw new UsageError(unknownChannelText(w1));
        const url = `${base}/settings/channels`;
        io.out(`Opening ${url} to connect ${w1}. Secrets are entered there, never in the terminal.\n`);
        try { await io.open(url); } catch { /* printed above */ }
        return 0;
      }
    }
    // aka <agent> chat | run "message"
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
    if (e instanceof ApiError) {
      io.err(`${ui.fail(e.status === 401 ? signedOut(ui) : `Error ${e.status}: ${plainMessage(ui, e.message)}`)}\n`);
      return 1;
    }
    io.err(`${ui.fail(plainMessage(ui, (e as Error).message))}\n`);
    return 1;
  }
}

/** When stdin isn't a terminal, each line read is printed after its prompt, so a scripted transcript shows what was asked. */
function withEcho(io: Io): Io {
  if (io.interactive !== false) return io;
  return { ...io, ask: async (prompt) => { const l = await io.ask(prompt); if (l !== null) io.out(`${l}\n`); return l; } };
}

/** `aka agents` (§7.1): name, then type · project · last change · description. The last change is the console's Committed
 *  line after the file (who · vN · when; capability 8), from the server's `lastChange`. */
function agentRows(ui: Ui, list: Array<Record<string, unknown>>): string[] {
  const s = (v: unknown) => (v === undefined || v === null ? '' : String(v));
  const changed = (a: Record<string, unknown>) => lastChangeText(a.lastChange as { by?: string; version?: string; at?: string } | undefined);
  const wName = Math.max(0, ...list.map((a) => s(a.name).length));
  const wType = Math.max(0, ...list.map((a) => s(a.type).length));
  const wProj = Math.max(0, ...list.map((a) => s(a.project).length));
  const wChange = Math.max(0, ...list.map((a) => changed(a).length));
  return list.map((a) => {
    const meta = [a.type !== undefined ? s(a.type).padEnd(wType) : '', wProj ? s(a.project).padEnd(wProj) : '', wChange ? changed(a).padEnd(wChange) : ''].filter((x) => x !== '');
    const desc = s(a.description);
    const grey = meta.length ? `${meta.join(' · ')}${desc ? ' ·' : ''}` : '';
    return `  ${padEnd(ui.white(s(a.name)), wName + 3)}${grey ? `${ui.grey(grey)}${desc ? ' ' : ''}` : ''}${desc}`.trimEnd();
  });
}

async function status(api: AgentKubeApp, cfg: ReturnType<typeof readConfig>, ui: Ui, io: Io, needSignIn: () => void, asJson = false): Promise<number> {
  needSignIn();
  // --json: the server's health view as it answers it (GET /api/health?view=1), as the other commands' --json
  if (asJson) { io.out(`${JSON.stringify(await healthView(api.client))}\n`); return 0; }
  // capability 29: the fixed "Cloud mode" goes; the console's connection line (sidebar), Update and Licence rows (Settings ›
  // Engine and gateway) come from the server's one rule (GET /api/health?view=1)
  io.out(`${ui.white(cfg.email ?? '?')} ${ui.grey(`· ${cfg.org ?? '?'}`)}\n\n`);
  const row = (label: string, value: string) => io.out(`  ${ui.grey(label.padEnd(15))}${value}\n`);
  const line = async (label: string, f: () => Promise<string>) => { try { row(label, await f()); } catch (e) { row(label, ui.red((e as Error).message)); } };
  try {
    const h = await healthView(api.client);
    row('Connection', h.connection.ok ? ui.green(`● ${h.connection.label}`) : ui.amber(`● ${h.connection.label}`));
    row('Version', h.update);
    row('Licence', h.licence);
  } catch (e) { row('Connection', ui.red(`● ${(e as Error).message}`)); }
  await line('Projects', async () => (await api.projects()).projects.map((p) => String(p.slug ?? p.name)).join(', ') || ui.grey('none'));
  await line('Agents', async () => (await api.agents()).map((a) => String(a.name)).join(', ') || ui.grey('none'));
  try { row('Environments', (await api.environments()).environments.map((e) => e.name).join(', ') || ui.grey('none')); } catch { row('Environments', ui.grey(NOT_AVAILABLE)); }
  await line('Waiting on you', async () => {
    // capability 14: the server's waiting count (to do only, the console's badge); an older server: as before
    const l = await api.inbox(cfg.email ?? '');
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
      const extra = i.packages?.length ? `${args ? ' ' : ''}(installs ${i.packages.join(', ')})` : '';
      return args || extra ? ui.needs(`  ${args}${extra}`) : '';
    }).filter(Boolean),
  ];
  return `\n${lines.join('\n')}\n`;
}
export const approvalPrompt = (ui: Ui) => `${ui.needs('Approve? (y/n)')} `;

/** Prints a turn's stream (§9.1, §9.5): the reply after `name ›`, tool runs, errors, files. `failed.errors` counts the errors. */
export function printer(ui: Ui, io: Io, o: { failed?: { errors: number }; prefix?: string; tools?: boolean; missing?: { agent?: string }; memory?: { agent: string } } = {}) {
  const failed = o.failed ?? { errors: 0 };
  let inText = false;
  let wait: { stop: () => void } | null = spinner(ui, io.out);
  const settle = () => { wait?.stop(); wait = null; };
  /** On a terminal the reply wraps on word boundaries at its width; piped, it passes through. */
  const width = io.tty && io.columns ? io.columns : 0;
  let wrap: WordWrap = wordWrap(0);
  const endText = () => { if (inText) { io.out(`${wrap.flush()}\n`); inText = false; } };
  const fn = (ev: StreamEvent) => {
    if (ev.type === 'text' && typeof ev.delta === 'string') {
      settle();
      if (!inText) {
        const prefix = o.prefix ? `${ui.white(`${o.prefix} ${SYM.prompt}`)} ` : '';
        if (prefix) io.out(prefix);
        wrap = wordWrap(width, visibleWidth(prefix));
        inText = true;
      }
      const text = wrap.push(ev.delta);
      if (text) io.out(text);
    } else if (ev.type === 'error' && typeof ev.message === 'string') {
      settle(); failed.errors++;
      const nf = /^agent "(.+)" not found$/.exec(ev.message);
      if (nf && o.missing) { o.missing.agent = nf[1]; return; }
      endText(); io.err(`${ui.fail(plainMessage(ui, ev.message))}\n`);
    } else if (ev.type === 'files' && Array.isArray(ev.files)) {
      settle(); endText();
      io.out(`${ui.grey(`  ${SYM.result} files`)} ${(ev.files as Array<{ name: string }>).map((f) => f.name).join(', ')}\n`);
    } else if (ev.type === 'action' && typeof ev.skill === 'string' && o.tools) {
      settle(); endText();
      const err = typeof ev.error === 'string' ? ev.error : '';
      io.out(`${ui.grey(`  ${SYM.tool} ${ev.skill}`)} ${err ? `${ui.red(`${SYM.fail} failed`)} ${ui.grey(err)}` : ui.green(SYM.ok)}\n`);
    } else if (ev.type === 'memory_proposed' && o.memory && typeof ev.id === 'string' && typeof ev.text === 'string') {
      // capability 17 (M3): the console's proposal card ("Wants to remember: …" with Accept / Dismiss) as a line with the
      // two commands; the chat goes on (nothing waits for an answer)
      settle(); endText();
      const a = o.memory.agent;
      io.out(`${ui.grey(`  ${SYM.result}`)} Wants to remember: ${ui.white(ev.text)}\n${ui.grey(`    aka ${a} memory accept ${ev.id} · aka ${a} memory dismiss ${ev.id}`)}\n`);
    } else if (ev.type === 'stopped') { settle(); endText(); io.out(`${ui.grey('[stopped]')}\n`); }
    else if (ev.type === 'approval_needed' || ev.type === 'done') { settle(); endText(); }
  };
  return Object.assign(fn, { end: () => { settle(); endText(); } });
}

/** §22: `No agent called "x". Did you mean y?  (aka agents)`. */
export async function noSuchAgent(api: AgentKubeApp, ui: Ui, io: Io, name: string): Promise<void> {
  let near: string | undefined;
  try { near = closest(name, (await api.agents()).map((a) => String(a.name))); } catch { /* the line without a suggestion */ }
  io.err(`${ui.fail(`No agent called "${name}".${near ? ` Did you mean ${ui.white(near)}?` : ''}`)}  ${ui.grey('(aka agents)')}\n`);
}
function closest(word: string, names: string[]): string | undefined {
  const d = (a: string, b: string) => {
    const m = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[]);
    for (let j = 1; j <= b.length; j++) m[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return m[a.length][b.length];
  };
  const best = names.map((n) => ({ n, d: d(word, n) })).sort((x, y) => x.d - y.d)[0];
  return best && best.d <= Math.max(2, Math.floor(word.length / 3)) ? best.n : undefined;
}

async function runOnce(api: AgentKubeApp, agent: string, message: string, flags: Flags, ui: Ui, io: Io): Promise<number> {
  const missing: { agent?: string } = {};
  let p = printer(ui, io, { tools: !ui.plain, missing, memory: { agent } });
  const r = await api.run(agent, message, {
    onEvent: (ev) => p(ev),
    onApproval: async (a) => {
      p.end(); io.out(describeApproval(ui, agent, a));
      const ok = flags.yes ? true : yes(await io.ask(approvalPrompt(ui)));
      p = printer(ui, io, { tools: !ui.plain, missing, memory: { agent } });
      return ok;
    },
  });
  p.end();
  if (missing.agent) await noSuchAgent(api, ui, io, missing.agent);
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

async function build(sdk: () => AgentKubeApp, nameArg: string | undefined, description: string, flags: Flags, ui: Ui, io: Io, needSignIn: () => void, cmd: 'build' | 'build agent' = 'build'): Promise<number> {
  needSignIn();
  const name = (nameArg ?? (await io.ask(`  ${ui.needs('Agent name:')} `)) ?? '').trim();
  if (!name) throw new UsageError(`Usage: ${command(cmd)!.usage}`);
  const api = sdk();
  // §22: a runtime without its builder agents can't build; say so and exit 1, before a builder session starts.
  const health = await api.health().catch(() => undefined);
  if (health?.builder === false) {
    io.err(`${ui.fail(health.builderSource?.error || 'Our builder agents are not installed.')}\n`);
    return 1;
  }
  // An existing agent opens the builder on it (change); a new name opens a new-agent builder, as the console's New agent
  // does, and the first message names the agent.
  const exists = (await api.agents()).some((a) => a.name === name);
  const { id } = await api.createBuilderSession(exists ? name : undefined);
  io.out(`${ui.blue(`${SYM.brand} Builder`)}  ${exists ? 'Changing' : 'Creating'} ${ui.white(name)}  ${ui.grey('· empty line or Ctrl-D ends')}\n\n`);
  if (!exists && description) description = `Create a new agent named ${name}. ${description}`;
  const failed = { errors: 0 };
  /** The options of the builder's last question: a bare number answers with that option (§8.2). */
  let options: string[] = [];
  /** The next builder message; a bare y/n here has nothing to approve, so it isn't sent. */
  const askMessage = async (): Promise<string | null> => {
    for (;;) {
      const l = await io.ask(you(ui));
      if (l === null || !yesOrNo(l)) {
        const n = l === null ? NaN : Number(l.trim());
        return Number.isInteger(n) && n >= 1 && n <= options.length ? options[n - 1] : l;
      }
      io.out(`  ${ui.grey('Nothing to approve.')}\n`);
    }
  };
  const builderSays = `${ui.white(`Builder ${SYM.prompt}`)} `;
  const optionRow = (opts: string[]) => `  ${opts.map((x, i) => `${ui.blue(String(i + 1))} ${x}`).join('   ')}`;
  let next: string | null = description || (await askMessage());
  if (!exists && next && !description) next = `Create a new agent named ${name}. ${next}`;
  /** Follow-ups sent without the person typing (the console's automatic mode allows 5 rounds). */
  let autoRounds = 0;
  /** The cap: the server's (its answer to applying proposals), else 5. */
  let maxRounds = MAX_AUTO_ROUNDS;
  while (next && next.trim()) {
    const blocks: BuilderBlock[] = [];
    /** Capability 10: the text of the builder message each block came in (a change's commit message is its first line, as in the console). */
    let message = { text: '' }; const messageOf = new Map<BuilderBlock, { text: string }>();
    options = [];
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
        else if (b.type === 'notice') { say(b.text ?? ''); if (b.options?.length) io.out(`${optionRow(b.options)}\n`); }
        else if (b.type === 'ask') {
          const qs = b.questions ?? [];
          for (const q of qs) { say(ui.needs(q.question)); io.out(`${optionRow(q.options)}\n`); }
          if (qs.length === 1) options = qs[0].options;
        } else if (b.type === 'playback') {
          // The builder's summary of what it will build, played back for confirmation before any file is written.
          const pb = ev.block as { summary?: string; structure?: string; guardrails?: Array<{ text: string; required: boolean }> };
          p.end();
          if (!spoke) { io.out(`${builderSays}Here's what I'll build:\n`); spoke = true; }
          if (pb.structure) io.out(`  ${ui.grey('Structure')}  ${pb.structure}\n`);
          if (pb.summary) io.out(`  ${pb.summary}\n`);
          if (pb.guardrails?.length) io.out(`\n  ${ui.white('Suggested guardrails')}\n${pb.guardrails.map((g) => `    ${ui.ok(g.text)}${g.required ? ` ${ui.grey('(required)')}` : ''}`).join('\n')}\n`);
          io.out(`\n  ${ui.needs('Reply to confirm, or say what to change.')}\n`);
        }
      });
    } finally { p.end(); off(); await stopping; }
    next = null;
    if (blocks.length) {
      const changes = blocks.some((b) => b.type === 'diff');
      io.out(`${spoke ? '\n' : ''}${builderSays}${changes ? 'Proposed changes:' : 'Proposed files:'}\n${proposedRows(ui, blocks).join('\n')}\n\n`);
      let apply = !!flags.yes;
      if (!apply) {
        let prompt = `  ${ui.needs('Apply all? (y/n · d to see the changes)')} `;
        for (;;) {
          const a = await io.ask(prompt);
          if (a !== null && /^d$/i.test(a.trim())) { io.out(showChanges(ui, blocks)); prompt = `  ${ui.needs('Apply all? (y/n)')} `; continue; }
          apply = yes(a);
          break;
        }
      }
      if (apply) {
        // Capability 10: the server applies them (the Proposals interface, the console's rules) and words the follow-ups.
        const r = await api.applyProposals(id, blocks.map((x) => (x.type === 'diff' ? { ...x, text: messageOf.get(x)?.text ?? '' } : x)));
        maxRounds = r.maxAutoRounds || MAX_AUTO_ROUNDS;
        // the console's words: new files are Created, changes are Applied
        if (r.created.length) io.out(`  ${ui.ok(`Created ${r.created.join(', ')}`)}\n`);
        if (r.applied.length) io.out(`  ${ui.ok(`Applied ${r.applied.join(', ')}`)}\n`);
        if (r.failed.length) io.out(`  ${ui.fail(`Not applied: ${r.failed.join('; ')}.`)} ${ui.grey('Everything else was applied.')}\n`);
        for (const h of r.held) io.out(`  ${ui.fail(`Not created: ${h.path}`)} ${ui.grey(`· waits for ${h.waitsFor.join(', ')}`)}\n`);
        if (r.skipped.length) {
          for (const s of r.skipped) io.out(`  ${ui.fail(`Not created: ${s.path}`)} ${ui.grey(`· ${s.reason}`)}\n`);
          io.out(`  ${ui.grey('The builder was told and is fixing it…')}\n`);
          next = r.followUp ?? null;
        } else if (r.written.length) next = r.carryOn ?? null;
        // only for an agent this apply created (the console then opens it, or lists it with Open), never for a change
        for (const a of r.agents) io.out(`\n  Try it: ${ui.blue(`aka ${a} chat`)}\n`);
      } else {
        for (const b of blocks) if (b.type !== 'proposal') await api.builderReject(id, { blockType: b.type, path: b.path });
        io.out(`  ${ui.grey('Not applied.')}\n`);
      }
    }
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
  const api = new AgentKubeApp({ base: resolveBase({ env: io.env, config: cfg }), token: cfg.token, privateKey: loadKey(dir), fetch: io.fetch });
  const info: HeaderInfo = { kind: 'welcome', version, name: (cfg.email ?? '').split('@')[0] || 'you', workspace: cfg.org ?? '?' };
  const [projects, agents, inbox] = await Promise.allSettled([api.projects(), api.agents(), api.inbox(cfg.email ?? '')]);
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
  return `Cloud mode · ${cfg.token ? cfg.org ?? '?' : 'not signed in'}${model ? ` · ${model}` : ''} · /help`;
}

/** Commands after which the app reads its header again. */
export const refreshesHeader = (words: string[]) => ['signup', 'login', 'logout', 'build', 'new', 'approve', 'changes', 'pick', 'inbox'].includes(words[0]);
