// The tool runner: shipped tools load and run (command tools too), the demo tools answer from memory, secrets are names only,
// bundles that break the rules are refused, and nothing outside CONNECTOR_OPERATIONS is served.
import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, promises as fs, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Runner } from '../src/runner.js';
import { LIMITS } from '../src/wire.js';
import { TOOL } from './fake-agentkube.js';

const httpTool = TOOL('send-sms', '```yaml\nmethod: POST\nurl: https://sms.example/v1/send?to={to}\nheaders:\n  authorization: Bearer ${SMS_TOKEN}\n  x-account: ${SMS_ACCOUNT}\nbody: \'{"to":"{to}"}\'\n```', 'kind: http\nargs:\n  to: { type: string, description: Number }\n');
const echoTool = TOOL('echo', '```sh\nnode -e "process.stdin.pipe(process.stdout)"\n```', 'kind: command\nargs:\n  word: { type: string, description: A word }\n');

let dir: string;
beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'akc-runner-')); });

describe('runner', () => {
  it('installs a shipped bundle, owner-only, and runs an http tool with the secret from /data/.env', async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const fetchImpl = (async (url: string, init: RequestInit) => { calls.push({ url, headers: init.headers as Record<string, string> }); return new Response('{"sent":true}', { status: 200 }); }) as unknown as typeof fetch;
    const r = new Runner({ dataDir: dir, env: {}, fetchImpl });
    await r.install({ version: 'v1', files: [{ path: 'tools/send-sms/TOOL.md', content: httpTool }, { path: 'tools/echo/TOOL.md', content: echoTool }] });
    expect(statSync(path.join(dir, 'tools', 'send-sms', 'TOOL.md')).mode & 0o777).toBe(0o600);
    expect(statSync(path.join(dir, 'tools')).mode & 0o777).toBe(0o700);
    writeFileSync(path.join(dir, '.env'), 'SMS_TOKEN="tok-secret-value"\n# a comment\n');
    expect(await r.handle('mcp.listTools', {})).toEqual(['echo', 'send-sms']);
    expect(await r.handle('tools.run', { name: 'send-sms', args: { to: '+15550100' } })).toEqual({ sent: true });
    expect(calls[0].url).toBe('https://sms.example/v1/send?to=+15550100');
    expect(calls[0].headers.authorization).toBe('Bearer tok-secret-value');
    // mcp.run is the same, by `skill`.
    expect(await r.handle('mcp.run', { skill: 'send-sms', args: { to: '1' } })).toEqual({ sent: true });
  });

  it('runs command tools: it is the customer\'s own machine', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    await r.install({ version: 'v1', files: [{ path: 'tools/echo/TOOL.md', content: echoTool }] });
    expect(await r.handle('tools.run', { name: 'echo', args: { word: 'hi' } })).toEqual({ word: 'hi' });
    await expect(r.handle('tools.run', { name: 'nope', args: {} })).rejects.toThrow(/no tool named/);
  });

  it('never lets an argument add shell syntax to a command tool', async () => {
    const argTool = TOOL('say', '```sh\nnode -e "console.log(JSON.stringify(process.argv.slice(1)))" {word}\n```', 'kind: command\nargs:\n  word: { type: string, description: A word }\n');
    const r = new Runner({ dataDir: dir, env: {} });
    await r.install({ version: 'v1', files: [{ path: 'tools/say/TOOL.md', content: argTool }] });
    const marker = path.join(dir, 'pwned');
    for (const word of [`x; touch ${marker}`, `$(touch ${marker})`, `\`touch ${marker}\``, `a' ; touch ${marker} ; echo 'b`, `x && touch ${marker}`]) {
      expect(await r.handle('tools.run', { name: 'say', args: { word } }), word).toEqual([word]);
    }
    await expect(fs.access(marker)).rejects.toThrow();
  });

  it('reports secret names and whether they are set, never the values', async () => {
    const r = new Runner({ dataDir: dir, env: { SMS_ACCOUNT: 'acct-from-env' } });
    await r.install({ version: 'v1', files: [{ path: 'tools/send-sms/TOOL.md', content: httpTool }] });
    writeFileSync(path.join(dir, '.env'), 'export SMS_TOKEN=tok-secret-value\n');
    const names = await r.handle('secrets.names', {});
    expect(names).toEqual([{ name: 'SMS_ACCOUNT', present: true }, { name: 'SMS_TOKEN', present: true }]);
    const all = JSON.stringify([names, r.summary(), await r.handle('mcp.describe', {}), r.hello()]);
    expect(all).not.toContain('tok-secret-value');
    expect(all).not.toContain('acct-from-env');
    await fs.rm(path.join(dir, '.env'));
    expect(await r.handle('secrets.names', {})).toEqual([{ name: 'SMS_ACCOUNT', present: true }, { name: 'SMS_TOKEN', present: false }]);
  });

  it('runs the Northwind demo tools from in-memory data when demo is on', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    expect(await r.handle('mcp.listTools', {})).toEqual([]);
    await r.setDemo(true);
    expect(await r.handle('mcp.listTools', {})).toEqual(['apply-refund', 'book-appointment', 'find-patient', 'list-appointments', 'lookup-invoice']);
    expect(await r.handle('tools.run', { name: 'lookup-invoice', args: { invoice: '24011' } })).toMatchObject({ invoice: 'INV-24011', patient: 'Dana Whitfield', balance: 50 });
    // The demo's own connection variable is not a secret the customer must set.
    expect(await r.handle('secrets.names', {})).toEqual([]);
    expect(await r.handle('meta.hello', {})).toMatchObject({ wire: 2, tools: 5, demo: true });
    await r.setDemo(false);
    expect(await r.handle('mcp.listTools', {})).toEqual([]);
  });

  it('refuses bundles with paths outside tools/<name>/ or over the size limits, keeping the tools it has', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    await r.install({ version: 'v1', files: [{ path: 'tools/echo/TOOL.md', content: echoTool }] });
    for (const p of ['tools/../.env', 'agents/main.md', 'tools/x/.env', '/etc/passwd', 'tools/x/y/z.sh']) {
      await expect(r.install({ version: 'v2', files: [{ path: p, content: 'x' }] }), p).rejects.toThrow(/not allowed/);
    }
    await expect(r.install({ version: 'v2', files: [{ path: 'tools/big/TOOL.md', content: 'x'.repeat(LIMITS.maxToolFileBytes + 1) }] })).rejects.toThrow(/too large/);
    const many = Array.from({ length: 9 }, (_, i) => ({ path: `tools/t${i}/run.sh`, content: 'x'.repeat(250 * 1024) }));
    await expect(r.install({ version: 'v2', files: many })).rejects.toThrow(/too large/);
    expect(await r.handle('mcp.listTools', {})).toEqual(['echo']);
  });

  it('serves only the allowed operations', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    for (const op of ['secrets.get', 'files.read', 'builder.run', 'models.complete', '__proto__', 'constructor']) {
      await expect(r.handle(op, {}), op).rejects.toThrow(/not allowed/);
    }
  });
});
