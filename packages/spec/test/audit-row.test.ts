// How one audit row is shown on every surface (the console, `aka audit`, Export to Excel, the AI apps' CSV).
import { describe, expect, it } from 'vitest';
import { auditCommitDetail, auditCommitOf, auditFromOf, type AuditRecord, type AuditSurface } from '../src/index.js';

describe('auditFromOf: the From column', () => {
  const from = (r: Partial<AuditRecord>) => (['console', 'cli', 'sdk'] as const).map((s) => auditFromOf(r, s));
  const same = (t: string) => [t, t, t];
  it('an AI app by its own name, "AI app" when it is unknown; a provider by the record\'s name for it', () => {
    expect(from({ surface: 'mcp', app: 'Claude Code' })).toEqual(same('Claude Code'));
    expect(from({ surface: 'mcp' })).toEqual(same('AI app'));
    expect(from({ surface: 'alm', provider: 'github' })).toEqual(same('github'));
    expect(from({ surface: 'alm' })).toEqual(same('ALM'));
  });
  it('every surface has words: no raw code shows, not even for one this version does not know', () => {
    const all: AuditSurface[] = ['console', 'cli', 'sdk', 'alm', 'system', 'mcp', 'a2a'];
    for (const surface of all) for (const t of from({ surface })) expect(t, surface).not.toBe(surface);
    expect(from({ surface: 'newer' as AuditSurface })).toEqual(same('—'));
    expect(from({})).toEqual(same('—'));
  });
});

describe('a row\'s commit', () => {
  const commit = '1a2b3c4'.padEnd(40, '0');
  const url = `https://github.com/acme/infra/commit/${commit}`;
  it('the full hash, its first 7 characters and its page', () => {
    expect(auditCommitOf({ detail: { commit, commitUrl: url } })).toEqual({ commit, short: '1a2b3c4', url });
    expect(auditCommitOf({ detail: { commit } })).toEqual({ commit, short: '1a2b3c4' });
    expect(auditCommitOf({ detail: { runId: '1' } })).toBeUndefined();
    expect(auditCommitOf({})).toBeUndefined();
  });
  it('anything that is not a full hash is no commit; a page that is not https, or another commit\'s, is dropped', () => {
    for (const bad of [undefined, null, 1, '', 'main', '1a2b3c4', commit.toUpperCase(), `${commit}0`]) expect(auditCommitDetail(bad, url), String(bad)).toEqual({});
    for (const bad of [undefined, `javascript:alert(1)//${commit}`, `http://github.com/a/b/commit/${commit}`, 'https://github.com/acme/infra', `https://x.test/" onclick="/${commit}`]) expect(auditCommitDetail(commit, bad), String(bad)).toEqual({ commit });
  });
});
