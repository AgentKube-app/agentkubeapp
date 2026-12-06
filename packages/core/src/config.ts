// The config dir, ~/.agentkubeapp/ (open-source-cli.md §5): the token, the key path, the base URL and the current org.
// config.json and key are written mode 0600 in a 0700 folder. AGENTKUBEAPP_HOME moves the folder (tests, several accounts).
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { KeyObject } from 'node:crypto';
import { newCliKey, privateKeyFromPem, rawPublicKey } from './sign.js';

export const DEFAULT_BASE = 'https://agentkube.app/console';

export interface CliConfig {
  /** API base, no trailing slash. */
  base?: string;
  token?: string;
  /** the web's session cookie (ak_session) the server sets on the token's answers, sent back like a browser does, so
   *  the CLI stays signed in while accounts is briefly down, exactly as the console does. */
  cliSession?: string;
  /** The path of the private key (PKCS#8 PEM). */
  keyPath?: string;
  /** The organization the token acts in. */
  org?: string;
  email?: string;
  /** The project commands act in when --project isn't given (aka config project <slug>). */
  project?: string;
  /** off: no colour, as NO_COLOR (aka config colour off). */
  colour?: 'auto' | 'off';
  /** 2-1b (C10): the builder conversation last used per agent, keyed `<org>/<project>/<agent>`, as the console keeps it per
   *  organization and agent in the browser: `aka build agent X` again continues it. */
  builderSessions?: Record<string, string>;
}

/** 2-1b (C10): the key a builder conversation is remembered under. */
export const builderSessionKey = (org: string | undefined, project: string | undefined, agent: string) => `${org ?? '?'}/${project ?? '-'}/${agent}`;

export const configDir = (env: NodeJS.ProcessEnv = process.env) => env.AGENTKUBEAPP_HOME || path.join(homedir(), '.agentkubeapp');
const configFile = (dir: string) => path.join(dir, 'config.json');
export const keyFile = (dir: string) => path.join(dir, 'key');

function ensureDir(dir: string): void {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
}
function writePrivate(file: string, text: string): void {
  writeFileSync(file, text, { mode: 0o600 });
  chmodSync(file, 0o600); // an existing file keeps its mode on write
}

export function readConfig(dir = configDir()): CliConfig {
  try {
    const j = JSON.parse(readFileSync(configFile(dir), 'utf8')) as unknown;
    return j && typeof j === 'object' && !Array.isArray(j) ? (j as CliConfig) : {};
  } catch {
    return {};
  }
}
export function writeConfig(cfg: CliConfig, dir = configDir()): void {
  ensureDir(dir);
  writePrivate(configFile(dir), JSON.stringify(cfg, null, 2) + '\n');
}
export function updateConfig(patch: Partial<CliConfig>, dir = configDir()): CliConfig {
  const next = { ...readConfig(dir), ...patch };
  for (const k of Object.keys(next) as Array<keyof CliConfig>) if (next[k] === undefined) delete next[k];
  writeConfig(next, dir);
  return next;
}
/** Logout: the token, org and email go; the key and base stay (the key is made once). */
export function clearToken(dir = configDir()): CliConfig {
  return updateConfig({ token: undefined, cliSession: undefined, org: undefined, email: undefined }, dir);
}

/** where the client keeps its session cookie: this config folder (the plug of the client's SessionStore). */
export function configSessionStore(dir = configDir()): { get(): string | undefined; set(v: string): void } {
  return { get: () => readConfig(dir).cliSession, set: (v) => { if (readConfig(dir).token) updateConfig({ cliSession: v }, dir); } };
}

/** The base URL: --base, else AGENTKUBEAPP_BASE, else the saved one, else agentkube.app. */
export function resolveBase(o: { flag?: string; env?: NodeJS.ProcessEnv; config?: CliConfig } = {}): string {
  const b = o.flag || (o.env ?? process.env).AGENTKUBEAPP_BASE || o.config?.base || DEFAULT_BASE;
  return b.replace(/\/+$/, '');
}

/** The CLI's key: made once (mode 0600) and reused. */
export function loadOrCreateKey(dir = configDir()): { privateKey: KeyObject; publicKey: string; keyPath: string } {
  ensureDir(dir);
  const cfg = readConfig(dir);
  const file = cfg.keyPath || keyFile(dir);
  if (!existsSync(file)) {
    writePrivate(file, newCliKey().privateKeyPem);
    if (!cfg.keyPath) updateConfig({ keyPath: file }, dir);
  }
  const privateKey = privateKeyFromPem(readFileSync(file, 'utf8'));
  return { privateKey, publicKey: rawPublicKey(privateKey), keyPath: file };
}
/** The key if it exists (signed calls need it); null otherwise. */
export function loadKey(dir = configDir()): KeyObject | null {
  const file = readConfig(dir).keyPath || keyFile(dir);
  if (!existsSync(file)) return null;
  return privateKeyFromPem(readFileSync(file, 'utf8'));
}
