// Step 2, work package 2-3a: the verified package list and the "Installed on this gateway"
// words. One source for the gateway (it flags packages that are not on the list and refuses blocked ones), the hosted side
// (the VerifiedPackages interface: shipped list + the organization's packages.yaml + a later catalog), the builder (it
// prefers these packages), the console's Installed list and `aka gateway packages`.
//
// The shipped list is VERIFIED_PACKAGES_YAML below: plain YAML, one entry per package with a note. To add a verified
// package: add `- name: <registry name>` with a `note:` under its ecosystem, keep the list sorted, run the spec tests
// (verified-packages.test.ts checks the shape). A verified package still installs only at an exact version and only after
// the OSV check: "verified" says the package itself is a known, maintained one (not a typosquat), never that every
// version is safe.
import YAML from 'yaml';
import { NEEDS_CONSOLE } from './ways-in.js';

export const ECOSYSTEMS = ['npm', 'pypi', 'nuget'] as const;
export type Ecosystem = (typeof ECOSYSTEMS)[number];
/** OSV's ecosystem names. */
export const OSV_ECOSYSTEM: Record<Ecosystem, string> = { npm: 'npm', pypi: 'PyPI', nuget: 'NuGet' };
/** How each ecosystem is shown (the Installed list's "What", `aka gateway packages`). */
export const ECOSYSTEM_LABEL: Record<Ecosystem, string> = { npm: 'npm', pypi: 'pip', nuget: 'NuGet' };

/** Where an entry came from: the list shipped with AgentKubeApp, the organization's packages.yaml, or a catalog (later). */
export type VerifiedSource = 'shipped' | 'org' | 'catalog';
export interface VerifiedEntry { ecosystem: Ecosystem; name: string; note?: string; source: VerifiedSource }

/** The automatic dependency installer's setting: install project dependencies at once, only after someone approves
 *  them on the Installed list, or never. */
export const DEPS_MODES = ['auto', 'approve', 'off'] as const;
export type DepsMode = (typeof DEPS_MODES)[number];
export const DEPS_MODE_LABEL: Record<DepsMode, string> = { auto: 'automatic', approve: 'after approval', off: 'off' };
export const isDepsMode = (v: unknown): v is DepsMode => typeof v === 'string' && (DEPS_MODES as readonly string[]).includes(v);

/** A package name as its registry compares it: npm as written (lower case by rule), PyPI by PEP 503, NuGet case-insensitive. */
export function packageKey(ecosystem: Ecosystem, name: string): string {
  const n = name.trim();
  if (ecosystem === 'pypi') return `pypi:${n.toLowerCase().replace(/[-_.]+/g, '-')}`;
  return `${ecosystem}:${n.toLowerCase()}`;
}

/** The organization's packages.yaml (the org plug), or the shipped list: entries, blocks and the installer's setting. */
export interface VerifiedFile { entries: VerifiedEntry[]; blocked: Array<{ ecosystem: Ecosystem; name: string; note?: string }>; dependencies?: DepsMode; problems: string[] }

const isEco = (k: string): k is Ecosystem => (ECOSYSTEMS as readonly string[]).includes(k);
/** `pip` and `pypi` are the same ecosystem in a file. */
const ecoOf = (k: string): Ecosystem | null => (k === 'pip' ? 'pypi' : isEco(k) ? k : null);
const NAME = /^(@[A-Za-z0-9][A-Za-z0-9._-]*\/)?[A-Za-z0-9][A-Za-z0-9._-]{0,213}$/;

function entriesOf(v: unknown, where: string, problems: string[]): Array<{ ecosystem: Ecosystem; name: string; note?: string }> {
  const out: Array<{ ecosystem: Ecosystem; name: string; note?: string }> = [];
  if (v === undefined || v === null) return out;
  if (typeof v !== 'object' || Array.isArray(v)) { problems.push(`${where}: expected npm:, pypi: and nuget: lists`); return out; }
  for (const [k, list] of Object.entries(v as Record<string, unknown>)) {
    const eco = ecoOf(k);
    if (!eco) { problems.push(`${where}: unknown ecosystem "${k}" (npm, pypi or nuget)`); continue; }
    if (!Array.isArray(list)) { problems.push(`${where}.${k}: expected a list`); continue; }
    for (const x of list) {
      const name = typeof x === 'string' ? x : x && typeof x === 'object' ? (x as { name?: unknown }).name : undefined;
      const note = x && typeof x === 'object' ? (x as { note?: unknown }).note : undefined;
      if (typeof name !== 'string' || !NAME.test(name.trim())) { problems.push(`${where}.${k}: "${String(name).slice(0, 60)}" is not a package name`); continue; }
      out.push({ ecosystem: eco, name: name.trim(), ...(typeof note === 'string' && note.trim() ? { note: note.trim() } : {}) });
    }
  }
  return out;
}

/** Reads a verified list. The shipped file has the ecosystems at the top; packages.yaml has them under `verified:`, plus
 *  `blocked:` and `dependencies:`. Problems are reported, never thrown: a bad line is left out. */
export function parseVerifiedFile(text: string | null | undefined, source: VerifiedSource): VerifiedFile {
  const problems: string[] = [];
  if (!text || !text.trim()) return { entries: [], blocked: [], problems };
  let raw: unknown;
  try { raw = YAML.parse(text); } catch (e) { return { entries: [], blocked: [], problems: [`not valid YAML: ${(e as Error).message.split('\n')[0]}`] }; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { entries: [], blocked: [], problems: ['expected a mapping'] };
  const o = raw as Record<string, unknown>;
  const top = source === 'shipped' ? Object.fromEntries(Object.entries(o).filter(([k]) => ecoOf(k))) : o.verified;
  const entries = entriesOf(top, source === 'shipped' ? 'list' : 'verified', problems).map((e) => ({ ...e, source }));
  const blocked = source === 'shipped' ? [] : entriesOf(o.blocked, 'blocked', problems);
  let dependencies: DepsMode | undefined;
  if (o.dependencies !== undefined) { if (isDepsMode(o.dependencies)) dependencies = o.dependencies; else problems.push('dependencies: auto, approve or off'); }
  return { entries, blocked, ...(dependencies ? { dependencies } : {}), problems };
}

/** The organization's file in its repository. */
export const PACKAGES_YAML = 'packages.yaml';

/** packages.yaml with `dependencies:` set to `mode`, the rest of the file kept (comments too). */
export function withDepsMode(text: string | null | undefined, mode: DepsMode): string {
  const doc = text && text.trim() ? YAML.parseDocument(text) : new YAML.Document({});
  if (!doc.contents || !YAML.isMap(doc.contents)) return `${PACKAGES_YAML_HEAD}dependencies: ${mode}\n`;
  doc.set('dependencies', mode);
  const out = doc.toString();
  return text && text.trim() ? out : `${PACKAGES_YAML_HEAD}${out}`;
}
const PACKAGES_YAML_HEAD = '# The organization\'s package rules (Settings › Engine and gateway › Installed, aka gateway packages).\n# dependencies: auto | approve | off  ·  verified: {npm: [], pypi: [], nuget: []}  ·  blocked: {npm: [], pypi: [], nuget: []}\n';

// ---- the shipped list ----------------------------------------------------------------------------------------------

/** The verified packages shipped with AgentKubeApp: well-known, maintained packages a tool or an app commonly needs. */
export const VERIFIED_PACKAGES_YAML = `# AgentKubeApp's verified package list (VerifiedPackages, the shipped plug).
# The builder prefers these; anything else still installs after the OSV check, flagged "not on the verified list".
# Exact versions and the OSV check apply to every package, verified or not. Add an entry with a note; keep each list sorted.
npm:
  - { name: "@types/node", note: "Node's type definitions" }
  - { name: "@types/react", note: "React's type definitions" }
  - { name: "@types/react-dom", note: "React DOM's type definitions" }
  - { name: "@vitejs/plugin-react", note: "Vite's React plugin" }
  - { name: axios, note: HTTP client }
  - { name: cheerio, note: HTML parsing }
  - { name: csv-parse, note: CSV reading }
  - { name: csv-stringify, note: CSV writing }
  - { name: date-fns, note: dates }
  - { name: docx, note: Word documents (in the image) }
  - { name: esbuild, note: bundler }
  - { name: exceljs, note: Excel workbooks (in the image) }
  - { name: jszip, note: zip files }
  - { name: lodash, note: utilities }
  - { name: marked, note: Markdown to HTML }
  - { name: pdf-lib, note: PDF documents (in the image) }
  - { name: react, note: UI library }
  - { name: react-dom, note: React for the browser }
  - { name: sharp, note: images (prebuilt binaries) }
  - { name: typescript, note: TypeScript compiler }
  - { name: vite, note: build tool for React and web apps }
  - { name: vitest, note: test runner }
  - { name: xlsx, note: spreadsheets }
  - { name: yaml, note: YAML }
  - { name: zod, note: validation }
pypi:
  - { name: beautifulsoup4, note: HTML parsing }
  - { name: cairosvg, note: SVG rendering (in the image) }
  - { name: jinja2, note: templates }
  - { name: lxml, note: XML and HTML }
  - { name: markdown, note: Markdown to HTML }
  - { name: matplotlib, note: charts (in the image) }
  - { name: msal, note: Microsoft sign-in (in the image) }
  - { name: numpy, note: numbers (in the image) }
  - { name: openpyxl, note: Excel workbooks (in the image) }
  - { name: pandas, note: tables }
  - { name: pillow, note: images (in the image) }
  - { name: pymupdf, note: PDF reading and conversion }
  - { name: pypdf, note: PDF documents (in the image) }
  - { name: python-dateutil, note: dates }
  - { name: python-docx, note: Word documents (in the image) }
  - { name: pyyaml, note: YAML }
  - { name: reportlab, note: PDF writing (in the image) }
  - { name: requests, note: HTTP client (in the image) }
nuget:
  - { name: coverlet.collector, note: test coverage }
  - { name: FluentAssertions, note: test assertions }
  - { name: Microsoft.Extensions.DependencyInjection, note: dependency injection }
  - { name: Microsoft.Extensions.Logging, note: logging }
  - { name: Microsoft.NET.Test.Sdk, note: the .NET test SDK }
  - { name: Moq, note: test mocks }
  - { name: Newtonsoft.Json, note: JSON }
  - { name: Serilog, note: logging }
  - { name: xunit, note: xUnit tests }
  - { name: xunit.runner.visualstudio, note: xUnit's test runner }
`;

let shipped: VerifiedEntry[] | null = null;
/** The shipped list, parsed once. */
export function shippedVerified(): VerifiedEntry[] { return (shipped ??= parseVerifiedFile(VERIFIED_PACKAGES_YAML, 'shipped').entries); }

/** Whether a package is verified (shipped or org list) or blocked (org list), by its registry name. */
export function verifiedLookup(entries: readonly VerifiedEntry[], blocked: ReadonlyArray<{ ecosystem: Ecosystem; name: string }> = []): (ecosystem: Ecosystem, name: string) => 'verified' | 'blocked' | 'unlisted' {
  const ok = new Set(entries.map((e) => packageKey(e.ecosystem, e.name)));
  const no = new Set(blocked.map((e) => packageKey(e.ecosystem, e.name)));
  return (eco, name) => (no.has(packageKey(eco, name)) ? 'blocked' : ok.has(packageKey(eco, name)) ? 'verified' : 'unlisted');
}

// ---- the Installed list -------------------------------------------------------------------------------------

/** What each row is: a tool's own packages, a project's dependencies (the automatic installer), a Viewer converter (2-3b),
 *  or something the image itself carries. */
export const INSTALLED_KINDS = ['tool', 'project', 'viewer', 'image'] as const;
export type InstalledKind = (typeof INSTALLED_KINDS)[number];
export const INSTALLED_KIND_LABEL: Record<InstalledKind, string> = { tool: 'tool package', project: 'project dependency', viewer: 'Viewer converter', image: 'image built-in' };
/** The list's column titles, the console's and the CLI's. */
export const INSTALLED_COLUMNS = ['What', 'Kind', 'Why', 'When and how', 'Checks', 'Verified', 'Size', 'Last used'] as const;
export const INSTALLED_TITLE = 'Installed';
export const INSTALLED_EMPTY = 'Nothing installed on this gateway yet. Tool packages and project dependencies show here once a run installs them.';
export const INSTALLED_NEEDS_GATEWAY = 'The Installed list comes from your gateway, so it needs the gateway online.';
export const INSTALLED_NEEDS_UPDATE = 'Your gateway needs an update to report what it installed. Update the AgentKubeApp gateway and try again.';
export const INSTALLED_REMOVE_NOTE = 'the next run that needs it installs it again';
export const DEPS_SETTING_LABEL = 'Project dependencies';

/** The one line a run shows when the installer did something: "Installed 212 packages (checked)". */
export function depsInstalledLine(n: number, unlisted: string[] = [], cached = false): string {
  const base = cached ? `Project dependencies ready (${n} package${n === 1 ? '' : 's'}, checked, from the cache)` : `Installed ${n} package${n === 1 ? '' : 's'} (checked)`;
  return unlisted.length ? `${base}; not on the verified list: ${unlisted.slice(0, 5).join(', ')}${unlisted.length > 5 ? ` and ${unlisted.length - 5} more` : ''}` : base;
}
export const depsRefusedLine = (pkg: string, why: string) => `Refused ${pkg}: ${why}`;
export const DEPS_OFF_LINE = 'Project dependencies were not installed: your organization turned the automatic installer off.';
/** The run's line when the organization's setting asks for approval: the run waits; the approver decides in the Inbox, and the
 *  same call runs again by itself after the approval. */
export const depsApprovalLine = (n: number) => `Project dependencies need approval (${n} package${n === 1 ? '' : 's'}): waiting for approval in the Inbox. The tool runs again by itself after the approval; do not install them another way.`;
/** The Installed list's When and how for a set waiting for approval (held for an advisory, or the setting asks). */
export const INSTALLED_WAITING_HOW = 'waiting for approval in the Inbox';
/** The approval the gateway asks for (the Inbox item's title after "Approval needed: "). */
export const depsApprovalTitle = (n: number) => `install ${n} project dependenc${n === 1 ? 'y' : 'ies'}`;

/** The Checks column: clean at install (or the advisories below HIGH it installed with, named), and what the daily
 *  re-check found since. */
export function checksText(r: { checkedAt?: string | null; advisories?: Array<{ id: string; severity: string }>; atInstall?: Array<{ id: string; severity: string }> }): string {
  const adv = r.advisories ?? [];
  if (adv.length) return `${adv.length} new advisor${adv.length === 1 ? 'y' : 'ies'}: ${adv.slice(0, 3).map((a) => `${a.id} (${a.severity})`).join(', ')}${adv.length > 3 ? ' …' : ''}`;
  const at = r.atInstall ?? [];
  if (at.length) {
    const ids = [...new Map(at.map((a) => [a.id, a])).values()];
    return `${ids.length} advisor${ids.length === 1 ? 'y' : 'ies'} at install: ${ids.slice(0, 3).map((a) => `${a.id} (${a.severity})`).join(', ')}${ids.length > 3 ? ' …' : ''}${r.checkedAt ? ` · re-checked ${r.checkedAt.slice(0, 10)}` : ''}`;
  }
  return r.checkedAt ? `OSV clean · re-checked ${r.checkedAt.slice(0, 10)}` : 'OSV clean at install';
}

// ---- packages refused for a security advisory, held for the organization's Owner ------------------------------
// The run asks for an approval like any other (the engine parks the call, the Inbox item "Approval needed: …" goes to the
// approver, the same call runs again after Approve): one set of words for the item's title and facts, the Installed list,
// and the run's line the agent reads.

/** One advisory that refused a package (CRITICAL or HIGH; malware is never held). */
export interface HeldAdvisory { ecosystem: Ecosystem; name: string; version: string; id: string; severity: string; summary: string; /** the version that fixes it, when OSV says */ fixed?: string }
/** One advisory of a held set as the Installed row lists it (the console and `aka gateway packages`). */
export function heldRowText(a: HeldAdvisory): { Package: string; Version: string; Advisory: string; Severity: string; Summary: string } {
  return { Package: a.name, Version: a.version, Advisory: a.id, Severity: a.severity, Summary: a.summary || '—' };
}
const heldPackages = (refused: readonly HeldAdvisory[]) => [...new Map(refused.map((a) => [`${a.name}@${a.version}`, `${a.name} ${a.version}`])).values()];
const advisoryCount = (refused: readonly HeldAdvisory[]) => new Set(refused.map((a) => a.id)).size;
/** "vite 6.3.5, tinypool 1.1.1 +2 more". */
export function heldWhat(refused: readonly HeldAdvisory[]): string {
  const p = heldPackages(refused);
  return `${p.slice(0, 2).join(', ')}${p.length > 2 ? ` +${p.length - 2} more` : ''}`;
}
/** The approval's title (the Inbox shows "Approval needed: <title>"): "install vite 5.4.10, react-router 6.28.0 +1 more despite
 *  3 security advisories". */
export function heldApprovalTitle(refused: readonly HeldAdvisory[]): string {
  const n = advisoryCount(refused);
  return `install ${heldWhat(refused)} despite ${n} security advisor${n === 1 ? 'y' : 'ies'}`;
}
/** The approval's facts, one per package: "vite 5.4.10" → "GHSA-… (high): <summary>; GHSA-… (moderate): …". */
export function heldApprovalFacts(refused: readonly HeldAdvisory[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of refused) {
    const k = `${a.name} ${a.version}`;
    const line = `${a.id} (${a.severity})${a.summary ? `: ${a.summary}` : ''}${a.fixed ? ` (fixed in ${a.fixed})` : ''}`;
    out[k] = out[k] ? `${out[k]}; ${line}` : line;
  }
  return out;
}
/** Said with the facts: what Approve does and what it never does. */
export const HELD_APPROVAL_NOTE = 'Approve installs these exact versions despite the advisories, then the tool runs again. Malware is never installed.';
/** The Installed list's How for a held set: "approved by <who> (advisories GHSA-…, GHSA-…)". */
export function heldHowText(by: string, refused: readonly Pick<HeldAdvisory, 'id'>[]): string {
  const ids = [...new Set(refused.map((a) => a.id))];
  return `approved by ${by} (advisories ${ids.slice(0, 4).join(', ')}${ids.length > 4 ? ` +${ids.length - 4} more` : ''})`;
}
/** The Checks column of a held row. */
export function heldChecksText(refused: readonly HeldAdvisory[]): string {
  const n = advisoryCount(refused);
  return `refused: ${n} security advisor${n === 1 ? 'y' : 'ies'} (${[...new Set(refused.map((a) => a.severity))].join(', ')})`;
}
/** The run's line (the agent reads it and the chat shows it): what was held, who decides, what not to do. */
export function depsHeldLine(refused: readonly HeldAdvisory[]): string {
  const first = refused[0];
  const more = heldPackages(refused).length - 1;
  const head = first ? `${first.name}@${first.version} (${first.id}, ${first.severity})` : 'packages';
  return `Held ${head}${more > 0 ? ` and ${more} more` : ''} for security advisories: waiting for your organization's Owner to approve installing these exact versions in the Inbox. The tool runs again by itself after the approval; do not install them another way or change their versions.`;
}
/** The When and how column. */
export function whenHowText(r: { installedAt?: string | null; how?: string | null }): string {
  const when = r.installedAt ? r.installedAt.replace('T', ' ').slice(0, 16) : '—';
  return `${when} · ${r.how || 'automatically'}`;
}
/** Sizes as the list shows them. */
export function sizeText(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '—';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${Math.round(bytes / 1048576)} MB`;
}
/** A row as the Installed list and `aka gateway packages` show it: one text per column (INSTALLED_COLUMNS), the same words. */
export interface InstalledRowLike {
  kind: string; state: string; total: number; packages: Array<{ ecosystem: string; name: string; version: string; direct?: boolean; verified?: string }>;
  why: Array<{ tool?: string; agent?: string; project?: string; file?: string }>; installedAt: string | null; how: string; checkedAt: string | null;
  advisories: Array<{ id: string; severity: string; package?: string }>; size: number | null; lastUsed: string | null;
  /** held for the Owner (refused for a security advisory), with what refused it; and the advisories below HIGH the
   *  set was installed with. */
  held?: 'advisory'; refused?: HeldAdvisory[]; atInstall?: Array<{ id: string; severity: string; package?: string }>;
}
export function installedRowText(r: InstalledRowLike): Record<(typeof INSTALLED_COLUMNS)[number], string> {
  const shown = r.packages.slice(0, 3).map((p) => `${p.name} ${p.version}`);
  const eco = [...new Set(r.packages.map((p) => ECOSYSTEM_LABEL[p.ecosystem as Ecosystem] ?? p.ecosystem))].join(', ');
  const more = r.total - Math.min(3, r.packages.length);
  const what = `${shown.join(', ')}${more > 0 ? ` +${more} more` : ''}${eco ? ` (${eco})` : ''}`;
  const why = r.why.map((w) => (w.tool ? `tool ${w.tool}${w.agent ? `, agent ${w.agent}` : ''}${w.file ? `, ${w.file}` : ''}` : w.file ?? (w.agent ? `agent ${w.agent}` : ''))).filter(Boolean).slice(0, 3).join('; ') || '—';
  const unlisted = r.packages.filter((p) => p.verified === 'unlisted').map((p) => p.name);
  const blocked = r.packages.filter((p) => p.verified === 'blocked').map((p) => p.name);
  const verified = r.kind === 'image' ? 'in the image' : blocked.length ? `blocked: ${blocked.join(', ')}` : unlisted.length ? `no (warned): ${unlisted.slice(0, 3).join(', ')}${unlisted.length > 3 ? ' …' : ''}` : 'yes';
  return {
    What: what || '—',
    Kind: INSTALLED_KIND_LABEL[r.kind as InstalledKind] ?? r.kind,
    Why: why,
    'When and how': r.state === 'pending' ? INSTALLED_WAITING_HOW : r.kind === 'image' ? 'in the image' : whenHowText(r),
    // the image's own libraries were never checked at an install: only the daily re-check speaks for them
    Checks: r.state === 'pending' ? (r.held ? heldChecksText(r.refused ?? []) : 'checked when approved') : r.kind === 'image' && !r.checkedAt && !r.advisories.length ? 'checked daily · not checked yet' : checksText(r),
    Verified: verified,
    Size: sizeText(r.size),
    'Last used': r.lastUsed ? r.lastUsed.replace('T', ' ').slice(0, 16) : '—',
  };
}

/** The alert Monitor and the list show when the daily re-check found an advisory in something installed. */
export function installedAlertText(n: number, consoleOpen = true): string {
  return `${n} package${n === 1 ? '' : 's'} installed on your gateway ${n === 1 ? 'has' : 'have'} a new security advisory. ${consoleOpen ? 'Review them in Settings › Engine and gateway › Installed (aka gateway packages).' : NEEDS_CONSOLE}`;
}

/** A gateway's id, short: "gw_3f2a…" (the first 7 characters; whole when 8 or fewer). */
export const shortGatewayId = (id: string): string => (id.length > 8 ? `${id.slice(0, 7)}…` : id);
/** A gateway as the Installed rows, Monitor and `aka gateway packages` name it: "dev-gw (gw_3f2a…)"; the short id alone
 *  when it has no label of its own. */
export function gatewayNameText(g: { id: string; label?: string }): string {
  const label = (g.label ?? '').trim();
  return label && label !== g.id ? `${label} (${shortGatewayId(g.id)})` : shortGatewayId(g.id);
}
/** Where the Installed list lives now (the page's current name). */
export const INSTALLED_PLACE = 'Settings › Execution & Gateway › Installed';
/** The alert's first sentence, naming the gateway(s) the rows with a new advisory are on: "1 package installed on gateway
 *  dev-gw (gw_3f2a…) has a new security advisory." / "3 packages installed on 2 gateways (dev-gw, prod-gw) have …". Rows
 *  without a gateway say "your gateway", as installedAlertText. Empty when no row has a new advisory. */
export function installedAlertHead(rows: ReadonlyArray<{ advisories?: ReadonlyArray<unknown>; gateway?: { id: string; label?: string } }>): string {
  const hit = rows.filter((r) => (r.advisories?.length ?? 0) > 0);
  const n = hit.length;
  if (!n) return '';
  const gws = [...new Map(hit.filter((r) => r.gateway?.id).map((r) => [r.gateway!.id, r.gateway!])).values()];
  const on = !gws.length || hit.some((r) => !r.gateway?.id) ? 'your gateway'
    : gws.length === 1 ? `gateway ${gatewayNameText(gws[0]!)}`
    : `${gws.length} gateways (${gws.map((g) => (g.label ?? '').trim() || shortGatewayId(g.id)).join(', ')})`;
  return `${n} package${n === 1 ? '' : 's'} installed on ${on} ${n === 1 ? 'has' : 'have'} a new security advisory.`;
}
/** The gateway-aware alert (`aka monitor`, `aka gateway packages`): the first sentence, then where to review them. */
export function installedAlertTextFor(rows: Parameters<typeof installedAlertHead>[0]): string {
  const head = installedAlertHead(rows);
  return head ? `${head} Review them in ${INSTALLED_PLACE} (aka gateway packages).` : '';
}
