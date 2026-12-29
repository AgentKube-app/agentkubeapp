// Tool packages (item 6a, tools.prepare): a command tool's npm and pip libraries, exact versions only, installed once per
// package set into <data>/tools/<hash>/ (npm/ and pip/), checked against OSV before (and, for everything the install pulled
// in, after) the install, without install scripts (npm --ignore-scripts; pip wheels only), then made read-only. Runs see
// the folder read-only (/pkgs/<hash> in the sandbox) through NODE_PATH and PYTHONPATH. Folders unused for 30 days go.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { NPM_EXACT, PACKAGE_HASH, PIP_EXACT, packageSetHash, type PrepareArgs, type PrepareResult } from './wire.js';
import type { Ecosystem } from '@agentkubeapp/spec';
import { allowList, type Allow } from './proxy.js';
import { FRONT, FRONT_HOST, newFrontRun, type FrontRun } from './registry-gate.js';

export const PACKAGES = {
  maxPerKind: 50,
  /** Package folders unused this long are removed. */
  unusedDays: 30,
  dayMs: 24 * 60 * 60_000,
  osvBatch: 'https://api.osv.dev/v1/querybatch',
  osvVuln: 'https://api.osv.dev/v1/vulns/',
  npmRegistry: 'https://registry.npmjs.org/',
  pipIndex: 'https://pypi.org/simple',
  /** 2-3a (P2): nuget.org, the third verified source (the automatic dependency installer's .csproj restores). */
  nugetSource: 'https://api.nuget.org/v3/index.json',
  /** The installer's npm: not on any PATH (the standard image keeps no npm for tools). */
  installerNpm: '/opt/installer/bin/npm',
  pip: '/opt/venv/bin/python3',
  installMs: 170_000,
} as const;

export const isPackageHash = (h: unknown): h is string => typeof h === 'string' && PACKAGE_HASH.test(h);

/** A checked, de-duplicated package set whose hash matches. */
export function checkPrepare(a: unknown): PrepareArgs {
  const o = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>;
  if (!isPackageHash(o.hash)) throw new Error('hash must be the package set\'s sha256 (64 hex characters)');
  const list = (v: unknown, kind: 'npm' | 'pip', re: RegExp, example: string): string[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.length > PACKAGES.maxPerKind) throw new Error(`${kind} must be a list of at most ${PACKAGES.maxPerKind} packages`);
    for (const x of v) if (typeof x !== 'string' || x.length > 214 || !re.test(x)) throw new Error(`${kind} package "${String(x).slice(0, 80)}" needs an exact version, for example ${example}`);
    return [...new Set(v as string[])];
  };
  const npm = list(o.npm, 'npm', NPM_EXACT, 'cheerio@1.0.0');
  const pip = list(o.pip, 'pip', PIP_EXACT, 'beautifulsoup4==4.13.4');
  if (!npm.length && !pip.length) throw new Error('no packages to install');
  if (packageSetHash(npm, pip) !== o.hash) throw new Error('hash does not match the package lists');
  return { hash: o.hash, npm, pip };
}

/** npm "name@1.2.3" / pip "name==1.2.3" / NuGet "nuget:Name@1.2.3" (2-3a) → OSV's package query. */
export function osvQuery(spec: string): { package: { name: string; ecosystem: 'npm' | 'PyPI' | 'NuGet' }; version: string } {
  if (spec.startsWith('nuget:')) { const s = spec.slice(6); const at = s.lastIndexOf('@'); return { package: { name: s.slice(0, at), ecosystem: 'NuGet' }, version: s.slice(at + 1) }; }
  const pip = /^(.+)==(.+)$/.exec(spec);
  if (pip) return { package: { name: pip[1].toLowerCase().replace(/[-_.]+/g, '-'), ecosystem: 'PyPI' }, version: pip[2] };
  const at = spec.lastIndexOf('@');
  return { package: { name: spec.slice(0, at), ecosystem: 'npm' }, version: spec.slice(at + 1) };
}

// ---- OSV: malware and CRITICAL / HIGH advisories refuse ------------------------------------------------------------

interface OsvVuln {
  id: string;
  summary?: string;
  details?: string;
  severity?: Array<{ type: string; score: string }>;
  database_specific?: { severity?: string };
  affected?: Array<{ ecosystem_specific?: { severity?: string }; database_specific?: { severity?: string }; package?: { name?: string; ecosystem?: string }; ranges?: Array<{ events?: Array<{ fixed?: string }> }> }>;
}

/** CVSS v3.x base score from its vector, or null. */
export function cvss3Score(vector: string): number | null {
  const m = Object.fromEntries(vector.split('/').slice(1).map((p) => p.split(':') as [string, string]));
  const W: Record<string, Record<string, number>> = { AV: { N: 0.85, A: 0.62, L: 0.55, P: 0.2 }, AC: { L: 0.77, H: 0.44 }, UI: { N: 0.85, R: 0.62 }, CIA: { H: 0.56, L: 0.22, N: 0 } };
  if (!/^CVSS:3/.test(vector) || !m.AV || !m.AC || !m.PR || !m.UI || !m.S || !m.C || !m.I || !m.A) return null;
  const changed = m.S === 'C';
  const pr = ({ N: 0.85, L: changed ? 0.68 : 0.62, H: changed ? 0.5 : 0.27 } as Record<string, number>)[m.PR];
  const [av, ac, ui, c, i, a] = [W.AV[m.AV], W.AC[m.AC], W.UI[m.UI], W.CIA[m.C], W.CIA[m.I], W.CIA[m.A]];
  if ([pr, av, ac, ui, c, i, a].some((x) => x === undefined)) return null;
  const iss = 1 - (1 - c) * (1 - i) * (1 - a);
  const impact = changed ? 7.52 * (iss - 0.029) - 3.25 * (iss - 0.02) ** 15 : 6.42 * iss;
  if (impact <= 0) return 0;
  const exploit = 8.22 * av * ac * pr * ui;
  const up = (x: number) => Math.ceil(Math.round(x * 100000) / 10000) / 10;
  return up(Math.min(changed ? 1.08 * (impact + exploit) : impact + exploit, 10));
}

/** Why an advisory refuses an install ('malware', 'critical', 'high'), or null. */
export function refusal(v: OsvVuln): 'malware' | 'critical' | 'high' | null {
  if (/^MAL-/.test(v.id)) return 'malware';
  const named = [v.database_specific?.severity, ...(v.affected ?? []).flatMap((a) => [a.ecosystem_specific?.severity, a.database_specific?.severity])]
    .filter((s): s is string => typeof s === 'string').map((s) => s.toUpperCase());
  if (named.includes('CRITICAL')) return 'critical';
  if (named.includes('HIGH')) return 'high';
  for (const s of v.severity ?? []) {
    const n = s.type.startsWith('CVSS_V3') ? cvss3Score(s.score) : null;
    if (n !== null && n >= 9) return 'critical';
    if (n !== null && n >= 7) return 'high';
  }
  return null;
}

/** 2-3a: an advisory's severity as the Installed list shows it (the daily re-check records every advisory, not only those
 *  that refuse an install). */
export function severityOf(v: OsvVuln): string {
  const r = refusal(v);
  if (r) return r;
  const named = [v.database_specific?.severity, ...(v.affected ?? []).flatMap((a) => [a.ecosystem_specific?.severity, a.database_specific?.severity])]
    .filter((s): s is string => typeof s === 'string').map((s) => s.toLowerCase());
  for (const s of ['moderate', 'medium', 'low']) if (named.includes(s)) return s === 'medium' ? 'moderate' : s;
  for (const s of v.severity ?? []) { const n = s.type.startsWith('CVSS_V3') ? cvss3Score(s.score) : null; if (n !== null) return n >= 4 ? 'moderate' : 'low'; }
  return 'unknown';
}

/** One advisory found for an installed package (the daily re-check, and the ones an install allowed: below HIGH). */
export interface Advisory { id: string; severity: string; package: string }

/** Every advisory OSV knows for these packages, with its severity. Throws when OSV is out of reach. */
export async function osvAdvisories(specs: string[], fetchImpl: typeof fetch = fetch): Promise<Advisory[]> {
  const found = new Map<string, Set<string>>();
  for (let i = 0; i < specs.length; i += 500) {
    const chunk = specs.slice(i, i + 500);
    const r = await fetchImpl(PACKAGES.osvBatch, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queries: chunk.map(osvQuery) }), signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`OSV answered ${r.status}`);
    const j = (await r.json()) as { results?: Array<{ vulns?: Array<{ id: string }> }> };
    (j.results ?? []).forEach((res, k) => { for (const v of res?.vulns ?? []) if (typeof v?.id === 'string') (found.get(v.id) ?? found.set(v.id, new Set()).get(v.id)!).add(chunk[k]); });
  }
  const out: Advisory[] = [];
  for (const [id, pkgs] of found) {
    let severity = /^MAL-/.test(id) ? 'malware' : 'unknown';
    if (severity !== 'malware') {
      const r = await fetchImpl(PACKAGES.osvVuln + encodeURIComponent(id), { signal: AbortSignal.timeout(30_000) });
      if (r.ok) severity = severityOf((await r.json()) as OsvVuln);
    }
    for (const p of pkgs) out.push({ id, severity, package: p });
  }
  return out.sort((a, b) => a.package.localeCompare(b.package) || a.id.localeCompare(b.id));
}

/** one CRITICAL / HIGH advisory that refused a package (what the conversation's card and the CLI show): the spec as
 *  the installer names it, the advisory id, its severity and OSV's one-line summary. */
export interface RefusedAdvisory { spec: string; id: string; severity: string; summary: string; /** the first version OSV says fixes it, when it says so */ fixed?: string }
/** The version that fixes an advisory for this package (OSV's affected ranges: the first `fixed` event above the version). */
export function fixedVersion(v: { affected?: Array<{ package?: { name?: string; ecosystem?: string }; ranges?: Array<{ events?: Array<{ fixed?: string }> }> }> }, spec: string): string | null {
  const q = osvQuery(spec);
  const norm = (n: string) => (q.package.ecosystem === 'PyPI' ? n.toLowerCase().replace(/[-_.]+/g, '-') : q.package.ecosystem === 'NuGet' ? n.toLowerCase() : n);
  for (const a of v.affected ?? []) {
    if (a.package?.name && norm(a.package.name) !== norm(q.package.name)) continue;
    const fixed = (a.ranges ?? []).flatMap((r) => (r.events ?? []).map((e) => e.fixed)).filter((f): f is string => typeof f === 'string' && !!f);
    if (fixed.length) return fixed.find((f) => cmpVersion(f, q.version) > 0) ?? null;
  }
  return null;
}
/** Dotted numeric versions compared part by part (enough to pick the fix above a version). */
function cmpVersion(a: string, b: string): number {
  const pa = a.split(/[.+-]/).map((x) => Number.parseInt(x, 10)); const pb = b.split(/[.+-]/).map((x) => Number.parseInt(x, 10));
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const x = pa[i] ?? 0; const y = pb[i] ?? 0; if (Number.isNaN(x) || Number.isNaN(y)) continue; if (x !== y) return x - y; }
  return 0;
}
/** the refusal osvCheckAllowed throws, with what refused: `malware` (never approvable) or the advisories. The message
 *  is the one it always had ("refused: x@1 (GHSA-…): malware or a critical or high advisory"). */
export class AdvisoryRefusal extends Error {
  constructor(message: string, readonly refused: RefusedAdvisory[], readonly malware: boolean) { super(message); }
}
/** OSV's one-line summary of an advisory (its summary, else the first line of its details), at most 200 characters. */
export function summaryOf(v: { summary?: string; details?: string }): string {
  const s = (typeof v.summary === 'string' && v.summary.trim() ? v.summary : typeof v.details === 'string' ? v.details : '').trim().split('\n')[0].replace(/\s+/g, ' ');
  return s.length > 200 ? `${s.slice(0, 199)}…` : s;
}

/** Checks packages against OSV; throws "refused: …" naming the packages and advisory ids when any is malware or CRITICAL /
 *  HIGH. OSV out of reach also refuses (nothing unchecked is installed). 2-3a: answers the advisories it allowed (below
 *  HIGH), so the Installed list knows which were there at install. */
export async function osvCheck(specs: string[], fetchImpl: typeof fetch = fetch): Promise<void> {
  await osvCheckAllowed(specs, fetchImpl);
}
/** An approved pair, "<spec>|<advisory id>". A pip name in the index's own spelling (PyYAML is pyyaml), as the package
 *  checkpoint names it, so one approval covers a package however the tool spells it. */
export const pairOf = (spec: string, id: string): string => {
  const pip = /^(.+)==(.+)$/.exec(spec);
  return `${pip ? `${osvQuery(spec).package.name}==${pip[2]}` : spec}|${id}`;
};
/** osvCheck, answering the advisories it allowed (below HIGH) with their severity. `accept` holds the exact
 *  "<spec>|<advisory id>" pairs the organization's Owner approved: those pass (and are answered with the allowed ones);
 *  malware never does. A refusal throws an AdvisoryRefusal. */
export async function osvCheckAllowed(specs: string[], fetchImpl: typeof fetch = fetch, accept: ReadonlySet<string> = new Set()): Promise<Advisory[]> {
  if (!specs.length) return [];
  const post = async (queries: unknown[]) => {
    const r = await fetchImpl(PACKAGES.osvBatch, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queries }), signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`OSV answered ${r.status}`);
    return (await r.json()) as { results?: Array<{ vulns?: Array<{ id: string }> }> };
  };
  const found = new Map<string, Set<string>>();
  try {
    for (let i = 0; i < specs.length; i += 500) {
      const chunk = specs.slice(i, i + 500);
      const j = await post(chunk.map(osvQuery));
      (j.results ?? []).forEach((res, k) => { for (const v of res?.vulns ?? []) if (typeof v?.id === 'string') (found.get(v.id) ?? found.set(v.id, new Set()).get(v.id)!).add(chunk[k]); });
    }
  } catch (e) { throw new Error(`could not check the packages for known advisories (${(e as Error).message}); nothing was installed, try again`); }
  const bad = new Map<string, string[]>();
  const allowed: Advisory[] = [];
  const refused: RefusedAdvisory[] = [];
  let malware = false;
  for (const [id, pkgs] of found) {
    let why: ReturnType<typeof refusal> = /^MAL-/.test(id) ? 'malware' : null;
    let severity = why ?? 'unknown';
    let summary = '';
    let vuln: OsvVuln | null = null;
    if (!why) {
      try {
        const r = await fetchImpl(PACKAGES.osvVuln + encodeURIComponent(id), { signal: AbortSignal.timeout(30_000) });
        if (!r.ok) throw new Error(`OSV answered ${r.status}`);
        const v = (await r.json()) as OsvVuln;
        vuln = v;
        why = refusal(v); severity = severityOf(v); summary = summaryOf(v);
      } catch (e) { throw new Error(`could not read advisory ${id} (${(e as Error).message}); nothing was installed, try again`); }
    }
    if (why === 'malware') malware = true;
    for (const p of pkgs) {
      // an advisory the Owner approved for exactly this package and version passes; malware never does
      if (!why || (why !== 'malware' && (accept.has(`${p}|${id}`) || accept.has(pairOf(p, id))))) { allowed.push({ id, severity, package: p }); continue; }
      (bad.get(p) ?? bad.set(p, []).get(p)!).push(id);
      if (why !== 'malware') { const fixed = vuln ? fixedVersion(vuln, p) : null; refused.push({ spec: p, id, severity, summary, ...(fixed ? { fixed } : {}) }); }
    }
  }
  if (bad.size) throw new AdvisoryRefusal(`refused: ${[...bad].map(([p, ids]) => `${p} (${ids.join(', ')})`).join('; ')}: malware or a critical or high advisory`, refused.sort((a, b) => a.spec.localeCompare(b.spec) || a.id.localeCompare(b.id)), malware);
  return allowed;
}

// ---- the package store ---------------------------------------------------------------------------------------------

/** One installer command: argv, its working folder, environment and the hosts it may reach. */
export interface InstallExec {
  (argv: string[], o: { cwd: string; env: Record<string, string>; allow: Allow; rw: string; timeoutMs: number; /** 2-3a: keep the container's PID namespace (the .NET CLI reads /proc/<its pid>; only for the installer's own trusted restore). */ sharePid?: boolean;
    /** The package checkpoint's view of this install (the pairs it may accept; what it held and refused). */
    front?: import('./registry-gate.js').FrontRun }): Promise<{ code: number | null; stdout: string; stderr: string }>;
}

/** Without a sandbox: the command with its proxy variables only (tests, and hosts without bubblewrap). */
export const plainExec: InstallExec = (argv, o) => new Promise((resolve) => {
  const c = spawn(argv[0], argv.slice(1), { cwd: o.cwd, env: o.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  const t = setTimeout(() => c.kill('SIGKILL'), o.timeoutMs);
  c.stdout.on('data', (d: Buffer) => { out += d.toString(); });
  c.stderr.on('data', (d: Buffer) => { err += d.toString(); });
  c.on('error', (e) => { clearTimeout(t); resolve({ code: 127, stdout: out, stderr: e.message }); });
  c.on('close', (code) => { clearTimeout(t); resolve({ code, stdout: out, stderr: err }); });
});

export interface PackageStoreOptions {
  /** <data>/tools */
  root: string;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  exec?: InstallExec;
  log?: (m: string) => void;
  /** 2-3a: told about each set the 30-day sweep removed (the Installed list's audit). */
  onSweep?: (hash: string) => void;
  /** The installs fetch through the package checkpoint (the registry front; only with a sandbox, whose proxy serves it). */
  front?: boolean;
  /** The "<spec>|<advisory id>" pairs the organization's Owner approved (the package checkpoint's record): they pass. */
  approvedPairs?: () => Promise<ReadonlySet<string>>;
}

/** What waits for the Owner when an install failed (the advisory check's refusal, or what the package checkpoint held while
 *  it downloaded), or null: malware, a blocked package and a check out of reach are never held. */
function heldBy(e: unknown, front: FrontRun): AdvisoryRefusal | null {
  if (front.refused.some((r) => !front.held.some((h) => r.startsWith(`${h.spec} `)))) return null;
  if (e instanceof AdvisoryRefusal) return !e.malware && e.refused.length ? e : null;
  if (!front.held.length) return null;
  return new AdvisoryRefusal(`refused: ${front.held.map((h) => `${h.spec} (${h.id})`).join('; ')}: a critical or high advisory`, front.held, false);
}

/** Where an installer fetches from: the package checkpoint's front (with a sandbox), else the registries themselves. */
export function installSources(reg: { npm: string; pip: string; nuget: string }, front: boolean): { npm: string; pip: string[]; nuget: string; nugetInsecure: boolean } {
  if (!front) return { npm: reg.npm, pip: ['--index-url', reg.pip], nuget: reg.nuget, nugetInsecure: false };
  return { npm: `${FRONT}/npm/`, pip: ['--index-url', `${FRONT}/pypi/simple/`, '--trusted-host', FRONT_HOST], nuget: `${FRONT}/nuget/v3/index.json`, nugetInsecure: true };
}

export interface PackageMeta {
  hash: string; npm: string[]; pip: string[]; installed: string[]; resolved: string[]; installedAt: string; size: number;
  /** 2-3a: 'project' for the automatic dependency installer's sets (absent: a tool's package set). */
  kind?: 'tool' | 'project';
  /** 2-3a: NuGet packages ("nuget:Name@1.2.3"), the manifest files it came from, and the advisories below HIGH at install. */
  nuget?: string[]; manifests?: string[]; advisories?: Advisory[];
}

/** Make a tree read-only (files keep their execute bit; everyone may read: packages hold no secrets). */
export async function readOnly(p: string): Promise<void> {
  const st = await fs.lstat(p);
  if (st.isSymbolicLink()) return;
  if (st.isDirectory()) { for (const e of await fs.readdir(p)) await readOnly(path.join(p, e)); await fs.chmod(p, 0o555); }
  else await fs.chmod(p, st.mode & 0o100 ? 0o555 : 0o444);
}
/** The owner may change it again (to remove or move it). */
export async function writable(p: string): Promise<void> {
  const st = await fs.lstat(p).catch(() => null);
  if (!st || st.isSymbolicLink()) return;
  await fs.chmod(p, (st.mode & 0o777) | 0o200).catch(() => undefined);
  if (st.isDirectory()) for (const e of await fs.readdir(p).catch(() => [] as string[])) await writable(path.join(p, e));
}
export async function sizeOf(p: string): Promise<number> {
  const st = await fs.lstat(p).catch(() => null);
  if (!st) return 0;
  if (!st.isDirectory()) return st.size;
  let n = 0; for (const e of await fs.readdir(p)) n += await sizeOf(path.join(p, e));
  return n;
}

/** The registry and index hosts an install may reach. */
export function registryHosts(env: Record<string, string | undefined>): { npm: string; pip: string; nuget: string; allow: Allow; npmAllow: Allow; pipAllow: Allow; nugetAllow: Allow } {
  const npm = (env.AGENTKUBEAPP_NPM_REGISTRY ?? '').trim() || PACKAGES.npmRegistry;
  const pip = (env.AGENTKUBEAPP_PIP_INDEX ?? '').trim() || PACKAGES.pipIndex;
  const nuget = (env.AGENTKUBEAPP_NUGET_SOURCE ?? '').trim() || PACKAGES.nugetSource;
  // PyPI serves the files from its own file host.
  const pipHosts = [new URL(pip).hostname, ...(env.AGENTKUBEAPP_PIP_INDEX ? [] : ['files.pythonhosted.org'])];
  const hosts = [new URL(npm).hostname, ...pipHosts];
  // 2-3a: each installer reaches only its own registry; tools.prepare keeps npm + PyPI as before (NuGet is not added there).
  return { npm, pip, nuget, allow: allowList(hosts), npmAllow: allowList([new URL(npm).hostname]), pipAllow: allowList(pipHosts), nugetAllow: allowList([new URL(nuget).hostname]) };
}

/** Everything an install pulled in: the npm lockfile's packages and pip's .dist-info folders. */
export async function resolvedOf(dir: string): Promise<string[]> {
  const out = new Set<string>();
  try {
    const lock = JSON.parse(await fs.readFile(path.join(dir, 'npm', 'package-lock.json'), 'utf8')) as { packages?: Record<string, { version?: string; name?: string }> };
    for (const [k, v] of Object.entries(lock.packages ?? {})) {
      if (!k || !v?.version) continue;
      const name = v.name ?? k.slice(k.lastIndexOf('node_modules/') + 'node_modules/'.length);
      out.add(`${name}@${v.version}`);
    }
  } catch { /* no npm part */ }
  for (const e of await fs.readdir(path.join(dir, 'pip')).catch(() => [] as string[])) {
    const m = /^(.+)-([^-]+)\.dist-info$/.exec(e);
    if (m) out.add(`${m[1]}==${m[2]}`);
  }
  // 2-3a: NuGet's global packages folder (<id lower case>/<version>/)
  const nu = path.join(dir, 'nuget', 'packages');
  for (const id of await fs.readdir(nu).catch(() => [] as string[])) {
    for (const v of await fs.readdir(path.join(nu, id)).catch(() => [] as string[])) {
      // the .nuspec's <id> keeps the package's own spelling (the folder is lower case)
      const spec = (await fs.readdir(path.join(nu, id, v)).catch(() => [] as string[])).find((f) => f.toLowerCase().endsWith('.nuspec'));
      const text = spec ? await fs.readFile(path.join(nu, id, v, spec), 'utf8').catch(() => '') : '';
      const m = /<id>\s*([^<\s]+)\s*<\/id>/i.exec(text); const ver = /<version>\s*([^<\s]+)\s*<\/version>/i.exec(text);
      out.add(`nuget:${m ? m[1] : id}@${ver ? ver[1] : v}`);
    }
  }
  return [...out].sort();
}

export class PackageStore {
  private busy = new Map<string, Promise<PrepareResult>>();
  constructor(private o: PackageStoreOptions) {}

  dir(hash: string): string { if (!isPackageHash(hash)) throw new Error('not a package hash'); return path.join(this.o.root, hash); }
  async has(hash: string): Promise<boolean> { return fs.stat(path.join(this.dir(hash), 'meta.json')).then(() => true, () => false); }
  async meta(hash: string): Promise<PackageMeta | null> {
    try { return JSON.parse(await fs.readFile(path.join(this.dir(hash), 'meta.json'), 'utf8')) as PackageMeta; } catch { return null; }
  }
  /** Marks the set as used now (the 30-day clock). The owner may set times on its read-only folder. */
  async touch(hash: string): Promise<void> { const now = new Date(); await fs.utimes(this.dir(hash), now, now).catch(() => undefined); }

  /** tools.prepare: ready at once when installed; otherwise check, install, check again, make read-only. `blocked`: the
   *  organization's blocks. What waits for the Owner is thrown as an AdvisoryRefusal without malware. */
  prepare(raw: unknown, blocked?: FrontRun['blocked']): Promise<PrepareResult> {
    const a = checkPrepare(raw);
    const running = this.busy.get(a.hash);
    if (running) return running;
    const p = this.install(a, blocked).finally(() => this.busy.delete(a.hash));
    this.busy.set(a.hash, p);
    return p;
  }

  private async install(a: PrepareArgs, blocked?: FrontRun['blocked']): Promise<PrepareResult> {
    const final = this.dir(a.hash);
    const requested = [...a.npm, ...a.pip];
    if (await this.has(a.hash)) { await this.touch(a.hash); return { ready: true, hash: a.hash, installed: requested }; }
    const log = this.o.log ?? (() => undefined);
    const fetchImpl = this.o.fetchImpl ?? fetch;
    const accept = await this.o.approvedPairs?.() ?? new Set<string>();
    const check = async (specs: string[]) => {
      const no = specs.find((s) => { const p = osvQuery(s).package; return blocked?.(p.ecosystem.toLowerCase() as Ecosystem, p.name); });
      if (no) throw new Error(`refused: ${no} is blocked by your organization (packages.yaml)`);
      return osvCheckAllowed(specs, fetchImpl, accept);
    };
    // the package checkpoint's view of this install: what it held and refused while npm and pip downloaded
    const front = newFrontRun(blocked ? { blocked } : {});
    const allowedAdv: Advisory[] = [];
    const env = this.o.env ?? process.env;
    const reg = registryHosts(env);
    const src = installSources(reg, !!this.o.front);
    const exec = this.o.exec ?? plainExec;
    await fs.mkdir(this.o.root, { recursive: true, mode: 0o700 });
    const stage = path.join(this.o.root, `.stage-${a.hash.slice(0, 16)}-${randomBytes(4).toString('hex')}`);
    await fs.mkdir(stage, { mode: 0o700 });
    const started = Date.now();
    const base = { HOME: path.join(stage, '.home'), PATH: '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8' };
    const npmInstall = async (extra: string[] = []) => {
      const dir = path.join(stage, 'npm');
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'agentkube-tool-packages', private: true }) + '\n');
      const npm = (env.AGENTKUBEAPP_INSTALLER_NPM ?? '').trim() || PACKAGES.installerNpm;
      return exec([npm, 'install', ...extra, '--ignore-scripts', '--no-audit', '--no-fund', '--omit=dev', '--save-exact', '--package-lock=true', '--no-update-notifier', '--registry', src.npm, '--prefix', dir, ...a.npm],
        { cwd: dir, rw: stage, allow: reg.allow, timeoutMs: PACKAGES.installMs, env: { ...base, npm_config_cache: path.join(stage, '.npm-cache') }, front });
    };
    try {
      allowedAdv.push(...await check(requested));
      if (a.npm.length) {
        const r = await npmInstall();
        if (r.code !== 0) throw new Error(`npm install failed: ${(r.stderr || r.stdout).trim().split('\n').slice(-6).join('\n').slice(-1200)}`);
      }
      if (a.pip.length) {
        const dir = path.join(stage, 'pip');
        const py = (env.AGENTKUBEAPP_INSTALLER_PYTHON ?? '').trim() || PACKAGES.pip;
        const r = await exec([py, '-m', 'pip', 'install', '--only-binary=:all:', '--no-cache-dir', '--disable-pip-version-check', '--no-input', '--no-compile', ...src.pip, '--target', dir, ...a.pip],
          { cwd: stage, rw: stage, allow: reg.allow, timeoutMs: PACKAGES.installMs, env: { ...base, PYTHONDONTWRITEBYTECODE: '1' }, front });
        if (r.code !== 0) throw new Error(`pip install failed: ${(r.stderr || r.stdout).trim().split('\n').slice(-6).join('\n').slice(-1200)}`);
      }
      // Everything the install pulled in is checked too.
      const resolved = await resolvedOf(stage);
      allowedAdv.push(...await check(resolved.filter((x) => !requested.includes(x))));
      for (const junk of ['.home', '.npm-cache']) await fs.rm(path.join(stage, junk), { recursive: true, force: true });
      const meta: PackageMeta = { hash: a.hash, npm: a.npm, pip: a.pip, installed: requested, resolved, installedAt: new Date().toISOString(), size: await sizeOf(stage), kind: 'tool', ...(allowedAdv.length ? { advisories: allowedAdv } : {}) };
      await fs.writeFile(path.join(stage, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
      await fs.rename(stage, final).catch(async (e) => { if (await this.has(a.hash)) return; throw e; });
      await readOnly(final);
      log(`tool packages ${a.hash.slice(0, 12)} installed: ${requested.join(', ')} (${resolved.length} in all, ${Math.round(meta.size / 1048576)} MB, ${Date.now() - started} ms)`);
      return { ready: true, hash: a.hash, installed: requested };
    } catch (e) {
      const held = heldBy(e, front);
      if (!held) {
        // the checkpoint's own words (malware, a block, the check out of reach), not the installer's bare 403
        const no = front.refused.find((r) => !front.held.some((h) => r.startsWith(`${h.spec} `)));
        throw no && !(e instanceof AdvisoryRefusal) ? new Error(`refused: ${no}`) : e;
      }
      // npm stops at the first package that waits: the whole tree is resolved (metadata only) and checked, so the Owner is
      // asked for everything at once, and malware or a block deeper in the tree refuses now
      if (a.npm.length && !await fs.stat(path.join(stage, 'npm', 'package-lock.json')).then(() => true, () => false)) {
        const r = await npmInstall(['--package-lock-only']).catch(() => null);
        if (r?.code === 0) {
          const all = [...new Set([...requested, ...await resolvedOf(stage)])];
          await check(all).catch((x: Error) => { if (/^refused:/.test(x.message)) throw x; });
        }
      }
      throw held;
    } finally {
      if (await fs.stat(stage).then(() => true, () => false)) { await writable(stage); await fs.rm(stage, { recursive: true, force: true }); }
    }
  }

  /** Removes package folders unused for 30 days (and stale install stages), except those `inUse`. Returns how many went. */
  async sweep(inUse: Set<string> = new Set(), now = Date.now()): Promise<number> {
    let n = 0;
    for (const e of await fs.readdir(this.o.root, { withFileTypes: true }).catch(() => [])) {
      if (!e.isDirectory()) continue;
      const p = path.join(this.o.root, e.name);
      const st = await fs.stat(p).catch(() => null);
      if (!st) continue;
      const name: string = e.name;
      const stale = PACKAGE_HASH.test(name) ? !inUse.has(name) && now - st.mtimeMs > PACKAGES.unusedDays * PACKAGES.dayMs
        : name.startsWith('.stage-') && now - st.mtimeMs > PACKAGES.dayMs;
      if (!stale) continue;
      await writable(p); await fs.rm(p, { recursive: true, force: true }); n++;
      if (PACKAGE_HASH.test(name)) this.o.onSweep?.(name);
    }
    if (n) this.o.log?.(`removed ${n} tool package folder${n === 1 ? '' : 's'} unused for ${PACKAGES.unusedDays} days`);
    return n;
  }

  /** 2-3a: every installed set's meta (the Installed list). */
  async metas(): Promise<PackageMeta[]> {
    const out: PackageMeta[] = [];
    for (const e of (await fs.readdir(this.o.root).catch(() => [] as string[])).sort()) if (PACKAGE_HASH.test(e)) { const m = await this.meta(e); if (m) out.push(m); }
    return out;
  }
  /** 2-3a: removes one installed set now (the Installed list's Remove). False when there was none. */
  async remove(hash: string): Promise<boolean> {
    const d = this.dir(hash);
    if (!await fs.lstat(d).then(() => true, () => false)) return false;
    await writable(d); await fs.rm(d, { recursive: true, force: true });
    return true;
  }
}

/** Library paths for a run of `hash`, prepended to the image's own: where the sandbox mounts the folder (`/pkgs/<hash>`) or
 *  the folder itself (weak isolation). */
export function libraryEnv(base: Record<string, string | undefined>, pkgDir: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!pkgDir) return out;
  const join = (a: string, b: string | undefined) => (b ? `${a}${path.delimiter}${b}` : a);
  out.NODE_PATH = join(path.join(pkgDir, 'npm', 'node_modules'), base.NODE_PATH);
  out.PYTHONPATH = join(path.join(pkgDir, 'pip'), base.PYTHONPATH);
  return out;
}
