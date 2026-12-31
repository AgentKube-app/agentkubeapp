// Signing in to an MCP server's company in the terminal: `aka mcp`'s rows, `aka mcp sign-in`, `sign-out`, and the question in
// `aka agent <name> chat`; the screens of design/console-review/mcp-sign-in/parts/cli.html.
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadOrCreateKey, updateConfig } from '@agentkubeapp/core';
import { main, type Io } from '../src/cli.js';
import { stripAnsi } from '../src/ui/index.js';

const URL_ = 'https://www.producthunt.example/oauth/authorize?a=1&b=2'; const PERSON = 'An Owner or Admin has to sign in to Product Hunt.';
const BY = 'Signed in by ana@acme.test, 30 Dec. The sign-in is kept on gateway-1. Every agent in your organization uses it.';
const NEEDED = { state: 'needed', label: 'Sign-in needed', text: 'Some of its tools need you to sign in to Product Hunt.', company: 'Product Hunt', gateway: 'gateway-1', can: { allowed: true, title: 'Sign in' } };
const DONE = { ...NEEDED, state: 'signed-in', label: 'Signed in', text: BY, by: 'ana@acme.test', at: '2026-12-30', can: { allowed: true, title: 'Sign out' } };
let server: Server; let home: string; let seen: string[]; let bodies: unknown[]; let signIn: Record<string, unknown> | undefined; let after: Record<string, unknown> | undefined; let said: string[]; let error: string | undefined; let more: Record<string, unknown> = {}; let untold = '';

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-signin-')); loadOrCreateKey(home); seen = []; bodies = []; signIn = NEEDED; after = DONE; said = []; error = undefined; more = {};
  server = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d)); req.on('end', () => {
      const p = new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/console/, ''); const call = `${req.method} ${p}`; if (!/session|agents/.test(p)) { seen.push(call); if (raw) bodies.push(JSON.parse(raw)); }
      const json = (v: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
      if (call === 'GET /api/actions') return json({ servers: [{ ...more, name: 'producthunt', target: 'https://mcp.producthunt.com/mcp', status: error ? 'error' : 'ok', ...(error ? { error } : {}), tools: [], state: error ? 'needs attention' : 'connected', count: '35 tools', ...(signIn ? { signIn } : {}) }] });
      if (call === 'POST /api/actions/servers/producthunt/sign-in') { signIn = after; return json({ url: URL_, server: 'producthunt', company: 'Product Hunt' }); }
      if (call === 'POST /api/actions/servers') return json({ ok: true, name: 'producthunt', server: {}, path: '.mcp.json', message: 'Added MCP server producthunt' });
      if (call === 'POST /api/actions/reconnect') return json({ message: 'Reconnected', servers: [{ ...more, name: 'producthunt', target: 'https://mcp.producthunt.com/mcp', status: 'error', error, tools: [], state: 'needs attention', count: '0 tools' }] });
      if (call === 'DELETE /api/actions/servers/producthunt/sign-in') { signIn = NEEDED; return json({ ok: true, server: 'producthunt', ...(untold ? { revoked: false, message: untold } : { message: 'Signed out of Product Hunt.' }) }); }
      if (call === 'POST /api/sessions/s1/messages') {
        said.push((JSON.parse(raw) as { text: string }).text); res.writeHead(200, { 'content-type': 'text/event-stream' });
        const ok = signIn?.state === 'signed-in';
        const evs = [{ type: 'action_start', skill: 'producthunt.get_my_account' }, ok ? { type: 'action', skill: 'producthunt.get_my_account', args: {}, result: 'ana' } : { type: 'action', skill: 'producthunt.get_my_account', args: {}, error: 'x', signIn: { server: 'producthunt', company: 'Product Hunt', tool: 'get_my_account' } }, { type: 'text', delta: ok ? 'Here is the account I found.' : 'I can\'t read the account until someone signs in.' }, { type: 'done' }];
        for (const e of evs) res.write(`data: ${JSON.stringify(e)}\n\n`); return res.end();
      }
      if (call === 'POST /api/sessions') return json({ id: 's1' }, 201);
      if (p === '/api/sessions/s1') return json({ id: 's1', agent: 'lead', status: 'active', transcript: [] });
      return json({ error: 'no route' }, 404);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  updateConfig({ base: `http://127.0.0.1:${(server.address() as { port: number }).port}/console`, token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
});
afterEach(() => { server.closeAllConnections(); server.close(); rmSync(home, { recursive: true, force: true }); });
function io(answers: Array<string | null> = [], extra: Partial<Io> = {}) {
  const t = { out_: '', opened: [] as string[], out: (s: string) => { t.out_ += s; }, err: (s: string) => { t.out_ += s; }, ask: async (q: string) => { t.out_ += q; const a = answers.length ? answers.shift()! : null; if (a !== null) t.out_ += `${a}\n`; return a; },
    open: (u: string) => { t.opened.push(u); }, onInterrupt: () => () => undefined, env: { AGENTKUBEAPP_HOME: home } as NodeJS.ProcessEnv, cwd: home, ...extra };
  return t;
}
const aka = async (argv: string[], answers: Array<string | null> = [], extra: Partial<Io> = {}) => { const t = io(answers, { columns: 160, ...extra }); const code = await main(argv, t); return { code, out: stripAnsi(t.out_), opened: t.opened }; };

describe('aka mcp', () => {
  it('a server that needs a key: Key needed, and the two commands that add it; nothing about a sign-in', async () => {
    signIn = undefined; error = 'refused (HTTP 401)'; const keyNeeded = { label: 'Key needed', text: 'producthunt needs a key.', name: 'PRODUCTHUNT_KEY', can: { allowed: true, title: 'Add key' } };
    more = { keyNeeded }; expect((await aka(['mcp'])).out).toBe('  producthunt   https://mcp.producthunt.com/mcp · ● needs attention · 35 tools · Key needed\n\n┃ producthunt needs a key.\n┃ Which header does the key go in?\n┃ Add key: aka mcp add producthunt --url https://mcp.producthunt.com/mcp --header "<header>", then aka gateway secrets set PRODUCTHUNT_KEY\n');
    more = { keyNeeded: { ...keyNeeded, header: 'Authorization: Bearer' } }; const known = (await aka(['mcp'])).out; expect(known).toContain('--header "Authorization: Bearer", then'); expect(known).not.toContain('Which header');
    more = { keyNeeded: { ...keyNeeded, can: { allowed: false, title: 'Add value · needs Owner or Admin (you are Builder)' } } }; const no = (await aka(['mcp'])).out; expect(no).toContain('┃ Add value · needs Owner or Admin (you are Builder)\n'); expect(no).not.toContain('aka mcp add');
    error = 'The key PRODUCTHUNT_KEY has no value on your gateway.'; more = { keyNeeded: { ...keyNeeded, inFile: true } }; expect((await aka(['mcp'])).out).toContain(`· Key needed\n\n┃ ${error}\n`);
  });
  it('aka mcp add asks which header the key goes in, when the server doesn\'t say it', async () => {
    signIn = undefined; error = 'refused (HTTP 401)'; more = { keyNeeded: { label: 'Key needed', text: 'producthunt needs a key.', name: 'PRODUCTHUNT_KEY', can: { allowed: true, title: 'Add key' } } };
    const add = ['mcp', 'add', 'producthunt', '--url', 'https://mcp.producthunt.com/mcp']; const headers = () => bodies.filter((b) => (b as { kind?: string }).kind).map((b) => (b as { header: string }).header);
    const r = await aka(add, ['x-api-key']); expect(r.out).toContain('┃ Which header does the key go in? [Authorization: Bearer] x-api-key\n'); expect(headers()).toEqual(['', 'x-api-key']);
    bodies = []; await aka(add, ['']); expect(headers()).toEqual(['', 'Authorization: Bearer']);
    bodies = []; expect((await aka(add, [], { interactive: false })).out).not.toContain('[Authorization: Bearer]'); expect(headers()).toEqual(['']);
  });
  it('a server that is down shows its error, and no sign-in is claimed', async () => {
    signIn = undefined; error = 'HTTP 503'; expect((await aka(['mcp'])).out).toContain('needs attention · 35 tools · HTTP 503'); expect((await aka(['mcp', 'sign-in', 'producthunt'])).out).toBe('✗ producthunt: HTTP 503\n');
    signIn = { ...NEEDED, state: 'ended', label: 'Sign-in ended' }; expect((await aka(['mcp'])).out).toContain('Sign-in ended · HTTP 503');
  });
  it('the state on the row, and under it what to do', async () => {
    expect((await aka(['mcp'])).out).toBe('  producthunt   https://mcp.producthunt.com/mcp · ● connected · 35 tools · Sign-in needed\n\n┃ Some of its tools need you to sign in to Product Hunt.\n┃ Sign in: aka mcp sign-in producthunt\n');
    signIn = DONE; expect((await aka(['mcp'])).out).toBe(`  producthunt   https://mcp.producthunt.com/mcp · ● connected · 35 tools · Signed in\n\n  ${BY}\n`);
    signIn = { ...NEEDED, state: 'ended', label: 'Sign-in ended', text: 'The sign-in to Product Hunt ended. Sign in again to use its account tools.' }; expect((await aka(['mcp'])).out).toContain('· Sign-in ended\n\n┃ The sign-in to Product Hunt ended.');
    signIn = { ...NEEDED, can: { allowed: false, title: PERSON } }; const o = (await aka(['mcp'])).out; expect(o).toContain(`┃ ${PERSON}\n`); expect(o).not.toContain('aka mcp sign-in');
    signIn = undefined; expect((await aka(['mcp'])).out).toBe('  producthunt   https://mcp.producthunt.com/mcp · ● connected · 35 tools\n');
  });
  it('sign-in opens the company\'s page, waits, and says who and where', async () => {
    const r = await aka(['mcp', 'sign-in', 'producthunt']);
    expect(r).toEqual({ code: 0, opened: [URL_], out: `  Opening your browser…\n  If it doesn't open: ${URL_}\n  Finish signing in there. Waiting…\n  ✓ You're signed in to Product Hunt.\n  ${BY}\n` });
    expect(await aka(['mcp', 'sign-in', 'producthunt'])).toMatchObject({ code: 0, opened: [] }); // already: nothing opens
    signIn = NEEDED; expect(JSON.parse((await aka(['mcp', 'sign-in', 'producthunt', '--json'])).out)).toMatchObject({ url: URL_ });
  });
  it('who may not, no gateway, no sign-in there, not finished', async () => {
    signIn = { ...NEEDED, can: { allowed: false, title: PERSON } }; expect(await aka(['mcp', 'sign-in', 'producthunt'])).toEqual({ code: 1, opened: [], out: `✗ ${PERSON}\n` });
    signIn = { ...NEEDED, can: { allowed: false, title: 'Connect a gateway first. It keeps the sign-in.' } }; expect((await aka(['mcp', 'sign-in', 'producthunt'])).out).toBe('✗ Connect a gateway first. It keeps the sign-in.\n');
    signIn = undefined; expect((await aka(['mcp', 'sign-in', 'producthunt'])).out).toBe('✗ producthunt offers no sign-in.\n'); expect(seen).not.toContain('POST /api/actions/servers/producthunt/sign-in');
    signIn = NEEDED; after = NEEDED; expect(await aka(['mcp', 'sign-in', 'producthunt'])).toMatchObject({ code: 1, out: expect.stringContaining('✗ The sign-in to Product Hunt did not finish.') });
    for (const argv of [['mcp', 'sign-in'], ['mcp', 'sign-out'], ['mcp', 'sign-in', 'nothing']]) expect((await aka(argv)).code).toBe(2);
  });
  it('sign-out asks first', async () => {
    signIn = DONE; expect((await aka(['mcp', 'sign-out', 'producthunt'], ['n'])).code).toBe(1); expect(seen).not.toContain('DELETE /api/actions/servers/producthunt/sign-in');
    expect(await aka(['mcp', 'sign-out', 'producthunt'], ['y'])).toMatchObject({ code: 0, out: '  Every agent in your organization stops using this sign-in.\n  ┃ Sign out of Product Hunt? [y/N] y\n  ✓ Signed out of Product Hunt.\n' });
    expect((await aka(['mcp', 'sign-out', 'producthunt'])).out).toBe('✗ Nobody is signed in to Product Hunt.\n');
    signIn = DONE; untold = 'Signed out here: x'; const o = (await aka(['mcp', 'sign-out', 'producthunt', '--yes'])).out; untold = ''; expect(o).toBe('┃ Signed out here: x\n');
  });
});
describe('aka chat', () => {
  const chat = (answers: Array<string | null>, extra: Partial<Io> = {}) => aka(['agent', 'lead', 'chat'], answers, extra);
  const Q = 'Which Product Hunt account are we using?'; const ASKS = '  ◆ producthunt.get_my_account Sign-in needed\n┃ Product Hunt needs a sign-in before get_my_account can run.\n';
  it('who may signs in there and the tool runs again', async () => {
    const r = await chat([Q, '', null]);
    expect(r.out).toContain(`${ASKS}┃ Sign in now? [Y/n] \n  Opening your browser…\n  If it doesn't open: ${URL_}\n  ✓ You're signed in to Product Hunt.\n`);
    expect(r.out).toMatch(/✓ You're signed in to Product Hunt\.\n +◆ producthunt\.get_my_account ✓\nlead › Here is the account I found\./); expect(r.out).not.toContain('until someone signs in');
    expect(said).toEqual([Q, 'I signed in to Product Hunt. Carry on.']); expect(r.opened).toEqual([URL_]);
  });
  it('no, or not finished: the agent\'s own reply; it is asked once', async () => {
    const r = await chat([Q, 'n', null]); expect(r.out).toContain('Sign in now? [Y/n] n\nlead › I can\'t read the account until someone signs in.'); expect(said).toEqual([Q]);
    after = NEEDED; const s = await chat([Q, 'y', null]); expect(s.out).toContain('✗ The sign-in to Product Hunt did not finish.'); expect(s.out).toContain('until someone signs in'); expect(s.out.match(/Sign in now/g)).toHaveLength(1);
  });
  it('someone who may not, and no terminal: no question', async () => {
    signIn = { ...NEEDED, can: { allowed: false, title: PERSON } }; expect((await chat([Q, null])).out).toContain(`${ASKS}┃ ${PERSON}\nlead › I can't read the account until someone signs in.`);
    signIn = NEEDED; const r = await chat([Q, null], { interactive: false }); expect(r.out).toContain(ASKS); expect(r.out).not.toContain('Sign in now'); expect(r.opened).toEqual([]);
  });
});
