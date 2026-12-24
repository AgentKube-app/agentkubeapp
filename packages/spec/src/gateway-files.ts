// TP46: what a paired gateway leaves in a repository's files. gateways.yaml: an entry with its name (the tags are a
// person's, gateway-tags.ts); .mcp.json: the gateway's MCP address, as the install page gives it to an AI app. runtime.yaml's
// facts are written by the runtime's own writer (updateRuntimeGateways). Pure: text in, text out; comments, other entries
// and keys these functions don't know stay, and the same text comes back when nothing changed.
import YAML from 'yaml';
import { type GatewaysFile, type GatewayTagEntry, orderedTags } from './gateway-tags.js';

/** What to change in gateways.yaml. */
export interface GatewayEntryChanges {
  /** Entries to add when the file has none for that id; an entry that is there is left as it is. */
  add?: Readonly<GatewaysFile>;
  /** Entries that get this name and these tags (a project repository's copy); other tags and keys in them stay. */
  copy?: Readonly<GatewaysFile>;
  /** The copies as written before: a name or tag still as written then, and not in `copy` now, goes. */
  copied?: Readonly<GatewaysFile>;
  /** A re-paired gateway: its old id → its new one. The entry moves with its name and tags. */
  moved?: Readonly<Record<string, string>>;
  /** Ids whose entry goes. */
  remove?: readonly string[];
}

const entryNode = (e: GatewayTagEntry) => ({ ...(e.name ? { name: e.name } : {}), ...(Object.keys(e.tags).length ? { tags: Object.fromEntries(orderedTags(e.tags)) } : {}) });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Sets `next`'s values in a map and takes out the ones written before (`was`) that are not in `next` and still as written;
 *  true when it changed something. */
function mergeValues(doc: YAML.Document, map: YAML.YAMLMap, next: Readonly<Record<string, string>>, was: Readonly<Record<string, string>>): boolean {
  const now = (k: string) => { const v: unknown = map.get(k); return v === undefined || v === null ? undefined : String(v).trim(); };
  let changed = false;
  for (const [k, v] of Object.entries(was)) if (next[k] === undefined && now(k) === v) { map.delete(k); changed = true; }
  for (const [k, v] of Object.entries(next)) if (now(k) !== v) { map.set(k, doc.createNode(v)); changed = true; }
  return changed;
}

/** gateways.yaml with these changes; the text itself when nothing changes or the file is not one we can read. */
export function changeGatewayEntries(text: string, ch: GatewayEntryChanges): string {
  const doc = YAML.parseDocument(text.trim() ? text : '# Gateways, by gateway id: name and tags (Settings › Execution & Gateway, aka gateway tag).\n');
  if (doc.errors.length || (doc.contents && !YAML.isMap(doc.contents))) return text;
  if (!YAML.isMap(doc.contents)) doc.contents = doc.createNode({}) as unknown as typeof doc.contents;
  const root = doc.contents as unknown as YAML.YAMLMap;
  const was: unknown = root.get('gateways', true);
  const empty = was === undefined || was === null || (YAML.isScalar(was) && was.value === null);
  if (!empty && !YAML.isMap(was)) return text;
  const all = (empty ? doc.createNode({}) : was) as YAML.YAMLMap;
  all.flow = false;
  let changed = false;
  for (const [from, to] of Object.entries(ch.moved ?? {})) {
    const pair = all.items.find((p) => String(YAML.isScalar(p.key) ? p.key.value : p.key) === from);
    if (!pair) continue;
    if (all.has(to)) all.delete(from); else pair.key = doc.createNode(to);
    changed = true;
  }
  for (const id of ch.remove ?? []) if (all.has(id)) { all.delete(id); changed = true; }
  for (const [id, e] of Object.entries(ch.add ?? {})) if (!all.has(id)) { all.set(id, doc.createNode(entryNode(e))); changed = true; }
  for (const [id, e] of Object.entries(ch.copy ?? {})) {
    const next = entryNode(e);
    const cur: unknown = all.get(id, true);
    if (!YAML.isMap(cur)) { all.set(id, doc.createNode(next)); changed = true; continue; }
    const was = ch.copied?.[id];
    if (mergeValues(doc, cur, e.name ? { name: e.name } : {}, was?.name ? { name: was.name } : {})) changed = true;
    const tags: unknown = cur.get('tags', true);
    if (YAML.isMap(tags)) {
      if (mergeValues(doc, tags, e.tags, was?.tags ?? {})) { if (!tags.items.length) cur.delete('tags'); changed = true; }
    } else if (next.tags) { cur.set('tags', doc.createNode(next.tags)); changed = true; }
  }
  if (!changed) return text;
  if (empty) root.set('gateways', all);
  return doc.toString();
}

/** The gateway's MCP server in .mcp.json: the name the install page gives it. */
export const GATEWAY_MCP_SERVER = 'agentkube.app';
/** Its address for a site (the MCP address of the install page): the site's origin + /mcp; null when the site is not an address. */
export function gatewayMcpUrl(site: string | undefined): string | null {
  try { const u = new URL(site ?? ''); return u.protocol === 'https:' || u.protocol === 'http:' ? `${u.origin}/mcp` : null; } catch { return null; }
}
/** Is this .mcp.json entry the one written here? It is for AI apps that read the file: our own runtime never connects to it
 *  (it would connect to itself). */
export const isGatewayMcpServer = (name: string, cfg: unknown): boolean =>
  name === GATEWAY_MCP_SERVER && !!cfg && typeof cfg === 'object' && typeof (cfg as { url?: unknown }).url === 'string' && (cfg as { url: string }).url.endsWith('/mcp');

type McpDoc = { mcpServers?: unknown } & Record<string, unknown>;
const mcpDoc = (text: string): { doc: McpDoc; servers: Record<string, unknown> } | null => {
  let doc: unknown;
  try { doc = JSON.parse(text.trim() || '{}'); } catch { return null; }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return null;
  const s = (doc as McpDoc).mcpServers ?? {};
  return s && typeof s === 'object' && !Array.isArray(s) ? { doc: doc as McpDoc, servers: s as Record<string, unknown> } : null;
};
const mcpText = (doc: McpDoc, servers: Record<string, unknown>) => JSON.stringify({ ...doc, mcpServers: servers }, null, 2) + '\n';

/** .mcp.json with the gateway's MCP server; the text itself when the address or the name is there already, or it is not JSON. */
export function withGatewayMcp(text: string, url: string): string {
  const d = mcpDoc(text);
  if (!d || d.servers[GATEWAY_MCP_SERVER] !== undefined || Object.values(d.servers).some((s) => !!s && typeof s === 'object' && (s as { url?: unknown }).url === url)) return text;
  return mcpText(d.doc, { ...d.servers, [GATEWAY_MCP_SERVER]: { type: 'http', url } });
}
/** .mcp.json without the entry `withGatewayMcp` wrote; one a person changed stays. */
export function withoutGatewayMcp(text: string, url: string): string {
  const d = mcpDoc(text);
  if (!d || !same(d.servers[GATEWAY_MCP_SERVER], { type: 'http', url })) return text;
  const { [GATEWAY_MCP_SERVER]: _ours, ...rest } = d.servers;
  return mcpText(d.doc, rest);
}
