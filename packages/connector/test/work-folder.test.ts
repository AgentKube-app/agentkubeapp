// Harness v2, W4: tools run in a work folder, <data>/sessions/<id>/<folder> ("files" unless the conversation chose another),
// with the conversation's files reachable there by name; files a tool writes at the top of it become the conversation's
// files; each run logs one line without its arguments.
import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkFolder, type FileRef } from '../src/files.js';
import { Runner } from '../src/runner.js';
import { TOOL } from './fake-agentkube.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'akc-work-')); });

const b64 = (s: string) => Buffer.from(s).toString('base64');
const put = (r: Runner, session: string, name: string, text: string) => r.handle('files.put', { session, name, from: 'user', part: 0, parts: 1, data: b64(text) });

// Reads logo.png by name in the work folder, writes poster.txt at its top and notes.md to the out folder; prints the work folder.
const worker = TOOL('work', '```sh\nnode -e "const fs=require(\'fs\'),p=require(\'path\');const w=process.env.AGENTKUBEAPP_WORK_DIR;const logo=fs.readFileSync(p.join(w,\'logo.png\'),\'utf8\');fs.writeFileSync(p.join(w,\'poster.txt\'),\'poster with \'+logo);fs.writeFileSync(p.join(w,\'.hidden\'),\'x\');fs.mkdirSync(p.join(w,\'app\'),{recursive:true});fs.writeFileSync(p.join(w,\'app\',\'index.js\'),\'1\');fs.writeFileSync(p.join(process.env.AGENTKUBEAPP_OUT_DIR,\'notes.md\'),\'n\');console.log(JSON.stringify({work:w}))"\n```', 'kind: command\nargs:\n  secret_word: { type: string, description: A word }\n');

describe('the work folder', () => {
  it('checks folder names', () => {
    expect(checkFolder(undefined)).toBe('files');
    expect(checkFolder('')).toBe('files');
    expect(checkFolder('designs')).toBe('designs');
    expect(checkFolder('projects/site 2/')).toBe('projects/site 2');
    for (const bad of ['..', '../x', '.hidden', 'a/../b', 'out-123', 'a/b/c/d', 'x'.repeat(65), 'a\\b', 5]) expect(() => checkFolder(bad), String(bad)).toThrow(/folder/);
  });

  it('runs tools in sessions/<id>/files with uploads by name; top-level files become drafts; links follow the drafts', async () => {
    const logs: string[] = [];
    const r = new Runner({ dataDir: dir, env: {}, timeoutMs: 20_000, log: (m) => logs.push(m) });
    await r.install({ version: 'v1', files: [{ path: 'tools/work/TOOL.md', content: worker }] });
    await put(r, 's1', 'logo.png', 'LOGO');
    const a = await r.handle('tools.run', { name: 'work', args: { secret_word: 'swordfish' }, session: 's1' }) as { result: { work: string }; files: FileRef[] };
    const work = path.join(dir, 'sessions', 's1', 'files');
    expect(a.result.work).toBe(work);
    expect(a.files.map((f) => [f.name, f.draft]).sort()).toEqual([['notes.md', 1], ['poster.txt', 1]]);
    expect(await fs.readFile(path.join(dir, 'sessions', 's1', 'poster.txt'), 'utf8')).toBe('poster with LOGO');
    // The work folder now reaches every file of the conversation by name; the tool's own subfolder and hidden file stay.
    const entries = (await fs.readdir(work)).sort();
    expect(entries).toEqual(['.hidden', 'app', 'logo.png', 'notes.md', 'poster.txt']);
    for (const n of ['logo.png', 'notes.md', 'poster.txt']) expect((await fs.lstat(path.join(work, n))).isSymbolicLink()).toBe(true);
    expect(await fs.readFile(path.join(work, 'poster.txt'), 'utf8')).toBe('poster with LOGO');
    // One log line per run: tool, time, ok, file count; never the arguments.
    const line = logs.find((l) => l.startsWith('tool work:'))!;
    expect(line).toMatch(/^tool work: \d+ ms, ok, 2 files$/);
    expect(logs.join('\n')).not.toContain('swordfish');
  });

  it('uses the folder the conversation chose, and logs a failed run', async () => {
    const logs: string[] = [];
    const r = new Runner({ dataDir: dir, env: {}, timeoutMs: 20_000, log: (m) => logs.push(m) });
    await r.install({ version: 'v1', files: [{ path: 'tools/work/TOOL.md', content: worker }] });
    await put(r, 's2', 'logo.png', 'L2');
    const a = await r.handle('tools.run', { name: 'work', args: { secret_word: 'x' }, session: 's2', folder: 'designs/june' }) as { result: { work: string } };
    expect(a.result.work).toBe(path.join(dir, 'sessions', 's2', 'designs', 'june'));
    await expect(r.handle('tools.run', { name: 'work', args: { secret_word: 'x' }, session: 's2', folder: '../escape' })).rejects.toThrow(/folder not allowed/);
    await expect(r.handle('tools.run', { name: 'nope', args: {} })).rejects.toThrow(/no tool named/);
    expect(logs.filter((l) => / failed, 0 files$/.test(l))).toHaveLength(2);
  });

  it('a failed tool answers the END of its standard error (~1,500 characters), and the log line notes the exit code (r5a F-D 4)', async () => {
    // A long traceback: 3,000 characters of noise, then the exception on the last line.
    const crash = TOOL('crash', '```sh\nnode -e "process.stderr.write(\'Traceback\\\\n\' + \'x\'.repeat(3000) + \'\\\\nValueError: the real reason\\\\n\'); process.exit(3)"\n```', 'kind: command\nargs:\n  word: { type: string, description: A word }\n');
    const quiet = TOOL('quiet', '```sh\nnode -e "console.log(JSON.stringify({ok:false,error:\'refused\'})); process.exit(2)"\n```', 'kind: command\n');
    const logs: string[] = [];
    const r = new Runner({ dataDir: dir, env: {}, timeoutMs: 20_000, log: (m) => logs.push(m) });
    await r.install({ version: 'v1', files: [{ path: 'tools/crash/TOOL.md', content: crash }, { path: 'tools/quiet/TOOL.md', content: quiet }, { path: 'tools/work/TOOL.md', content: worker }] });
    const e = await r.handle('tools.run', { name: 'crash', args: { word: 'swordfish' }, session: 's4' }).then(() => null, (x: Error) => x);
    expect(e?.message).toMatch(/ValueError: the real reason$/);
    expect(e?.message.length).toBeLessThanOrEqual(1501);
    expect(e?.message.startsWith('…')).toBe(true);
    expect(logs.find((l) => l.startsWith('tool crash:'))).toMatch(/^tool crash: \d+ ms, failed \(exit 3\), 0 files$/);
    // No standard error: the answer is what it printed (a block's JSON line), and the exit code is logged.
    await expect(r.handle('tools.run', { name: 'quiet', args: {}, session: 's4' })).rejects.toThrow('{"ok":false,"error":"refused"}');
    expect(logs.find((l) => l.startsWith('tool quiet:'))).toMatch(/failed \(exit 2\), 0 files$/);
    // Without a session too.
    await expect(r.handle('tools.run', { name: 'crash', args: { word: 'x' } })).rejects.toThrow(/ValueError: the real reason$/);
    expect(logs.join('\n')).not.toContain('swordfish');
    // The work folder's .tmp/ (the captured error, blocks' temporary files) is gone after each run; a tool still works.
    await fs.mkdir(path.join(dir, 'sessions', 's4', 'files', '.tmp', 'x'), { recursive: true });
    await put(r, 's4', 'logo.png', 'L');
    await r.handle('tools.run', { name: 'work', args: { secret_word: 'x' }, session: 's4' });
    expect(await fs.readdir(path.join(dir, 'sessions', 's4', 'files'))).not.toContain('.tmp');
  });

  it('N3: a run that answers ok:false (or a non-zero exit code) with exit 0 is logged as failed, as the console shows it', async () => {
    const soft = TOOL('soft', '```sh\nnode -e "console.log(JSON.stringify({ok:false,error:\'no such order\'}))"\n```', 'kind: command\n');
    const coded = TOOL('coded', '```sh\nnode -e "console.log(JSON.stringify({exit_code:4,stdout:\'\'}))"\n```', 'kind: command\n');
    const fine = TOOL('fine', '```sh\nnode -e "console.log(JSON.stringify({ok:true}))"\n```', 'kind: command\n');
    const logs: string[] = [];
    const r = new Runner({ dataDir: dir, env: {}, timeoutMs: 20_000, log: (m) => logs.push(m) });
    await r.install({ version: 'v1', files: [{ path: 'tools/soft/TOOL.md', content: soft }, { path: 'tools/coded/TOOL.md', content: coded }, { path: 'tools/fine/TOOL.md', content: fine }] });
    // The answers themselves are unchanged (the engine and the console read them); only the log line says failed.
    expect(await r.handle('tools.run', { name: 'soft', args: {}, session: 's5' })).toMatchObject({ result: { ok: false, error: 'no such order' } });
    await r.handle('tools.run', { name: 'coded', args: {}, session: 's5' });
    await r.handle('tools.run', { name: 'fine', args: {}, session: 's5' });
    await r.handle('tools.run', { name: 'soft', args: {} });
    expect(logs.filter((l) => l.startsWith('tool soft:'))).toEqual([expect.stringMatching(/^tool soft: \d+ ms, failed, 0 files$/), expect.stringMatching(/^tool soft: \d+ ms, failed, 0 files$/)]);
    expect(logs.find((l) => l.startsWith('tool coded:'))).toMatch(/^tool coded: \d+ ms, failed \(exit 4\), 0 files$/);
    expect(logs.find((l) => l.startsWith('tool fine:'))).toMatch(/^tool fine: \d+ ms, ok, 0 files$/);
  });

  it('removes links to files the conversation no longer has', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    await put(r, 's3', 'a.txt', 'A');
    const work = await r.sessions.workDir('s3', undefined);
    expect((await fs.readdir(work))).toEqual(['a.txt']);
    await fs.writeFile(path.join(dir, 'sessions', 's3', '.files.json'), JSON.stringify({ files: [] }));
    await r.sessions.link('s3', work);
    expect(await fs.readdir(work)).toEqual([]);
  });
});
