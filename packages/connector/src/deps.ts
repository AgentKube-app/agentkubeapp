// 2-3a, AUTO-DEPS: the automatic dependency installer. Before a command tool runs in a conversation's work folder,
// the gateway looks for a project there (package.json with its lockfile, requirements.txt, *.csproj) and makes its
// dependencies ready:
//   - every package at an exact version (npm: the lockfile, made here when the project has none; pip: name==x.y.z lines;
//     NuGet: PackageReference versions), from the registry only (npm, PyPI, nuget.org: the install's network reaches only
//     that registry, and an npm lockfile entry resolved anywhere else is refused);
//   - checked: the organization's blocks, OSV (malware and HIGH/CRITICAL refuse, before the install and again for
//     everything it pulled in), and the verified list (packages the project names that are not on it are flagged);
//   - installed INCLUDING build-only packages (devDependencies: vite, typescript), with no install scripts (npm
//     --ignore-scripts; pip wheels only; dotnet restore runs none), in a one-off sandbox like tools.prepare's;
//   - kept by the manifests' hash in <data>/tools/<hash>/ (read-only), so the next run is instant; the run sees it
//     read-only (/pkgs/<hash> when sealed): node_modules/ in the project is a writable copy of it (the tool's own npm
//     install may change it), PYTHONPATH and NUGET_PACKAGES point at it;
//   - size and time capped; one line for the run's answer ("Installed 212 packages (checked)" / "Refused x@y: …").
// The organization's packages.yaml (tools.run `deps`) can turn it off, make it wait for approval (the Installed list's
// Approve), or ('cached', an end customer's run) use only what is installed.
import { createHash, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  DEPS_OFF_LINE, HELD_APPROVAL_NOTE, depsApprovalLine, depsApprovalTitle, depsHeldLine, depsInstalledLine, depsRefusedLine, heldApprovalFacts, heldApprovalTitle, heldHowText, heldWhat, packageKey, shippedVerified, verifiedLookup, ECOSYSTEMS, type Ecosystem, type HeldAdvisory,
} from '@agentkubeapp/spec';
import { AdvisoryRefusal, installSources, osvCheckAllowed as osvCheck, plainExec, readOnly, registryHosts, resolvedOf, sizeOf, writable, PACKAGES, type Advisory, type InstallExec, type PackageMeta, type PackageStore, type RefusedAdvisory } from './packages.js';
import { specParts, type InstalledLedger, type PendingMeta } from './installed.js';
import type { Allow } from './proxy.js';
import { newFrontRun, type RegistryGate } from './registry-gate.js';
import type { DepsArgs, HeldPackage, InstalledWhy, NeedsApproval } from './wire.js';

export const DEPS = {
  /** Projects looked at per run, and how deep under the work folder. */
  maxManifests: 4,
  depth: 3,
  /** Each installer command's time, and the whole set's size and package count. */
  installMs: 150_000,
  maxMb: 1536,
  maxPackages: 4000,
  /** A manifest file larger than this is not read. */
  maxFileBytes: 4 * 1024 * 1024,
  /** Folders never looked into. */
  skip: new Set(['node_modules', 'bin', 'obj', 'dist', 'build', '.tmp', '__pycache__', 'packages']),
  /** The file that marks a node_modules/ as this installer's: "<hash> copy" (a writable copy of the set). */
  marker: '.agentkube-deps',
  markerCopy: 'copy',
  dotnet: 'dotnet',
} as const;

/** One project found in the work folder. `dir`: the project's folder (npm, pip) or the work folder (NuGet: every .csproj
 *  under it together, so project references restore); `files`: manifest files relative to `dir`. */
export interface Manifest { ecosystem: Ecosystem; dir: string; rel: string; files: Array<{ rel: string; text: string }> }

const isFile = async (p: string) => (await fs.lstat(p).catch(() => null))?.isFile() ?? false;
async function readSmall(p: string): Promise<string | null> {
  const st = await fs.lstat(p).catch(() => null);
  if (!st || !st.isFile() || st.size > DEPS.maxFileBytes) return null;
  return fs.readFile(p, 'utf8').catch(() => null);
}

/** The projects in a work folder (at most DEPS.maxManifests), nearest first. */
export async function detectManifests(work: string): Promise<Manifest[]> {
  const out: Manifest[] = [];
  const csproj: Array<{ rel: string; text: string }> = [];
  const props: Array<{ rel: string; text: string }> = [];
  const walk = async (dir: string, depth: number) => {
    const entries = (await fs.readdir(dir, { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name));
    const rel = path.relative(work, dir) || '.';
    const names = new Set(entries.filter((e) => e.isFile()).map((e) => e.name));
    if (names.has('package.json')) {
      const files: Array<{ rel: string; text: string }> = [];
      for (const f of ['package.json', 'package-lock.json', 'npm-shrinkwrap.json']) { if (!names.has(f)) continue; const t = await readSmall(path.join(dir, f)); if (t !== null) files.push({ rel: f, text: t }); }
      if (files.some((f) => f.rel === 'package.json')) out.push({ ecosystem: 'npm', dir, rel, files });
    }
    if (names.has('requirements.txt')) { const t = await readSmall(path.join(dir, 'requirements.txt')); if (t !== null) out.push({ ecosystem: 'pypi', dir, rel, files: [{ rel: 'requirements.txt', text: t }] }); }
    for (const e of entries) {
      if (!e.isFile()) continue;
      const r = path.relative(work, path.join(dir, e.name));
      if (/\.csproj$/i.test(e.name)) { const t = await readSmall(path.join(dir, e.name)); if (t !== null) csproj.push({ rel: r, text: t }); }
      else if (/^(Directory\.(Packages|Build)\.props|global\.json)$/i.test(e.name)) { const t = await readSmall(path.join(dir, e.name)); if (t !== null) props.push({ rel: r, text: t }); }
    }
    // a project's own folders (node_modules, bin, obj, build output) are not projects
    if (depth >= DEPS.depth || names.has('package.json')) return;
    for (const e of entries) if (e.isDirectory() && !e.name.startsWith('.') && !DEPS.skip.has(e.name)) await walk(path.join(dir, e.name), depth + 1);
  };
  await walk(work, 0);
  if (csproj.length) out.push({ ecosystem: 'nuget', dir: work, rel: '.', files: [...csproj, ...props].sort((a, b) => a.rel.localeCompare(b.rel)) });
  return out.sort((a, b) => a.rel.split('/').length - b.rel.split('/').length || a.rel.localeCompare(b.rel)).slice(0, DEPS.maxManifests);
}

/** The set's hash: its ecosystem and manifest files (names and contents). The same project files share one install. */
export function manifestHash(m: Pick<Manifest, 'ecosystem' | 'files'>): string {
  const h = createHash('sha256').update(`akc-deps-1\n${m.ecosystem}\n`);
  for (const f of [...m.files].sort((a, b) => a.rel.localeCompare(b.rel))) h.update(`${f.rel}\0${f.text}\0`);
  return h.digest('hex');
}

/** What a manifest asks for: the direct packages (exact specs), every locked one when known, or why it is refused. */
export interface Plan { direct: Array<{ name: string; spec: string }>; locked: string[]; problems: string[] }

/** A version or range from the registry ("5.4.10", "^18.3.1", ">=1 <2", "5.x", "*", "latest"); never a link, git, file, URL,
 *  alias (npm:) or user/repo shorthand. */
const NPM_REGISTRY_RANGE = /^(?!.*[:/])[~^<>=*xX\d\s.|-][^:/]*$|^(latest)?$/;
/** npm: package.json and its lockfile (v2/v3). Without a lockfile, locked is empty and the lockfile is made at install. */
export function npmPlan(m: Manifest, registry: string): Plan {
  const problems: string[] = [];
  let pj: Record<string, unknown> = {};
  try { pj = JSON.parse(m.files.find((f) => f.rel === 'package.json')!.text) as Record<string, unknown>; } catch { return { direct: [], locked: [], problems: ['package.json is not valid JSON'] }; }
  if (pj.workspaces) problems.push('npm workspaces are not installed automatically');
  const direct: Plan['direct'] = [];
  for (const k of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    const deps = pj[k];
    if (!deps || typeof deps !== 'object') continue;
    for (const [name, range] of Object.entries(deps as Record<string, unknown>)) {
      if (typeof range !== 'string' || !NPM_REGISTRY_RANGE.test(range.trim())) problems.push(`${name}: "${String(range).slice(0, 60)}" is not a registry version (links, git, files and aliases are not installed automatically)`);
      else direct.push({ name, spec: range.trim() });
    }
  }
  const lockText = (m.files.find((f) => f.rel === 'npm-shrinkwrap.json') ?? m.files.find((f) => f.rel === 'package-lock.json'))?.text;
  const locked = lockText ? lockEntries(lockText, registry, problems) : [];
  // with a lockfile, the direct packages' exact versions are the locked ones
  if (lockText) for (const d of direct) { const v = locked.find((s) => s.slice(0, s.lastIndexOf('@')) === d.name); if (v) d.spec = v.slice(v.lastIndexOf('@') + 1); }
  return { direct, locked, problems };
}

/** A lockfile's packages as name@version; entries resolved outside the registry, links and v1 lockfiles are problems. */
export function lockEntries(text: string, registry: string, problems: string[]): string[] {
  let lock: { lockfileVersion?: number; packages?: Record<string, { version?: string; name?: string; resolved?: string; link?: boolean; inBundle?: boolean }> };
  try { lock = JSON.parse(text); } catch { problems.push('the lockfile is not valid JSON'); return []; }
  if (!lock.packages || (lock.lockfileVersion ?? 1) < 2) { problems.push('the lockfile is from npm 6 or older (lockfileVersion 1); it is made again at install'); return []; }
  const reg = registry.replace(/\/+$/, '') + '/';
  const out = new Set<string>();
  for (const [k, v] of Object.entries(lock.packages)) {
    if (!k) continue;
    if (!k.includes('node_modules/')) { problems.push(`${k}: a workspace folder in the lockfile is not installed automatically`); continue; }
    if (v.link) { problems.push(`${k}: a link in the lockfile is not installed automatically`); continue; }
    if (v.inBundle) continue;
    const name = v.name ?? k.slice(k.lastIndexOf('node_modules/') + 'node_modules/'.length);
    if (!v.version || !/^\d+\.\d+\.\d+/.test(v.version)) { problems.push(`${name}: no exact version in the lockfile`); continue; }
    if (v.resolved && !v.resolved.startsWith(reg)) { problems.push(`${name}@${v.version}: resolved outside the registry (${v.resolved.slice(0, 80)})`); continue; }
    out.add(`${name}@${v.version}`);
  }
  return [...out].sort();
}

/** pip: requirements.txt with exact pins only (name==x.y.z, extras, markers and --hash allowed). */
export function pipPlan(m: Manifest): Plan {
  const problems: string[] = [];
  const direct: Plan['direct'] = [];
  const text = m.files[0].text.replace(/\\\r?\n/g, ' ');
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/(^|\s)#.*$/, '').trim();
    if (!line) continue;
    const body = line.replace(/\s+--hash=\S+/g, '').trim();
    const mm = /^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[A-Za-z0-9,._ -]+\])?\s*==\s*(\d+(?:\.\d+)*(?:[a-z]+\d*)?(?:\.post\d+)?)\s*(;.*)?$/.exec(body);
    if (!mm) { problems.push(`requirements.txt: "${line.slice(0, 80)}" needs an exact version (name==1.2.3); options, links and ranges are not installed automatically`); continue; }
    direct.push({ name: mm[1], spec: mm[3] });
  }
  return { direct, locked: direct.map((d) => `${d.name}==${d.spec}`), problems };
}

const NUGET_VERSION = /^\[?(\d+(?:\.\d+){1,3}(?:-[0-9A-Za-z.-]+)?)\]?$/;
/** NuGet: every PackageReference with an exact Version (in the .csproj, or central in Directory.Packages.props). */
export function nugetPlan(m: Manifest): Plan {
  const problems: string[] = [];
  const central = new Map<string, string>();
  for (const f of m.files.filter((x) => /Directory\.Packages\.props$/i.test(x.rel))) {
    for (const t of f.text.matchAll(/<PackageVersion\b([^>]*?)\/?>/gi)) { const inc = /\bInclude\s*=\s*"([^"]+)"/i.exec(t[1]); const ver = /\bVersion\s*=\s*"([^"]+)"/i.exec(t[1]); if (inc && ver) central.set(inc[1].toLowerCase(), ver[1]); }
  }
  const direct = new Map<string, { name: string; spec: string }>();
  for (const f of m.files.filter((x) => /\.csproj$/i.test(x.rel))) {
    if (/<PackageReference\b[^>]*\$\(/i.test(f.text)) problems.push(`${f.rel}: a PackageReference with an MSBuild property is not installed automatically`);
    for (const t of f.text.matchAll(/<PackageReference\b([^>]*?)(\/>|>([\s\S]*?)<\/PackageReference>)/gi)) {
      const inc = /\b(?:Include|Update)\s*=\s*"([^"]+)"/i.exec(t[1]);
      if (!inc) continue;
      const ver = /\bVersion\s*=\s*"([^"]+)"/i.exec(t[1])?.[1] ?? /<Version>\s*([^<]+?)\s*<\/Version>/i.exec(t[3] ?? '')?.[1] ?? central.get(inc[1].toLowerCase());
      const exact = ver ? NUGET_VERSION.exec(ver.trim()) : null;
      if (!exact) { problems.push(`${inc[1]}: "${ver ?? 'no version'}" is not an exact version (floating and range versions are not installed automatically)`); continue; }
      direct.set(inc[1].toLowerCase(), { name: inc[1], spec: exact[1] });
    }
  }
  const d = [...direct.values()].sort((a, b) => a.name.localeCompare(b.name));
  return { direct: d, locked: d.map((x) => `nuget:${x.name}@${x.spec}`), problems };
}

const TFM = /^(net\d+\.\d+|netstandard\d\.\d|netcoreapp\d\.\d)$/;
/** The target frameworks the manifest's projects name (checked; net8.0 when none). */
export function targetFrameworks(m: Pick<Manifest, 'files'>): string[] {
  const out = new Set<string>();
  for (const f of m.files.filter((x) => /\.csproj$/i.test(x.rel))) {
    for (const t of f.text.matchAll(/<TargetFrameworks?>\s*([^<]+?)\s*<\/TargetFrameworks?>/gi)) for (const v of t[1].split(';')) if (TFM.test(v.trim())) out.add(v.trim());
  }
  return out.size ? [...out].sort() : ['net8.0'];
}
const NUGET_ID = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/;
/** The installer's own project: the exact PackageReferences and nothing else (names and versions checked, so no markup). */
export function restoreProject(direct: Array<{ name: string; spec: string }>, tfms: string[]): string {
  const refs = direct.filter((d) => NUGET_ID.test(d.name) && NUGET_VERSION.test(d.spec)).map((d) => `    <PackageReference Include="${d.name}" Version="${d.spec}" />`);
  return `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFrameworks>${tfms.filter((t) => TFM.test(t)).join(';')}</TargetFrameworks>\n    <EnableDefaultItems>false</EnableDefaultItems>\n    <IsPackable>false</IsPackable>\n  </PropertyGroup>\n  <ItemGroup>\n${refs.join('\n')}\n  </ItemGroup>\n</Project>\n`;
}

/** What one run gets: the sets to mount, the environment, and the lines for its answer. */
export interface DepsReady { pkgs: Array<{ hash: string; dir: string }>; env: Record<string, string>; lines: string[]; installed: string[]; /** Every project's set hash this look found. */ seen: string[];
  /** A set waiting for approval (held for an advisory, or the setting asks): the run waits for it (the first one found). */
  needsApproval?: NeedsApproval }

export interface DepsOptions {
  store: PackageStore;
  ledger: InstalledLedger;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  exec?: InstallExec;
  log?: (m: string) => void;
  /** Where a run sees a set: /pkgs/<hash> in a sealed sandbox, else its own folder. */
  mountOf: (hash: string) => string;
  /** The package checkpoint: the Owner's approved pairs are recorded there (the run again after the Inbox's approval). */
  gate?: RegistryGate;
  /** The installs fetch through the checkpoint's front (with a sandbox, whose proxy serves it). */
  front?: boolean;
}

class Refused extends Error { constructor(readonly line: string) { super(line); } }
/** refused for a CRITICAL / HIGH advisory and held for the organization's Owner (pending/<hash>/ with `held`). */
class Held extends Refused { constructor(line: string, readonly refused: HeldAdvisory[]) { super(line); } }
/** how one install runs: the exact "<spec>|<advisory id>" pairs the Owner approved, the lockfile kept with a held set,
 *  and whether it is that approval's install (a refusal then never holds again: it refuses). */
interface InstallOpts { accept?: ReadonlySet<string>; lock?: string; approving?: boolean }
/** packages.approve's answer from the installer: the set, and whether it was already approved and installed. */
export interface Approved { meta: PackageMeta; already: boolean }

/** OSV's refusal as the card shows it: name, version, advisory, severity, summary. */
const heldOf = (r: RefusedAdvisory): HeldAdvisory & { spec: string } => { const p = specParts(r.spec); return { spec: r.spec, ecosystem: p.ecosystem, name: p.name, version: p.version, id: r.id, severity: r.severity, summary: r.summary, ...(r.fixed ? { fixed: r.fixed } : {}) }; };
/** The held packages of an approval request, structured: one entry per package and version, with its advisories. */
function heldPackages(refused: readonly HeldAdvisory[]): HeldPackage[] {
  const out = new Map<string, HeldPackage>();
  for (const a of refused) {
    const k = `${a.ecosystem} ${a.name} ${a.version}`;
    const p = out.get(k) ?? { name: a.name, version: a.version, advisories: [] };
    p.advisories.push({ id: a.id, severity: a.severity });
    out.set(k, p);
  }
  return [...out.values()];
}
const SESSION_RE =/^[A-Za-z0-9_-]{1,100}$/;
const ECOSYSTEM_WORD: Record<string, string> = { npm: 'npm', pypi: 'PyPI', nuget: 'NuGet' };

export class DepsInstaller {
  private busy = new Map<string, Promise<PackageMeta>>();
  /** one approval at a time per set (a second Approve while one runs is "already approved"). */
  private approving = new Map<string, Promise<Approved>>();
  /** pending.json changes one at a time per set (two conversations hitting one held set). */
  private pendingWrites = new Map<string, Promise<unknown>>();
  constructor(private o: DepsOptions) {}
  private log(m: string) { this.o.log?.(m); }

  /** Before a run: the work folder's projects, made ready as the organization's setting says. Never throws: a refusal or a
   *  failure is a line, and the run goes on (it then fails on its own, saying what is missing). */
  async prepareRun(work: string, args: DepsArgs | undefined, why: InstalledWhy, skip: Set<string> = new Set(), session?: string): Promise<DepsReady> {
    const ready: DepsReady = { pkgs: [], env: {}, lines: [], installed: [], seen: [] };
    const mode = args?.mode ?? 'auto';
    // the run again after the Owner approved packages the checkpoint held during a run (no project manifest): the pairs pass
    // from now on (written only here, for the run that carries the Inbox's approval)
    if (!skip.size && args?.approved && typeof args.approved.token === 'string' && typeof args.approved.by === 'string' && args.approved.by) {
      const line = await this.approvePairs(args.approved.token, args.approved.by.slice(0, 200)).catch(() => null);
      if (line) ready.lines.push(line);
    }
    let found: Manifest[] = [];
    try { found = await detectManifests(work); } catch { return ready; }
    const todo = found.map((m) => ({ m, hash: manifestHash(m) })).filter((x) => { ready.seen.push(x.hash); return !skip.has(x.hash); });
    if (!todo.length) return ready;
    if (mode === 'off') { ready.lines.push(DEPS_OFF_LINE); return ready; }
    for (const { m, hash } of todo) {
      const file = m.rel === '.' ? m.files.map((f) => f.rel).filter((r) => /package\.json$|requirements\.txt$|\.csproj$/i.test(r)).join(', ') : `${m.rel}/${m.files[0].rel}`;
      const w = { ...why, file };
      try {
        let meta = await this.o.store.meta(hash);
        let fresh = false;
        const approved = args?.approved && args.approved.token === hash && typeof args.approved.by === 'string' && args.approved.by ? args.approved : null;
        if (!meta && approved && await this.pending(hash)) {
          // the run again after the Inbox's Approve: the waiting set is installed now (a held one at its held versions,
          // checked again: only the exact held package@version + advisory pairs pass), recorded as approved by the approver
          const pm = await this.pending(hash);
          const r = await this.approve(hash, approved.by.slice(0, 200), args, !!pm?.held);
          meta = r.meta;
          fresh = !r.already;
          // the held pairs pass the package checkpoint from now on (the run's own npm install fetches them too); written
          // only here, for the run again that carries the Inbox's approval
          if (pm?.held && pm.refused?.length) await this.o.gate?.approve(pm.refused, approved.by.slice(0, 200), hash);
        } else if (!meta) {
          if (mode === 'cached') { ready.lines.push(`Project dependencies for ${file} are not installed yet; an organization member runs it once.`); continue; }
          // a set held for the Owner is checked again on every run (the organization's blocks, a withdrawn or a new
          // advisory), as any refused set is; still held, its entry keeps every conversation that hit it
          if (mode === 'approve' && !await this.heldPending(hash)) {
            const n = await this.request(m, hash, w);
            ready.lines.push(depsApprovalLine(n));
            const pm = await this.pending(hash);
            ready.needsApproval ??= { title: depsApprovalTitle(n), facts: Object.fromEntries((pm?.direct ?? []).slice(0, 20).map((s) => { const p = specParts(s); return [`${p.name} ${p.version}`, ECOSYSTEM_WORD[p.ecosystem] ?? p.ecosystem]; })), gate: 'gateway.packageApprove', token: hash };
            continue;
          }
          meta = await this.install(m, hash, args, w, 'automatically');
          fresh = true;
        } else {
          await this.o.store.touch(hash);
          await this.o.ledger.used(hash, w);
        }
        await this.link(m, hash, meta);
        ready.pkgs.push({ hash, dir: this.o.store.dir(hash) });
        Object.assign(ready.env, this.envFor(m.ecosystem, hash, ready.env));
        if (fresh) ready.installed.push(hash);
        const unlisted = this.unlisted(meta, args);
        ready.lines.push(depsInstalledLine(meta.resolved.length || meta.installed.length, unlisted, !fresh));
      } catch (e) {
        // a held set records this conversation too (two runs at once share one install, so one pending entry), and the run
        // waits for the Owner's approval in the Inbox
        if (e instanceof Held) {
          await this.addToHeld(hash, w, session).catch(() => undefined);
          ready.needsApproval ??= { title: heldApprovalTitle(e.refused), facts: heldApprovalFacts(e.refused), gate: 'gateway.packageApproveRefused', token: hash, note: HELD_APPROVAL_NOTE, packages: heldPackages(e.refused) };
        }
        // the installer's own words: its first line, and the line that names the error when there is one (dotnet, pip)
        const msg = (e as Error).message.split('\n');
        const errLine = msg.slice(1).find((l) => /\berror\b|ERROR|E\d{3}|NU\d{4}/.test(l))?.trim();
        ready.lines.push(e instanceof Refused ? e.line : `Project dependencies for ${file} were not installed: ${msg[0].slice(0, 300)}${errLine ? ` ${errLine.slice(0, 300)}` : ''}`);
      }
    }
    return ready;
  }

  /** The direct packages not on the verified list (shipped + the organization's additions). */
  private unlisted(meta: PackageMeta, args?: DepsArgs): string[] {
    const v = verifiedLookup([...shippedVerified(), ...cleanList(args?.verified).map((x) => ({ ...x, source: 'org' as const }))]);
    return [...meta.npm.map((s) => ['npm', s.slice(0, s.lastIndexOf('@'))] as const), ...meta.pip.map((s) => ['pypi', s.split('==')[0]] as const), ...(meta.nuget ?? []).map((s) => ['nuget', s.slice(6, s.lastIndexOf('@'))] as const)]
      .filter(([e, n]) => v(e as Ecosystem, n) !== 'verified').map(([, n]) => n);
  }

  /** The run's environment for a set: Python and NuGet look there (npm finds node_modules/ in the project). */
  private envFor(eco: Ecosystem, hash: string, cur: Record<string, string>): Record<string, string> {
    const at = this.o.mountOf(hash);
    if (eco === 'pypi') return { PYTHONPATH: cur.PYTHONPATH ? `${path.join(at, 'pip')}${path.delimiter}${cur.PYTHONPATH}` : path.join(at, 'pip') };
    if (eco === 'nuget') return { NUGET_PACKAGES: path.join(at, 'nuget', 'packages') };
    return {};
  }

  /** npm: node_modules/ in the project becomes a writable copy of the set's, as `npm ci` would leave it. The tool may run
   *  its own npm install there, as a developer does: npm renames and replaces entries (node_modules/.bin first), which
   *  links into the read-only set refuse (EROFS). The set itself is never written. Copied once per set: a copy this set
   *  made is left as the tool's install changed it; another set's (or the older folder of links) is replaced. A
   *  node_modules/ the project made itself is left alone. */
  private async link(m: Manifest, hash: string, meta: PackageMeta): Promise<void> {
    if (m.ecosystem !== 'npm' || !meta.npm.length && !meta.resolved.length) return;
    const nm = path.join(m.dir, 'node_modules');
    const st = await fs.lstat(nm).catch(() => null);
    if (st?.isSymbolicLink()) await fs.rm(nm, { force: true });
    else if (st?.isDirectory()) {
      const mark = await fs.readFile(path.join(nm, DEPS.marker), 'utf8').catch(() => null);
      if (mark === null) return; // the project's own
      if (mark.trim() === `${hash} ${DEPS.markerCopy}`) return; // already this set's copy
      // another set's, or a folder of links: moved aside in one step, then removed
      const old = path.join(m.dir, `.node_modules-old-${randomBytes(4).toString('hex')}`);
      await fs.rename(nm, old);
      await fs.rm(old, { recursive: true, force: true }).catch((e) => this.log(`project dependencies: the old node_modules/ was not fully removed: ${(e as Error).message}`));
    } else if (st) return;
    const src = path.join(this.o.store.dir(hash), 'npm', 'node_modules');
    const tmp = path.join(m.dir, `.node_modules-${randomBytes(4).toString('hex')}`);
    try {
      await copyTree(src, tmp, HIDDEN_LOCK);
      await fs.writeFile(path.join(tmp, DEPS.marker), `${hash} ${DEPS.markerCopy}\n`);
      // npm's own record of the tree last: npm trusts it only when it is newer than every folder, and then the tool's npm
      // install keeps each package's resolved and integrity in the lockfile it writes (the installer checks that lockfile)
      if (await isFile(path.join(src, HIDDEN_LOCK))) await copyFile(path.join(src, HIDDEN_LOCK), path.join(tmp, HIDDEN_LOCK));
      await fs.rename(tmp, nm);
    } catch (e) {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
      throw e;
    }
  }

  /** 'approve': keeps a copy of the manifest files for the Installed list's Approve; answers how many packages it names. */
  private async request(m: Manifest, hash: string, why: InstalledWhy): Promise<number> {
    const env = this.o.env ?? process.env;
    const plan = this.plan(m, registryHosts(env).npm);
    const dir = path.join(this.o.ledger.pendingDir, hash);
    const existing = await fs.readFile(path.join(dir, 'pending.json'), 'utf8').then((t) => JSON.parse(t) as PendingMeta, () => null);
    if (existing) { if (!existing.why.some((x) => x.file === why.file && x.tool === why.tool)) { existing.why.push(why); await fs.writeFile(path.join(dir, 'pending.json'), JSON.stringify(existing, null, 2)); } return existing.total; }
    await fs.mkdir(path.join(dir, 'files'), { recursive: true, mode: 0o700 });
    for (const f of m.files) { const to = path.join(dir, 'files', f.rel); if (!to.startsWith(path.join(dir, 'files') + path.sep)) continue; await fs.mkdir(path.dirname(to), { recursive: true }); await fs.writeFile(to, f.text); }
    const pm: PendingMeta = { hash, ecosystem: m.ecosystem, rel: m.rel, files: m.files.map((f) => f.rel), direct: plan.direct.map((d) => specOf(m.ecosystem, d.name, d.spec)), total: Math.max(plan.locked.length, plan.direct.length), why: [why], at: new Date().toISOString() };
    await fs.writeFile(path.join(dir, 'pending.json'), JSON.stringify(pm, null, 2));
    await this.o.ledger.audit({ action: 'pending', id: hash, what: `${m.rel}: ${pm.total} package${pm.total === 1 ? '' : 's'} wait for approval` });
    return pm.total;
  }

  /** The Installed list's Approve: installs a waiting set now, recorded as approved by `by`. A set held for a security
   *  advisory is installed only with `acceptAdvisories` (the Owner's Approve install), at the held versions (its kept
   *  lockfile), letting through exactly the held (package@version, advisory) pairs; anything else OSV says refuses, malware
   *  and the organization's blocks always. A second Approve (at once or later) answers `already`. */
  async approve(hash: string, by: string, args?: DepsArgs, acceptAdvisories = false): Promise<Approved> {
    const running = this.approving.get(hash);
    if (running) return { meta: (await running).meta, already: true };
    const p = this.doApprove(hash, by, args, acceptAdvisories);
    this.approving.set(hash, p);
    try { return await p; } finally { if (this.approving.get(hash) === p) this.approving.delete(hash); }
  }
  private async doApprove(hash: string, by: string, args: DepsArgs | undefined, acceptAdvisories: boolean): Promise<Approved> {
    const dir = path.join(this.o.ledger.pendingDir, hash);
    const pm = await fs.readFile(path.join(dir, 'pending.json'), 'utf8').then((t) => JSON.parse(t) as PendingMeta, () => null);
    if (!pm) {
      const done = await this.o.store.meta(hash);
      if (done) return { meta: done, already: true };
      throw new Error('nothing waits for approval with that id');
    }
    if (pm.held && !acceptAdvisories) throw new Error('these packages were refused for a security advisory; only your organization\'s Owner can approve installing them (Approve install)');
    if (!pm.held && acceptAdvisories) throw new Error('nothing refused for a security advisory waits with that id');
    const files: Manifest['files'] = [];
    for (const rel of pm.files) files.push({ rel, text: await fs.readFile(path.join(dir, 'files', rel), 'utf8') });
    const m: Manifest = { ecosystem: pm.ecosystem, dir: path.join(dir, 'files'), rel: pm.rel, files };
    if (manifestHash(m) !== hash) throw new Error('the waiting files changed; run the tool again');
    const refused = pm.refused ?? [];
    const lock = pm.held && pm.lock ? await fs.readFile(path.join(dir, 'lock', pm.lock), 'utf8').catch(() => null) : null;
    await this.o.ledger.audit({ action: 'approve', id: hash, what: `${pm.rel}: ${pm.total} packages${pm.held ? `, despite ${refused.map((a) => `${a.name}@${a.version} ${a.id} (${a.severity})`).join(', ')}` : ''}`, by });
    const opts: InstallOpts = pm.held ? { accept: new Set(refused.map((a) => `${a.spec}|${a.id}`)), ...(lock !== null && pm.lock ? { lock } : {}) } : {};
    const meta = await this.install(m, hash, args, pm.why[0] ?? {}, pm.held ? heldHowText(by, refused) : `approved by ${by}`, opts, by);
    for (const w of pm.why.slice(1)) await this.o.ledger.used(hash, w);
    await fs.rm(dir, { recursive: true, force: true });
    return { meta, already: false };
  }

  /** a run's re-check found malware or the organization's block in a set held for the Owner: it is never approvable
   *  now, so the held entry goes (audited). */
  private async dropHeld(hash: string, why: 'malware' | 'blocked'): Promise<void> {
    if (!await this.heldPending(hash)) return;
    await fs.rm(path.join(this.o.ledger.pendingDir, hash), { recursive: true, force: true });
    await this.o.ledger.audit({ action: 'remove', id: hash, what: `held for the Owner's approval: dropped (${why === 'malware' ? 'known malware' : 'blocked by your organization'})` });
  }
  /** the set waiting for approval (held for an advisory, or the setting's), read from disk, or null. */
  private async pending(hash: string): Promise<PendingMeta | null> {
    return fs.readFile(path.join(this.o.ledger.pendingDir, hash, 'pending.json'), 'utf8').then((t) => JSON.parse(t) as PendingMeta, () => null);
  }
  /** the pending set held for the Owner, or null. */
  private async heldPending(hash: string): Promise<PendingMeta | null> {
    const pm = await this.pending(hash);
    return pm?.held ? pm : null;
  }
  /** pending.json changed one at a time per set. */
  private changePending(hash: string, fn: (pm: PendingMeta | null) => PendingMeta | null): Promise<void> {
    const file = path.join(this.o.ledger.pendingDir, hash, 'pending.json');
    const run = (this.pendingWrites.get(hash) ?? Promise.resolve()).catch(() => undefined).then(async () => {
      const cur = await fs.readFile(file, 'utf8').then((t) => JSON.parse(t) as PendingMeta, () => null);
      const next = fn(cur);
      if (next) { await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 }); await fs.writeFile(file, JSON.stringify(next, null, 2)); }
    });
    this.pendingWrites.set(hash, run);
    return run.finally(() => { if (this.pendingWrites.get(hash) === run) this.pendingWrites.delete(hash); });
  }
  /** a run hit a held set: its conversation and why are recorded on it (once each). */
  private addToHeld(hash: string, why: InstalledWhy, session?: string): Promise<void> {
    return this.changePending(hash, (pm) => {
      if (!pm?.held) return null;
      const sessions = new Set(pm.sessions ?? []);
      if (session && SESSION_RE.test(session)) sessions.add(session);
      const whys = pm.why.some((x) => x.file === why.file && x.tool === why.tool && x.agent === why.agent) ? pm.why : [...pm.why, why];
      return { ...pm, why: whys, sessions: [...sessions] };
    });
  }
  /** keeps a set refused for a CRITICAL / HIGH advisory (no malware, nothing blocked) for the Owner's approval: the
   *  manifest files (as `approve` mode does), the lockfile the installer made or read (the exact versions), what refused it. */
  private async hold(m: Manifest, hash: string, why: InstalledWhy, refused: RefusedAdvisory[], lock: { rel: string; text: string } | null): Promise<Held> {
    const env = this.o.env ?? process.env;
    const plan = this.plan(m, registryHosts(env).npm);
    const dir = path.join(this.o.ledger.pendingDir, hash);
    const held = refused.map(heldOf);
    await fs.mkdir(path.join(dir, 'files'), { recursive: true, mode: 0o700 });
    for (const f of m.files) { const to = path.join(dir, 'files', f.rel); if (!to.startsWith(path.join(dir, 'files') + path.sep)) continue; await fs.mkdir(path.dirname(to), { recursive: true }); await fs.writeFile(to, f.text); }
    if (lock && /^(package-lock|npm-shrinkwrap)\.json$/.test(lock.rel)) { await fs.mkdir(path.join(dir, 'lock'), { recursive: true }); await fs.writeFile(path.join(dir, 'lock', lock.rel), lock.text); }
    await this.changePending(hash, (cur) => ({
      hash, ecosystem: m.ecosystem, rel: m.rel, files: m.files.map((f) => f.rel), direct: plan.direct.map((d) => specOf(m.ecosystem, d.name, d.spec)),
      // with the lockfile the installer made, every package it names (not only the direct ones)
      total: Math.max(plan.locked.length, plan.direct.length, lock ? lockEntries(lock.text, registryHosts(env).npm, []).length : 0), why: cur?.why.length ? cur.why : [why], at: cur?.at ?? new Date().toISOString(),
      held: 'advisory', refused: held, ...(lock ? { lock: lock.rel } : {}), sessions: cur?.sessions ?? [],
    }));
    await this.o.ledger.audit({ action: 'pending', id: hash, what: `${m.rel}: held for the Owner's approval: ${held.map((a) => `${a.name}@${a.version} (${a.id}, ${a.severity})`).join(', ')}` });
    return new Held(depsHeldLine(held), held);
  }
  /** The package checkpoint held packages during a run (a tool's own install, npx, pip install…), with no project the look
   *  before or after the run holds: one pending entry for exactly those pairs (keyed by them, so the same pairs from
   *  another run share it), and the run asks for the Owner's approval with them. */
  async holdPairs(refused: RefusedAdvisory[], why: InstalledWhy, session?: string): Promise<NeedsApproval | null> {
    if (!refused.length) return null;
    const pairs = [...new Map(refused.map((r) => [`${r.spec}|${r.id}`, r])).values()].sort((a, b) => a.spec.localeCompare(b.spec) || a.id.localeCompare(b.id));
    const token = createHash('sha256').update(`akc-held-pairs-1\n${pairs.map((p) => `${p.spec}|${p.id}`).join('\n')}`).digest('hex');
    const held = pairs.map(heldOf);
    const specs = [...new Set(pairs.map((p) => p.spec))];
    const isNew = !await this.pending(token);
    await this.changePending(token, (cur) => ({
      hash: token, ecosystem: held[0].ecosystem, rel: '.', files: [], direct: specs, total: specs.length, why: cur?.why.length ? cur.why : [why], at: cur?.at ?? new Date().toISOString(),
      held: 'advisory', refused: held, pairsOnly: true, sessions: [...new Set([...(cur?.sessions ?? []), ...(session && SESSION_RE.test(session) ? [session] : [])])],
    }));
    if (isNew) await this.o.ledger.audit({ action: 'pending', id: token, what: `downloads held for the Owner's approval: ${held.map((a) => `${a.name}@${a.version} (${a.id}, ${a.severity})`).join(', ')}` });
    return { title: heldApprovalTitle(held), facts: heldApprovalFacts(held), gate: 'gateway.packageApproveRefused', token, note: HELD_APPROVAL_NOTE, packages: heldPackages(held) };
  }
  /** The run again after the Owner approved held pairs (a pairsOnly entry): the pairs pass the checkpoint from now on. */
  async approvePairs(token: string, by: string): Promise<string | null> {
    const pm = await this.pending(token);
    if (!pm?.pairsOnly || !pm.refused?.length) return null;
    await this.o.gate?.approve(pm.refused, by, token);
    await this.o.ledger.audit({ action: 'approve', id: token, what: `downloads despite ${pm.refused.map((a) => `${a.name}@${a.version} ${a.id} (${a.severity})`).join(', ')}`, by });
    await fs.rm(path.join(this.o.ledger.pendingDir, token), { recursive: true, force: true });
    return `Approved ${heldWhat(pm.refused)} for download (checked)`;
  }
  async dropPending(hash: string): Promise<boolean> {
    const dir = path.join(this.o.ledger.pendingDir, hash);
    if (!await fs.lstat(dir).then(() => true, () => false)) return false;
    await fs.rm(dir, { recursive: true, force: true });
    return true;
  }

  private plan(m: Manifest, registry: string): Plan {
    return m.ecosystem === 'npm' ? npmPlan(m, registry) : m.ecosystem === 'pypi' ? pipPlan(m) : nugetPlan(m);
  }

  /** One set, once at a time per hash. */
  install(m: Manifest, hash: string, args: DepsArgs | undefined, why: InstalledWhy, how: string, opts: InstallOpts = {}, by?: string): Promise<PackageMeta> {
    const running = this.busy.get(hash);
    if (running) return running;
    const p = this.doInstall(m, hash, args, why, how, opts, by).finally(() => this.busy.delete(hash));
    this.busy.set(hash, p);
    return p;
  }

  private async doInstall(mIn: Manifest, hash: string, args: DepsArgs | undefined, why: InstalledWhy, how: string, opts: InstallOpts = {}, by?: string): Promise<PackageMeta> {
    const env = this.o.env ?? process.env;
    const reg = registryHosts(env);
    const fetchImpl = this.o.fetchImpl ?? fetch;
    const exec = this.o.exec ?? plainExec;
    const started = Date.now();
    // a held set installs at the versions it was held at (the lockfile kept with it), never re-resolved
    const m: Manifest = opts.lock && mIn.ecosystem === 'npm' && !mIn.files.some((f) => /^(package-lock|npm-shrinkwrap)\.json$/.test(f.rel))
      ? { ...mIn, files: [...mIn.files, { rel: 'package-lock.json', text: opts.lock }] } : mIn;
    const plan = this.plan(m, reg.npm);
    // the lockfile in force (made here, or the project's), kept with a set held for the Owner
    let lockNow: { rel: string; text: string } | null = m.files.find((f) => f.rel === 'npm-shrinkwrap.json') ?? m.files.find((f) => f.rel === 'package-lock.json') ?? null;
    const osvRefusal = async (e: unknown): Promise<Refused> => {
      // a CRITICAL / HIGH advisory (no malware) is held for the Owner, unless this is the Owner's approval itself
      const refused = await this.refuse(hash, m.rel, (e as Error).message, why, firstRefused((e as Error).message));
      if (e instanceof AdvisoryRefusal && !e.malware && e.refused.length && !opts.accept) return this.hold(mIn, hash, why, e.refused, lockNow);
      if (e instanceof AdvisoryRefusal && e.malware) await this.dropHeld(hash, 'malware');
      return refused;
    };
    const lockProblems = plan.problems.filter((p) => /lockfileVersion 1/.test(p));
    const hard = plan.problems.filter((p) => !lockProblems.includes(p));
    if (hard.length) throw await this.refuse(hash, m.rel, hard[0], why);
    const blocked = verifiedLookup([], cleanList(args?.blocked));
    const root = path.dirname(this.o.store.dir(hash));
    await fs.mkdir(root, { recursive: true, mode: 0o700 });
    const stage = path.join(root, `.stage-${hash.slice(0, 16)}-${randomBytes(4).toString('hex')}`);
    await fs.mkdir(stage, { mode: 0o700 });
    const base = { HOME: path.join(stage, '.home'), PATH: '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8' };
    const src = installSources(reg, !!this.o.front);
    const sources = src;
    // the downloads pass the package checkpoint with the same rules (the organization's blocks; an approval's exact pairs)
    const front = newFrontRun({ blocked: blockedTest(args), ...(opts.accept ? { accept: opts.accept } : {}) });
    const run = async (argv: string[], cwd: string, allow: Allow, extra: Record<string, string>, what: string, sharePid = false) => {
      const r = await exec(argv, { cwd, rw: stage, allow, timeoutMs: DEPS.installMs, env: { ...base, ...extra }, front, ...(sharePid ? { sharePid } : {}) });
      if (r.code !== 0) throw new Error(`${what} failed: ${[r.stderr, r.stdout].filter((x) => x && x.trim()).join('\n').trim().split('\n').slice(-8).join('\n').slice(-1600)}`);
    };
    try {
      const block = (specs: string[]) => { for (const s of specs) { const p = specOfParts(s); if (blocked(p.ecosystem, p.name) === 'blocked') return s; } return null; };
      let locked = plan.locked;
      const npmDir = path.join(stage, 'npm');
      const npm = (env.AGENTKUBEAPP_INSTALLER_NPM ?? '').trim() || PACKAGES.installerNpm;
      const npmEnv = { npm_config_cache: path.join(stage, '.npm-cache'), NODE_ENV: 'development' };
      if (m.ecosystem === 'npm') {
        await fs.mkdir(npmDir);
        for (const f of m.files) await fs.writeFile(path.join(npmDir, f.rel), f.text);
        if (!locked.length) {
          // no lockfile (or an npm 6 one): make one from the registry, then check every package it names before installing
          await fs.rm(path.join(npmDir, 'package-lock.json'), { force: true }); await fs.rm(path.join(npmDir, 'npm-shrinkwrap.json'), { force: true });
          await run([npm, 'install', '--package-lock-only', '--ignore-scripts', '--include=dev', '--no-audit', '--no-fund', '--no-update-notifier', '--registry', src.npm], npmDir, reg.npmAllow, npmEnv, 'npm (making the lockfile)');
          const problems: string[] = [];
          const made = await fs.readFile(path.join(npmDir, 'package-lock.json'), 'utf8');
          lockNow = { rel: 'package-lock.json', text: made };
          locked = lockEntries(made, reg.npm, problems);
          if (problems.length) throw await this.refuse(hash, m.rel, problems[0], why);
          // the direct packages at the versions the lockfile chose
          for (const d of plan.direct) { const v = locked.find((s) => s.slice(0, s.lastIndexOf('@')) === d.name); if (v) d.spec = v.slice(v.lastIndexOf('@') + 1); }
        }
      }
      if (locked.length > DEPS.maxPackages) throw await this.refuse(hash, m.rel, `${locked.length} packages is more than the ${DEPS.maxPackages} the installer takes at once`, why);
      const b = block(locked);
      if (b) { if (!opts.accept) await this.dropHeld(hash, 'blocked'); throw await this.refuse(hash, m.rel, `${b} is blocked by your organization (packages.yaml)`, why, b); }
      let allowed: Advisory[];
      // the pairs the Owner approved before (the checkpoint's record) pass here too: a project that names them installs
      const accept = new Set([...(opts.accept ?? []), ...(await this.o.gate?.approvedPairs().catch(() => new Set<string>()) ?? [])]);
      try { allowed = await osvCheck(locked, fetchImpl, accept); } catch (e) { throw await osvRefusal(e); }
      if (m.ecosystem === 'npm') {
        await run([npm, 'ci', '--ignore-scripts', '--include=dev', '--include=optional', '--no-audit', '--no-fund', '--no-update-notifier', '--registry', src.npm], npmDir, reg.npmAllow, npmEnv, 'npm ci');
      } else if (m.ecosystem === 'pypi') {
        const py = (env.AGENTKUBEAPP_INSTALLER_PYTHON ?? '').trim() || PACKAGES.pip;
        await run([py, '-m', 'pip', 'install', '--only-binary=:all:', '--no-cache-dir', '--disable-pip-version-check', '--no-input', '--no-compile', ...src.pip, '--target', path.join(stage, 'pip'), ...plan.locked],
          stage, reg.pipAllow, { PYTHONDONTWRITEBYTECODE: '1' }, 'pip install');
      } else {
        // The agent's own project files are never restored here: MSBuild would evaluate them (property functions can read
        // files) as the connector's user. The installer writes its own project with the exact PackageReferences it read and
        // restores that; the agent's build then restores offline from the read-only set, in the tools sandbox.
        const src = path.join(stage, 'src');
        await fs.mkdir(src, { recursive: true });
        await fs.writeFile(path.join(src, 'restore.csproj'), restoreProject(plan.direct, targetFrameworks(m)));
        // stop MSBuild's search for Directory.* files above the stage
        for (const f of ['Directory.Build.props', 'Directory.Build.targets']) await fs.writeFile(path.join(src, f), '<Project />\n');
        const config = path.join(stage, 'nuget.config');
        const nugetConfig = `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n    <add key="nuget.org" value="${sources.nuget.replace(/[<>&"]/g, '')}" protocolVersion="3"${sources.nugetInsecure ? ' allowInsecureConnections="true"' : ''} />\n  </packageSources>\n</configuration>\n`;
        await fs.writeFile(config, nugetConfig);
        // the .NET CLI's own lookups (its workload check) read the user's NuGet.Config, not --configfile: the same one source
        await fs.mkdir(path.join(stage, '.home', '.nuget', 'NuGet'), { recursive: true });
        await fs.writeFile(path.join(stage, '.home', '.nuget', 'NuGet', 'NuGet.Config'), nugetConfig);
        const dotnet = (env.AGENTKUBEAPP_INSTALLER_DOTNET ?? '').trim() || DEPS.dotnet;
        // NuGet's one-time migration takes a named mutex bubblewrap cannot give; it is skipped when its marker exists
        const xdg = path.join(stage, '.home', '.local', 'share');
        await fs.mkdir(path.join(xdg, 'NuGet', 'Migrations'), { recursive: true });
        await fs.writeFile(path.join(xdg, 'NuGet', 'Migrations', '1'), '');
        const dn = { XDG_DATA_HOME: xdg, DOTNET_CLI_HOME: path.join(stage, '.home'), DOTNET_NOLOGO: '1', DOTNET_SKIP_FIRST_TIME_EXPERIENCE: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_EnableWriteXorExecute: '0', NUGET_CERT_REVOCATION_MODE: 'offline', DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE: '1',
          // the installer's own project needs no workloads; resolving them would go to nuget.org directly (refused: every
          // download goes through the package checkpoint)
          MSBuildEnableWorkloadResolver: 'false', DOTNET_SKIP_WORKLOAD_INTEGRITY_CHECK: 'true' };
        await run([dotnet, 'restore', path.join(src, 'restore.csproj'), '--configfile', config, '--packages', path.join(stage, 'nuget', 'packages'), '-nologo'], stage, reg.nugetAllow, dn, 'dotnet restore', true);
        await writable(src); await fs.rm(src, { recursive: true, force: true });
      }
      // everything the install pulled in is checked too
      const resolved = await resolvedOf(stage);
      if (resolved.length > DEPS.maxPackages) throw await this.refuse(hash, m.rel, `${resolved.length} packages is more than the ${DEPS.maxPackages} the installer takes at once`, why);
      const b2 = block(resolved);
      if (b2) { if (!opts.accept) await this.dropHeld(hash, 'blocked'); throw await this.refuse(hash, m.rel, `${b2} is blocked by your organization (packages.yaml)`, why, b2); }
      const pre = new Set(locked);
      try { allowed.push(...await osvCheck(resolved.filter((x) => !pre.has(x)), fetchImpl, accept)); } catch (e) { throw await osvRefusal(e); }
      for (const junk of ['.home', '.npm-cache']) { await writable(path.join(stage, junk)); await fs.rm(path.join(stage, junk), { recursive: true, force: true }); }
      const size = await sizeOf(stage);
      if (size > DEPS.maxMb * 1048576) throw await this.refuse(hash, m.rel, `${Math.round(size / 1048576)} MB is more than the ${DEPS.maxMb} MB the installer keeps for one project`, why);
      const direct = plan.direct.map((d) => specOf(m.ecosystem, d.name, d.spec));
      const meta: PackageMeta = {
        hash, kind: 'project', npm: m.ecosystem === 'npm' ? direct : [], pip: m.ecosystem === 'pypi' ? direct : [], ...(m.ecosystem === 'nuget' ? { nuget: direct } : {}),
        installed: direct, resolved, installedAt: new Date().toISOString(), size, manifests: m.files.map((f) => (m.rel === '.' ? f.rel : `${m.rel}/${f.rel}`)), ...(allowed.length ? { advisories: allowed } : {}),
      };
      await fs.writeFile(path.join(stage, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
      const final = this.o.store.dir(hash);
      await fs.rename(stage, final).catch(async (e) => { if (await this.o.store.has(hash)) return; throw e; });
      await readOnly(final);
      await this.o.ledger.installed(hash, why, how);
      await this.o.ledger.audit({ action: 'install', id: hash, what: `${m.rel === '.' ? 'NuGet' : m.rel}: ${resolved.length} ${m.ecosystem} packages (${direct.slice(0, 3).join(', ')}${direct.length > 3 ? ' …' : ''})`, ...(by ? { by } : how.startsWith('approved by ') ? { by: how.slice('approved by '.length) } : {}) });
      this.log(`project dependencies ${hash.slice(0, 12)} installed: ${resolved.length} ${m.ecosystem} packages, ${Math.round(size / 1048576)} MB, ${Date.now() - started} ms`);
      return (await this.o.store.meta(hash)) ?? meta;
    } finally {
      if (await fs.stat(stage).then(() => true, () => false)) { await writable(stage); await fs.rm(stage, { recursive: true, force: true }); }
    }
  }

  private async refuse(hash: string, rel: string, why: string, w: InstalledWhy, pkg?: string | null): Promise<Refused> {
    // "refused: x@1 (MAL-…)": malware; "refused: x@1 (GHSA-…)": a critical or high advisory, named
    const ids = /^refused: [^(]*\(([^)]*)\)/.exec(why)?.[1] ?? '';
    const reason = /^refused:/.test(why) ? (/MAL-/.test(ids) ? 'known malware' : `a critical or high security advisory (${ids})`) : why.split('\n')[0].slice(0, 300);
    const line = pkg ? depsRefusedLine(pkg, reason) : `Project dependencies for ${rel} were not installed: ${reason}`;
    await this.o.ledger.audit({ action: 'refuse', id: hash, what: `${rel}: ${pkg ? `${pkg}: ${reason}` : reason}${w.tool ? ` (tool ${w.tool})` : ''}` });
    return new Refused(line);
  }
}

/** A copy of a read-only tree the run may change: folders made as any new folder (writable, the work folder's group),
 *  files writable by their owner and group (execute bits kept), links as they are (relative, e.g. .bin/vite). */
async function copyTree(src: string, dst: string, skip?: string): Promise<void> {
  await fs.mkdir(dst);
  for (const e of await fs.readdir(src, { withFileTypes: true })) {
    if (e.name === skip) continue;
    const s = path.join(src, e.name); const d = path.join(dst, e.name);
    if (e.isSymbolicLink()) await fs.symlink(await fs.readlink(s), d);
    else if (e.isDirectory()) await copyTree(s, d);
    else if (e.isFile()) await copyFile(s, d);
  }
}
async function copyFile(s: string, d: string): Promise<void> { await fs.copyFile(s, d); await fs.chmod(d, ((await fs.stat(s)).mode & 0o555) | 0o220); }
/** npm's record of an installed node_modules/ (what npm ci leaves). */
const HIDDEN_LOCK = '.package-lock.json';

/** "refused: x@1.0.0 (MAL-1); …" → "x@1.0.0". */
function firstRefused(msg: string): string | null { return /^refused: ([^\s(;]+)/.exec(msg)?.[1] ?? null; }
const specOf = (eco: Ecosystem, name: string, v: string) => (eco === 'npm' ? `${name}@${v}` : eco === 'pypi' ? `${name}==${v}` : `nuget:${name}@${v}`);
function specOfParts(spec: string): { ecosystem: Ecosystem; name: string } {
  if (spec.startsWith('nuget:')) return { ecosystem: 'nuget', name: spec.slice(6, spec.lastIndexOf('@')) };
  const pip = /^(.+)==/.exec(spec);
  return pip ? { ecosystem: 'pypi', name: pip[1] } : { ecosystem: 'npm', name: spec.slice(0, spec.lastIndexOf('@')) };
}
/** The organization's blocks (tools.run's deps.blocked) as the package checkpoint asks them. */
export function blockedTest(args?: DepsArgs): (ecosystem: Ecosystem, name: string) => boolean {
  const at = verifiedLookup([], cleanList(args?.blocked));
  return (e, n) => at(e, n) === 'blocked';
}
/** The organization's lists as tools.run sends them, checked. */
export function cleanList(v: unknown): Array<{ ecosystem: Ecosystem; name: string }> {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 5000).flatMap((x) => {
    const e = x && typeof x === 'object' ? (x as { ecosystem?: unknown }).ecosystem : undefined;
    const n = x && typeof x === 'object' ? (x as { name?: unknown }).name : undefined;
    const eco = e === 'pip' ? 'pypi' : e;
    return typeof eco === 'string' && (ECOSYSTEMS as readonly string[]).includes(eco) && typeof n === 'string' && n.length < 215 ? [{ ecosystem: eco as Ecosystem, name: n }] : [];
  });
}
export { packageKey, isFile };
