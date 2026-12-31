// `aka gateway secrets set NAME`: the value typed hidden or piped, locked here, never an argument, never printed.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadOrCreateKey, updateConfig } from '@agentkubeapp/core';
import { newSealKeyPair, openSealedValue, type SealKeyPair } from '@agentkubeapp/spec';
import { main, type Io } from '../src/cli.js';
import { lineReader } from '../src/lines.js';
import { gatewayCommand } from '../src/commands/gateway.js';

const VALUE = 'made-up # value';
let home: string; let pair: SealKeyPair; let posts: Array<Record<string, unknown>>; let gateways: unknown[]; let address: unknown;
beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-set-')); pair = await newSealKeyPair(); posts = [];
  address = undefined;
  gateways = [{ id: 'o.1', label: 'one', sealKey: pair.publicKey, sealAt: 1_700_000_000_000 }];
  loadOrCreateKey(home); updateConfig({ base: 'http://x', token: 'tok', org: 'o', email: 'a@acme.test' }, home);
});
afterEach(() => rmSync(home, { recursive: true, force: true }));
function io(value: string | null, over: Partial<Io> = {}) {
  const o = {
    text: '', asked: [] as string[],
    out: (t: string) => { o.text += t; }, err: (t: string) => { o.text += t; }, ask: async () => '2', askHidden: async (p: string) => { o.asked.push(p); return value; },
    open: () => undefined, onInterrupt: () => () => undefined, env: { AGENTKUBEAPP_HOME: home } as NodeJS.ProcessEnv,
    fetch: (async (_u: unknown, init?: RequestInit) => {
      if (init?.method === 'POST' && String(_u).endsWith('/secrets')) { posts.push(JSON.parse(String(init.body))); return Response.json({ ok: true, name: 'A_KEY', source: '.env', gateway: { id: 'o.1', label: 'one' }, message: 'A_KEY is set on one.', shadowed: true, note: 'that one wins' }); }
      return Response.json({ keys: [{ name: 'A_KEY', status: 'missing', usedBy: [], source: null, address }], org: 'o', connector: { id: 'o.1', label: 'one', version: '4' }, gateways });
    }) as typeof fetch,
    ...over,
  };
  return o;
}

describe('aka gateway secrets set', () => {
  it('sends only the locked value and prints neither it nor the lock', async () => {
    const o = io(VALUE);
    expect([await main(['gateway', 'secrets', 'set', 'A_KEY'], o), o.text]).toEqual([0, expect.stringContaining('A_KEY is set on one.')]);
    expect(o.text).toContain('Locked on this machine. Only your gateway can open it.');
    expect(o.text).toContain('that one wins');
    expect(o.asked.join()).toContain('Value for A_KEY (hidden):');
    expect(await openSealedValue(posts[0].sealed as never, pair, { org: 'o', gateway: 'o.1', name: 'A_KEY' })).toBe(VALUE);
    expect(o.text + JSON.stringify(posts)).not.toContain('made-up');
  });
  it('a value as an argument is refused and not repeated; nothing is asked or sent', async () => {
    for (const argv of [['set', 'A_KEY', VALUE], ['set', 'A_KEY', '--value', VALUE], [VALUE], ['set']]) {
      const o = io(VALUE);
      expect(await main(['gateway', 'secrets', ...argv], o)).toBe(2);
      expect(o.text).not.toContain('made-up');
      expect(o.asked).toEqual([]);
    }
    expect(posts).toEqual([]);
  });
  it('a name the scan does not list, no value, a pasted second line, an older gateway: refused, nothing sent', async () => {
    expect(await main(['gateway', 'secrets', 'set', 'OTHER'], io(VALUE))).toBe(1);
    expect(await main(['gateway', 'secrets', 'set', 'A_KEY'], io(''))).toBe(1);
    expect(await main(['gateway', 'secrets', 'set', 'A_KEY'], io(`${VALUE}\nx`))).toBe(1);
    gateways = [{ id: 'o.1', label: 'one' }];
    const o = io(VALUE);
    expect(await main(['gateway', 'secrets', 'set', 'A_KEY'], o)).toBe(1);
    expect(o.text).toContain('one needs an update');
    expect(posts).toEqual([]);
  });
  it('several gateways: --name, or the number asked; piped without --name is refused', async () => {
    gateways = [{ id: 'o.1', label: 'one', sealKey: pair.publicKey, sealAt: 1_700_000_000_000 }, { id: 'o.2', label: 'two', sealKey: pair.publicKey, sealAt: 1_700_000_000_000 }];
    expect(await main(['gateway', 'secrets', 'set', 'A_KEY'], io(VALUE))).toBe(0);
    expect(await main(['gateway', 'secrets', 'set', 'A_KEY', '--name', 'one'], io(VALUE))).toBe(0);
    expect(posts.map((p) => p.gateway)).toEqual(['o.2', 'o.1']);
    expect(await main(['gateway', 'secrets', 'set', 'A_KEY'], io(VALUE, { interactive: false }))).toBe(1);
  });
  it('--confirm-address shows the old and the new address and asks; only a person\'s yes sends it, without a value', async () => {
    address = { server: 'crm', address: 'https://new.example', kept: 'https://old.example', confirm: true };
    const argv = ['gateway', 'secrets', 'set', 'A_KEY', '--confirm-address'];
    const list = io(null); expect(await main(['gateway', 'secrets'], list)).toBe(0);
    for (const s of ['crm has a new address. Its key is not sent there until you confirm it.', 'Old: https://old.example', 'New: https://new.example', 'aka gateway secrets set A_KEY --confirm-address']) expect(list.text).toContain(s);
    const no = io(null, { ask: async () => 'n' }); expect(await main(argv, no)).toBe(1); expect(no.text).toContain('Nothing changed.');
    // there is no --yes for it, and a run without a terminal can't
    expect(await main([...argv, '--yes'], io(null, { ask: async () => '' }))).not.toBe(0);
    expect(await main(argv, io(null, { interactive: false, ask: async () => 'y' }))).toBe(1);
    expect(posts).toEqual([]);
    const questions: string[] = [];
    const yes = io(null, { ask: async (q: string) => { questions.push(q); return 'y'; } }); expect(await main(argv, yes)).toBe(0);
    expect(questions.join()).toContain('Send A_KEY to https://new.example?');
    expect(yes.text).toContain('Old: https://old.example'); expect(yes.asked).toEqual([]);
    expect(posts).toEqual([{ name: 'A_KEY', address: 'https://new.example' }]);
    address = { server: 'crm', address: 'https://new.example', kept: 'https://new.example' };
    const none = io(null, { ask: async () => 'y' }); expect(await main(argv, none)).toBe(1); expect(none.text).toContain('There is no new address to confirm for A_KEY.');
  });
  it('a value for an MCP server\'s key: says the one address first', async () => {
    address = { server: 'crm', address: 'https://crm.example' };
    const o = io(VALUE); expect(await main(['gateway', 'secrets', 'set', 'A_KEY'], o)).toBe(0);
    expect(o.text).toContain('Can only be sent to https://crm.example'); expect(posts[0].address).toBe('https://crm.example');
  });
  it('the MCP door cannot set one', async () => {
    const o = io(VALUE);
    const ctx = { ui: (await import('../src/ui/index.js')).makeUi({ tty: false, env: {} }), io: o, dir: home, base: 'http://x', cfg: {}, needSignIn: () => undefined, sdk: () => { throw new Error('not reached'); }, words: ['gateway', 'secrets', 'set', 'A_KEY'], flags: { 'in-process': true } };
    expect(await gatewayCommand(ctx as never)).toBe(1);
    expect(o.asked).toEqual([]);
    expect(o.text).toContain('A value is never given to an app or a chat.');
    address = { server: 'crm', address: 'https://new.example', confirm: true };
    expect(await gatewayCommand({ ...ctx, flags: { ...ctx.flags, 'confirm-address': true } } as never)).toBe(1);
    expect(posts).toEqual([]);
  });
});

describe('typing it hidden (lines.ts)', () => {
  const tty = () => { const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => undefined }); let shown = ''; const out = Object.assign(new Writable({ write(c, _e, cb) { shown += String(c); cb(); } }), { columns: 80, isTTY: true }); return { input, out, shown: () => shown }; };
  it('a terminal shows the prompt only, keeps no history, and types normally after', async () => {
    const t = tty(); const r = lineReader(t.input, t.out, true);
    const p = r.askHidden('Value: '); t.input.write(`${VALUE}\r`);
    expect(await p).toBe(VALUE);
    expect(t.shown()).toBe('Value: \n');
    expect((r.rl as unknown as { history: string[] }).history).toEqual([]);
    const q = r.ask('Name: '); t.input.write('seen\r');
    expect(await q).toBe('seen');
    expect(t.shown()).toContain('seen');
    expect(t.shown()).not.toContain('made-up');
    r.rl.close();
  });
  it('a pasted second line comes with it (so it is refused); piped: all of it, one trailing line end dropped', async () => {
    const t = tty(); const r = lineReader(t.input, t.out, true);
    const p = r.askHidden('Value: '); t.input.write('a\rb\r');
    expect(await p).toBe('a\nb'); r.rl.close();
    for (const [typed, got] of [[`${VALUE}\n`, VALUE], [VALUE, VALUE], ['a\nb\n', 'a\nb'], ['', null]] as const) {
      const input = new PassThrough(); const s = tty(); const l = lineReader(input, s.out, false);
      const v = l.askHidden(''); input.end(typed);
      expect(await v).toBe(got);
      expect(s.shown()).toBe('');
    }
  });
});
