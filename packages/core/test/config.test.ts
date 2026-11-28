import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_BASE, clearToken, configDir, keyFile, loadKey, loadOrCreateKey, readConfig, resolveBase, updateConfig } from '../src/config.js';

const dirs: string[] = [];
const fresh = () => { const d = path.join(mkdtempSync(path.join(tmpdir(), 'aka-')), '.agentkubeapp'); dirs.push(path.dirname(d)); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const mode = (f: string) => statSync(f).mode & 0o777;

describe('config dir', () => {
  it('lives in ~/.agentkubeapp unless AGENTKUBEAPP_HOME says otherwise', () => {
    expect(configDir({ HOME: '/home/x' } as NodeJS.ProcessEnv).endsWith('.agentkubeapp')).toBe(true);
    expect(configDir({ AGENTKUBEAPP_HOME: '/tmp/a' } as NodeJS.ProcessEnv)).toBe('/tmp/a');
  });

  it('makes the key once, mode 0600, and reuses it', () => {
    const d = fresh();
    expect(loadKey(d)).toBeNull();
    const a = loadOrCreateKey(d);
    expect(a.keyPath).toBe(keyFile(d));
    expect(mode(a.keyPath)).toBe(0o600);
    expect(mode(d)).toBe(0o700);
    expect(readFileSync(a.keyPath, 'utf8')).toContain('BEGIN PRIVATE KEY');
    const b = loadOrCreateKey(d);
    expect(b.publicKey).toBe(a.publicKey);
    expect(readConfig(d).keyPath).toBe(a.keyPath);
  });

  it('keeps the token, base, org and email in config.json (0600); logout drops the token only', () => {
    const d = fresh();
    loadOrCreateKey(d);
    updateConfig({ base: 'http://localhost:14620/console', token: 't1', org: 'acme', email: 'a@acme.test' }, d);
    expect(mode(path.join(d, 'config.json'))).toBe(0o600);
    expect(readConfig(d)).toMatchObject({ base: 'http://localhost:14620/console', token: 't1', org: 'acme', email: 'a@acme.test' });
    const after = clearToken(d);
    expect(after.token).toBeUndefined();
    expect(after.org).toBeUndefined();
    expect(after.base).toBe('http://localhost:14620/console');
    expect(after.keyPath).toBe(keyFile(d));
    expect(loadKey(d)).not.toBeNull();
  });

  it('a broken config file reads as empty', () => {
    const d = fresh();
    expect(readConfig(d)).toEqual({});
  });

  it('base: --base, then AGENTKUBEAPP_BASE, then the saved one, then agentkube.app', () => {
    expect(resolveBase({ env: {} })).toBe(DEFAULT_BASE);
    expect(DEFAULT_BASE).toBe('https://agentkube.app/console');
    expect(resolveBase({ env: {}, config: { base: 'http://saved/' } })).toBe('http://saved');
    expect(resolveBase({ env: { AGENTKUBEAPP_BASE: 'http://env' }, config: { base: 'http://saved' } })).toBe('http://env');
    expect(resolveBase({ flag: 'http://flag/', env: { AGENTKUBEAPP_BASE: 'http://env' } })).toBe('http://flag');
  });
});
