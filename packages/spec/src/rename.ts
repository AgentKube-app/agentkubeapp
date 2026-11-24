// everything is named agentkubeapp. Running installs keep working through these fallbacks, the same pattern as
// the Agentfile rename before it (packages/gateway/src/legacy.ts):
//   settings   AGENTKUBE_* (and AGENTFILE_*) are read as AGENTKUBEAPP_* when the new name is unset, with a notice;
//   headers    x-agentkube-* (and x-agentfile-*) arriving at a server are read as x-agentkubeapp-*, then dropped, so every
//              trust check (the relay token first) applies to both spellings the same way;
//   storage    browser keys agentkube.* (and agentfile.*) are copied to agentkubeapp.* once;
//   folder     <folder>/.agentkube/ (and .agentfile/) is moved into .agentkubeapp/ on start (runtime, legacy.ts).
// Browser-safe: no Node imports.

export const SETTING_PREFIX = 'AGENTKUBEAPP_';
/** Older setting prefixes, newest first: AGENTKUBE_ wins over AGENTFILE_ when both are set. */
export const OLD_SETTING_PREFIXES = ['AGENTKUBE_', 'AGENTFILE_'] as const;
export const HEADER_PREFIX = 'x-agentkubeapp-';
export const OLD_HEADER_PREFIXES = ['x-agentkube-', 'x-agentfile-'] as const;
export const STATE_DIR = '.agentkubeapp';
/** The state folder's names before the renames. Every guard that refuses STATE_DIR refuses these too. */
export const OLD_STATE_DIRS = ['.agentkube', '.agentfile'] as const;
export const STORAGE_PREFIX = 'agentkubeapp.';
export const OLD_STORAGE_PREFIXES = ['agentkube.', 'agentfile.'] as const;

/** A setting's current name: AGENTKUBE_X and AGENTFILE_X → AGENTKUBEAPP_X (upper-cased); other names unchanged. */
export function currentSettingName(name: string): string {
  const n = name.trim().toUpperCase();
  if (n.startsWith(SETTING_PREFIX)) return n;
  for (const p of OLD_SETTING_PREFIXES) if (n.startsWith(p)) return SETTING_PREFIX + n.slice(p.length);
  return n;
}

let warned = false;

/** Copy each AGENTKUBE_X / AGENTFILE_X to AGENTKUBEAPP_X when the new name is unset. Returns the old names used. */
export function adoptOldSettingNames(env: Record<string, string | undefined>, warn: ((m: string) => void) | null = (m) => console.warn(m)): string[] {
  const used: string[] = [];
  for (const p of OLD_SETTING_PREFIXES) {
    for (const k of Object.keys(env)) {
      if (!k.startsWith(p) || k.startsWith(SETTING_PREFIX)) continue;
      const n = SETTING_PREFIX + k.slice(p.length);
      if (env[n] === undefined) { env[n] = env[k]; used.push(k); }
    }
  }
  if (used.length && warn && !warned) {
    warned = true;
    warn(`settings: ${used.join(', ')} use an old prefix; they work, rename them to ${SETTING_PREFIX}* when convenient`);
  }
  return used;
}

/** The current name of one of our headers (lower case): x-agentkube-X and x-agentfile-X → x-agentkubeapp-X; else null. */
export function currentHeaderName(name: string): string | null {
  const n = name.toLowerCase();
  if (n.startsWith(HEADER_PREFIX)) return null;
  for (const p of OLD_HEADER_PREFIXES) if (n.startsWith(p)) return HEADER_PREFIX + n.slice(p.length);
  return null;
}

/** Rewrite old header names in place: each x-agentkube-X becomes x-agentkubeapp-X unless that is already set, and the old
 *  one is removed either way, so no code reads it and the new name is the only spelling the trust checks see. */
export function adoptOldHeaderNames(headers: Headers): void {
  const old: Array<[string, string]> = [];
  headers.forEach((_v, k) => { const n = currentHeaderName(k); if (n) old.push([k, n]); });
  for (const [k, n] of old) {
    const v = headers.get(k);
    headers.delete(k);
    if (v !== null && !headers.has(n)) headers.set(n, v);
  }
}

/** Hono-style middleware: adoptOldHeaderNames on every request before any route sees it. */
export const oldHeaderNames = async (c: { req: { raw: Request } }, next: () => Promise<void>): Promise<void> => {
  adoptOldHeaderNames(c.req.raw.headers);
  await next();
};

/** Copy each agentkube.* / agentfile.* browser key to agentkubeapp.* once (an existing new key wins). Returns how many. */
export function adoptOldStorageKeys(store: Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem'> | undefined): number {
  if (!store) return 0;
  let moved = 0;
  try {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i++) { const k = store.key(i); if (k && OLD_STORAGE_PREFIXES.some((p) => k.startsWith(p))) keys.push(k); }
    for (const p of OLD_STORAGE_PREFIXES) {
      for (const k of keys) {
        if (!k.startsWith(p)) continue;
        const n = STORAGE_PREFIX + k.slice(p.length);
        if (store.getItem(n) === null) { store.setItem(n, store.getItem(k) ?? ''); moved++; }
      }
    }
  } catch { /* storage blocked */ }
  return moved;
}

/** Settings handed to a tool's process: each AGENTKUBEAPP_X also as AGENTKUBE_X, so tool files written before the rename
 *  (reading $AGENTKUBE_OUT_DIR and the like) keep working. */
export function withOldSettingNames(env: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = { ...env };
  for (const [k, v] of Object.entries(env)) if (k.startsWith(SETTING_PREFIX)) out[OLD_SETTING_PREFIXES[0] + k.slice(SETTING_PREFIX.length)] ??= v;
  return out;
}

/** What.agentkubeapp/ holds that belongs in the repository: the runtime id, the signed licence, the signed policy,
 *  and the folder's own ignore file. Everything else in it is this install's local state (sessions, stats, logs, indexes:
 * what lived in.agentkube/ before), which is never committed, mirrored, exported or served by the files API. */
export const REPO_STATE_ENTRIES = ['runtime.json', 'licence', 'policy', '.gitignore'] as const;

/** The ignore file the runtime keeps inside .agentkubeapp/, so local state stays out of git whatever the repository's
 *  own ignore file says. */
export const STATE_DIR_GITIGNORE = '# Written by AgentKubeApp. Local runtime state stays out of git; runtime.json, licence and policy/ are committed.\n*\n!.gitignore\n!runtime.json\n!licence\n!policy/\n!policy/**\n';

/** Whether a workspace path (relative; slashes either way; any case) is local runtime state: anything under .agentkube/ or
 *  .agentfile/, or under .agentkubeapp/ except REPO_STATE_ENTRIES. The folders' own path is not state. */
export function isLocalStatePath(rel: string): boolean {
  const parts = String(rel ?? '').replace(/\\/g, '/').split('/').filter((s) => s && s !== '.').map((s) => s.toLowerCase());
  if (!parts.length) return false;
  if ((OLD_STATE_DIRS as readonly string[]).includes(parts[0])) return true;
  if (parts[0] !== STATE_DIR || parts.length === 1) return false;
  return !(REPO_STATE_ENTRIES as readonly string[]).includes(parts[1]);
}

/** The runtime key's request proof, under both names while AgentKubeApp's services from before the rename may still be
 *  answering (they read only x-agentkube-runtime). The value is computed once and sent twice. */
export const runtimeProofHeaders = (proof: string): Record<string, string> => ({ 'x-agentkubeapp-runtime': proof, 'x-agentkube-runtime': proof });
