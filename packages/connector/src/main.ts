// The AgentKubeApp gateway's entry point (agentkubeapp/gateway). It pairs once with the code from the console, then
// customers call this the gateway (image agentkubeapp/gateway, container agentkubeapp-gateway); "connector" is its internal name only.
// long-polls AgentKubeApp for work forever, backing off while AgentKubeApp cannot be reached. It never runs as root, listens on
// no port (except the app preview router on 8800, only when AGENTKUBEAPP_PREVIEW_LOCAL is set), and writes only to its data folder. AgentKubeApp's internal notes, section A.
import { existsSync, realpathSync } from 'node:fs';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { newKeyPair, sha256, stableJson, WIRE_VERSION, type WorkItem } from './wire.js';
import { AgentKubeClient, HttpError, checkBaseUrl, pair } from './client.js';
import { Runner } from './runner.js';
import { FILES } from './files.js';
import { chromiumRenderer, findChromium } from './web.js';
import { detectCapabilities } from './capabilities.js';
import { dropPending, ensureDir, isPaired, loadIdentity, loadState, saveIdentity, saveState, type Paired } from './store.js';
import { VERSION } from './version.js';
import { SandboxManager } from './sandbox.js';
import { runSupervisor } from './supervisor.js';
import { PACKAGES } from './packages.js';
import { ScheduleClock } from './schedules.js';
import { adoptOldSettingNames, APP_PREVIEW_ENV, GATEWAY_CONTAINER_ENV, gatewayContainerOf } from '@agentkubeapp/spec';
import { AppPreviews } from './app-preview.js';

export const DEFAULT_URL = 'https://agentkube.app';
export const DEFAULT_DATA = '/data';
export const BACKOFF = { firstMs: 1_000, maxMs: 60_000 } as const;

export interface MainOptions {
  env?: Record<string, string | undefined>;
  getuid?: () => number | undefined;
  fetchImpl?: typeof fetch;
  /** Stops the loop (SIGTERM). */
  signal?: AbortSignal;
  /** Test hook: how the loop waits between failed attempts. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  log?: (m: string) => void;
  /** Test hook: tool runs (http) use this fetch. */
  toolFetch?: typeof fetch;
  /** Item 6a: the conversation sandbox. Default: on Linux with prlimit (the image), unless AGENTKUBEAPP_SANDBOX=off. */
  sandbox?: boolean;
}

/** Whether command tools run in the conversation sandbox here (item 6a). */
export function sandboxWanted(env: Record<string, string | undefined>, platform = process.platform, has = existsSync): boolean {
  if ((env.AGENTKUBEAPP_SANDBOX ?? '').trim().toLowerCase() === 'off') return false;
  return platform === 'linux' && (has('/usr/bin/prlimit') || has('/bin/prlimit'));
}

/** The wait after `failures` failed attempts in a row: doubling from 1 s up to a minute, with a little jitter. */
export function backoffMs(failures: number, random: () => number = Math.random): number {
  const base = Math.min(BACKOFF.maxMs, BACKOFF.firstMs * 2 ** Math.max(0, failures - 1));
  return Math.round(base * (0.8 + 0.4 * random()));
}

const defaultSleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve) => {
  if (signal?.aborted) return resolve();
  const t = setTimeout(done, ms);
  function done() { clearTimeout(t); signal?.removeEventListener('abort', done); resolve(); }
  signal?.addEventListener('abort', done, { once: true });
});

const stamp = (m: string) => `${new Date().toISOString()} ${m}`;

/** AGENTKUBEAPP_FILES_KEEP_DAYS: days a session folder may stay untouched before the sweep removes it; unset, 0 or not a
 *  positive number means off (kept until the conversation is deleted). */
export function filesKeepDays(env: Record<string, string | undefined>): number {
  const n = Number((env.AGENTKUBEAPP_FILES_KEEP_DAYS ?? '').trim());
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Runs until `signal` aborts. Returns the process exit code. */
export async function main(o: MainOptions = {}): Promise<number> {
  const env = o.env ?? process.env;
  // AGENTKUBE_* settings still work. The images set AGENTKUBEAPP_DATA, FLAVOUR and CHROMIUM themselves, so an
  // operator's old name for those wins over the image's default.
  for (const k of ['DATA', 'FLAVOUR', 'CHROMIUM']) if ((env[`AGENTKUBE_${k}`] ?? '').trim()) env[`AGENTKUBEAPP_${k}`] = env[`AGENTKUBE_${k}`];
  adoptOldSettingNames(env);
  const log = o.log ?? ((m: string) => console.log(stamp(m)));
  const sleep = o.sleep ?? defaultSleep;
  const signal = o.signal;

  if ((o.getuid ? o.getuid() : process.getuid?.()) === 0) {
    log('refusing to run as root: run the gateway as an unprivileged user (the image runs as user 1001)');
    return 1;
  }
  let url: string;
  try { url = checkBaseUrl((env.AGENTKUBEAPP_URL ?? '').trim() || DEFAULT_URL).toString(); } catch (e) { log((e as Error).message); return 1; }
  const dataDir = (env.AGENTKUBEAPP_DATA ?? '').trim() || DEFAULT_DATA;
  try { await ensureDir(dataDir); } catch (e) { log(`cannot use the data folder ${dataDir}: ${(e as Error).message}`); return 1; }

  // ---- pairing: once, or again when a new code is given ----
  const code = (env.AGENTKUBEAPP_PAIR ?? '').trim();
  let identity = await loadIdentity(dataDir);
  if (!isPaired(identity) || (code && identity.codeHash !== sha256(code))) {
    if (!code) { log('not paired yet: start the gateway with AGENTKUBEAPP_PAIR set to the code shown in AgentKubeApp (Settings, Execution & Gateway, Pair a gateway)'); return 1; }
    // A fresh key for each new pairing, kept on disk (pending) first, so a crash mid-pairing never loses it.
    const pending = await loadIdentity(dataDir, true);
    const keys = pending && pending.codeHash === sha256(code) ? pending : { ...newKeyPair(), codeHash: sha256(code) };
    await saveIdentity(dataDir, keys, true);
    // the container's real name, volume and port, when what started it passed them (the installer): the server's own guess
    // comes from the code and can be another gateway's
    const container = gatewayContainerOf({ name: env[GATEWAY_CONTAINER_ENV.name], volume: env[GATEWAY_CONTAINER_ENV.volume], port: Number(env[GATEWAY_CONTAINER_ENV.port]) });
    let failures = 0;
    for (;;) {
      if (signal?.aborted) return 0;
      try {
        const r = await pair({ url, request: { code, publicKey: keys.publicKey, version: VERSION, label: os.hostname(), ...(container ? { container } : {}) }, fetchImpl: o.fetchImpl, signal });
        identity = { publicKey: keys.publicKey, privateKey: keys.privateKey, codeHash: keys.codeHash, connectorId: r.connectorId, org: r.org, serverKey: r.serverKey };
        await saveIdentity(dataDir, identity);
        await dropPending(dataDir);
        log(`paired: gateway ${r.connectorId}`);
        break;
      } catch (e) {
        if (signal?.aborted) return 0;
        if (e instanceof HttpError && e.status >= 400 && e.status < 500 && e.status !== 429) {
          await dropPending(dataDir);
          if (isPaired(identity)) { log(`the new pairing code was refused (${e.message}); keeping this gateway's existing pairing`); break; }
          log(`pairing refused (${e.message}): the code may be used or expired; make a new one in AgentKubeApp and start the gateway with it`);
          return 1;
        }
        const wait = backoffMs(++failures);
        log(`cannot reach AgentKubeApp to pair (${(e as Error).message}); trying again in ${Math.round(wait / 1000)} s`);
        await sleep(wait, signal);
      }
    }
  }
  const me = identity as Paired;

  // ---- tools ----
  const capabilities = detectCapabilities();
  // Item 6a: each conversation's command tools run in its own sandbox (sandbox.ts), with the settings from sandbox.config.
  let runnerRef: Runner | null = null;
  const sandbox = (o.sandbox ?? sandboxWanted(env))
    ? new SandboxManager({ dataDir, log, config: () => runnerRef!.sandboxConfig, sameUid: env.AGENTKUBEAPP_SANDBOX_SAME_UID === '1', ...(env.AGENTKUBEAPP_SANDBOX_TICK_MS ? { tickMs: Math.max(200, Number(env.AGENTKUBEAPP_SANDBOX_TICK_MS) || 30_000) } : {}) })
    : null;
  // Scheduled runs: the clock fires over this connector's own signed connection (POST PATHS.events).
  let clientRef: AgentKubeClient | null = null;
  const schedules = new ScheduleClock({ dataDir, log, send: async (f) => { if (!clientRef) throw new Error('not connected yet'); await clientRef.events({ events: [{ type: 'schedule.fire', ...f }] }, signal); } });
  // App preview: the one local router on port 8800, only when AGENTKUBEAPP_PREVIEW_LOCAL says where a browser reaches it.
  const previewUrl = (env[APP_PREVIEW_ENV] ?? '').trim();
  let appPreviews: AppPreviews | null = null;
  if (previewUrl && sandbox) {
    try {
      const router = new AppPreviews({ org: me.org, url: previewUrl, log });
      await router.listen();
      appPreviews = router;
      log(`app previews: ${previewUrl}/${me.org}/<agent>/<id>/`);
    } catch (e) { log(`app previews: off (${(e as Error).message})`); }
  } else if (previewUrl) log('app previews: off (they need the conversation sandbox)');
  const runner = new Runner({ dataDir, env, fetchImpl: o.toolFetch, log, render: chromiumRenderer(findChromium()), capabilities, sandbox, schedules, appPreviews, identity: { org: me.org, connectorId: me.connectorId } });
  runnerRef = runner;
  if (!sandbox) log('sandbox: off (command tools run as the gateway\'s own user)');
  log(`image: ${capabilities.flavour}; can run: ${capabilities.commands.join(', ') || 'node'}`);
  await runner.load();
  // Retention (item 5): files are kept until the conversation is deleted, unless AGENTKUBEAPP_FILES_KEEP_DAYS is above 0 (the
  // hosted Free gateway sets 7); then session folders untouched that long go, checked now and every hour.
  const keepDays = filesKeepDays(env);
  let sweeper: ReturnType<typeof setInterval> | undefined;
  if (keepDays > 0) {
    const sweep = () => void runner.sessions.sweep(keepDays).catch((e) => log(`could not clean up session folders: ${(e as Error).message}`));
    sweep();
    sweeper = setInterval(sweep, FILES.sweepEveryMs);
    sweeper.unref?.();
    log(`conversation files untouched for ${keepDays} day${keepDays === 1 ? '' : 's'} are removed`);
  }
  // Item 6a: tool package folders unused for 30 days go, checked now and every day.
  const pkgSweep = () => void runner.packages.sweep(sandbox?.hashesInUse()).catch((e) => log(`could not clean up tool packages: ${(e as Error).message}`));
  pkgSweep();
  const pkgSweeper = setInterval(pkgSweep, PACKAGES.dayMs);
  pkgSweeper.unref?.();
  // 2-3a: every installed package is re-checked against OSV daily; new advisories show on the Installed list.
  const stopRecheck = runner.installed.start();
  let toolsVersion = (await loadState(dataDir)).toolsVersion;
  const client = new AgentKubeClient({ url, identity: me, fetchImpl: o.fetchImpl, log });
  clientRef = client;
  schedules.start();

  // ---- work ----
  const inFlight = new Set<Promise<void>>();
  const work = (w: WorkItem) => {
    const p = (async () => {
      let answer;
      try { answer = { id: w.id, result: await runner.handle(w.op, w.args) }; } catch (e) { answer = { id: w.id, error: (e as Error).message || 'failed' }; }
      try { await client.answer(answer); } catch (e) { log(`could not send the answer to ${w.id}: ${(e as Error).message}`); }
    })();
    inFlight.add(p); void p.finally(() => inFlight.delete(p));
  };

  let lastSent = '';
  let failures = 0;
  let connected = false;
  let refused: string | null = null;
  while (!signal?.aborted) {
    try {
      const tools = runner.summary(); const key = stableJson(tools);
      const r = await client.poll({ version: VERSION, wire: WIRE_VERSION, toolsVersion, schedulesVersion: schedules.version, ...(key !== lastSent ? { tools, capabilities } : {}) }, signal);
      lastSent = key;
      if (!connected || failures) log(`connected to AgentKubeApp (${runner.list().length} tools${runner.demo ? ', demo on' : ''})`);
      connected = true; failures = 0;
      if (r.demo !== runner.demo) await runner.setDemo(r.demo);
      if (r.toolsVersion !== toolsVersion && r.toolsVersion !== refused) {
        try {
          const bundle = await client.tools(signal);
          await runner.install(bundle);
          toolsVersion = typeof bundle.version === 'string' ? bundle.version : r.toolsVersion;
          await saveState(dataDir, { toolsVersion });
          log(`tools updated: ${runner.list().map((t) => t.name).join(', ') || 'none'}`);
        } catch (e) {
          // A bundle that breaks the rules is not loaded, and not fetched again until AgentKubeApp has a different one.
          refused = r.toolsVersion;
          log(`${(e as Error).message}; keeping the tools already loaded`);
        }
      }
      for (const w of client.accept(r.work)) work(w);
    } catch (e) {
      if (signal?.aborted) break;
      const wait = backoffMs(++failures);
      const why = e instanceof HttpError && (e.status === 401 || e.status === 403)
        ? `AgentKubeApp refused this gateway (${e.message}); if it was disconnected in the console, make a new code and start the connector with it`
        : `cannot reach AgentKubeApp (${(e as Error).message})`;
      log(`${why}; trying again in ${Math.round(wait / 1000)} s`);
      await sleep(wait, signal);
    }
  }
  if (sweeper) clearInterval(sweeper);
  clearInterval(pkgSweeper);
  stopRecheck();
  schedules.stop();
  // SIGTERM: let answers already running finish, briefly.
  await Promise.race([Promise.allSettled([...inFlight]), new Promise((r) => setTimeout(r, 5_000).unref())]);
  await appPreviews?.stop().catch(() => undefined);
  await sandbox?.closeAll().catch(() => undefined);
  log('stopped');
  return 0;
}

function isEntry(): boolean {
  try { return !!process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href; } catch { return false; }
}
if (isEntry() && process.argv[2] === '--akc-supervisor' && process.argv[3]) {
  // Item 6a: this script started again inside a conversation's sandbox as its supervisor.
  runSupervisor(process.argv[3]).catch((e) => { console.error(`sandbox supervisor failed: ${(e as Error).message}`); process.exit(1); });
} else if (isEntry()) {
  const ac = new AbortController();
  for (const s of ['SIGTERM', 'SIGINT'] as const) process.on(s, () => ac.abort());
  main({ signal: ac.signal }).then((code) => process.exit(code), (e) => { console.error(stamp(`connector failed: ${(e as Error).message}`)); process.exit(1); });
}
