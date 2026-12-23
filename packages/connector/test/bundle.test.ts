// The image's bundle: only the connector, three runtime files and their libraries go in (never the runtime's index), it
// passes the no-IP check, the check catches each kind of leak, and the bundled connector really pairs and runs a tool.
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeAgentKube } from './fake-agentkube.js';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = (n: string) => path.join(PKG, 'scripts', n);
type Bundle = { bundle: (o?: { outfile?: string }) => Promise<{ outfile: string; bytes: number; inputs: string[] }> };
type Check = { checkNoIp: (t: string[], o?: { protect?: string[]; env?: Record<string, string | undefined> }) => Promise<{ problems: string[]; files: number; phrases: number }>; INTERNAL_NAMES: string[] };

let built: { outfile: string; bytes: number; inputs: string[] };
let check: Check;
const outDir = mkdtempSync(path.join(os.tmpdir(), 'akc-bundle-'));
beforeAll(async () => {
  const b = (await import(SCRIPT('bundle.mjs'))) as Bundle;
  built = await b.bundle({ outfile: path.join(outDir, 'connector.mjs') });
  check = (await import(SCRIPT('no-ip-check.mjs'))) as Check;
}, 60_000);

let ak: FakeAgentKube | undefined;
afterEach(async () => { await ak?.stop(); ak = undefined; });

/** A folder holding one planted file. */
function plant(name: string, content: string): string {
  const d = mkdtempSync(path.join(os.tmpdir(), 'akc-plant-'));
  writeFileSync(path.join(d, name), content);
  return d;
}

describe('bundle', () => {
  it('holds the connector and only the runtime files it imports by path, never the runtime index', () => {
    const runtime = built.inputs.filter((p) => p.startsWith('packages/') && !p.startsWith('packages/connector/') && !p.startsWith('packages/spec/'));
    // a2a.ts: the tool kind a2a (another organization's A2A agent), imported by run.ts
    expect(runtime.sort()).toEqual(['packages/tools/src/a2a.ts', 'packages/tools/src/demo/data.ts', 'packages/tools/src/error-text.ts', 'packages/tools/src/html.ts', 'packages/tools/src/run.ts', 'packages/tools/src/toolfile.ts']);
    expect(built.inputs.some((p) => p.includes('packages/gateway/'))).toBe(false);
    for (const p of built.inputs) expect(p, p).not.toMatch(/builder|engine|console|admin|saas|control|learning|@modelcontextprotocol|hono/);
    const text = readFileSync(built.outfile, 'utf8');
    expect(text).not.toMatch(/sourceMappingURL/);
    expect(text).not.toMatch(/\/\*[!*]|@license|@preserve/);
    expect(built.bytes).toBeLessThan(1024 * 1024);
  });

  it('passes the no-IP check, and the check fails on each kind of leak', async () => {
    const real = await check.checkNoIp([built.outfile], { env: {} });
    expect(real.problems).toEqual([]);
    // Text given as protected.
    const ours = 'Always route the caller to the intake step before quoting a price and never skip the eligibility review for new patients under any circumstances at all.';
    const prot = plant('ours.md', ours);
    expect((await check.checkNoIp([plant('b.mjs', `x="${ours}"`)], { protect: [prot], env: {} })).problems.join()).toMatch(/protected text/);
    expect((await check.checkNoIp([plant('b2.mjs', 'x="something else entirely, nothing shared with the protected text at all"')], { protect: [prot], env: {} })).problems).toEqual([]);

    for (const n of check.INTERNAL_NAMES) expect((await check.checkNoIp([plant('c.mjs', `import "${n}/x";`)])).problems.join(), n).toMatch(/internal name/);
    expect((await check.checkNoIp([plant('connector.mjs.map', '{}')])).problems.join()).toMatch(/source map file/);
    expect((await check.checkNoIp([plant('d.mjs', 'x;\n//# sourceMappingURL=d.mjs.map')])).problems.join()).toMatch(/source map reference/);
    expect((await check.checkNoIp([plant('server.key', 'k')])).problems.join()).toMatch(/key file/);
    expect((await check.checkNoIp([plant('e.mjs', '-----BEGIN PRIVATE KEY-----\nMC4CAQ\n-----END PRIVATE KEY-----')])).problems.join()).toMatch(/key material/);
  }, 30_000);

  it('the check script exits non-zero on a leak and zero on the real bundle', () => {
    const bad = spawnSync(process.execPath, [SCRIPT('no-ip-check.mjs'), plant('f.mjs', 'require("@agentkubeapp/saas")')], { encoding: 'utf8' });
    expect(bad.status).toBe(1);
    expect(bad.stderr).toMatch(/FAILED/);
    const good = spawnSync(process.execPath, [SCRIPT('no-ip-check.mjs'), outDir], { encoding: 'utf8' });
    expect(good.stdout).toMatch(/passed/);
    expect(good.status).toBe(0);
  }, 30_000);

  it('the bundled connector pairs, runs a demo tool and stops on SIGTERM', async () => {
    ak = await new FakeAgentKube().start();
    ak.demo = true;
    const data = mkdtempSync(path.join(os.tmpdir(), 'akc-bundled-'));
    const child = spawn(process.execPath, [built.outfile], { env: { PATH: process.env.PATH, AGENTKUBEAPP_PAIR: 'PAIR-1234', AGENTKUBEAPP_URL: ak.url, AGENTKUBEAPP_DATA: data }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
    const t = Date.now();
    while (ak.polls.length < 2) { if (Date.now() - t > 10_000) throw new Error(`no polls: ${out}`); await new Promise((r) => setTimeout(r, 20)); }
    const id = [...ak.connectors.keys()][0];
    const w = ak.work(id, 'tools.run', { name: 'lookup-invoice', args: { invoice: 'INV-24020' } });
    const answer = ak.nextAnswer();
    ak.queue.push(w);
    expect(await answer).toMatchObject({ id: w.id, result: { invoice: 'INV-24020', patient: 'Marcus Lee', status: 'disputed' } });
    const exited = new Promise<number | null>((r) => child.on('exit', (code) => r(code)));
    child.kill('SIGTERM');
    expect(await exited).toBe(0);
    expect(out).toMatch(/paired: gateway c-1/);
    expect(out).toMatch(/stopped/);
  }, 30_000);
});
