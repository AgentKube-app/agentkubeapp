// The lock for a key's value: it opens only for the same organization, gateway and name, with that gateway's pair; the
// checks on names, values and shapes; and no error ever holds the value.
import { describe, expect, it } from 'vitest';
import { isSealedValue, isSealKey, newSealKeyPair, openSealedValue, SECRET_VALUE_MAX_BYTES, sealValue, secretNameProblem, secretValueProblem } from '../src/index.js';

const FOR = { org: 'acme', gateway: 'gw-1', name: 'SERVICE_KEY' };
const AT = 1_700_000_000_000;
const VALUE = ' made-up "value" with = # and \'quotes\' é🔑 ';

describe('a sealed value', () => {
  it('opens to exactly what was typed, and is different each time', async () => {
    const pair = await newSealKeyPair();
    expect(isSealKey(pair.publicKey)).toBe(true);
    const [a, b] = [await sealValue(VALUE, pair.publicKey, FOR, AT), await sealValue(VALUE, pair.publicKey, FOR, AT)];
    expect(isSealedValue(a)).toBe(true);
    expect([a.key === b.key, a.iv === b.iv, a.data === b.data]).toEqual([false, false, false]);
    expect(JSON.stringify(a)).not.toContain('made-up');
    expect(await openSealedValue(a, pair, FOR)).toBe(VALUE);
    expect(await openSealedValue(b, pair, FOR)).toBe(VALUE);
  });
  it('does not open for another name, gateway or organization, with another pair, or once changed', async () => {
    const pair = await newSealKeyPair();
    const s = await sealValue(VALUE, pair.publicKey, FOR, AT);
    for (const other of [{ ...FOR, name: 'OTHER_KEY' }, { ...FOR, gateway: 'gw-2' }, { ...FOR, org: 'globex' }, { ...FOR, address: 'https://a.example' }]) await expect(openSealedValue(s, pair, other)).rejects.toThrow();
    await expect(openSealedValue(s, await newSealKeyPair(), FOR)).rejects.toThrow();
    const flip = (t: string) => (t[4] === 'A' ? t.slice(0, 4) + 'B' + t.slice(5) : t.slice(0, 4) + 'A' + t.slice(5));
    for (const bad of [{ ...s, data: flip(s.data) }, { ...s, iv: flip(s.iv) }, { ...s, at: AT + 1 }]) await expect(openSealedValue(bad, pair, FOR)).rejects.toThrow();
  });
  it('a value at the limit fits the shape; the checks refuse the rest, never repeating the value', async () => {
    const pair = await newSealKeyPair();
    const most = 'x'.repeat(SECRET_VALUE_MAX_BYTES);
    const s = await sealValue(most, pair.publicKey, FOR, AT);
    expect(isSealedValue(s)).toBe(true);
    expect(await openSealedValue(s, pair, FOR)).toBe(most);
    for (const v of ['', 'zz\nzz', 'zz\rzz', 'zz\tzz', 'zz\u0000zz', 'zz\u2028zz', 'zz\ud800zz', `${most}z`]) {
      const why = secretValueProblem(v);
      expect(why).toBeTruthy();
      expect(why).not.toContain('zz');
      await expect(sealValue(v, pair.publicKey, FOR, AT)).rejects.toThrow(why!);
    }
    for (const n of ['', '1A', 'A-B', 'A B', 'AGENTKUBEAPP_URL', 'AGENTKUBE_URL', 'NODE_OPTIONS', 'path', undefined]) expect(secretNameProblem(n)).toBeTruthy();
    // names that change what the gateway or its tools load, trust or call; and close ones that are plain keys
    for (const n of ['LD_AUDIT', 'LD_PRELOAD', 'DYLD_INSERT_LIBRARIES', 'BASH_ENV', 'ENV', 'NODE_TLS_REJECT_UNAUTHORIZED', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'GIT_SSH', 'GIT_SSH_COMMAND', 'GIT_CONFIG_COUNT', 'PYTHONSTARTUP', 'PERL5OPT', 'RUBYOPT', 'JAVA_TOOL_OPTIONS', 'NPM_CONFIG_REGISTRY', 'npm_config_registry', 'CURL_CA_BUNDLE', 'OPENSSL_CONF', 'DOTNET_STARTUP_HOOKS']) expect(secretNameProblem(n), n).toBeTruthy();
    for (const n of ['SERVICE_KEY', 'NPM_TOKEN', 'NODE_AUTH_TOKEN', 'GIT_TOKEN', 'PYTHONANYWHERE_TOKEN', 'ENV_KEY', 'SSL_KEY']) expect(secretNameProblem(n), n).toBeNull();
    await expect(sealValue('v', 'not-a-key', FOR, AT)).rejects.toThrow(/no key to lock/);
    for (const bad of [null, 'x', [], {}, { ...s, value: 'plain' }, { ...s, iv: 'short' }, { ...s, at: 0 }, { ...s, at: undefined }, { ...s, data: `${s.data}AAAA` }, { ...s, key: s.data.slice(0, 87) }]) expect(isSealedValue(bad)).toBe(false);
  });
});
