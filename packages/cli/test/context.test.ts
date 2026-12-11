// The small helpers every command shares (commands/context.ts): failed, confirm, readLocal, the SDK factory.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentKubeApp, ApiError, loadOrCreateKey } from '@agentkubeapp/core';
import { UsageError, cliSdk, confirm, failed, readLocal, type Ctx } from '../src/commands/context.js';
import { makeUi } from '../src/ui/index.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'aka-ctx-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

function ctx(o: { yes?: boolean; answers?: Array<string | null>; cwd?: string } = {}): Ctx & { stdout: string; stderr: string; asked: string[] } {
  const answers = [...(o.answers ?? [])];
  const c = {
    stdout: '', stderr: '', asked: [] as string[],
    words: [], flags: o.yes ? { yes: true } : {}, ui: makeUi({ tty: false, env: {} }), cfg: {}, base: 'http://x', dir,
    sdk: () => { throw new Error('no sdk'); }, needSignIn: () => undefined, usage: (m: string) => new UsageError(m),
  } as unknown as Ctx & { stdout: string; stderr: string; asked: string[] };
  c.io = {
    out: (t: string) => { c.stdout += t; }, err: (t: string) => { c.stderr += t; },
    ask: async (p: string) => { c.asked.push(p); return answers.length ? answers.shift()! : null; },
    open: () => undefined, onInterrupt: () => () => undefined, env: {}, ...(o.cwd ? { cwd: o.cwd } : {}),
  } as Ctx['io'];
  return c;
}

describe('failed', () => {
  it('prints the server\'s text and each diagnostic, exit 1', () => {
    const c = ctx();
    expect(failed(c, new ApiError(422, 'Not saved', { diagnostics: [{ message: 'name is missing' }, { line: 3, message: 'bad pick' }] }))).toBe(1);
    expect(c.stderr).toBe('✗ Not saved\n  ┃ name is missing\n  ┃ bad pick\n');
  });
  it('with lineNumbers, a diagnostic\'s line first', () => {
    const c = ctx();
    failed(c, new ApiError(422, 'Not saved', { diagnostics: [{ line: 3, message: 'bad pick' }, { message: 'no line' }] }), { lineNumbers: true });
    expect(c.stderr).toBe('✗ Not saved\n  ┃ Line 3: bad pick\n  ┃ no line\n');
  });
  it('no diagnostics: the text alone', () => {
    const c = ctx();
    failed(c, new ApiError(403, 'Not allowed'));
    expect(c.stderr).toBe('✗ Not allowed\n');
  });
  it('a signed-out answer or another error goes to main()', () => {
    expect(() => failed(ctx(), new ApiError(401, 'signed out'))).toThrow('signed out');
    expect(() => failed(ctx(), new Error('boom'))).toThrow('boom');
  });
});

describe('confirm', () => {
  it('y or yes is yes; anything else, or no answer, is no', async () => {
    for (const [a, want] of [['y', true], ['YES', true], [' yes ', true], ['n', false], ['', false], ['yeah', false], [null, false]] as const) {
      expect(await confirm(ctx({ answers: [a] }), 'Remove?')).toBe(want);
    }
  });
  it('asks with [y/N]; --yes answers without asking', async () => {
    const c = ctx({ answers: ['y'] });
    await confirm(c, 'Remove?');
    expect(c.asked).toEqual(['  ┃ Remove? [y/N] ']);
    const y = ctx({ yes: true });
    expect(await confirm(y, 'Remove?')).toBe(true);
    expect(y.asked).toEqual([]);
  });
  it('always: asked even with --yes', async () => {
    const c = ctx({ yes: true, answers: ['n'] });
    expect(await confirm(c, 'Seccomp sandbox?', { default: true, loose: true, always: true })).toBe(false);
    expect(c.asked).toEqual(['  ┃ Seccomp sandbox? [Y/n] ']);
  });
  it('a yes default: [Y/n], Enter is yes', async () => {
    expect(await confirm(ctx({ answers: [''] }), 'Keep?', { default: true })).toBe(true);
    expect(await confirm(ctx({ answers: ['n'] }), 'Keep?', { default: true })).toBe(false);
    expect(await confirm(ctx({ answers: ['maybe'] }), 'Keep?', { default: true })).toBe(false);
    expect(await confirm(ctx({ answers: [''] }), 'Keep?', { default: false })).toBe(false);
  });
  it('loose: any answer starting with y (with a yes default, any not starting with n)', async () => {
    expect(await confirm(ctx({ answers: ['Yeah'] }), 'Switch?', { loose: true })).toBe(true);
    expect(await confirm(ctx({ answers: [''] }), 'Switch?', { loose: true })).toBe(false);
    expect(await confirm(ctx({ answers: ['maybe'] }), 'Sandbox?', { loose: true, default: true })).toBe(true);
    expect(await confirm(ctx({ answers: ['No'] }), 'Sandbox?', { loose: true, default: true })).toBe(false);
  });
  it('hint in place of [y/N]; no: printed when the answer is no', async () => {
    const c = ctx({ answers: ['n'] });
    expect(await confirm(c, 'Disconnect?', { hint: '(gw-1) [y/N]', no: 'Nothing changed.' })).toBe(false);
    expect(c.asked).toEqual(['  ┃ Disconnect? (gw-1) [y/N] ']);
    expect(c.stdout).toBe('  Nothing changed.\n');
  });
});

describe('readLocal', () => {
  it('reads the file, or a usage mistake in the command\'s words', () => {
    writeFileSync(path.join(dir, 'a.txt'), 'hello');
    expect(readLocal(ctx(), path.join(dir, 'a.txt'))).toBe('hello');
    expect(() => readLocal(ctx(), 'nofile')).toThrow(UsageError);
    expect(() => readLocal(ctx(), 'nofile')).toThrow(/^Cannot read nofile$/);
    expect(() => readLocal(ctx(), 'nofile', { message: "Can't read nofile." })).toThrow(/^Can't read nofile\.$/);
  });
  it('cwd: from the person\'s folder; base64: the bytes', () => {
    writeFileSync(path.join(dir, 'b.bin'), Buffer.from([1, 2, 3]));
    expect(readLocal(ctx({ cwd: dir }), 'b.bin', { cwd: true, base64: true })).toBe('AQID');
  });
});

describe('cliSdk', () => {
  it('makes the SDK with the saved token and this machine\'s key', () => {
    loadOrCreateKey(dir);
    const api = cliSdk({ dir, base: 'http://x/console', cfg: { token: 'tok' }, project: 'p' });
    expect(api).toBeInstanceOf(AgentKubeApp);
    expect(api.client.project).toBe('p');
  });
  it('passes the saved org through (members and groups use its account routes)', () => {
    loadOrCreateKey(dir);
    const api = cliSdk({ dir, base: 'http://x/console', cfg: { token: 'tok', org: 'acme' }, org: 'acme' });
    expect(api.client.org).toBe('acme');
  });
});
