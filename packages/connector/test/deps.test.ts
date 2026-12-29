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
    // node_modules/ is a writable copy of the read-only set, as npm ci leaves it: no links into the set
    const nm = path.join(work, 'app', 'node_modules');
    expect((await fs.lstat(nm)).isDirectory()).toBe(true);
    for (const e of ['vite', '.bin']) expect((await fs.lstat(path.join(nm, e))).isDirectory()).toBe(true);
    expect(JSON.parse(await fs.readFile(path.join(nm, 'vite', 'package.json'), 'utf8'))).toMatchObject({ version: '5.4.10' });
    expect(await fs.readlink(path.join(nm, '.bin', 'vite'))).toBe('../vite/bin/vite.js');
    expect((await fs.stat(path.join(nm, 'vite', 'package.json'))).mode & 0o200).toBe(0o200);
    expect((await fs.stat(path.join(store.dir(r.pkgs[0].hash), 'npm'))).mode & 0o222).toBe(0);
    expect((await fs.stat(path.join(store.dir(r.pkgs[0].hash), 'npm', 'node_modules', 'vite', 'package.json'))).mode & 0o222).toBe(0);
    // the tool's own npm install may change it (the set is not touched); the next run leaves its changes
    await fs.rename(path.join(nm, '.bin', 'vite'), path.join(nm, '.bin', '.vite-old'));
    await fs.writeFile(path.join(nm, 'vite', 'package.json'), JSON.stringify({ name: 'vite', version: '5.4.10', changed: true }));
    expect(JSON.parse(await fs.readFile(path.join(store.dir(r.pkgs[0].hash), 'npm', 'node_modules', 'vite', 'package.json'), 'utf8')).changed).toBeUndefined();
    // the next run: from the cache, nothing installed again
    exec.length = 0;
    const again = await deps.prepareRun(work, { mode: 'auto' }, { tool: 'build-app', agent: 'react-lc' });
    expect(again.lines).toEqual(['Project dependencies ready (5 packages, checked, from the cache)']);
    expect(exec).toEqual([]);
    expect(JSON.parse(await fs.readFile(path.join(nm, 'vite', 'package.json'), 'utf8')).changed).toBe(true);
    const list = await ledger.list();
    expect(list.rows[0]).toMatchObject({ kind: 'project', state: 'installed', how: 'automatically', total: 5, why: [{ tool: 'build-app', agent: 'react-lc', project: 'cli-b', file: 'app/package.json' }, { tool: 'build-app', agent: 'react-lc', file: 'app/package.json' }] });
    expect(list.audit.map((a) => a.action)).toEqual(['install']);
  });
  it('replaces an older folder of links into the set, and another set\'s copy, with this set\'s copy; never the project\'s own', async () => {
    const { deps } = setup();
    const work = await project({ 'app/package.json': viteApp(), 'app/package-lock.json': viteLock });
    const r = await deps.prepareRun(work, { mode: 'auto' }, {});
    const hash = r.pkgs[0].hash;
    const nm = path.join(work, 'app', 'node_modules');
    // as an older gateway left it: links into /pkgs/<hash>, marked with the hash alone
    await fs.rm(nm, { recursive: true });
    await fs.mkdir(nm);
    await fs.symlink(`/pkgs/${hash}/npm/node_modules/.bin`, path.join(nm, '.bin'));
    await fs.symlink(`/pkgs/${hash}/npm/node_modules/vite`, path.join(nm, 'vite'));
    await fs.writeFile(path.join(nm, DEPS.marker), `${hash}\n`);
    await deps.prepareRun(work, { mode: 'auto' }, {});
    for (const e of ['vite', '.bin']) expect((await fs.lstat(path.join(nm, e))).isSymbolicLink()).toBe(false);
    expect((await fs.readFile(path.join(nm, DEPS.marker), 'utf8')).trim()).toBe(`${hash} copy`);
    expect((await fs.readdir(path.join(work, 'app'))).filter((e) => e.startsWith('.node_modules'))).toEqual([]);
    // a changed project (another set): its copy replaces the old one, the tool's changes included
    await fs.writeFile(path.join(nm, 'vite', 'extra.txt'), 'the tool wrote this');
    await fs.writeFile(path.join(work, 'app', 'package-lock.json'), viteLock.replace('"18.3.1"', '"18.3.0"'));
    const r2 = await deps.prepareRun(work, { mode: 'auto' }, {});
    expect(r2.pkgs[0].hash).not.toBe(hash);
    expect((await fs.readFile(path.join(nm, DEPS.marker), 'utf8')).trim()).toBe(`${r2.pkgs[0].hash} copy`);
    await expect(fs.access(path.join(nm, 'vite', 'extra.txt'))).rejects.toThrow();
    // a node_modules/ without the marker is the project's own: left alone
    await fs.rm(path.join(nm, DEPS.marker));
    await fs.writeFile(path.join(work, 'app', 'package-lock.json'), viteLock);
    await deps.prepareRun(work, { mode: 'auto' }, {});
    await expect(fs.access(path.join(nm, DEPS.marker))).rejects.toThrow();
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
    // a HIGH advisory is named as such (never called malware); it is held for the Owner's approval
    const high = setup({ fetchImpl: osv({ 'vite@5.4.10': ['GHSA-vg6x-rcgg-rjx6'] }, { 'GHSA-vg6x-rcgg-rjx6': { id: 'GHSA-vg6x-rcgg-rjx6', database_specific: { severity: 'HIGH' } } }) });
    expect((await high.deps.prepareRun(work, { mode: 'auto' }, {})).lines[0]).toMatch(/^Held vite@5\.4\.10 \(GHSA-vg6x-rcgg-rjx6, high\) for security advisories: waiting for your organization's Owner to approve/);
    expect((await high.ledger.auditTail()).slice(-2).map((a) => a.what)).toEqual([expect.stringContaining('vite@5.4.10: a critical or high security advisory (GHSA-vg6x-rcgg-rjx6)'), expect.stringContaining('held for the Owner\'s approval')]);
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
    expect(r.lines[0]).toMatch(/^Project dependencies need approval \(5 packages\): waiting for approval in the Inbox/);
    expect(exec).toEqual([]);
    const l = await ap.ledger.list();
    expect(l.rows).toMatchObject([{ state: 'pending', kind: 'project', how: 'waiting for approval in the Inbox', total: 5 }]);
    // the run asks for the approval: the setting's gate, the set as the token, the packages as the facts
    expect(r.needsApproval).toMatchObject({ title: 'install 5 project dependencies', gate: 'gateway.packageApprove', token: l.rows[0].id });
    expect(Object.keys(r.needsApproval!.facts)).toContain('vite 5.4.10');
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

describe('packages refused for a security advisory, held for the Owner', () => {
  const HIGH = { id: 'GHSA-vite-high', summary: 'Vite dev server can serve files outside the root', database_specific: { severity: 'HIGH' } };
  const MOD = { id: 'GHSA-react-mod', summary: 'A moderate one', database_specific: { severity: 'MODERATE' } };
  const SESSION_A = 'sess_a1'; const SESSION_B = 'sess_b2';
  it('a HIGH advisory holds the set (exact versions, the made lockfile kept); two runs share one entry with both conversations; nothing installs', async () => {
    const exec: string[][] = [];
    const { deps, ledger } = setup({ fetchImpl: osv({ 'vite@5.4.10': [HIGH.id] }, { [HIGH.id]: HIGH }), exec: fakeTools(exec) });
    // no lockfile: the installer makes one, then holds it with the set
    const work = await project({ 'app/package.json': viteApp() });
    const [a, b] = await Promise.all([
      deps.prepareRun(work, { mode: 'auto' }, { tool: 'build-app', agent: 'react-lc' }, new Set(), SESSION_A),
      deps.prepareRun(work, { mode: 'auto' }, { tool: 'build-app', agent: 'react-lc' }, new Set(), SESSION_B),
    ]);
    expect(a.lines[0]).toMatch(/^Held vite@5\.4\.10 \(GHSA-vite-high, high\) for security advisories: waiting for your organization's Owner to approve installing these exact versions in the Inbox\. The tool runs again by itself after the approval; do not install them another way/);
    expect(b.lines[0]).toBe(a.lines[0]);
    expect(exec.filter((x) => x[1] === 'ci')).toEqual([]);
    const l = await ledger.list();
    expect(l.rows).toHaveLength(1);
    expect(l.rows[0]).toMatchObject({ state: 'pending', held: 'advisory', how: 'waiting for approval in the Inbox', refused: [{ ecosystem: 'npm', name: 'vite', version: '5.4.10', id: HIGH.id, severity: 'high', summary: HIGH.summary }] });
    // the run asks for the Owner's approval: the one gate, the set as the token, one fact per package
    expect(a.needsApproval).toEqual({ title: 'install vite 5.4.10 despite 1 security advisory', facts: { 'vite 5.4.10': `${HIGH.id} (high): ${HIGH.summary}` }, gate: 'gateway.packageApproveRefused', token: l.rows[0].id, note: expect.stringMatching(/^Approve installs these exact versions/), packages: [{ name: 'vite', version: '5.4.10', advisories: [{ id: HIGH.id, severity: 'high' }] }] });
    expect([...l.rows[0].sessions!].sort()).toEqual([SESSION_A, SESSION_B]);
    // the run after that checks again (still held: the same line), installs nothing, and adds its conversation once
    exec.length = 0;
    const c = await deps.prepareRun(work, { mode: 'auto' }, { tool: 'build-app' }, new Set(), SESSION_A);
    expect(c.lines[0]).toBe(a.lines[0]);
    expect(exec.filter((x) => x[1] === 'ci')).toEqual([]);
    expect((await ledger.list()).rows).toHaveLength(1);
    expect((await ledger.list()).rows[0].sessions).toHaveLength(2);
    // the lockfile the installer made is kept with the set
    const pend = path.join(ledger.pendingDir, l.rows[0].id);
    expect(JSON.parse(await fs.readFile(path.join(pend, 'lock', 'package-lock.json'), 'utf8')).packages['node_modules/vite'].version).toBe('5.4.10');
  });
  it('only the Owner\'s approval installs it: exactly the held pairs, at the held versions; "approved by" in the list and the audit; a second Approve is "already"', async () => {
    const exec: string[][] = []; const calls: string[][] = [];
    const { deps, ledger } = setup({ fetchImpl: osv({ 'vite@5.4.10': [HIGH.id], 'react@18.3.1': [MOD.id] }, { [HIGH.id]: HIGH, [MOD.id]: MOD }, calls), exec: fakeTools(exec) });
    const work = await project({ 'app/package.json': viteApp() });
    await deps.prepareRun(work, { mode: 'auto' }, { tool: 'build-app' }, new Set(), SESSION_A);
    const id = (await ledger.list()).rows[0].id;
    // the plain Approve (Settings' approve-mode button) cannot approve it
    await expect(deps.approve(id, 'dev@example.test')).rejects.toThrow(/only your organization's Owner can approve/);
    exec.length = 0;
    const [one, two] = await Promise.all([deps.approve(id, 'owner@example.test', { mode: 'auto' }, true), deps.approve(id, 'owner@example.test', { mode: 'auto' }, true)]);
    expect([one.already, two.already].sort()).toEqual([false, true]);
    // installed from the kept lockfile: no new lockfile made
    expect(exec.map((x) => x[1])).toEqual(['ci']);
    const l = await ledger.list();
    expect(l.rows[0]).toMatchObject({ state: 'installed', how: `approved by owner@example.test (advisories ${HIGH.id})` });
    // the moderate one installed with it and is named in Checks (atInstall), with the approved HIGH one
    expect(l.rows[0].atInstall).toEqual(expect.arrayContaining([{ id: MOD.id, severity: 'moderate', package: 'react@18.3.1' }, { id: HIGH.id, severity: 'high', package: 'vite@5.4.10' }]));
    const acts = l.audit.map((x) => [x.action, x.by ?? '']);
    expect(acts).toEqual([['refuse', ''], ['pending', ''], ['approve', 'owner@example.test'], ['install', 'owner@example.test']]);
    expect(l.audit[2].what).toContain(`despite vite@5.4.10 ${HIGH.id} (high)`);
    // later: already approved
    expect((await deps.approve(id, 'owner@example.test', undefined, true)).already).toBe(true);
    // and the next run uses it
    expect((await deps.prepareRun(work, { mode: 'auto' }, {}, new Set(), SESSION_A)).lines[0]).toMatch(/from the cache/);
  });
  it('the run again after the Inbox\'s Approve (deps.approved): installs the held set, read from disk by a new installer (a gateway restart), then the run goes on', async () => {
    const exec: string[][] = [];
    const f = osv({ 'vite@5.4.10': [HIGH.id] }, { [HIGH.id]: HIGH });
    const first = setup({ fetchImpl: f, exec: fakeTools(exec) });
    const work = await project({ 'app/package.json': viteApp() });
    const held = await first.deps.prepareRun(work, { mode: 'auto' }, { tool: 'build-app' }, new Set(), SESSION_A);
    const token = held.needsApproval!.token;
    // a token naming another set is ignored: still held, nothing installed
    const other = await first.deps.prepareRun(work, { mode: 'auto', approved: { token: 'f'.repeat(64), by: 'owner@example.test' } }, {}, new Set(), SESSION_A);
    expect(other.needsApproval?.token).toBe(token);
    expect(exec.filter((x) => x[1] === 'ci')).toEqual([]);
    // a day later, after a gateway restart: a new installer on the same data folder (nothing in memory)
    const later = setup({ fetchImpl: f, exec: fakeTools(exec) });
    const r = await later.deps.prepareRun(work, { mode: 'auto', approved: { token, by: 'owner@example.test' } }, { tool: 'build-app' }, new Set(), SESSION_A);
    expect(r.needsApproval).toBeUndefined();
    expect(r.lines[0]).toMatch(/^Installed \d+ packages \(checked\)/);
    expect(r.pkgs.map((p) => p.hash)).toEqual([token]);
    expect(exec.filter((x) => x[1] === 'ci')).toHaveLength(1);
    const l = await later.ledger.list();
    expect(l.rows[0]).toMatchObject({ id: token, state: 'installed', how: `approved by owner@example.test (advisories ${HIGH.id})` });
    // a second run again with the same approval (another conversation's) just uses it
    expect((await later.deps.prepareRun(work, { mode: 'auto', approved: { token, by: 'owner@example.test' } }, {}, new Set(), SESSION_B)).lines[0]).toMatch(/from the cache/);
  });
  it('tools.run: a held set asks for the approval and the tool does not run; the same call with deps.approved installs it and runs the tool', async () => {
    const exec: string[][] = [];
    const r = new Runner({ dataDir: dir, env: { PATH: process.env.PATH }, fetchImpl: osv({ 'vite@5.4.10': [HIGH.id] }, { [HIGH.id]: HIGH }), timeoutMs: 20_000 });
    (r.deps as unknown as { o: { exec: InstallExec } }).o.exec = fakeTools(exec);
    const tool = '---\nname: build-app\ndescription: build-app\nkind: command\n---\n\n```sh\nnode -e "require(\'fs\').writeFileSync(require(\'path\').join(process.env.AGENTKUBEAPP_WORK_DIR, \'ran.txt\'), \'ran\'); console.log(\'built\')"\n```\n';
    await r.install({ version: 'v1', files: [{ path: 'tools/build-app/TOOL.md', content: tool }] });
    const work = path.join(dir, 'sessions', SESSION_A, 'files');
    await project({ 'app/package.json': viteApp() }, work);
    const first = await r.handle('tools.run', { name: 'build-app', args: {}, session: SESSION_A, deps: { mode: 'auto' } }) as { result: unknown; files: unknown[]; needsApproval?: { token: string; gate: string; title: string } };
    expect(first.needsApproval).toMatchObject({ gate: 'gateway.packageApproveRefused', title: 'install vite 5.4.10 despite 1 security advisory' });
    expect(String(first.result)).toMatch(/^Held vite@5\.4\.10/);
    expect(first.files).toEqual([]);
    await expect(fs.access(path.join(work, 'ran.txt'))).rejects.toThrow();
    const again = await r.handle('tools.run', { name: 'build-app', args: {}, session: SESSION_A, deps: { mode: 'auto', approved: { token: first.needsApproval!.token, by: 'owner@example.test' } } }) as { result: unknown; needsApproval?: unknown; dependencies?: string[] };
    expect(again.needsApproval).toBeUndefined();
    expect(again.dependencies?.[0]).toMatch(/^Installed \d+ packages \(checked\)/);
    expect(String(again.result)).toMatch(/built/);
    expect(await fs.readFile(path.join(work, 'ran.txt'), 'utf8')).toBe('ran');
  }, 30_000);
  it('the run again after Approve with a new advisory found meanwhile refuses (nothing installed, still held)', async () => {
    let found: Record<string, string[]> = { 'vite@5.4.10': [HIGH.id] };
    const NEW = { id: 'GHSA-new-high', summary: 'new', database_specific: { severity: 'CRITICAL' } };
    const f = ((u: string, i?: RequestInit) => osv(found, { [HIGH.id]: HIGH, [NEW.id]: NEW })(u, i)) as typeof fetch;
    const { deps, ledger, store } = setup({ fetchImpl: f });
    const work = await project({ 'package.json': viteApp(), 'package-lock.json': viteLock });
    const token = (await deps.prepareRun(work, { mode: 'auto' }, {}, new Set(), SESSION_A)).needsApproval!.token;
    found = { 'vite@5.4.10': [HIGH.id, NEW.id] };
    const r = await deps.prepareRun(work, { mode: 'auto', approved: { token, by: 'owner@example.test' } }, {}, new Set(), SESSION_A);
    expect(r.lines[0]).toMatch(/GHSA-new-high/);
    expect(r.pkgs).toEqual([]);
    expect(await store.metas()).toEqual([]);
    expect((await ledger.list()).rows[0]).toMatchObject({ state: 'pending', held: 'advisory' });
  });
  it('a new advisory at approve time or the organization\'s block refuses (the held entry stays); malware refuses and drops it; malware is never held', async () => {
    let found: Record<string, string[]> = { 'vite@5.4.10': [HIGH.id] };
    const NEW = { id: 'GHSA-new-high', summary: 'new', database_specific: { severity: 'CRITICAL' } };
    const f = ((u: string, i?: RequestInit) => osv(found, { [HIGH.id]: HIGH, [NEW.id]: NEW })(u, i)) as typeof fetch;
    const { deps, ledger, store } = setup({ fetchImpl: f });
    const work = await project({ 'package.json': viteApp(), 'package-lock.json': viteLock });
    await deps.prepareRun(work, { mode: 'auto' }, {}, new Set(), SESSION_A);
    const id = (await ledger.list()).rows[0].id;
    // OSV now also names a new advisory for vite: not what the Owner saw, so refused
    found = { 'vite@5.4.10': [HIGH.id, NEW.id] };
    await expect(deps.approve(id, 'owner@example.test', undefined, true)).rejects.toThrow(/GHSA-new-high/);
    expect(await store.metas()).toEqual([]);
    expect((await ledger.list()).rows[0]).toMatchObject({ state: 'pending', held: 'advisory' });
    // an advisory on another package
    found = { 'vite@5.4.10': [HIGH.id], 'esbuild@0.21.5': [NEW.id] };
    await expect(deps.approve(id, 'owner@example.test', undefined, true)).rejects.toThrow(/esbuild@0\.21\.5/);
    // the organization blocks it meanwhile
    found = { 'vite@5.4.10': [HIGH.id] };
    await expect(deps.approve(id, 'owner@example.test', { blocked: [{ ecosystem: 'npm', name: 'vite' }] }, true)).rejects.toThrow(/blocked by your organization/);
    expect((await ledger.list()).rows[0].state).toBe('pending');
    // malware with a HIGH advisory in one set: a hard refuse, nothing held
    const mal = setup({ fetchImpl: osv({ 'vite@5.4.10': [HIGH.id], 'loose-envify@1.4.0': ['MAL-2025-1'] }, { [HIGH.id]: HIGH }) });
    // (another project: the one above stays held in this data folder)
    const w2 = await project({ 'package.json': viteApp({ description: 'another' }), 'package-lock.json': viteLock }, path.join(dir, 'w2'));
    expect((await mal.deps.prepareRun(w2, { mode: 'auto' }, {})).lines[0]).toMatch(/^Refused .*known malware/);
    expect((await mal.ledger.list()).rows.map((x) => x.id)).toEqual([id]);
    // acceptAdvisories never approves a set that is not held
    const ap = setup();
    await ap.deps.prepareRun(w2, { mode: 'approve' }, {});
    const waiting = (await ap.ledger.list()).rows.find((x) => x.state === 'pending' && !x.held)!;
    await expect(ap.deps.approve(waiting.id, 'owner@example.test', undefined, true)).rejects.toThrow(/nothing refused for a security advisory/);
    // malware appears at approve time: refused, never let through, and the held entry goes (never approvable now)
    found = { 'vite@5.4.10': [HIGH.id, 'MAL-2026-9'] };
    await expect(deps.approve(id, 'owner@example.test', undefined, true)).rejects.toThrow(/known malware/);
    expect((await ledger.list()).rows.find((x) => x.id === id)).toBeUndefined();
    expect(await store.has(id)).toBe(false);
    // held again by a run; then a later run's re-check finds malware: refused, and the held entry goes
    found = { 'vite@5.4.10': [HIGH.id] };
    await deps.prepareRun(work, { mode: 'auto' }, {}, new Set(), SESSION_A);
    expect((await ledger.list()).rows.find((x) => x.id === id)).toMatchObject({ held: 'advisory' });
    found = { 'vite@5.4.10': [HIGH.id, 'MAL-2026-9'] };
    expect((await deps.prepareRun(work, { mode: 'auto' }, {}, new Set(), SESSION_A)).lines[0]).toMatch(/^Refused vite@5\.4\.10: known malware/);
    expect((await ledger.list()).rows.find((x) => x.id === id)).toBeUndefined();
    expect((await ledger.auditTail()).at(-1)?.what).toMatch(/dropped \(known malware\)/);
  });
  it('the wire: packages.approve passes acceptAdvisories only when true; the answer says already', async () => {
    const r = new Runner({ dataDir: dir, env: { PATH: process.env.PATH, AGENTKUBEAPP_IMAGE_VENV: path.join(dir, 'none'), AGENTKUBEAPP_IMAGE_NODE_LIBS: path.join(dir, 'none') }, fetchImpl: osv({ 'vite@5.4.10': [HIGH.id] }, { [HIGH.id]: HIGH }) });
    (r.deps as unknown as { o: { exec: InstallExec } }).o.exec = fakeTools();
    const work = await project({ 'package.json': viteApp(), 'package-lock.json': viteLock });
    await r.deps.prepareRun(work, {}, {}, new Set(), SESSION_A);
    const id = ((await r.handle('packages.list', {})) as Awaited<ReturnType<InstalledLedger['list']>>).rows[0].id;
    await expect(r.handle('packages.approve', { id, by: 'x', acceptAdvisories: 'yes' })).rejects.toThrow(/only your organization's Owner/);
    expect(await r.handle('packages.approve', { id, by: 'owner@example.test', acceptAdvisories: true })).toMatchObject({ approved: true, id, installed: 5 });
    expect(await r.handle('packages.approve', { id, by: 'owner@example.test', acceptAdvisories: true })).toMatchObject({ approved: true, already: true });
  });
});
