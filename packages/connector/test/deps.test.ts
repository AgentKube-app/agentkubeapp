// 2-3a: the automatic dependency installer and the Installed list on the gateway. Manifest detection, exact
// versions, OSV refusal, the verified flag, the organization's blocks, the cache by manifest hash, NuGet, the caps, the
// setting (off / approval / cached) and packages.list / remove / approve. Real npm, pip and dotnet run in the Docker check
// (step2/2-3a: the Vite and .NET builds in the sealed sandbox).
import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DepsInstaller, DEPS, detectManifests, lockEntries, manifestHash, npmPlan, nugetPlan, pipPlan, cleanList, restoreProject, targetFrameworks } from '../src/deps.js';
import { InstalledLedger, specParts } from '../src/installed.js';
import { osvQuery, PackageStore, registryHosts, type InstallExec } from '../src/packages.js';
import { Runner, withDepsLine } from '../src/runner.js';
import { CONNECTOR_OPERATIONS } from '../src/wire.js';
import { ALL_BUT_PID, bwrapArgs, DOTNET_NEEDS_OWN_USER, dotnetSandboxRefusal } from '../src/sandbox.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'akc-deps-')); });

const REG = 'https://registry.npmjs.org/';
/** OSV answering from a table: "name@1.0.0" / "name==1.0.0" / "nuget:Name@1.0.0" → advisory ids. */
function osv(found: Record<string, string[]>, vulns: Record<string, object> = {}, calls: string[][] = []): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    if (String(url).endsWith('/querybatch')) {
      const q = JSON.parse(String(init?.body)) as { queries: Array<{ package: { name: string; ecosystem: string }; version: string }> };
      calls.push(q.queries.map((x) => `${x.package.ecosystem}:${x.package.name}@${x.version}`));
      const key = (x: typeof q.queries[0]) => (x.package.ecosystem === 'PyPI' ? `${x.package.name}==${x.version}` : x.package.ecosystem === 'NuGet' ? `nuget:${x.package.name}@${x.version}` : `${x.package.name}@${x.version}`);
      return Response.json({ results: q.queries.map((x) => ({ vulns: (found[key(x)] ?? []).map((id) => ({ id })) })) });
    }
    const id = decodeURIComponent(String(url).split('/').pop()!);
    return vulns[id] ? Response.json(vulns[id]) : new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
}

const lock = (pkgs: Record<string, { version: string; resolved?: string; dev?: boolean; link?: boolean }>) => JSON.stringify({
  name: 'app', lockfileVersion: 3, packages: { '': { name: 'app' }, ...Object.fromEntries(Object.entries(pkgs).map(([n, v]) => [`node_modules/${n}`, { resolved: `${REG}${n}/-/${n}-${v.version}.tgz`, ...v }])) },
});
const viteApp = (extra: Record<string, unknown> = {}) => JSON.stringify({ name: 'app', private: true, dependencies: { react: '^18.3.1' }, devDependencies: { vite: '^5.4.10', typescript: '~5.5.0' }, ...extra });
const viteLock = lock({ react: { version: '18.3.1' }, 'loose-envify': { version: '1.4.0' }, vite: { version: '5.4.10', dev: true }, typescript: { version: '5.5.4', dev: true }, esbuild: { version: '0.21.5', dev: true } });

/** npm ci / npm install --package-lock-only / pip / dotnet restore, as they would leave the folder. */
function fakeTools(log: string[][] = []): InstallExec {
  return async (argv, o) => {
    log.push(argv);
    if (argv[1] === 'install' && argv.includes('--package-lock-only')) { await fs.writeFile(path.join(o.cwd, 'package-lock.json'), viteLock); return { code: 0, stdout: '', stderr: '' }; }
    if (argv[1] === 'ci') {
      const l = JSON.parse(await fs.readFile(path.join(o.cwd, 'package-lock.json'), 'utf8')) as { packages: Record<string, { version?: string }> };
      for (const [k, v] of Object.entries(l.packages)) {
        if (!k) continue;
        const d = path.join(o.cwd, k);
        await fs.mkdir(d, { recursive: true });
        await fs.writeFile(path.join(d, 'package.json'), JSON.stringify({ name: k.slice('node_modules/'.length), version: v.version }));
      }
      await fs.mkdir(path.join(o.cwd, 'node_modules', '.bin'), { recursive: true });
      await fs.symlink('../vite/bin/vite.js', path.join(o.cwd, 'node_modules', '.bin', 'vite')).catch(() => undefined);
      return { code: 0, stdout: '', stderr: '' };
    }
    if (argv.includes('pip')) {
      const d = argv[argv.indexOf('--target') + 1];
      for (const p of argv.slice(argv.indexOf(d) + 1)) { const [n, v] = p.split('=='); await fs.mkdir(path.join(d, `${n}-${v}.dist-info`), { recursive: true }); }
      await fs.mkdir(path.join(d, 'urllib3-2.8.0.dist-info'), { recursive: true });
      return { code: 0, stdout: '', stderr: '' };
    }
    if (argv[1] === 'restore') {
      const pk = argv[argv.indexOf('--packages') + 1];
      for (const [id, v] of [['xunit', '2.9.2'], ['xunit.core', '2.9.2'], ['Microsoft.NET.Test.Sdk', '17.11.1']]) {
        const d = path.join(pk, id.toLowerCase(), v);
        await fs.mkdir(d, { recursive: true });
        await fs.writeFile(path.join(d, `${id.toLowerCase()}.nuspec`), `<package><metadata><id>${id}</id><version>${v}</version></metadata></package>`);
      }
      return { code: 0, stdout: '', stderr: '' };
    }
    return { code: 1, stdout: '', stderr: `unexpected ${argv.join(' ')}` };
  };
}

function setup(o: { fetchImpl?: typeof fetch; exec?: InstallExec } = {}) {
  const store = new PackageStore({ root: path.join(dir, 'tools'), env: {} });
  const ledger = new InstalledLedger({ dataDir: dir, store, env: { AGENTKUBEAPP_IMAGE_VENV: path.join(dir, 'none'), AGENTKUBEAPP_IMAGE_NODE_LIBS: path.join(dir, 'none') }, fetchImpl: o.fetchImpl ?? osv({}) });
  const deps = new DepsInstaller({ store, ledger, env: {}, fetchImpl: o.fetchImpl ?? osv({}), exec: o.exec ?? fakeTools(), mountOf: (h) => `/pkgs/${h}` });
  return { store, ledger, deps };
}
async function project(files: Record<string, string>, base = path.join(dir, 'work')): Promise<string> {
  for (const [rel, text] of Object.entries(files)) { await fs.mkdir(path.dirname(path.join(base, rel)), { recursive: true }); await fs.writeFile(path.join(base, rel), text); }
  return base;
}

describe('manifests in the work folder', () => {
  it('finds package.json with its lockfile, requirements.txt and every .csproj (one NuGet set), nearest first, skipping build folders', async () => {
    const work = await project({
      'app/package.json': viteApp(), 'app/package-lock.json': viteLock, 'app/node_modules/x/package.json': '{}',
      'tools/requirements.txt': 'requests==2.32.3\n',
      'src/Lib/Lib.csproj': '<Project Sdk="Microsoft.NET.Sdk"></Project>', 'tests/Lib.Tests/Lib.Tests.csproj': '<Project><ItemGroup><PackageReference Include="xunit" Version="2.9.2" /></ItemGroup></Project>',
      'bin/package.json': '{}', '.hidden/package.json': '{}', 'README.md': 'x',
    });
    const m = await detectManifests(work);
    expect(m.map((x) => [x.ecosystem, x.rel])).toEqual([['nuget', '.'], ['npm', 'app'], ['pypi', 'tools']]);
    expect(m[1].files.map((f) => f.rel)).toEqual(['package.json', 'package-lock.json']);
    expect(m[0].files.map((f) => f.rel)).toEqual(['src/Lib/Lib.csproj', 'tests/Lib.Tests/Lib.Tests.csproj']);
    // the same files give the same hash; a changed lockfile a new one
    expect(manifestHash(m[1])).toBe(manifestHash({ ecosystem: 'npm', files: [...m[1].files].reverse() }));
    expect(manifestHash(m[1])).not.toBe(manifestHash({ ecosystem: 'npm', files: [m[1].files[0], { rel: 'package-lock.json', text: viteLock.replace('5.4.10', '5.4.11') }] }));
    expect(await detectManifests(path.join(dir, 'nothing'))).toEqual([]);
  });
});

describe('plans: exact versions from the registry only', () => {
  it('npm: the lockfile names every package (dev too); links, git, aliases, workspaces and other hosts are refused', () => {
    const m = { ecosystem: 'npm' as const, dir, rel: '.', files: [{ rel: 'package.json', text: viteApp() }, { rel: 'package-lock.json', text: viteLock }] };
    const p = npmPlan(m, REG);
    expect(p.problems).toEqual([]);
    expect(p.locked).toEqual(['esbuild@0.21.5', 'loose-envify@1.4.0', 'react@18.3.1', 'typescript@5.5.4', 'vite@5.4.10']);
    expect(p.direct.map((d) => `${d.name}@${d.spec}`)).toEqual(['react@18.3.1', 'vite@5.4.10', 'typescript@5.5.4']);
    for (const bad of ['github:evil/x', 'git+https://x/y.git', 'file:../x', 'npm:react@18', 'https://evil.example/x.tgz', 'evil/repo']) {
      expect(npmPlan({ ...m, files: [{ rel: 'package.json', text: JSON.stringify({ dependencies: { x: bad } }) }] }, REG).problems[0]).toMatch(/not a registry version/);
    }
    expect(npmPlan({ ...m, files: [{ rel: 'package.json', text: viteApp({ workspaces: ['a'] }) }] }, REG).problems).toContain('npm workspaces are not installed automatically');
    const problems: string[] = [];
    lockEntries(lock({ x: { version: '1.0.0', resolved: 'https://evil.example/x-1.0.0.tgz' }, y: { version: '1.0.0', link: true } }), REG, problems);
    expect(problems.join('\n')).toMatch(/resolved outside the registry[\s\S]*a link in the lockfile/);
  });
  it('pip: name==version lines only; NuGet: exact PackageReference versions (central ones too)', () => {
    const pm = (t: string) => pipPlan({ ecosystem: 'pypi', dir, rel: '.', files: [{ rel: 'requirements.txt', text: t }] });
    expect(pm('# c\nrequests==2.32.3  # http\nPyMuPDF==1.24.14 --hash=sha256:abc\npandas[excel]==2.2.3 ; python_version>"3.8"\n').locked).toEqual(['requests==2.32.3', 'PyMuPDF==1.24.14', 'pandas==2.2.3']);
    for (const bad of ['requests>=2', 'requests', '-r other.txt', '--index-url https://evil/simple', 'git+https://x/y.git', '-e .']) expect(pm(bad).problems[0]).toMatch(/exact version/);
    const nm = (files: Array<{ rel: string; text: string }>) => nugetPlan({ ecosystem: 'nuget', dir, rel: '.', files });
    const ok = nm([{ rel: 'T.csproj', text: '<Project><ItemGroup><PackageReference Include="xunit" Version="2.9.2" /><PackageReference Include="Moq"><Version>4.20.72</Version></PackageReference><PackageReference Include="Newtonsoft.Json" /></ItemGroup></Project>' }, { rel: 'Directory.Packages.props', text: '<Project><ItemGroup><PackageVersion Include="Newtonsoft.Json" Version="13.0.3" /></ItemGroup></Project>' }]);
    expect(ok.problems).toEqual([]);
    expect(ok.locked).toEqual(['nuget:Moq@4.20.72', 'nuget:Newtonsoft.Json@13.0.3', 'nuget:xunit@2.9.2']);
    for (const bad of ['2.*', '[2.0,3.0)', '$(XunitVersion)']) expect(nm([{ rel: 'T.csproj', text: `<PackageReference Include="xunit" Version="${bad}" />` }]).problems.length).toBeGreaterThan(0);
  });
  it('NuGet is the third source: OSV ecosystem NuGet, nuget.org only', () => {
    expect(osvQuery('nuget:Newtonsoft.Json@13.0.3')).toEqual({ package: { name: 'Newtonsoft.Json', ecosystem: 'NuGet' }, version: '13.0.3' });
    const r = registryHosts({});
    expect(r.nuget).toBe('https://api.nuget.org/v3/index.json');
    expect([...r.nugetAllow!]).toEqual(['api.nuget.org']);
    expect([...r.npmAllow!]).toEqual(['registry.npmjs.org']);
    // tools.prepare's allow list is unchanged: npm and PyPI only
    expect([...r.allow!].sort()).toEqual(['files.pythonhosted.org', 'pypi.org', 'registry.npmjs.org']);
    expect(specParts('nuget:xunit@2.9.2')).toEqual({ ecosystem: 'nuget', name: 'xunit', version: '2.9.2' });
    expect(cleanList([{ ecosystem: 'pip', name: 'requests' }, { ecosystem: 'maven', name: 'x' }, 'junk'])).toEqual([{ ecosystem: 'pypi', name: 'requests' }]);
  });
});

describe('the installer before a run', () => {
  it('installs a Vite app with its devDependencies (vite not found, X1), checks every package, links node_modules, caches by hash', async () => {
    const calls: string[][] = []; const exec: string[][] = [];
    const { deps, store, ledger } = setup({ fetchImpl: osv({}, {}, calls), exec: fakeTools(exec) });
    const work = await project({ 'app/package.json': viteApp(), 'app/package-lock.json': viteLock });
    const r = await deps.prepareRun(work, { mode: 'auto' }, { tool: 'build-app', agent: 'react-lc', project: 'cli-b' });
    expect(r.lines).toEqual(['Installed 5 packages (checked)']);
    expect(r.pkgs).toHaveLength(1);
    // npm ci with the build-only packages, no install scripts, the registry only
    const ci = exec.find((a) => a[1] === 'ci')!;
    expect(ci).toEqual(expect.arrayContaining(['--ignore-scripts', '--include=dev', '--registry', REG]));
    expect(calls[0]).toEqual(['npm:esbuild@0.21.5', 'npm:loose-envify@1.4.0', 'npm:react@18.3.1', 'npm:typescript@5.5.4', 'npm:vite@5.4.10']);
    // node_modules/ is a real folder of links into the read-only set (/pkgs/<hash> when sealed)
    const nm = path.join(work, 'app', 'node_modules');
    expect((await fs.lstat(nm)).isDirectory()).toBe(true);
    expect(await fs.readlink(path.join(nm, 'vite'))).toBe(`/pkgs/${r.pkgs[0].hash}/npm/node_modules/vite`);
    expect(await fs.readlink(path.join(nm, '.bin'))).toBe(`/pkgs/${r.pkgs[0].hash}/npm/node_modules/.bin`);
    expect((await fs.stat(path.join(store.dir(r.pkgs[0].hash), 'npm'))).mode & 0o222).toBe(0);
    // the next run: from the cache, nothing installed again
    exec.length = 0;
    const again = await deps.prepareRun(work, { mode: 'auto' }, { tool: 'build-app', agent: 'react-lc' });
    expect(again.lines).toEqual(['Project dependencies ready (5 packages, checked, from the cache)']);
    expect(exec).toEqual([]);
    const list = await ledger.list();
    expect(list.rows[0]).toMatchObject({ kind: 'project', state: 'installed', how: 'automatically', total: 5, why: [{ tool: 'build-app', agent: 'react-lc', project: 'cli-b', file: 'app/package.json' }, { tool: 'build-app', agent: 'react-lc', file: 'app/package.json' }] });
    expect(list.audit.map((a) => a.action)).toEqual(['install']);
  });
  it('without a lockfile makes one first, then checks it before installing', async () => {
    const exec: string[][] = [];
    const { deps } = setup({ exec: fakeTools(exec) });
    const work = await project({ 'package.json': viteApp() });
    const r = await deps.prepareRun(work, undefined, {});
    expect(exec.map((a) => a[1])).toEqual(['install', 'ci']);
    expect(exec[0]).toEqual(expect.arrayContaining(['--package-lock-only', '--ignore-scripts']));
    expect(r.lines[0]).toBe('Installed 5 packages (checked)');
  });
  it('refuses malware and HIGH advisories, and the organization\'s blocks, before anything is installed; flags unlisted packages', async () => {
    const exec: string[][] = [];
    const bad = setup({ fetchImpl: osv({ 'loose-envify@1.4.0': ['MAL-2025-1'] }), exec: fakeTools(exec) });
    const work = await project({ 'package.json': viteApp(), 'package-lock.json': viteLock });
    const r = await bad.deps.prepareRun(work, { mode: 'auto' }, { tool: 'build-app' });
    expect(r.lines).toEqual(['Refused loose-envify@1.4.0: known malware']);
    expect(r.pkgs).toEqual([]);
    expect(exec.filter((a) => a[1] === 'ci')).toEqual([]);
    expect((await bad.ledger.auditTail()).map((a) => a.action)).toEqual(['refuse']);
    // a HIGH advisory is named as such (never called malware)
    const high = setup({ fetchImpl: osv({ 'vite@5.4.10': ['GHSA-vg6x-rcgg-rjx6'] }, { 'GHSA-vg6x-rcgg-rjx6': { id: 'GHSA-vg6x-rcgg-rjx6', database_specific: { severity: 'HIGH' } } }) });
    expect((await high.deps.prepareRun(work, { mode: 'auto' }, {})).lines).toEqual(['Refused vite@5.4.10: a critical or high security advisory (GHSA-vg6x-rcgg-rjx6)']);
    const blocked = setup();
    const r2 = await blocked.deps.prepareRun(work, { mode: 'auto', blocked: [{ ecosystem: 'npm', name: 'react' }] }, {});
    expect(r2.lines[0]).toMatch(/^Refused react@18\.3\.1: react@18\.3\.1 is blocked by your organization/);
    // a package the project names that is not on the verified list installs, flagged
    const odd = await project({ 'package.json': JSON.stringify({ dependencies: { 'left-pad': '1.3.0' } }), 'package-lock.json': lock({ 'left-pad': { version: '1.3.0' } }) }, path.join(dir, 'w2'));
    const r3 = await setup().deps.prepareRun(odd, { mode: 'auto' }, {});
    expect(r3.lines).toEqual(['Installed 1 package (checked); not on the verified list: left-pad']);
    // unless the organization added it to its verified list
    const r4 = await setup().deps.prepareRun(odd, { mode: 'auto', verified: [{ ecosystem: 'npm', name: 'left-pad' }] }, {});
    expect(r4.lines[0]).toMatch(/^Project dependencies ready|^Installed 1 package \(checked\)$/);
  });
  it('pip and NuGet: wheels only into pip/, dotnet restore from nuget.org only into nuget/packages; everything pulled in is checked', async () => {
    const exec: string[][] = []; const calls: string[][] = [];
    const { deps, store } = setup({ fetchImpl: osv({}, {}, calls), exec: fakeTools(exec) });
    const work = await project({ 'requirements.txt': 'requests==2.32.3\n', 'Lib.Tests/Lib.Tests.csproj': '<Project><ItemGroup><PackageReference Include="xunit" Version="2.9.2" /><PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.11.1" /></ItemGroup></Project>' });
    const r = await deps.prepareRun(work, { mode: 'auto' }, {});
    expect(r.lines).toEqual(['Installed 2 packages (checked)', 'Installed 3 packages (checked)']);
    expect(exec.find((a) => a.includes('pip'))).toEqual(expect.arrayContaining(['--only-binary=:all:', 'requests==2.32.3']));
    const restore = exec.find((a) => a[1] === 'restore')!;
    expect(restore[restore.indexOf('--configfile') + 1]).toMatch(/nuget\.config$/);
    // never the agent's own project (MSBuild would evaluate it as the connector's user): the installer's own
    expect(restore[2]).toMatch(/\/src\/restore\.csproj$/);
    expect(restoreProject([{ name: 'xunit', spec: '2.9.2' }, { name: 'x" /><Target Name="t"', spec: '1.0.0' }], targetFrameworks({ files: [{ rel: 'a.csproj', text: '<TargetFrameworks>net8.0;$(Evil);net6.0</TargetFrameworks>' }] })))
      .toBe('<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFrameworks>net6.0;net8.0</TargetFrameworks>\n    <EnableDefaultItems>false</EnableDefaultItems>\n    <IsPackable>false</IsPackable>\n  </PropertyGroup>\n  <ItemGroup>\n    <PackageReference Include="xunit" Version="2.9.2" />\n  </ItemGroup>\n</Project>\n');
    // the env the run gets
    expect(r.env.NUGET_PACKAGES).toMatch(/^\/pkgs\/[0-9a-f]{64}\/nuget\/packages$/);
    expect(r.env.PYTHONPATH).toMatch(/^\/pkgs\/[0-9a-f]{64}\/pip$/);
    // the transitive ones (urllib3, xunit.core) were checked after the install
    expect(calls.flat()).toEqual(expect.arrayContaining(['PyPI:urllib3@2.8.0', 'NuGet:xunit.core@2.9.2']));
    const nu = (await store.metas()).find((m) => m.nuget?.length)!;
    expect(nu.nuget).toEqual(['nuget:Microsoft.NET.Test.Sdk@17.11.1', 'nuget:xunit@2.9.2']);
    expect(nu.resolved).toEqual(expect.arrayContaining(['nuget:xunit.core@2.9.2']));
  });
  it('caps the size and the package count', async () => {
    const big: InstallExec = async (argv, o) => {
      const r = await fakeTools()(argv, o);
      if (argv[1] === 'ci') await fs.writeFile(path.join(o.cwd, 'node_modules', 'blob'), Buffer.alloc(1024 * 1024 * 2));
      return r;
    };
    const old = DEPS.maxMb;
    (DEPS as { maxMb: number }).maxMb = 1;
    try {
      const { deps, store } = setup({ exec: big });
      const work = await project({ 'package.json': viteApp(), 'package-lock.json': viteLock });
      const r = await deps.prepareRun(work, {}, {});
      expect(r.lines[0]).toMatch(/MB is more than the 1 MB the installer keeps/);
      expect(await store.metas()).toEqual([]);
    } finally { (DEPS as { maxMb: number }).maxMb = old; }
  });
  it('the setting: off installs nothing; approval waits for Approve (then "approved by"); cached never installs', async () => {
    const work = await project({ 'package.json': viteApp(), 'package-lock.json': viteLock });
    const off = setup();
    expect((await off.deps.prepareRun(work, { mode: 'off' }, {})).lines).toEqual(['Project dependencies were not installed: your organization turned the automatic installer off.']);
    expect(await off.store.metas()).toEqual([]);
    const cached = setup();
    expect((await cached.deps.prepareRun(work, { mode: 'cached' }, {})).lines[0]).toMatch(/not installed yet/);
    const exec: string[][] = [];
    const ap = setup({ exec: fakeTools(exec) });
    const r = await ap.deps.prepareRun(work, { mode: 'approve' }, { tool: 'build-app' });
    expect(r.lines[0]).toMatch(/^Project dependencies need approval \(5 packages\)/);
    expect(exec).toEqual([]);
    const l = await ap.ledger.list();
    expect(l.rows).toMatchObject([{ state: 'pending', kind: 'project', how: 'waiting for approval', total: 5 }]);
    const id = l.rows[0].id;
    await ap.deps.approve(id, 'e2e-owner@example.test');
    const after = await ap.ledger.list();
    expect(after.rows).toMatchObject([{ id, state: 'installed', how: 'approved by e2e-owner@example.test' }]);
    expect(after.audit.map((a) => a.action)).toEqual(['pending', 'approve', 'install']);
    // the next run uses it
    expect((await ap.deps.prepareRun(work, { mode: 'approve' }, {})).lines[0]).toMatch(/from the cache/);
  });
});

describe('Installed on this gateway (packages.list, remove, approve, the daily re-check)', () => {
  it('lists tool packages, project dependencies and the image\'s own libraries; removes; re-checks daily', async () => {
    const venv = path.join(dir, 'venv', 'lib', 'python3.13', 'site-packages');
    await fs.mkdir(path.join(venv, 'requests-2.34.2.dist-info'), { recursive: true });
    await fs.mkdir(path.join(dir, 'libs', 'docx'), { recursive: true });
    await fs.writeFile(path.join(dir, 'libs', 'docx', 'package.json'), JSON.stringify({ name: 'docx', version: '9.15.4' }));
    let found: Record<string, string[]> = {};
    const f = ((u: string, i?: RequestInit) => osv(found, { 'GHSA-new': { id: 'GHSA-new', database_specific: { severity: 'HIGH' } } })(u, i)) as typeof fetch;
    const r = new Runner({ dataDir: dir, env: { PATH: process.env.PATH, AGENTKUBEAPP_IMAGE_VENV: path.join(dir, 'venv'), AGENTKUBEAPP_IMAGE_NODE_LIBS: path.join(dir, 'libs') }, fetchImpl: f });
    // a project set through the installer the runner owns
    const work = await project({ 'package.json': viteApp(), 'package-lock.json': viteLock });
    (r.deps as unknown as { o: { exec: InstallExec } }).o.exec = fakeTools();
    const ready = await r.deps.prepareRun(work, {}, { tool: 'build-app', agent: 'react-lc' });
    const list = await r.handle('packages.list', {}) as Awaited<ReturnType<InstalledLedger['list']>>;
    expect(list.rows.map((x) => [x.kind, x.state, x.removable])).toEqual([['project', 'installed', true], ['image', 'installed', false], ['image', 'installed', false]]);
    expect(list.rows[1]).toMatchObject({ id: 'image:pypi', how: 'in the image', packages: [{ ecosystem: 'pypi', name: 'requests', version: '2.34.2', verified: 'verified' }] });
    expect(list.all.length).toBe(7);
    expect(list.rows[0].packages.map((p) => [p.name, p.verified])).toEqual([['react', 'verified'], ['vite', 'verified'], ['typescript', 'verified']]);
    // the daily re-check: a new advisory shows on its row and in the audit, once
    found = { 'vite@5.4.10': ['GHSA-new'] };
    expect(await r.installed.recheck()).toBe(1);
    expect(await r.installed.recheck()).toBe(0);
    const checked = await r.handle('packages.list', {}) as Awaited<ReturnType<InstalledLedger['list']>>;
    expect(checked.rows[0].advisories).toEqual([{ id: 'GHSA-new', severity: 'high', package: 'vite@5.4.10' }]);
    expect(checked.audit.filter((a) => a.action === 'advisory')).toHaveLength(1);
    // Remove: the image's are refused; the set goes, with its audit line
    await expect(r.handle('packages.remove', { id: 'image:pypi' })).rejects.toThrow(/part of the gateway image/);
    await expect(r.handle('packages.remove', { id: 'f'.repeat(64) })).rejects.toThrow(/Nothing installed/);
    expect(await r.handle('packages.remove', { id: ready.pkgs[0].hash, by: 'owner@example.test' })).toMatchObject({ removed: true });
    const gone = await r.handle('packages.list', {}) as Awaited<ReturnType<InstalledLedger['list']>>;
    expect(gone.rows.filter((x) => x.kind !== 'image')).toEqual([]);
    expect(gone.audit.at(-1)).toMatchObject({ action: 'remove', by: 'owner@example.test' });
  }, 60_000);
  it('a dotnet tool\'s sealed sandbox keeps the container\'s PID namespace; every other one unshares all (the Docker check runs both)', () => {
    const base = { sessionDir: '/data/sessions/s1', boxDir: '/tmp/akc-sandbox/b', pkgs: [], node: '/usr/local/bin/node', script: '/app/connector.mjs', exists: () => true, link: () => null };
    const plain = bwrapArgs(base);
    expect(plain[0]).toBe('--unshare-all');
    const dn = bwrapArgs({ ...base, sharePid: true });
    expect(dn).not.toContain('--unshare-all');
    expect(dn).not.toContain('--unshare-pid');
    expect(dn.slice(0, ALL_BUT_PID.length)).toEqual(['--unshare-user', '--unshare-ipc', '--unshare-net', '--unshare-uts', '--unshare-cgroup-try']);
    expect(dn.slice(ALL_BUT_PID.length)).toEqual(plain.slice(1));
  });
  it('a sealed dotnet sandbox without a pool user of its own is refused, never opened sharing the PID namespace', () => {
    expect(dotnetSandboxRefusal({ isolation: 'sealed', dotnet: true, uid: undefined })).toBe(DOTNET_NEEDS_OWN_USER);
    expect(DOTNET_NEEDS_OWN_USER).toMatch(/^This tool needs \.NET, which runs only with separate sandbox users on a sealed gateway/);
    expect(dotnetSandboxRefusal({ isolation: 'sealed', dotnet: true, uid: 20003 })).toBeNull();
    expect(dotnetSandboxRefusal({ isolation: 'sealed', dotnet: false, uid: undefined })).toBeNull();
    expect(dotnetSandboxRefusal({ isolation: 'weak', dotnet: true, uid: undefined })).toBeNull();
  });
  it('the operations are on the wire, and the run\'s result carries the installer\'s line', () => {
    expect(CONNECTOR_OPERATIONS).toEqual(expect.arrayContaining(['packages.list', 'packages.remove', 'packages.approve']));
    expect(withDepsLine({ ok: true }, ['Installed 2 packages (checked)'])).toEqual({ ok: true, dependencies: 'Installed 2 packages (checked)' });
    expect(withDepsLine('built', ['Installed 2 packages (checked)'])).toBe('Installed 2 packages (checked)\nbuilt');
    expect(withDepsLine(null, ['x'])).toEqual({ dependencies: 'x', output: null });
  });
});
