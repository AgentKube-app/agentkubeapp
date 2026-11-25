// the agent state folder's Docker check, run INSIDE a throwaway container of the connector image by
// state.sh: the connector's own Runner and SandboxManager from source, the image's bundle (/app/connector.mjs) as the
// supervisor. EXPECT=sealed: each agent sees only its own /data/state/<project>/<agent>; EXPECT=refused (an arbitrary user
// id without AGENTKUBEAPP_SANDBOX_SAME_UID=1): every tool run is refused, saying why; EXPECT=sameuid: runs go as that user;
// EXPECT=weak (Docker's defaults): runs keep their state (weak mode does not hide one agent's folder from another).
// Prints PASS / FAIL / INFO lines; exits 1 on any FAIL.
import { Runner } from '../../../packages/gateway/connector/src/runner.js';
import { SandboxManager } from '../../../packages/gateway/connector/src/sandbox.js';

const expect = process.env.EXPECT ?? 'sealed';
let failed = 0;
const pass = (m: string) => console.log(`PASS  ${m}`);
const fail = (m: string, why: unknown) => { failed++; console.log(`FAIL  ${m}: ${String(why instanceof Error ? why.message : JSON.stringify(why)).slice(0, 400)}`); };
const info = (m: string) => console.log(`INFO  ${m}`);
const TOOL = (name: string, cmd: string) => `---\nname: ${name}\ndescription: ${name}\nkind: command\n---\n\n\`\`\`sh\n${cmd}\n\`\`\`\n`;

async function main() {
  let runner: Runner;
  const sandbox = new SandboxManager({ dataDir: '/data', script: '/app/connector.mjs', tickMs: 1000, log: (m) => console.log(`      log: ${m}`), config: () => runner.sandboxConfig });
  runner = new Runner({ dataDir: '/data', env: process.env, sandbox, log: (m) => console.log(`      log: ${m}`) });
  await sandbox.ready;
  info(`uid ${process.getuid?.()}, isolation ${sandbox.isolation}`);
  await runner.install({ version: 'check', files: [
    { path: 'tools/put/TOOL.md', content: TOOL('put', 'echo "secret of $AGENTKUBEAPP_STATE_DIR" > "$AGENTKUBEAPP_STATE_DIR/s.txt" && printf "%s" "$AGENTKUBEAPP_STATE_DIR"') },
    { path: 'tools/peek/TOOL.md', content: TOOL('peek', 'find /data/state -name s.txt 2>/dev/null | sort | tr "\\n" " "; for f in /data/state/sales/agent-a/s.txt /data/state/sales/agent-b/s.txt /data/state/support/agent-a/s.txt; do cat "$f" 2>/dev/null | tr "\\n" " "; done; true') },
  ] });
  const run = (name: string, session: string, agent: string, project: string) => runner.handle('tools.run', { name, args: {}, session, agent, project }) as Promise<{ result: string }>;

  if (expect === 'refused') {
    try { await run('put', 's1', 'agent-a', 'sales'); fail('an arbitrary user id without AGENTKUBEAPP_SANDBOX_SAME_UID=1 is refused', 'the run worked'); }
    catch (e) { const m = (e as Error).message; if (/AGENTKUBEAPP_SANDBOX_SAME_UID=1/.test(m) && /not in the group tools/.test(m)) pass(`refused, saying why: ${m.slice(0, 120)}…`); else fail('the refusal says why', m); }
  } else {
    const a = await run('put', 's1', 'agent-a', 'sales');
    const b = await run('put', 's2', 'agent-b', 'sales');
    const a2 = await run('put', 's3', 'agent-a', 'support');
    if (a.result === '/data/state/sales/agent-a' && b.result === '/data/state/sales/agent-b' && a2.result === '/data/state/support/agent-a') pass('state folders are /data/state/<project>/<agent>; the same name in two projects gets two');
    else fail('state folders by project and agent', [a.result, b.result, a2.result]);
    const seenA = (await run('peek', 's1', 'agent-a', 'sales')).result;
    info(`agent-a (sales) sees: ${seenA}`);
    if (expect === 'sealed') {
      if (seenA.includes('secret of /data/state/sales/agent-a') && !seenA.includes('agent-b/s.txt') && !seenA.includes('secret of /data/state/sales/agent-b') && !seenA.includes('support')) pass('agent A reads its own state, not agent B\'s nor the same name\'s in another project');
      else fail('agent A sees only its own state', seenA);
      // A transfer in the same conversation: agent B's run reopens the sandbox with B's folder only.
      const seenB = (await run('peek', 's1', 'agent-b', 'sales')).result;
      info(`agent-b (sales) in agent-a's conversation sees: ${seenB}`);
      if (seenB.includes('secret of /data/state/sales/agent-b') && !seenB.includes('secret of /data/state/sales/agent-a')) pass('another agent in the same conversation gets a sandbox with its own state folder only');
      else fail('a transfer reopens the sandbox with the new agent\'s folder', seenB);
    } else if (seenA.includes('secret of /data/state/sales/agent-a')) pass(`${expect}: tools run and keep their state`);
    else fail(`${expect}: tools run`, seenA);
  }
  await sandbox.closeAll();
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.log(`FAIL  ${(e as Error).stack}`); process.exit(1); });
