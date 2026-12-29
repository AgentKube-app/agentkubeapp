// The package checkpoint: the only way from a sandbox to a package registry. Tools, skills' tools and the gateway's own
// installers install packages as a developer does (npm install, pip install, dotnet restore, npx); every package they
// download goes through here and is checked with the installer's rules before a byte of it reaches them:
//   - malware, and a package the organization blocks (packages.yaml): always refused;
//   - a CRITICAL / HIGH advisory: refused and HELD for the organization's Owner (recorded for this run, so the run asks for
//     the approval in the Inbox); an exact package@version + advisory pair the Owner approved passes;
//   - below HIGH, and clean: passes (the advisories are kept with the verdict and shown in the Installed list's Checks);
//   - the advisory check out of reach: refused (fail closed), saying why.
// It is a registry front served by the sandbox's own proxy (proxy.ts) at http://registry.agentkube.internal/ (never a
// listener of its own): /npm/ (registry.npmjs.org), /pypi/ (pypi.org's simple index, files from files.pythonhosted.org)
// and /nuget/ (api.nuget.org). Runs are pointed at it (npm_config_registry, PIP_INDEX_URL, the installer's nuget.config);
// the real registry hosts are refused on every CONNECT. Metadata (packuments, index pages) passes; every download names
// one exact package and version. Clean downloads are kept on the gateway, so the next fetch is instant.
// Not covered here: a scope mapped to another registry (an organization's own), reached only when the tool lists its host.
import { createHash, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { AdvisoryRefusal, osvCheckAllowed, pairOf, type Advisory, type RefusedAdvisory } from './packages.js';

export const FRONT_HOST = 'registry.agentkube.internal';
export const FRONT = `http://${FRONT_HOST}`;
/** The public registries, reachable from a sandbox only through the front. */
export const REGISTRY_HOSTS = ['registry.npmjs.org', 'pypi.org', 'files.pythonhosted.org', 'api.nuget.org'] as const;
export const isRegistryHost = (h: string): boolean => (REGISTRY_HOSTS as readonly string[]).includes(h.toLowerCase().replace(/\.$/, ''));
/** What the proxy answers a sandbox that goes to a registry directly. */
export const REGISTRY_DIRECT = 'packages are fetched through the gateway\'s package check (its registry front), not directly';

/** The run's view of the checkpoint: the organization's blocks, the pairs this run may accept (an installer's approval),
 *  and what it held and refused (the run asks for the approval with them). */
export interface FrontRun {
  blocked?: (ecosystem: 'npm' | 'pypi' | 'nuget', name: string) => boolean;
  accept?: ReadonlySet<string>;
  held: RefusedAdvisory[];
  refused: string[];
}
export const newFrontRun = (o: Partial<Pick<FrontRun, 'blocked' | 'accept'>> = {}): FrontRun => ({ held: [], refused: [], ...o });

/** A download's package: npm "name@1.2.3", pip "name==1.2.3", NuGet "nuget:Id@1.2.3"; null when the path names none. */
export function downloadSpec(pathname: string): { spec: string; ecosystem: 'npm' | 'pypi' | 'nuget'; name: string; upstream: string } | null {
  let m = /^\/npm\/((?:@[^/]+\/)?[^/@]+)\/-\/([^/]+)\.tgz$/.exec(pathname);
  if (m) {
    const name = decodeURIComponent(m[1]);
    const base = name.slice(name.lastIndexOf('/') + 1);
    const file = decodeURIComponent(m[2]);
    if (!file.startsWith(`${base}-`)) return null;
    const version = file.slice(base.length + 1);
    if (!/^\d+\.\d+\.\d+[0-9A-Za-z.+-]*$/.test(version)) return null;
    return { spec: `${name}@${version}`, ecosystem: 'npm', name, upstream: pathname.slice('/npm/'.length) };
  }
  m = /^\/pypi\/files\/(.+\/([^/]+))$/.exec(pathname);
  if (m) {
    const file = decodeURIComponent(m[2]);
    // a wheel: {dist}-{version}(-{build})?-{python}-{abi}-{platform}.whl; an sdist: {name}-{version}.tar.gz / .zip
    const w = /^([A-Za-z0-9_.]+)-([0-9][^-]*)-(?:[^-]+-)?[^-]+-[^-]+-[^-]+\.whl$/.exec(file);
    const s = w ? null : /^(.+)-([0-9][^-]*)\.(?:tar\.gz|zip)$/.exec(file);
    const hit = w ?? s;
    if (!hit) return null;
    const name = hit[1].toLowerCase().replace(/[-_.]+/g, '-');
    return { spec: `${name}==${hit[2]}`, ecosystem: 'pypi', name, upstream: m[1] };
  }
  m = /^\/nuget\/(v3-flatcontainer\/([^/]+)\/([^/]+)\/[^/]+\.nupkg)$/.exec(pathname);
  if (m) return { spec: `nuget:${decodeURIComponent(m[2])}@${decodeURIComponent(m[3])}`, ecosystem: 'nuget', name: decodeURIComponent(m[2]), upstream: m[1] };
  return null;
}

/** One package's verdict, kept: what OSV said (the HIGH / CRITICAL pairs, malware) and the advisories below HIGH. */
interface Verdict { at: number; refused: RefusedAdvisory[]; malware: boolean; allowed: Advisory[] }
export type Decision = { ok: true; allowed: Advisory[] } | { ok: false; status: number; reason: string; held?: RefusedAdvisory[] };

export interface RegistryGateOptions {
  dataDir: string;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  log?: (m: string) => void;
  /** A clean verdict is checked again after this long (the daily re-check's rhythm). */
  verdictMs?: number;
}

export class RegistryGate {
  private verdicts = new Map<string, Verdict>();
  private loading: Promise<void> | null = null;
  private inflight = new Map<string, Promise<Verdict>>();
  private approved: Map<string, { by: string; at: string; token: string }> | null = null;
  constructor(private o: RegistryGateOptions) {}
  private get dir() { return path.join(this.o.dataDir, 'packages'); }
  private get fetch() { return this.o.fetchImpl ?? fetch; }
  private log(m: string) { this.o.log?.(m); }
  upstream() {
    const env = this.o.env ?? process.env;
    return {
      npm: ((env.AGENTKUBEAPP_NPM_REGISTRY ?? '').trim() || 'https://registry.npmjs.org/').replace(/\/*$/, '/'),
      pypi: ((env.AGENTKUBEAPP_PIP_INDEX ?? '').trim() || 'https://pypi.org/simple').replace(/\/*$/, '/'),
      pypiFiles: 'https://files.pythonhosted.org/',
      nuget: 'https://api.nuget.org/',
    };
  }

  // ---- approved pairs: written only by the run again after the Owner's approval in the Inbox ------------------------
  private async loadApproved(): Promise<Map<string, { by: string; at: string; token: string }>> {
    if (this.approved) return this.approved;
    const raw = await fs.readFile(path.join(this.dir, 'approved.json'), 'utf8').then((t) => JSON.parse(t) as Array<{ pair: string; by: string; at: string; token: string }>, () => []);
    this.approved = new Map(raw.filter((x) => x && typeof x.pair === 'string').map((x) => [x.pair, { by: x.by, at: x.at, token: x.token }]));
    return this.approved;
  }
  /** The pairs ("<spec>|<advisory id>") the Owner approved. */
  async approvedPairs(): Promise<Set<string>> { return new Set((await this.loadApproved()).keys()); }
  /** Who approved this advisory for this package and version, or null. */
  async approverOf(spec: string, id: string): Promise<string | null> { return (await this.loadApproved()).get(pairOf(spec, id))?.by ?? null; }
  /** Records the pairs of a held set as approved by `by` (only called for the run again carrying the Inbox's approval). */
  async approve(pairs: Array<Pick<RefusedAdvisory, 'spec' | 'id'>>, by: string, token: string): Promise<void> {
    const m = await this.loadApproved();
    const at = new Date().toISOString();
    for (const p of pairs) for (const k of [`${p.spec}|${p.id}`, pairOf(p.spec, p.id)]) if (!m.has(k)) m.set(k, { by, at, token });
    await this.writeJson('approved.json', [...m].map(([pair, v]) => ({ pair, ...v })));
  }

  // ---- verdicts -------------------------------------------------------------------------------------------------------
  private async loadVerdicts(): Promise<void> {
    this.loading ??= fs.readFile(path.join(this.dir, 'verdicts.json'), 'utf8').then((t) => { for (const [k, v] of Object.entries(JSON.parse(t) as Record<string, Verdict>)) this.verdicts.set(k, v); }, () => undefined);
    await this.loading;
  }
  private async verdictOf(spec: string): Promise<Verdict> {
    await this.loadVerdicts();
    const kept = this.verdicts.get(spec);
    if (kept && Date.now() - kept.at < (this.o.verdictMs ?? 24 * 60 * 60_000)) return kept;
    const running = this.inflight.get(spec);
    if (running) return running;
    const p = (async () => {
      let v: Verdict;
      try { v = { at: Date.now(), refused: [], malware: false, allowed: await osvCheckAllowed([spec], this.fetch) }; }
      catch (e) {
        if (!(e instanceof AdvisoryRefusal)) throw e;
        v = { at: Date.now(), refused: e.refused, malware: e.malware, allowed: [] };
      }
      this.verdicts.set(spec, v);
      await this.writeJson('verdicts.json', Object.fromEntries(this.verdicts)).catch(() => undefined);
      return v;
    })().finally(() => this.inflight.delete(spec));
    this.inflight.set(spec, p);
    return p;
  }
  /** The decision for one download in this run. Never throws: an unreachable advisory check refuses. */
  async decide(d: { spec: string; ecosystem: 'npm' | 'pypi' | 'nuget'; name: string }, run: FrontRun): Promise<Decision> {
    if (run.blocked?.(d.ecosystem, d.name)) return { ok: false, status: 403, reason: `${d.spec} is blocked by your organization (packages.yaml)` };
    let v: Verdict;
    try { v = await this.verdictOf(d.spec); }
    catch (e) { return { ok: false, status: 503, reason: `${d.spec}: the advisory check could not be reached (${(e as Error).message.slice(0, 160)}); nothing unchecked is downloaded, try again` }; }
    if (v.malware) return { ok: false, status: 403, reason: `${d.spec} is known malware` };
    const approved = await this.approvedPairs();
    const open = v.refused.filter((a) => !run.accept?.has(`${a.spec}|${a.id}`) && !approved.has(`${a.spec}|${a.id}`));
    if (open.length) return { ok: false, status: 403, reason: `${d.spec} is held for your organization's Owner: ${open.map((a) => `${a.id} (${a.severity})`).join(', ')}`, held: open };
    return { ok: true, allowed: [...v.allowed, ...v.refused.map((a) => ({ id: a.id, severity: a.severity, package: a.spec }))] };
  }

  // ---- the front itself -----------------------------------------------------------------------------------------------
  /** One request to http://registry.agentkube.internal/… from a sandbox (through its proxy). */
  async handle(req: http.IncomingMessage, res: http.ServerResponse, url: URL, run: FrontRun): Promise<void> {
    const send = (status: number, body: string | Buffer, type = 'text/plain; charset=utf-8') => { if (!res.headersSent) res.writeHead(status, { 'content-type': type, 'content-length': Buffer.byteLength(body) }); res.end(body); };
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') { send(404, 'not here: the gateway\'s registry front serves downloads only'); return; }
      const p = decodeURIComponentSafe(url.pathname);
      if (p === null) { send(400, 'bad path'); return; }
      const dl = downloadSpec(url.pathname);
      if (dl) {
        const dec = await this.decide(dl, run);
        if (!dec.ok) {
          if (dec.held) for (const a of dec.held) if (!run.held.some((x) => x.spec === a.spec && x.id === a.id)) run.held.push(a);
          if (!run.refused.includes(dec.reason)) run.refused.push(dec.reason);
          this.log(`package check: refused ${dl.spec}: ${dec.reason}`);
          send(dec.status, `${dec.reason}\n`);
          return;
        }
        const up = this.upstream();
        const target = dl.ecosystem === 'npm' ? up.npm + dl.upstream : dl.ecosystem === 'pypi' ? up.pypiFiles + dl.upstream : up.nuget + dl.upstream;
        const body = await this.file(target);
        if (!body) { send(502, `could not download ${dl.spec}\n`); return; }
        send(200, body, 'application/octet-stream');
        return;
      }
      if (url.pathname.startsWith('/npm/')) { await this.npmMeta(url, req, send); return; }
      if (url.pathname.startsWith('/pypi/simple/')) { await this.pypiMeta(url, send); return; }
      // a wheel's own metadata file (PEP 658: <file>.metadata), which pip reads before choosing: metadata, it passes
      if (/^\/pypi\/files\/.+\.(whl|tar\.gz|zip)\.metadata$/.test(url.pathname)) {
        const r = await this.fetch(this.upstream().pypiFiles + url.pathname.slice('/pypi/files/'.length), { signal: AbortSignal.timeout(60_000) });
        send(r.status, Buffer.from(await r.arrayBuffer()), 'text/plain; charset=utf-8');
        return;
      }
      if (url.pathname.startsWith('/nuget/')) { await this.nugetMeta(url, send); return; }
      send(404, 'not a package registry path');
    } catch (e) {
      send(502, `the gateway's registry front: ${(e as Error).message.slice(0, 200)}\n`);
    }
  }

  /** A download, from the gateway's cache or the registry (then kept). */
  private async file(target: string): Promise<Buffer | null> {
    const key = createHash('sha256').update(target).digest('hex');
    const at = path.join(this.dir, 'files', key.slice(0, 2), key);
    const kept = await fs.readFile(at).catch(() => null);
    if (kept) return kept;
    const r = await this.fetch(target, { signal: AbortSignal.timeout(120_000) });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    await fs.mkdir(path.dirname(at), { recursive: true, mode: 0o700 });
    const tmp = `${at}.${randomBytes(4).toString('hex')}`;
    await fs.writeFile(tmp, buf, { mode: 0o600 }); await fs.rename(tmp, at).catch(() => fs.rm(tmp, { force: true }));
    return buf;
  }

  /** npm metadata passes; a version whose tarball is not on the registry itself is dropped (npm fetches the registry's own
   *  tarballs through the configured registry, so they reach the front). */
  private async npmMeta(url: URL, req: http.IncomingMessage, send: (s: number, b: string | Buffer, t?: string) => void): Promise<void> {
    const up = this.upstream();
    const r = await this.fetch(up.npm + url.pathname.slice('/npm/'.length) + url.search, { headers: { accept: String(req.headers.accept ?? 'application/json') }, signal: AbortSignal.timeout(60_000) });
    const text = await r.text();
    if (!r.ok) { send(r.status, text, r.headers.get('content-type') ?? 'application/json'); return; }
    let doc: { versions?: Record<string, { dist?: { tarball?: string } }> } | null = null;
    try { doc = JSON.parse(text); } catch { send(502, 'the registry answered something that is not JSON'); return; }
    const host = new URL(up.npm).host;
    for (const [v, m] of Object.entries(doc?.versions ?? {})) {
      const t = m?.dist?.tarball;
      let ok = false;
      try { ok = !!t && new URL(t).host === host; } catch { ok = false; }
      if (!ok) delete doc!.versions![v];
    }
    send(200, JSON.stringify(doc), r.headers.get('content-type') ?? 'application/json');
  }

  /** PyPI's simple index (JSON): the files point back to the front; a file anywhere else is dropped. */
  private async pypiMeta(url: URL, send: (s: number, b: string | Buffer, t?: string) => void): Promise<void> {
    const up = this.upstream();
    const r = await this.fetch(up.pypi + url.pathname.slice('/pypi/simple/'.length), { headers: { accept: 'application/vnd.pypi.simple.v1+json' }, signal: AbortSignal.timeout(60_000) });
    const text = await r.text();
    if (!r.ok) { send(r.status, text); return; }
    let doc: { files?: Array<{ url?: string }> };
    try { doc = JSON.parse(text); } catch { send(502, 'the index answered something that is not JSON'); return; }
    const files = new URL(up.pypiFiles);
    doc.files = (doc.files ?? []).flatMap((f) => {
      try { const u = new URL(String(f.url), up.pypi); return u.host === files.host ? [{ ...f, url: `${FRONT}/pypi/files${u.pathname}${u.hash}` }] : []; } catch { return []; }
    });
    send(200, JSON.stringify(doc), 'application/vnd.pypi.simple.v1+json');
  }

  /** NuGet's service index and registration pages: every api.nuget.org address points back to the front. */
  private async nugetMeta(url: URL, send: (s: number, b: string | Buffer, t?: string) => void): Promise<void> {
    const up = this.upstream();
    const r = await this.fetch(up.nuget + url.pathname.slice('/nuget/'.length) + url.search, { signal: AbortSignal.timeout(60_000) });
    const text = await r.text();
    if (!r.ok) { send(r.status, text); return; }
    let body = text.split(up.nuget).join(`${FRONT}/nuget/`);
    // the service index: NuGet takes repository signatures only over HTTPS, so that (optional) resource is left out; the
    // packages themselves keep their signatures
    if (/^\/nuget\/v3\/index\.json$/.test(url.pathname)) {
      try {
        const doc = JSON.parse(body) as { resources?: Array<Record<string, unknown>> };
        doc.resources = (doc.resources ?? []).filter((x) => !String(x['@type'] ?? '').startsWith('RepositorySignatures'));
        body = JSON.stringify(doc);
      } catch { send(502, 'the service index is not JSON'); return; }
    }
    send(200, body, r.headers.get('content-type') ?? 'application/json');
  }

  private async writeJson(name: string, v: unknown): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    const f = path.join(this.dir, name);
    const tmp = `${f}.${randomBytes(4).toString('hex')}`;
    await fs.writeFile(tmp, JSON.stringify(v), { mode: 0o600 });
    await fs.rename(tmp, f);
  }
}

function decodeURIComponentSafe(s: string): string | null { try { return decodeURIComponent(s); } catch { return null; } }

/** The variables that point a run's package managers at the front (npm, npx, yarn and pnpm read npm_config_registry;
 *  pip reads PIP_INDEX_URL and trusts the front's plain-HTTP address, which only the run's own proxy serves). */
export function frontEnv(): Record<string, string> {
  return {
    npm_config_registry: `${FRONT}/npm/`, NPM_CONFIG_REGISTRY: `${FRONT}/npm/`,
    PIP_INDEX_URL: `${FRONT}/pypi/simple/`, PIP_TRUSTED_HOST: FRONT_HOST,
    UV_INDEX_URL: `${FRONT}/pypi/simple/`, UV_INSECURE_HOST: FRONT_HOST,
  };
}
