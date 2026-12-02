// 2-3b: the gateway's Previews (previews.ts): sites served with containment, site folders packed, conversions with a
// cache and their limits, and C21 (no "(5)" copies of the same file; renamed files reported).
import { mkdtempSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { copyOf, SessionStore } from '../src/files.js';
import { CONVERT_PY, NeedsError, Previews, sitePath, sitesInOut, storedZip, unsafeEntry } from '../src/previews.js';
import { CONNECTOR_OPERATIONS } from '../src/wire.js';
import { withRenamed } from '../src/runner.js';

const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(path.join(os.tmpdir(), 'akc-prev-')); dirs.push(d); return d; };
afterEach(async () => { for (const d of dirs.splice(0)) await fs.rm(d, { recursive: true, force: true }); });

const zip = (files: Record<string, string>) => storedZip(Object.entries(files).map(([name, t]) => ({ name, data: Buffer.from(t) })));
async function withFile(store: SessionStore, session: string, name: string, data: Buffer, from: 'user' | 'agent' = 'user') {
  return store.put({ session, name, part: 0, parts: 1, from, data: data.toString('base64') });
}
function previews(dataDir: string, store: SessionStore, o: Partial<ConstructorParameters<typeof Previews>[0]> = {}) {
  return new Previews({ dataDir, sessions: store, commands: () => [], env: () => ({ PATH: '/usr/bin:/bin' }), prepare: async () => { throw new Error('no network'); }, ...o });
}

describe('previews.site', () => {
  it('serves a site zip by path: index.html, assets, a route falling back to index.html; 404 for a missing asset', async () => {
    const d = tmp(); const store = new SessionStore(d); const p = previews(d, store);
    await withFile(store, 's1', 'app.zip', zip({ 'dist/index.html': '<!doctype html><div id=root></div><script src="/assets/a.js"></script>', 'dist/assets/a.js': 'console.log(1)' }));
    const home = await p.site({ session: 's1', name: 'app.zip', path: '' });
    expect(home).toMatchObject({ path: 'index.html', type: 'text/html; charset=utf-8' });
    expect(Buffer.from(home.data, 'base64').toString()).toContain('id=root');
    expect(await p.site({ session: 's1', name: 'app.zip', path: 'assets/a.js' })).toMatchObject({ path: 'assets/a.js', type: 'text/javascript; charset=utf-8' });
    expect((await p.site({ session: 's1', name: 'app.zip', path: 'about' })).path).toBe('index.html');
    await expect(p.site({ session: 's1', name: 'app.zip', path: 'assets/missing.js' })).rejects.toMatchObject({ status: 404 });
  });
  it('never leaves the archive: ../ in the path is refused, and a zip with a ../ entry is not served at all', async () => {
    const d = tmp(); const store = new SessionStore(d); const p = previews(d, store);
    await withFile(store, 's1', 'ok.zip', zip({ 'index.html': '<html>' }));
    await expect(p.site({ session: 's1', name: 'ok.zip', path: '../../.files.json' })).rejects.toThrow(/not allowed/);
    await expect(p.site({ session: 's1', name: 'ok.zip', path: '%2e%2e/x' })).rejects.toThrow(/not allowed/);
    await withFile(store, 's1', 'evil.zip', zip({ 'index.html': '<html>', '../../escape.txt': 'x' }));
    await expect(p.site({ session: 's1', name: 'evil.zip', path: '' })).rejects.toThrow(/leaves its folder/);
    await expect(p.site({ session: 's1', name: '../s2/app.zip', path: '' })).rejects.toThrow(/not allowed/);
    expect([sitePath('a/./b'), sitePath('a/../b'), sitePath('/x/'), unsafeEntry('C:\\w'), unsafeEntry('a/b')]).toEqual(['a/b', null, 'x/', true, false]);
  });
  it('a zip without index.html is not a site', async () => {
    const d = tmp(); const store = new SessionStore(d); const p = previews(d, store);
    await withFile(store, 's1', 'plain.zip', zip({ 'a.txt': 'x' }));
    await expect(p.site({ session: 's1', name: 'plain.zip', path: '' })).rejects.toThrow(/not a site/);
  });
});

describe('sitesInOut: a built folder in the out folder keeps its folders', () => {
  it('dist/ with index.html becomes dist.zip; other folders are left for adopt', async () => {
    const out = tmp();
    await fs.mkdir(path.join(out, 'dist', 'assets'), { recursive: true });
    await fs.writeFile(path.join(out, 'dist', 'index.html'), '<html>');
    await fs.writeFile(path.join(out, 'dist', 'assets', 'i.js'), 'x');
    await fs.mkdir(path.join(out, 'notes')); await fs.writeFile(path.join(out, 'notes', 'a.txt'), 'a');
    const made = await sitesInOut(out);
    expect(made.map((m) => path.basename(m))).toEqual(['dist.zip']);
    expect((await fs.readdir(out)).sort()).toEqual(['dist.zip', 'notes']);
    const store = new SessionStore(tmp());
    await store.open('s1');
    const renamed: Array<{ from: string; to: string }> = [];
    const refs = await store.adopt('s1', out, renamed);
    expect(refs.map((r) => r.name).sort()).toEqual(['a.txt', 'dist.zip']);
    const p = previews(store.dataDir, store);
    expect((await p.site({ session: 's1', name: 'dist.zip', path: 'assets/i.js' })).path).toBe('assets/i.js');
  });
});

describe('previews.convert', () => {
  it('converts once (in the sandbox, here a stub), then answers from the cache by content; get reads it back', async () => {
    const d = tmp(); const store = new SessionStore(d);
    let runs = 0; let envSeen: Record<string, string> = {};
    const p = previews(d, store, { exec: async (cmd, o) => { runs++; envSeen = o.env; expect(cmd).toBe('python3 -s -c "$AKC_PREVIEW_PY" docx-html in.docx out.html'); await fs.writeFile(path.join(o.cwd, 'out.html'), '<p>hello</p>'); return { code: 0, stderr: '' }; } });
    await withFile(store, 's1', 'report.docx', Buffer.from('PK fake'));
    const a = await p.convert({ session: 's1', name: 'report.docx', converter: 'docx-html' });
    expect(a).toMatchObject({ type: 'text/html', size: 12, cached: false });
    expect(envSeen.AKC_PREVIEW_PY).toBe(CONVERT_PY);
    expect(Object.keys(envSeen).sort()).toEqual(['AKC_PREVIEW_PY', 'LANG', 'PATH']);
    const b = await p.convert({ session: 's1', name: 'report.docx', converter: 'docx-html' });
    expect(b).toMatchObject({ key: a.key, cached: true });
    expect(runs).toBe(1);
    expect(Buffer.from((await p.get({ key: a.key })).data, 'base64').toString()).toBe('<p>hello</p>');
    // the work folder is gone
    expect((await fs.readdir(path.join(store.dir('s1'), '.tmp'))).length).toBe(0);
  });
  it('needs: soffice missing, packages with installs off; a failed or too-long conversion says why', async () => {
    const d = tmp(); const store = new SessionStore(d);
    await withFile(store, 's1', 'deck.pptx', Buffer.from('PK'));
    await expect(previews(d, store).convert({ session: 's1', name: 'deck.pptx', converter: 'office-pdf' })).rejects.toBeInstanceOf(NeedsError);
    await expect(previews(d, store).convert({ session: 's1', name: 'deck.pptx', converter: 'heic-jpeg', packages: { pip: ['pillow-heif==0.18.0'] }, deps: { mode: 'off' } })).rejects.toThrow(/automatic installs are off/);
    await expect(previews(d, store, { exec: async () => ({ code: 1, stderr: 'Traceback\nKeyError: word/document.xml' }) }).convert({ session: 's1', name: 'deck.pptx', converter: 'pptx-html' })).rejects.toThrow(/did not work: KeyError/);
    await expect(previews(d, store).convert({ session: 's1', name: 'deck.pptx', converter: 'rm -rf' })).rejects.toThrow(/converter must be/);
    await expect(previews(d, store).get({ key: '../../etc/passwd' })).rejects.toThrow(/key must be/);
  });
  it('the operations are on the wire', () => {
    expect(CONNECTOR_OPERATIONS).toEqual(expect.arrayContaining(['previews.convert', 'previews.get', 'previews.site']));
  });
});

describe('C21: copies and renames', () => {
  it('the same file made again is not kept as "(2)"; a different one is, and the run hears the new name', async () => {
    const d = tmp(); const store = new SessionStore(d);
    const run = async (name: string, text: string) => { const out = await store.outDir('s1'); await fs.writeFile(path.join(out, name), text); const renamed: Array<{ from: string; to: string }> = []; return { refs: await store.adopt('s1', out, renamed), renamed }; };
    await run('page-home.png', 'A');
    const again = await run('page-home.png', 'A');
    expect(again.refs.map((r) => r.name)).toEqual(['page-home.png']);
    expect(again.renamed).toEqual([]);
    const changed = await run('page-home.png', 'B');
    expect(changed.refs.map((r) => r.name)).toEqual(['page-home (2).png']);
    expect(changed.renamed).toEqual([{ from: 'page-home.png', to: 'page-home (2).png' }]);
    expect((await store.list('s1')).length).toBe(2);
    expect(copyOf('page-home (5).png')).toBe('page-home.png');
    expect(withRenamed({ ok: true }, changed.renamed)).toEqual({ ok: true, files_renamed: 'page-home.png was kept as page-home (2).png' });
  });
});
