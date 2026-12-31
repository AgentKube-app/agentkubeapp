// What the connector keeps in its data folder (/data in the image). Every file is the connector's own: mode 0600, folders
// 0700. Nothing here is ever logged or sent, except the public key at pairing.
import { promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';

/** The key pair the connector made itself, and the pairing AgentKubeApp answered with. */
export interface Identity {
  publicKey: string;
  privateKey: string;
  connectorId?: string;
  org?: string;
  /** AgentKubeApp's public key: every work item must carry its signature. */
  serverKey?: string;
  /** sha256 of the pairing code used, so a new code (a new `docker run`) pairs again and the old one does not. */
  codeHash?: string;
}
export type Paired = Required<Pick<Identity, 'connectorId' | 'org' | 'serverKey'>> & Identity;
export const isPaired = (i: Identity | null): i is Paired => !!i?.connectorId && !!i.org && !!i.serverKey;

/** Not secret, but private all the same: the tools bundle version loaded into tools/. */
export interface State { toolsVersion: string | null }

const IDENTITY = 'connector.json';
const PENDING = 'connector.pending.json';
const STATE = 'state.json';

export async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
}

/** Write a file only its owner can read, atomically (a crash never leaves half a key). */
export async function writePrivate(file: string, content: string): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    await fs.writeFile(tmp, content, { mode: 0o600 });
    await fs.chmod(tmp, 0o600);
    await fs.rename(tmp, file);
  } catch (e) { await fs.rm(tmp, { force: true }).catch(() => undefined); throw e; } // a full disk leaves no part of it
}

async function readJson<T>(file: string): Promise<T | null> {
  try { return JSON.parse(await fs.readFile(file, 'utf8')) as T; } catch { return null; }
}

/** The pairing in use, or (pending) the key pair made for a pairing not yet answered: kept apart, so a refused new code never
 *  costs the pairing that works. */
const file = (dir: string, pending: boolean) => path.join(dir, pending ? PENDING : IDENTITY);
export async function loadIdentity(dir: string, pending = false): Promise<Identity | null> {
  const i = await readJson<Identity>(file(dir, pending));
  return i && typeof i.publicKey === 'string' && typeof i.privateKey === 'string' ? i : null;
}
export const saveIdentity = (dir: string, i: Identity, pending = false) => writePrivate(file(dir, pending), JSON.stringify(i, null, 2) + '\n');
export const dropPending = (dir: string) => fs.rm(file(dir, true), { force: true });

export async function loadState(dir: string): Promise<State> {
  const s = await readJson<State>(path.join(dir, STATE));
  return { toolsVersion: typeof s?.toolsVersion === 'string' ? s.toolsVersion : null };
}
export const saveState = (dir: string, s: State) => writePrivate(path.join(dir, STATE), JSON.stringify(s) + '\n');

/** `/data/.env`: KEY=value lines, `#` comments, optional `export ` and quotes. Read on every use, so an edit needs no restart.
 *  The values only ever reach the tools that name them; they are never logged or sent. */
export function readDotEnv(file: string): Record<string, string> {
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch { return {}; }
  return parseDotEnv(text);
}
/** A line of /data/.env that sets a name (the line trimmed): its name and what follows the =. */
const ENV_LINE = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;
export function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = ENV_LINE.exec(line);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"') && v.length >= 2) || (v.startsWith("'") && v.endsWith("'") && v.length >= 2)) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    out[m[1]] = v;
  }
  return out;
}

/** The text of a .env file with `name` set to exactly `value`: its line replaced (the last one, which is the one that
 *  counts), else one line added at the end; every other line and comment stays as it is. The value goes between double
 *  quotes as typed: parseDotEnv takes only the outer pair off, so quotes, spaces, # and = inside come back unchanged. */
export function withDotEnvLine(text: string, name: string, value: string): string {
  const line = `${name}="${value}"`;
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const t = lines[i].trim();
    if (t.startsWith('#') || ENV_LINE.exec(t)?.[1] !== name) continue;
    lines[i] = `${/^export\s/.test(t) ? 'export ' : ''}${line}${lines[i].endsWith('\r') ? '\r' : ''}`;
    return lines.join('\n');
  }
  return `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`;
}
