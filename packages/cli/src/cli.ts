// The `agentkubeapp` / `aka` CLI, Cloud mode (open-source-cli.md §5, §5b). Every command calls one operation of the API
// through @agentkubeapp/core and prints what comes back; the API decides everything.
import {
  AgentKubeApp, ApiError, agentTypeOfFile, browserSignIn, clearToken, configDir, loadKey, loadOrCreateKey, readConfig, resolveBase, updateConfig,
  type BuilderBlock, type PendingApproval, type StreamEvent,
} from '@agentkubeapp/core';
import { COMMANDS, NOT_AVAILABLE, command } from './commands.js';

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
}

interface Flags { base?: string; project?: string; file?: string; type?: string; agent?: string; example?: boolean; yes?: boolean; help?: boolean }
const VALUE_FLAGS = new Set(['base', 'project', 'file', 'type', 'agent']);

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
    } else if (name === 'example' || name === 'yes' || name === 'help') (flags as Record<string, unknown>)[name] = true;
    else throw new UsageError(`unknown option --${name}`);
  }
  return { words, flags };
}

class UsageError extends Error {}

function helpText(): string {
  const w = Math.max(...COMMANDS.map((c) => c.usage.length));
  const lines = COMMANDS.map((c) => `  ${c.usage.padEnd(w)}  ${c.does}${c.operation === null ? ` (${NOT_AVAILABLE})` : ''}`);
  return ['AgentKubeApp CLI (Cloud mode). Commands:', ...lines, '', 'Options: --base <url> (or AGENTKUBEAPP_BASE), --project <slug>, --yes'].join('\n');
}

/** Runs one command line. Resolves with the exit code. */
export async function main(argv: string[], io: Io): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  try { parsed = parseArgs(argv); } catch (e) { io.err(`${(e as Error).message}\n`); return 2; }
  const { words, flags } = parsed;
  const dir = configDir(io.env);
  const cfg = readConfig(dir);
  const base = resolveBase({ flag: flags.base, env: io.env, config: cfg });
  const sdk = () => new AgentKubeApp({ base, token: cfg.token, privateKey: loadKey(dir), project: flags.project, fetch: io.fetch });
  const needSignIn = () => { if (!cfg.token) throw new UsageError('Not signed in. Run `aka login` (or `aka signup`).'); };
  const notYet = (name: string) => { io.out(`${command(name)?.usage ?? name}: ${NOT_AVAILABLE}\n`); return 0; };
  const [w0, w1, ...rest] = words;

  try {
    if (!w0 || w0 === 'help' || flags.help) { io.out(helpText() + '\n'); return 0; }
    switch (w0) {
      case 'signup': case 'login': {
        const key = loadOrCreateKey(dir);
        io.out(`Opening the browser to ${w0 === 'signup' ? 'sign up' : 'sign in'}…\n`);
        const g = await browserSignIn({ base, mode: w0 === 'signup' ? 'signup' : 'signin', publicKey: key.publicKey, open: io.open, fetch: io.fetch, timeoutMs: io.signinTimeoutMs, onUrl: (u) => io.out(`If it does not open, go to: ${u}\n`) });
        updateConfig({ base, token: g.token, org: g.org, email: g.email, keyPath: key.keyPath }, dir);
        io.out(`Signed in as ${g.email} (${g.org}).\n`);
        return 0;
      }
      case 'logout': {
        if (!cfg.token) { io.out('Not signed in.\n'); return 0; }
        let revoked = true;
        try { await sdk().revokeToken(); } catch (e) { revoked = false; io.err(`Could not revoke the token on the server: ${(e as Error).message}\n`); }
        clearToken(dir);
        io.out(revoked ? 'Signed out. The token is revoked and removed from this device.\n' : 'Removed the token from this device.\n');
        return 0;
      }
      case 'status': return await status(sdk(), cfg, base, io, needSignIn);
      case 'agents': {
        needSignIn();
        const list = await sdk().agents();
        if (!list.length) io.out('No agents yet. Build one: aka build <agentname>\n');
        for (const a of list) io.out(`${String(a.name)}${a.type ? `  ${String(a.type)}` : ''}${a.description ? `  ${String(a.description)}` : ''}\n`);
        return 0;
      }
      case 'new': {
        if (w1 !== 'project') throw new UsageError('Usage: aka new project <name>');
        const name = rest.join(' ').trim();
        if (!name) throw new UsageError(`Usage: ${command('new project')!.usage}`);
        needSignIn();
        const r = await sdk().createProject({ name, type: flags.type ?? 'steps', ...(flags.agent ? { agent: flags.agent } : {}), start: flags.example ? 'example' : 'empty' });
        io.out(`Created project ${String(r.project.slug ?? name)}.\n${(r.files ?? []).map((f) => `  ${f}\n`).join('')}`);
        return 0;
      }
      case 'project': {
        if (!w1) throw new UsageError(`Usage: ${command('project')!.usage}`);
        if (rest[0] === 'requirements') return notYet('project requirements');
        if (rest[0] === 'team') return notYet('project team');
        if (rest.length) throw new UsageError(`Usage: ${command('project')!.usage}`);
        needSignIn();
        const { project } = await sdk().project(w1);
        io.out(JSON.stringify(project, null, 2) + '\n');
        return 0;
      }
      case 'build': return await build(sdk, w1, rest.join(' ').trim(), flags, io, needSignIn);
      case 'test': case 'deploy': case 'promote': case 'rollback': case 'notify': case 'audit': return notYet(w0);
      case 'env': {
        needSignIn();
        const { environments } = await sdk().environments();
        const shown = w1 ? environments.filter((e) => e.name === w1) : environments;
        if (w1 && !shown.length) throw new UsageError(`No environment named ${w1}.`);
        if (w1) io.out(JSON.stringify(shown[0], null, 2) + '\n');
        else for (const e of shown) io.out(`${e.name}\n`);
        return 0;
      }
      case 'inbox': {
        needSignIn();
        const { items } = await sdk().inbox(cfg.email ?? '');
        if (!items.length) io.out('Nothing waiting.\n');
        for (const it of items) io.out(`${String(it.id)}  ${String(it.state ?? '')}  ${String(it.agent ?? '')}  ${String(it.teamName ?? it.team ?? '')}  ${String(it.reason ?? '')}\n`);
        return 0;
      }
      case 'pick': {
        if (!w1) throw new UsageError(`Usage: ${command('pick')!.usage}`);
        needSignIn();
        await sdk().pick(w1, cfg.email ?? '');
        io.out(`Picked ${w1}.\n`);
        return 0;
      }
      case 'approve': case 'changes': {
        const note = rest.join(' ').trim();
        if (!w1 || (w0 === 'changes' && !note)) throw new UsageError(`Usage: ${command(w0)!.usage}`);
        needSignIn();
        await sdk().decide(w1, cfg.email ?? '', w0 === 'approve' ? 'approved' : 'changes', note || undefined);
        io.out(w0 === 'approve' ? `Approved ${w1}.\n` : `Requested changes on ${w1}.\n`);
        return 0;
      }
      case 'schedule': {
        const action = rest[0];
        if (!w1 || (action !== 'pause' && action !== 'resume')) throw new UsageError(`Usage: ${command('schedule')!.usage}`);
        needSignIn();
        const api = sdk();
        const list = (await api.schedules(w1)).schedules ?? [];
        if (!list.length) { io.out(`${w1} has no schedules.\n`); return 0; }
        for (const s of list) await api.setSchedule(w1, s.id, action);
        io.out(`${action === 'pause' ? 'Paused' : 'Resumed'} ${list.length} schedule${list.length > 1 ? 's' : ''} of ${w1}.\n`);
        return 0;
      }
      case 'knowledge': {
        const source = rest.join(' ').trim();
        if (w1 !== 'refresh' || !source) throw new UsageError(`Usage: ${command('knowledge refresh')!.usage}`);
        needSignIn();
        const api = sdk();
        const found = ((await api.knowledge()).sources ?? []).find((s) => s.id === source || s.name === source);
        if (!found) throw new UsageError(`No knowledge source ${source}.`);
        const { job } = await api.indexSource(found.id);
        io.out(`Re-indexing ${found.name ?? found.id}${job?.id ? ` (job ${String(job.id)})` : ''}.\n`);
        return 0;
      }
      case 'connect': {
        if (!w1) throw new UsageError(`Usage: ${command('connect')!.usage}`);
        const url = `${base}/settings/channels`;
        io.out(`Opening ${url} to connect ${w1}. Secrets are entered there, never in the terminal.\n`);
        try { await io.open(url); } catch { /* printed above */ }
        return 0;
      }
    }
    // aka <agent> chat | run "message"
    if (w1 === 'chat' || w1 === 'run') {
      needSignIn();
      if (flags.file) { const t = agentTypeOfFile(flags.file); io.out(`Agent type: ${t ?? 'unknown (the file has errors)'} (from ${flags.file})\n`); }
      if (w1 === 'run') {
        const message = rest.join(' ').trim();
        if (!message) throw new UsageError(`Usage: ${command('run')!.usage}`);
        return await runOnce(sdk(), w0, message, flags, io);
      }
      return await chat(sdk(), w0, io);
    }
    throw new UsageError(`Unknown command: ${words.join(' ')}. Run aka help.`);
  } catch (e) {
    if (e instanceof UsageError) { io.err(`${e.message}\n`); return 2; }
    if (e instanceof ApiError) {
      io.err(e.status === 401 ? 'Not signed in, or the token was revoked. Run `aka login`.\n' : `Error ${e.status}: ${e.message}\n`);
      return 1;
    }
    io.err(`${(e as Error).message}\n`);
    return 1;
  }
}

async function status(api: AgentKubeApp, cfg: ReturnType<typeof readConfig>, base: string, io: Io, needSignIn: () => void): Promise<number> {
  needSignIn();
  io.out(`Signed in as ${cfg.email ?? '?'} (${cfg.org ?? '?'}) at ${base}\n`);
  const line = async (label: string, f: () => Promise<string>) => { try { io.out(`${label}: ${await f()}\n`); } catch (e) { io.out(`${label}: ${(e as Error).message}\n`); } };
  await line('Projects', async () => (await api.projects()).projects.map((p) => String(p.slug ?? p.name)).join(', ') || 'none');
  await line('Agents', async () => (await api.agents()).map((a) => String(a.name)).join(', ') || 'none');
  await line('Environments', async () => (await api.environments()).environments.map((e) => e.name).join(', ') || 'none');
  await line('Waiting on me', async () => String((await api.inbox(cfg.email ?? '')).items.filter((i) => i.state !== 'done').length));
  return 0;
}

const MAX_AUTO_ROUNDS = 5;
const yes = (s: string | null) => !!s && /^y(es)?$/i.test(s.trim());
function describeApproval(a: PendingApproval): string {
  const items = a.items.map((i) => `  ${i.skill} ${JSON.stringify(i.args)}${i.packages?.length ? ` (installs ${i.packages.join(', ')})` : ''}`).join('\n');
  return `\nApproval needed${a.text ? `: ${a.text}` : ''}\n${items}\n`;
}
/** Prints a turn's stream: text as it comes, errors, files. */
function printer(io: Io) {
  return (ev: StreamEvent) => {
    if (ev.type === 'text' && typeof ev.delta === 'string') io.out(ev.delta);
    else if (ev.type === 'error' && typeof ev.message === 'string') io.err(`\n[error] ${ev.message}\n`);
    else if (ev.type === 'files' && Array.isArray(ev.files)) io.out(`\n[files] ${(ev.files as Array<{ name: string }>).map((f) => f.name).join(', ')}\n`);
    else if (ev.type === 'stopped') io.out('\n[stopped]\n');
  };
}

async function runOnce(api: AgentKubeApp, agent: string, message: string, flags: Flags, io: Io): Promise<number> {
  const r = await api.run(agent, message, {
    onEvent: printer(io),
    onApproval: async (a) => { io.out(describeApproval(a)); return flags.yes ? true : yes(await io.ask('Approve? (y/n) ')); },
  });
  io.out('\n');
  return r.errors.length ? 1 : 0;
}

async function chat(api: AgentKubeApp, agent: string, io: Io): Promise<number> {
  const { id } = await api.createSession(agent);
  const c = api.chat(id);
  io.out(`Chatting with ${agent}. Ctrl-C stops a turn; an empty line or Ctrl-D ends.\n`);
  for (;;) {
    const text = await io.ask('you> ');
    if (text === null || !text.trim()) return 0;
    let stopping: Promise<unknown> | null = null;
    const off = io.onInterrupt(() => { stopping ??= c.stop().catch(() => undefined); });
    try {
      await c.send(text, { onEvent: printer(io), onApproval: async (a) => { io.out(describeApproval(a)); return yes(await io.ask('Approve? (y/n) ')); } });
    } finally { off(); await stopping; }
    io.out('\n');
  }
}

async function build(sdk: () => AgentKubeApp, nameArg: string | undefined, description: string, flags: Flags, io: Io, needSignIn: () => void): Promise<number> {
  needSignIn();
  const name = (nameArg ?? (await io.ask('Agent name: ')) ?? '').trim();
  if (!name) throw new UsageError(`Usage: ${command('build')!.usage}`);
  const api = sdk();
  const { id } = await api.createBuilderSession(name);
  io.out(`Building ${name}. Describe the agent; the builder proposes files for you to approve. An empty line or Ctrl-D ends.\n`);
  let next: string | null = description || (await io.ask('you> '));
  /** Follow-ups sent without the person typing (the console's automatic mode allows 5 rounds). */
  let autoRounds = 0;
  while (next && next.trim()) {
    const blocks: BuilderBlock[] = [];
    let stopping: Promise<unknown> | null = null;
    const off = io.onInterrupt(() => { stopping ??= api.builderStop(id).catch(() => undefined); });
    try {
      await api.builderSend(id, next, (ev) => {
        printer(io)(ev);
        if (ev.type !== 'block' || !ev.block || typeof ev.block !== 'object') return;
        const b = ev.block as { type: string; text?: string; options?: string[]; questions?: Array<{ question: string; options: string[] }> };
        if (b.type === 'source' || b.type === 'diff' || b.type === 'proposal') blocks.push(ev.block as BuilderBlock);
        else if (b.type === 'question' || b.type === 'notice') io.out(`\n${b.text ?? ''}${b.options?.length ? `\n  ${b.options.join(' | ')}` : ''}\n`);
        else if (b.type === 'ask') for (const q of b.questions ?? []) io.out(`\n${q.question}\n  ${q.options.join(' | ')}\n`);
      });
    } finally { off(); await stopping; }
    io.out('\n');
    next = null;
    if (blocks.length) {
      const paths = blocks.flatMap((b) => (b.type === 'proposal' ? [...b.files, ...b.agents].map((f) => f.path) : [b.path]));
      io.out(`Proposed: ${paths.join(', ')}\n`);
      if (flags.yes || yes(await io.ask('Apply all? (y/n) '))) {
        const r = await api.applyProposals(id, blocks);
        if (r.written.length) io.out(`Created ${r.written.join(', ')}\n`);
        if (r.skipped.length) {
          const why = r.skipped.map((s) => `${s.path} (${s.reason})`).join('; ');
          io.out(`Not created: ${why}\n`);
          next = `These files were not created because they have errors: ${why}. Fix them and propose them again.`;
        } else if (r.written.length) next = `Created ${r.written.join(', ')}. Carry on.`;
      } else {
        for (const b of blocks) if (b.type !== 'proposal') await api.builderReject(id, { blockType: b.type, path: b.path });
        io.out('Not applied.\n');
      }
    }
    if (next && ++autoRounds > MAX_AUTO_ROUNDS) next = null;
    if (!next) { autoRounds = 0; next = await io.ask('you> '); }
  }
  return 0;
}
