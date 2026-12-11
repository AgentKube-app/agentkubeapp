// Gateway tags (console-review/add-gateway-after.html, "Live: storing environment, project and extra tags"): one repository
// file, gateways.yaml, keyed by gateway id (GET /api/connector's ids), read and written through the files API (GET/PUT
// /api/files/gateways.yaml) by the console (Settings › Execution & Gateway) and the CLI (`aka gateway tag`). No server
// field or route: the server neither checks nor acts on this file yet (pushing tags to the gateway and routing by tag are
// Coming soon). Its shape:
//
//   gateways:
//     <id>:
//       name: cli-dev-gw          # optional; shown in place of the gateway's label (its hostname, set at pairing)
//       tags:
//         environment: dev        # fixed key, the value you set (dev, qa, prod…)
//         project: cli-a          # optional
//         team: payments          # any other key/value
//
// Everything here is pure: parse (tolerant), serialize, change one entry, and the console's and CLI's shared words.
import YAML from 'yaml';

/** The repository file. */
export const GATEWAYS_FILE = 'gateways.yaml';
/** The two tags with fixed keys: their values are set, the keys never change (environment required, project optional). */
export const ENVIRONMENT_TAG = 'environment';
export const PROJECT_TAG = 'project';

export interface GatewayTagEntry { name?: string; tags: Record<string, string> }
/** gateways.yaml as a map: gateway id → its entry. */
export type GatewaysFile = Record<string, GatewayTagEntry>;

const KEY_RE = /^[A-Za-z][A-Za-z0-9_.-]{0,62}$/;
const MAX_VALUE = 128;

/** Why a tag key cannot be used ('' when it can). */
export function tagKeyProblem(key: string): string {
  const k = key.trim();
  if (!k) return 'A tag needs a key.';
  if (k === 'name') return '"name" is the gateway name, not a tag.';
  return KEY_RE.test(k) ? '' : `Tag key "${k}": letters, digits, "-", "_" or ".", starting with a letter (at most 63).`;
}
/** Why a tag value cannot be used ('' when it can). */
export function tagValueProblem(key: string, value: string): string {
  const v = value.trim();
  if (!v) return `Tag "${key.trim()}" needs a value.`;
  if (/[\r\n]/.test(v)) return `Tag "${key.trim()}": one line only.`;
  return v.length > MAX_VALUE ? `Tag "${key.trim()}": at most ${MAX_VALUE} characters.` : '';
}
/** Why a gateway name cannot be used ('' when it can; empty means "no name"). */
export function gatewayNameProblem(name: string): string {
  const v = name.trim();
  if (/[\r\n]/.test(v)) return 'The gateway name is one line.';
  return v.length > 63 ? 'The gateway name is at most 63 characters.' : '';
}

const str = (x: unknown): string | undefined => (typeof x === 'string' ? x.trim() : typeof x === 'number' || typeof x === 'boolean' ? String(x) : undefined);

/** gateways.yaml's text as a map. Tolerant: no file, empty, or not the shape → {}; unusable entries and tags are skipped. */
export function parseGatewaysFile(text: string | null | undefined): GatewaysFile {
  if (!text || !text.trim()) return {};
  let doc: unknown;
  try { doc = YAML.parse(text); } catch { return {}; }
  const all = doc && typeof doc === 'object' ? (doc as { gateways?: unknown }).gateways : undefined;
  if (!all || typeof all !== 'object' || Array.isArray(all)) return {};
  const out: GatewaysFile = {};
  for (const [id, raw] of Object.entries(all as Record<string, unknown>)) {
    if (!id.trim() || !raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const r = raw as { name?: unknown; tags?: unknown };
    const tags: Record<string, string> = {};
    if (r.tags && typeof r.tags === 'object' && !Array.isArray(r.tags)) {
      for (const [k, v] of Object.entries(r.tags as Record<string, unknown>)) {
        const s = str(v);
        if (s && !tagKeyProblem(k)) tags[k.trim()] = s;
      }
    }
    const name = str(r.name);
    out[id] = { ...(name ? { name } : {}), tags };
  }
  return out;
}

/** Environment first, then project, then the rest by key. */
export function orderedTags(tags: Readonly<Record<string, string>> | undefined): Array<[string, string]> {
  const rank = (k: string) => (k === ENVIRONMENT_TAG ? 0 : k === PROJECT_TAG ? 1 : 2);
  return Object.entries(tags ?? {}).sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]));
}

/** The file's text: ids sorted, tags in the console's order; entries with no name and no tags are left out. */
export function serializeGatewaysFile(file: Readonly<GatewaysFile>): string {
  const gateways: Record<string, { name?: string; tags?: Record<string, string> }> = {};
  for (const id of Object.keys(file).sort()) {
    const e = file[id]!;
    const tags = Object.fromEntries(orderedTags(e.tags));
    const name = e.name?.trim();
    if (!name && !Object.keys(tags).length) continue;
    gateways[id] = { ...(name ? { name } : {}), ...(Object.keys(tags).length ? { tags } : {}) };
  }
  return `# Gateway tags, by gateway id (Settings › Execution & Gateway, aka gateway tag).\n${YAML.stringify({ gateways })}`;
}

/** One gateway's entry replaced (a new map; `entry` undefined or empty removes it). */
export function withGatewayEntry(file: Readonly<GatewaysFile>, id: string, entry: GatewayTagEntry | undefined): GatewaysFile {
  const out: GatewaysFile = { ...file };
  const name = entry?.name?.trim();
  const tags = Object.fromEntries(Object.entries(entry?.tags ?? {}).map(([k, v]) => [k.trim(), v.trim()]).filter(([k, v]) => k && v));
  if (!name && !Object.keys(tags).length) delete out[id];
  else out[id] = { ...(name ? { name } : {}), tags };
  return out;
}

/** `aka gateway tag <id> k=v … [--remove k]`: set and remove tags on one entry (`name=` sets the gateway name). */
export function changeGatewayTags(file: Readonly<GatewaysFile>, id: string, set: Readonly<Record<string, string>>, remove: readonly string[] = []): GatewaysFile {
  const was = file[id] ?? { tags: {} };
  const tags = { ...was.tags };
  let name = was.name;
  for (const k of remove) { if (k === 'name') name = undefined; else delete tags[k]; }
  for (const [k, v] of Object.entries(set)) { if (k === 'name') name = v; else tags[k] = v; }
  return withGatewayEntry(file, id, { ...(name ? { name } : {}), tags });
}

/** `environment=dev project=cli-a`: the pairs and what is wrong with them (`name=` allowed: the gateway name). */
export function parseTagArgs(args: readonly string[]): { set: Record<string, string>; problems: string[] } {
  const set: Record<string, string> = {}; const problems: string[] = [];
  for (const a of args) {
    const i = a.indexOf('=');
    if (i < 0) { problems.push(`"${a}": write key=value.`); continue; }
    const k = a.slice(0, i).trim(); const v = a.slice(i + 1).trim();
    const p = k === 'name' ? (v ? gatewayNameProblem(v) : 'name= needs a value.') : tagKeyProblem(k) || tagValueProblem(k, v);
    if (p) problems.push(p); else set[k] = v;
  }
  return { set, problems };
}

/** A tag as a chip says it: "environment: dev". */
export const tagChipText = (k: string, v: string): string => `${k}: ${v}`;
/** The tags on one line, as the CLI lists them: "environment=dev project=cli-a team=payments" ('' when none). */
export const tagsLine = (tags: Readonly<Record<string, string>> | undefined): string => orderedTags(tags).map(([k, v]) => `${k}=${v}`).join(' ');

/** What a gateway is called: its name from gateways.yaml, else its label (the hostname), else its id. */
export function gatewayDisplayName(g: { id: string; label?: string }, file: Readonly<GatewaysFile> | undefined): string {
  return file?.[g.id]?.name?.trim() || (g.label ?? '').trim() || g.id;
}

/** Every tag key in use (environment and project first), for "Group by". */
export function tagKeysOf(entries: ReadonlyArray<Readonly<Record<string, string>> | undefined>): string[] {
  const keys = new Set<string>();
  for (const t of entries) for (const k of Object.keys(t ?? {})) keys.add(k);
  return orderedTags(Object.fromEntries([...keys].map((k) => [k, '']))).map(([k]) => k);
}
/** Every "key: value" in use, sorted, for the tag filter. */
export function tagFilterOptions(entries: ReadonlyArray<Readonly<Record<string, string>> | undefined>): string[] {
  const all = new Set<string>();
  for (const t of entries) for (const [k, v] of Object.entries(t ?? {})) all.add(tagChipText(k, v));
  return [...all].sort();
}
/** Does a gateway's tags match the filter ("key: value"; '' matches all)? */
export const matchesTagFilter = (tags: Readonly<Record<string, string>> | undefined, filter: string): boolean =>
  !filter || Object.entries(tags ?? {}).some(([k, v]) => tagChipText(k, v) === filter);

/** Items grouped by a tag key: one group per value (sorted), then the items without it (`value` null) last. `by` '' (none):
 *  one group of everything. */
export function groupByTag<T>(items: readonly T[], tagsOf: (t: T) => Readonly<Record<string, string>> | undefined, by: string): Array<{ value: string | null; items: T[] }> {
  if (!by) return [{ value: null, items: [...items] }];
  const groups = new Map<string, T[]>(); const without: T[] = [];
  for (const it of items) {
    const v = tagsOf(it)?.[by];
    if (v === undefined) { without.push(it); continue; }
    groups.set(v, [...(groups.get(v) ?? []), it]);
  }
  const out: Array<{ value: string | null; items: T[] }> = [...groups.keys()].sort().map((value) => ({ value, items: groups.get(value)! }));
  if (without.length) out.push({ value: null, items: without });
  return out;
}

/** The gateway an environment's work goes to (the rule routing will apply; today it is shown, not routed): a gateway tagged
 *  with the project and the environment first; else any gateway tagged with the environment; else none. `all`: every
 *  gateway tagged with the environment, the picked one first. Settings' "Where each project's work runs" and Go live's rows
 *  draw it; `aka golive publish` reads it for the approval tag. */
export function environmentGateway<G extends { tags: Readonly<Record<string, string>> }>(gws: readonly G[], env: string, project?: string | null): { gateway?: G; byProject: boolean; all: G[] } {
  const tagged = gws.filter((g) => g.tags[ENVIRONMENT_TAG] === env);
  const both = project ? tagged.find((g) => g.tags[PROJECT_TAG] === project) : undefined;
  const gateway = both ?? tagged[0];
  return { ...(gateway ? { gateway } : {}), byProject: !!both, all: gateway ? [gateway, ...tagged.filter((g) => g !== gateway)] : [] };
}

/** The environments the gateways are tagged with (there is no separate list): the values of the `environment` tag, those
 *  of gateways tagged with `project` first, then the organization's other gateways; each once, in that order. Go live's
 *  rows and `aka golive` read it. */
export function taggedEnvironments(gws: ReadonlyArray<{ tags: Readonly<Record<string, string>> }>, project?: string | null): string[] {
  const mine = project ? gws.filter((g) => g.tags[PROJECT_TAG] === project) : [];
  const out: string[] = [];
  for (const g of [...mine, ...gws.filter((g) => !mine.includes(g))]) {
    const e = g.tags[ENVIRONMENT_TAG]?.trim();
    if (e && !out.includes(e)) out.push(e);
  }
  return out;
}

/** The tag that asks for approval before going live in an environment (`approval: yes` on its gateway). */
export const APPROVAL_TAG = 'approval';
/** Does this gateway's environment ask for approval (`approval: yes`)? */
export const needsApproval = (tags: Readonly<Record<string, string>> | undefined): boolean => /^(yes|true|on|required)$/i.test(tags?.[APPROVAL_TAG]?.trim() ?? '');

/** "3 of 3 gateways". */
export const gatewaysShownText = (shown: number, all: number): string => `${shown} of ${all} gateway${all === 1 ? '' : 's'}`;

/** The console's and CLI's words. */
export const GATEWAY_TAGS_WORDS = {
  saved: 'Saved in your repository’s gateways.yaml, by gateway.',
  pushSoon: 'Push to the gateway: coming soon',
  routingSoon: 'Routing: coming soon',
  newGatewayAdvisories: 'A new gateway starts with no packages. Packages your agents install are checked daily against security advisories; any found show on this gateway’s card and in Monitor.',
  savedWhenPaired: 'the tags are saved when the gateway pairs',
  noGatewayTagged: (env: string) => `no gateway tagged ${env}`,
} as const;
