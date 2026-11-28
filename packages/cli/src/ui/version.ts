// The CLI's version, from its package.json (src/ui and dist/ui are both two folders below it).
import { readFileSync } from 'node:fs';

let cached: string | undefined;
export function cliVersion(): string {
  if (cached) return cached;
  try { cached = String(JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version ?? '0.0.0'); } catch { cached = '0.0.0'; }
  return cached;
}
