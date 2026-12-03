// The package checkpoint (registry-gate.ts): the registry front a sandbox's proxy serves, the one way to a package
// registry. Each download names one package and version and is checked with the installer's rules (malware and blocks
// refuse, HIGH / CRITICAL holds for the Owner, approved pairs and clean pass, an unreachable check refuses); metadata
// passes and points back only to the front; the registries are refused on every direct connection.
import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, promises as fs } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { downloadSpec, FRONT, frontEnv, newFrontRun, RegistryGate, type FrontRun } from '../src/registry-gate.js';
import { allowList, startProxy } from '../src/proxy.js';
import { DepsInstaller } from '../src/deps.js';
import { InstalledLedger } from '../src/installed.js';
import { PackageStore, fixedVersion, installSources } from '../src/packages.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'akc-gate-')); });

const HIGH = { id: 'GHSA-high', summary: 'a high one', database_specific: { severity: 'HIGH' } };
const MOD = { id: 'GHSA-mod', summary: 'a moderate one', database_specific: { severity: 'MODERATE' } };
/** OSV from a table ("name@1.0.0" → ids) and a registry serving fixed bodies; counts the calls. */
function world(found: Record<string, string[]>, o: { osvDown?: boolean } = {}) {
  const calls: string[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    const u = String(url); calls.push(u);
    if (u.endsWith('/querybatch')) {
      if (o.osvDown) throw new Error('getaddrinfo ENOTFOUND api.osv.dev');
      const q = JSON.parse(String(init?.body)) as { queries: Array<{ package: { name: string; ecosystem: string }; version: string }> };
      return Response.json({ results: q.queries.map((x) => ({ vulns: (found[x.package.ecosystem === 'PyPI' ? `${x.package.name}==${x.version}` : `${x.package.name}@${x.version}`] ?? []).map((id) => ({ id })) })) });
    }
    if (u.startsWith('https://api.osv.dev/v1/vulns/')) { const id = decodeURIComponent(u.split('/').pop()!); return Response.json(id === HIGH.id ? HIGH : id === MOD.id ? MOD : { id }); }
    if (u === 'https://registry.npmjs.org/vite') return Response.json({ name: 'vite', versions: { '5.4.10': { dist: { tarball: 'https://registry.npmjs.org/vite/-/vite-5.4.10.tgz' } }, '6.6.6': { dist: { tarball: 'https://evil.example/vite-6.6.6.tgz' } } } });
    if (u === 'https://pypi.org/simple/requests/') return Response.json({ name: 'requests', files: [{ filename: 'requests-2.32.3-py3-none-any.whl', url: 'https://files.pythonhosted.org/packages/aa/bb/requests-2.32.3-py3-none-any.whl#sha256=x' }, { filename: 'x.whl', url: 'https://evil.example/x.whl' }] });
    if (u === 'https://api.nuget.org/v3/index.json') return Response.json({ resources: [{ '@id': 'https://api.nuget.org/v3-flatcontainer/', '@type': 'PackageBaseAddress/3.0.0' }, { '@id': 'https://api.nuget.org/v3-index/repository-signatures/5.0.0/index.json', '@type': 'RepositorySignatures/5.0.0' }] });
    if (/\.(tgz|whl|nupkg)$/.test(u)) return new Response(`bytes of ${u}`);
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
  return { fetchImpl: f, calls };
}

/** A GET through the proxy (absolute URL, as npm and pip send it). */
function viaProxy(port: number, url: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'GET', path: url }, (res) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, body: b })); });
    req.on('error', reject); req.end();
  });
}
function connect(port: number, host: string): Promise<string> {
  return new Promise((resolve) => { const s = net.connect(port, '127.0.0.1', () => s.write(`CONNECT ${host}:443 HTTP/1.1\r\nHost: ${host}:443\r\n\r\n`)); let b = ''; s.on('data', (d) => { b += d; if (b.includes('\r\n\r\n')) { s.destroy(); resolve(b.split('\r\n')[0]); } }); s.on('error', () => resolve('error')); });
}

describe('which package a download names', () => {
  it('npm (scoped too), PyPI wheels and sdists, NuGet; anything else names none', () => {
    expect(downloadSpec('/npm/vite/-/vite-5.4.10.tgz')).toMatchObject({ spec: 'vite@5.4.10', ecosystem: 'npm', upstream: 'vite/-/vite-5.4.10.tgz' });
    expect(downloadSpec('/npm/@remix-run/router/-/router-1.21.0.tgz')).toMatchObject({ spec: '@remix-run/router@1.21.0', name: '@remix-run/router' });
    expect(downloadSpec('/npm/vite/-/other-5.4.10.tgz')).toBeNull();
    expect(downloadSpec('/pypi/files/packages/aa/bb/PyMuPDF-1.24.14-cp39-abi3-manylinux2014_x86_64.whl')).toMatchObject({ spec: 'pymupdf==1.24.14', ecosystem: 'pypi' });
    expect(downloadSpec('/pypi/files/packages/aa/bb/requests-2.32.3.tar.gz')).toMatchObject({ spec: 'requests==2.32.3' });
    expect(downloadSpec('/nuget/v3-flatcontainer/xunit/2.9.2/xunit.2.9.2.nupkg')).toMatchObject({ spec: 'nuget:xunit@2.9.2', ecosystem: 'nuget' });
    expect(downloadSpec('/npm/vite')).toBeNull();
  });
});

describe('the fixed version', () => {
  it('is the first fixed event above the version, for that package only', () => {
    const v = { affected: [{ package: { name: 'other', ecosystem: 'npm' }, ranges: [{ events: [{ fixed: '9.9.9' }] }] }, { package: { name: 'vite', ecosystem: 'npm' }, ranges: [{ events: [{ introduced: '0' }, { fixed: '4.5.5' }] }, { events: [{ introduced: '5.0.0' }, { fixed: '5.4.11' }] }] }] } as never;
    expect(fixedVersion(v, 'vite@5.4.10')).toBe('5.4.11');
    expect(fixedVersion(v, 'vite@6.0.0')).toBeNull();
    expect(fixedVersion({ affected: [{ package: { name: 'Jinja2', ecosystem: 'PyPI' }, ranges: [{ events: [{ fixed: '2.10.1' }] }] }] } as never, 'jinja2==2.10')).toBe('2.10.1');
  });
});

describe('the decision for one download', () => {
  it('clean and below HIGH pass (the moderate one kept for Checks); HIGH holds; malware and blocks refuse; an approved pair passes; one OSV look per package', async () => {
    const w = world({ 'clean@1.0.0': [], 'mod@1.0.0': [MOD.id], 'vite@5.4.10': [HIGH.id], 'bad@1.0.0': ['MAL-2025-1'] });
    const g = new RegistryGate({ dataDir: dir, fetchImpl: w.fetchImpl });
    const run = newFrontRun({ blocked: (_e, n) => n === 'left-pad' });
    expect(await g.decide({ spec: 'clean@1.0.0', ecosystem: 'npm', name: 'clean' }, run)).toEqual({ ok: true, allowed: [] });
    expect(await g.decide({ spec: 'mod@1.0.0', ecosystem: 'npm', name: 'mod' }, run)).toEqual({ ok: true, allowed: [{ id: MOD.id, severity: 'moderate', package: 'mod@1.0.0' }] });
    const held = await g.decide({ spec: 'vite@5.4.10', ecosystem: 'npm', name: 'vite' }, run);
    expect(held).toMatchObject({ ok: false, status: 403, held: [{ spec: 'vite@5.4.10', id: HIGH.id, severity: 'high', summary: 'a high one' }] });
    expect(await g.decide({ spec: 'bad@1.0.0', ecosystem: 'npm', name: 'bad' }, run)).toMatchObject({ ok: false, status: 403, reason: 'bad@1.0.0 is known malware' });
    expect(await g.decide({ spec: 'left-pad@1.3.0', ecosystem: 'npm', name: 'left-pad' }, run)).toMatchObject({ ok: false, reason: 'left-pad@1.3.0 is blocked by your organization (packages.yaml)' });
    // the Owner's approval (recorded by the run again): the exact pair passes, for any later run, also after a restart
    await g.approve([{ spec: 'vite@5.4.10', id: HIGH.id }], 'owner@example.test', 't'.repeat(64));
    const fresh = new RegistryGate({ dataDir: dir, fetchImpl: w.fetchImpl });
    expect(await fresh.decide({ spec: 'vite@5.4.10', ecosystem: 'npm', name: 'vite' }, newFrontRun())).toMatchObject({ ok: true });
    // verdicts are kept: the same package is not looked up again (the new gate read them from disk)
    expect(w.calls.filter((u) => u.endsWith('/querybatch'))).toHaveLength(4);
  });
  it('the advisory check out of reach refuses (fail closed), saying why', async () => {
    const g = new RegistryGate({ dataDir: dir, fetchImpl: world({}, { osvDown: true }).fetchImpl });
    const d = await g.decide({ spec: 'clean@1.0.0', ecosystem: 'npm', name: 'clean' }, newFrontRun());
    expect(d).toMatchObject({ ok: false, status: 503 });
    expect((d as { reason: string }).reason).toMatch(/^clean@1\.0\.0: the advisory check could not be reached .*nothing unchecked is downloaded/);
  });
});

describe('the front, through a run\'s proxy', () => {
  const setup = async (found: Record<string, string[]>, allow = allowList(['registry.npmjs.org', 'example.com'])) => {
    const w = world(found);
    const gate = new RegistryGate({ dataDir: dir, fetchImpl: w.fetchImpl });
    const run: FrontRun = newFrontRun();
    const p = await startProxy(allow, 'tcp', () => undefined, { gate, run });
    return { w, gate, run, port: p.port!, close: () => p.close() };
  };
  it('a clean download passes and is kept (the next fetch is instant); a held one is refused and recorded for the run', async () => {
    const t = await setup({ 'is-number@7.0.0': [], 'vite@5.4.10': [HIGH.id] });
    try {
      const ok = await viaProxy(t.port, `${FRONT}/npm/is-number/-/is-number-7.0.0.tgz`);
      expect(ok).toEqual({ status: 200, body: 'bytes of https://registry.npmjs.org/is-number/-/is-number-7.0.0.tgz' });
      expect(await viaProxy(t.port, `${FRONT}/npm/is-number/-/is-number-7.0.0.tgz`)).toEqual(ok);
      expect(t.w.calls.filter((u) => u.endsWith('.tgz'))).toHaveLength(1);
      const no = await viaProxy(t.port, `${FRONT}/npm/vite/-/vite-5.4.10.tgz`);
      expect(no.status).toBe(403);
      expect(no.body).toMatch(/^vite@5\.4\.10 is held for your organization's Owner: GHSA-high \(high\)/);
      expect(t.run.held).toEqual([{ spec: 'vite@5.4.10', id: HIGH.id, severity: 'high', summary: 'a high one' }]);
      expect(t.w.calls.some((u) => u.endsWith('vite-5.4.10.tgz'))).toBe(false);
    } finally { await t.close(); }
  });
  it('metadata passes and points only back to the front: a version or file served from another host is dropped', async () => {
    const t = await setup({});
    try {
      const npm = JSON.parse((await viaProxy(t.port, `${FRONT}/npm/vite`)).body) as { versions: Record<string, unknown> };
      expect(Object.keys(npm.versions)).toEqual(['5.4.10']);
      const pypi = JSON.parse((await viaProxy(t.port, `${FRONT}/pypi/simple/requests/`)).body) as { files: Array<{ url: string }> };
      expect(pypi.files.map((f) => f.url)).toEqual([`${FRONT}/pypi/files/packages/aa/bb/requests-2.32.3-py3-none-any.whl#sha256=x`]);
      const nuget = (await viaProxy(t.port, `${FRONT}/nuget/v3/index.json`)).body;
      expect(nuget).toContain(`${FRONT}/nuget/v3-flatcontainer/`);
      expect(nuget).not.toContain('api.nuget.org');
      // NuGet takes repository signatures only over HTTPS: that optional resource is left out
      expect(nuget).not.toContain('RepositorySignatures');
    } finally { await t.close(); }
  });
  it('the registries are refused on every direct connection (listed or not, open egress too); other hosts as before', async () => {
    const t = await setup({});
    try {
      expect(await connect(t.port, 'registry.npmjs.org')).toBe('HTTP/1.1 403 Forbidden');
      expect(await connect(t.port, 'files.pythonhosted.org')).toBe('HTTP/1.1 403 Forbidden');
      expect(await connect(t.port, 'not-listed.example')).toBe('HTTP/1.1 403 Forbidden');
      expect((await viaProxy(t.port, 'http://registry.npmjs.org/vite')).status).toBe(403);
    } finally { await t.close(); }
    // a client that tunnels to the front (Node's fetch: CONNECT registry.agentkube.internal:80) is served by the front
    const tun = await setup({ 'is-number@7.0.0': [] });
    try {
      const line = await new Promise<string>((resolve) => {
        const s = net.connect(tun.port, '127.0.0.1', () => s.write('CONNECT registry.agentkube.internal:80 HTTP/1.1\r\nHost: registry.agentkube.internal:80\r\n\r\n'));
        let b = ''; let sent = false;
        s.on('data', (d) => { b += d; if (!sent && b.includes('\r\n\r\n')) { sent = true; b = ''; s.write('GET /npm/is-number/-/is-number-7.0.0.tgz HTTP/1.1\r\nHost: registry.agentkube.internal\r\nConnection: close\r\n\r\n'); } });
        s.on('end', () => resolve(b)); s.on('error', () => resolve('error'));
      });
      expect(line.split('\r\n')[0]).toBe('HTTP/1.1 200 OK');
      expect(line).toContain('bytes of https://registry.npmjs.org/is-number/-/is-number-7.0.0.tgz');
    } finally { await tun.close(); }
    const open = await setup({}, null);
    try { expect(await connect(open.port, 'api.nuget.org')).toBe('HTTP/1.1 403 Forbidden'); } finally { await open.close(); }
    // a proxy without the checkpoint serves no front
    const bare = await startProxy(null, 'tcp');
    try { expect((await viaProxy(bare.port!, `${FRONT}/npm/vite`)).status).toBe(403); } finally { await bare.close(); }
  });
  it('the run\'s environment points npm, npx, pip at the front; the installers fetch from it too', () => {
    expect(frontEnv()).toMatchObject({ npm_config_registry: `${FRONT}/npm/`, PIP_INDEX_URL: `${FRONT}/pypi/simple/`, PIP_TRUSTED_HOST: 'registry.agentkube.internal' });
    expect(installSources({ npm: 'https://registry.npmjs.org/', pip: 'https://pypi.org/simple', nuget: 'https://api.nuget.org/v3/index.json' }, true)).toEqual({ npm: `${FRONT}/npm/`, pip: ['--index-url', `${FRONT}/pypi/simple/`, '--trusted-host', 'registry.agentkube.internal'], nuget: `${FRONT}/nuget/v3/index.json`, nugetInsecure: true });
    expect(installSources({ npm: 'https://registry.npmjs.org/', pip: 'https://pypi.org/simple', nuget: 'x' }, false).npm).toBe('https://registry.npmjs.org/');
  });
});

describe('held during a run, then approved in the Inbox', () => {
  const setup = () => {
    const w = world({ 'vite@5.4.10': [HIGH.id] });
    const store = new PackageStore({ root: path.join(dir, 'tools'), env: {} });
    const ledger = new InstalledLedger({ dataDir: dir, store, env: { AGENTKUBEAPP_IMAGE_VENV: path.join(dir, 'none'), AGENTKUBEAPP_IMAGE_NODE_LIBS: path.join(dir, 'none') }, fetchImpl: w.fetchImpl });
    const gate = new RegistryGate({ dataDir: dir, fetchImpl: w.fetchImpl });
    const deps = new DepsInstaller({ store, ledger, env: {}, fetchImpl: w.fetchImpl, gate, mountOf: (h) => `/pkgs/${h}` });
    return { ledger, gate, deps };
  };
  const PAIR = { spec: 'vite@5.4.10', id: HIGH.id, severity: 'high', summary: 'a high one' };
  it('the pairs become one held entry and the run\'s approval request; only the run again with that token records them approved', async () => {
    const { ledger, gate, deps } = setup();
    const asked = (await deps.holdPairs([PAIR, PAIR], { tool: 'npx-tool' }, 'sess_1'))!;
    expect(asked).toMatchObject({ title: 'install vite 5.4.10 despite 1 security advisory', gate: 'gateway.packageApproveRefused', facts: { 'vite 5.4.10': 'GHSA-high (high): a high one' } });
    expect((await ledger.list()).rows).toMatchObject([{ id: asked.token, state: 'pending', held: 'advisory' }]);
    // the same pairs from another run share the entry
    expect((await deps.holdPairs([PAIR], {}, 'sess_2'))!.token).toBe(asked.token);
    // a forged or unknown token records nothing
    const work = path.join(dir, 'empty'); await fs.mkdir(work);
    expect((await deps.prepareRun(work, { mode: 'auto', approved: { token: 'f'.repeat(64), by: 'mallory@example.test' } }, {})).lines).toEqual([]);
    expect(await gate.approvedPairs()).toEqual(new Set());
    await expect(fs.access(path.join(dir, 'packages', 'approved.json'))).rejects.toThrow();
    // the front itself never approves: a refused download stays refused
    expect(await gate.decide({ spec: 'vite@5.4.10', ecosystem: 'npm', name: 'vite' }, newFrontRun())).toMatchObject({ ok: false });
    // the run again carrying the Inbox's approval: the pairs pass from now on, the entry goes, audited
    const r = await deps.prepareRun(work, { mode: 'auto', approved: { token: asked.token, by: 'owner@example.test' } }, {});
    expect(r.lines).toEqual(['Approved vite 5.4.10 for download (checked)']);
    expect(await gate.approvedPairs()).toEqual(new Set([`vite@5.4.10|${HIGH.id}`]));
    expect(await gate.decide({ spec: 'vite@5.4.10', ecosystem: 'npm', name: 'vite' }, newFrontRun())).toMatchObject({ ok: true });
    const l = await ledger.list();
    expect(l.rows.filter((x) => x.state === 'pending')).toEqual([]);
    expect(l.audit.map((a) => [a.action, a.by ?? ''])).toEqual([['pending', ''], ['approve', 'owner@example.test']]);
  });
});
