// The connector end to end against the fake AgentKubeApp side: root refusal, pairing once with keys kept owner-only, the poll
// loop running shipped and demo tools, refusing bad work, backing off while offline, and a clean stop.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backoffMs, BACKOFF, main, type MainOptions } from '../src/main.js';
import { newKeyPair, signWork } from '../src/wire.js';
import { FakeAgentKube, TOOL } from './fake-agentkube.js';
import { VERSION } from '../src/version.js';

const echoTool = TOOL('echo', '```sh\nnode -e "process.stdin.pipe(process.stdout)"\n```', 'kind: command\nargs:\n  word: { type: string, description: A word }\n');
const tokenTool = TOOL('ping', '```sh\necho \'{"pong":"${PING_TOKEN}"}\'\n```', 'kind: command\n');

let ak: FakeAgentKube | undefined;
afterEach(async () => { await ak?.stop(); ak = undefined; vi.restoreAllMocks(); });

const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'akc-main-'));
const until = async (f: () => boolean, ms = 5000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); } };

function start(o: Partial<MainOptions> & { env: Record<string, string | undefined> }) {
  const ac = new AbortController(); const logs: string[] = [];
  const done = main({ getuid: () => 1001, log: (m) => logs.push(m), signal: ac.signal, sleep: async () => { await new Promise((r) => setTimeout(r, 5)); }, ...o });
  return { ac, logs, done };
}

describe('main', () => {
  it('refuses to run as root', async () => {
    const fetchImpl = vi.fn();
    const logs: string[] = [];
    expect(await main({ getuid: () => 0, env: { AGENTKUBEAPP_PAIR: 'x', AGENTKUBEAPP_DATA: tmp() }, fetchImpl: fetchImpl as never, log: (m) => logs.push(m) })).toBe(1);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(logs[0]).toMatch(/refusing to run as root/);
    // The real process.getuid is what it checks by default.
    vi.spyOn(process as { getuid: () => number }, 'getuid').mockReturnValue(0);
    expect(await main({ env: { AGENTKUBEAPP_DATA: tmp() }, log: () => undefined })).toBe(1);
  });

  it('needs a pairing code the first time, and https', async () => {
    const logs: string[] = [];
    expect(await main({ getuid: () => 1001, env: { AGENTKUBEAPP_DATA: tmp() }, log: (m) => logs.push(m) })).toBe(1);
    expect(logs.join()).toMatch(/AGENTKUBEAPP_PAIR/);
    expect(await main({ getuid: () => 1001, env: { AGENTKUBEAPP_DATA: tmp(), AGENTKUBEAPP_PAIR: 'x', AGENTKUBEAPP_URL: 'http://agentkube.app' }, log: () => undefined })).toBe(1);
  });

  it('tells the container, volume and port its starter passed when it pairs; not all there or not valid: as before', async () => {
    const two = { AGENTKUBEAPP_CONTAINER: 'agentkubeapp-gateway-2', AGENTKUBEAPP_VOLUME: 'agentkubeapp-gateway-2', AGENTKUBEAPP_HOST_PORT: '8801' };
    const pairedWith = async (more: Record<string, string>) => {
      const k = ak = await new FakeAgentKube().start();
      const run = start({ env: { AGENTKUBEAPP_DATA: tmp(), AGENTKUBEAPP_PAIR: 'PAIR-1234', AGENTKUBEAPP_URL: k.url, ...more }, sandbox: false });
      await until(() => k.polls.length >= 1);
      run.ac.abort(); expect(await run.done).toBe(0);
      await k.stop(); ak = undefined;
      return k.pairs[0];
    };
    expect((await pairedWith(two)).container).toEqual({ name: 'agentkubeapp-gateway-2', volume: 'agentkubeapp-gateway-2', port: 8801 });
    const others: Array<Record<string, string>> = [{}, { ...two, AGENTKUBEAPP_CONTAINER: 'x; rm -rf /' }, { ...two, AGENTKUBEAPP_VOLUME: 'a b' }, { ...two, AGENTKUBEAPP_HOST_PORT: '99999999' }, { ...two, AGENTKUBEAPP_HOST_PORT: '' }, { AGENTKUBEAPP_CONTAINER: 'gw' }];
    for (const more of others) {
      const p = await pairedWith(more);
      expect(Object.keys(p).sort(), JSON.stringify(more)).toEqual(['code', 'label', 'publicKey', 'version']);
    }
  });

  it('stops when the pairing code is refused', async () => {
    ak = await new FakeAgentKube().start();
    const { done, logs } = start({ env: { AGENTKUBEAPP_DATA: tmp(), AGENTKUBEAPP_PAIR: 'WRONG', AGENTKUBEAPP_URL: ak.url } });
    expect(await done).toBe(1);
    expect(logs.join()).toMatch(/pairing refused/);
  });

  it('pairs once, keeps its keys owner-only, runs shipped and demo tools, and stops cleanly', async () => {
    ak = await new FakeAgentKube().start();
    ak.files = [{ path: 'tools/echo/TOOL.md', content: echoTool }, { path: 'tools/ping/TOOL.md', content: tokenTool }];
    ak.demo = true;
    const data = tmp();
    const env = { AGENTKUBEAPP_DATA: data, AGENTKUBEAPP_PAIR: 'PAIR-1234', AGENTKUBEAPP_URL: ak.url };
    // Sandbox off here: inside the test runner the connector's own script is the runner's worker, so the sandbox supervisor
    // cannot start. The sandbox has its own tests, and the image checks run it for real.
    const run = start({ env, sandbox: false });
    await until(() => ak!.toolFetches === 1 && ak!.polls.length >= 2);
    const id = [...ak.connectors.keys()][0];

    // Keys and pairing are in the data folder, mode 0600, and only the public half was ever sent.
    const file = path.join(data, 'connector.json');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    expect(saved).toMatchObject({ connectorId: id, org: 'org-1', serverKey: ak.server.publicKey });
    expect(JSON.stringify(ak.pairs)).not.toContain(saved.privateKey);
    expect(statSync(path.join(data, 'state.json')).mode & 0o777).toBe(0o600);

    // The poll after loading reports the tools, with secret names only.
    const reported = ak.polls.find((p) => p.tools?.some((t) => t.name === 'echo'))!;
    expect(reported.tools!.find((t) => t.name === 'ping')!.secrets).toEqual([{ name: 'PING_TOKEN', present: false }]);
    expect(reported.toolsVersion).toBe(ak.toolsVersion);

    // A shipped command tool and a demo tool run; forged work is dropped and never answered.
    const forged = signWork({ id: 'w-forged', connectorId: id, op: 'tools.run', args: { name: 'echo', args: { word: 'x' } }, expiresAt: Date.now() + 10_000, nonce: 'nf' }, newKeyPair().privateKey);
    const a = ak.work(id, 'tools.run', { name: 'echo', args: { word: 'hi' } });
    const b = ak.work(id, 'mcp.run', { skill: 'find-patient', args: { name: 'Dana' } });
    const c = ak.work(id, 'meta.hello', {});
    ak.queue.push(forged, a, b, c, a);
    await until(() => ak!.answers.length >= 3);
    await new Promise((r) => setTimeout(r, 100));
    const byId = Object.fromEntries(ak.answers.map((x) => [x.id, x]));
    expect(ak.answers).toHaveLength(3);
    expect(byId[a.id]).toEqual({ id: a.id, result: { word: 'hi' } });
    expect(byId[b.id]).toMatchObject({ result: [{ id: 'p-1001', name: 'Dana Whitfield' }] });
    expect(byId[c.id]).toMatchObject({ result: { version: VERSION, wire: 3, tools: 7, demo: true } });
    expect(byId['w-forged']).toBeUndefined();
    expect(run.logs.join('\n')).toMatch(/refused work item w-forged: bad signature/);

    run.ac.abort();
    expect(await run.done).toBe(0);

    // Restarted with the same volume (and the same code still in its environment): no second pairing, no refetch.
    const again = start({ env });
    const polls = ak.polls.length;
    await until(() => ak!.polls.length > polls);
    expect(ak.pairs).toHaveLength(1);
    expect(ak.toolFetches).toBe(1);
    again.ac.abort();
    expect(await again.done).toBe(0);

    // A new code (a new `docker run` after a Disconnect) pairs again with a new key.
    ak.codes.add('PAIR-5678');
    const third = start({ env: { ...env, AGENTKUBEAPP_PAIR: 'PAIR-5678' } });
    await until(() => ak!.pairs.length === 2 && ak!.polls.length > polls + 1);
    expect(ak.pairs[1].publicKey).not.toBe(ak.pairs[0].publicKey);
    third.ac.abort();
    expect(await third.done).toBe(0);

    // A code that is refused (used or expired) leaves the working pairing as it is.
    const fourth = start({ env: { ...env, AGENTKUBEAPP_PAIR: 'PAIR-SPENT' } });
    const before = ak.polls.length;
    await until(() => ak!.polls.length > before);
    expect(fourth.logs.join()).toMatch(/keeping this gateway's existing pairing/);
    expect(JSON.parse(readFileSync(file, 'utf8')).publicKey).toBe(ak.pairs[1].publicKey);
    fourth.ac.abort();
    expect(await fourth.done).toBe(0);
  });

  it('backs off while AgentKubeApp is offline and carries on when it is back', async () => {
    ak = await new FakeAgentKube().start();
    const port = Number(new URL(ak.url).port);
    const waits: number[] = [];
    const ac = new AbortController(); const logs: string[] = [];
    const done = main({ getuid: () => 1001, env: { AGENTKUBEAPP_DATA: tmp(), AGENTKUBEAPP_PAIR: 'PAIR-1234', AGENTKUBEAPP_URL: ak.url }, signal: ac.signal, log: (m) => logs.push(m), sleep: async (ms) => { waits.push(ms); await new Promise((r) => setTimeout(r, 5)); } });
    await until(() => ak!.polls.length >= 1);
    await ak.stop();
    await until(() => waits.length >= 5);
    expect(logs.join('\n')).toMatch(/cannot reach AgentKubeApp/);
    // Doubling, with jitter of at most 20 percent either way.
    for (const [i, w] of waits.slice(0, 5).entries()) { const base = 1000 * 2 ** i; expect(w).toBeGreaterThanOrEqual(base * 0.8); expect(w).toBeLessThanOrEqual(base * 1.2); }
    const back = new FakeAgentKube();
    Object.assign(back, { server: ak.server, connectors: ak.connectors });
    ak = await back.start(port);
    const id = [...ak.connectors.keys()][0];
    ak.queue.push(ak.work(id, 'meta.hello', {}));
    await until(() => ak!.answers.length === 1, 10_000);
    expect(logs.join('\n')).toMatch(/connected to AgentKubeApp/);
    ac.abort();
    expect(await done).toBe(0);
  });

  it('caps the backoff at a minute', () => {
    expect(backoffMs(1, () => 0.5)).toBe(BACKOFF.firstMs);
    expect(backoffMs(4, () => 0.5)).toBe(8_000);
    expect(backoffMs(30, () => 0.5)).toBe(BACKOFF.maxMs);
    expect(backoffMs(30, () => 1)).toBeLessThanOrEqual(BACKOFF.maxMs * 1.2);
  });

  it('backs off while pairing when AgentKubeApp cannot be reached, and stops on SIGTERM', async () => {
    const waits: number[] = []; const ac = new AbortController();
    const fetchImpl = (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
    const done = main({ getuid: () => 1001, env: { AGENTKUBEAPP_DATA: tmp(), AGENTKUBEAPP_PAIR: 'PAIR-1234' }, fetchImpl, signal: ac.signal, log: () => undefined, sleep: async (ms) => { waits.push(ms); if (waits.length === 3) ac.abort(); } });
    expect(await done).toBe(0);
    expect(waits).toHaveLength(3);
    expect(waits[2]).toBeGreaterThan(waits[0]);
  });
});
