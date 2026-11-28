#!/usr/bin/env node
// The `agentkubeapp` and `aka` commands.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { main, type Io } from './cli.js';

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY === true });
const lines: string[] = []; const waiting: Array<(l: string | null) => void> = [];
let closed = false;
rl.on('line', (l) => { const w = waiting.shift(); if (w) w(l); else lines.push(l); });
rl.on('close', () => { closed = true; for (const w of waiting.splice(0)) w(null); });
rl.pause();

const interrupts: Array<() => void> = [];
const onSigint = () => { const fn = interrupts[interrupts.length - 1]; if (fn) fn(); else { process.stdout.write('\n'); process.exit(130); } };
rl.on('SIGINT', onSigint);
process.on('SIGINT', onSigint);

function openBrowser(url: string): void {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
  child.on('error', () => undefined);
  child.unref();
}

const io: Io = {
  out: (t) => { process.stdout.write(t); },
  err: (t) => { process.stderr.write(t); },
  ask: (prompt) => {
    if (lines.length) { process.stdout.write(prompt); return Promise.resolve(lines.shift()!); }
    if (closed) return Promise.resolve(null);
    process.stdout.write(prompt);
    rl.resume();
    return new Promise((res) => waiting.push((l) => { rl.pause(); res(l); }));
  },
  open: openBrowser,
  onInterrupt: (fn) => { interrupts.push(fn); return () => { const i = interrupts.lastIndexOf(fn); if (i >= 0) interrupts.splice(i, 1); }; },
  env: process.env,
};

main(process.argv.slice(2), io).then((code) => { rl.close(); process.exit(code); }, (e: unknown) => { process.stderr.write(`${(e as Error).message}\n`); process.exit(1); });
