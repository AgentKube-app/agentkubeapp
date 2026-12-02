// A session's files on the connector (phase C, AgentKubeApp's internal notes piece 1): chunked put and get, safe names,
// the 10 MB limit, files.remove, the opt-in retention sweep (AGENTKUBEAPP_FILES_KEEP_DAYS), tools.run with a session making numbered drafts, and work.cancel ending a running tool.
import { describe, it, expect, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, promises as fs, utimesSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FILES, SessionStore, type FileRef } from '../src/files.js';
import { Runner } from '../src/runner.js';
import { filesKeepDays } from '../src/main.js';
import { CONNECTOR_OPERATIONS, WIRE_VERSION } from '../src/wire.js';
import { TOOL } from './fake-agentkube.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'akc-files-')); });

const b64 = (b: Buffer) => b.toString('base64');
const hex = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** Put a buffer in parts of `chunk` bytes, as AgentKubeApp does. */
async function putAll(r: Runner, session: string, name: string, data: Buffer, chunk = FILES.maxChunkBytes, type = 'application/pdf'): Promise<FileRef> {
  const parts = Math.max(1, Math.ceil(data.length / chunk));
  let last: unknown;
  for (let part = 0; part < parts; part++) last = await r.handle('files.put', { session, name, type, from: 'user', part, parts, data: b64(data.subarray(part * chunk, (part + 1) * chunk)) });
  return last as FileRef;
}
async function getAll(r: Runner, session: string, name: string, length = FILES.maxChunkBytes): Promise<{ ref: FileRef; data: Buffer }> {
  const out: Buffer[] = []; let offset = 0; let ref: FileRef | undefined;
  for (;;) {
    const a = await r.handle('files.get', { session, name, offset, length }) as { ref: FileRef; data: string; size: number };
    ref = a.ref; const b = Buffer.from(a.data, 'base64'); out.push(b); offset += b.length;
    if (offset >= a.size || !b.length) break;
  }
  return { ref: ref!, data: Buffer.concat(out) };
}

describe('wire', () => {
  it('adds the files and cancel operations, wire version unchanged', () => {
    expect(CONNECTOR_OPERATIONS).toEqual(expect.arrayContaining(['files.put', 'files.get', 'files.drop', 'files.remove', 'work.cancel']));
    expect(WIRE_VERSION).toBe(2);
  });
});

describe('session files', () => {
  it('puts in parts, writes only after the last one, and gets back in slices', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    const data = Buffer.alloc(9 * 1024 * 1024 + 123); for (let i = 0; i < data.length; i++) data[i] = (i * 31) & 0xff;
    const chunk = 4 * 1024 * 1024;
    // Part 0 alone: nothing is there yet.
    expect(await r.handle('files.put', { session: 's1', name: 'big.pdf', type: 'application/pdf', from: 'user', part: 0, parts: 3, data: b64(data.subarray(0, chunk)) })).toEqual({ part: 0, received: chunk });
    await expect(fs.access(path.join(dir, 'sessions', 's1', 'big.pdf'))).rejects.toThrow();
    await r.handle('files.put', { session: 's1', name: 'big.pdf', type: 'application/pdf', from: 'user', part: 1, parts: 3, data: b64(data.subarray(chunk, 2 * chunk)) });
    const ref = await r.handle('files.put', { session: 's1', name: 'big.pdf', type: 'application/pdf', from: 'user', part: 2, parts: 3, data: b64(data.subarray(2 * chunk)) }) as FileRef;
    expect(ref).toEqual({ name: 'big.pdf', type: 'application/pdf', size: data.length, sha256: hex(data), from: 'user' });
    expect((await fs.readFile(path.join(dir, 'sessions', 's1', 'big.pdf'))).equals(data)).toBe(true);
    const got = await getAll(r, 's1', 'big.pdf', 1024 * 1024);
    expect(got.ref).toEqual(ref);
    expect(got.data.equals(data)).toBe(true);
    // A slice is never more than 4 MB, whatever is asked.
    const big = await r.handle('files.get', { session: 's1', name: 'big.pdf', offset: 0, length: 9e9 }) as { data: string; size: number };
    expect(Buffer.from(big.data, 'base64').length).toBe(FILES.maxChunkBytes);
    expect(big.size).toBe(data.length);
  });

  it('gives a second file of the same name a unique name', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    expect((await putAll(r, 's1', 'note.txt', Buffer.from('one'))).name).toBe('note.txt');
    expect((await putAll(r, 's1', 'note.txt', Buffer.from('two'))).name).toBe('note (2).txt');
    expect((await getAll(r, 's1', 'note (2).txt')).data.toString()).toBe('two');
  });

  it('refuses bad names and sessions, out-of-order parts, and missing files', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    const put = (o: Record<string, unknown>) => r.handle('files.put', { session: 's1', name: 'a.txt', from: 'user', part: 0, parts: 1, data: b64(Buffer.from('x')), ...o });
    for (const name of ['../x', 'a/b', '..', '.files.json', '.hidden', '', 'a\\b', 'a\u0000b', 'x'.repeat(201)]) await expect(put({ name }), JSON.stringify(name)).rejects.toThrow(/name/);
    for (const session of ['../s', 'a/b', '', 'x'.repeat(81), 'a b']) await expect(put({ session }), session).rejects.toThrow(/session/);
    await expect(put({ part: 1, parts: 2 })).rejects.toThrow(/out of order/);
    await expect(put({ data: 'not base64!' })).rejects.toThrow(/base64/);
    await expect(put({ from: 'staff' })).rejects.toThrow(/from/);
    await expect(r.handle('files.get', { session: 's1', name: 'nope.txt' })).rejects.toThrow(/no file named/);
    await expect(r.handle('files.get', { session: '../etc', name: 'passwd' })).rejects.toThrow(/session/);
    // Nothing escaped the sessions folder.
    expect((await fs.readdir(dir)).sort()).toEqual(['sessions']);
  });

  it('refuses a file over 10 MB and keeps nothing of it', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    const chunk = Buffer.alloc(FILES.maxChunkBytes);
    await r.handle('files.put', { session: 's1', name: 'huge.bin', from: 'user', part: 0, parts: 3, data: b64(chunk) });
    await r.handle('files.put', { session: 's1', name: 'huge.bin', from: 'user', part: 1, parts: 3, data: b64(chunk) });
    await expect(r.handle('files.put', { session: 's1', name: 'huge.bin', from: 'user', part: 2, parts: 3, data: b64(chunk) })).rejects.toThrow(/larger than 10 MB/);
    await expect(fs.access(path.join(dir, 'sessions', 's1', '.parts', 'huge.bin'))).rejects.toThrow();
    await expect(fs.access(path.join(dir, 'sessions', 's1', 'huge.bin'))).rejects.toThrow();
    // A single part over 4 MB is refused too.
    await expect(r.handle('files.put', { session: 's1', name: 'p.bin', from: 'user', part: 0, parts: 1, data: b64(Buffer.alloc(FILES.maxChunkBytes + 1)) })).rejects.toThrow(/4 MB/);
  });

  it('drops a session, and the sweep (only when keep days > 0) removes folders untouched that long', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    await putAll(r, 'old', 'a.txt', Buffer.from('a'));
    await putAll(r, 'fresh', 'b.txt', Buffer.from('b'));
    await putAll(r, 'gone', 'c.txt', Buffer.from('c'));
    expect(await r.handle('files.drop', { session: 'gone' })).toEqual({ dropped: true });
    const old = new Date(Date.now() - 7 * FILES.dayMs - 60_000);
    utimesSync(path.join(dir, 'sessions', 'old'), old, old);
    // Off by default: nothing goes.
    expect(await r.sessions.sweep(0)).toBe(0);
    expect(await r.sessions.sweep(30)).toBe(0);
    expect((await fs.readdir(path.join(dir, 'sessions'))).sort()).toEqual(['fresh', 'old']);
    expect(await r.sessions.sweep(7)).toBe(1);
    expect((await fs.readdir(path.join(dir, 'sessions'))).sort()).toEqual(['fresh']);
    // Using a session marks it fresh again.
    utimesSync(path.join(dir, 'sessions', 'fresh'), old, old);
    await getAll(r, 'fresh', 'b.txt');
    expect(await new SessionStore(dir).sweep(7)).toBe(0);
  });

  it('reads AGENTKUBEAPP_FILES_KEEP_DAYS: unset, 0 or junk is off', () => {
    expect(filesKeepDays({})).toBe(0);
    expect(filesKeepDays({ AGENTKUBEAPP_FILES_KEEP_DAYS: '0' })).toBe(0);
    expect(filesKeepDays({ AGENTKUBEAPP_FILES_KEEP_DAYS: 'x' })).toBe(0);
    expect(filesKeepDays({ AGENTKUBEAPP_FILES_KEEP_DAYS: '-3' })).toBe(0);
    expect(filesKeepDays({ AGENTKUBEAPP_FILES_KEEP_DAYS: ' 7 ' })).toBe(7);
  });

  it('files.remove removes named files and their index entries, ignoring unknown names', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    await putAll(r, 's1', 'a.txt', Buffer.from('a'));
    await putAll(r, 's1', 'b.txt', Buffer.from('b'));
    expect(await r.handle('files.remove', { session: 's1', names: ['a.txt', 'nope.txt'] })).toEqual({ removed: ['a.txt'] });
    expect((await r.sessions.list('s1')).map((f) => f.name)).toEqual(['b.txt']);
    await expect(fs.access(path.join(dir, 'sessions', 's1', 'a.txt'))).rejects.toThrow();
    expect((await getAll(r, 's1', 'b.txt')).data.toString()).toBe('b');
    expect(await r.handle('files.remove', { session: 's1', names: [] })).toEqual({ removed: [] });
    expect(await r.handle('files.remove', { session: 'never', names: ['x.txt'] })).toEqual({ removed: [] });
    await expect(r.handle('files.remove', { session: 's1', names: ['../b.txt'] })).rejects.toThrow(/not allowed/);
    await expect(r.handle('files.remove', { session: 's1', names: 'b.txt' })).rejects.toThrow(/list/);
    expect((await r.sessions.list('s1')).map((f) => f.name)).toEqual(['b.txt']);
  });
});

const maker = TOOL('make-flyer', '```sh\nnode -e "const fs=require(\'fs\'),p=require(\'path\');const n=fs.readFileSync(p.join(process.env.AGENTKUBEAPP_SESSION_DIR,\'logo.png\'),\'utf8\');fs.writeFileSync(p.join(process.env.AGENTKUBEAPP_OUT_DIR,\'flyer.png\'),\'flyer from \'+n);fs.mkdirSync(p.join(process.env.AGENTKUBEAPP_OUT_DIR,\'sub\'));fs.writeFileSync(p.join(process.env.AGENTKUBEAPP_OUT_DIR,\'sub\',\'notes.md\'),\'# hi\');console.log(JSON.stringify({made:2}))"\n```', 'kind: command\n');
const sleeper = TOOL('long-build', '```sh\nnode -e "require(\'fs\').writeFileSync(require(\'path\').join(process.env.AGENTKUBEAPP_OUT_DIR,\'partial.txt\'),String(process.pid)); setTimeout(()=>{},60000)"\n```', 'kind: command\n');

describe('tools.run with a session', () => {
  it('runs with the session and out folders, and answers { result, files }; each run is one numbered draft', async () => {
    const r = new Runner({ dataDir: dir, env: {}, timeoutMs: 20_000 });
    await r.install({ version: 'v1', files: [{ path: 'tools/make-flyer/TOOL.md', content: maker }] });
    await putAll(r, 'sess_1', 'logo.png', Buffer.from('LOGO'), undefined, 'image/png');
    const a = await r.handle('tools.run', { name: 'make-flyer', args: {}, session: 'sess_1' }) as { result: unknown; files: FileRef[] };
    expect(a.result).toEqual({ made: 2 });
    expect(a.files).toEqual([
      { name: 'flyer.png', type: 'image/png', size: 15, sha256: hex(Buffer.from('flyer from LOGO')), from: 'agent', draft: 1 },
      { name: 'notes.md', type: 'text/markdown', size: 4, sha256: hex(Buffer.from('# hi')), from: 'agent', draft: 1 },
    ]);
    // Again with the same result (2-3b, C21): the very same files are the conversation's existing ones, no "(2)" copies;
    // the out folders are gone. (A different file of the same name still gets "(2)": previews.test.ts.)
    const b = await r.handle('tools.run', { name: 'make-flyer', args: {}, session: 'sess_1' }) as { files: FileRef[] };
    expect(b.files.map((f) => [f.name, f.draft])).toEqual([['flyer.png', 1], ['notes.md', 1]]);
    expect((await fs.readdir(path.join(dir, 'sessions', 'sess_1'))).filter((n) => n.startsWith('out-'))).toEqual([]);
    expect((await r.sessions.list('sess_1')).map((f) => f.name).sort()).toEqual(['flyer.png', 'logo.png', 'notes.md']);
  });

  it('without a session answers exactly as before', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    await r.install({ version: 'v1', files: [{ path: 'tools/echo/TOOL.md', content: TOOL('echo', '```sh\nnode -e "process.stdin.pipe(process.stdout)"\n```', 'kind: command\nargs:\n  word: { type: string, description: A word }\n') }] });
    expect(await r.handle('tools.run', { name: 'echo', args: { word: 'hi' } })).toEqual({ word: 'hi' });
    await expect(fs.access(path.join(dir, 'sessions'))).rejects.toThrow();
  });

  it('work.cancel ends the running tool and its process group; no drafts are kept', async () => {
    const r = new Runner({ dataDir: dir, env: {}, timeoutMs: 120_000 });
    await r.install({ version: 'v1', files: [{ path: 'tools/long-build/TOOL.md', content: sleeper }] });
    const started = Date.now();
    const run = r.handle('tools.run', { name: 'long-build', args: {}, session: 'stop-me' });
    const outs = async () => (await fs.readdir(path.join(dir, 'sessions', 'stop-me')).catch(() => [] as string[])).filter((n) => n.startsWith('out-'));
    // Wait until the tool has written its partial file (its pid).
    let pid = 0;
    for (let i = 0; i < 100 && !pid; i++) {
      const o = await outs();
      if (o.length) pid = Number(await fs.readFile(path.join(dir, 'sessions', 'stop-me', o[0], 'partial.txt'), 'utf8').catch(() => '0'));
      if (!pid) await new Promise((res) => setTimeout(res, 50));
    }
    expect(pid).toBeGreaterThan(0);
    const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
    expect(alive()).toBe(true);
    expect(await r.handle('work.cancel', { session: 'other' })).toEqual({ cancelled: 0 });
    expect(await r.handle('work.cancel', { session: 'stop-me' })).toEqual({ cancelled: 1 });
    await expect(run).rejects.toThrow('stopped');
    expect(Date.now() - started).toBeLessThan(20_000);
    for (let i = 0; i < 40 && alive(); i++) await new Promise((res) => setTimeout(res, 50));
    expect(alive()).toBe(false);
    expect(await outs()).toEqual([]);
    expect(await r.sessions.list('stop-me')).toEqual([]);
  });
});

describe('R6 S7/S11: clashing draft names', () => {
  it('a draft name moves to the next free draft number; other names get (2)', async () => {
    const { uniqueName } = await import('../src/files.js');
    const taken = new Set(['leads-v1.csv', 'leads-v2.csv', 'photo.png']);
    expect(uniqueName('leads-v1.csv', (n) => taken.has(n))).toBe('leads-v3.csv');
    expect(uniqueName('chart-v1.png', (n) => taken.has(n))).toBe('chart-v1.png');
    expect(uniqueName('photo.png', (n) => taken.has(n))).toBe('photo (2).png');
  });
});
