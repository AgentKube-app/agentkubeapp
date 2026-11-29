// A command tool's helper script (tools/<name>/build.py, staged under the work folder's .tmp/) runs in the sandbox,
// sealed and weak. Run INSIDE a throwaway container of the connector image by helper.sh: the connector's own Runner and
// SandboxManager from source, the image's bundle (/app/connector.mjs) as the supervisor. Also: a project's copy of
// a tool runs when the run names its project (toolProject), and a link planted at the work folder's .tmp is still not
// followed. Prints PASS / FAIL lines; exits 1 on any FAIL.
import { promises as fs } from 'node:fs';
import { Runner } from '../../../packages/connector/src/runner.js';
import { SandboxManager } from '../../../packages/connector/src/sandbox.js';

let failed = 0;
const pass = (m: string) => console.log(`PASS  ${m}`);
const fail = (m: string, why: unknown) => { failed++; console.log(`FAIL  ${m}: ${String(why instanceof Error ? why.message : JSON.stringify(why)).slice(0, 400)}`); };
const TOOL = (name: string, cmd: string) => `---\nname: ${name}\ndescription: ${name}\nkind: command\n---\n\n\`\`\`sh\n${cmd}\n\`\`\`\n`;
const PY = (what: string) => `import os\nopen(os.path.join(os.environ['AGENTKUBEAPP_WORK_DIR'], 'out-%d.txt' % os.getpid()), 'w').write('${what}')\nprint('${what}')\n`;

async function main() {
  let runner: Runner;
  const sandbox = new SandboxManager({ dataDir: '/data', script: '/app/connector.mjs', tickMs: 1000, log: (m) => console.log(`      log: ${m}`), config: () => runner.sandboxConfig });
  runner = new Runner({ dataDir: '/data', env: process.env, sandbox, log: (m) => console.log(`      log: ${m}`) });
  await sandbox.ready;
  console.log(`INFO  uid ${process.getuid?.()}, isolation ${sandbox.isolation}`);
  const cmd = 'python3 "$AGENTKUBEAPP_TOOL_DIR/build.py"';
  await runner.install({ version: 'check', files: [
    { path: 'tools/build-app/TOOL.md', content: TOOL('build-app', cmd) }, { path: 'tools/build-app/build.py', content: PY('org') },
    { path: 'projects/sales/tools/build-app/TOOL.md', content: TOOL('build-app', cmd) }, { path: 'projects/sales/tools/build-app/build.py', content: PY('sales copy') },
  ] });
  const run = (session: string, extra: Record<string, unknown> = {}) => runner.handle('tools.run', { name: 'build-app', args: {}, session, agent: 'a', project: 'sales', ...extra }) as Promise<{ result: string; files: Array<{ name: string }> }>;
  // twice in one conversation: the second run goes into the sandbox the first opened (an earlier version failed there)
  for (const s of ['s1', 's1']) {
    try { const r = await run(s); if (r.result === 'org' && r.files.some((f) => f.name.startsWith('out-'))) pass(`${sandbox.isolation}: the helper script runs and writes a file`); else fail('the helper script runs', r); }
    catch (e) { fail(`${sandbox.isolation}: the helper script runs`, e); }
  }
  try { const r = await run('s2', { toolProject: 'sales' }); if (r.result === 'sales copy') pass('the project copy runs (toolProject)'); else fail('the project copy runs', r); }
  catch (e) { fail('the project copy runs', e); }
  // a link planted at the work folder's .tmp: no helper folder is made through it
  const work = await runner.sessions.workDir('s3', undefined);
  await fs.mkdir('/data/elsewhere', { recursive: true });
  await fs.symlink('/data/elsewhere', `${work}/.tmp`).catch(() => undefined);
  await run('s3').catch(() => undefined);
  const there = await fs.readdir('/data/elsewhere');
  if (!there.length) pass('a link planted at .tmp is not followed'); else fail('a link planted at .tmp was followed', there);
  await sandbox.closeAll();
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.log(`FAIL  ${(e as Error).stack}`); process.exit(1); });
