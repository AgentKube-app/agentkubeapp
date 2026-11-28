// Harness v2, W4: the gateway blocks command (`agentkube-block`, installed in the standard image). These unit tests run it
// with python3 and a stand-in browser; the real Chromium and the document libraries are checked inside the image
// (containers/gateway/checks/usecases-standard.sh).
import { describe, it, expect, beforeEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BLOCK = fileURLToPath(new URL('../blocks/agentkube-block', import.meta.url));
const python = spawnSync('python3', ['--version']).status === 0;
const hasModule = (m: string) => python && spawnSync('python3', ['-c', `import ${m}`]).status === 0;

let root: string, work: string, out: string, session: string, stub: string, log: string, page: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'akb-')));
  session = path.join(root, 'sessions', 's1'); work = path.join(session, 'files'); out = path.join(session, 'out-1');
  for (const d of [work, out]) mkdirSync(d, { recursive: true });
  log = path.join(root, 'browser.log'); page = path.join(root, 'page.html');
  // A stand-in browser: records its arguments and the page it was given, and writes what was asked for.
  stub = path.join(root, 'chromium');
  writeFileSync(stub, `#!/bin/sh
echo "$@" >> "${log}"
for a in "$@"; do last="$a"; done
case "$last" in file://*) cat "\${last#file://}" > "${page}";; esac
for a in "$@"; do
  case "$a" in
    --screenshot=*) printf 'PNG' > "\${a#--screenshot=}";;
    --print-to-pdf=*) printf '%%PDF-1.4' > "\${a#--print-to-pdf=}";;
    --dump-dom) printf '<html><head><title>Prayer times</title><script>x()</script></head><body><div>Rendered: Zuhr 11:37</div></body></html>';;
  esac
done
`);
  chmodSync(stub, 0o755);
});

function block(args: string[], o: { input?: string; out?: boolean } = {}) {
  const env = { PATH: process.env.PATH, AGENTKUBEAPP_WORK_DIR: work, AGENTKUBEAPP_SESSION_DIR: session, AGENTKUBEAPP_CHROMIUM: stub, ...(o.out === false ? {} : { AGENTKUBEAPP_OUT_DIR: out }) };
  const r = spawnSync('python3', [BLOCK, ...args], { env, input: o.input ?? '', encoding: 'utf8' });
  const lines = r.stdout.trim().split('\n');
  expect(lines).toHaveLength(1); // one JSON line, always
  return { code: r.status, json: JSON.parse(lines[0]) as Record<string, unknown> };
}

describe.skipIf(!python)('agentkube-block', () => {
  it('lists its blocks', () => {
    expect(block(['--list'])).toEqual({ code: 0, json: { ok: true, blocks: ['html-to-image', 'docs', 'zip', 'read-page', 'state'], version: '1' } });
  });

  it('html-to-image: PNG and PDF as NAME-v1, then NAME-v2; base href is the work folder, scripts off, size kept', () => {
    writeFileSync(path.join(session, 'logo.png'), 'LOGO');
    // Uploads reach the work folder as links (the connector makes them); the page uses them by name.
    spawnSync('ln', ['-s', path.join(session, 'logo.png'), path.join(work, 'logo.png')]);
    writeFileSync(path.join(work, 'flyer.html'), '<html><head><title>x</title></head><body><img src="logo.png"><div style="background:url(\'logo.png\')"></div></body></html>');
    const a = block(['html-to-image', 'flyer.html', '--size', '1159x1500', '--out', 'flyer']);
    expect(a).toEqual({ code: 0, json: { ok: true, block: 'html-to-image', draft: 1, files: ['flyer-v1.png', 'flyer-v1.pdf'], size: '1159x1500' } });
    expect(readdirSync(out).sort()).toEqual(['flyer-v1.pdf', 'flyer-v1.png']);
    const html = readFileSync(page, 'utf8');
    expect(html).toContain(`<base href="file://${work}/">`);
    expect(html).toContain('@page { size: 1159px 1500px; margin: 0 }');
    const calls = readFileSync(log, 'utf8');
    expect(calls).toContain('--window-size=1159,1500');
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="script-src 'none'; frame-src 'none'; child-src 'none'; object-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'">`);
    expect(calls).not.toContain('--allow-file-access-from-files');
    expect(calls).toContain('--no-sandbox');
    // The connector moves drafts into the conversation and links them into the work folder: the next number follows.
    for (const f of readdirSync(out)) spawnSync('mv', [path.join(out, f), path.join(work, f)]);
    const b = block(['html-to-image', '--html', '<p>hi</p>', '--size', '800x600', '--out', 'flyer-v1.png', '--format', 'png']);
    expect(b.json).toMatchObject({ ok: true, draft: 2, files: ['flyer-v2.png'] });
    for (const f of readdirSync(out)) spawnSync('mv', [path.join(out, f), path.join(work, f)]);
    // Numbers count per file type (a PNG and its PDF share one): the second PDF is v2. From standard input, and with no out
    // folder the drafts land in the work folder.
    const c = block(['html-to-image', '-', '--size', '100x100', '--out', 'flyer', '--format', 'pdf'], { input: '<b>x</b>', out: false });
    expect(c.json).toMatchObject({ ok: true, draft: 2, files: ['flyer-v2.pdf'] });
    expect(existsSync(path.join(work, 'flyer-v2.pdf'))).toBe(true);
    expect(block(['html-to-image', '--html', '<p>', '--size', '100x100', '--out', 'flyer']).json).toMatchObject({ draft: 3, files: ['flyer-v3.png', 'flyer-v3.pdf'] });
  });

  it('html-to-image refuses pages that reach outside the work folder, bad sizes and paths as names (exit 2)', () => {
    writeFileSync(path.join(root, 'secret.env'), 'KEY=1');
    for (const html of ['<img src="../../../secret.env">', `<iframe src="file://${root}/secret.env"></iframe>`, '<style>@import "../../x.css";</style>', `<div style="background:url(${root}/secret.env)"></div>`]) {
      const r = block(['html-to-image', '--html', html, '--size', '100x100', '--out', 'x']);
      expect(r.code, html).toBe(2);
      expect(String(r.json.error)).toMatch(/outside the work folder/);
    }
    expect(block(['html-to-image', '--html', '<p>', '--size', '10x99999', '--out', 'x']).code).toBe(2);
    expect(block(['html-to-image', '--html', '<p>', '--size', '100x100', '--out', '../x']).json).toMatchObject({ ok: false, block: 'html-to-image' });
    expect(block(['html-to-image', '../../secret.env', '--size', '100x100', '--out', 'x']).code).toBe(2);
    expect(block(['html-to-image', '--size', '100x100']).code).toBe(2); // --out is required
    expect(readdirSync(out)).toEqual([]);
  });

  it('html-to-image fails cleanly (exit 1) without a browser, leaving no files', () => {
    const r = spawnSync('python3', [BLOCK, 'html-to-image', '--html', '<p>x</p>', '--size', '100x100', '--out', 'x'], { env: { PATH: '/usr/bin:/bin', AGENTKUBEAPP_WORK_DIR: work, AGENTKUBEAPP_OUT_DIR: out, AGENTKUBEAPP_CHROMIUM: '/nope' }, encoding: 'utf8' });
    expect(r.status).toBe(1);
    expect(JSON.parse(r.stdout)).toMatchObject({ ok: false, error: expect.stringMatching(/no browser/) });
    expect(readdirSync(out)).toEqual([]);
  });

  it('zip: a folder of the work folder as NAME-vN.zip, without hidden files; nothing outside it', () => {
    mkdirSync(path.join(work, 'site', 'css'), { recursive: true });
    writeFileSync(path.join(work, 'site', 'index.html'), '<h1>x</h1>');
    writeFileSync(path.join(work, 'site', 'css', 'a.css'), 'b{}');
    writeFileSync(path.join(work, 'site', '.env'), 'SECRET=1');
    const a = block(['zip', '--dir', 'site', '--out', 'site']);
    expect(a).toEqual({ code: 0, json: { ok: true, block: 'zip', draft: 1, files: ['site-v1.zip'], entries: 2 } });
    const list = spawnSync('python3', ['-c', 'import sys,zipfile; print(sorted(zipfile.ZipFile(sys.argv[1]).namelist()))', path.join(out, 'site-v1.zip')], { encoding: 'utf8' }).stdout.trim();
    expect(list).toBe("['css/a.css', 'index.html']");
    expect(block(['zip', '--dir', '../..', '--out', 'all']).code).toBe(2);
    expect(block(['zip', '--dir', 'missing', '--out', 'x']).code).toBe(2);
  });

  it('docs: refuses a bad spec (exit 2); writes Word, Excel and PDF where the libraries are installed', () => {
    expect(block(['docs', '--spec', '{not json', '--out', 'quote.docx']).code).toBe(2);
    expect(block(['docs', '--spec', '{"blocks":[]}', '--out', 'quote']).json.error).toMatch(/--type docx, xlsx or pdf/);
    const spec = JSON.stringify({ title: 'Quote', blocks: [{ heading: 'Quote', level: 1 }, { text: 'Hello' }, { bullets: ['a', 'b'] }, { table: { header: ['item', 'qty'], rows: [['flyer', 2]] } }, { pagebreak: true }] });
    for (const [type, mod] of [['docx', 'docx'], ['xlsx', 'openpyxl'], ['pdf', 'reportlab']] as const) {
      const r = block(['docs', '--spec', spec, '--out', `quote.${type}`]);
      if (hasModule(mod)) expect(r.json).toMatchObject({ ok: true, block: 'docs', draft: 1, files: [`quote-v1.${type}`], type });
      else expect(r).toMatchObject({ code: 1, json: { ok: false, error: expect.stringMatching(/not installed/) } });
    }
    // A spec from a file in the work folder, read from there only.
    writeFileSync(path.join(work, 'spec.json'), spec);
    const f = block(['docs', '--spec', 'spec.json', '--out', 'quote', '--type', 'pdf']);
    expect(f.code === 0 || /not installed/.test(String(f.json.error))).toBe(true);
    expect(block(['docs', '--spec', '../../../x.json', '--out', 'q.pdf']).code).toBe(2);
  });

  it('read-page --render: the rendered page as text; only http and https', () => {
    const r = block(['read-page', 'https://example.org/times', '--render', '--out', 'times']);
    expect(r).toEqual({ code: 0, json: { ok: true, block: 'read-page', url: 'https://example.org/times', title: 'Prayer times', text: 'Rendered: Zuhr 11:37', truncated: false, files: ['times-v1.txt'], draft: 1 } });
    expect(readFileSync(path.join(out, 'times-v1.txt'), 'utf8')).toBe('Rendered: Zuhr 11:37');
    expect(readFileSync(log, 'utf8')).toContain('--dump-dom https://example.org/times');
    expect(block(['read-page', `file://${root}/secret.env`, '--render']).code).toBe(2);
    expect(block(['read-page', 'ftp://x']).code).toBe(2);
  });

  // r5a F-D 1: a TOOL.md command line `agentkube-block <block> --from-args` gets the tool's own JSON arguments on stdin.
  const fromArgs = (blk: string, args: unknown) => block([blk, '--from-args'], { input: typeof args === 'string' ? args : JSON.stringify(args) });

  it('html-to-image --from-args: {html, size, name, format?} from stdin; temp files under .tmp/ and cleaned', () => {
    const a = fromArgs('html-to-image', { html: '<h1>Majlis</h1>', size: '1080x1350', name: 'flyer' });
    expect(a).toEqual({ code: 0, json: { ok: true, block: 'html-to-image', draft: 1, files: ['flyer-v1.png', 'flyer-v1.pdf'], size: '1080x1350' } });
    expect(readFileSync(page, 'utf8')).toContain('<h1>Majlis</h1>');
    // The page and the browser profile were under the work folder's .tmp/, and are gone.
    expect(readFileSync(log, 'utf8')).toContain(`--user-data-dir=${work}/.tmp/akb-`);
    expect(existsSync(path.join(work, '.tmp'))).toBe(false);
    expect(fromArgs('html-to-image', { html: '<p>x</p>', size: '100x100', name: 'flyer', format: 'png' }).json).toMatchObject({ ok: true, draft: 2, files: ['flyer-v2.png'] });
    // R5 S5: the page's HTML can be handed over as a file with the images, written as given.
    const h = fromArgs('html-to-image', { html: '<!doctype html><h1>Home</h1>', size: '1440x900', name: 'home', format: 'png,pdf,html' });
    expect(h.json).toMatchObject({ ok: true, files: ['home-v1.png', 'home-v1.pdf', 'home-v1.html'] });
    expect(fromArgs('html-to-image', { html: '<p>x</p>', size: '100x100', name: 'x', format: 'gif' }).json.error).toMatch(/png, pdf and\/or html/);
    // Clear refusals, one JSON line, exit 2.
    expect(fromArgs('html-to-image', { size: '100x100', name: 'x' })).toMatchObject({ code: 2, json: { ok: false, block: 'html-to-image', error: expect.stringMatching(/"html" is required/) } });
    expect(fromArgs('html-to-image', { html: '<p>', name: 'x' }).json.error).toMatch(/"size" is required/);
    expect(fromArgs('html-to-image', { html: '<p>', size: '100x100' }).json.error).toMatch(/"name" needs a name/);
    expect(fromArgs('html-to-image', { html: '<p>', size: '100x100', name: '../x' }).json.error).toMatch(/"name" must be a plain name/);
    expect(fromArgs('html-to-image', { html: '<img src="../../../secret.env">', size: '100x100', name: 'x' }).json.error).toMatch(/outside the work folder/);
    expect(fromArgs('html-to-image', '{not json').json.error).toMatch(/not valid JSON/);
    expect(fromArgs('html-to-image', '[1]').json.error).toMatch(/JSON object/);
    expect(fromArgs('html-to-image', '').json.error).toMatch(/there were none/);
    expect(block(['html-to-image', '--from-args', '--size', '1x1'], { input: '{}' }).json.error).toMatch(/leave out the other options/);
    expect(block(['read-page', '--from-args'], { input: '{}' }).code).toBe(2);
  });

  it('docs --from-args: {content|spec, name, type?}; content as an object or JSON text; an empty document is refused', () => {
    const content = { title: 'Quote', blocks: [{ heading: 'Quote' }, { text: 'Hello' }, { table: { header: ['item', 'qty'], rows: [['flyer', 2]] } }] };
    const all = hasModule('docx') && hasModule('openpyxl') && hasModule('reportlab');
    for (const c of [content, JSON.stringify(content)]) {
      const r = fromArgs('docs', { content: c, name: 'quote' });
      if (all) expect(r).toEqual({ code: 0, json: { ok: true, block: 'docs', draft: r.json.draft, files: [`quote-v${r.json.draft}.docx`, `quote-v${r.json.draft}.xlsx`, `quote-v${r.json.draft}.pdf`], types: ['docx', 'xlsx', 'pdf'] } });
      else expect(r).toMatchObject({ code: 1, json: { ok: false, error: expect.stringMatching(/not installed/) } });
    }
    if (!all) expect(readdirSync(out)).toEqual([]); // nothing half-written
    // R5 S2: the shapes models write naturally ({type: ...}) are accepted, including tables with object rows.
    const natural = { title: 'Plan', blocks: [{ type: 'heading', text: 'Plan', level: 1 }, { type: 'paragraph', text: 'Hello' }, { type: 'bullets', items: ['a', 'b'] }, { type: 'table', columns: ['task', 'owner'], rows: [{ task: 'AV', owner: 'Hasan' }] }] };
    const nat = fromArgs('docs', { content: natural, name: 'plan' });
    if (all) expect(nat.json).toMatchObject({ ok: true, types: ['docx', 'xlsx', 'pdf'] });
    else expect(nat.json.error).not.toMatch(/unknown block/);
    const pdf = fromArgs('docs', { spec: content, name: 'quote', type: 'pdf' });
    if (hasModule('reportlab')) expect(pdf.json).toMatchObject({ ok: true, types: ['pdf'] });
    else expect(pdf.json.error).toMatch(/reportlab is not installed/);
    // r5a F-D 2: no blocks, no sheets, or blocks without text: "the document has no content", exit 2, no file.
    for (const empty of [{ title: 'Quote' }, { title: 'Quote', blocks: [] }, { blocks: [{ text: '' }, { bullets: [] }, { pagebreak: true }] }, '{"title":"Quote","blocks":[{"heading":"  "}]}']) {
      expect(fromArgs('docs', { content: empty, name: 'quote' }), JSON.stringify(empty)).toMatchObject({ code: 2, json: { ok: false, error: expect.stringMatching(/the document has no content/) } });
      expect(fromArgs('docs', { content: empty, name: 'quote', type: 'pdf' }).json.error).toMatch(/the document has no content/);
    }
    expect(fromArgs('docs', { content: { sheets: [{ name: 'P', header: ['a'], rows: [[1]] }] }, name: 'p', type: 'docx' }).json.error).toMatch(/no content for a docx/);
    expect(fromArgs('docs', { content: '[object Object]', name: 'q' }).json.error).toMatch(/must pass it as JSON text/);
    expect(fromArgs('docs', { content: '{bad', name: 'q' }).json.error).toMatch(/"content" is not valid JSON/);
    expect(fromArgs('docs', { name: 'q' }).json.error).toMatch(/"content" is required/);
    expect(fromArgs('docs', { content, name: 'q', type: 'pptx' }).json.error).toMatch(/"type" is docx, xlsx or pdf/);
  });

  it('docs (command line) refuses an empty document too', () => {
    for (const type of ['docx', 'xlsx', 'pdf']) {
      expect(block(['docs', '--spec', '{"title":"Quote","blocks":[{"text":""}]}', '--out', `q.${type}`]), type).toMatchObject({ code: 2, json: { error: expect.stringMatching(/the document has no content/) } });
    }
    expect(readdirSync(out)).toEqual([]);
  });

  it('zip --from-args: {files: path -> text (object or JSON text), name}; written under .tmp/, zipped, cleaned; never outside', () => {
    const a = fromArgs('zip', { files: { 'index.html': '<h1>Hi</h1>', 'css/site.css': 'b{}', 'data.json': { a: 1 } }, name: 'site' });
    expect(a).toEqual({ code: 0, json: { ok: true, block: 'zip', draft: 1, files: ['site-v1.zip'], entries: 3 } });
    const read = (f: string) => JSON.parse(spawnSync('python3', ['-c', 'import sys,json,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps({n: z.read(n).decode() for n in sorted(z.namelist())}))', path.join(out, f)], { encoding: 'utf8' }).stdout) as Record<string, string>;
    expect(read('site-v1.zip')).toEqual({ 'css/site.css': 'b{}', 'data.json': '{\n  "a": 1\n}', 'index.html': '<h1>Hi</h1>' });
    expect(existsSync(path.join(work, '.tmp'))).toBe(false);
    expect(fromArgs('zip', { files: JSON.stringify({ 'a.txt': 'x' }), name: 'site' }).json).toMatchObject({ ok: true, draft: 2, files: ['site-v2.zip'], entries: 1 });
    for (const bad of ['../x.txt', '/etc/passwd', 'a/../../x', 'C:/x', 'a\\..\\..\\x']) {
      expect(fromArgs('zip', { files: { [bad]: 'x' }, name: 'evil' }), bad).toMatchObject({ code: 2, json: { error: expect.stringMatching(/must stay inside the zip/) } });
    }
    expect(fromArgs('zip', { files: {}, name: 'x' }).json.error).toMatch(/"files" is required/);
    expect(fromArgs('zip', { files: { 'a.txt': 'x' } }).json.error).toMatch(/"name" needs a name/);
    expect(existsSync(path.join(root, 'x.txt'))).toBe(false);
    expect(readdirSync(out).sort()).toEqual(['site-v1.zip', 'site-v2.zip']);
    expect(existsSync(path.join(work, '.tmp'))).toBe(false);
  });

  it('inputs may come from the session folder as well as the work folder (r5a F-D 3)', () => {
    mkdirSync(path.join(session, 'site'), { recursive: true });
    writeFileSync(path.join(session, 'site', 'index.html'), '<h1>x</h1>');
    expect(block(['zip', '--dir', 'site', '--out', 'site']).json).toMatchObject({ ok: true, files: ['site-v1.zip'], entries: 1 });
    writeFileSync(path.join(session, 'spec.json'), '{"title":"Q","blocks":[]}');
    expect(block(['docs', '--spec', 'spec.json', '--out', 'q.pdf']).json.error).toMatch(/the document has no content/); // found, read
    expect(block(['docs', '--spec', '../../spec.json', '--out', 'q.pdf']).code).toBe(2);
  });

  it('names a block or refuses (exit 2)', () => {
    expect(block([])).toMatchObject({ code: 2, json: { ok: false } });
    expect(block(['explode'])).toMatchObject({ code: 2, json: { ok: false } });
  });
});
