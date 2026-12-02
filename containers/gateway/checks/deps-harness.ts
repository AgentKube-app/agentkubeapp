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
//   H1–H7 vite 6.3.5 held for its advisory, then the Owner's approval installs it and the build passes (below)
//   R1–R3 the step 4 build tool as it really runs (rewrites the project, its own npm install, npm run build): held, then the
//         run again with the approval builds (every download through the package checkpoint)
//   W1–W4 the App building skill's build tool (writes its files over app/, keeping the installer's node_modules/, its own npm
//         install, npm run build): held, then the run again with the approval builds; the read-only set stays unchanged
//   G1–G5 the package checkpoint: a clean own install, a malware download, a skill's script with a clean and a held Python
//         package (held → approved → works), and a run's environment and network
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

// The build-after-approval check: the step 4 build tool as it really runs (react-app-lb-build, from the E2E org's repository): it writes the whole
// project anew from its `files` argument (removing the folder first, node_modules included), runs its own npm install, then
// npm run build. The installer's links in the project's node_modules do not survive that.
const REBUILD_PY = `import json, os, shutil, subprocess, sys
a = json.load(sys.stdin)
files = a.get("files") or {}
if isinstance(files, str):
    files = json.loads(files)
src = os.path.join(os.getcwd(), "react-app-src")
def done(o):
    print(json.dumps(o)); sys.exit(0)
def run(cmd, cwd):
    return subprocess.run(cmd, cwd=cwd, capture_output=True, text=True)
def check(step, p):
    if p.returncode != 0:
        done({"ok": False, "failed_step": step, "error": (p.stdout + p.stderr)[-3000:]})
shutil.rmtree(src, ignore_errors=True)
os.makedirs(src)
for rel, text in files.items():
    full = os.path.join(src, os.path.normpath(rel))
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, "w", encoding="utf-8") as f:
        f.write(text)
check("npm install", run(["npm", "install", "--no-audit", "--no-fund"], src))
check("npm run build", run(["npm", "run", "build"], src))
done({"ok": True, "build": "npm install and npm run build passed", "dist": sorted(os.listdir(os.path.join(src, "dist")))})
`;
const REBUILD_TOOL = `---\nname: react-rebuild\ndescription: react-rebuild\nkind: command\nargs:\n  files:\n    type: string\n    description: the project files as JSON\nneeds: [python3, node, npm]\nhosts:\n  - registry.npmjs.org\n---\n\n\`\`\`sh\npython3 "$AGENTKUBEAPP_TOOL_DIR/build.py"\n\`\`\`\n`;
// the step 4 app's package.json (set b6c5a57e47ee on the E2E gateway): vite 5.4.10, react-router 6.28.0 and @remix-run/router
// 1.21.0 are held for HIGH advisories
const LB_FILES: Record<string, string> = {
  'package.json': JSON.stringify({ name: 'event-booking', private: true, version: '1.0.0', type: 'module', scripts: { dev: 'vite', build: 'vite build', preview: 'vite preview' }, dependencies: { react: '18.3.1', 'react-dom': '18.3.1', 'react-router-dom': '6.28.0' }, devDependencies: { '@vitejs/plugin-react': '4.3.3', vite: '5.4.10' } }, null, 2) + '\n',
  'index.html': '<!doctype html><html><head><meta charset="UTF-8"><title>Events</title></head><body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>\n',
  'vite.config.js': "import { defineConfig } from 'vite';\nimport react from '@vitejs/plugin-react';\n\nexport default defineConfig({\n  base: './',\n  plugins: [react()],\n});\n",
  'src/main.jsx': "import React from 'react';\nimport { createRoot } from 'react-dom/client';\nimport { HashRouter, Routes, Route } from 'react-router-dom';\ncreateRoot(document.getElementById('root')).render(<HashRouter><Routes><Route path=\"/\" element={<h1>Events</h1>} /></Routes></HashRouter>);\n",
};

// The App building skill's build tool as the builder writes it: it writes the project's files OVER the app/ folder (nothing
// removed, so the installer's node_modules/ stays), runs its own npm install, then npm run build.
const FILES_TOOL = `---\nname: react-app-files\ndescription: react-app-files\nkind: command\nargs:\n  files:\n    type: string\n    description: the project files as JSON\nneeds: [node, npm]\nhosts:\n  - registry.npmjs.org\n---\n\n\`\`\`sh\nnode -e 'const fs=require("fs"),path=require("path"),cp=require("child_process");let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const a=JSON.parse(s);const files=typeof a.files==="string"?JSON.parse(a.files):a.files;const root=path.resolve("app");fs.mkdirSync(root,{recursive:true});for(const [p,t] of Object.entries(files)){const f=path.resolve(root,p);if(!f.startsWith(root+path.sep))throw new Error("bad path "+p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,t)}try{cp.execSync("npm install --no-audit --no-fund",{cwd:root,stdio:"pipe"});cp.execSync("npm run build",{cwd:root,stdio:"pipe"});console.log(JSON.stringify({ok:true,folder:"app",files:Object.keys(files).length,dist:fs.readdirSync(path.join(root,"dist"))}))}catch(e){console.log(JSON.stringify({ok:false,error:String((e.stdout||"")+(e.stderr||"")).slice(-3000)}))}})'\n\`\`\`\n`;
// a to-do app pinned to vite 5.4.11 (a HIGH advisory: held, then approved)
const TODO_FILES: Record<string, string> = {
  'package.json': JSON.stringify({ name: 'todo-app', private: true, version: '1.0.0', type: 'module', scripts: { dev: 'vite', build: 'vite build', preview: 'vite preview' }, dependencies: { react: '18.3.1', 'react-dom': '18.3.1' }, devDependencies: { '@vitejs/plugin-react': '4.3.4', vite: '5.4.11' } }, null, 2) + '\n',
  'index.html': '<!doctype html><html lang="en"><head><meta charset="UTF-8" /><title>To-do</title></head><body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>\n',
  'vite.config.js': "import { defineConfig } from 'vite';\nimport react from '@vitejs/plugin-react';\n\nexport default defineConfig({\n  base: './',\n  plugins: [react()],\n});\n",
  'src/main.jsx': "import React from 'react';\nimport { createRoot } from 'react-dom/client';\ncreateRoot(document.getElementById('root')).render(<h1>To-do</h1>);\n",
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
    { path: 'tools/react-rebuild/TOOL.md', content: REBUILD_TOOL },
    { path: 'tools/react-rebuild/build.py', content: REBUILD_PY },
    { path: 'tools/react-app-files/TOOL.md', content: FILES_TOOL },
    // the package checkpoint: a tool installing as a developer does (its own npm install / pip install), a skill's script
    // with a Python package, a malware download, a host it does not list, and the environment it runs with
    { path: 'tools/npm-own/TOOL.md', content: TOOL('npm-own', 'mkdir -p "$AGENTKUBEAPP_WORK_DIR/own" && cd "$AGENTKUBEAPP_WORK_DIR/own" && npm install --no-audit --no-fund is-number@7.0.0 > /tmp/o.txt 2>&1; echo "exit $?"; tail -3 /tmp/o.txt; node -e "console.log(\'is-number\', require(\'is-number\')(5))"') },
    // a stub of a malware download: the registry took flatmap-stream down, so its tarball is asked for directly (as a lockfile
    // naming it would); OSV lists it as MAL-
    { path: 'tools/npm-mal/TOOL.md', content: TOOL('npm-mal', 'node -e "fetch(process.env.npm_config_registry + \'flatmap-stream/-/flatmap-stream-0.1.1.tgz\').then(async r => console.log(\'status\', r.status, (await r.text()).trim()), e => console.log(\'failed\', String(e.cause?.code || e.message)))"') },
    { path: 'tools/skill-py/TOOL.md', content: TOOL('skill-py', 'PY=/opt/venv/bin/python3; [ -x "$PY" ] || PY=python3; "$PY" -m pip install --disable-pip-version-check --no-input --target "$AGENTKUBEAPP_WORK_DIR/py" "$(cat "$AGENTKUBEAPP_WORK_DIR/want.txt")" > /tmp/o.txt 2>&1; echo "exit $?"; grep -E "403|ERROR|Successfully" /tmp/o.txt | tail -4; PYTHONPATH="$AGENTKUBEAPP_WORK_DIR/py" "$PY" -c "import importlib.metadata as m, sys; n = open(sys.argv[1]).read().split(\'==\')[0]; print(\'installed\', n, m.version(n))" "$AGENTKUBEAPP_WORK_DIR/want.txt" 2>&1 | tail -1') },
    { path: 'tools/env-net/TOOL.md', content: TOOL('env-net', 'echo "NODE_ENV=${NODE_ENV:-unset} registry=${npm_config_registry:-none}"; node -e "fetch(\'https://example.com/\').then(r => console.log(\'example.com\', r.status), e => console.log(\'example.com refused\', String(e.cause?.code || e.message)))"; node -e "fetch(\'https://registry.npmjs.org/is-number\').then(r => console.log(\'registry direct\', r.status), e => console.log(\'registry direct refused\', String(e.cause?.code || e.message)))"') },
  ] });
  const run = async (name: string, session: string, deps?: Record<string, unknown>, args: Record<string, unknown> = {}, hosts: string[] = []) => {
    const t0 = Date.now();
    // hosts: [] as AgentKubeApp sends it for these tools: the run reaches no website (a run without hosts is open egress)
    try { const r = await runner.handle('tools.run', { name, args, session, hosts, ...(deps ? { deps } : {}) }) as { result: unknown; dependencies?: string[] }; return { ok: true as const, out: typeof r.result === 'string' ? r.result : JSON.stringify(r.result), deps: r.dependencies ?? [], ms: Date.now() - t0 }; }
    catch (e) { return { ok: false as const, out: (e as Error).message, deps: [] as string[], ms: Date.now() - t0 }; }
  };
  const work = (s: string) => path.join(dataDir, 'sessions', s, 'files');

  // ---- held, the Owner approves, then the real build tool (rewrites the project, npm install, npm run build) ----
  //   R1 the step 4 app (vite 5.4.10, react-router 6.28.0: HIGH advisories) → held for the Owner; the run asks for the approval
  //   R2 the same call again with the Owner's approval (deps.approved, as after the Inbox's Approve) → installed at the held
  //      versions, then the real tool runs (it rewrites the project, npm install, npm run build) and the build passes
  // as on the E2E gateway: the first run writes the project (package.json, and package-lock.json from its own npm install), so
  // the installer's look after that run holds it; the run again finds the same two files and installs the approved set
  const rebuild = async (approved?: { token: string; by: string }) => {
    const t0 = Date.now();
    try {
      const r = await runner.handle('tools.run', { name: 'react-rebuild', args: { files: JSON.stringify(LB_FILES) }, session: 'react-lb', hosts: ['registry.npmjs.org'], deps: { mode: 'auto', ...(approved ? { approved } : {}) } }) as { result: unknown; dependencies?: string[]; needsApproval?: { token: string; gate: string; title: string } };
      return { ok: true as const, out: typeof r.result === 'string' ? r.result : JSON.stringify(r.result), deps: r.dependencies ?? [], needs: r.needsApproval, ms: Date.now() - t0 };
    } catch (e) { return { ok: false as const, out: (e as Error).message, deps: [] as string[], needs: undefined, ms: Date.now() - t0 }; }
  };
  const r1 = await rebuild();
  info(`R1 the build tool, held set: ${r1.ok ? 'ok' : 'failed'} in ${r1.ms} ms: ${r1.deps.join(' | ')} :: needs ${JSON.stringify(r1.needs ?? null)}`);
  if (r1.needs?.gate === 'gateway.packageApproveRefused' && r1.deps.some((x) => /^Held (@remix-run\/router@1\.21\.0|react-router@6\.28\.0|vite@5\.4\.10) \(GHSA-/.test(x))) pass(`R1 the step 4 app is held for the Owner; the run asks for the approval ("${r1.needs.title}")`); else fail('R1 held', `${r1.deps.join(' | ')} ${r1.out}`);
  if (r1.needs) {
    const r2 = await rebuild({ token: r1.needs.token, by: 'owner@example.test' });
    info(`R2 the same call with the Owner's approval: ${r2.ok ? 'ok' : 'failed'} in ${r2.ms} ms: ${r2.deps.join(' | ')} :: ${r2.out.replace(/\s+/g, ' ').slice(-600)}`);
    if (!r2.needs && r2.deps.some((x) => /^Installed \d+ packages \(checked\)/.test(x))) pass('R2 the approval installs the held set before the run'); else fail('R2 installed on approval', `${r2.deps.join(' | ')} ${JSON.stringify(r2.needs ?? null)}`);
    if (r2.ok && /"ok": ?true/.test(r2.out) && /index\.html/.test(r2.out)) pass('R3 after the approval the real build tool builds (it rewrites the project, npm install, npm run build)'); else fail('R3 build after approval', r2.out);
    const nmDir = path.join(work('react-lb'), 'react-app-src', 'node_modules');
    const vite = await fs.readFile(path.join(nmDir, 'vite', 'package.json'), 'utf8').then((t) => (JSON.parse(t) as { version: string }).version, () => null);
    info(`R4 the project's node_modules after the run: vite ${vite}`);
  }
  // ---- held, approved, then the App building skill's build tool: it writes the files OVER app/ (the installer's
  //      node_modules/ stays), its own npm install, npm run build ---------------------------------------------------------
  //   W1 a to-do app pinned to vite 5.4.11 (HIGH advisory)  → held; the run asks for the approval
  //   W2 the same call with the Owner's approval             → the set installed before the run; the tool's own npm install
  //                                                            in the installer's node_modules/ and npm run build pass
  //   W3 the read-only set is unchanged by the tool's install, and the project's node_modules/ holds no links into it
  //   W4 the tool again                                      → its own npm install and the build pass again
  const filesRun = async (approved?: { token: string; by: string }) => {
    const t0 = Date.now();
    try {
      const r = await runner.handle('tools.run', { name: 'react-app-files', args: { files: JSON.stringify(TODO_FILES) }, session: 'react-files', hosts: ['registry.npmjs.org'], deps: { mode: 'auto', ...(approved ? { approved } : {}) } }) as { result: unknown; dependencies?: string[]; needsApproval?: { token: string; gate: string; title: string } };
      return { ok: true as const, out: typeof r.result === 'string' ? r.result : JSON.stringify(r.result), deps: r.dependencies ?? [], needs: r.needsApproval, ms: Date.now() - t0 };
    } catch (e) { return { ok: false as const, out: (e as Error).message, deps: [] as string[], needs: undefined, ms: Date.now() - t0 }; }
  };
  const built = (o: string) => /"ok": ?true/.test(o) && /index\.html/.test(o);
  const w1 = await filesRun();
  info(`W1 the files tool, vite 5.4.11: ${w1.ok ? 'ok' : 'failed'} in ${w1.ms} ms: ${w1.deps.join(' | ')} :: needs ${JSON.stringify(w1.needs ?? null)}`);
  if (w1.needs?.gate === 'gateway.packageApproveRefused' && /vite 5\.4\.11/.test(w1.needs.title)) pass(`W1 vite 5.4.11 is held for the Owner; the run asks for the approval ("${w1.needs.title}")`); else fail('W1 held', `${w1.deps.join(' | ')} ${w1.out}`);
  if (w1.needs) {
    const w2 = await filesRun({ token: w1.needs.token, by: 'owner@example.test' });
    info(`W2 the same call with the Owner's approval: ${w2.ok ? 'ok' : 'failed'} in ${w2.ms} ms: ${w2.deps.join(' | ')} :: ${w2.out.replace(/\s+/g, ' ').slice(-700)}`);
    if (!w2.needs && w2.deps.some((x) => /^Installed \d+ packages \(checked\)/.test(x)) && !w2.deps.some((x) => /were not installed|Refused/.test(x))) pass('W2 the approval installs the held set before the run (and the look after it takes the tool\'s lockfile)'); else fail('W2 installed on approval', `${w2.deps.join(' | ')} ${JSON.stringify(w2.needs ?? null)}`);
    if (w2.ok && built(w2.out)) pass('W2 the tool writes its files over app/, then its own npm install and npm run build pass'); else fail('W2 own npm install and build after approval', w2.out);
    const nmDir = path.join(work('react-files'), 'app', 'node_modules');
    const hash = (await fs.readFile(path.join(nmDir, '.agentkube-deps'), 'utf8').catch(() => '')).trim().split(/\s/)[0];
    const set = path.join(dataDir, 'tools', hash, 'npm', 'node_modules');
    const setVite = await fs.readFile(path.join(set, 'vite', 'package.json'), 'utf8').then((t) => (JSON.parse(t) as { version: string }).version, () => null);
    const setMode = await fs.stat(path.join(set, 'vite')).then((s) => s.mode & 0o222, () => -1);
    const links = (await fs.readdir(nmDir).catch(() => [] as string[])).filter((e) => !e.startsWith('.agentkube'));
    const intoSet: string[] = [];
    for (const e of links) { const p = path.join(nmDir, e); if ((await fs.lstat(p)).isSymbolicLink() && /^\/pkgs\/|\/tools\//.test(await fs.readlink(p))) intoSet.push(e); }
    const projVite = await fs.readFile(path.join(nmDir, 'vite', 'package.json'), 'utf8').then((t) => (JSON.parse(t) as { version: string }).version, () => null);
    // the lockfile the tool's npm install wrote keeps every package's registry address and integrity (as npm ci's tree
    // records them), so the installer's look after the run checks and installs it like any project's
    const lockPkgs = Object.entries((JSON.parse(await fs.readFile(path.join(work('react-files'), 'app', 'package-lock.json'), 'utf8').catch(() => '{}')) as { packages?: Record<string, { resolved?: string; integrity?: string }> }).packages ?? {}).filter(([k]) => k);
    const bare = lockPkgs.filter(([, v]) => !v.resolved || !v.integrity).map(([k]) => k);
    info(`W3 the tool's package-lock.json: ${lockPkgs.length} packages, without resolved/integrity: ${bare.slice(0, 5).join(', ') || 'none'}`);
    if (lockPkgs.length > 100 && !bare.length) pass('W3 the lockfile the tool\'s npm install wrote names every package\'s registry address and integrity'); else fail('W3 the tool\'s lockfile', bare.slice(0, 10));
    info(`W3 set ${hash.slice(0, 12)}: vite ${setVite}, write bits ${setMode}; the project's node_modules: vite ${projVite}, links into the set: ${intoSet.join(', ') || 'none'}`);
    if (setVite === '5.4.11' && setMode === 0 && !intoSet.length && projVite === '5.4.11') pass('W3 the read-only set is unchanged and read-only; the project\'s node_modules/ is its own (vite 5.4.11), no links into the set'); else fail('W3 the set stays read-only, node_modules writable', { setVite, setMode, intoSet, projVite });
    const w4 = await filesRun();
    info(`W4 the tool again: ${w4.ok ? 'ok' : 'failed'} in ${w4.ms} ms: ${w4.deps.join(' | ')} :: ${w4.out.replace(/\s+/g, ' ').slice(-300)}`);
    if (w4.ok && !w4.needs && built(w4.out) && !w4.deps.some((x) => /were not installed|Refused/.test(x))) pass('W4 the tool again: the installer takes the project as the tool left it; its own npm install and the build pass again'); else fail('W4 again', `${w4.deps.join(' | ')} ${JSON.stringify(w4.needs ?? null)} ${w4.out}`);
  }
  // ---- the package checkpoint (the registry front) ------------------------------------------------------------------
  //   G1 a tool's own npm install of a clean package passes, untouched, through the front
  //   G2 a malware download (flatmap-stream 0.1.1, MAL- in OSV) is refused, nothing held
  //   G3 a skill's script installing a clean Python package (six 1.16.0) passes
  //   G4 the same script with a HIGH advisory (jinja2 2.10): held, the run asks for the approval; the run again with it installs
  //   G5 the run's environment: no NODE_ENV=production, npm pointed at the front; a host it does not list is refused, and
  //      the registry itself is refused directly
  const g1 = await run('npm-own', 'gate-own');
  info(`G1 own npm install: ${g1.out.replace(/\s+/g, ' ').slice(-200)}`);
  if (/exit 0/.test(g1.out) && /is-number true/.test(g1.out)) pass('G1 a tool\'s own npm install of a clean package passes through the package checkpoint'); else fail('G1 clean own install', g1.out);
  const g2 = await run('npm-mal', 'gate-mal');
  info(`G2 malware download: ${g2.out.replace(/\s+/g, ' ').slice(-300)}`);
  const malLog = await fs.readFile(path.join(dataDir, 'packages', 'verdicts.json'), 'utf8').then((t) => (JSON.parse(t) as Record<string, { malware?: boolean }>)['flatmap-stream@0.1.1'], () => undefined);
  if (/status 403 flatmap-stream@0\.1\.1 is known malware/.test(g2.out) && malLog?.malware === true && !g2.deps.length) pass('G2 a malware download is refused (403, its verdict: malware), nothing held'); else fail('G2 malware refused', `${g2.deps.join(' | ')} ${g2.out} ${JSON.stringify(malLog ?? null)}`);
  await write(work('gate-py'), { 'want.txt': 'six==1.16.0' });
  const g3 = await run('skill-py', 'gate-py');
  info(`G3 skill script, clean pip package: ${g3.out.replace(/\s+/g, ' ').slice(0, 600)}`);
  if (/exit 0/.test(g3.out) && /installed six 1\.16\.0/.test(g3.out)) pass('G3 a skill\'s script installing a clean Python package passes'); else fail('G3 clean pip', g3.out);
  await write(work('gate-py2'), { 'want.txt': 'jinja2==2.10' });
  const g4 = await (async () => { const t0 = Date.now(); const r = await runner.handle('tools.run', { name: 'skill-py', args: {}, session: 'gate-py2', hosts: [], deps: { mode: 'auto' } }).catch((e: Error) => ({ result: e.message })) as { result: unknown; needsApproval?: { token: string; gate: string; title: string } }; return { r, ms: Date.now() - t0 }; })();
  info(`G4 skill script, held pip package: ${String(g4.r.result).replace(/\s+/g, ' ').slice(-300)} :: needs ${JSON.stringify(g4.r.needsApproval ?? null)}`);
  if (g4.r.needsApproval?.gate === 'gateway.packageApproveRefused' && /jinja2 2\.10/.test(g4.r.needsApproval.title)) {
    pass(`G4 a skill's script installing a HIGH-advisory package: held, the run asks for the approval ("${g4.r.needsApproval.title}")`);
    const again = await runner.handle('tools.run', { name: 'skill-py', args: {}, session: 'gate-py2', hosts: [], deps: { mode: 'auto', approved: { token: g4.r.needsApproval.token, by: 'owner@example.test' } } }).catch((e: Error) => ({ result: e.message })) as { result: unknown; needsApproval?: unknown };
    info(`G4 the run again with the approval: ${String(again.result).replace(/\s+/g, ' ').slice(-200)}`);
    if (!again.needsApproval && /installed jinja2 2\.10/.test(String(again.result))) pass('G4 after the approval the same script installs it and works'); else fail('G4 after approval', again);
  } else fail('G4 held pip', g4.r);
  const g5 = await run('env-net', 'gate-env');
  info(`G5 environment and network: ${g5.out.replace(/\s+/g, ' ').trim()}`);
  if (/NODE_ENV=unset/.test(g5.out) && /registry=http:\/\/registry\.agentkube\.internal\/npm\//.test(g5.out) && /example\.com refused/.test(g5.out) && /registry direct refused/.test(g5.out)) pass('G5 a tool run gets no NODE_ENV=production and the front as its registry; a host it does not list and the registry itself are refused'); else fail('G5 environment and network', g5.out);
  if (process.env.DEPS_ONLY === 'R') { await sandbox.closeAll(); console.log(failed ? `${failed} FAILED` : 'ALL PASSED'); process.exit(failed ? 1 : 0); }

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
  if (nm?.isDirectory() && !nm.isSymbolicLink()) pass('node_modules/ in the project is a writable copy of the read-only set (no links into it)'); else fail('node_modules copy', nm);

  // ---- the Installed list ---------------------------------------------------------------------------------------------
  const l = await runner.handle('packages.list', {}) as { rows: Array<{ id: string; kind: string; total: number; why: unknown[]; packages: Array<{ name: string; verified?: string }>; size: number | null }>; audit: Array<{ action: string; what: string }> };
  for (const r of l.rows) info(`L ${r.kind} ${r.id.slice(0, 12)} ${r.total} packages, ${Math.round((r.size ?? 0) / 1048576)} MB, why ${JSON.stringify(r.why)}, direct ${r.packages.map((p) => `${p.name}${p.verified ? `:${p.verified}` : ''}`).slice(0, 6).join(' ')}`);
  for (const x of l.audit) info(`audit ${x.action} ${x.what}`);
  const proj = l.rows.filter((r) => r.kind === 'project');
  // (the checkpoint cases above add their own project rows)
  if (proj.some((r) => r.packages.some((p) => (p as { ecosystem?: string }).ecosystem === 'nuget')) && proj.some((r) => r.packages.some((p) => p.name === 'vite')) && l.rows.some((r) => r.kind === 'image')) pass('L packages.list: the project rows (NuGet, npm) and the image\'s built-ins'); else fail('L packages.list rows', l.rows.map((r) => r.kind));

  // ---- refused for a security advisory, held, then the Owner approves (real OSV: vite 6.3.5's advisory) -----------
  //   H1 a React (Vite) app pinned to vite 6.3.5    → held for the Owner (not installed): "Held vite@6.3.5 (GHSA-…, high) …"
  //   H2 packages.list                              → the held row: its advisories (id, severity, summary), this conversation
  //   H3 packages.approve without acceptAdvisories  → refused (only the Owner's Approve install sends it)
  //   H4 packages.approve with acceptAdvisories     → installed at the held versions, in the install sandbox, "approved by"
  //   H5 the tool again                             → from the cache: vite build passes
  //   H6 the Installed list and audit.jsonl         → "approved by owner@example.test (advisories …)", approve + install by
  //   H7 a second approval                          → already
  const held = { ...VITE_FILES, 'package.json': JSON.stringify({ name: 'react-app-held', private: true, version: '0.0.0', type: 'module', scripts: { build: 'vite build' }, dependencies: { react: '18.3.1', 'react-dom': '18.3.1' }, devDependencies: { vite: '6.3.5', '@vitejs/plugin-react': '4.3.4' } }, null, 2) };
  await write(path.join(work('vite-held'), 'app'), held);
  const h1 = await run('vite-build', 'vite-held', { mode: 'auto' });
  info(`H1 npm run build of vite 6.3.5: ${h1.ok ? 'ok' : 'failed'} in ${h1.ms} ms: ${h1.deps.join(' | ')} :: ${h1.out.replace(/\s+/g, ' ').slice(-160)}`);
  // the build fails without vite, so the installer's line comes with the run's error (as the agent reads it)
  if ([...h1.deps, ...h1.out.split('\n')].some((x) => /^Held vite@6\.3\.5 \(GHSA-[^,]+, (high|critical)\)/.test(x) && /waiting for your organization's Owner to approve/.test(x))) pass('H1 vite 6.3.5 (a HIGH advisory) is held for the Owner, not installed; the run says so'); else fail('H1 held', `${h1.deps.join(' | ')} ${h1.out}`);
  type HeldRow = { id: string; state: string; held?: string; how: string; refused?: Array<{ name: string; version: string; id: string; severity: string; summary: string }>; sessions?: string[]; atInstall?: Array<{ id: string; severity: string; package: string }> };
  const l2 = await runner.handle('packages.list', {}) as { rows: HeldRow[] };
  const hr = l2.rows.find((r) => r.held === 'advisory');
  for (const a of hr?.refused ?? []) info(`H2 refused ${a.name} ${a.version} ${a.id} (${a.severity}): ${a.summary}`);
  if (hr && hr.state === 'pending' && (hr.refused ?? []).some((a) => a.name === 'vite' && a.version === '6.3.5' && /^GHSA-/.test(a.id) && a.summary) && (hr.sessions ?? []).includes('vite-held')) pass(`H2 the held row lists its advisories (${(hr.refused ?? []).length}) with id, severity and summary, and this conversation`); else fail('H2 held row', hr ?? l2.rows.map((r) => r.state));
  if (hr) {
    try { await runner.handle('packages.approve', { id: hr.id, by: 'dev@example.test' }); fail('H3 approve without acceptAdvisories is refused', 'it installed'); }
    catch (err) { if (/only your organization's Owner can approve/.test((err as Error).message)) pass('H3 the plain approve is refused: only the Owner\'s Approve install may'); else fail('H3 refusal', err); }
    const t4 = Date.now();
    try {
      const r4 = await runner.handle('packages.approve', { id: hr.id, by: 'owner@example.test', acceptAdvisories: true }) as { installed: number; already?: boolean };
      info(`H4 approved: ${r4.installed} packages in ${Date.now() - t4} ms`);
      if (r4.installed > 0 && !r4.already) pass(`H4 the Owner's approval installs the held set (${r4.installed} packages, the same checked path and install sandbox)`); else fail('H4 approve', r4);
    } catch (err) { fail('H4 approve', err); }
    const h5 = await run('vite-build', 'vite-held', { mode: 'auto' });
    info(`H5 npm run build again: ${h5.ok ? 'ok' : 'failed'} in ${h5.ms} ms: ${h5.deps.join(' | ')} :: ${h5.out.replace(/\s+/g, ' ').slice(-200)}`);
    if (exit(h5.out) === 0 && /index\.html/.test(h5.out) && h5.deps.some((x) => /from the cache/.test(x))) pass('H5 the run after approval builds (vite 6.3.5 from the cache)'); else fail('H5 build after approval', `${h5.deps.join(' | ')} ${h5.out}`);
    const l3 = await runner.handle('packages.list', {}) as { rows: HeldRow[]; audit: Array<{ action: string; what: string; by?: string }> };
    const done = l3.rows.find((r) => r.id === hr.id);
    info(`H6 row: ${done?.state} · ${done?.how} · at install ${(done?.atInstall ?? []).map((a) => `${a.package} ${a.id} (${a.severity})`).join(', ')}`);
    const audit = await fs.readFile(path.join(dataDir, 'packages', 'audit.jsonl'), 'utf8');
    const mine = audit.trim().split('\n').map((x) => JSON.parse(x) as { action: string; id?: string; what: string; by?: string }).filter((x) => x.id === hr.id);
    for (const x of mine) info(`H6 audit.jsonl ${x.action}${x.by ? ` by ${x.by}` : ''}: ${x.what.slice(0, 200)}`);
    if (done?.state === 'installed' && /^approved by owner@example\.test \(advisories GHSA-/.test(done.how) && mine.some((x) => x.action === 'approve' && x.by === 'owner@example.test') && mine.some((x) => x.action === 'install' && x.by === 'owner@example.test')) pass('H6 the Installed list says "approved by owner@example.test (advisories …)"; audit.jsonl has refuse, pending, approve and install by the Owner'); else fail('H6 list and audit', { how: done?.how, audit: mine.map((x) => x.action) });
    const r7 = await runner.handle('packages.approve', { id: hr.id, by: 'owner@example.test', acceptAdvisories: true }) as { already?: boolean };
    if (r7.already) pass('H7 a second approval answers "already"'); else fail('H7 already', r7);
  }
  await sandbox.closeAll();
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.log(`FAIL  harness: ${(e as Error).stack}`); process.exit(1); });
