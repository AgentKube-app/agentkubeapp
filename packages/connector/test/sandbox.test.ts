// Item 6a on the gateway: tool packages (tools.prepare: exact versions, OSV refusal, idempotent installs, read-only folders,
// the 30-day sweep), the sandbox settings (sandbox.config, meta.hello), the memory budget's eviction order, the network
// allowlist and its proxy, and bubblewrap's arguments. The sandbox itself runs in the Docker check (checks/sandbox.sh).
import { describe, it, expect, beforeEach } from 'vitest';
import { existsSync, mkdtempSync, promises as fs, statSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { checkPrepare, cvss3Score, osvCheck, PackageStore, refusal, resolvedOf, registryHosts, libraryEnv, type InstallExec } from '../src/packages.js';
import { allowList, hostAllowed, normalizeHost, startProxy } from '../src/proxy.js';
import { checkSandboxConfig, loadSandboxConfig, memoryLimitMb, planBudget, EVICT_IDLE_MS, EXTRA_IDLE_MS } from '../src/sandbox-config.js';
import { aclOpen, bwrapArgs, DOTNET_NEEDS_DROP, DOTNET_NEEDS_OWN_USER, dotnetSandboxRefusal, dropReason, groupId, modeLine, nextPoolUid, SANDBOX, SandboxManager, sandboxMode, uidsRunning, usernsArgs, type ProbeFacts } from '../src/sandbox.js';
import { treeOf, UID_POOL } from '../src/supervisor.js';
import { Runner, PACKAGES_NOT_INSTALLED } from '../src/runner.js';
import { CONNECTOR_OPERATIONS, SANDBOX_DEFAULTS, packageSetHash } from '../src/wire.js';
import { TOOL } from './fake-agentkube.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'akc-sbx-')); });

const set = (npm: string[], pip: string[] = []) => ({ hash: packageSetHash(npm, pip), npm, pip });
/** OSV answering from a table: package spec → advisory ids; advisory id → its record. */
function osv(found: Record<string, string[]>, vulns: Record<string, object> = {}, calls: string[] = []): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    calls.push(String(url));
    if (String(url).endsWith('/querybatch')) {
      const q = JSON.parse(String(init?.body)) as { queries: Array<{ package: { name: string; ecosystem: string }; version: string }> };
      return Response.json({ results: q.queries.map((x) => ({ vulns: (found[`${x.package.name}${x.package.ecosystem === 'PyPI' ? '==' : '@'}${x.version}`] ?? []).map((id) => ({ id })) })) });
    }
    const id = decodeURIComponent(String(url).split('/').pop()!);
    return vulns[id] ? Response.json(vulns[id]) : new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
}
/** An installer that writes what npm / pip would: a lockfile and node_modules, or a .dist-info folder. */
function fakeInstaller(log: string[][] = []): InstallExec {
  return async (argv) => {
    log.push(argv);
    const at = (flag: string) => argv[argv.indexOf(flag) + 1];
    if (argv.includes('--prefix')) {
      const d = at('--prefix');
      const pkgs = argv.slice(argv.indexOf(d) + 1);
      const lock: Record<string, object> = { '': {} };
      for (const p of pkgs) {
        const i = p.lastIndexOf('@'); const name = p.slice(0, i);
        await fs.mkdir(path.join(d, 'node_modules', name), { recursive: true });
        await fs.writeFile(path.join(d, 'node_modules', name, 'index.js'), 'module.exports = 1;\n');
        lock[`node_modules/${name}`] = { version: p.slice(i + 1) };
      }
      await fs.writeFile(path.join(d, 'package-lock.json'), JSON.stringify({ packages: lock }));
    } else {
      const d = at('--target');
      for (const p of argv.slice(argv.indexOf(d) + 1)) { const [n, v] = p.split('=='); await fs.mkdir(path.join(d, `${n}-${v}.dist-info`), { recursive: true }); }
    }
    return { code: 0, stdout: '', stderr: '' };
  };
}

describe('tool packages: tools.prepare', () => {
  it('takes exact versions only, and a hash that matches the lists', () => {
    expect(checkPrepare(set(['cheerio@1.0.0', '@scope/x@2.0.1'], ['beautifulsoup4==4.13.4'])).npm).toEqual(['cheerio@1.0.0', '@scope/x@2.0.1']);
    for (const bad of [['cheerio@^1.0.0'], ['cheerio@latest'], ['cheerio'], ['cheerio@1.0'], ['git+https://x/y.git'], ['cheerio@1.0.0; rm -rf /']]) {
      expect(() => checkPrepare(set(bad))).toThrow(/exact version/);
    }
    for (const bad of [['requests>=2'], ['requests'], ['requests==2.0.0rc1'], ['requests[socks]==2.0.0']]) expect(() => checkPrepare(set([], bad))).toThrow(/exact version/);
    expect(() => checkPrepare({ ...set(['ms@2.1.3']), hash: packageSetHash(['ms@2.1.2'], []) })).toThrow(/does not match/);
    expect(() => checkPrepare({ hash: '../etc', npm: ['ms@2.1.3'], pip: [] })).toThrow(/sha256/);
    expect(() => checkPrepare(set([], []))).toThrow(/no packages/);
    // The same formula as the runtime's packageHash: sorted lists, order does not matter.
    expect(packageSetHash(['b@1.0.0', 'a@1.0.0'], [])).toBe(packageSetHash(['a@1.0.0', 'b@1.0.0'], []));
    expect(packageSetHash(['a@1.0.0'], [])).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses malware and CRITICAL / HIGH advisories with their ids, and refuses when OSV cannot be reached', async () => {
    const vulns = {
      'GHSA-aaaa-bbbb-cccc': { id: 'GHSA-aaaa-bbbb-cccc', database_specific: { severity: 'HIGH' } },
      'GHSA-mmmm-mmmm-mmmm': { id: 'GHSA-mmmm-mmmm-mmmm', database_specific: { severity: 'MODERATE' } },
      'PYSEC-2024-1': { id: 'PYSEC-2024-1', severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' }] },
    };
    await expect(osvCheck(['evil@1.0.0'], osv({ 'evil@1.0.0': ['MAL-2025-1234'] }, vulns))).rejects.toThrow(/refused: evil@1.0.0 \(MAL-2025-1234\)/);
    await expect(osvCheck(['a@1.0.0'], osv({ 'a@1.0.0': ['GHSA-aaaa-bbbb-cccc'] }, vulns))).rejects.toThrow(/GHSA-aaaa-bbbb-cccc/);
    await expect(osvCheck(['req==1.0.0'], osv({ 'req==1.0.0': ['PYSEC-2024-1'] }, vulns))).rejects.toThrow(/PYSEC-2024-1/);
    // A moderate advisory does not refuse.
    await expect(osvCheck(['a@1.0.0'], osv({ 'a@1.0.0': ['GHSA-mmmm-mmmm-mmmm'] }, vulns))).resolves.toBeUndefined();
    const down = (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch;
    await expect(osvCheck(['a@1.0.0'], down)).rejects.toThrow(/could not check the packages.*nothing was installed/);
    expect(cvss3Score('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H')).toBe(9.8);
    expect(cvss3Score('CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:L/I:N/A:N')).toBe(4.3);
    expect(refusal({ id: 'X', affected: [{ ecosystem_specific: { severity: 'CRITICAL' } }] })).toBe('critical');
    expect(refusal({ id: 'X' })).toBeNull();
  });

  it('installs once (idempotent), with --ignore-scripts and wheels only, read-only, and checks what the install pulled in', async () => {
    const calls: string[][] = []; const seen: string[] = [];
    const store = new PackageStore({ root: path.join(dir, 'tools'), env: {}, exec: fakeInstaller(calls), fetchImpl: osv({}, {}, seen) });
    const a = set(['ms@2.1.3'], ['six==1.17.0']);
    const r = await store.prepare(a);
    expect(r).toEqual({ ready: true, hash: a.hash, installed: ['ms@2.1.3', 'six==1.17.0'] });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual(expect.arrayContaining(['install', '--ignore-scripts', '--no-audit', '--no-fund', '--omit=dev', 'ms@2.1.3']));
    expect(calls[0][0]).toBe('/opt/installer/bin/npm');
    expect(calls[1]).toEqual(expect.arrayContaining(['-m', 'pip', 'install', '--only-binary=:all:', '--target', 'six==1.17.0']));
    const d = path.join(dir, 'tools', a.hash);
    expect(statSync(d).mode & 0o777).toBe(0o555);
    expect(statSync(path.join(d, 'npm', 'node_modules', 'ms', 'index.js')).mode & 0o222).toBe(0);
    const meta = JSON.parse(await fs.readFile(path.join(d, 'meta.json'), 'utf8'));
    expect(meta).toMatchObject({ hash: a.hash, npm: ['ms@2.1.3'], pip: ['six==1.17.0'], resolved: ['ms@2.1.3', 'six==1.17.0'] });
    expect(await resolvedOf(d)).toEqual(['ms@2.1.3', 'six==1.17.0']);
    // Again: ready at once, no install.
    expect(await store.prepare(a)).toMatchObject({ ready: true });
    expect(calls).toHaveLength(2);
    // Two at once install once.
    const b = set(['left-pad@1.3.0']);
    await Promise.all([store.prepare(b), store.prepare(b)]);
    expect(calls).toHaveLength(3);
  });

  it('refuses a dependency the install pulled in when it has an advisory, and leaves nothing behind', async () => {
    const exec: InstallExec = async (argv) => {
      const d = argv[argv.indexOf('--prefix') + 1];
      await fs.mkdir(path.join(d, 'node_modules', 'bad'), { recursive: true });
      await fs.writeFile(path.join(d, 'package-lock.json'), JSON.stringify({ packages: { '': {}, 'node_modules/good': { version: '1.0.0' }, 'node_modules/bad': { version: '6.6.6' } } }));
      return { code: 0, stdout: '', stderr: '' };
    };
    const store = new PackageStore({ root: path.join(dir, 'tools'), env: {}, exec, fetchImpl: osv({ 'bad@6.6.6': ['MAL-2025-9'] }) });
    await expect(store.prepare(set(['good@1.0.0']))).rejects.toThrow(/refused: bad@6.6.6 \(MAL-2025-9\)/);
    expect(await fs.readdir(path.join(dir, 'tools'))).toEqual([]);
  });

  it('uses the configured registries, and the sweep removes sets unused for 30 days (not those in use)', async () => {
    expect(registryHosts({}).allow).toEqual(new Set(['registry.npmjs.org', 'pypi.org', 'files.pythonhosted.org']));
    expect(registryHosts({ AGENTKUBEAPP_NPM_REGISTRY: 'https://npm.corp.example/', AGENTKUBEAPP_PIP_INDEX: 'https://pypi.corp.example/simple' }).allow).toEqual(new Set(['npm.corp.example', 'pypi.corp.example']));
    const store = new PackageStore({ root: path.join(dir, 'tools'), env: {}, exec: fakeInstaller(), fetchImpl: osv({}) });
    const a = set(['ms@2.1.3']); const b = set(['ms@2.1.2']);
    await store.prepare(a); await store.prepare(b);
    const old = new Date(Date.now() - 31 * 24 * 3600_000);
    await fs.utimes(store.dir(a.hash), old, old); await fs.utimes(store.dir(b.hash), old, old);
    expect(await store.sweep(new Set([b.hash]))).toBe(1);
    expect(await store.has(a.hash)).toBe(false);
    expect(await store.has(b.hash)).toBe(true);
    await store.touch(b.hash);
    expect(await store.sweep()).toBe(0);
    expect(libraryEnv({ NODE_PATH: '/opt/node-libs/node_modules' }, '/data/tools/h')).toEqual({ NODE_PATH: '/data/tools/h/npm/node_modules:/opt/node-libs/node_modules', PYTHONPATH: '/data/tools/h/pip' });
  });
});

describe('the runner: tools.prepare, sandbox.config, packages on tools.run', () => {
  const nodeTool = TOOL('uses-ms', '```sh\nnode -e "console.log(JSON.stringify({ ok: require(\'ms\') !== undefined, two: require(\'ms\')(\'2h\') }))"\n```', 'kind: command\n');

  it('serves the new operations, keeps settings in /data/config/sandbox.json and reports them in meta.hello', async () => {
    expect(CONNECTOR_OPERATIONS).toEqual(expect.arrayContaining(['tools.prepare', 'sandbox.config']));
    const r = new Runner({ dataDir: dir, env: {} });
    expect(await r.handle('meta.hello', {})).toMatchObject({ sandbox: SANDBOX_DEFAULTS, isolation: 'weak' });
    expect(await r.handle('sandbox.config', { budgetPct: 50, idleMinutes: 5, callMemoryMb: 512, callSeconds: 60 })).toEqual({ config: { budgetPct: 50, idleMinutes: 5, callMemoryMb: 512, callSeconds: 60 } });
    expect(JSON.parse(await fs.readFile(path.join(dir, 'config', 'sandbox.json'), 'utf8'))).toEqual({ budgetPct: 50, idleMinutes: 5, callMemoryMb: 512, callSeconds: 60 });
    expect(statSync(path.join(dir, 'config', 'sandbox.json')).mode & 0o777).toBe(0o600);
    await expect(r.handle('sandbox.config', { budgetPct: 99 })).rejects.toThrow(/budgetPct must be a whole number from 10 to 90/);
    await expect(r.handle('sandbox.config', { callSeconds: 1.5 })).rejects.toThrow(/callSeconds/);
    // A partial update keeps the rest; a new connector reads the file back.
    expect(await r.handle('sandbox.config', { idleMinutes: 20 })).toEqual({ config: { budgetPct: 50, idleMinutes: 20, callMemoryMb: 512, callSeconds: 60 } });
    expect(loadSandboxConfig(dir)).toEqual({ budgetPct: 50, idleMinutes: 20, callMemoryMb: 512, callSeconds: 60 });
    expect((await new Runner({ dataDir: dir, env: {} }).handle('meta.hello', {}) as { sandbox: unknown }).sandbox).toEqual({ budgetPct: 50, idleMinutes: 20, callMemoryMb: 512, callSeconds: 60 });
    expect(() => checkSandboxConfig(null)).toThrow(/object/);
  });

  it('a run with packages needs them installed; then the tool loads them through NODE_PATH; a new tools bundle keeps them', async () => {
    const r = new Runner({ dataDir: dir, env: { PATH: process.env.PATH }, fetchImpl: osv({}) });
    await r.install({ version: 'v1', files: [{ path: 'tools/uses-ms/TOOL.md', content: nodeTool }] });
    const a = set(['ms@2.1.3']);
    await expect(r.handle('tools.run', { name: 'uses-ms', args: {}, packages: a.hash })).rejects.toThrow(PACKAGES_NOT_INSTALLED);
    await expect(r.handle('tools.run', { name: 'uses-ms', args: {}, packages: '../../etc' })).rejects.toThrow(/hash/);
    await expect(r.handle('tools.run', { name: 'uses-ms', args: {}, hosts: 'example.com' })).rejects.toThrow(/hosts/);
    // Installed by a fake installer: a tiny ms module.
    const store = new PackageStore({ root: path.join(dir, 'tools'), env: {}, fetchImpl: osv({}), exec: async (argv) => {
      const d = argv[argv.indexOf('--prefix') + 1];
      await fs.mkdir(path.join(d, 'node_modules', 'ms'), { recursive: true });
      await fs.writeFile(path.join(d, 'node_modules', 'ms', 'index.js'), 'module.exports = (s) => s === "2h" ? 7200000 : 0;\n');
      await fs.writeFile(path.join(d, 'package-lock.json'), JSON.stringify({ packages: { '': {}, 'node_modules/ms': { version: '2.1.3' } } }));
      return { code: 0, stdout: '', stderr: '' };
    } });
    await store.prepare(a);
    expect(await r.handle('tools.run', { name: 'uses-ms', args: {}, packages: a.hash, hosts: ['example.com'] })).toEqual({ ok: true, two: 7200000 });
    await r.install({ version: 'v2', files: [{ path: 'tools/uses-ms/TOOL.md', content: nodeTool }] });
    expect(await store.has(a.hash)).toBe(true);
    expect(statSync(store.dir(a.hash)).mode & 0o777).toBe(0o555);
    expect(await r.handle('mcp.listTools', {})).toEqual(['uses-ms']);
  });
});

describe('tools.prepare: a listed package (or what it pulls in) held for an advisory asks the Owner', () => {
  const adv = (id: string, severity = 'HIGH') => ({ id, summary: `about ${id}`, database_specific: { severity } });
  const VULNS = { 'GHSA-one': adv('GHSA-one'), 'GHSA-two': adv('GHSA-two', 'CRITICAL'), 'GHSA-new': adv('GHSA-new') };
  type Asked = { ready: boolean; needsApproval?: { title: string; gate: string; token: string; facts: Record<string, string>; packages?: unknown } };
  /** A gateway whose npm downloads `tree` through the package checkpoint, stopping at the first package it does not get, as
   *  npm does; `found` may change between calls. */
  function gateway(tree: string[], found: Record<string, string[]>) {
    const r = new Runner({ dataDir: dir, env: {}, fetchImpl: ((u: string, i?: RequestInit) => osv(found, VULNS)(u, i)) as typeof fetch });
    const calls: string[][] = [];
    const exec: InstallExec = async (argv, o) => {
      calls.push(argv);
      if (argv.includes('--target')) {
        const d = argv[argv.indexOf('--target') + 1];
        for (const s of argv.slice(argv.indexOf(d) + 1)) {
          const [name, version] = s.split('=='); const key = name.toLowerCase().replace(/[-_.]+/g, '-');
          const no = await fetched(`${key}==${version}`, 'pypi', key, o.front!); if (no) return no;
          await fs.mkdir(path.join(d, `${name}-${version}.dist-info`), { recursive: true });
        }
        return { code: 0, stdout: '', stderr: '' };
      }
      const d = argv[argv.indexOf('--prefix') + 1];
      if (!argv.includes('--package-lock-only')) for (const s of tree) { const no = await fetched(s, 'npm', s.slice(0, s.lastIndexOf('@')), o.front!); if (no) return no; await fs.mkdir(path.join(d, 'node_modules', s.slice(0, s.lastIndexOf('@'))), { recursive: true }); }
      await fs.writeFile(path.join(d, 'package-lock.json'), JSON.stringify({ packages: { '': {}, ...Object.fromEntries(tree.map((s) => { const i = s.lastIndexOf('@'); return [`node_modules/${s.slice(0, i)}`, { version: s.slice(i + 1) }]; })) } }));
      return { code: 0, stdout: '', stderr: '' };
    };
    const fetched = async (spec: string, ecosystem: 'npm' | 'pypi', name: string, front: NonNullable<Parameters<InstallExec>[1]['front']>) => {
      const dec = await r.gate.decide({ spec, ecosystem, name }, front);
      if (dec.ok) return null;
      front.held.push(...(dec.held ?? [])); front.refused.push(dec.reason);
      return { code: 1, stdout: '', stderr: 'npm error code E403\nnpm error 403 403 Forbidden' };
    };
    (r.packages as unknown as { o: { exec: InstallExec } }).o.exec = exec;
    const prepare = (a: object, more: object = {}) => r.handle('tools.prepare', { ...a, why: { tool: 'pull-prices', agent: 'price-watcher' }, ...more }) as Promise<Asked>;
    return { r, calls, prepare };
  }
  const left = async () => (await fs.readdir(path.join(dir, 'tools')).catch(() => [])).filter((x) => !x.startsWith('_'));

  it('asks for everything the tree holds at once and leaves nothing behind; the approval installs exactly those pairs, naming who approved', async () => {
    const found = { 'follow-redirects@1.15.1': ['GHSA-one'], 'form-data@4.0.0': ['GHSA-two'] };
    const g = gateway(['axios@1.0.0', 'follow-redirects@1.15.1', 'form-data@4.0.0'], found);
    const a = set(['axios@1.0.0']);
    const asked = await g.prepare(a);
    expect(asked).toMatchObject({ ready: false, needsApproval: { title: 'install follow-redirects 1.15.1, form-data 4.0.0 despite 2 security advisories', gate: 'gateway.packageApproveRefused' } });
    expect(asked.needsApproval!.packages).toEqual([{ name: 'follow-redirects', version: '1.15.1', advisories: [{ id: 'GHSA-one', severity: 'high' }] }, { name: 'form-data', version: '4.0.0', advisories: [{ id: 'GHSA-two', severity: 'critical' }] }]);
    expect(await left()).toEqual([]);
    expect(await g.r.gate.approvedPairs()).toEqual(new Set());
    // a forged token does nothing: still held, nothing recorded, nothing installed
    expect((await g.prepare(a, { approved: { token: 'f'.repeat(64), by: 'mallory@example.test' } })).needsApproval!.token).toBe(asked.needsApproval!.token);
    expect(await g.r.gate.approvedPairs()).toEqual(new Set());
    expect(await left()).toEqual([]);
    expect(await g.prepare(a, { approved: { token: asked.needsApproval!.token, by: 'owner@example.test' } })).toEqual({ ready: true, hash: a.hash, installed: ['axios@1.0.0'] });
    expect(await g.r.gate.approvedPairs()).toEqual(new Set(['follow-redirects@1.15.1|GHSA-one', 'form-data@4.0.0|GHSA-two']));
    expect(await left()).toEqual([a.hash]);
    const l = await g.r.installed.list();
    expect(l.rows.filter((x) => x.state === 'pending')).toEqual([]);
    expect(l.rows.find((x) => x.id === a.hash)).toMatchObject({ kind: 'tool', how: 'approved by owner@example.test (advisories GHSA-one, GHSA-two)', why: [{ tool: 'pull-prices', agent: 'price-watcher' }] });
    expect(l.audit.map((x) => [x.action, x.by ?? ''])).toEqual([['pending', ''], ['approve', 'owner@example.test'], ['install', 'owner@example.test']]);
  });

  it('a package the tool lists itself is held before any download, with what the rest of the tree holds', async () => {
    const g = gateway(['axios@1.0.0', 'follow-redirects@1.15.1'], { 'axios@1.0.0': ['GHSA-two'], 'follow-redirects@1.15.1': ['GHSA-one'] });
    const asked = await g.prepare(set(['axios@1.0.0']));
    expect(asked.needsApproval!.title).toBe('install axios 1.0.0, follow-redirects 1.15.1 despite 2 security advisories');
    expect(g.calls.map((c) => c.includes('--package-lock-only'))).toEqual([true]);
    expect(await left()).toEqual([]);
  });

  it('a new advisory at approve time is not let through: nothing is installed, and the Owner is asked about it', async () => {
    const found: Record<string, string[]> = { 'axios@1.0.0': ['GHSA-one'] };
    const g = gateway(['axios@1.0.0'], found);
    const a = set(['axios@1.0.0']);
    const first = (await g.prepare(a)).needsApproval!;
    found['axios@1.0.0'] = ['GHSA-one', 'GHSA-new'];
    const again = await g.prepare(a, { approved: { token: first.token, by: 'owner@example.test' } });
    expect(again.needsApproval).toMatchObject({ facts: { 'axios 1.0.0': expect.stringMatching(/^GHSA-new/) }, packages: [{ name: 'axios', version: '1.0.0', advisories: [{ id: 'GHSA-new', severity: 'high' }] }] });
    expect(again.needsApproval!.token).not.toBe(first.token);
    expect(await left()).toEqual([]);
  });

  it('malware and the organization\'s blocks refuse, also deeper in the tree and next to a held package, and nothing waits', async () => {
    const mal = gateway(['axios@1.0.0', 'evil@6.6.6'], { 'axios@1.0.0': ['GHSA-one'], 'evil@6.6.6': ['MAL-2026-1'] });
    await expect(mal.prepare(set(['axios@1.0.0']))).rejects.toThrow(/refused: .*evil@6\.6\.6 \(MAL-2026-1\)/);
    // a download the checkpoint refuses says why, not the installer's bare 403
    const deep = gateway(['ms@2.1.3', 'evil@6.6.6'], { 'evil@6.6.6': ['MAL-2026-1'] });
    await expect(deep.prepare(set(['ms@2.1.3']))).rejects.toThrow('refused: evil@6.6.6 is known malware');
    const blocked = gateway(['ms@2.1.3', 'axios@1.0.0', 'left-pad@1.3.0'], { 'axios@1.0.0': ['GHSA-one'] });
    await expect(blocked.prepare(set(['ms@2.1.3']), { blocked: [{ ecosystem: 'npm', name: 'left-pad' }] })).rejects.toThrow('refused: left-pad@1.3.0 is blocked by your organization (packages.yaml)');
    expect((await blocked.r.installed.list()).rows).toEqual([]);
    expect(await left()).toEqual([]);
  });

  it('pip: one approval covers a package however the tool spells it', async () => {
    const g = gateway([], { 'pyyaml==5.3.0': ['GHSA-one'] });
    const a = set([], ['PyYAML==5.3.0']);
    const asked = (await g.prepare(a)).needsApproval!;
    expect(asked.title).toBe('install PyYAML 5.3.0 despite 1 security advisory');
    expect(await g.prepare(a, { approved: { token: asked.token, by: 'owner@example.test' } })).toMatchObject({ ready: true });
  });
});

describe('the memory budget', () => {
  const box = (id: string, rssMb: number, idleMs: number, running = 0, extras: Array<{ id: string; rssMb: number; idleMs: number }> = []) => ({ id, rssMb, idleMs, running, extras });

  it('opens when it fits; else closes the longest idle (2 min or more), then stops old extras, then opens cold, then queues', () => {
    expect(planBudget([box('a', 100, 0, 1)], 256, 1000, 1500)).toEqual({ action: 'open', close: [], stopExtras: [], cold: false });
    // Over: the longest idle goes first; one idle under 2 minutes and one running are kept.
    const open = [box('busy', 300, 0, 1), box('recent', 300, EVICT_IDLE_MS - 1), box('old', 300, EVICT_IDLE_MS * 5), box('older', 300, EVICT_IDLE_MS * 9)];
    expect(planBudget(open, 256, 1000, 1500)).toEqual({ action: 'open', close: ['older', 'old'], stopExtras: [], cold: false });
    // Nothing idle enough: warm extras unused 10 minutes go, the oldest first.
    const extras = [box('a', 600, 0, 1, [{ id: 'x1', rssMb: 200, idleMs: EXTRA_IDLE_MS + 1 }, { id: 'x2', rssMb: 200, idleMs: EXTRA_IDLE_MS - 1 }]), box('b', 300, 1000, 0, [{ id: 'y1', rssMb: 100, idleMs: EXTRA_IDLE_MS * 3 }])];
    expect(planBudget(extras, 256, 900, 1500)).toEqual({ action: 'open', close: [], stopExtras: [{ sandbox: 'b', id: 'y1' }, { sandbox: 'a', id: 'x1' }], cold: false });
    // Still over the budget, under the hard limit: cold.
    expect(planBudget([box('a', 900, 0, 1)], 256, 1000, 1500)).toEqual({ action: 'open', close: [], stopExtras: [], cold: true });
    // At the hard limit: wait.
    expect(planBudget([box('a', 1400, 0, 1)], 256, 1000, 1500)).toEqual({ action: 'queue', close: [], stopExtras: [] });
  });

  it('reads the container limit from the cgroup, else total memory', () => {
    expect(memoryLimitMb((f) => { if (f.endsWith('memory.max')) return '2147483648\n'; throw new Error('no'); }, 8 * 2 ** 30)).toBe(2048);
    expect(memoryLimitMb((f) => { if (f.endsWith('memory.max')) return 'max\n'; throw new Error('no'); }, 4 * 2 ** 30)).toBe(4096);
    expect(memoryLimitMb(() => { throw new Error('no'); }, 4 * 2 ** 30)).toBe(4096);
  });

  it('counts a call\'s process group and its descendants', () => {
    const t = [{ pid: 10, ppid: 1, pgrp: 10, nspid: [10], rssKb: 1 }, { pid: 11, ppid: 10, pgrp: 11, nspid: [11], rssKb: 2 }, { pid: 12, ppid: 1, pgrp: 10, nspid: [12], rssKb: 4 }, { pid: 13, ppid: 1, pgrp: 13, nspid: [13], rssKb: 8 }];
    expect(treeOf(t, 10).map((p) => p.pid).sort()).toEqual([10, 11, 12]);
  });
});

describe('the network allowlist and proxy', () => {
  it('matches exact hosts and *.wildcards; no hosts means open (legacy)', () => {
    const allow = allowList(['Example.com', 'https://api.example.org/v1', '*.cdn.example.net'], ['docs.example.io']);
    expect([...allow!]).toEqual(['example.com', 'api.example.org', '*.cdn.example.net', 'docs.example.io']);
    expect(hostAllowed(allow, 'example.com')).toBe(true);
    expect(hostAllowed(allow, 'EXAMPLE.COM.')).toBe(true);
    expect(hostAllowed(allow, 'www.example.com')).toBe(false);
    expect(hostAllowed(allow, 'a.cdn.example.net')).toBe(true);
    expect(hostAllowed(allow, 'cdn.example.net')).toBe(false);
    expect(hostAllowed(allow, 'evilcdn.example.net')).toBe(false);
    expect(hostAllowed(allow, 'docs.example.io')).toBe(true);
    expect(hostAllowed(allowList(undefined), 'anything.example')).toBe(true);
    expect(hostAllowed(allowList([]), 'example.com')).toBe(false);
    expect(normalizeHost('http://x.example:8080/a')).toBe('x.example');
    expect(() => allowList('example.com')).toThrow(/hosts/);
  });

  it('refuses CONNECT and plain requests to other hosts, and tunnels to allowed ones', async () => {
    const target = http.createServer((_q, s) => s.end('hello from target'));
    await new Promise<void>((r) => target.listen(0, '127.0.0.1', () => r()));
    const tport = (target.address() as net.AddressInfo).port;
    const proxy = await startProxy(allowList(['127.0.0.1']), 'tcp');
    const connect = (host: string) => new Promise<string>((resolve) => {
      const s = net.connect(proxy.port!, '127.0.0.1', () => s.write(`CONNECT ${host}:${tport} HTTP/1.1\r\nHost: ${host}\r\n\r\n`));
      let buf = ''; s.on('data', (d) => { buf += d.toString(); if (buf.includes('\r\n\r\n')) { s.destroy(); resolve(buf.split('\r\n')[0]); } });
    });
    expect(await connect('127.0.0.1')).toMatch(/200/);
    expect(await connect('localhost')).toMatch(/403/);
    const plain = (host: string) => new Promise<{ status: number; body: string }>((resolve) => {
      http.get({ host: '127.0.0.1', port: proxy.port, path: `http://${host}:${tport}/`, headers: { host } }, (res) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => resolve({ status: res.statusCode!, body: b })); });
    });
    expect(await plain('127.0.0.1')).toEqual({ status: 200, body: 'hello from target' });
    expect((await plain('localhost')).status).toBe(403);
    await proxy.close();
    // A unix socket for a sealed sandbox, group may connect.
    const sock = path.join(dir, 'p.sock');
    const p2 = await startProxy(null, sock);
    expect(statSync(sock).mode & 0o777).toBe(0o660);
    await p2.close();
    target.close();
  });
});

describe('bubblewrap', () => {
  it('mounts the system read-only, the conversation read-write, its packages read-only at /pkgs, and unshares everything', () => {
    const a = bwrapArgs({ sessionDir: '/data/sessions/s1', boxDir: '/tmp/akc-sandbox/s1-x', pkgs: [{ hash: 'h'.repeat(64), dir: `/data/tools/${'h'.repeat(64)}` }], node: '/usr/local/bin/node', script: '/app/connector.mjs',
      exists: (p) => ['/opt', '/app', '/etc/passwd', '/etc/ssl'].includes(p), link: (p) => (p === '/bin' ? 'usr/bin' : p === '/lib' ? 'usr/lib' : null) });
    const s = a.join(' ');
    expect(a.slice(0, 3)).toEqual(['--unshare-all', '--die-with-parent', '--new-session']);
    expect(s).toContain('--ro-bind /usr /usr');
    expect(s).toContain('--symlink usr/bin /bin');
    expect(s).toContain('--ro-bind /etc/passwd /etc/passwd');
    expect(s).not.toContain('/etc/shadow');
    expect(s).toContain('--ro-bind /opt /opt');
    expect(s).toContain('--bind /proc /proc');
    expect(s).toContain('--tmpfs /tmp');
    expect(s).toContain('--bind /data/sessions/s1 /data/sessions/s1');
    expect(s).toContain(`--ro-bind /data/tools/${'h'.repeat(64)} /pkgs/${'h'.repeat(64)}`);
    expect(s).not.toMatch(/--bind \/data /);
    expect(s).not.toContain('--share-net');
    expect(a.slice(-4)).toEqual(['/usr/local/bin/node', '/app/connector.mjs', '--akc-supervisor', '/run/akc/sup.sock']);
  });

  it('finds the tools group', async () => {
    const f = path.join(dir, 'group');
    await fs.writeFile(f, 'root:x:0:\ntools:x:1002:connector\n');
    expect(groupId('tools', f)).toBe(1002);
    expect(groupId('nope', f)).toBeNull();
  });
});

describe('weak mode: a user of its own for each open sandbox (F5 D)', () => {
  it('takes pool ids round robin, never one an open sandbox holds or a process still runs as', () => {
    expect(UID_POOL).toEqual({ first: 20000, last: 20999 });
    expect(nextPoolUid(UID_POOL.last, new Set(), new Set())).toBe(20000);
    expect(nextPoolUid(20000, new Set([20000]), new Set())).toBe(20001);
    expect(nextPoolUid(20000, new Set([20001]), new Set([20002]))).toBe(20003);
    expect(nextPoolUid(20998, new Set([20999]), new Set())).toBe(20000);
    const small = { first: 20000, last: 20002 };
    expect(nextPoolUid(20002, new Set([20000, 20001]), new Set([20002]), small)).toBeNull();
    expect(nextPoolUid(20001, new Set([20000]), new Set(), small)).toBe(20002);
  });

  it('opens a folder to that user alone: the user rwx, the group tools nothing', () => {
    expect(aclOpen(20005, '/data/sessions/s1')).toEqual(['-m', 'u:20005:rwx,g::---,m::rwx', '/data/sessions/s1']);
  });

  it('reads the user ids that have a process from /proc', async () => {
    const proc = path.join(dir, 'proc');
    await fs.mkdir(path.join(proc, '42'), { recursive: true });
    await fs.mkdir(path.join(proc, 'self'), { recursive: true });
    const me = statSync(dir).uid;
    expect([...uidsRunning(proc)]).toEqual([me]);
    expect(uidsRunning(path.join(dir, 'none')).size).toBe(0);
  });
});

describe('the sandbox mode (TP12: never silently as the gateway; TP13: sealed without akc-drop)', () => {
  const base: ProbeFacts = { drop: true, dropOk: true, inToolsGroup: true, sameUid: false, uid: 1001 };
  const NNP = 'akc-drop: cannot switch to the tools user: Operation not permitted';

  it('akc-drop works: sealed through it, or weak when bubblewrap cannot start (unchanged)', () => {
    expect(sandboxMode({ ...base, bwrapDrop: true })).toEqual({ mode: 'sealed', refusal: null, why: null });
    expect(sandboxMode({ ...base, bwrapDrop: false })).toEqual({ mode: 'weak', refusal: null, why: null });
  });

  it('an arbitrary user id outside the group tools: refused unless opted in (unchanged)', () => {
    const r = sandboxMode({ ...base, inToolsGroup: false, uid: 12345 });
    expect(r.mode).toBe('refused');
    expect(r.refusal).toMatch(/^tools cannot run: this gateway runs as user id 12345, which is not in the group tools/);
    expect(r.refusal).toContain('AGENTKUBEAPP_SANDBOX_SAME_UID=1');
    expect(sandboxMode({ ...base, inToolsGroup: false, uid: 12345, sameUid: true })).toMatchObject({ mode: 'same-uid', refusal: null });
  });

  it('akc-drop cannot switch users and user namespaces work: sealed in a user namespace, nothing refused', () => {
    const r = sandboxMode({ ...base, dropOk: false, dropError: NNP, bwrapDirect: true });
    expect(r.mode).toBe('sealed-userns');
    expect(r.refusal).toBeNull();
    expect(r.why).toMatch(/no-new-privileges/);
    expect(modeLine(r.mode, r)).toMatch(/^sandbox: sealed \(bubblewrap in a user namespace, uid 1002 inside; /);
  });

  it('no-new-privileges and no user namespaces: every run refused with the reason and the way out', () => {
    const r = sandboxMode({ ...base, dropOk: false, dropError: NNP, bwrapDirect: false, bwrapError: 'bwrap: No permissions to create a new namespace' });
    expect(r.mode).toBe('refused');
    expect(r.refusal).toMatch(/^tools cannot run: the user-switch helper cannot switch to the tools user/);
    expect(r.refusal).toContain('no-new-privileges');
    expect(r.refusal).toContain('No permissions to create a new namespace');
    expect(r.refusal).toContain('seccomp profile');
    expect(r.refusal).toContain('AGENTKUBEAPP_SANDBOX_SAME_UID=1');
    // the gateway reports weak (the only other word the console and `aka gateway status` know) and says why in its log
    expect(modeLine(r.mode, r)).toMatch(/^sandbox: weak \(tool runs refused: the user-switch helper/);
  });

  it('every capability dropped (spawn EPERM): a clear reason, not a bare EPERM', () => {
    const r = sandboxMode({ ...base, dropOk: false, dropError: 'spawn EPERM', bwrapDirect: false });
    expect(r.mode).toBe('refused');
    expect(r.refusal).toContain('cannot start (spawn EPERM)');
    expect(r.refusal).toContain('--cap-drop ALL');
    expect(sandboxMode({ ...base, dropOk: false, dropError: 'spawn EPERM', bwrapDirect: true }).mode).toBe('sealed-userns');
  });

  it('no akc-drop at all: the user-namespace path, else refused', () => {
    expect(sandboxMode({ ...base, drop: false, dropOk: false, bwrapDirect: true }).mode).toBe('sealed-userns');
    const r = sandboxMode({ ...base, drop: false, dropOk: false });
    expect(r.mode).toBe('refused');
    expect(r.refusal).toContain('is not in this image');
    expect(dropReason({ drop: false })).toContain(SANDBOX.drop);
  });

  it('the explicit opt-in AGENTKUBEAPP_SANDBOX_SAME_UID=1: tools run as the gateway, said so in the log', () => {
    const r = sandboxMode({ ...base, dropOk: false, dropError: NNP, bwrapDirect: false, sameUid: true });
    expect(r).toMatchObject({ mode: 'same-uid', refusal: null });
    expect(modeLine(r.mode, r)).toMatch(/^sandbox: weak \(the gateway's own user, AGENTKUBEAPP_SANDBOX_SAME_UID=1: tools can read \/data/);
    // the opt-in never wins over a sealed sandbox
    expect(sandboxMode({ ...base, dropOk: false, dropError: NNP, bwrapDirect: true, sameUid: true }).mode).toBe('sealed-userns');
    expect(sandboxMode({ ...base, bwrapDrop: true, sameUid: true }).mode).toBe('sealed');
  });

  it('the user-namespace sandbox: uid and gid 1002 inside, every namespace unshared, the same mounts', () => {
    expect(usernsArgs()).toEqual(['--uid', '1002', '--gid', '1002']);
    const a = [...usernsArgs(), ...bwrapArgs({ sessionDir: '/data/sessions/s1', boxDir: '/tmp/b', pkgs: [], node: 'node', script: '/app/connector.mjs', exists: () => false, link: () => null })];
    expect(a).toContain('--unshare-all');
    expect(a.join(' ')).not.toMatch(/--bind \/data /);
  });

  it('a .NET tool in the user-namespace mode is refused, naming the reason', () => {
    expect(dotnetSandboxRefusal({ isolation: 'sealed', dotnet: true, uid: undefined, userns: true })).toBe(DOTNET_NEEDS_DROP);
    expect(DOTNET_NEEDS_DROP).toMatch(/user namespace because its user-switch helper \(akc-drop\) cannot work here/);
    expect(dotnetSandboxRefusal({ isolation: 'sealed', dotnet: true, uid: undefined })).toBe(DOTNET_NEEDS_OWN_USER);
    expect(dotnetSandboxRefusal({ isolation: 'sealed', dotnet: false, uid: undefined, userns: true })).toBeNull();
  });

  it('a gateway with no way to run tools apart refuses every run (here: no akc-drop, no bubblewrap), or runs them as itself when opted in', async () => {
    if (existsSync(SANDBOX.drop) || existsSync(SANDBOX.bwrap)) return; // only where neither exists (the test container)
    const logs: string[] = [];
    const refused = new SandboxManager({ dataDir: dir, runDir: path.join(dir, 'run'), config: () => SANDBOX_DEFAULTS, log: (m) => logs.push(m), sameUid: false });
    await refused.ready;
    expect(refused.mode).toBe('refused');
    expect(refused.isolation).toBe('weak');
    await expect(refused.run({ session: 's1', sessionDir: path.join(dir, 's1'), cmd: 'true', env: {}, cwd: dir, stdin: '', timeoutMs: 1000, allow: null })).rejects.toThrow(/^tools cannot run: the user-switch helper .* is not in this image/);
    expect(refused.sessions()).toEqual([]);
    expect(logs.at(-1)).toMatch(/^sandbox: weak \(tool runs refused: /);
    await refused.closeAll();
    const optIn = new SandboxManager({ dataDir: dir, runDir: path.join(dir, 'run2'), config: () => SANDBOX_DEFAULTS, log: () => undefined, sameUid: true });
    await optIn.ready;
    expect(optIn.mode).toBe('same-uid');
    expect(optIn.refusal).toBeNull();
    await optIn.closeAll();
  });

  it('idle: the sandbox of a team closes after the idle time (never while a tool runs) and its process ends; the next run opens it again on the same files', async () => {
    if (existsSync(SANDBOX.drop) || existsSync(SANDBOX.bwrap)) return; // only where tools run as this user (the test container)
    // the supervisor as the connector starts it (main.ts), from this source
    const script = path.join(dir, 'supervisor.mjs');
    await build({ stdin: { contents: "import { runSupervisor } from './supervisor.js'; void runSupervisor(process.argv[3]);", resolveDir: path.resolve(import.meta.dirname, '../src'), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', outfile: script, logLevel: 'silent' });
    const m = new SandboxManager({ dataDir: dir, runDir: path.join(dir, 'run'), config: () => ({ ...SANDBOX_DEFAULTS, idleMinutes: 15 }), script, sameUid: true, tickMs: 3_600_000 });
    await m.ready;
    const files = path.join(dir, 'team'); await fs.mkdir(files, { recursive: true }); await fs.mkdir(path.join(dir, 'run'), { recursive: true });
    const run = (cmd: string) => m.run({ session: 'team', sessionDir: files, cmd, env: { PATH: process.env.PATH! }, cwd: files, stdin: '', timeoutMs: 20_000, allow: null });
    try {
      expect((await run('echo kept > note.txt; echo ok')).stdout.trim()).toBe('ok');
      expect(m.sessions()).toEqual(['team']);
      const pid = (m as unknown as { boxes: Map<string, { proc: { pid: number } }> }).boxes.get('team')!.proc.pid;
      const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
      const min = 60_000;
      await m.tick(Date.now() + 14 * min);
      expect([m.sessions(), alive()]).toEqual([['team'], true]);
      // a tool that runs is activity: not closed, whatever the clock says
      const long = run('sleep 1; echo done');
      await new Promise((r) => setTimeout(r, 300));
      await m.tick(Date.now() + 60 * min);
      expect(m.sessions()).toEqual(['team']);
      expect((await long).stdout.trim()).toBe('done');
      await m.tick(Date.now() + 15 * min + 1000);
      expect([m.sessions(), alive()]).toEqual([[], false]);
      expect((await run('cat note.txt')).stdout.trim()).toBe('kept');
      expect(m.sessions()).toEqual(['team']);
    } finally { await m.closeAll(); }
  }, 60_000);
});
