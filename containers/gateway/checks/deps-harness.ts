// The automatic dependency installer's Docker check (2-3a), run INSIDE a throwaway container of the dev image by deps.sh:
// the connector's own Runner and SandboxManager from source, the image's bundle as the sandbox supervisor, real npm, nuget.org
// and OSV. In the sealed sandbox (seccomp=containers/gateway/seccomp.json), with the 200 MB file-size limit:
//   A  dotnet build of a class library                      → builds (W^X off in the sandbox)
//   B  the same with .NET's W^X forced back on              → killed, exit 153 (the cause, shown)
//   C  dotnet test of an xUnit project, the installer on    → xUnit and the test SDK restored from nuget.org, checked: passes
//   D  the same, the installer off                          → fails, NU1301 (no packages and no NuGet in the sandbox)
//   E  dotnet test again                                    → from the cache, nothing installed
//   V  a React (Vite) app with devDependencies, no lockfile → lockfile made, checked, installed with vite: npm run build works
//   X1 the same app, the installer off                      → "vite: not found" (the old failure)
//   L  packages.list                                        → the project rows, why, kind, verified, size
// Prints PASS / FAIL / INFO lines; exits 1 on any FAIL.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Runner } from '../../../packages/connector/src/runner.js';
import { SandboxManager } from '../../../packages/connector/src/sandbox.js';

let failed = 0;
const pass = (m: string) => console.log(`PASS  ${m}`);
const fail = (m: string, why: unknown) => { failed++; console.log(`FAIL  ${m}: ${String(why instanceof Error ? why.message : typeof why === 'string' ? why : JSON.stringify(why)).slice(-1500)}`); };
const info = (m: string) => console.log(`INFO  ${m}`);
const TOOL = (name: string, cmd: string, needs = '') => `---\nname: ${name}\ndescription: ${name}\nkind: command\nhosts: []\n${needs ? `needs: [${needs}]\n` : ''}---\n\n\`\`\`sh\n${cmd}\n\`\`\`\n`;
const PIDS = 'python3 -c "import os; print(\'pid\', os.getpid(), os.readlink(\'/proc/self\'), \'uid\', os.getuid())"';

const LIB_CSPROJ = '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n</Project>\n';
const LIB_CS = 'namespace Lib;\npublic static class Calc { public static int Add(int a, int b) => a + b; }\n';
const TEST_CSPROJ = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net8.0</TargetFramework>
    <IsPackable>false</IsPackable>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.11.1" />
    <PackageReference Include="xunit" Version="2.9.2" />
    <PackageReference Include="xunit.runner.visualstudio" Version="2.8.2" />
  </ItemGroup>
  <ItemGroup>
    <ProjectReference Include="../Lib/Lib.csproj" />
  </ItemGroup>
</Project>
`;
const TEST_CS = 'using Xunit;\nnamespace Lib.Tests;\npublic class CalcTests { [Fact] public void Adds() => Assert.Equal(3, Lib.Calc.Add(1, 2)); }\n';
const VITE_FILES: Record<string, string> = {
  'package.json': JSON.stringify({ name: 'react-app', private: true, version: '0.0.0', type: 'module', scripts: { build: 'vite build' }, dependencies: { react: '^18.3.1', 'react-dom': '^18.3.1' }, devDependencies: { vite: '^6.3.0', '@vitejs/plugin-react': '^4.3.4' } }, null, 2),
  'index.html': '<!doctype html><html><head><meta charset="UTF-8"><title>App</title></head><body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>\n',
  'vite.config.js': "import { defineConfig } from 'vite';\nimport react from '@vitejs/plugin-react';\nexport default defineConfig({ plugins: [react()] });\n",
  'src/main.jsx': "import React from 'react';\nimport { createRoot } from 'react-dom/client';\ncreateRoot(document.getElementById('root')).render(<h1>Hello from the gateway</h1>);\n",
};

async function write(base: string, files: Record<string, string>) {
  for (const [rel, text] of Object.entries(files)) { await fs.mkdir(path.dirname(path.join(base, rel)), { recursive: true }); await fs.writeFile(path.join(base, rel), text); }
}

async function main() {
  const dataDir = '/data';
  let runner: Runner;
  const sandbox = new SandboxManager({ dataDir, script: '/app/connector.mjs', tickMs: 1000, log: (m) => console.log(`      log: ${m}`), config: () => runner.sandboxConfig });
  runner = new Runner({ dataDir, env: process.env, sandbox, log: (m) => console.log(`      log: ${m}`) });
  await sandbox.ready;
  const hello = await runner.handle('meta.hello', {}) as { isolation: string };
  if (hello.isolation !== 'sealed') fail('the sandbox is sealed', hello.isolation); else pass('the sandbox is sealed (bubblewrap, tools user), file-size limit 200 MB');
  await runner.install({ version: 'deps-check', files: [
    // the output (with the exit code) is the answer either way, so each row reads what the command said
    { path: 'tools/dotnet-build/TOOL.md', content: TOOL('dotnet-build', 'cd "$AGENTKUBEAPP_WORK_DIR/dotnet/Lib" && dotnet build -nologo -v q > /tmp/o.txt 2>&1; echo "exit $?"; tail -5 /tmp/o.txt', 'dotnet') },
    { path: 'tools/dotnet-build-wx/TOOL.md', content: TOOL('dotnet-build-wx', 'cd "$AGENTKUBEAPP_WORK_DIR/dotnet/Lib" && rm -rf obj bin && DOTNET_EnableWriteXorExecute=1 dotnet build -nologo -v q > /tmp/o.txt 2>&1; echo "exit $?"; tail -3 /tmp/o.txt', 'dotnet') },
    { path: 'tools/dotnet-test/TOOL.md', content: TOOL('dotnet-test', 'cd "$AGENTKUBEAPP_WORK_DIR/dotnet/Lib.Tests" && dotnet test -nologo > /tmp/o.txt 2>&1; echo "exit $?"; tail -8 /tmp/o.txt', 'dotnet') },
    // the isolation checks: a plain tool keeps its own PID namespace; a dotnet one shares it, as a pool user that cannot signal or
    // read another sandbox's processes
    { path: 'tools/pids/TOOL.md', content: TOOL('pids', PIDS) },
    { path: 'tools/linger/TOOL.md', content: TOOL('linger', 'nohup sleep 300 >/dev/null 2>&1 & echo started') },
    { path: 'tools/dotnet-pids/TOOL.md', content: TOOL('dotnet-pids', `${PIDS}; n=0; me=$(id -u); all=0; for d in /proc/[0-9]*; do all=$((all+1)); u=$(awk '/^Uid:/{print $2}' $d/status 2>/dev/null); [ -n "$u" ] && [ "$u" != "$me" ] || continue; n=$((n+1)); p=\${d#/proc/}; if kill -0 $p 2>/dev/null; then echo "SIGNALED $p"; fi; if head -c 1 $d/environ >/dev/null 2>&1; then echo "READ-ENV $p"; fi; done; echo "processes listed: $all; other users' processes seen: $n"`, 'dotnet') },
    { path: 'tools/vite-build/TOOL.md', content: TOOL('vite-build', 'cd "$AGENTKUBEAPP_WORK_DIR/app" && npm run build > /tmp/o.txt 2>&1; echo "exit $?"; tail -8 /tmp/o.txt; ls dist dist/assets 2>&1') },
  ] });
  const run = async (name: string, session: string, deps?: Record<string, unknown>) => {
    const t0 = Date.now();
    // hosts: [] as AgentKubeApp sends it for these tools: the run reaches no website (a run without hosts is open egress)
    try { const r = await runner.handle('tools.run', { name, args: {}, session, hosts: [], ...(deps ? { deps } : {}) }) as { result: unknown; dependencies?: string[] }; return { ok: true as const, out: typeof r.result === 'string' ? r.result : JSON.stringify(r.result), deps: r.dependencies ?? [], ms: Date.now() - t0 }; }
    catch (e) { return { ok: false as const, out: (e as Error).message, deps: [] as string[], ms: Date.now() - t0 }; }
  };
  const work = (s: string) => path.join(dataDir, 'sessions', s, 'files');

  // ---- .NET (P2) ------------------------------------------------------------------------------------------------
  for (const s of ['dotnet-a', 'dotnet-d']) await write(work(s), { 'dotnet/Lib/Lib.csproj': LIB_CSPROJ, 'dotnet/Lib/Calc.cs': LIB_CS, 'dotnet/Lib.Tests/Lib.Tests.csproj': TEST_CSPROJ, 'dotnet/Lib.Tests/CalcTests.cs': TEST_CS });
  // D first, before anything is cached: the installer off, so no packages and no NuGet in the sandbox
  const d = await run('dotnet-test', 'dotnet-d', { mode: 'off' });
  info(`D dotnet test, installer off: ${d.ok ? 'ok' : 'failed'} in ${d.ms} ms: ${d.deps.join(' | ')} ${d.out.replace(/\s+/g, ' ').slice(-300)}`);
  const exit = (o: string) => Number(/exit (\d+)/.exec(o)?.[1] ?? -1);
  if (exit(d.out) !== 0 && /NU1301|NU1101|Unable to load the service index|unable to find package|NU1100/i.test(d.out)) pass('D dotnet test with the installer off fails to restore (NU1301): no packages and no NuGet in the sandbox'); else fail('D fails without the installer', d.out);
  const a = await run('dotnet-build', 'dotnet-a', { mode: 'off' });
  info(`A dotnet build (classlib, no packages): ${a.ok ? 'ok' : 'failed'} in ${a.ms} ms: ${a.out.replace(/\s+/g, ' ').slice(-200)}`);
  if (exit(a.out) === 0) pass('A dotnet build of a class library passes in the sealed sandbox at 200 MB'); else fail('A dotnet build passes', a.out);
  const b = await run('dotnet-build-wx', 'dotnet-a', { mode: 'off' });
  info(`B the same with W^X forced on: ${b.out.replace(/\s+/g, ' ').slice(-200)}`);
  if (exit(b.out) === 153) pass('B with .NET\'s W^X on, the same build is killed (exit 153): the cause'); else info('B did not reproduce exit 153 (W^X on)');
  const c = await run('dotnet-test', 'dotnet-a', { mode: 'auto' });
  info(`C dotnet test, installer on: ${c.ok ? 'ok' : 'failed'} in ${c.ms} ms: ${c.deps.join(' | ')} :: ${c.out.replace(/\s+/g, ' ').slice(-300)}`);
  if (exit(c.out) === 0 && /Passed!/i.test(c.out) && c.deps.some((l) => /^Installed \d+ packages \(checked\)/.test(l))) pass('C dotnet test of an xUnit project passes in the sealed sandbox at 200 MB, xUnit restored from nuget.org (checked)'); else fail('C dotnet test passes', `${c.deps.join(' | ')} ${c.out}`);
  const e = await run('dotnet-test', 'dotnet-a', { mode: 'auto' });
  info(`E dotnet test again: ${e.ok ? 'ok' : 'failed'} in ${e.ms} ms: ${e.deps.join(' | ')}`);
  if (exit(e.out) === 0 && e.deps.some((l) => /from the cache/.test(l))) pass('E the next run uses the cache (nothing installed again)'); else fail('E from the cache', `${e.deps.join(' | ')} ${e.out}`);

  // ---- isolation: a dotnet sandbox shares the PID namespace as a pool user; every other tool keeps its own --------------
  const plain = await run('pids', 'iso-plain');
  const m1 = /pid (\d+) (\d+) uid (\d+)/.exec(plain.out);
  info(`plain tool: ${plain.out.trim()}`);
  if (m1 && m1[1] !== m1[2] && m1[3] === '1002') pass('a non-dotnet tool still runs in its own PID namespace, as the tools user'); else fail('a non-dotnet tool keeps its PID namespace', plain.out);
  const lingering = await run('linger', 'iso-plain');
  info(`another conversation left a process running: ${lingering.out.trim()}`);
  const dn = await run('dotnet-pids', 'iso-dotnet');
  info(`dotnet tool: ${dn.out.replace(/\s+/g, ' ').trim()}`);
  const m2 = /pid (\d+) (\d+) uid (\d+)/.exec(dn.out);
  const seen = Number(/other users' processes seen: (\d+)/.exec(dn.out)?.[1] ?? 0);
  if (m2 && m2[1] === m2[2] && Number(m2[3]) >= 20000 && Number(m2[3]) <= 20999) pass(`a dotnet tool shares the container's PID namespace and runs as its own pool user (${m2[3]})`); else fail('a dotnet tool runs as a pool user without a PID namespace', dn.out);
  if (seen > 0 && !/SIGNALED|READ-ENV/.test(dn.out)) pass(`the dotnet sandbox sees ${seen} process(es) of other users (other conversations' sandboxes, the gateway) but can neither signal any of them nor read their environment`); else fail('the dotnet sandbox cannot signal or read another sandbox', dn.out);

  // ---- Vite (X1) ----------------------------------------------------------------------------------------------------
  for (const s of ['vite-on', 'vite-off']) await write(path.join(work(s), 'app'), VITE_FILES);
  const x1 = await run('vite-build', 'vite-off', { mode: 'off' });
  info(`X1 npm run build, installer off: ${x1.ok ? 'ok' : 'failed'}: ${x1.out.replace(/\s+/g, ' ').slice(-200)}`);
  if (/vite: not found|not found|Cannot find/i.test(x1.out)) pass('X1 without the installer: "vite: not found" (the old failure)'); else fail('X1 reproduces vite not found', x1.out);
  const v = await run('vite-build', 'vite-on', { mode: 'auto' });
  info(`V npm run build, installer on: ${v.ok ? 'ok' : 'failed'} in ${v.ms} ms: ${v.deps.join(' | ')} :: ${v.out.replace(/\s+/g, ' ').slice(-300)}`);
  if (exit(v.out) === 0 && /index\.html/.test(v.out) && /built in|✓/.test(v.out) && v.deps.some((l) => /^Installed \d+ packages \(checked\)/.test(l))) pass('V a React (Vite) app with devDependencies builds in the sealed sandbox (lockfile made, checked, vite installed)'); else fail('V the Vite build passes', `${v.deps.join(' | ')} ${v.out}`);
  const nm = await fs.lstat(path.join(work('vite-on'), 'app', 'node_modules', 'vite')).catch(() => null);
  if (nm?.isSymbolicLink()) pass('node_modules/ in the project is a folder of links into the read-only set'); else fail('node_modules links', nm);

  // ---- the Installed list ---------------------------------------------------------------------------------------------
  const l = await runner.handle('packages.list', {}) as { rows: Array<{ id: string; kind: string; total: number; why: unknown[]; packages: Array<{ name: string; verified?: string }>; size: number | null }>; audit: Array<{ action: string; what: string }> };
  for (const r of l.rows) info(`L ${r.kind} ${r.id.slice(0, 12)} ${r.total} packages, ${Math.round((r.size ?? 0) / 1048576)} MB, why ${JSON.stringify(r.why)}, direct ${r.packages.map((p) => `${p.name}${p.verified ? `:${p.verified}` : ''}`).slice(0, 6).join(' ')}`);
  for (const x of l.audit) info(`audit ${x.action} ${x.what}`);
  const proj = l.rows.filter((r) => r.kind === 'project');
  if (proj.length === 2 && l.rows.some((r) => r.kind === 'image')) pass('L packages.list: two project rows (NuGet, npm) and the image\'s built-ins'); else fail('L packages.list rows', l.rows.map((r) => r.kind));
  await sandbox.closeAll();
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.log(`FAIL  harness: ${(e as Error).stack}`); process.exit(1); });
