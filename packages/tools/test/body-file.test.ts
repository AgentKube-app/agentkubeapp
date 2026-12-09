// G8: an http tool sends a conversation file (body_file, raw or multipart), only through the run's conversation port and
// within the cap. The receiver is an in-process HTTP server inside the test.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { parseToolFile, serializeToolFile, needsConversationFiles } from '../src/toolfile.js';
import { runTool, BODY_FILE_MAX_BYTES, BODY_FILE_NEEDS_CONVERSATION, type ConversationFile } from '../src/run.js';

let server: Server; let base = '';
let got: Array<{ method: string; url: string; headers: Record<string, string>; body: Buffer }> = [];
beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      got.push({ method: req.method ?? '', url: req.url ?? '', headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)])), body: Buffer.concat(chunks) });
      res.setHeader('content-type', 'application/json'); res.end('{"stored":true,"id":"doc-1"}');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise((r) => server.close(r)); });
beforeEach(() => { got = []; });

const tool = (http: string) => {
  const src = `---\nname: push-file\ndescription: Send a file to the portal\nkind: http\nargs:\n  file: { type: string, description: The conversation file }\n  case: { type: string, description: Case id, required: false }\nhttp:\n${http}\n---\n`;
  return parseToolFile(src, 'push-file');
};
const pdf = Buffer.from('%PDF-1.4 quote');
const files: Record<string, ConversationFile> = { 'quote.pdf': { name: 'quote.pdf', type: 'application/pdf', data: pdf } };
const port = async (name: string, max: number): Promise<ConversationFile> => {
  const f = files[name];
  if (!f) throw new Error(`no file named ${name} in this conversation`);
  if (f.data.byteLength > max) throw new Error(`${name} is too large`);
  return f;
};

describe('TOOL.md body_file', () => {
  it('parses raw, multipart and the {file} shorthand, and writes it back', () => {
    const raw = tool(`  method: POST\n  url: ${base}/upload\n  body_file: "{file}"`).tool!;
    expect(raw.http!.bodyFile).toEqual({ file: '{file}', as: 'raw' });
    expect(needsConversationFiles(raw)).toBe(true);
    const short = tool(`  method: POST\n  url: ${base}/upload\n  body_file: {file}`).tool!;
    expect(short.http!.bodyFile).toEqual({ file: '{file}', as: 'raw' });
    const mp = tool(`  method: POST\n  url: ${base}/upload\n  body_file: { file: "{file}", as: multipart, field: document, fields: { case: "{case}" } }`).tool!;
    expect(mp.http!.bodyFile).toEqual({ file: '{file}', as: 'multipart', field: 'document', fields: { case: '{case}' } });
    const again = parseToolFile(serializeToolFile(mp), 'push-file').tool!;
    expect(again.http!.bodyFile).toEqual(mp.http!.bodyFile);
    expect(needsConversationFiles(parseToolFile(serializeToolFile({ ...mp, http: { ...mp.http!, bodyFile: undefined } }), 'push-file').tool)).toBe(false);
  });

  it('refuses a body_file it cannot send', () => {
    const msg = (http: string) => tool(http).diagnostics.map((d) => d.message).join(' | ');
    expect(msg(`  method: GET\n  url: ${base}/x\n  body_file: "{file}"`)).toContain('has no body');
    expect(msg(`  method: POST\n  url: ${base}/x\n  body: '{}'\n  body_file: "{file}"`)).toContain('not both');
    expect(msg(`  method: POST\n  url: ${base}/x\n  body_file: { file: "{file}", as: zip }`)).toContain('raw or multipart');
    expect(msg(`  method: POST\n  url: ${base}/x\n  body_file: { file: "{file}", fields: { a: b } }`)).toContain('multipart only');
    expect(msg(`  method: POST\n  url: ${base}/x\n  body_file: { file: "{file}", path: /etc/passwd }`)).toContain('unknown key');
  });
});

describe('runTool with body_file', () => {
  it('sends the file raw, with its type', async () => {
    const t = tool(`  method: PUT\n  url: ${base}/docs/{file}\n  headers: { authorization: "Bearer \${PORTAL_TOKEN}" }\n  body_file: "{file}"\n  pick: id`).tool!;
    const r = await runTool(t, { file: 'quote.pdf' }, { env: { PORTAL_TOKEN: 'tok' }, cwd: '/', conversationFile: port });
    expect(r).toEqual({ ok: true, result: 'doc-1' });
    expect(got[0]).toMatchObject({ method: 'PUT', url: '/docs/quote.pdf' });
    expect(got[0].headers['content-type']).toBe('application/pdf');
    expect(got[0].headers.authorization).toBe('Bearer tok');
    expect(got[0].body.equals(pdf)).toBe(true);
  });

  it('sends the file multipart, with text fields', async () => {
    const t = tool(`  method: POST\n  url: ${base}/upload\n  headers: { content-type: application/json }\n  body_file: { file: "{file}", as: multipart, field: document, fields: { case: "{case}" } }`).tool!;
    const r = await runTool(t, { file: 'quote.pdf', case: 'C-42' }, { env: {}, cwd: '/', conversationFile: port });
    expect(r.ok).toBe(true);
    const ct = got[0].headers['content-type'];
    expect(ct).toMatch(/^multipart\/form-data; boundary=/);
    const text = got[0].body.toString('latin1');
    expect(text).toContain('name="case"\r\n\r\nC-42');
    expect(text).toMatch(/name="document"; filename="quote.pdf"\r\nContent-Type: application\/pdf\r\n\r\n%PDF-1.4 quote/);
  });

  it('refuses without the conversation, a file it does not have, and one over the cap', async () => {
    const t = tool(`  method: POST\n  url: ${base}/upload\n  body_file: "{file}"`).tool!;
    expect(await runTool(t, { file: 'quote.pdf' }, { env: {}, cwd: '/' })).toEqual({ ok: false, error: BODY_FILE_NEEDS_CONVERSATION });
    expect(await runTool(t, { file: '../../etc/passwd' }, { env: {}, cwd: '/', conversationFile: port })).toMatchObject({ ok: false, error: expect.stringContaining('no file named') });
    const big = async (): Promise<ConversationFile> => ({ name: 'big.bin', type: 'application/octet-stream', data: new Uint8Array(BODY_FILE_MAX_BYTES + 1) });
    expect(await runTool(t, { file: 'big.bin' }, { env: {}, cwd: '/', conversationFile: big })).toMatchObject({ ok: false, error: expect.stringContaining('larger than') });
    expect(got).toHaveLength(0);
  });

  it('checks the address first in checked mode', async () => {
    const t = tool(`  method: POST\n  url: ${base}/upload\n  body_file: "{file}"`).tool!;
    const r = await runTool(t, { file: 'quote.pdf' }, { env: {}, cwd: '/', conversationFile: port, checkOutbound: async () => { throw new Error('refused: private address'); } });
    expect(r).toEqual({ ok: false, error: 'refused: private address' });
    expect(got).toHaveLength(0);
  });
});
