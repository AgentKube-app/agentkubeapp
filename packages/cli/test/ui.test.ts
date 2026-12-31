// The look (cli-look-and-feel.md §1, §1a, §4.1): plain mode, colour levels, the header's widths, boxes and the app shell.
import { PassThrough } from 'node:stream';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { updateConfig } from '@agentkubeapp/core';
import { HEADER_WIDTH, LOGO, PUT_BACK, TEXT, statusBar, backgroundOf, contrast, parseBackground, queryBackground, type Background, type Rgb, box, colorLevel, header, headerLine, isPlain, makeUi, paint, runApp, splitLine, stripAnsi, to256, visibleWidth, type HeaderInfo, type SlashItem } from '../src/ui/index.js';
import { main, type Io } from '../src/cli.js';
import { readFileSync } from 'node:fs';

// The CLI's own version (the release sets it in package.json), so a version bump does not break the header tests
const CLI_VERSION = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;

const TTY = { tty: true, env: { COLORTERM: 'truecolor' } as NodeJS.ProcessEnv };

describe('plain mode', () => {
  it('is on when stdout is not a terminal, NO_COLOR is set, or --plain/--json is given', () => {
    expect(isPlain({ tty: false, env: {} })).toBe(true);
    expect(isPlain({ tty: true, env: { NO_COLOR: '1' } })).toBe(true);
    expect(isPlain({ tty: true, env: {}, plain: true })).toBe(true);
    expect(isPlain({ tty: true, env: {} })).toBe(false);
  });
  it('prints no colour codes', () => {
    const p = paint(0);
    expect(p.blue('x') + p.white('y') + p.amber('z')).toBe('xyz');
    expect(header(makeUi({ tty: false, env: {} }), { kind: 'install', version: '0.1.0' }).join('\n')).not.toMatch(/\x1b/);
  });
  it('commands print no header and no colour when not a terminal; the one-line header on a terminal', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'aka-ui-'));
    try {
      updateConfig({ base: 'http://127.0.0.1:9/console', token: 't', org: 'acme', email: 'a@acme.test' }, home);
      const run = async (extra: Partial<Io>, argv: string[]) => {
        let out = ''; let err = '';
        const io: Io = { out: (t) => { out += t; }, err: (t) => { err += t; }, ask: async () => null, open: () => undefined, onInterrupt: () => () => undefined, env: { AGENTKUBEAPP_HOME: home, COLORTERM: 'truecolor' }, ...extra };
        const code = await main(argv, io);
        return { code, out, err };
      };
      const piped = await run({}, ['agent', 'x', 'promote', 'y']);
      expect(piped.code).toBe(2);
      expect(piped.out).toBe('');
      expect(piped.err).toBe('aka promote: not available yet\n');
      const tty = await run({ tty: true }, ['agent', 'x', 'promote', 'y']);
      expect(tty.code).toBe(2);
      expect(stripAnsi(tty.out)).toBe(`▲ AgentKubeApp v${CLI_VERSION} · acme\n\n`);
      expect(tty.err).toMatch(/\x1b\[38;2;/);
      const plainFlag = await run({ tty: true }, ['promote', 'x', 'y', '--plain']);
      expect(plainFlag.out).toBe('');
      expect(plainFlag.err).not.toMatch(/\x1b/);
      const inApp = await run({ tty: true, inApp: true }, ['promote', 'x', 'y']);
      expect(inApp.out).toBe('');
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
});

describe('colour levels', () => {
  it('truecolor with COLORTERM, else 256 with a 256-colour TERM, else 16', () => {
    expect(colorLevel({ tty: true, env: { COLORTERM: 'truecolor' } })).toBe(3);
    expect(colorLevel({ tty: true, env: { COLORTERM: '24bit' } })).toBe(3);
    expect(colorLevel({ tty: true, env: { TERM: 'xterm-256color' } })).toBe(2);
    expect(colorLevel({ tty: true, env: { TERM: 'xterm' } })).toBe(1);
    expect(colorLevel({ tty: false, env: { COLORTERM: 'truecolor' } })).toBe(0);
  });
  it('the brand blue #7f9cf0 at each level', () => {
    expect(paint(3).blue('x')).toBe('\x1b[38;2;127;156;240mx\x1b[0m');
    expect(paint(2).blue('x')).toBe(`\x1b[38;5;${to256([0x7f, 0x9c, 0xf0])}mx\x1b[0m`);
    expect(paint(1).blue('x')).toBe('\x1b[94mx\x1b[0m');
  });
  it('the logo sweeps blue to pink on truecolor and is one blue on 16 colours', () => {
    const tc = header(paint(3), { kind: 'install', version: '0.1.0' })[2];
    const colours = new Set(tc.match(/\x1b\[38;2;[0-9;]+m/g));
    expect(colours.size).toBeGreaterThanOrEqual(13);
    expect(tc).toContain('\x1b[38;2;127;156;240m');
    expect(tc).toContain('\x1b[38;2;244;114;182m');
    const basic = header(paint(1), { kind: 'install', version: '0.1.0' })[2];
    expect(new Set(basic.match(/\x1b\[(?!0m)[0-9;]+m/g))).toEqual(new Set(['\x1b[94m', '\x1b[37m']));
  });
  it('every text colour is easy to read: contrast 4.5:1 or more on dark and on light terminals', () => {
    const backs: Record<Background, Rgb[]> = { dark: [[0, 0, 0], [0x1e, 0x1e, 0x1e], [0x2b, 0x2b, 0x2b]], light: [[0xff, 0xff, 0xff], [0xf5, 0xf5, 0xf5]] };
    for (const bg of ['dark', 'light'] as const) {
      for (const [name, rgb] of Object.entries(TEXT[bg])) {
        for (const back of backs[bg]) expect({ bg, name, ratio: contrast(rgb, back) >= 4.5 }).toEqual({ bg, name, ratio: true });
      }
    }
  });
  it('the brand blue on dark terminals, a deeper shade of it on light ones; names bold in the terminal\'s own colour', () => {
    expect(paint(3, 'dark').blue('x')).toBe('\x1b[38;2;127;156;240mx\x1b[0m');
    expect(paint(3, 'light').blue('x')).toBe('\x1b[38;2;63;99;204mx\x1b[0m');
    expect(paint(3, 'dark').grey('x')).toBe('\x1b[38;2;208;212;218mx\x1b[0m');
    expect(paint(3, 'light').grey('x')).toBe('\x1b[38;2;74;79;87mx\x1b[0m');
    expect(paint(3).white('x')).toBe('\x1b[1mx\x1b[0m');
    expect(makeUi({ tty: true, env: { COLORTERM: 'truecolor', AKA_BACKGROUND: 'light' } }).blue('x')).toContain('38;2;63;99;204');
  });
  it('the background: AKA_BACKGROUND, then COLORFGBG, else dark; the terminal\'s OSC 11 answer read as dark or light', () => {
    expect(backgroundOf({})).toBe('dark');
    expect(backgroundOf({ AKA_BACKGROUND: 'light' })).toBe('light');
    expect(backgroundOf({ COLORFGBG: '0;15' })).toBe('light');
    expect(backgroundOf({ COLORFGBG: '15;0' })).toBe('dark');
    expect(parseBackground('\x1b]11;rgb:ffff/ffff/ffff\x07')).toBe('light');
    expect(parseBackground('\x1b]11;rgb:1e1e/1e1e/1e1e\x1b\\')).toBe('dark');
    expect(parseBackground('nothing')).toBeUndefined();
  });
  it('asks the terminal once and gives up quietly when it does not answer', async () => {
    const { EventEmitter } = await import('node:events');
    const make = (answer?: string) => {
      const input = Object.assign(new EventEmitter(), { isRaw: false, setRawMode: () => undefined, resume: () => undefined, pause: () => undefined });
      const sent: string[] = [];
      const output = { write: (t: string) => { sent.push(t); if (answer) setTimeout(() => input.emit('data', Buffer.from(answer)), 1); } };
      return { input, output, sent };
    };
    const yes = make('\x1b]11;rgb:ffff/ffff/ffff\x07');
    expect(await queryBackground(yes.input, yes.output, 200)).toBe('light');
    expect(yes.sent).toEqual(['\x1b]11;?\x07']);
    const no = make();
    expect(await queryBackground(no.input, no.output, 20)).toBeUndefined();
  });
});

describe('the brand header', () => {
  const kinds: HeaderInfo[] = [
    { kind: 'welcome', version: '0.1.0', name: 'tari', workspace: 'your-workspace', project: 'my-first-project', agents: 3, waiting: 1 },
    { kind: 'welcome', version: '0.1.0', name: 'a-very-long-name-that-does-not-fit-at-all', workspace: 'an-extremely-long-workspace-name-indeed', project: 'p' },
    { kind: 'signed-out', version: '0.1.0' },
    { kind: 'install', version: '0.1.0' },
  ];
  for (const level of [0, 1, 2, 3] as const) {
    for (const h of kinds) {
      it(`${h.kind}${h.kind === 'welcome' && h.agents === undefined ? ' (long names)' : ''} at colour level ${level}: every line exactly 72 columns`, () => {
        const lines = header(paint(level), h, 100);
        expect(lines.length).toBeGreaterThan(5);
        for (const l of lines) expect(visibleWidth(l), stripAnsi(l)).toBe(HEADER_WIDTH);
      });
    }
  }
  it('matches the design: the letters, the version, the tagline, the two columns', () => {
    const t = header(paint(0), kinds[0]).join('\n');
    expect(LOGO.every((r) => [...r].length === 50)).toBe(true);
    expect(t).toBe([
      '╭──────────────────────────────────────────────────────────────────────╮',
      '│                                                                      │',
      '│   ▄▀█ █▀▀ █▀▀ █▄ █ ▀█▀ █▄▀ █ █ █▄▄ █▀▀   ▄▀█ █▀█ █▀█        v0.1.0   │',
      '│   █▀█ █▄█ ██▄ █ ▀█  █  █ █ █▄█ █▄█ ██▄ ▄ █▀█ █▀▀ █▀▀                 │',
      '│   Make any application agentic                                       │',
      '│                                                                      │',
      '│   Welcome back, tari                 │  Get started                  │',
      '│   workspace  your-workspace          │  agent new <name>             │',
      '│   project    my-first-project        │  agent <name> chat            │',
      '│   agents     3  waiting 1            │  connect models               │',
      '│                                                                      │',
      '╰──────────────────────────────────────────────────────────────────────╯',
    ].join('\n'));
  });
  it('the install form', () => {
    expect(header(paint(0), kinds[3])[6]).toBe('│   Install the CLI · 3 steps                                          │');
  });
  it('below 72 columns it is one line', () => {
    expect(header(paint(0), kinds[0], 71)).toEqual(['▲ AgentKubeApp v0.1.0 · your-workspace']);
    expect(header(paint(0), kinds[2], 40)).toEqual(['▲ AgentKubeApp v0.1.0']);
    expect(stripAnsi(headerLine(paint(3), '0.1.0', 'w'))).toBe('▲ AgentKubeApp v0.1.0 · w');
  });
  it('boxes pad every line to the same width, colour codes not counted', () => {
    const p = paint(3);
    const b = box([p.green('ok'), 'plain', ''], { width: 20, border: p.blue });
    for (const l of b) expect(visibleWidth(l)).toBe(20);
  });
});

/** A small VT100 screen: enough of CUP, ED, EL, DECSTBM, DECSC/DECRC, CR, LF and SGR to read what the app draws. */
class Screen {
  rows: string[][]; r = 0; c = 0; top = 0; bottom: number; saved = { r: 0, c: 0 };
  constructor(public w: number, public h: number) { this.rows = Array.from({ length: h }, () => Array(w).fill(' ')); this.bottom = h - 1; }
  write(s: string) {
    // eslint-disable-next-line no-control-regex
    const re = /\x1b\[([0-9;?]*)([A-Za-z])|\x1b([78])|\r|\n|[^\x1b\r\n]/gu;
    for (const m of s.matchAll(re)) {
      const t = m[0];
      if (m[3] === '7') this.saved = { r: this.r, c: this.c };
      else if (m[3] === '8') ({ r: this.r, c: this.c } = this.saved);
      else if (m[2]) {
        const args = (m[1] ?? '').replace('?', '').split(';').map((x) => (x === '' ? NaN : Number(x)));
        const [a, b] = args;
        if (m[2] === 'H') { this.r = (a || 1) - 1; this.c = (b || 1) - 1; }
        else if (m[2] === 'J') { const from = a === 2 ? 0 : this.r; for (let i = from; i < this.h; i++) for (let j = (i === this.r && a !== 2 ? this.c : 0); j < this.w; j++) this.rows[i][j] = ' '; }
        else if (m[2] === 'K') this.rows[this.r].fill(' ');
        else if (m[2] === 'A') this.r = Math.max(this.r <= this.bottom && this.r >= this.top ? this.top : 0, this.r - (a || 1));
        else if (m[2] === 'r') { this.top = (a || 1) - 1; this.bottom = (b || this.h) - 1; this.r = 0; this.c = 0; }
      } else if (t === '\r') this.c = 0;
      else if (t === '\n') { if (this.r === this.bottom) { this.rows.splice(this.top, 1); this.rows.splice(this.bottom, 0, Array(this.w).fill(' ')); } else this.r = Math.min(this.h - 1, this.r + 1); }
      else { if (this.c < this.w) this.rows[this.r][this.c] = t; this.c++; }
    }
  }
  text() { return this.rows.map((r) => r.join('').trimEnd()); }
}

function fakeTerminal(w = 80, h = 30) {
  const screen = new Screen(w, h);
  const input = Object.assign(new PassThrough(), { isTTY: true, raw: [] as boolean[], setRawMode(b: boolean) { this.raw.push(b); } });
  let raw = '';
  const output = { columns: w, rows: h, write: (s: string) => { raw += s; screen.write(s); return true; } };
  return { screen, input, output, raw: () => raw };
}
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
/** How to scroll, on the status bar's right. */
const HINT = 'PgUp/PgDn · wheel: scroll';

describe('the aka app', () => {
  const info: HeaderInfo = { kind: 'welcome', version: '0.1.0', name: 'tari', workspace: 'your-workspace', project: 'my-first-project', agents: 2, waiting: 0 };
  const start = (run: (words: string[], io: Parameters<Parameters<typeof runApp>[0]['run']>[1]) => Promise<number>) => {
    const t = fakeTerminal();
    const ui = makeUi(TTY);
    const done = runApp({ term: { input: t.input, output: t.output }, ui, header: (cols) => header(ui, info, cols), status: () => 'Cloud mode · your-workspace · /help', run });
    return { ...t, done };
  };

  it('keeps the header at the top while a command\'s output scrolls underneath; the input line and status bar stay at the bottom', async () => {
    const ran: string[][] = [];
    const a = start(async (words, io) => { ran.push(words); for (let i = 0; i < 40; i++) io.out(`  line ${i}\n`); return 0; });
    await tick();
    a.input.write('aka agents\r');
    await tick(50);
    const s = a.screen.text();
    expect(ran).toEqual([['agents']]);
    expect(s[0]).toBe('╭──────────────────────────────────────────────────────────────────────╮');
    expect(s[2]).toContain('▄▀█ █▀▀ █▀▀');
    expect(s[6]).toContain('Welcome back, tari');
    expect(s[11]).toBe('╰──────────────────────────────────────────────────────────────────────╯');
    expect(s.join('\n')).toContain('  line 39');
    expect(s.join('\n')).not.toContain('  line 0\n');
    expect(s[26]).toBe('─'.repeat(80));
    expect(s[27]).toBe('›');
    expect(s[28]).toBe('─'.repeat(80));
    expect(s[29]).toBe(statusBar('Cloud mode · your-workspace · /help', HINT, 80));
    a.input.write('\x04');
    expect(await a.done).toBe(0);
  });

  it('shows typed text on the input line; Ctrl-C clears it; a running turn is stopped by Ctrl-C; questions are answered on the input line', async () => {
    let stopped = 0; let answer: string | null = 'unset';
    const a = start(async (_w, io) => {
      const off = io.onInterrupt(() => { stopped++; });
      await tick(40);
      off();
      answer = await io.ask('you › ');
      io.out('bye\n');
      return 0;
    });
    await tick();
    a.input.write('hello');
    await tick();
    expect(a.screen.text()[27]).toBe('› hello');
    a.input.write('\x03');
    await tick();
    expect(a.screen.text()[27]).toBe('›');
    a.input.write('hours-bot chat\r');
    await tick(10);
    a.input.write('\x03');
    await tick(60);
    expect(stopped).toBe(1);
    a.input.write('Are you open?\r');
    await tick();
    expect(answer).toBe('Are you open?');
    expect(a.screen.text().join('\n')).toContain('you › Are you open?\nbye');
    a.input.write('/exit\r');
    expect(await a.done).toBe(0);
  });

  it('/help runs help; an error in a command is shown and the app carries on', async () => {
    const ran: string[][] = [];
    const a = start(async (words) => { ran.push(words); if (words[0] === 'boom') throw new Error('it broke'); return 0; });
    await tick();
    a.input.write('/help\r');
    await tick();
    a.input.write('boom\r');
    await tick();
    expect(ran).toEqual([['help'], ['boom']]);
    expect(a.screen.text().join('\n')).toContain('✗ it broke');
    a.input.write('\x04');
    expect(await a.done).toBe(0);
  });

  it('every command works with a leading /: /agents is agents, / alone lists them, /exit leaves', async () => {
    const ran: string[][] = [];
    const a = start(async (words) => { ran.push(words); return 0; });
    await tick();
    for (const line of ['/agents', '/agent support show', '/', 'inbox']) { a.input.write(`${line}\r`); await tick(); }
    expect(ran).toEqual([['agents'], ['agent', 'support', 'show'], ['help'], ['inbox']]);
    a.input.write('/exit\r');
    expect(await a.done).toBe(0);
  });

  it('restores the terminal on exit: raw mode off, mouse reporting off, the whole screen scrolls again, the cursor shown, the shell screen back', async () => {
    const a = start(async () => 0);
    await tick();
    a.input.write('\x04');
    await a.done;
    expect(a.input.raw).toEqual([true, false]);
    expect(a.raw().startsWith('\x1b[?1049h\x1b[?2004h\x1b[?1000h\x1b[?1006h')).toBe(true);
    expect(PUT_BACK).toBe('\x1b[?1006l\x1b[?1000l\x1b[?2004l\x1b[r\x1b[0m\x1b[?25h\x1b[?1049l');
    expect(a.raw().endsWith(PUT_BACK)).toBe(true);
    // every mode turned on is turned off: mouse (1000, 1006), bracketed paste (2004), alternate screen (1049)
    for (const m of ['1000', '1006', '2004', '1049']) expect(a.raw().lastIndexOf(`\x1b[?${m}l`)).toBeGreaterThan(a.raw().lastIndexOf(`\x1b[?${m}h`));
  });

  it('restores every mode when the input closes and when the app fails while opening', async () => {
    const a = start(async () => 0);
    await tick();
    a.input.end();
    await a.done;
    expect(a.raw().endsWith(PUT_BACK)).toBe(true);
    const t = fakeTerminal();
    const code = await runApp({ term: { input: t.input, output: t.output }, ui: makeUi(TTY), header: () => { throw new Error('no header'); }, status: () => 's', run: async () => 0 });
    expect(code).toBe(1);
    expect(t.raw()).toContain(PUT_BACK);
    expect(t.input.raw).toEqual([true, false]);
  });

  it('a closed input restores the terminal too', async () => {
    const a = start(async () => 0);
    await tick();
    a.input.end();
    expect(await a.done).toBe(0);
    expect(a.input.raw).toEqual([true, false]);
  });

  it('a command can show its own status lines (the chat bar): the results area shrinks, the last line stays visible', async () => {
    let io!: Parameters<Parameters<typeof runApp>[0]['run']>[1];
    let finish!: () => void;
    const a = start(async (_w, x) => { io = x; for (let i = 0; i < 30; i++) x.out(`  line ${i}\n`); x.setStatus(['model default · mode auto', '/ for commands']); await new Promise<void>((r) => (finish = r)); return 0; });
    await tick();
    a.input.write('faq chat\r');
    await tick();
    let s = a.screen.text();
    expect(s[23]).toBe('  line 29');
    expect(s[24]).toBe('');
    expect(s[25]).toBe('─'.repeat(80));
    expect(s[26]).toBe('›');
    expect(s[27]).toBe('─'.repeat(80));
    expect(s[28]).toBe('model default · mode auto');
    expect(s[29]).toBe('/ for commands');
    io.out('  after\n');
    await tick();
    expect(a.screen.text()[22]).toBe('  line 29');
    expect(a.screen.text()[23]).toBe('  after');
    finish();
    await tick();
    s = a.screen.text();
    expect(s[29]).toBe(statusBar('Cloud mode · your-workspace · /help', HINT, 80));
    expect(s[26]).toBe('─'.repeat(80));
    a.input.write('\x04');
    expect(await a.done).toBe(0);
  });

  it('a list is chosen with ↑ ↓ and Enter; Esc answers null', async () => {
    const got: Array<number | null> = [];
    const a = start(async (_w, io) => {
      const labels = ['default', 'opus', 'gpt-5'];
      const render = (i: number, sel: boolean) => `  ${sel ? '❯' : ' '} ${labels[i]}`;
      got.push(await io.pick(3, render, 0));
      got.push(await io.pick(3, render, 2));
      return 0;
    });
    await tick();
    a.input.write('x\r');
    await tick();
    a.input.write('\x1b[B');
    await tick();
    expect(a.screen.text().join('\n')).toContain('    default\n  ❯ opus\n    gpt-5');
    a.input.write('\x1b[B\x1b[B\r');
    await tick();
    a.input.write('\x1b');
    await tick(600);
    expect(got).toEqual([0, null]);
    a.input.write('\x04');
    expect(await a.done).toBe(0);
  });

  it('a start command runs as the app opens; with leave the app closes after it', async () => {
    const t = fakeTerminal();
    const ui = makeUi(TTY);
    const ran: string[][] = [];
    const code = await runApp({ term: { input: t.input, output: t.output }, ui, header: (cols) => header(ui, info, cols), status: () => 's', run: async (w) => { ran.push(w); return 3; }, start: { words: ['faq', 'chat'], leave: true } });
    expect(ran).toEqual([['faq', 'chat']]);
    expect(code).toBe(3);
    expect(t.input.raw).toEqual([true, false]);
  });

  it('splits typed lines like a shell, quotes kept together', () => {
    expect(splitLine('hours-bot run "Are you open?"')).toEqual(['hours-bot', 'run', 'Are you open?']);
    expect(splitLine("build x 'a b' c")).toEqual(['build', 'x', 'a b', 'c']);
    expect(splitLine('  agents  ')).toEqual(['agents']);
  });
});

describe('the aka app: the slash menu and Tab', () => {
  const info: HeaderInfo = { kind: 'welcome', version: '0.1.0', name: 'tari', workspace: 'your-workspace', project: 'my-first-project', agents: 2, waiting: 0 };
  const STATUS = 'Cloud mode · your-workspace · / for commands';
  const item = (words: string, does: string, rest = '', extra: Partial<SlashItem> = {}): SlashItem => ({ words, rest, does, needsArg: !!rest, ...extra });
  const ITEMS: SlashItem[] = [
    item('/help', 'list the commands'), item('/login', 'sign in'), item('/logout', 'sign out'), item('/status', 'the connection'),
    item('/agents', 'list agents'), item('/agent-types', 'the agent types'), item('/agent', 'a conversation', '<name> chat'),
    item('/inbox', 'the items of my teams'), item('/notify', 'post to a channel', '<target> <text>', { notYet: true }), item('/whoami', 'who you are'),
    item('/exit', 'leave'),
  ];
  type RunFn = Parameters<typeof runApp>[0]['run'];
  const start = (run: RunFn, extra: Partial<Parameters<typeof runApp>[0]> = { commands: ITEMS }) => {
    const t = fakeTerminal();
    const ui = makeUi(TTY);
    const done = runApp({ term: { input: t.input, output: t.output }, ui, header: (cols) => header(ui, info, cols), status: () => STATUS, run, ...extra });
    return { ...t, done };
  };
  /** The rows under the input's lower rule. */
  const under = (s: string[]) => { const i = s.lastIndexOf('─'.repeat(80)); return s.slice(i + 1); };
  const inputLine = (s: string[]) => s[s.lastIndexOf('─'.repeat(80)) - 1];

  it('"/" opens the menu in place of the status bar: /help first, 8 rows and "n more"; Esc closes it keeping the text; the status bar comes back', async () => {
    const a = start(async () => 0);
    await tick();
    a.input.write('/');
    await tick();
    let s = a.screen.text();
    expect(inputLine(s)).toBe('› /');
    const rows = under(s);
    expect(rows).toHaveLength(9);
    expect(rows[0]).toMatch(/^ {2}❯ \/help +list the commands$/);
    expect(rows[1]).toMatch(/^ {4}\/login +sign in$/);
    expect(rows[8]).toBe('  3 more');
    expect(s.join('\n')).not.toContain(STATUS);
    a.input.write('\x1b');
    await tick(600);
    s = a.screen.text();
    expect(inputLine(s)).toBe('› /');
    expect(under(s)).toEqual([statusBar(STATUS, HINT, 80)]);
    // the line changes: the menu opens again; Backspace past "/" closes it
    a.input.write('a');
    await tick();
    expect(under(a.screen.text())[0]).toMatch(/❯ \/agents/);
    a.input.write('\x7f\x7f');
    await tick();
    s = a.screen.text();
    expect(inputLine(s)).toBe('›');
    expect(under(s)).toEqual([statusBar(STATUS, HINT, 80)]);
    a.input.write('\x04');
    expect(await a.done).toBe(0);
  });

  it('askHidden: a secret is never drawn, nor kept in the history; Esc answers null; a pasted second line comes with it', async () => {
    const got: Array<string | null> = [];
    const a = start(async (_w, io) => { got.push(await io.askHidden('Value: ')); return 0; });
    await tick();
    const all: string[] = [];
    const typed = async (s: string, ms?: number) => { a.input.write(s); await tick(ms); all.push(a.screen.text().join('\n')); };
    await typed('set\r'); await typed('/made-up'); await typed('\x7fp'); await typed('\r');
    await typed('set\r'); await typed('made-up'); await typed('\x1b', 600);
    await typed('set\r'); await typed('\x1b[200~made\rup\x1b[201~'); await typed('\r');
    await typed('\x1b[A');
    expect(got).toEqual(['/made-up', null, 'made\nup']);
    expect(all.join('\n')).not.toContain('made');
    expect(inputLine(a.screen.text())).toBe('› set');
    a.input.write('\x15\x04');
    expect(await a.done).toBe(0);
  });

  it('drain early: what was typed before the next question is taken off the input line, so Enter alone does not answer it', async () => {
    const got: Array<string | null> = [];
    const a = start(async (_w, io) => { got.push(await io.ask('First? ')); await new Promise((r) => setTimeout(r, 100)); await io.drain('early'); got.push(await io.ask('Second? ')); return 0; });
    await tick();
    a.input.write('go\r'); await tick(); a.input.write('y\ry\r'); await tick(1500);
    expect(a.screen.text().join('\n')).toContain('Second?'); expect(got).toEqual(['y']);
    a.input.write('\r'); await tick(); expect(got).toEqual(['y', '']);
    a.input.write('\x15\x04');
    expect(await a.done).toBe(0);
  });

  it('filters as it is typed: the words first, then forms that start with it, then those that contain it; "no matching command" runs as typed', async () => {
    const ran: string[][] = [];
    const a = start(async (w) => { ran.push(w); return 0; });
    await tick();
    a.input.write('/agent');
    await tick();
    expect(under(a.screen.text()).map((l) => l.trim().replace(/^❯ /, '').split(/\s{2,}/)[0])).toEqual(['/agent <name> chat', '/agents', '/agent-types']);
    a.input.write('\x15/types');
    await tick();
    expect(under(a.screen.text())).toHaveLength(1);
    expect(under(a.screen.text())[0]).toMatch(/❯ \/agent-types/);
    a.input.write('\x15/nothing here');
    await tick();
    expect(under(a.screen.text())).toEqual(['  no matching command']);
    a.input.write('\r');
    await tick();
    expect(ran).toEqual([['nothing', 'here']]);
    expect(under(a.screen.text())).toEqual([statusBar(STATUS, HINT, 80)]);
    a.input.write('\x04');
    expect(await a.done).toBe(0);
  });

  it('with no menu open, ↑ brings back the lines sent before and ↓ goes forward to the line being typed; a recalled /command keeps the menu closed', async () => {
    const ran: string[][] = [];
    const a = start(async (w) => { ran.push(w); return 0; });
    await tick();
    for (const l of ['status', 'agents', 'agents', '/whoami']) { a.input.write(`${l}\r`); await tick(); }
    a.input.write('draf');
    await tick();
    a.input.write('\x1b[A');
    await tick();
    expect(inputLine(a.screen.text())).toBe('› /whoami');
    expect(under(a.screen.text())).toEqual([statusBar(STATUS, HINT, 80)]);
    a.input.write('\x1b[A');
    await tick();
    expect(inputLine(a.screen.text())).toBe('› agents');
    a.input.write('\x1b[A');
    await tick();
    expect(inputLine(a.screen.text())).toBe('› status');
    a.input.write('\x1b[A');
    await tick();
    expect(inputLine(a.screen.text())).toBe('› status');
    a.input.write('\x1b[B\x1b[B\x1b[B');
    await tick();
    expect(inputLine(a.screen.text())).toBe('› draf');
    a.input.write('\x15\x1b[A\r');
    await tick();
    expect(ran.at(-1)).toEqual(['whoami']);
    a.input.write('\x04');
    expect(await a.done).toBe(0);
  });

  it('↑ ↓ move round the list and scroll it; Tab fills the words of a row that needs more; Enter fills it too, and runs a row that needs nothing', async () => {
    const ran: string[][] = [];
    const a = start(async (w) => { ran.push(w); return 0; });
    await tick();
    a.input.write('/');
    await tick();
    a.input.write('\x1b[A');
    await tick();
    // up from the first row: the last one, the list scrolled to it
    let rows = under(a.screen.text());
    expect(rows[7]).toMatch(/❯ \/exit +leave$/);
    expect(rows[0]).toMatch(/^ {4}\/status/);
    a.input.write('\x1b[B');
    await tick();
    expect(under(a.screen.text())[0]).toMatch(/❯ \/help/);
    // a row not available yet says so
    a.input.write('\x15/no');
    await tick();
    rows = under(a.screen.text());
    expect(rows[0]).toMatch(/❯ \/notify <target> <text> +\(not available yet\) post to a channel$/);
    a.input.write('\t');
    await tick();
    a.input.write('x');
    await tick();
    expect(inputLine(a.screen.text())).toBe('› /notify x');
    a.input.write('\x15/age\x1b[B\x1b[B');
    await tick();
    expect(under(a.screen.text())[2]).toMatch(/❯ \/agent <name> chat/);
    a.input.write('\r');
    await tick();
    expect(ran).toEqual([]);
    expect(inputLine(a.screen.text())).toBe('› /agent');
    a.input.write('\x15/ag\r');
    await tick();
    expect(ran).toEqual([['agents']]);
    // "/" alone with Enter still lists the commands (help), as before
    a.input.write('/\r');
    await tick();
    expect(ran).toEqual([['agents'], ['help']]);
    a.input.write('\x04');
    expect(await a.done).toBe(0);
  });

  it('Tab with no menu completes the command words: one match put in, several put in what they share and are listed', async () => {
    const asked: string[][] = [];
    const complete = async (w: string[]) => {
      asked.push(w);
      const all = w.length === 1 ? ['agent', 'agents', 'agent-types', 'status'] : ['support', 'sales', 'new'];
      return all.filter((c) => c.startsWith(w[w.length - 1]));
    };
    const a = start(async () => 0, { commands: ITEMS, complete });
    await tick();
    a.input.write('sta\t');
    await tick();
    expect(inputLine(a.screen.text())).toBe('› status');
    a.input.write('\x15ag\t');
    await tick();
    expect(inputLine(a.screen.text())).toBe('› agent');
    expect(a.screen.text().join('\n')).toContain('agent  agents  agent-types');
    a.input.write('\x15agent s\t');
    await tick();
    expect(inputLine(a.screen.text())).toBe('› agent s');
    expect(a.screen.text().join('\n')).toContain('support  sales');
    a.input.write('u\t');
    await tick();
    expect(inputLine(a.screen.text())).toBe('› agent support');
    expect(asked).toEqual([['sta'], ['ag'], ['agent', 's'], ['agent', 'su']]);
    // with the menu open and no matching row, Tab completes the words after "/"
    a.input.write('\x15/agent su\t');
    await tick();
    expect(inputLine(a.screen.text())).toBe('› /agent support');
    a.input.write('\x15\x04');
    expect(await a.done).toBe(0);
  });

  it('a chat inside the app passes its own list while it asks; the app\'s commands are back when it ends', async () => {
    const answers: Array<string | null> = [];
    const a = start(async (_w, io) => {
      io.setCommands([item('/model', 'choose the model'), item('/attach', 'send a file', '', { needsArg: true }), item('/exit', 'leave')]);
      for (;;) { const l = await io.ask('you › '); answers.push(l); if (l === null || l === '/exit') return 0; }
    });
    await tick();
    a.input.write('x chat\r');
    await tick();
    a.input.write('/');
    await tick();
    expect(under(a.screen.text()).map((l) => l.trim())).toEqual(['❯ /model   choose the model', '/attach  send a file', '/exit    leave']);
    a.input.write('a\r');
    await tick();
    expect(inputLine(a.screen.text())).toBe('› /attach');
    a.input.write('\x15/m\r');
    await tick();
    a.input.write('/ex\r');
    await tick();
    expect(answers).toEqual(['/model', '/exit']);
    a.input.write('/');
    await tick();
    expect(under(a.screen.text())[0]).toMatch(/❯ \/help/);
    a.input.write('\x15\x04');
    expect(await a.done).toBe(0);
  });

  it('by default the menu is the registry\'s (aka help\'s commands) and Tab is the shell completion\'s', async () => {
    const ran: string[][] = [];
    const a = start(async (w) => { ran.push(w); return 0; }, {});
    await tick();
    a.input.write('/whoa');
    await tick();
    expect(under(a.screen.text())[0]).toMatch(/❯ \/whoami +who and where you are/);
    a.input.write('\x15stat\t');
    await tick(100);
    expect(inputLine(a.screen.text())).toBe('› status');
    a.input.write('\x15\x04');
    expect(await a.done).toBe(0);
  });
});

describe('the aka app: scrolling back through the results', () => {
  const info: HeaderInfo = { kind: 'welcome', version: '0.1.0', name: 'tari', workspace: 'your-workspace', project: 'my-first-project', agents: 2, waiting: 0 };
  type RunFn = Parameters<typeof runApp>[0]['run'];
  const start = (run: RunFn) => {
    const t = fakeTerminal();
    const ui = makeUi(TTY);
    const done = runApp({ term: { input: t.input, output: t.output }, ui, header: (cols) => header(ui, info, cols), status: () => 's', run });
    return { ...t, done };
  };
  /** The results area: the rows between the header (12 rows) and the input's upper rule. */
  const area = (s: string[]) => s.slice(12, 26);
  const PGUP = '\x1b[5~'; const PGDN = '\x1b[6~'; const END = '\x1b[F';
  const WHEEL_UP = '\x1b[<64;10;20M'; const WHEEL_DOWN = '\x1b[<65;10;20M';
  const forty: RunFn = async (_w, io) => { for (let i = 0; i < 40; i++) io.out(`  line ${i}\n`); return 0; };

  it('PageUp brings back the lines that scrolled off the top, PageDown goes back down; ↑ still recalls the line sent before', async () => {
    const a = start(forty);
    await tick();
    a.input.write('long\r');
    await tick();
    expect(area(a.screen.text())).not.toContain('  line 0');
    a.input.write(PGUP);
    await tick();
    expect(area(a.screen.text())[0]).toBe('  line 15');
    a.input.write(PGUP + PGUP);
    await tick();
    expect(area(a.screen.text()).slice(0, 2)).toEqual(['› long', '  line 0']);
    // the input line is untouched: ↑ is the history
    a.input.write('\x1b[A');
    await tick();
    expect(a.screen.text()[27]).toBe('› long');
    a.input.write(PGDN + PGDN + PGDN);
    await tick();
    expect(area(a.screen.text())).toContain('  line 39');
    a.input.write('\x15\x04');
    expect(await a.done).toBe(0);
  });

  it('the mouse wheel scrolls three rows a notch; its reports never reach the input line', async () => {
    const a = start(forty);
    await tick();
    a.input.write('long\r');
    await tick();
    expect(area(a.screen.text())[0]).toBe('  line 28');
    a.input.write(WHEEL_UP + WHEEL_UP);
    await tick();
    expect(area(a.screen.text())[0]).toBe('  line 22');
    a.input.write(WHEEL_DOWN);
    await tick();
    expect(area(a.screen.text())[0]).toBe('  line 25');
    expect(a.screen.text()[27]).toBe('›');
    a.input.write('\x04');
    expect(await a.done).toBe(0);
  });

  it('new output while scrolled up keeps the place and shows "↓ N new lines"; End follows the live output again', async () => {
    let io!: Parameters<RunFn>[1]; let finish!: () => void;
    const a = start(async (_w, x) => { io = x; for (let i = 0; i < 30; i++) x.out(`  line ${i}\n`); await new Promise<void>((r) => (finish = r)); return 0; });
    await tick();
    a.input.write('watch\r');
    await tick();
    a.input.write(PGUP);
    await tick();
    const held = area(a.screen.text())[0];
    io.out('  more 1\n  more 2\n  more 3\n');
    await tick();
    let s = area(a.screen.text());
    expect(s[0]).toBe(held);
    expect(s[13]).toBe('  ↓ 3 new lines · End: back to the bottom');
    // the spinner and the counted tool line, while scrolled up, add only the one tool line
    io.out('\r\x1b[K⠋ Builder is thinking · 1s');
    io.out('\r\x1b[K  ◆ ran app-preview-write ✓ ×2\n');
    await tick();
    expect(area(a.screen.text())[13]).toBe('  ↓ 4 new lines · End: back to the bottom');
    a.input.write(END);
    await tick();
    s = area(a.screen.text());
    expect(s.slice(-5)).toEqual(['  more 1', '  more 2', '  more 3', '  ◆ ran app-preview-write ✓ ×2', '']);
    expect(s.join('\n')).not.toContain('new lines');
    finish();
    await tick();
    a.input.write('\x04');
    expect(await a.done).toBe(0);
  });

  it('/keys is still the API keys command, as it is, with options, and from the menu', async () => {
    const ran: string[][] = [];
    const a = start(async (w) => { ran.push(w); return 0; });
    await tick();
    for (const l of ['/keys', '/keys --json', 'keys']) { a.input.write(`${l}\r`); await tick(); }
    expect(ran).toEqual([['keys'], ['keys', '--json'], ['keys']]);
    a.input.write('\x04');
    expect(await a.done).toBe(0);
  });

  it('/shortcuts lists the scrolling keys, the history and the Mac notes, in the results', async () => {
    const ran: string[][] = [];
    const a = start(async (w) => { ran.push(w); return 0; });
    await tick();
    a.input.write('/shortcuts\r');
    await tick();
    expect(ran).toEqual([]);
    for (let i = 0; i < 5; i++) a.input.write(PGUP);
    await tick();
    const shown: string[] = [...area(a.screen.text())];
    for (let i = 0; i < 5; i++) { a.input.write(PGDN); await tick(); shown.push(...area(a.screen.text())); }
    const all = shown.join('\n');
    expect(all).toContain('Keys in the aka screen');
    expect(all).toMatch(/PgUp \/ PgDn +a page up or down/);
    expect(all).toMatch(/mouse wheel +scroll the results up or down/);
    expect(all).toMatch(/↑ \/ ↓ +the lines sent before/);
    expect(all).toContain('Fn+↑ is PgUp');
    expect(all).toContain('Terminal.app');
    expect(all).toContain('iTerm2');
    expect(all).toContain('Hold Option while');
    // nothing is cut inside a word at 80 columns
    expect(all).not.toMatch(/^ck$|^\)$/m);
    a.input.write('\x04');
    expect(await a.done).toBe(0);
  });

  it('a pick list still moves with ↑ ↓ when the results have scrolled', async () => {
    const got: Array<number | null> = [];
    const a = start(async (_w, io) => {
      for (let i = 0; i < 30; i++) io.out(`  line ${i}\n`);
      got.push(await io.pick(3, (i, sel) => `  ${sel ? '❯' : ' '} ${['default', 'opus', 'gpt-5'][i]}`, 0));
      return 0;
    });
    await tick();
    a.input.write('x\r');
    await tick();
    a.input.write('\x1b[B');
    await tick();
    expect(area(a.screen.text()).join('\n')).toContain('    default\n  ❯ opus\n    gpt-5');
    a.input.write('\r');
    await tick();
    expect(got).toEqual([1]);
    a.input.write('\x04');
    expect(await a.done).toBe(0);
  });

  it('the status bar says how to scroll on its right; a narrow bar keeps its own text', () => {
    expect(statusBar('Cloud mode', HINT, 50)).toBe(`Cloud mode${' '.repeat(49 - 10 - HINT.length)}${HINT}`);
    expect(statusBar('Cloud mode · your-workspace', HINT, 40)).toBe('Cloud mode · your-workspace');
  });
});
