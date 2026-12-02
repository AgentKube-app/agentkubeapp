// 2-3b: FileRenderers detection and the renderer list.
import { describe, expect, it } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { detectFile, mergeRenderers, parseRenderers, renderersFor, shippedRenderers, siteRoot, splitFrontMatter, unsafeZipPath, zipNames, FILE_RENDERERS_YAML, viewNote } from '../src/index.js';

/** A small zip (stored or deflated) from name → text. */
export function makeZip(files: Record<string, string>, deflate = false): Uint8Array {
  const locals: Buffer[] = []; const central: Buffer[] = []; let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text); const body = deflate ? deflateRawSync(data) : data; const n = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(deflate ? 8 : 0, 8); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(deflate ? 8 : 0, 10); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, n, body); central.push(ch, n); offset += 30 + n.length + body.length;
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}
const te = (s: string) => new TextEncoder().encode(s);

describe('detectFile: the content decides, the name is a hint', () => {
  it('a .txt that is binary is not text', () => {
    const d = detectFile('notes.txt', new Uint8Array([0, 1, 2, 3, 0xff, 0x00, 0x10, 0x80]));
    expect(d.type).toBe('application/octet-stream');
    expect(d.text).toBe(false);
    expect(d.mismatch).toMatch(/the name says \.txt/);
  });
  it('an .md with front matter is markdown with frontMatter', () => {
    const d = detectFile('0001-database.md', te('---\ntitle: Use Postgres\nstatus: accepted\n---\n# Decision\n'));
    expect(d).toMatchObject({ type: 'text/markdown', text: true, frontMatter: true, language: 'markdown', encoding: 'utf-8' });
    expect(splitFrontMatter('---\ntitle: Use Postgres\n---\n# D\n')).toEqual({ front: [['title', 'Use Postgres']], body: '# D\n' });
  });
  it('an SVG is found by its content, whatever its name', () => {
    expect(detectFile('logo.txt', te('<?xml version="1.0"?>\n<!-- x -->\n<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')).type).toBe('image/svg+xml');
  });
  it('code by extension; bicep, tf, cs, py', () => {
    expect(detectFile('main.bicep', te('param x string\n'))).toMatchObject({ type: 'text/x-bicep', language: 'bicep' });
    expect(detectFile('main.tf', te('resource "a" "b" {}\n')).language).toBe('hcl');
    expect(detectFile('Program.cs', te('class A {}\n')).language).toBe('csharp');
    expect(detectFile('run.py', te('print(1)\n')).type).toBe('text/x-python');
  });
  it('magic bytes: pdf, png, jpeg, mp4, webm, mp3, heic', () => {
    expect(detectFile('x.bin', te('%PDF-1.7\n')).type).toBe('application/pdf');
    expect(detectFile('x', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])).type).toBe('image/png');
    expect(detectFile('x', new Uint8Array([0xff, 0xd8, 0xff, 0xe0])).type).toBe('image/jpeg');
    expect(detectFile('clip.dat', new Uint8Array([0, 0, 0, 0x20, ...te('ftypisom'), 0, 0])).type).toBe('video/mp4');
    expect(detectFile('photo', new Uint8Array([0, 0, 0, 0x18, ...te('ftypheic')])).type).toBe('image/heic');
    expect(detectFile('x', new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])).type).toBe('video/webm');
    expect(detectFile('x', te('ID3\u0003')).type).toBe('audio/mpeg');
  });
  it('zips: Word, a site, a site one folder down, a plain archive', () => {
    expect(detectFile('r.zip', makeZip({ '[Content_Types].xml': '<x/>', 'word/document.xml': '<w/>' })).type).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    expect(detectFile('s.zip', makeZip({ 'index.html': '<html></html>', 'assets/a.js': '1' }))).toMatchObject({ type: 'application/x-site+zip', site: '' });
    expect(detectFile('s.zip', makeZip({ 'dist/index.html': '<html></html>', 'dist/assets/a.js': '1' }))).toMatchObject({ type: 'application/x-site+zip', site: 'dist/' });
    expect(detectFile('app.zip', makeZip({ 'package.json': '{}', 'src/main.jsx': '', 'dist/index.html': '<html>', 'dist/assets/i.js': '' })).site).toBe('dist/');
    expect(detectFile('a.zip', makeZip({ 'a.txt': 'x', 'b/c.txt': 'y' })).type).toBe('application/zip');
  });
  it('a zip with ../ paths is never a site, and its unsafe entries are counted', () => {
    const z = makeZip({ 'index.html': '<html>', '../evil.sh': 'rm -rf /' });
    const d = detectFile('s.zip', z);
    expect(d.type).toBe('application/zip');
    expect(d.zip).toEqual({ entries: 2, unsafe: 1 });
    expect(zipNames(z).find((n) => n.name === '../evil.sh')?.unsafe).toBe(true);
    expect([unsafeZipPath('/etc/passwd'), unsafeZipPath('C:/x'), unsafeZipPath('a/../../b'), unsafeZipPath('a/b.txt')]).toEqual([true, true, true, false]);
    expect(siteRoot([{ name: 'readme.md' }])).toBeNull();
  });
});

describe('the renderer list', () => {
  it('the shipped list parses without problems and ends with download', () => {
    const f = parseRenderers(FILE_RENDERERS_YAML, 'shipped');
    expect(f.problems).toEqual([]);
    expect(f.entries.at(-1)?.id).toBe('download');
    expect(renderersFor(f.entries, 'text/x-python').map((r) => r.id)).toEqual(['code', 'download']);
    expect(renderersFor(f.entries, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document').map((r) => r.id)).toEqual(['office-pdf', 'docx-html', 'download']);
    expect(renderersFor(f.entries, 'video/mp4')[0]).toMatchObject({ id: 'video', kind: 'video', mode: 'as-is' });
  });
  it('an organization can add, replace and turn off renderers, never give a command', () => {
    const org = parseRenderers('renderers:\n  - { id: plain-md, types: [text/markdown], mode: as-is, kind: text }\n  - { id: evil, types: ["*"], mode: convert, converter: "sh -c rm", kind: html }\noff: [office-pdf, download]\n', 'org');
    expect(org.problems[0]).toMatch(/evil: converter/);
    const list = mergeRenderers(shippedRenderers(), org);
    expect(renderersFor(list, 'text/markdown')[0].id).toBe('plain-md');
    expect(list.some((r) => r.id === 'office-pdf')).toBe(false);
    expect(list.at(-1)?.id).toBe('download');
  });
  it('needs.pypi takes exact versions only', () => {
    expect(parseRenderers('renderers:\n  - { id: h, types: [image/heic], mode: convert, converter: heic-jpeg, kind: image, needs: { pypi: [pillow-heif] } }\n', 'org').problems[0]).toMatch(/exact versions/);
  });
  it('the download note says the size and type', () => {
    expect(viewNote('download', { size: 2048, type: 'application/octet-stream' })).toBe('No preview for this kind of file (application/octet-stream, 2 KB). Download it to open it.');
  });
});
