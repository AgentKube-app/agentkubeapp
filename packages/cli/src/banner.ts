#!/usr/bin/env node
// Prints the brand header (cli-look-and-feel.md §1a) for scripts such as the installer:
//   node packages/cli/dist/banner.js install|welcome|signed-out [--plain]
// Colours follow the terminal. Plain mode (not a terminal, NO_COLOR) prints no header, unless --plain asks for the
// header's text without colour.
import { cliVersion, header, makeUi, type HeaderInfo } from './ui/index.js';

const args = process.argv.slice(2);
const kind = args.find((a) => !a.startsWith('--')) ?? 'install';
const forcePlain = args.includes('--plain');
const ui = makeUi({ tty: process.stdout.isTTY === true, env: process.env, plain: forcePlain });
const version = cliVersion();
const info: HeaderInfo = kind === 'welcome'
  ? { kind: 'welcome', version, name: 'you', workspace: 'your-workspace' }
  : kind === 'signed-out' ? { kind: 'signed-out', version } : { kind: 'install', version };

if (!ui.plain || forcePlain) process.stdout.write(`${header(ui, info, forcePlain ? 72 : process.stdout.columns || 80).join('\n')}\n`);
