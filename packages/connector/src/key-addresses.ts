// The one address each key of an MCP server may be sent to, in /data/key-addresses.json: { "<NAME>": "<scheme://host:port>" }.
// Set when a person saves the key's value or confirms a changed address (secrets.set), never learned from a request
// (mcp.fetch). A file that can't be read or is broken holds no address: every key is refused until AgentKubeApp sends the
// addresses it keeps again.
import { chmodSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isKeyAddress } from '@agentkubeapp/spec';

export const KEY_ADDRESSES = 'key-addresses.json';

export function keyAddresses(dataDir: string): Map<string, string> {
  try {
    const all = JSON.parse(readFileSync(path.join(dataDir, KEY_ADDRESSES), 'utf8')) as unknown;
    if (!all || typeof all !== 'object' || Array.isArray(all)) return new Map();
    return new Map(Object.entries(all as Record<string, unknown>).filter((e): e is [string, string] => isKeyAddress(e[1])));
  } catch { return new Map(); }
}

/** Keeps one key's address. No await between reading and writing, so two at once lose nothing. */
export function keepKeyAddress(dataDir: string, name: string, address: string): void {
  const file = path.join(dataDir, KEY_ADDRESSES);
  const all = keyAddresses(dataDir);
  if (all.get(name) === address) return;
  all.set(name, address);
  let mode = 0o600;
  try { mode = statSync(file).mode & 0o777; } catch { /* a new file */ }
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(Object.fromEntries(all), null, 2) + '\n', { mode });
    chmodSync(tmp, mode);
    renameSync(tmp, file);
  } catch (e) { rmSync(tmp, { force: true }); throw e; }
}
