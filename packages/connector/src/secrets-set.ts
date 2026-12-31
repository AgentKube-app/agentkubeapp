// Saving a key's value on this gateway (secrets.set). The gateway makes its own locking pair and answers the public half with
// secrets.inventory; a value arrives locked for this organization, this gateway and one name, is opened here and goes on one
// line of /data/.env. The value is never logged, never answered, and never part of an error.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isKeyAddress, isSealedValue, isSealKey, isSealTime, newSealKeyPair, openSealedValue, secretNameProblem, secretValueProblem, type SealKeyPair } from '@agentkubeapp/spec';
import { keepKeyAddress } from './key-addresses.js';
import { parseDotEnv, withDotEnvLine, writePrivate } from './store.js';
import type { SecretsSetResult } from './wire.js';

/** The locking pair's own file, apart from the pairing (connector.json), with the time each name was last saved. */
export const SEAL_KEY_FILE = 'seal-key.json';
/** A value is taken this long after the scan it was locked with, at most. */
const SEALED_FOR_MS = 24 * 60 * 60 * 1000;

export interface SecretKeeperOptions {
  dataDir: string;
  /** The container's environment, which wins over /data/.env. */
  env: Record<string, string | undefined>;
  /** The pairing: a sealed value is bound to both. */
  identity?: { org: string; connectorId: string };
}

type KeptPair = Partial<SealKeyPair> & { saved?: Record<string, number> };
const readText = async (file: string): Promise<string | null> => {
  try { return await fs.readFile(file, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
};
const why = (e: unknown) => (e as NodeJS.ErrnoException)?.code ?? 'failed';

export class SecretKeeper {
  private pair: Promise<SealKeyPair> | null = null;
  /** When each name was last saved, by this gateway's clock: a value locked before that is an old one, sent again. */
  private saved: Record<string, number> = {};
  /** One save at a time: each reads the file, changes its line and replaces it. */
  private turn: Promise<unknown> = Promise.resolve();

  constructor(private o: SecretKeeperOptions) {}

  /** The public locking key; the pair is made on the first ask and kept. */
  async sealKey(): Promise<string> { return (await this.keys()).publicKey; }

  /** The time a lock made now holds: after every save so far, also when the clock was set back. */
  sealAt(): number { return Math.max(Date.now(), ...Object.values(this.saved)) + 1; }

  private keys(): Promise<SealKeyPair> {
    this.pair ??= this.loadKeys().catch((e) => { this.pair = null; throw e; });
    return this.pair;
  }
  private async loadKeys(): Promise<SealKeyPair> {
    const file = path.join(this.o.dataDir, SEAL_KEY_FILE);
    const kept = await readText(file);
    if (kept) {
      let k: KeptPair | null = null;
      try { k = JSON.parse(kept) as KeptPair; } catch { /* a broken file: a new pair */ }
      if (isSealKey(k?.publicKey) && typeof k?.privateKey === 'string' && k.privateKey) {
        this.saved = Object.fromEntries(Object.entries(k.saved && typeof k.saved === 'object' ? k.saved : {}).filter(([, at]) => isSealTime(at)));
        return { publicKey: k.publicKey, privateKey: k.privateKey };
      }
    }
    const made = await newSealKeyPair();
    await this.keepKeys(made);
    return made;
  }
  private keepKeys = (pair: SealKeyPair, saved = this.saved) => writePrivate(path.join(this.o.dataDir, SEAL_KEY_FILE), JSON.stringify({ publicKey: pair.publicKey, privateKey: pair.privateKey, saved }, null, 2) + '\n');

  /** Opens and saves one value, with the address it may be sent to; or, with no value, keeps an address a person confirmed.
   *  Throws a plain reason, never the value. */
  async set(args: { name?: unknown; sealed?: unknown; address?: unknown }): Promise<SecretsSetResult> {
    const bad = secretNameProblem(args.name);
    if (bad) throw new Error(bad);
    const name = args.name as string;
    if (args.address !== undefined && !isKeyAddress(args.address)) throw new Error('That is not an address a key can be kept for.');
    const address = args.address as string | undefined;
    if (args.sealed === undefined && address !== undefined) {
      try { keepKeyAddress(this.o.dataDir, name, address); } catch (e) { throw new Error(`The gateway could not keep the address of ${name} (${why(e)}).`); }
      return { name, address };
    }
    const sealed = args.sealed;
    if (!isSealedValue(sealed)) throw new Error('The value is not locked as this gateway needs it.');
    const me = this.o.identity;
    if (!me) throw new Error('This gateway is not paired.');
    const pair = await this.keys();
    let value: string;
    try { value = await openSealedValue(sealed, pair, { org: me.org, gateway: me.connectorId, name, ...(address === undefined ? {} : { address }) }); }
    catch { throw new Error('This gateway can\'t open the value: it was locked for another name, address or gateway, or with an old key. Scan again, then enter it again.'); }
    const no = secretValueProblem(value);
    if (no) throw new Error(no);
    const done = this.turn.then(() => this.write(name, value, sealed.at, pair));
    this.turn = done.catch(() => undefined);
    await done;
    // the value is saved: an address that can't be kept here only means the key is not sent until it can
    if (address !== undefined) { try { keepKeyAddress(this.o.dataDir, name, address); } catch { /* said when the key is used */ } }
    return { name, source: '.env', ...(typeof this.o.env[name] === 'string' ? { shadowed: true as const } : {}), ...(address === undefined ? {} : { address }) };
  }

  private async write(name: string, value: string, at: number, pair: SealKeyPair): Promise<void> {
    const now = Date.now(); const last = Object.hasOwn(this.saved, name) ? this.saved[name] : 0;
    if (at <= last || at < now - SEALED_FOR_MS) throw new Error(`This value was locked before ${name} was last saved here, or too long ago. Scan again, then enter it again.`);
    const env = path.join(this.o.dataDir, '.env');
    try {
      // a link is followed, so the file it names is the one replaced
      const file = await fs.realpath(env).catch(() => env);
      const text = withDotEnvLine((await readText(file)) ?? '', name, value);
      if (parseDotEnv(text)[name] !== value) throw Object.assign(new Error('not read back'), { code: 'the file could not be read back' });
      await writePrivate(file, text);
    } catch (e) { throw new Error(`The gateway could not write /data/.env (${why(e)}). Nothing was saved.`); }
    // from here an earlier lock for this name is an old one, also after a restart
    this.saved = { ...this.saved, [name]: Math.max(now, at) };
    await this.keepKeys(pair).catch(() => undefined);
  }
}
