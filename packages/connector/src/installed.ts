// 2-3a: "Installed on this gateway". Everything a run added to this gateway lives in <data>/tools/<hash>/ (a tool's
// package set from tools.prepare, or a project's dependencies from the automatic installer, deps.ts); this file keeps what the
// folders themselves cannot (they are read-only): why each set is here, how it came (automatically or approved by someone),
// when it was last used and what the daily OSV re-check found, in <data>/packages/ledger.json, plus an audit trail
// (<data>/packages/audit.jsonl: every install, removal, refusal, approval and new advisory). packages.list answers the rows,
// with the image's own libraries as "image built-in" rows; packages.remove removes a set (the next run that needs it installs
// it again). <data>/packages is outside tools/, so a tools bundle (which replaces tools/) never loses it.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { INSTALLED_WAITING_HOW, shippedVerified, verifiedLookup, type Ecosystem, type HeldAdvisory } from '@agentkubeapp/spec';
import { osvAdvisories, PACKAGES, type Advisory, type PackageMeta, type PackageStore } from './packages.js';
import { PACKAGE_HASH, type InstalledAudit, type InstalledPackage, type InstalledRow, type InstalledWhy, type PackagesListResult } from './wire.js';

export const INSTALLED = {
  /** Audit lines kept in packages.list's answer (the file keeps all). */
  auditTail: 100,
  /** The daily re-check (and once a few minutes after start). */
  recheckMs: 24 * 60 * 60_000,
  firstCheckMs: 5 * 60_000,
  /** The image's own libraries (the standard image's paths; tests point elsewhere). */
  imageVenv: '/opt/venv',
  imageNodeLibs: '/opt/node-libs/node_modules',
} as const;

interface SetRecord { why: InstalledWhy[]; how?: string; lastUsed?: string; checkedAt?: string; advisories?: Advisory[] }
interface Ledger { sets: Record<string, SetRecord>; image?: { checkedAt?: string; advisories?: Advisory[] } }
/** A project's dependencies waiting for approval (deps.ts writes it with a copy of the manifest files). */
export interface PendingMeta {
  hash: string; ecosystem: Ecosystem; rel: string; files: string[]; direct: string[]; total: number; why: InstalledWhy[]; at: string;
  /** refused for a CRITICAL / HIGH advisory and held for the organization's Owner: what refused it (with each spec as the
   *  installer names it, for the approve-time check of exactly those pairs), the lockfile the installer made (so the approved
   *  versions are exactly these; under lock/), and the conversations whose runs hit it. */
  held?: 'advisory';
  refused?: Array<HeldAdvisory & { spec: string }>;
  lock?: string;
  sessions?: string[];
  /** held by the package checkpoint during a run (a download, no project manifest): only the pairs, approved as such. */
  pairsOnly?: boolean;
}

/** "name@1.2.3" / "name==1.2.3" / "nuget:Name@1.2.3" → its parts. */
export function specParts(spec: string): { ecosystem: Ecosystem; name: string; version: string } {
  if (spec.startsWith('nuget:')) { const s = spec.slice(6); const at = s.lastIndexOf('@'); return { ecosystem: 'nuget', name: s.slice(0, at), version: s.slice(at + 1) }; }
  const pip = /^(.+)==(.+)$/.exec(spec);
  if (pip) return { ecosystem: 'pypi', name: pip[1], version: pip[2] };
  const at = spec.lastIndexOf('@');
  return { ecosystem: 'npm', name: spec.slice(0, at), version: spec.slice(at + 1) };
}

const sameWhy = (a: InstalledWhy, b: InstalledWhy) => a.tool === b.tool && a.agent === b.agent && a.project === b.project && a.file === b.file;

export class InstalledLedger {
  private writing: Promise<unknown> = Promise.resolve();
  constructor(private o: { dataDir: string; store: PackageStore; log?: (m: string) => void; env?: Record<string, string | undefined>; fetchImpl?: typeof fetch; now?: () => Date }) {}

  get dir(): string { return path.join(this.o.dataDir, 'packages'); }
  get pendingDir(): string { return path.join(this.dir, 'pending'); }
  private now(): string { return (this.o.now?.() ?? new Date()).toISOString(); }

  async read(): Promise<Ledger> {
    try { const j = JSON.parse(await fs.readFile(path.join(this.dir, 'ledger.json'), 'utf8')) as Ledger; return j && typeof j === 'object' && j.sets ? j : { sets: {} }; } catch { return { sets: {} }; }
  }
  /** One change at a time, written whole (a temporary file, then rename). */
  change(fn: (l: Ledger) => void): Promise<void> {
    const run = this.writing.catch(() => undefined).then(async () => {
      const l = await this.read();
      fn(l);
      await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
      const tmp = path.join(this.dir, `.ledger-${process.pid}-${Date.now()}.json`);
      await fs.writeFile(tmp, JSON.stringify(l, null, 2) + '\n', { mode: 0o600 });
      await fs.rename(tmp, path.join(this.dir, 'ledger.json'));
    });
    this.writing = run;
    return run;
  }

  /** One audit line (the trail is append-only). */
  async audit(e: Omit<InstalledAudit, 'at'>): Promise<void> {
    const line = JSON.stringify({ at: this.now(), ...e });
    this.o.log?.(`packages: ${e.action} ${e.what}${e.by ? ` (by ${e.by})` : ''}`);
    try { await fs.mkdir(this.dir, { recursive: true, mode: 0o700 }); await fs.appendFile(path.join(this.dir, 'audit.jsonl'), line + '\n', { mode: 0o600 }); } catch { /* logged above */ }
  }
  async auditTail(n: number = INSTALLED.auditTail): Promise<InstalledAudit[]> {
    try { return (await fs.readFile(path.join(this.dir, 'audit.jsonl'), 'utf8')).trim().split('\n').filter(Boolean).slice(-n).map((l) => JSON.parse(l) as InstalledAudit); } catch { return []; }
  }

  /** A set was installed (or is used again by another tool or project): why, and how. */
  async installed(hash: string, why: InstalledWhy | null, how?: string): Promise<void> {
    await this.change((l) => {
      const r = (l.sets[hash] ??= { why: [] });
      if (why && !r.why.some((w) => sameWhy(w, why))) r.why.push(why);
      if (how && !r.how) r.how = how;
      r.lastUsed = this.now();
    });
  }
  async used(hash: string, why?: InstalledWhy | null): Promise<void> { await this.installed(hash, why ?? null); }
  async forget(hash: string): Promise<void> { await this.change((l) => { delete l.sets[hash]; }); }

  async pending(): Promise<PendingMeta[]> {
    const out: PendingMeta[] = [];
    for (const e of (await fs.readdir(this.pendingDir).catch(() => [] as string[])).sort()) {
      if (!PACKAGE_HASH.test(e)) continue;
      try { out.push(JSON.parse(await fs.readFile(path.join(this.pendingDir, e, 'pending.json'), 'utf8')) as PendingMeta); } catch { /* half written */ }
    }
    return out;
  }

  /** The image's own libraries: Python's venv and the Node libraries, as specs. */
  async imageSpecs(): Promise<{ pypi: string[]; npm: string[] }> {
    const env = this.o.env ?? process.env;
    const venv = env.AGENTKUBEAPP_IMAGE_VENV ?? INSTALLED.imageVenv;
    const libs = env.AGENTKUBEAPP_IMAGE_NODE_LIBS ?? INSTALLED.imageNodeLibs;
    const pypi: string[] = []; const npm: string[] = [];
    const lib = path.join(venv, 'lib');
    for (const py of await fs.readdir(lib).catch(() => [] as string[])) {
      for (const e of await fs.readdir(path.join(lib, py, 'site-packages')).catch(() => [] as string[])) {
        const m = /^(.+)-([^-]+)\.dist-info$/.exec(e);
        if (m && m[1] !== 'pip') pypi.push(`${m[1]}==${m[2]}`);
      }
    }
    const pkgAt = async (d: string) => { try { const j = JSON.parse(await fs.readFile(path.join(d, 'package.json'), 'utf8')) as { name?: string; version?: string }; if (j.name && j.version) npm.push(`${j.name}@${j.version}`); } catch { /* not a package */ } };
    for (const e of await fs.readdir(libs).catch(() => [] as string[])) {
      if (e.startsWith('.')) continue;
      if (e.startsWith('@')) { for (const s of await fs.readdir(path.join(libs, e)).catch(() => [] as string[])) await pkgAt(path.join(libs, e, s)); }
      else await pkgAt(path.join(libs, e));
    }
    return { pypi: pypi.sort(), npm: npm.sort() };
  }

  /** packages.list: installed sets, sets waiting for approval and the image's own libraries, newest first. `inUse`: sets an
   *  open conversation has mounted (not removable now). */
  async list(inUse: Set<string> = new Set()): Promise<PackagesListResult> {
    const l = await this.read();
    const verified = verifiedLookup(shippedVerified());
    const pkg = (spec: string, direct: boolean): InstalledPackage => { const p = specParts(spec); const v = verified(p.ecosystem, p.name); return { ...p, direct, verified: v === 'blocked' ? 'unlisted' : v }; };
    const rows: InstalledRow[] = [];
    const all: PackagesListResult['all'] = [];
    for (const m of await this.o.store.metas()) {
      const rec = l.sets[m.hash] ?? { why: [] };
      const direct = [...m.npm, ...m.pip, ...(m.nuget ?? [])];
      const known = new Set((m.advisories ?? []).map((a) => `${a.id}|${a.package}`));
      const st = await fs.stat(this.o.store.dir(m.hash)).catch(() => null);
      rows.push({
        id: m.hash, kind: m.kind ?? 'tool', state: 'installed', packages: direct.map((s) => pkg(s, true)), total: Math.max(m.resolved.length, direct.length),
        why: rec.why, installedAt: m.installedAt, how: rec.how ?? 'automatically', checkedAt: rec.checkedAt ?? null,
        advisories: (rec.advisories ?? []).filter((a) => !known.has(`${a.id}|${a.package}`)), size: m.size,
        lastUsed: rec.lastUsed ?? (st ? new Date(st.mtimeMs).toISOString() : null), removable: !inUse.has(m.hash),
        ...(m.advisories?.length ? { atInstall: m.advisories } : {}),
      });
      for (const s of new Set([...m.resolved, ...direct])) { const p = specParts(s); all.push({ ecosystem: p.ecosystem, name: p.name, version: p.version, row: m.hash }); }
    }
    for (const p of await this.pending()) {
      rows.push({
        id: p.hash, kind: 'project', state: 'pending', packages: p.direct.map((s) => pkg(s, true)), total: p.total, why: p.why, installedAt: null, how: INSTALLED_WAITING_HOW, checkedAt: null, advisories: [], size: null, lastUsed: null, removable: true,
        // held for the Owner: what refused it (without the installer's own spec form) and the conversations it came from
        ...(p.held ? { held: p.held, refused: (p.refused ?? []).map(({ spec: _s, ...a }) => a), sessions: p.sessions ?? [] } : {}),
      });
    }
    rows.sort((a, b) => (b.installedAt ?? '9').localeCompare(a.installedAt ?? '9'));
    const img = await this.imageSpecs();
    for (const [eco, specs, label] of [['pypi', img.pypi, 'Python'], ['npm', img.npm, 'Node']] as const) {
      if (!specs.length) continue;
      const id = `image:${eco}`;
      rows.push({
        id, kind: 'image', state: 'installed', packages: specs.map((s) => pkg(s, true)), total: specs.length, why: [{ file: `${label} libraries in the image` }], installedAt: null, how: 'in the image',
        checkedAt: l.image?.checkedAt ?? null, advisories: (l.image?.advisories ?? []).filter((a) => specs.includes(a.package)), size: null, lastUsed: null, removable: false,
      });
      for (const s of specs) { const p = specParts(s); all.push({ ecosystem: p.ecosystem, name: p.name, version: p.version, row: id }); }
    }
    return { rows, audit: await this.auditTail(), all };
  }

  /** The daily re-check: every installed package (and the image's) against OSV; advisories new since install are kept on the
   *  row (the Installed list and Monitor show them) and audited once. OSV out of reach: tried again next time. */
  async recheck(): Promise<number> {
    const metas = await this.o.store.metas();
    const img = await this.imageSpecs();
    const specs = [...new Set([...metas.flatMap((m) => [...m.resolved, ...(m.nuget ?? [])]), ...img.pypi, ...img.npm])];
    if (!specs.length) return 0;
    let found: Advisory[];
    try { found = await osvAdvisories(specs, this.o.fetchImpl ?? fetch); } catch (e) { this.o.log?.(`packages: the daily advisory check could not reach OSV (${(e as Error).message}); trying again later`); return 0; }
    const at = this.now();
    let fresh = 0;
    const before = await this.read();
    const seen = new Set([...Object.values(before.sets).flatMap((r) => (r.advisories ?? []).map((a) => `${a.id}|${a.package}`)), ...(before.image?.advisories ?? []).map((a) => `${a.id}|${a.package}`)]);
    await this.change((l) => {
      for (const m of metas) {
        const mine = new Set([...m.resolved, ...(m.nuget ?? [])]);
        const known = new Set((m.advisories ?? []).map((a) => `${a.id}|${a.package}`));
        const r = (l.sets[m.hash] ??= { why: [] });
        r.checkedAt = at;
        r.advisories = found.filter((a) => mine.has(a.package) && !known.has(`${a.id}|${a.package}`));
      }
      const imgSet = new Set([...img.pypi, ...img.npm]);
      l.image = { checkedAt: at, advisories: found.filter((a) => imgSet.has(a.package)) };
    });
    for (const a of found) if (!seen.has(`${a.id}|${a.package}`)) {
      const inSet = metas.find((m) => m.resolved.includes(a.package) || (m.nuget ?? []).includes(a.package));
      if (inSet && (inSet.advisories ?? []).some((x) => x.id === a.id && x.package === a.package)) continue;
      fresh++;
      await this.audit({ action: 'advisory', id: inSet?.hash ?? 'image', what: `${a.package}: ${a.id} (${a.severity})` });
    }
    this.o.log?.(`packages: advisory check of ${specs.length} packages done, ${fresh} new`);
    return fresh;
  }

  /** Re-checks daily (first a few minutes after start). Returns a stop function. */
  start(): () => void {
    const run = () => void this.recheck().catch((e) => this.o.log?.(`packages: advisory check failed: ${(e as Error).message}`));
    const first = setTimeout(run, INSTALLED.firstCheckMs); first.unref?.();
    const t = setInterval(run, INSTALLED.recheckMs); t.unref?.();
    return () => { clearTimeout(first); clearInterval(t); };
  }
}

/** PACKAGES re-exported for the sweep's day length (main.ts). */
export const PACKAGE_DAY_MS = PACKAGES.dayMs;
/** A set's meta as a short "what" (for audit lines). */
export const whatOf = (m: Pick<PackageMeta, 'npm' | 'pip' | 'nuget' | 'resolved'>) => {
  const d = [...m.npm, ...m.pip, ...(m.nuget ?? [])];
  return `${d.slice(0, 3).join(', ')}${d.length > 3 ? ` +${d.length - 3}` : ''}${m.resolved.length > d.length ? ` (${m.resolved.length} in all)` : ''}`;
};
