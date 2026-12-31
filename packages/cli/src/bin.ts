#!/usr/bin/env node
// The `agentkubeapp` and `aka` commands. `aka` alone on a terminal opens the app (cli-look-and-feel.md §4.1); anything
// else runs one command.
import { spawn } from 'node:child_process';
import { FIRST_WORDS, appHeader, appHeaderInfo, appStatus, main, refreshesHeader, type Io } from './cli.js';
import { opensChatApp } from './grammar.js';
import { lineReader } from './lines.js';
import { defaultModel } from './chat/model.js';
import { PUT_BACK, makeUi, queryBackground, runApp } from './ui/index.js';

function openBrowser(url: string): void {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url.replace(/[&^|<>()]/g, '^$&')]] : ['xdg-open', [url]];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
  child.on('error', () => undefined);
  child.unref();
}

const argv = process.argv.slice(2);
const tty = process.stdout.isTTY === true;
// The terminal's background, asked once, so the colours fit a dark or a light terminal (kept in AKA_BACKGROUND for this run).
if (tty && process.stdin.isTTY === true && !process.env.AKA_BACKGROUND && !process.env.COLORFGBG && !process.env.NO_COLOR) {
  const bg = await queryBackground(process.stdin, process.stdout);
  if (bg) process.env.AKA_BACKGROUND = bg;
}
const ui = makeUi({ tty, env: process.env, columns: process.stdout.columns });

// `aka agent <name> chat` on a terminal opens the app too, with the chat running in it (§9).
const chatInApp = opensChatApp(argv, FIRST_WORDS);
if ((!argv.length || chatInApp) && tty && process.stdin.isTTY === true && !ui.plain) {
  // The app: raw keys from the terminal, the screen drawn by runApp. The terminal is restored however it ends.
  let restoreNeeded = true;
  const putBack = () => { if (restoreNeeded) { restoreNeeded = false; process.stdout.write(PUT_BACK); try { process.stdin.setRawMode?.(false); } catch { /* gone */ } } };
  process.on('exit', putBack);
  const sigCodes = { SIGINT: 2, SIGTERM: 15, SIGHUP: 1 } as const;
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => { putBack(); process.exit(128 + sigCodes[sig]); });
  process.on('uncaughtException', (e) => { putBack(); process.stderr.write(`${e.message}\n`); process.exit(1); });
  let [info, model] = await Promise.all([appHeaderInfo({ env: process.env }), defaultModel({ env: process.env })]);
  let stale = false;
  const code = await runApp({
    term: { input: process.stdin, output: process.stdout },
    ui,
    header: async (columns) => { if (stale) { stale = false; [info, model] = await Promise.all([appHeaderInfo({ env: process.env }), defaultModel({ env: process.env })]); } return appHeader(ui, info, columns); },
    status: () => appStatus({ env: process.env }, model),
    ...(chatInApp ? { start: { words: argv, leave: true } } : {}),
    refreshAfter: (words) => (stale = refreshesHeader(words)),
    run: (words, appIo) => main(words, {
      out: appIo.out, err: appIo.err, ask: appIo.ask, askHidden: appIo.askHidden, drain: appIo.drain, onInterrupt: appIo.onInterrupt, open: openBrowser, setStatus: appIo.setStatus, pick: appIo.pick, setCommands: appIo.setCommands,
      env: process.env, interactive: true, tty: true, columns: appIo.columns, inApp: true,
    }),
  });
  restoreNeeded = false;
  process.exit(code);
} else {
  const { rl, ask, askHidden, drain } = lineReader(process.stdin, process.stdout, process.stdin.isTTY === true);

  const interrupts: Array<() => void> = [];
  const onSigint = () => { const fn = interrupts[interrupts.length - 1]; if (fn) fn(); else { process.stdout.write('\n'); process.exit(130); } };
  rl.on('SIGINT', onSigint);
  process.on('SIGINT', onSigint);

  const io: Io = {
    out: (t) => { process.stdout.write(t); },
    err: (t) => { process.stderr.write(t); },
    ask,
    askHidden,
    drain,
    open: openBrowser,
    onInterrupt: (fn) => { interrupts.push(fn); return () => { const i = interrupts.lastIndexOf(fn); if (i >= 0) interrupts.splice(i, 1); }; },
    env: process.env,
    interactive: process.stdin.isTTY === true,
    tty,
    columns: process.stdout.columns,
  };

  main(argv, io).then((code) => { rl.close(); process.exit(code); }, (e: unknown) => { process.stderr.write(`${(e as Error).message}\n`); process.exit(1); });
}
