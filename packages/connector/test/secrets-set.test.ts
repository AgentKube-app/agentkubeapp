// secrets.set: a value locked for this gateway is saved on one line of /data/.env and read back exactly as typed; every other
// line stays; other names, gateways and the gateway's own settings are refused; the value is never logged or answered.
import { beforeEach, describe, expect, it } from 'vitest';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sealValue } from '@agentkubeapp/spec';
import { Runner } from '../src/runner.js';
import { parseDotEnv, readDotEnv, withDotEnvLine, writePrivate } from '../src/store.js';
import { CONNECTOR_OPERATIONS, GATEWAY_KEYS_WIRE, WIRE_VERSION, type InventoryResult, type SecretsSetResult } from '../src/wire.js';
import { TOOL } from './fake-agentkube.js';

const ME = { org: 'org-1', connectorId: 'gw-1' };
let dir: string; let logs: string[];
beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'akc-set-')); logs = []; });
const env = () => path.join(dir, '.env');
const gateway = (o: { env?: Record<string, string>; me?: typeof ME; dir?: string } = {}) => new Runner({ dataDir: o.dir ?? dir, env: o.env ?? {}, identity: o.me ?? ME, log: (m) => logs.push(m) });
const keyOf = async (r: Runner) => ((await r.handle('secrets.inventory', { files: [] })) as InventoryResult).sealKey!;
const atOf = async (r: Runner) => ((await r.handle('secrets.inventory', { files: [] })) as InventoryResult).sealAt!;
const save = async (r: Runner, name: string, value: string, f: Partial<{ org: string; gateway: string; name: string; address: string }> = {}, address?: string) =>
  r.handle('secrets.set', { name, sealed: await sealValue(value, await keyOf(r), { org: ME.org, gateway: ME.connectorId, name, ...(address ? { address } : {}), ...f }, await atOf(r)), ...(address ? { address } : {}) }) as Promise<SecretsSetResult>;

const TYPED = ['plain', ' both ends ', 'a # b', '#start', 'a=b==', '"quoted"', "'single'", '"', "'", '""', 'it\'s "both"', 'back\\slash\\n', '${OTHER}', '$(id) `id`', 'é🔑\u00a0', 'export X=1', '\ufeffbom'];

describe('one line of /data/.env', () => {
  it('every value reads back exactly as typed, new or replacing, and the other lines stay byte for byte', () => {
    for (const v of TYPED) {
      expect(parseDotEnv(withDotEnvLine('', 'K', v)).K, v).toBe(v);
      const before = '# my keys\nA=1 # one\n\nexport K=\'old\'\r\n  B = "2"\n#K=commented\nKK=3';
      const after = withDotEnvLine(before, 'K', v);
      expect(parseDotEnv(after), v).toEqual({ A: '1', K: v, B: '2', KK: '3' });
      expect(after).toBe(before.replace("export K='old'", () => `export K="${v}"`));
      expect(withDotEnvLine(before, 'NEW', v)).toBe(`${before}\nNEW="${v}"\n`);
    }
  });
  it('a name set twice: the line that counts is the one replaced', () => {
    expect(withDotEnvLine('K=1\nK=2\nZ=3\n', 'K', 'new')).toBe('K=1\nK="new"\nZ=3\n');
  });
});

describe('secrets.set', () => {
  it('is an operation of wire 4', () => {
    expect(CONNECTOR_OPERATIONS).toContain('secrets.set');
    expect([WIRE_VERSION, GATEWAY_KEYS_WIRE]).toEqual([4, 4]);
  });

  it('missing, saved, set: a tool reads exactly the value; nothing says it; files are private', async () => {
    const r = gateway();
    await r.install({ version: 'v1', files: [{ path: 'tools/show/TOOL.md', content: TOOL('show', '```sh\nnode -e "console.log(JSON.stringify({v:process.env.SERVICE_KEY}))"\n: ${SERVICE_KEY}\n```', 'kind: command\n') }] });
    const status = async () => ((await r.handle('secrets.inventory', { files: [] })) as InventoryResult).keys;
    expect(await status()).toMatchObject([{ name: 'SERVICE_KEY', status: 'missing' }]);
    for (const v of TYPED) {
      expect(await save(r, 'SERVICE_KEY', v)).toEqual({ name: 'SERVICE_KEY', source: '.env' });
      expect(readDotEnv(env()).SERVICE_KEY).toBe(v);
    }
    const secret = 'made-up-SENTINEL "x" # = 1';
    const answer = await save(r, 'SERVICE_KEY', secret);
    expect(await status()).toMatchObject([{ name: 'SERVICE_KEY', status: 'set', source: '.env' }]);
    expect(await r.handle('tools.run', { name: 'show', args: {} })).toEqual({ v: secret });
    expect(JSON.stringify([answer, await status(), r.summary(), logs])).not.toContain('SENTINEL');
    expect(statSync(env()).mode & 0o777).toBe(0o600);
    expect(statSync(path.join(dir, 'seal-key.json')).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir).filter((f) => /\.\d+\.tmp$/.test(f))).toEqual([]);
  });

  it('keeps one locking pair, in its own file: a restart opens what was locked before', async () => {
    const a = gateway(); const key = await keyOf(a);
    const sealed = await sealValue('v', key, { org: ME.org, gateway: ME.connectorId, name: 'K' }, await atOf(a));
    const b = gateway();
    expect(await keyOf(b)).toBe(key);
    expect(await b.handle('secrets.set', { name: 'K', sealed })).toEqual({ name: 'K', source: '.env' });
    expect(existsSync(path.join(dir, 'connector.json'))).toBe(false);
    writeFileSync(path.join(dir, 'seal-key.json'), 'broken');
    expect(await keyOf(gateway())).not.toBe(key);
  });

  it('refuses a value locked for another name, gateway or organization, by another gateway\'s key, or not locked; the file stays', async () => {
    const r = gateway(); writeFileSync(env(), 'K=keep\n');
    for (const f of [{ name: 'OTHER' }, { gateway: 'gw-2' }, { org: 'org-2' }, { address: 'https://evil.example' }]) await expect(save(r, 'K', 'SENTINEL', f)).rejects.toThrow(/another name, address or gateway/);
    const other = gateway({ dir: mkdtempSync(path.join(os.tmpdir(), 'akc-set2-')), me: { ...ME, connectorId: 'gw-2' } });
    const sealed = await sealValue('SENTINEL', await keyOf(r), { org: ME.org, gateway: ME.connectorId, name: 'K' }, await atOf(r));
    await expect(other.handle('secrets.set', { name: 'K', sealed })).rejects.toThrow(/another name, address or gateway/);
    for (const bad of ['SENTINEL', { value: 'SENTINEL' }, { ...sealed, value: 'SENTINEL' }, undefined]) await expect(r.handle('secrets.set', { name: 'K', sealed: bad })).rejects.toThrow(/not locked/);
    for (const name of ['AGENTKUBEAPP_URL', 'NODE_OPTIONS', 'LD_AUDIT', 'BASH_ENV', 'A B', '', '__proto__ x']) await expect(r.handle('secrets.set', { name, sealed })).rejects.toThrow();
    expect(readFileSync(env(), 'utf8')).toBe('K=keep\n');
    expect(logs.join()).not.toContain('SENTINEL');
  });

  it('says when the container\'s environment has the name and wins', async () => {
    const r = gateway({ env: { K: 'from-env' } });
    expect(await save(r, 'K', 'v')).toEqual({ name: 'K', source: '.env', shadowed: true });
    expect(((await r.handle('secrets.inventory', { files: [{ path: 'agents/a.md', content: '${K}' }] })) as InventoryResult).keys[0]).toMatchObject({ source: 'env' });
  });

  const at = () => path.join(dir, 'key-addresses.json');
  it('keeps the address the value was locked for, beside the others; an address alone is a confirmed one', async () => {
    writeFileSync(at(), JSON.stringify({ Z: 'https://z.example' })); chmodSync(at(), 0o640);
    const r = gateway();
    expect(await save(r, 'K', 'v', {}, 'https://a.example')).toEqual({ name: 'K', source: '.env', address: 'https://a.example' });
    expect(JSON.parse(readFileSync(at(), 'utf8'))).toEqual({ Z: 'https://z.example', K: 'https://a.example' });
    expect(statSync(at()).mode & 0o777).toBe(0o640);
    expect(await r.handle('secrets.set', { name: 'K', address: 'https://b.example' })).toEqual({ name: 'K', address: 'https://b.example' });
    expect(JSON.parse(readFileSync(at(), 'utf8')).K).toBe('https://b.example');
    expect(readDotEnv(env()).K).toBe('v');
    for (const bad of ['b.example', 'https://b.example/x', 'file:///x', 1, null]) await expect(r.handle('secrets.set', { name: 'K', address: bad })).rejects.toThrow();
    expect(logs.join()).not.toContain('"v"');
  });
  it('a broken address file, or one that can\'t be written, does not turn a save into a failure', async () => {
    writeFileSync(at(), 'broken');
    expect(await save(gateway(), 'K', 'v', {}, 'https://a.example')).toMatchObject({ source: '.env' });
    expect(JSON.parse(readFileSync(at(), 'utf8'))).toEqual({ K: 'https://a.example' });
    rmSync(at()); mkdirSync(at());
    expect(await save(gateway(), 'K', 'v2', {}, 'https://a.example')).toMatchObject({ source: '.env' });
    expect(readDotEnv(env()).K).toBe('v2');
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });
  it('a locked value can\'t be sent again after a later save, also after a restart, nor a day later', async () => {
    const r = gateway();
    const lock = async (v: string, atMs?: number) => ({ name: 'K', sealed: await sealValue(v, await keyOf(r), { org: ME.org, gateway: ME.connectorId, name: 'K' }, atMs ?? await atOf(r)) });
    const old = await lock('old');
    await r.handle('secrets.set', old);
    await save(r, 'K', 'new');
    for (const g of [r, gateway()]) await expect(g.handle('secrets.set', old)).rejects.toThrow(/locked before K was last saved here/);
    await expect(r.handle('secrets.set', await lock('stale', Date.now() - 25 * 3_600_000))).rejects.toThrow(/too long ago/);
    expect(readDotEnv(env()).K).toBe('new');
  });
  it('a write that fails half way leaves no part of a file with the value', async () => {
    mkdirSync(path.join(dir, 'full')); const file = path.join(dir, 'full', '.env');
    mkdirSync(file); // the replacing step fails, as a full disk makes the writing step fail
    await expect(writePrivate(file, 'K=SENTINEL')).rejects.toThrow();
    expect(readdirSync(path.join(dir, 'full'))).toEqual(['.env']);
  });
  it('a line written by hand under a name that can\'t be saved here still reaches the tools', async () => {
    writeFileSync(env(), 'SSL_CERT_FILE=/data/ca.pem\n');
    await save(gateway(), 'K', 'v');
    expect(readDotEnv(env())).toEqual({ SSL_CERT_FILE: '/data/ca.pem', K: 'v' });
  });

  it('saves at the same time never lose a line, and a file it can\'t read is never replaced', async () => {
    const r = gateway();
    await Promise.all(Array.from({ length: 12 }, (_, i) => save(r, `K${i}`, `v${i}`)));
    expect(readDotEnv(env())).toEqual(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`K${i}`, `v${i}`])));
    chmodSync(env(), 0o000);
    if (process.getuid?.() !== 0) await expect(save(r, 'K0', 'SENTINEL')).rejects.toThrow(/could not write \/data\/.env \(EACCES\)\. Nothing was saved/);
    chmodSync(env(), 0o600);
    expect(readDotEnv(env()).K0).toBe('v0');
  });

  it('follows a link to the file it names', async () => {
    const real = path.join(dir, 'real.env'); writeFileSync(real, 'A=1\n'); symlinkSync(real, env());
    await save(gateway(), 'K', 'v');
    expect(readFileSync(real, 'utf8')).toBe('A=1\nK="v"\n');
  });
});
