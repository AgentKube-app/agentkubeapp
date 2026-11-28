// FX-RT (Initial demos fixes): the agent's state folder across conversations and its atomic counter (problem 15), the tool's
// helper files in AGENTKUBEAPP_TOOL_DIR, fact blocks in documents (problem 16, invoice "sender"), WIDTHxauto renders
// (problem 16, page-mockup), and the sandbox's data-size backstop (problem 8).
import { describe, it, expect, beforeEach } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, promises as fs, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Runner, stateKey } from '../src/runner.js';
import { dataLimitMb } from '../src/supervisor.js';
import { bwrapArgs } from '../src/sandbox.js';

const BLOCK = fileURLToPath(new URL('../blocks/agentkube-block', import.meta.url));
const python = spawnSync('python3', ['--version']).status === 0;

let dir: string;
beforeEach(() => { dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'akc-fxrt-'))); });

const TOOL = (name: string, cmd: string) => `---\nname: ${name}\ndescription: ${name}\nkind: command\n---\n\n\`\`\`sh\n${cmd}\n\`\`\`\n`;

describe('problem 15: the agent\'s state folder', () => {
  it('a run with an agent gets AGENTKUBEAPP_STATE_DIR (<data>/state/<project>/<agent>), the same in every conversation; none without', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    await r.install({ version: 'v1', files: [{ path: 'tools/where/TOOL.md', content: TOOL('where', 'printf "%s" "$AGENTKUBEAPP_STATE_DIR"') }] });
    const a = await r.handle('tools.run', { name: 'where', args: {}, session: 's1', agent: 'table-booking' }) as { result: string };
    const b = await r.handle('tools.run', { name: 'where', args: {}, session: 's2', agent: 'table-booking' }) as { result: string };
    expect(a.result).toBe(path.join(dir, 'state', 'default', 'table-booking'));
    expect(b.result).toBe(a.result);
    expect((await r.handle('tools.run', { name: 'where', args: {}, session: 's3' }) as { result: string }).result).toBe('');
    expect((await r.handle('tools.run', { name: 'where', args: {}, session: 's3', agent: '../x' }) as { result: string }).result).toBe('');
  });

  it('the same agent name in two projects gets two folders; a project that is not a slug gets none', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    await r.install({ version: 'v1', files: [{ path: 'tools/where/TOOL.md', content: TOOL('where', 'printf "%s" "$AGENTKUBEAPP_STATE_DIR"') }] });
    const at = async (project: unknown) => (await r.handle('tools.run', { name: 'where', args: {}, session: 's1', agent: 'booking', project }) as { result: string }).result;
    const sales = await at('sales'); const support = await at('support');
    expect(sales).toBe(path.join(dir, 'state', 'sales', 'booking'));
    expect(support).toBe(path.join(dir, 'state', 'support', 'booking'));
    expect(sales).not.toBe(support);
    for (const bad of ['..', '../x', 'a/b', '.hidden', 'Sales', 'x'.repeat(64)]) expect(await at(bad), bad).toBe('');
    expect(stateKey('booking', 'sales')).toEqual({ project: 'sales', agent: 'booking' });
    expect(stateKey('booking')).toEqual({ project: 'default', agent: 'booking' });
    expect(stateKey('..', 'sales')).toBeNull();
    expect(stateKey('a.b', 'sales')).toBeNull();
  });

  it.skipIf(!python)('agentkube-block state: numbers never repeat across conversations, even at the same time; a ledger keeps every record', async () => {
    const state = path.join(dir, 'state', 'table-booking');
    mkdirSync(state, { recursive: true });
    const run = (args: string[], input = '') => new Promise<Record<string, unknown>>((resolve) => {
      const c = spawn('python3', [BLOCK, 'state', ...args], { env: { PATH: process.env.PATH, AGENTKUBEAPP_STATE_DIR: state } });
      let out = ''; c.stdout.on('data', (d: Buffer) => { out += d.toString(); }); c.stdin.end(input);
      c.on('close', () => resolve(JSON.parse(out.trim()) as Record<string, unknown>));
    });
    const got = await Promise.all(Array.from({ length: 12 }, () => run(['next', 'bookings', '--prefix', 'TB-', '--start', '1001'])));
    const values = got.map((g) => g.value as string).sort();
    expect(new Set(values).size).toBe(12);
    expect(values[0]).toBe('TB-1001');
    expect(values[11]).toBe('TB-1012');
    expect(await run(['append', 'bookings'], JSON.stringify({ id: 'TB-1013', name: 'Ana' }))).toMatchObject({ ok: true, records: 1 });
    expect(await run(['read', 'bookings'])).toMatchObject({ ok: true, last: 1012, records: [{ id: 'TB-1013', name: 'Ana' }] });
    const none = spawnSync('python3', [BLOCK, 'state', 'next', 'x'], { env: { PATH: process.env.PATH }, encoding: 'utf8' });
    expect(none.status).toBe(2);
    expect(JSON.parse(none.stdout).error).toContain('AGENTKUBEAPP_STATE_DIR');
  });
});

describe('AGENTKUBEAPP_TOOL_DIR: the tool\'s helper files', () => {
  it('a tool calls its helper script by that path from its work folder; the copy is the installed version and goes with the run', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    const install = (v: string, said: string) => r.install({ version: v, files: [
      { path: 'tools/render/TOOL.md', content: TOOL('render', 'sh "$AGENTKUBEAPP_TOOL_DIR/run.sh"') },
      { path: 'tools/render/run.sh', content: `printf ${said}` },
    ] });
    await install('v1', 'one');
    expect((await r.handle('tools.run', { name: 'render', args: {}, session: 's1' }) as { result: string }).result).toBe('one');
    await install('v2', 'two');
    expect((await r.handle('tools.run', { name: 'render', args: {}, session: 's1' }) as { result: string }).result).toBe('two');
    await expect(fs.access(path.join(dir, 'sessions', 's1', 'files', '.tmp'))).rejects.toThrow();
  });

  it('a link planted at the work folder\'s .tmp never makes the connector write outside it', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    await r.install({ version: 'v3', files: [
      { path: 'tools/render/TOOL.md', content: TOOL('render', 'sh "$AGENTKUBEAPP_TOOL_DIR/run.sh"') },
      { path: 'tools/render/run.sh', content: 'printf three' },
    ] });
    await r.handle('tools.run', { name: 'render', args: {}, session: 's2' });
    const outside = path.join(dir, 'outside'); await fs.mkdir(outside, { recursive: true });
    await fs.writeFile(path.join(outside, 'run.sh'), 'keep');
    await fs.symlink(outside, path.join(dir, 'sessions', 's2', 'files', '.tmp'));
    await r.handle('tools.run', { name: 'render', args: {}, session: 's2' }).catch(() => undefined);
    expect(await fs.readFile(path.join(outside, 'run.sh'), 'utf8')).toBe('keep');
    expect((await fs.readdir(outside)).filter((f) => f.startsWith('tool'))).toEqual([]);
  });
});

describe.skipIf(!python)('problem 16: documents and renders', () => {
  const load = (code: string) => spawnSync('python3', ['-c', `import importlib.machinery, importlib.util, json, sys\nl = importlib.machinery.SourceFileLoader('akb', ${JSON.stringify(BLOCK)})\nspec = importlib.util.spec_from_loader('akb', l)\nm = importlib.util.module_from_spec(spec)\nl.exec_module(m)\n${code}`], { encoding: 'utf8' });

  it('an invoice\'s sender, bill_to and totals blocks print as a heading and their facts, never "unknown block"', () => {
    const r = load(`print(json.dumps(m.blocks_of({'blocks': [{'type': 'sender', 'name': 'Clicksickle', 'address': '1 Main St'}, {'bill_to': {'name': 'Northwind', 'email': 'ap@nw.test'}}, {'type': 'totals', 'subtotal': '$900', 'tax': '$90'}, {'heading': 'Invoice'}]})))`);
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual([
      { heading: 'Sender', level: 3 }, { text: 'Name: Clicksickle\nAddress: 1 Main St' },
      { heading: 'Bill to', level: 3 }, { text: 'Name: Northwind\nEmail: ap@nw.test' },
      { heading: 'Totals', level: 3 }, { text: 'Subtotal: $900\nTax: $90' },
      { heading: 'Invoice' },
    ]);
    const empty = load(`
try:
    m.blocks_of({'blocks': [{'type': 'sender'}, {'foo': ''}]})
    print('ok')
except m.Refused as e:
    print('refused', e)`);
    expect(empty.stdout).toContain('refused');
  });

  it('WIDTHxauto: the size is the page\'s own height; a plain band under the content is cut', () => {
    const hasPil = spawnSync('python3', ['-c', 'import PIL']).status === 0;
    const r = load(`print(json.dumps([m.parse_size('390xauto'), m.parse_size('390x800')]))`);
    expect(JSON.parse(r.stdout)).toEqual([[390, 0], [390, 800]]);
    if (!hasPil) return;
    const png = path.join(dir, 'tall.png');
    const made = load(`from PIL import Image, ImageDraw\nim = Image.new('RGB', (390, 8000), (10, 20, 60))\nImageDraw.Draw(im).rectangle((20, 100, 370, 1500), fill=(200, 250, 0))\nim.save(${JSON.stringify(png)})\nprint(m.content_height(${JSON.stringify(png)}))`);
    expect(Number(made.stdout.trim())).toBe(1501 + 24);
  });
});

describe('problem 8: the sandbox memory limits', () => {
  it('the data size is a backstop of 4x the call\'s memory (at least 4 GB): x264 at 1080x1920 reserves far more than it uses', () => {
    expect(dataLimitMb(1024)).toBe(4096);
    expect(dataLimitMb(2048)).toBe(8192);
    expect(dataLimitMb(16384)).toBe(32768);
  });

  it('a sealed sandbox binds only its agent\'s own state folder read-write, never <data>/state or another agent\'s', () => {
    const base = { sessionDir: '/data/sessions/s1', boxDir: '/tmp/b', pkgs: [], node: '/n', script: '/s', exists: () => false, link: () => null };
    const without = bwrapArgs(base);
    const a = '/data/state/sales/agent-a';
    const withState = bwrapArgs({ ...base, stateDir: a });
    expect(withState.filter((x, i) => !(x === '--bind' && withState[i + 1] === a) && !(x === a))).toEqual(without);
    // Agent A's sandbox sees no other state: not the root, not the project's folder, not agent B's.
    for (const other of ['/data/state', '/data/state/sales', '/data/state/sales/agent-b', '/data/state/support/agent-a', '/data']) expect(withState).not.toContain(other);
  });
});

