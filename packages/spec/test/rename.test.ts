import { describe, expect, it } from 'vitest';
import { adoptOldHeaderNames, adoptOldSettingNames, adoptOldStorageKeys, currentSettingName, isLocalStatePath, withOldSettingNames } from '../src/index.js';

describe('the old agentkube names keep working', () => {
  it('settings: AGENTKUBE_* and AGENTFILE_* are read as AGENTKUBEAPP_*; the new name wins, then AGENTKUBE_', () => {
    const env: Record<string, string | undefined> = { AGENTKUBE_URL: 'old', AGENTFILE_URL: 'older', AGENTKUBEAPP_PAIR: 'new', AGENTKUBE_PAIR: 'old', AGENTFILE_DATA: 'x' };
    const used = adoptOldSettingNames(env, null);
    expect(env.AGENTKUBEAPP_URL).toBe('old');
    expect(env.AGENTKUBEAPP_PAIR).toBe('new');
    expect(env.AGENTKUBEAPP_DATA).toBe('x');
    expect(used.sort()).toEqual(['AGENTFILE_DATA', 'AGENTKUBE_URL']);
    expect(currentSettingName('agentkube_control_url')).toBe('AGENTKUBEAPP_CONTROL_URL');
    expect(currentSettingName('AGENTFILE_AUTH')).toBe('AGENTKUBEAPP_AUTH');
    expect(currentSettingName('OPENAI_API_KEY')).toBe('OPENAI_API_KEY');
  });
  it('tools get each AGENTKUBEAPP_ setting under its old name too', () => {
    expect(withOldSettingNames({ AGENTKUBEAPP_OUT_DIR: '/o', X: '1' })).toEqual({ AGENTKUBEAPP_OUT_DIR: '/o', AGENTKUBE_OUT_DIR: '/o', X: '1' });
  });
  it('headers: x-agentkube-* becomes x-agentkubeapp-*, the old one is dropped, and a new one already set is kept', () => {
    const h = new Headers({ 'x-agentkube-relay': 'tok', 'X-AgentKube-Actor': 'a@x.test', 'x-agentkubeapp-role': 'viewer', 'x-agentkube-role': 'owner', 'x-agentfile-builder': 'v1', accept: '*/*' });
    adoptOldHeaderNames(h);
    expect(h.get('x-agentkubeapp-relay')).toBe('tok');
    expect(h.get('x-agentkubeapp-actor')).toBe('a@x.test');
    expect(h.get('x-agentkubeapp-role')).toBe('viewer');
    expect(h.get('x-agentkubeapp-builder')).toBe('v1');
    expect(h.get('x-agentkube-relay')).toBeNull();
    expect(h.get('x-agentkube-role')).toBeNull();
    expect(h.get('accept')).toBe('*/*');
  });
  it('browser keys: agentkube.* and agentfile.* are copied once; an existing new key wins', () => {
    const m = new Map<string, string>([['agentkube.theme', 'dark'], ['agentfile.theme', 'light'], ['agentkube.who', 'a'], ['agentkubeapp.who', 'b'], ['other', '1']]);
    const store = { get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
    expect(adoptOldStorageKeys(store)).toBe(1);
    expect(m.get('agentkubeapp.theme')).toBe('dark');
    expect(m.get('agentkubeapp.who')).toBe('b');
    expect(adoptOldStorageKeys(store)).toBe(0);
  });
  it('local state: the old folders, and .agentkubeapp/ except runtime.json, licence and policy/', () => {
    for (const p of ['.agentkube', '.agentkube/x', '.agentfile/y', '.agentkubeapp/stats.json', '.AgentKubeApp/chats/a.json', '.agentkubeapp\\runtime.log']) expect(isLocalStatePath(p), p).toBe(true);
    for (const p of ['.agentkubeapp', '.agentkubeapp/', '.agentkubeapp/runtime.json', '.agentkubeapp/licence', '.agentkubeapp/policy/roles.md', 'agents/a.md', 'docs/.agentkube/x', '']) expect(isLocalStatePath(p), p).toBe(false);
  });
});
