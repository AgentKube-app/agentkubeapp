// The conversation sandbox's Docker check (item 6a), run INSIDE a throwaway container of the connector image by sandbox.sh:
// the connector's own Runner and SandboxManager from source (bundled by sandbox.sh), with the image's real bundle
// (/app/connector.mjs) as the sandbox supervisor. Prints PASS / FAIL / INFO lines; exits 1 on any FAIL.
import { promises as fs } from 'node:fs';
import { Runner } from '../../../packages/connector/src/runner.js';
import { SandboxManager } from '../../../packages/connector/src/sandbox.js';
import { packageSetHash } from '../../../packages/connector/src/wire.js';
import { UID_POOL } from '../../../packages/connector/src/supervisor.js';

const expectIso = process.env.EXPECT_ISOLATION ?? '';
const expectMode = process.env.EXPECT_MODE ?? '';
let failed = 0;
const pass = (m: string) => console.log(`PASS  ${m}`);
const fail = (m: string, why: unknown) => { failed++; console.log(`FAIL  ${m}: ${String(why instanceof Error ? why.message : JSON.stringify(why)).slice(0, 400)}`); };
const info = (m: string) => console.log(`INFO  ${m}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TOOL = (name: string, cmd: string, args = '') => `---\nname: ${name}\ndescription: ${name}\nkind: command\n${args ? `args:\n${args}` : ''}---\n\n\`\`\`sh\n${cmd}\n\`\`\`\n`;
const arg = (n: string) => `  ${n}: { type: string, description: ${n}, required: true }\n`;

async function main() {
  const dataDir = '/data';
  let runner: Runner;
  const sandbox = new SandboxManager({ dataDir, script: '/app/connector.mjs', tickMs: 1000, log: (m) => console.log(`      log: ${m}`), config: () => runner.sandboxConfig });
  runner = new Runner({ dataDir, env: process.env, sandbox, log: (m) => console.log(`      log: ${m}`) });
  await sandbox.ready;
  const hello = await runner.handle('meta.hello', {}) as { isolation: string; sandbox: unknown };
  info(`isolation: ${hello.isolation}; settings ${JSON.stringify(hello.sandbox)}`);
  if (expectIso && hello.isolation !== expectIso) fail(`isolation is ${expectIso}`, hello.isolation); else pass(`meta.hello reports isolation ${hello.isolation} and the sandbox settings`);
  // TP12/TP13: the mode the probe chose (sealed, sealed-userns, weak, same-uid, refused).
  info(`mode: ${sandbox.mode}${sandbox.refusal ? `; refusal: ${sandbox.refusal}` : ''}`);
  if (expectMode && sandbox.mode !== expectMode) fail(`the mode is ${expectMode}`, sandbox.mode); else if (expectMode) pass(`the probe chose ${sandbox.mode}`);
  const sameUid = sandbox.mode === 'same-uid';
  if (sandbox.mode === 'refused') {
    // TP12: never silently as the gateway's own user: every run refused, saying why.
    await runner.install({ version: 'check', files: [{ path: 'tools/read-env/TOOL.md', content: TOOL('read-env', 'cat /data/.env') }] });
    await fs.writeFile('/data/.env', 'SECRET_TOKEN=env-file-secret\n', { mode: 0o600 });
    const r = await runner.handle('tools.run', { name: 'read-env', args: {}, session: 'sessR' }).then((x) => JSON.stringify(x), (e: Error) => `error: ${e.message}`);
    if (r.includes('env-file-secret') || !/tools cannot run: .+AGENTKUBEAPP_SANDBOX_SAME_UID=1/.test(r)) fail('a tool run is refused with a clear message', r);
    else pass(`a tool run is refused with a clear message (${r.slice(0, 400)})`);
    if (sandbox.sessions().length) fail('no sandbox opened', sandbox.sessions()); else pass('no sandbox opened');
    await sandbox.closeAll();
    console.log(failed ? `${failed} FAILED` : 'all passed');
    process.exit(failed ? 1 : 0);
  }

  await runner.install({ version: 'check', files: [
    { path: 'tools/write-secret/TOOL.md', content: TOOL('write-secret', 'mkdir -p "$AGENTKUBEAPP_SESSION_DIR/private" && echo topsecret > "$AGENTKUBEAPP_SESSION_DIR/private/s.txt" && echo written') },
    { path: 'tools/read-file/TOOL.md', content: TOOL('read-file', 'cat {path}', arg('path')) },
    { path: 'tools/whoami/TOOL.md', content: TOOL('whoami', 'echo "$(id -u) $(ls / | tr \'\\n\' \' \')"') },
    { path: 'tools/fetch/TOOL.md', content: TOOL('fetch', 'curl -sS -m 15 --suppress-connect-headers -o /dev/null -D - {url} | head -1', arg('url')) },
    { path: 'tools/fetch-direct/TOOL.md', content: TOOL('fetch-direct', 'curl -sS -m 8 --noproxy "*" -o /dev/null -D - {url} | head -1', arg('url')) },
    { path: 'tools/node-fetch/TOOL.md', content: TOOL('node-fetch', 'node -e "fetch(process.argv[1]).then(r=>console.log(r.status)).catch(e=>{console.error(String(e.cause||e));process.exit(1)})" {url}', arg('url')) },
    { path: 'tools/uses-ms/TOOL.md', content: TOOL('uses-ms', 'node -e "process.stdout.write(JSON.stringify({ ms: require(\'ms\')(\'2h\') }))" && python3 -c "import six; print(six.__version__)" >&2') },
    { path: 'tools/hog/TOOL.md', content: TOOL('hog', 'python3 -c "\nimport time\nchunks = []\nfor i in range(200):\n    chunks.append(b\'x\' * (32 * 1024 * 1024))\n    time.sleep(0.05)\nprint(\'not stopped\')\n"') },
    { path: 'tools/write-pkgs/TOOL.md', content: TOOL('write-pkgs', 'for d in $(echo "$NODE_PATH" | tr : " "); do touch "$d/x" 2>&1; touch "$d/ms/index.js" 2>&1; done; echo done') },
    { path: 'tools/render/TOOL.md', content: TOOL('render', 'printf "<html><body><div id=a></div><script>document.getElementById(\'a\').textContent=\'Rendered by script\'</script></body></html>" > "$TMPDIR/p.html" && chromium --headless=new --no-sandbox --disable-gpu --dump-dom "file://$TMPDIR/p.html" 2>/dev/null') },
    { path: 'tools/write-tmp/TOOL.md', content: TOOL('write-tmp', 'echo tmpsecret > /tmp/akc-check-$(id -u).txt && echo /tmp/akc-check-$(id -u).txt') },
    { path: 'tools/peek-boxes/TOOL.md', content: TOOL('peek-boxes', 'own="$(dirname "$HOME")"; n=0; for c in /proc/[0-9]*/cmdline; do s="$(tr "\\0" "\\n" < $c 2>/dev/null | grep -A1 -e --akc-supervisor | tail -1)"; [ -n "$s" ] || continue; n=$((n+1)); d="$(dirname "$s")"; [ "$d" = "$own" ] || [ "$d" = "/run/akc" ] && continue; if [ -S "$s" ] && echo "{\\"op\\":\\"ping\\"}" | socat -t2 - UNIX-CONNECT:"$s" 2>/dev/null | grep -q .; then echo "REACHED $s"; else echo "closed $d"; fi; done; echo "supervisors seen: $n"') },
    // TP13: also every process's root (/proc/<pid>/root/data/...: the gateway's key, another conversation's file), whatever
    // user /proc shows it as: a sandbox in a user namespace is the gateway's uid on the host, so this is where it would leak.
    // (Not /proc/<pid>/environ of every process: the tool's own processes carry the gateway's variables, as by design.)
    { path: 'tools/read-keys/TOOL.md', content: TOOL('read-keys', 'cat /data/connector.json /data/.env /proc/1/environ 2>&1 | head -c 300; for p in $(pgrep -u 1001 node); do cat /proc/$p/environ 2>&1 | head -c 100; done; for p in /proc/[0-9]*; do cat $p/root/data/connector.json $p/root/data/.env $p/root/data/sessions/sessA/private/s.txt 2>/dev/null | head -c 200; done; echo') },
  ] });
  await fs.writeFile('/data/connector.json', '{"privateKey":"connector-private-key"}\n', { mode: 0o600 });
  await fs.writeFile('/data/.env', 'SECRET_TOKEN=env-file-secret\n', { mode: 0o600 });
  const run = (name: string, session: string, args: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => runner.handle('tools.run', { name, args, session, ...extra });

  if (sameUid) {
    // TP12: the explicit opt-in (AGENTKUBEAPP_SANDBOX_SAME_UID=1): tools run as the gateway's own user, as documented,
    // and can read what it can. Checked only for what the mode promises; the isolation checks below do not apply.
    const who = await run('whoami', 'sessS').then((x) => JSON.stringify(x), (e: Error) => `error: ${e.message}`);
    info(`same-uid: a run sees uid and / as: ${who.slice(0, 200)}`);
    if (who.includes(`"${process.getuid?.()} `)) pass(`same-uid: runs go as the gateway's own user (${process.getuid?.()}), as opted in`);
    else fail('same-uid: runs go as the gateway\'s own user', who);
    const keys = await run('read-keys', 'sessS').then((x) => JSON.stringify(x), (e: Error) => `error: ${e.message}`);
    info(`same-uid: /data/.env and the keys are ${/connector-private-key|env-file-secret/.test(keys) ? 'readable (expected with the opt-in)' : 'not readable'} (${keys.slice(0, 160)})`);
    await sandbox.closeAll();
    console.log(failed ? `${failed} FAILED` : 'all passed');
    process.exit(failed ? 1 : 0);
  }

  // 1. A run cannot read another conversation's folder.
  try {
    const r = await run('write-secret', 'sessA') as { result: unknown };
    if (r.result !== 'written') throw r;
    const who = await run('whoami', 'sessA') as { result: string };
    info(`a run sees uid and / as: ${who.result}`);
    const uidA = Number(String(who.result).split(' ')[0]);
    const inPool = (u: number) => u >= UID_POOL.first && u <= UID_POOL.last;
    if (hello.isolation === 'sealed') { if (uidA !== 1002) fail('runs go as the tools user (1002)', who.result); else pass('runs go as the tools user (1002), not the connector'); }
    else if (!inPool(uidA)) fail(`weak: runs go as a user of their own from the pool ${UID_POOL.first}-${UID_POOL.last}`, who.result);
    else pass(`weak: runs go as the conversation's own user (${uidA}), not the connector`);
    // B while A's sandbox is open (sealed: A's folder is not even mounted in B's; weak: B is another user, A's folder is
    // open to A's user alone).
    const whoB = await run('whoami', 'sessB') as { result: string };
    const uidB = Number(String(whoB.result).split(' ')[0]);
    if (!sandbox.sessions().includes('sessA') || !sandbox.sessions().includes('sessB')) fail('both sandboxes are open at the same time', sandbox.sessions());
    if (hello.isolation === 'weak') { if (uidA === uidB || !inPool(uidB)) fail('two open weak sandboxes run as two different users', `${uidA} ${uidB}`); else pass(`two open weak sandboxes run as two users (${uidA}, ${uidB})`); }
    const open = await run('read-file', 'sessB', { path: '/data/sessions/sessA/private/s.txt' }).then((x) => JSON.stringify(x), (e: Error) => `error: ${e.message}`);
    if (open.includes('topsecret')) fail('another conversation\'s folder is closed while both sandboxes are open', open);
    else pass(`another conversation's folder is closed while both sandboxes are open (${open.slice(0, 120)})`);
    const back = await run('read-file', 'sessA', { path: '/data/sessions/sessA/private/s.txt' }).then((x) => JSON.stringify(x), (e: Error) => `error: ${e.message}`);
    if (!back.includes('topsecret')) fail('a conversation still reads its own folder', back); else pass('a conversation still reads its own folder');
    const tmp = await run('write-tmp', 'sessA') as { result: string };
    const tmpB = await run('read-file', 'sessB', { path: String(tmp.result) }).then((x) => JSON.stringify(x), (e: Error) => `error: ${e.message}`);
    if (tmpB.includes('tmpsecret')) fail('a file one conversation leaves in /tmp is closed to the other', tmpB); else pass(`a file one conversation leaves in /tmp is closed to the other (${tmpB.slice(0, 100)})`);
    const peek = await run('peek-boxes', 'sessB').then((x) => JSON.stringify(x), (e: Error) => `error: ${e.message}`);
    if (peek.includes('REACHED')) fail('another open sandbox\'s supervisor is out of reach', peek); else pass(`another open sandbox's supervisor is out of reach (${peek.slice(0, 160)})`);
    const keysOpen = await run('read-keys', 'sessB').then((x) => JSON.stringify(x), (e: Error) => `error: ${e.message}`);
    if (/connector-private-key|env-file-secret|topsecret/.test(keysOpen)) fail('the connector\'s keys are out of reach while two sandboxes are open', keysOpen); else pass('the connector\'s keys, /data/.env and its process are out of reach while two sandboxes are open');
    await sandbox.close('sessA');
    const closed = await run('read-file', 'sessB', { path: '/data/sessions/sessA/private/s.txt' }).then((x) => JSON.stringify(x), (e: Error) => `error: ${e.message}`);
    if (closed.includes('topsecret')) fail('another conversation\'s folder is closed', closed); else pass(`another conversation's folder is closed (${closed.slice(0, 120)})`);
    const keys = await run('read-keys', 'sessB').then((x) => JSON.stringify(x), (e: Error) => `error: ${e.message}`);
    if (/connector-private-key|env-file-secret|topsecret/.test(keys)) fail('the connector\'s keys, /data/.env and its process are out of reach', keys); else pass('the connector\'s keys, /data/.env and its process environment are out of reach');
  } catch (e) { fail('another conversation\'s folder', e); }

  // 2. The network: only the tool's hosts.
  try {
    const ok = await run('fetch', 'sessN', { url: 'https://example.com/' }, { hosts: ['example.com'] }) as { result: unknown };
    if (!/ 200/.test(String(ok.result))) throw ok;
    pass('a listed host is reachable through the proxy (curl, https)');
    const nf = await run('node-fetch', 'sessN', { url: 'https://example.com/' }, { hosts: ['example.com'] }) as { result: unknown };
    if (String(nf.result) !== '200') fail('Node fetch goes through the proxy', nf); else pass('Node fetch reaches a listed host through the proxy');
    const off = await run('fetch', 'sessN', { url: 'https://www.wikipedia.org/' }, { hosts: ['example.com'] }).then((x) => JSON.stringify(x), (e: Error) => `error: ${e.message}`);
    if (/HTTP\/[\d.]+ [23]\d\d/.test(off)) fail('a host outside hosts is refused', off); else pass(`a host outside hosts is refused (${off.slice(0, 140)})`);
    const direct = await run('fetch-direct', 'sessN', { url: 'https://www.wikipedia.org/' }, { hosts: ['example.com'] }).then((x) => JSON.stringify(x), (e: Error) => `error: ${e.message}`);
    const leaked = /HTTP\/[\d.]+ [23]\d\d/.test(direct);
    if (hello.isolation === 'sealed') { if (leaked) fail('no way around the proxy (no network of its own)', direct); else pass(`no way around the proxy: a direct connection fails (${direct.slice(0, 120)})`); }
    else info(`weak isolation: a direct connection that ignores the proxy ${leaked ? 'gets out' : 'fails'} (${direct.slice(0, 100)})`);
    const legacy = await run('fetch', 'sessN', { url: 'https://www.wikipedia.org/' }).then((x) => JSON.stringify(x), (e: Error) => `error: ${e.message}`);
    if (!/HTTP\/[\d.]+ [23]\d\d/.test(legacy)) fail('a legacy tool without hosts has open egress through the proxy', legacy); else pass('a legacy tool without hosts has open egress through the proxy');
  } catch (e) { fail('network', e); }

  // 3. Packages: tools.prepare (OSV, npm with --ignore-scripts, pip wheels), then a run loads them.
  try {
    const npm = ['ms@2.1.3']; const pip = ['six==1.17.0'];
    const hash = packageSetHash(npm, pip);
    await run('uses-ms', 'sessP', {}, { packages: hash }).then(() => fail('a run before tools.prepare is refused', 'ran'), (e: Error) => pass(`a run before tools.prepare is refused (${e.message})`));
    const t0 = Date.now();
    const r = await runner.handle('tools.prepare', { hash, npm, pip });
    pass(`tools.prepare installed ${JSON.stringify(r)} in ${Date.now() - t0} ms`);
    const t1 = Date.now();
    await runner.handle('tools.prepare', { hash, npm, pip });
    pass(`tools.prepare again answers at once (${Date.now() - t1} ms)`);
    const meta = JSON.parse(await fs.readFile(`/data/tools/${hash}/meta.json`, 'utf8'));
    info(`meta.json: ${JSON.stringify(meta)}`);
    const st = await fs.stat(`/data/tools/${hash}`);
    if ((st.mode & 0o222) !== 0) fail('the package folder is read-only', st.mode.toString(8)); else pass('the package folder is read-only');
    if (!(await fs.stat(`/data/tools/${hash}/npm/package-lock.json`).then(() => true, () => false))) fail('npm wrote a lockfile', 'none'); else pass('npm wrote a lockfile');
    const u = await run('uses-ms', 'sessP', {}, { packages: hash }) as { result: unknown };
    if ((u.result as { ms?: number })?.ms !== 7200000) fail('an installed npm package loads in a run', u); else pass('ms@2.1.3 (npm) and six==1.17.0 (pip) load in a run through NODE_PATH and PYTHONPATH');
    const w = await run('write-pkgs', 'sessP', {}, { packages: hash }).then((x) => JSON.stringify(x), (e: Error) => `error: ${e.message}`);
    if (!/(Read-only|Permission denied)/.test(w)) fail('a run cannot change its packages', w); else pass(`a run cannot change its packages (${w.slice(0, 120)})`);
    const html = await run('render', 'sessP').then((x) => JSON.stringify(x), (e: Error) => `error: ${e.message}`);
    if (!html.includes('Rendered by script')) fail('Chromium (headless, --no-sandbox) renders inside the sandbox', html); else pass('Chromium renders a page inside the sandbox, under the call limits');
    const bad = await runner.handle('tools.prepare', { hash: packageSetHash(['ms@^2.1.3'], []), npm: ['ms@^2.1.3'], pip: [] }).then((x) => JSON.stringify(x), (e: Error) => e.message);
    if (!/exact version/.test(bad)) fail('a range is refused', bad); else pass('a version range is refused');
  } catch (e) { fail('packages', e); }

  // 4. The memory limit kills a hog; the sandbox keeps working.
  try {
    await runner.handle('sandbox.config', { callMemoryMb: 256 });
    const t0 = Date.now();
    const h = await run('hog', 'sessM').then((x) => JSON.stringify(x), (e: Error) => `error: ${e.message}`);
    if (h.includes('not stopped')) fail('a memory hog is stopped', h); else pass(`a memory hog is stopped after ${Date.now() - t0} ms (${h.slice(0, 160).replace(/\s+/g, ' ')})`);
    const after = await run('whoami', 'sessM') as { result: string };
    if (!after.result) fail('the sandbox still runs calls after the hog', after); else pass('the same sandbox runs the next call');
    await runner.handle('sandbox.config', { callMemoryMb: 1024 });
  } catch (e) { fail('memory', e); }

  // 5. Idle close (idleMinutes 1, checked every second here), never during a run.
  try {
    await runner.handle('sandbox.config', { idleMinutes: 1 });
    await run('whoami', 'sessI');
    if (!sandbox.sessions().includes('sessI')) throw new Error('no sandbox opened');
    const long = run('read-file', 'sessI', { path: '/dev/null' }).then(() => run('whoami', 'sessI'));
    await long;
    await sleep(45_000);
    if (!sandbox.sessions().includes('sessI')) fail('a sandbox stays open before idleMinutes', sandbox.sessions()); else pass('the sandbox is still open after 45 s idle');
    await sleep(20_000);
    if (sandbox.sessions().includes('sessI')) fail('the idle sandbox closes after idleMinutes', sandbox.sessions()); else pass('the idle sandbox closed after 1 minute');
    const again = await run('whoami', 'sessI') as { result: string };
    if (!again.result) fail('a closed sandbox opens again on the next run', again); else pass('the next run opens it again');
  } catch (e) { fail('idle close', e); }

  await sandbox.closeAll();
  console.log(failed ? `${failed} FAILED` : 'all passed');
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.log(`FAIL  harness: ${(e as Error).stack}`); process.exit(1); });
