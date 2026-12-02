// `aka <agent> chat` (cli-look-and-feel.md §9): the conversation, the settings bar under the input (§9.1), the slash
// commands (§9.2), files saved to ./out/, and the hand-off to a person (§9.7). Every setting, file and report is the API's.
import {
  clearContext, conversationEvents, createConversation, getContext, getConversation, listModels, patchSettings, sendWithFiles,
  type AgentKubeApp, type ContextClear, type FileRef, type SessionSettings, type SettingsPatch, type StreamEvent, type Upload,
} from '@agentkubeapp/core';
import { SYM, type Ui } from '../ui/index.js';
import { approvalPrompt, describeApproval, noSuchAgent, printer, type Io } from '../cli.js';
import { barHint, settingsBar, type FilesMode } from './bar.js';
import { contextLines } from './context.js';
import { deliverFiles, readUpload, size } from './files.js';

/** §9.2, in order. */
export const SLASH: Array<[name: string, does: string]> = [
  ['/model', 'choose the model for this conversation'],
  ['/complexity', 'low · standard · high'],
  ['/mode', 'auto · manual (approve each tool) · plan (approve the plan)'],
  ['/test', "test mode on or off (test conversations aren't counted)"],
  ['/files', 'ask · always · never, for saving files the agent makes'],
  ['/attach', 'send a file to the agent'],
  ['/context', 'what the model sees and what it cost'],
  ['/clear', 'clear results, files or the conversation, or start over (files kept)'],
  ['/stop', 'stop the running turn'],
  ['/new', 'start a new conversation'],
  ['/exit', 'leave'],
];
export const slashList = (ui: Ui) => SLASH.map(([n, d]) => `  ${ui.blue(n.padEnd(14))}${d}`).join('\n');

const EFFORTS = ['low', 'standard', 'high'] as const;
const MODES: Array<[id: 'auto' | 'manual' | 'plan', label: string]> = [['auto', 'auto'], ['manual', 'manual (approve each tool)'], ['plan', 'plan (approve the plan)']];
const FILES: FilesMode[] = ['ask', 'always', 'never'];
const CLEARS: Array<[what: ContextClear, word: string, done: string]> = [
  ['results', 'results', 'Cleared the tool results.'],
  ['files', 'files', 'Cleared the files from what the agent sees (they stay in the conversation).'],
  ['transcript', 'conversation', 'Cleared the conversation.'],
  // the console's "Start over (files kept)" (Context › Details), the same call: its words, as the files stay
  ['all', 'all', 'Start over (files kept): messages, facts and results are cleared. Files stay in Files.'],
];
/** What the /clear picker shows: the word to type, and for `all` the console's name for it. */
const clearLabel = (c: (typeof CLEARS)[number]) => (c[0] === 'all' ? 'all · Start over (files kept)' : c[1]);

const yes = (s: string | null) => !!s && /^y(es)?$/i.test(s.trim());
const you = (ui: Ui) => `${ui.blue(`you ${SYM.prompt}`)} `;
const teamWords = (team?: string) => (!team || team === 'unassigned' ? '' : /\bteam$/i.test(team) ? team : `${team} team`);

interface State {
  id: string;
  settings: SessionSettings;
  test: boolean;
  files: FilesMode;
  cost?: number;
  /** The model calls so far and how many had no price (the bar says "no price" when none was priced). */
  calls?: number;
  unpriced?: number;
  attached: Upload[];
  /** The subscription to a person's replies (§9.7), while a person has the conversation. */
  waiting?: AbortController;
}

export async function chatScreen(api: AgentKubeApp, agent: string, ui: Ui, io: Io): Promise<number> {
  const cwd = io.cwd ?? process.cwd();
  const st: State = { id: '', settings: {}, test: false, files: 'ask', attached: [] };
  const failed = { errors: 0 };
  /** The bar shows on a terminal: under the input inside the app, as a line after each turn otherwise. */
  const showBar = !ui.plain;
  let asking = false;

  const drawBar = () => {
    if (!showBar) return;
    const bar = settingsBar(ui, st);
    if (io.setStatus) io.setStatus([bar, barHint(ui)]);
    else io.out(`${bar}\n`);
  };
  /** The cost so far with its calls and unpriced calls (a usage report's totals); none: no model call yet. */
  const costOf = (t: { cost?: number; calls?: number; unpriced?: number } | undefined) => { st.cost = t?.cost; st.calls = t?.calls; st.unpriced = t?.unpriced; };
  /** The settings from the conversation, the cost from its context report. */
  const refresh = async () => {
    if (!showBar) return;
    const [s, c] = await Promise.allSettled([getConversation(api, st.id), getContext(api, st.id)]);
    if (s.status === 'fulfilled') { st.settings = s.value.settings ?? {}; st.test = !!s.value.test; }
    if (c.status === 'fulfilled') costOf(c.value.usage?.totals);
    drawBar();
  };
  const begin = async () => {
    st.waiting?.abort(); st.waiting = undefined;
    const r = await createConversation(api, agent, { test: st.test, settings: st.settings });
    st.id = r.id; costOf({ cost: 0 }); st.attached = [];
    if (r.settings) st.settings = r.settings;
    // the server's tags for this conversation (the create answer's `tagLine`), as `aka conversations` and the console's list
    // show them ("Members · CLI", "Try · CLI" in test mode); a server without it: the source word alone
    const tags = r.tagLine ?? (st.test ? 'Try' : 'Members');
    io.out(`${ui.blue(SYM.agent)} ${ui.white(agent)}  ${ui.grey(`· ${tags} · new conversation${io.setStatus ? '' : ' · / for commands · Ctrl-C stops a turn · an empty line or Ctrl-D ends'}`)}\n\n`);
    await refresh();
  };

  /** A list to choose from: ↑ ↓ and Enter inside the app, a number otherwise. */
  const choose = async (title: string, labels: string[], current: number, extra: (i: number) => string = () => ''): Promise<number | null> => {
    io.out(`  ${ui.grey(title)}\n`);
    if (io.setStatus && io.pick) return io.pick(labels.length, (i, sel) => `  ${sel ? ui.blue(`❯ ${labels[i]}`) : `  ${labels[i]}`}${extra(i)}`, Math.max(0, current));
    io.out(labels.map((l, i) => `  ${ui.blue(String(i + 1))} ${l}${extra(i)}${i === current ? ui.grey(' (now)') : ''}`).join('\n') + '\n');
    const n = Number(((await io.ask(`  ${ui.needs('Number:')} `)) ?? '').trim());
    return Number.isInteger(n) && n >= 1 && n <= labels.length ? n - 1 : null;
  };
  const setSettings = async (patch: SettingsPatch, said: string) => {
    const r = await patchSettings(api, st.id, patch);
    st.settings = r.settings ?? {};
    io.out(`  ${ui.ok(said)}\n`);
    drawBar();
  };
  const word = (arg: string, list: readonly string[], what: string) => {
    if (!arg) return undefined;
    const w = arg.toLowerCase();
    if (!list.includes(w)) throw new Error(`${what} is ${list.join(', ')}`);
    return w;
  };

  /** One slash command; 'exit' ends the chat. */
  const slash = async (line: string): Promise<'exit' | void> => {
    const [cmd, ...args] = line.trim().split(/\s+/);
    const arg = args.join(' ').trim();
    switch (cmd) {
      case '/': io.out(`${slashList(ui)}\n`); return;
      case '/exit': return 'exit';
      case '/model': {
        const { default: def, models } = await listModels(api);
        const ids = models.map((m) => m.id).filter((m) => m !== def);
        let pickId: string | null | undefined;
        if (arg) pickId = arg === 'default' ? null : arg;
        else {
          const labels = ['default', ...ids];
          const i = await choose('Choose a model for this conversation (↑ ↓, Enter)', labels, st.settings.model ? labels.indexOf(st.settings.model) : 0, (i) => (i === 0 && def ? ` ${ui.grey(`(${def})`)}` : ''));
          if (i === null) { io.out(`  ${ui.grey('Model unchanged.')}\n`); return; }
          pickId = i === 0 ? null : labels[i];
        }
        await setSettings({ model: pickId }, `Model: ${pickId ?? `default${def ? ` (${def})` : ''}`} for this conversation`);
        return;
      }
      case '/complexity': {
        let e = word(arg, EFFORTS, 'Complexity');
        if (!e) { const i = await choose('Complexity for this conversation (↑ ↓, Enter)', [...EFFORTS], EFFORTS.indexOf(st.settings.effort ?? 'standard')); if (i === null) return; e = EFFORTS[i]; }
        await setSettings({ effort: e === 'standard' ? null : (e as SessionSettings['effort']) }, `Complexity: ${e}`);
        return;
      }
      case '/mode': {
        let m = word(arg, MODES.map((x) => x[0]), 'Mode');
        if (!m) { const i = await choose('Mode for this conversation (↑ ↓, Enter)', MODES.map((x) => x[1]), MODES.findIndex((x) => x[0] === (st.settings.mode ?? 'auto'))); if (i === null) return; m = MODES[i][0]; }
        await setSettings({ mode: m === 'auto' ? null : (m as SessionSettings['mode']) }, `Mode: ${MODES.find((x) => x[0] === m)![1]}`);
        return;
      }
      case '/test': {
        const on = arg ? word(arg, ['on', 'off'], 'Test mode') === 'on' : !st.test;
        if (on === st.test) { io.out(`  ${ui.grey(`Test mode is already ${on ? 'on' : 'off'}.`)}\n`); return; }
        // As the console's Test mode: a test conversation is a new one, marked when it starts.
        st.test = on;
        io.out(`  ${ui.ok(`Test mode ${on ? "on (test conversations aren't counted)" : 'off'}: a new conversation`)}\n`);
        await begin();
        return;
      }
      case '/files': {
        let f = word(arg, FILES, 'Files');
        if (!f) { const i = await choose('Files the agent makes (↑ ↓, Enter)', [...FILES], FILES.indexOf(st.files)); if (i === null) return; f = FILES[i]; }
        st.files = f as FilesMode;
        io.out(`  ${ui.ok(`Files: ${f}${f === 'never' ? '' : `, saved to ./out/${f === 'ask' ? ' when you say so' : ''}`}`)}\n`);
        drawBar();
        return;
      }
      case '/attach': {
        if (!arg) throw new Error('Usage: /attach <file>');
        const u = readUpload(arg, cwd);
        st.attached.push({ name: u.name, type: u.type, data: u.data });
        io.out(`  ${ui.ok(`Attached ${u.name} (${size(u.size)}): it goes with your next message`)}\n`);
        return;
      }
      case '/context': {
        io.out(`${contextLines(ui, await getContext(api, st.id)).join('\n')}\n`);
        return;
      }
      case '/clear': {
        let c = arg ? CLEARS.find((x) => x[1] === arg.toLowerCase() || x[0] === arg.toLowerCase()) : undefined;
        if (arg && !c) throw new Error('Clear results, files, conversation or all');
        if (!c) { const i = await choose('Clear (↑ ↓, Enter)', CLEARS.map(clearLabel), 0); if (i === null) return; c = CLEARS[i]; }
        const r = await clearContext(api, st.id, c[0]);
        if (r.usage?.totals) costOf(r.usage.totals);
        io.out(`  ${ui.ok(c[2])}\n`);
        drawBar();
        return;
      }
      case '/stop': {
        const r = await api.stop(st.id);
        io.out(`  ${r.wasRunning ? ui.ok('Stopped the running turn.') : ui.grey('Nothing is running.')}\n`);
        return;
      }
      case '/new': await begin(); return;
      default: throw new Error(`Unknown: ${cmd}. Type / for the list.`);
    }
  };

  /** §9.7: a person's replies, as they arrive, until the conversation is handed back. */
  const waitForPerson = (team?: string) => {
    if (st.waiting) return;
    const ac = new AbortController(); st.waiting = ac;
    const t = teamWords(team);
    io.out(`${ui.needs(`Waiting for a person${t ? ` (${t})` : ''}. Their reply will appear here.`)}\n`);
    const say = (line: string) => io.out(asking ? `${ui.plain ? '\n' : '\r\x1b[2K'}${line}\n${you(ui)}` : `${line}\n`);
    void conversationEvents(api, st.id, (ev: StreamEvent) => {
      if (ev.type === 'human' && typeof ev.text === 'string') {
        const who = `${typeof ev.name === 'string' && ev.name ? ev.name : 'A person'}${typeof ev.team === 'string' && ev.team ? ` (${ev.team})` : ''}`;
        say(`${ui.white(`${who} ${SYM.prompt}`)} ${ev.text}`);
      } else if (ev.type === 'handback') {
        say(ui.grey(`  ${agent} has the conversation again.`));
        ac.abort(); if (st.waiting === ac) st.waiting = undefined;
      }
    }, ac.signal).catch(() => undefined).finally(() => { if (st.waiting === ac) st.waiting = undefined; });
  };

  await begin();
  try {
    for (;;) {
      asking = true;
      const text = await io.ask(you(ui));
      asking = false;
      if (text === null || !text.trim()) return failed.errors ? 1 : 0;
      if (text.trim().startsWith('/')) {
        try { if ((await slash(text)) === 'exit') return failed.errors ? 1 : 0; } catch (e) { io.err(`  ${ui.fail((e as Error).message)}\n`); }
        io.out('\n');
        continue;
      }
      let stopping: Promise<unknown> | null = null;
      const off = io.onInterrupt(() => { stopping ??= api.stop(st.id).catch(() => undefined); });
      const missing: { agent?: string } = {};
      const made: FileRef[] = [];
      let handed: { team?: string } | null = null;
      let p = printer(ui, io, { failed, prefix: agent, tools: true, missing, memory: { agent } });
      const onEvent = (ev: StreamEvent) => {
        // Files a tool made are listed (and saved) once the reply is done.
        if (ev.type === 'files' && ev.agent === true && Array.isArray(ev.files)) { made.push(...(ev.files as FileRef[])); return; }
        if (ev.type === 'handoff') handed = { team: (ev.packet as { team?: string } | undefined)?.team };
        else if (ev.type === 'inbox_item' && typeof ev.team === 'string') { handed ??= {}; handed.team ??= ev.team; }
        else if (ev.type === 'state' && ev.status === 'waiting_human') handed ??= {};
        else if (ev.type === 'queued' && typeof ev.text === 'string') { p.end(); io.out(`${ui.grey(`  ${ev.text}`)}\n`); }
        p(ev);
      };
      const opts = {
        onEvent,
        onApproval: async (a: Parameters<typeof describeApproval>[2]) => {
          p.end(); io.out(describeApproval(ui, agent, a));
          const ok = yes(await io.ask(approvalPrompt(ui)));
          p = printer(ui, io, { failed, prefix: agent, tools: true, missing, memory: { agent } });
          return ok;
        },
      };
      const files = st.attached; st.attached = [];
      try {
        if (files.length) await sendWithFiles(api, st.id, text, files, opts);
        else await api.chat(st.id).send(text, opts);
      } finally { p.end(); off(); await stopping; }
      if (missing.agent) await noSuchAgent(api, ui, io, missing.agent);
      if (made.length) await deliverFiles(api, st.id, made, st.files, ui, io, cwd);
      const h = handed as { team?: string } | null;
      if (h) waitForPerson(h.team);
      io.out('\n');
      await refresh();
    }
  } finally { st.waiting?.abort(); }
}
