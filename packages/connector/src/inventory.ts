// Keys and secrets: the organization's ${NAME} references and, for each name, where it is used and whether this
// gateway has a value for it. AgentKubeApp sends the files to scan (agent files, tool files, .mcp.json, providers.yaml,
// channels.yaml) with secrets.inventory; the gateway adds the tools it has installed itself. The answer holds names, where
// they are used and set or missing, with the source that has a value: never a value, and nothing here logs one.
// The lookup goes through SecretSource, so a vault can be added later beside the environment and /data/.env.
import YAML from 'yaml';
import path from 'node:path';
import { parseToolFile, type ToolFile } from '@agentkubeapp/tools/toolfile';
import { secretRefs } from '@agentkubeapp/spec';
import { INVENTORY_LIMITS, isInventoryPath, PROJECT_CHANNELS, type InventoryResult, type SecretKeyStatus, type SecretUse, type SecretUseKind } from './wire.js';
import { readDotEnv } from './store.js';

/** Somewhere a value may be kept. `has` answers only whether a non-empty value exists; the value never leaves it. */
export interface SecretSource {
  /** Reported as the key's `source`: 'env', '.env', later a vault's id. */
  id: string;
  has(name: string): boolean;
}

/** The sources this gateway reads today, in the order a tool run reads them: the container's environment wins over /data/.env. */
export function envSources(env: Record<string, string | undefined>, dataDir: string): SecretSource[] {
  return [
    { id: 'env', has: (n) => typeof env[n] === 'string' && env[n] !== '' },
    { id: '.env', has: (n) => { const v = readDotEnv(path.join(dataDir, '.env'))[n]; return typeof v === 'string' && v !== ''; } },
  ];
}

// The ${NAME} references: the same rule as Gallery templates (@agentkubeapp/spec secretRefs).
const namesIn = (s: string): string[] => secretRefs(s);

/** A tool's secret names: ${VAR} in its http request or command, and a sql tool's connection variable. */
export function toolSecretNames(t: ToolFile): string[] {
  const names = new Set<string>();
  const scan = (s: string | undefined) => { for (const n of namesIn(s ?? '')) names.add(n); };
  if (t.kind === 'sql') names.add(t.connection ?? 'DATA_DATABASE_URL');
  if (t.http) { scan(t.http.url); scan(t.http.body); for (const v of Object.values(t.http.headers ?? {})) scan(v); }
  scan(t.command);
  // an a2a tool's key (${NAME}, the remote agent's key)
  scan(t.a2a?.key);
  return [...names].sort();
}

/** Every string in a parsed JSON or YAML document with the key path that leads to it. */
function strings(v: unknown, at: string[] = [], out: Array<{ at: string[]; s: string }> = []): Array<{ at: string[]; s: string }> {
  if (typeof v === 'string') out.push({ at, s: v });
  else if (Array.isArray(v)) v.forEach((x, i) => strings(x, [...at, String(i)], out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { for (const n of namesIn(k)) out.push({ at, s: `\${${n}}` }); strings(x, [...at, k], out); }
  return out;
}

const kindOf = (file: string): SecretUseKind | null => {
  if (file === '.mcp.json') return 'mcp';
  if (file === 'providers.yaml') return 'provider';
  if (file === 'channels.yaml' || PROJECT_CHANNELS.test(file)) return 'channel';
  if (file.startsWith('tools/')) return 'tool';
  if (file.startsWith('agents/')) return 'agent';
  return null;
};

/** The references in one file: [name, use]. Unparseable JSON or YAML is still scanned as text. */
export function scanFile(file: string, content: string): Array<[string, SecretUse]> {
  const kind = kindOf(file);
  if (!kind) return [];
  const out: Array<[string, SecretUse]> = [];
  const add = (names: string[], label: string) => { for (const n of names) out.push([n, { file, kind, label }]); };
  if (kind === 'tool') {
    const dir = file.split('/')[1];
    const { tool } = parseToolFile(content, dir);
    add(tool ? toolSecretNames(tool) : namesIn(content), `tools/${dir}`);
    return out;
  }
  if (kind === 'agent') {
    const name = file.slice('agents/'.length).split('/')[0].replace(/\.(md|ya?ml)$/, '');
    add(namesIn(content), name);
    return out;
  }
  let doc: unknown;
  try { doc = kind === 'mcp' ? JSON.parse(content) : YAML.parse(content); } catch { doc = undefined; }
  const ofProject = PROJECT_CHANNELS.exec(file)?.[1];
  const whole = kind === 'mcp' ? '.mcp.json' : kind === 'provider' ? 'providers' : ofProject ? `channels (project ${ofProject})` : 'channels';
  if (doc === undefined || doc === null || typeof doc !== 'object') { add(namesIn(content), whole); return out; }
  for (const { at, s } of strings(doc)) {
    const names = namesIn(s);
    if (!names.length) continue;
    let label = whole;
    if (kind === 'mcp') label = (at[0] === 'mcpServers' || at[0] === 'servers') && at[1] ? at[1] : '.mcp.json';
    else {
      const group = kind === 'provider' ? 'providers' : 'channels';
      const item = at[0] === group ? at[1] : at[0];
      if (item) label = `${whole} · ${item}`;
    }
    add(names, label);
  }
  return out;
}

export interface InventoryInput {
  /** The files AgentKubeApp sent: [{ path, content }], only isInventoryPath paths, within INVENTORY_LIMITS. */
  files?: unknown;
  /** The tools installed on this gateway (tools/<name>/TOOL.md), for those the sent files do not cover. */
  installed?: ToolFile[];
  sources: SecretSource[];
}

/** secrets.inventory: names, where each is used and set or missing. Throws on a malformed or oversized request. */
export function inventory(i: InventoryInput): InventoryResult {
  const files: Array<{ path: string; content: string }> = [];
  if (i.files !== undefined && i.files !== null) {
    if (!Array.isArray(i.files)) throw new Error('files must be a list of { path, content }');
    if (i.files.length > INVENTORY_LIMITS.maxFiles) throw new Error(`too many files to scan (at most ${INVENTORY_LIMITS.maxFiles})`);
    let total = 0;
    for (const f of i.files as Array<{ path?: unknown; content?: unknown }>) {
      if (!f || typeof f.path !== 'string' || typeof f.content !== 'string') throw new Error('files must be a list of { path, content }');
      if (!isInventoryPath(f.path)) throw new Error(`not a file to scan: ${f.path.slice(0, 120)}`);
      const n = Buffer.byteLength(f.content);
      if (n > INVENTORY_LIMITS.maxFileBytes) throw new Error(`${f.path} is too large to scan`);
      total += n;
      if (total > INVENTORY_LIMITS.maxTotalBytes) throw new Error('the files to scan are too large');
      files.push({ path: f.path, content: f.content });
    }
  }
  const uses = new Map<string, Map<string, SecretUse>>();
  const note = (name: string, u: SecretUse) => {
    let m = uses.get(name); if (!m) { m = new Map(); uses.set(name, m); }
    m.set(`${u.file}\u0000${u.label}`, u);
  };
  for (const f of files) for (const [n, u] of scanFile(f.path, f.content)) note(n, u);
  // The gateway's own tools, unless AgentKubeApp sent the same tool's file.
  const sentTools = new Set(files.filter((f) => f.path.startsWith('tools/')).map((f) => f.path.split('/')[1]));
  let scanned = files.length;
  for (const t of i.installed ?? []) {
    if (sentTools.has(t.name)) continue;
    scanned++;
    for (const n of toolSecretNames(t)) note(n, { file: `tools/${t.name}/TOOL.md`, kind: 'tool', label: `tools/${t.name}` });
  }
  const keys: SecretKeyStatus[] = [...uses.keys()].sort().map((name) => {
    const found = i.sources.find((s) => { try { return s.has(name); } catch { return false; } });
    const usedBy = [...uses.get(name)!.values()].sort((a, b) => a.file.localeCompare(b.file) || a.label.localeCompare(b.label));
    return { name, usedBy, status: found ? 'set' : 'missing', source: found ? found.id : null };
  });
  return { keys, scanned, sources: i.sources.map((s) => s.id) };
}
