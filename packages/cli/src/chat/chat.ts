// `aka agent <name> chat` (cli-look-and-feel.md §9): the conversation, the settings bar under the input (§9.1), the slash
// commands (§9.2), files saved to ./out/, and the hand-off to a person (§9.7). Every setting, file and report is the API's.
import {
  ApiError, clearContext, conversationEvents, createConversation, getContext, getConversation, listModels, patchSettings, sendWithFiles, mcpSignInNeed, words,
  type McpSignInNeed, type AgentKubeApp, type ContextClear, type FileRef, type SessionSettings, type SettingsPatch, type StreamEvent, type TurnResult, type Upload,
} from '@agentkubeapp/core';
import { SYM, markdownAfter, visibleWidth, type SlashItem, type TeamRead, type Ui } from '../ui/index.js';
import { approvalPrompt, describeApproval, mayAskRequests, noSuchAgent, printer, requestAsker, requestWaitText, workerLine, type Io } from '../cli.js';
import { askSignIn } from '../commands/mcp-sign-in.js';
import { barHint, settingsBar, type FilesMode } from './bar.js';
import { contextLines } from './context.js';
import { deliverFiles, readUpload, readyFiles, size, type Attached } from './files.js';

/** §9.2, in order. */
export const SLASH: Array<[name: string, does: string]> = [
  ['/model', 'choose the model for this conversation'],
  ['/complexity', 'low · standard · high'],
  ['/mode', `auto · manual (${words('chat.modeHint.manual', 'cli')}) · plan (${words('chat.modeHint.plan', 'cli')})`],
  ['/test', `test mode on or off (${words('chat.testModeOn', 'cli')})`],
  ['/files', 'ask · always · never, for saving files the agent makes'],
  ['/attach', 'send a file to the agent'],
  ['/context', 'what the model sees and what it cost'],
  ['/clear', 'clear results, files or the conversation, or start over (files kept)'],
  ['/stop', 'stop the running turn'],
  ['/new', 'start a new conversation'],
  ['/exit', 'leave'],
];
export const slashList = (ui: Ui) => SLASH.map(([n, d]) => `  ${ui.blue(n.padEnd(14))}${d}`).join('\n');
/** The same list for the app's slash menu: /attach needs a file after it; the others run as they are. */
export const chatSlashItems = (): SlashItem[] => SLASH.map(([n, d]) => ({ words: n, rest: '', does: d, needsArg: n === '/attach' }));

/** A tool run's own request as an event or the turn names it: its title, and who may approve it when known. */
type Asked = { title?: string; approver?: { you: boolean; who: string } };
/** an approval_needed event's own request, or undefined for an approval answered in the chat (Manual / Plan): a tool run's
 *  request is decided in the Inbox. */
export const askedRequest = (ev: StreamEvent): Asked | undefined => (ev.approval as { request?: Asked } | undefined)?.request;

const EFFORTS = ['low', 'standard', 'high'] as const;
const MODES: Array<[id: 'auto' | 'manual' | 'plan', label: string]> = [['auto', 'auto'], ['manual', `manual (${words('chat.modeHint.manual', 'cli')})`], ['plan', `plan (${words('chat.modeHint.plan', 'cli')})`]];
const FILES: FilesMode[] = ['ask', 'always', 'never'];
const CLEARS: Array<[what: ContextClear, word: string, done: string]> = [
  ['results', 'results', 'Cleared the tool results.'],
  ['files', 'files', words('chat.clearFiles', 'cli')],
  ['transcript', 'conversation', 'Cleared the conversation.'],
  // the console's "Start over (files kept)" (Context › Details), the same call: its words, as the files stay
  ['all', 'all', 'Start over (files kept): messages, facts and results are cleared. Files stay in Files.'],
];
/** What the /clear picker shows: the word to type, and for `all` the console's name for it. */
const clearLabel = (c: (typeof CLEARS)[number]) => (c[0] === 'all' ? 'all · Start over (files kept)' : c[1]);

/** R1 (step 2-2, follow-ups in a finished conversation): the line under a finished conversation, as the console's (its ENDED_TEXT and the
 *  follow-up hint), with the CLI's command for a new conversation. */
export function finishedLine(status: string): string {
  return `${words(status === 'ended' ? 'conversations.ended.ended' : 'conversations.ended.resolved', 'cli')} ${words('conversations.followUpHint', 'cli')}`;
}

/** C22: how long after a turn the bar reads the cost again (the console's CONTEXT_SETTLE_MS). */
export const CONTEXT_SETTLE_MS = 1500;

/** Step 2 (S2-05): /context and /clear before the first message (the conversation is made with it). */
export const NO_MESSAGES_YET = 'No messages yet: the conversation starts with your first message.';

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
  attached: Attached[];
  /** The subscription to a person's replies (§9.7), while a person has the conversation. */
  waiting?: AbortController;
}

/** `resume`: an existing conversation (one continued here from an AI app); its next messages go on in it. */
export async function chatScreen(api: AgentKubeApp, agent: string, ui: Ui, on: Io, resume?: string): Promise<number> {
  const requests = requestAsker(ui, on);
  const io = requests.io;
  const cwd = io.cwd ?? process.cwd();
  const st: State = { id: '', settings: {}, test: false, files: 'ask', attached: [] };
  const failed = { errors: 0 };
  /** The bar shows on a terminal: under the input inside the app, as a line after each turn otherwise. */
  const showBar = !ui.plain;
  let asking = false;
  // the chat's slash commands, for the app's menu
  io.setCommands?.(chatSlashItems());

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
    if (!st.id) { drawBar(); return; }
    const [s, c] = await Promise.allSettled([getConversation(api, st.id), getContext(api, st.id)]);
    if (s.status === 'fulfilled') { st.settings = s.value.settings ?? {}; st.test = !!s.value.test; }
    if (c.status === 'fulfilled') costOf(c.value.usage?.totals);
    drawBar();
  };
  /** Step 2 (S2-05): a new conversation is made with the first message, as the console's (the settings chosen before it
   *  travel with it), so a chat with settings only, or none, leaves no empty conversation behind. */
  const begin = async () => {
    st.waiting?.abort(); st.waiting = undefined;
    st.id = ''; costOf({ cost: 0 }); st.attached = [];
    // the tags the server gives a CLI conversation (`tagLine` on create, as `aka conversations` and the console's list show
    // them): "Members · CLI", "Try · CLI" in test mode
    const tags = `${st.test ? 'Try' : 'Members'} · CLI`;
    io.out(`${ui.blue(SYM.agent)} ${ui.white(agent)}  ${ui.grey(`· ${tags} · new conversation${io.setStatus ? '' : ' · / for commands · Ctrl-C stops a turn · an empty line or Ctrl-D ends'}`)}\n\n`);
    await refresh();
  };
  /** The conversation, made now if this is its first message. */
  const ensure = async (): Promise<string> => {
    if (st.id) return st.id;
    const r = await createConversation(api, agent, { test: st.test, settings: st.settings });
    st.id = r.id;
    if (r.settings) st.settings = r.settings;
    return st.id;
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
    if (st.id) {
      const r = await patchSettings(api, st.id, patch);
      st.settings = r.settings ?? {};
    } else {
      // S2-05: no message yet: kept here and sent with the first one (the console's "options chosen before the first message")
      const next: Record<string, unknown> = { ...st.settings };
      for (const [k, v] of Object.entries(patch)) { if (v === null || v === undefined || v === '') delete next[k]; else next[k] = v; }
      st.settings = next as SessionSettings;
    }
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
        await setSettings({ model: pickId }, `Model: ${pickId ?? (def ? words('models.leftAtDefault', 'cli', { model: def }) : 'default')} for this conversation`);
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
        io.out(`  ${ui.ok(`Test mode ${on ? `on (${words('chat.testModeOn', 'cli')})` : 'off'}: a new conversation`)}\n`);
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
        st.attached.push(u);
        io.out(`  ${ui.ok(`Attached ${u.name} (${size(u.size)}): it goes with your next message`)}\n`);
        return;
      }
      case '/context': {
        // S2-05: the conversation is made with its first message
        if (!st.id) { io.out(`  ${ui.grey(NO_MESSAGES_YET)}\n`); return; }
        io.out(`${contextLines(ui, await getContext(api, st.id)).join('\n')}\n`);
        return;
      }
      case '/clear': {
        let c = arg ? CLEARS.find((x) => x[1] === arg.toLowerCase() || x[0] === arg.toLowerCase()) : undefined;
        if (arg && !c) throw new Error('Clear results, files, conversation or all');
        if (!st.id) { io.out(`  ${ui.grey(NO_MESSAGES_YET)}\n`); return; }
        if (!c) { const i = await choose('Clear (↑ ↓, Enter)', CLEARS.map(clearLabel), 0); if (i === null) return; c = CLEARS[i]; }
        const r =await clearContext(api, st.id, c[0]);
        if (r.usage?.totals) costOf(r.usage.totals);
        io.out(`  ${ui.ok(c[2])}\n`);
        drawBar();
        return;
      }
      case '/stop': {
        if (!st.id) { io.out(`  ${ui.grey('Nothing is running.')}\n`); return; }
        const r = await api.stop(st.id);
        io.out(`  ${r.wasRunning ? ui.ok('Stopped the running turn.') : ui.grey('Nothing is running.')}\n`);
        return;
      }
      case '/new': await begin(); return;
      default: throw new Error(`Unknown: ${cmd}. Type / for the list.`);
    }
  };

  /** §9.7: a person's replies, as they arrive. N1 (step 2-2): the chat stays subscribed after the hand back, as the console
   *  does, so the agent's turn after a team decision (its replies, tools, workers, files, a next hand-off) shows here live,
   *  until the conversation finishes or a new one starts. */
  /** the conversation waits for a tool run's approval in the Inbox (its request) until the resumed turn: a message sent
   *  meanwhile (queued) is followed by that line again, never "Waiting for a person". */
  let waitingApproval: Asked | undefined;
  /** How much of the conversation's transcript this chat has shown while it listens: read when it starts listening, after
   *  each turn heard live and after each of its own turns, so a reconnect shows only what it missed. */
  let shown: number | undefined;
  type Said = { role?: string; text?: string; name?: string; team?: string };
  const transcriptOf = (s: Record<string, unknown>): Said[] => (Array.isArray(s.transcript) ? s.transcript as Said[] : []);
  const markShown = (id: string) => { void getConversation(api, id).then((s) => { if (st.id === id) shown = transcriptOf(s).length; }, () => undefined); };
  /** what the conversation waits for, said once: a tool run's approval in the Inbox (`approval`: its request), else a person. */
  const waitingLine = (team?: string, approval?: Asked) => {
    if (approval !== undefined) return ui.needs(requestWaitText(approval));
    const t = teamWords(team);
    return ui.needs(words('chat.waitingForPerson', 'cli', { detail: t ? ` (${t})` : '' }));
  };
  /** `line`: said instead of what it waits for ('' says nothing: it only listens again). */
  const waitForPerson = (team?: string, approval?: Asked, line?: string) => {
    if (approval !== undefined) waitingApproval = approval;
    if (line !== '') io.out(`${line ?? waitingLine(team, approval ?? waitingApproval)}\n`);
    if (st.waiting) return;
    const ac = new AbortController(); st.waiting = ac;
    const id = st.id;
    const say = (line: string) => io.out(asking ? `${ui.plain ? '\n' : '\r\x1b[2K'}${line}\n${you(ui)}` : `${line}\n`);
    // the agent's turn that came from elsewhere: its lines are gathered and shown once it is done
    let reply = '';
    let lines: string[] = [];
    const made: FileRef[] = [];
    const workers = new Map<string, string>();
    let ended: string | undefined;
    /** the resumed turn asked for another approval (its request): the next Inbox item is that approval. */
    let asked: Asked | undefined;
    /** C18 (2-10): the reply's Markdown drawn as in the turn's own stream (raw in plain output). */
    const drawn = (text: string) => (ui.plain ? text : markdownAfter(ui, text, visibleWidth(`${agent} ${SYM.prompt} `), io.tty && io.columns ? io.columns : 0));
    const flush = () => {
      const out = [...lines, ...(reply.trim() ? [`${ui.white(`${agent} ${SYM.prompt}`)} ${drawn(reply.trim())}`] : [])];
      reply = ''; lines = [];
      if (out.length) say(out.join('\n'));
    };
    // A lost stream (the server restarted while it waited for an Inbox decision) is opened again, and what came meanwhile
    // (the decision's resumed turn, a person's reply) is read from the conversation and shown, as the console does.
    const mark = () => markShown(id);
    const catchUp = () => {
      void getConversation(api, id).then((s) => {
        if (ac.signal.aborted) return;
        const all = transcriptOf(s);
        const missed = shown === undefined ? [] : all.slice(shown);
        shown = all.length;
        const out: string[] = [];
        for (const m of missed) {
          if (!m.text?.trim()) continue;
          if (m.role === 'assistant') out.push(`${ui.white(`${agent} ${SYM.prompt}`)} ${drawn(m.text.trim())}`);
          else if (m.role === 'human') out.push(`${ui.white(`${m.name || words('chat.personNoName', 'cli')}${m.team ? ` (${m.team})` : ''} ${SYM.prompt}`)} ${m.text}`);
        }
        if (out.length) say(out.join('\n'));
        if (s.status === 'active') waitingApproval = undefined;
        if (s.status === 'ended' || s.status === 'resolved') { say(ui.grey(`  ${finishedLine(String(s.status))}`)); ac.abort(); }
      }, () => undefined);
    };
    shown = undefined; mark();
    void conversationEvents(api, id, (ev: StreamEvent) => {
      if (ev.type === 'human' && typeof ev.text === 'string') {
        const who = `${typeof ev.name === 'string' && ev.name ? ev.name : words('chat.personNoName', 'cli')}${typeof ev.team === 'string' && ev.team ? ` (${ev.team})` : ''}`;
        say(`${ui.white(`${who} ${SYM.prompt}`)} ${ev.text}`);
      } else if (ev.type === 'handback') {
        say(ui.grey(`  ${words('chat.hasConversationAgain', 'cli', { agent })}`));
      } else if (ev.type === 'text' && typeof ev.delta === 'string') reply += ev.delta;
      else if (ev.type === 'message_start' && reply.trim()) { lines.push(`${ui.white(`${agent} ${SYM.prompt}`)} ${drawn(reply.trim())}`); reply = ''; }
      else if (ev.type === 'action' && typeof ev.skill === 'string') lines.push(`${ui.grey(`  ${SYM.tool} ${ev.skill}`)} ${typeof ev.error === 'string' && ev.error ? `${ui.red(`${SYM.fail} failed`)} ${ui.grey(ev.error)}` : ui.green(SYM.ok)}`);
      else if (ev.type === 'worker_start' || ev.type === 'worker_end' || ev.type === 'collect') { const l = workerLine(ui, ev, workers); if (l) lines.push(l); }
      else if (ev.type === 'files' && ev.agent === true && Array.isArray(ev.files)) { made.push(...(ev.files as FileRef[])); lines.push(`${ui.grey(`  ${SYM.result} files`)} ${(ev.files as Array<{ name: string }>).map((f) => f.name).join(', ')}`); }
      else if (ev.type === 'error' && typeof ev.message === 'string') lines.push(ui.fail(ev.message));
      else if (ev.type === 'runtime') { if (typeof ev.warning === 'string' && ev.warning) lines.push(ui.amber(`  ! ${ev.warning}`)); else if (ev.runtime === 'claude') lines.push(ui.grey('  runs on Claude')); }
      else if (ev.type === 'approval_needed') asked = askedRequest(ev) ?? asked;
      else if (ev.type === 'handoff' || ev.type === 'inbox_item') { if (ev.type === 'inbox_item') { flush(); waitingApproval = asked; say(waitingLine(typeof ev.team === 'string' ? ev.team : undefined, asked)); asked = undefined; } }
      // the approval was decided: the resumed turn has the conversation again
      else if (ev.type === 'state' && ev.status === 'active') waitingApproval = undefined;
      else if (ev.type === 'state' && (ev.status === 'ended' || ev.status === 'resolved')) {
        ended = String(ev.status);
        // a close or a decision's last state arrives outside a turn: say it at once
        if (!reply.trim() && !lines.length) { say(ui.grey(`  ${finishedLine(ended)}`)); ac.abort(); }
      }
      else if (ev.type === 'done') {
        flush();
        if (made.length) { const files = made.splice(0); void deliverFiles(api, id, files, st.files, ui, io, cwd).catch(() => undefined); }
        if (ended) { say(ui.grey(`  ${finishedLine(ended)}`)); ac.abort(); }
        else mark();
      }
    }, ac.signal, { onReconnect: catchUp }).catch(() => undefined).finally(() => { if (st.waiting === ac) st.waiting = undefined; });
  };

  if (resume) {
    st.id = resume;
    io.out(`${ui.blue(SYM.agent)} ${ui.white(agent)}  ${ui.grey(`· ${resume}${io.setStatus ? '' : ' · / for commands · an empty line or Ctrl-D ends'}`)}\n\n`);
    await refresh();
  } else await begin();
  /** The next message, already known: the person just signed in, and the agent runs its tool again. */
  let carryOn: string | undefined;
  /** The servers this message already asked about. */
  let askedServers = new Set<string>();
  try {
    for (;;) {
      if (carryOn === undefined) askedServers = new Set();
      const again = carryOn; carryOn = undefined;
      asking = true;
      const text = again ?? await io.ask(you(ui));
      asking = false;
      if (text === null || !text.trim()) return failed.errors ? 1 : 0;
      if (text.trim().startsWith('/')) {
        try { if ((await slash(text)) === 'exit') return failed.errors ? 1 : 0; } catch (e) { io.err(`  ${ui.fail((e as Error).message)}\n`); }
        io.out('\n');
        continue;
      }
      // S2-05: the first message makes the conversation (a refusal ends the chat with the server's words, as before)
      await ensure();
      let stopping: Promise<unknown> | null = null;
      const off = io.onInterrupt(() => { stopping ??= api.stop(st.id).catch(() => undefined); });
      const missing: { agent?: string } = {};
      const made: FileRef[] = [];
      let handed: { team?: string } | null = null;
      let finished: string | undefined;
      /** the turn parked on a tool run's approval request: it waits in the Inbox, not for a person's reply. */
      let asked: Asked | undefined;
      /** this chat stopped listening while a request is asked here: its resumed turn comes with the answer. */
      let listenAgain = false;
      /** a tool needs a sign-in at its company, and what the turn said after that */
      let need: McpSignInNeed | undefined;
      let held: StreamEvent[] | undefined;
      const team = async () => (await getConversation(api, st.id)) as TeamRead;
      let p = printer(ui, io, { failed, prefix: agent, tools: true, missing, memory: { agent }, team });
      // step 2 (C22): the model calls this turn made (its turn_summary), so the bar's cost is read again until it has them
      const callsBefore = st.calls ?? 0;
      let turnCalls = 0;
      const onEvent = (ev: StreamEvent) => {
        if (ev.type === 'turn_summary' && typeof ev.calls === 'number') turnCalls += ev.calls;
        // Files a tool made are listed (and saved) once the reply is done.
        if (ev.type === 'files' && ev.agent === true && Array.isArray(ev.files)) { made.push(...(ev.files as FileRef[])); return; }
        if (requests.heard(ev, () => p.end())) { p = printer(ui, io, { failed, prefix: agent, tools: true, missing, memory: { agent }, team }); handed = null; asked = undefined; waitingApproval = undefined; }
        if (ev.type === 'approval_needed') asked = askedRequest(ev) ?? asked;
        if (ev.type === 'handoff') handed = { team: (ev.packet as { team?: string } | undefined)?.team };
        else if (ev.type === 'inbox_item' && typeof ev.team === 'string') { handed ??= {}; handed.team ??= ev.team; }
        else if (ev.type === 'state' && ev.status === 'waiting_human') handed ??= {};
        else if (ev.type === 'state') finished = ev.status === 'ended' || ev.status === 'resolved' ? String(ev.status) : undefined;
        else if (ev.type === 'queued' && typeof ev.text === 'string') { p.end(); io.out(`${ui.grey(`  ${ev.text}`)}\n`); }
        if (held) { held.push(ev); return; } // what follows a needed sign-in waits for the person's answer
        p(ev);
        const n = ev.type === 'action' ? mcpSignInNeed(ev.signIn) : undefined;
        if (n && !askedServers.has(n.server) && mayAskRequests(io)) { askedServers.add(n.server); need = n; held = []; p.end(); }
      };
      /** The held part of the turn, shown after all. */
      const release = () => { const h = held; held = undefined; if (!h) return; if (h.length) p = printer(ui, io, { failed, prefix: agent, tools: true, missing, memory: { agent }, team }); for (const ev of h) p(ev); };
      requests.left = undefined;
      const opts = {
        onEvent,
        askRequests: mayAskRequests(io),
        onApproval: async (a: Parameters<typeof describeApproval>[2]) => {
          release();
          if (a.request) {
            if (st.waiting) { st.waiting.abort(); st.waiting = undefined; listenAgain = true; }
            p.end();
            const ok = await requests.ask(a);
            if (ok) p = printer(ui, io, { failed, prefix: agent, tools: true, missing, memory: { agent }, team });
            return ok;
          }
          p.end(); io.out(describeApproval(ui, agent, a));
          const ok = yes(await io.ask(approvalPrompt(ui)));
          p = printer(ui, io, { failed, prefix: agent, tools: true, missing, memory: { agent }, team });
          return ok;
        },
      };
      const files = st.attached; st.attached = [];
      let refused = false;
      let turn: TurnResult | undefined;
      try {
        if (files.length) turn = await sendWithFiles(api, st.id, text, await readyFiles(api.client, st.id, files), opts);
        else turn = await api.chat(st.id).send(text, opts);
      } catch (e) {
        // P8 (2-3b): a message whose files are refused (a type the server does not take, a limit) is said, and the chat
        // goes on
        if (files.length && !(e instanceof ApiError && e.status === 409)) {
          refused = true;
          p.end();
          io.err(`  ${ui.fail(`Not sent: ${(e as Error).message}`)}\n  ${ui.grey('Your message was not sent; send it again (attach the files again if you want them).')}\n`);
        } else {
          // R1 (step 2-2): a 409 (a finished conversation that takes no files, or an engine without follow-ups) never ends the
          // chat: the server's words, what to do next, and the chat goes on.
          if (!(e instanceof ApiError) || e.status !== 409) throw e;
          refused = true;
          p.end();
          io.err(`  ${ui.fail(e.message)}\n`);
          const b = e.body as { finished?: boolean; status?: string } | undefined;
          if (b?.finished) io.out(`  ${ui.grey(finishedLine(String(b.status ?? 'resolved')))}\n`);
          if (files.length) st.attached = files;
        }
      } finally { if (!need || stopping) release(); p.end(); off(); await stopping; }
      if (need && held) {
        if (await askSignIn(api.client, ui, io, need)) { held = undefined; carryOn = words('mcp.signIn.carryOn', 'cli', { company: need.company }); }
        else { release(); p.end(); }
      }
      if (missing.agent) await noSuchAgent(api, ui, io, missing.agent);
      if (made.length) await deliverFiles(api, st.id, made, st.files, ui, io, cwd);
      const h = handed as { team?: string } | null;
      const listening = !!st.waiting;
      if (h) waitForPerson(h.team, turn?.approval?.request ?? asked, requests.left ? requests.leftLine() : undefined);
      else if (listenAgain) waitForPerson(undefined, undefined, '');
      // its own turn is shown: a reconnect of the subscription shows only what came after it
      if (listening && st.waiting) markShown(st.id);
      if (!refused && finished) io.out(`  ${ui.grey(finishedLine(finished))}\n`);
      if (carryOn === undefined) io.out('\n');
      await refresh();
      // C22: the turn's `done` arrives before the server keeps its usage, so the first read can still be the turn before
      // ("$0.00" after a paid turn): read once more when the server has kept it (the console's Context panel does the same)
      if (showBar && turnCalls > 0 && (st.calls ?? 0) < callsBefore + turnCalls) { await new Promise((r) => setTimeout(r, CONTEXT_SETTLE_MS)); await refresh(); }
    }
  } finally { st.waiting?.abort(); }
}
