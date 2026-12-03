// An app's sources as the conversation's files: separate files named with their folders (app/src/App.jsx), listed in place
// from the conversation's own folder (never packed into a zip), read, removed and never linked into the work folder.
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, lstatSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkName, SessionStore } from '../src/files.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const store = () => { const d = mkdtempSync(path.join(os.tmpdir(), 'akc-src-')); dirs.push(d); return new SessionStore(d); };
const put = (root: string, files: Record<string, string>) => { for (const [p, t] of Object.entries(files)) { mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); writeFileSync(path.join(root, p), t); } };

describe('file names with folders', () => {
  it('accepts relative paths of safe names; refuses climbing out, hidden parts, out- folders and backslashes', () => {
    for (const n of ['a.txt', 'app/src/App.jsx', 'app/package.json']) expect(checkName(n)).toBe(n);
    for (const n of ['../x', 'app/../x', '.env', 'app/.git/config', 'out-1/x', '/abs', 'app//x', 'a\\b', 'app/ x']) expect(() => checkName(n), n).toThrow();
  });
});

describe('adoptFolder: the sources folder becomes the conversation\'s files in place', () => {
  it('lists each source file under <folder>/, skips installed packages and build output, reads them, keeps them out of the work folder', async () => {
    const s = store();
    const dir = await s.open('s1');
    const work = await s.workDir('s1', undefined);
    put(path.join(dir, 'app'), { 'package.json': '{}', 'index.html': '<div id="root"></div>', 'src/App.jsx': 'App', 'src/main.jsx': 'main', 'vite.config.js': 'cfg', 'node_modules/x/i.js': 'x', 'dist/index.html': 'built', '.env': 'secret' });
    const refs = await s.adoptFolder('s1', 'app', ['files']);
    expect(refs.map((r) => r.name).sort()).toEqual(['app/index.html', 'app/package.json', 'app/src/App.jsx', 'app/src/main.jsx', 'app/vite.config.js']);
    expect(refs.every((r) => r.from === 'agent' && r.draft === 1)).toBe(true);
    expect((await s.list('s1')).map((r) => r.name).sort()).toEqual(refs.map((r) => r.name).sort());
    const got = await s.get({ session: 's1', name: 'app/src/App.jsx' });
    expect(Buffer.from(got.data, 'base64').toString()).toBe('App');
    await s.link('s1', work);
    expect(existsSync(path.join(work, 'app'))).toBe(false);
    // a second run: a changed file gets the new draft, an unchanged one keeps its own, a gone one leaves the list
    writeFileSync(path.join(dir, 'app', 'src', 'App.jsx'), 'App v2');
    rmSync(path.join(dir, 'app', 'vite.config.js'));
    const again = await s.adoptFolder('s1', 'app', ['files'], 2);
    const by = Object.fromEntries(again.map((r) => [r.name, r.draft]));
    expect(by).toEqual({ 'app/index.html': 1, 'app/package.json': 1, 'app/src/App.jsx': 2, 'app/src/main.jsx': 1 });
    expect((await s.list('s1')).map((r) => r.name)).not.toContain('app/vite.config.js');
    // removed like any file
    expect((await s.remove('s1', ['app/src/main.jsx'])).removed).toEqual(['app/src/main.jsx']);
    expect(existsSync(path.join(dir, 'app', 'src', 'main.jsx'))).toBe(false);
  });

  it('refuses the work folder\'s own name, out- folders, a folder that is not there, and a name a file already has', async () => {
    const s = store();
    const dir = await s.open('s2');
    await expect(s.adoptFolder('s2', 'files', ['files'])).rejects.toThrow(/not allowed/);
    await expect(s.adoptFolder('s2', 'out-abc', [])).rejects.toThrow(/not allowed/);
    await expect(s.adoptFolder('s2', '../x', [])).rejects.toThrow(/not allowed/);
    await expect(s.adoptFolder('s2', 'nope', [])).rejects.toThrow(/no sources folder/);
    writeFileSync(path.join(dir, 'link-target'), 'x');
    expect(lstatSync(path.join(dir, 'link-target')).isFile()).toBe(true);
    await expect(s.adoptFolder('s2', 'link-target', [])).rejects.toThrow(/no sources folder/);
  });
});
