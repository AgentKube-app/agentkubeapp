// G8: the gateway pushes a conversation file to the customer's API. An http tool's body_file reads the run's own
// conversation's files only (its index, inside its folder, within the cap); the receiver is an in-process HTTP server.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionStore } from '../src/files.js';
import { Runner } from '../src/runner.js';
import { TOOL } from './fake-agentkube.js';

let server: Server; let base = ''; let got: Array<{ url: string; type: string; body: Buffer }> = [];
beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => { got.push({ url: req.url ?? '', type: String(req.headers['content-type']), body: Buffer.concat(chunks) }); res.setHeader('content-type', 'application/json'); res.end('{"ok":true}'); });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise((r) => server.close(r)); });

let dir: string;
beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'akc-push-')); got = []; });

const pdf = Buffer.from('%PDF-1.4 the quote');
const put = (r: Runner, session: string, name: string, data: Buffer) => r.handle('files.put', { session, name, type: 'application/pdf', from: 'user', part: 0, parts: 1, data: data.toString('base64') });
const pushTool = () => TOOL('push-file', `\`\`\`yaml\nmethod: POST\nurl: ${base}/upload/{file}\nbody_file: "{file}"\n\`\`\``, 'kind: http\nargs:\n  file: { type: string, description: The conversation file }\n');

describe('body_file on the gateway', () => {
  it('sends the conversation\'s own file to the customer\'s API', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    await r.install({ version: 'v1', files: [{ path: 'tools/push-file/TOOL.md', content: pushTool() }] });
    await put(r, 's1', 'quote.pdf', pdf);
    const out = await r.handle('tools.run', { name: 'push-file', args: { file: 'quote.pdf' }, session: 's1' });
    expect(JSON.stringify(out)).toContain('"ok":true');
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ url: '/upload/quote.pdf', type: 'application/pdf' });
    expect(got[0].body.equals(pdf)).toBe(true);
  });

  it('never reads another conversation\'s file, and refuses without a conversation', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    await r.install({ version: 'v1', files: [{ path: 'tools/push-file/TOOL.md', content: pushTool() }] });
    await put(r, 's1', 'quote.pdf', pdf);
    await expect(r.handle('tools.run', { name: 'push-file', args: { file: 'quote.pdf' }, session: 's2' })).rejects.toThrow(/no file named quote.pdf/);
    await expect(r.handle('tools.run', { name: 'push-file', args: { file: '../s1/quote.pdf' }, session: 's2' })).rejects.toThrow(/not allowed|no file named/);
    await expect(r.handle('tools.run', { name: 'push-file', args: { file: 'quote.pdf' } })).rejects.toThrow(/runs only in a conversation/);
    expect(got).toHaveLength(0);
  });
});

describe('SessionStore.readWhole', () => {
  it('reads only listed, regular files inside the conversation, within the cap', async () => {
    const s = new SessionStore(dir);
    await s.put({ session: 's1', name: 'quote.pdf', type: 'application/pdf', part: 0, parts: 1, data: pdf.toString('base64') });
    expect((await s.readWhole('s1', 'quote.pdf', 1024)).data.equals(pdf)).toBe(true);
    await expect(s.readWhole('s1', 'quote.pdf', 4)).rejects.toThrow(/larger than/);
    // a file in the folder the conversation does not list
    await fs.writeFile(path.join(s.dir('s1'), 'stray.txt'), 'x');
    await expect(s.readWhole('s1', 'stray.txt', 1024)).rejects.toThrow(/no file named/);
    await expect(s.readWhole('s1', '../../.env', 1024)).rejects.toThrow(/not allowed/);
    await expect(s.readWhole('s1', '.files.json', 1024)).rejects.toThrow(/not allowed/);
    // a listed name that is now a link out of the folder
    const outside = path.join(dir, 'secret.txt'); await fs.writeFile(outside, 'secret');
    await fs.rm(path.join(s.dir('s1'), 'quote.pdf')); await fs.symlink(outside, path.join(s.dir('s1'), 'quote.pdf'));
    await expect(s.readWhole('s1', 'quote.pdf', 1024)).rejects.toThrow(/no file named|not allowed/);
  });
});
