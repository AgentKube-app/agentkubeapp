// The release contract's two helpers and its route table.
import { describe, expect, it } from 'vitest';
import { AUDIT_SURFACE_HEADER, RELEASE_ROUTES, auditSurfaceOf, grantCovers, relayedAuditSurface, isProtectedEnvironment, telemetryClientValue, words } from '../src/index.js';

describe('auditSurfaceOf: the audit log\'s From from the client tag', () => {
  it('console, CLI and SDK by the tag telemetry reads; any other tag, or none, has none', () => {
    expect(auditSurfaceOf(telemetryClientValue('console', '0.3.0'))).toBe('console');
    expect(auditSurfaceOf('cli/0.3.0')).toBe('cli');
    expect(auditSurfaceOf(' sdk/1.2.3 ')).toBe('sdk');
    for (const t of [undefined, null, '', 'widget/1.0', 'desktop/1.0', 'mobile/1.0', 'cli', 'alm/1.0', 'system/1.0', 'CLI/0.3.0']) expect(auditSurfaceOf(t), String(t)).toBeUndefined();
  });
  it('the relayed surface (frontend to engine to accounts): console, cli or sdk only; never the tag', () => {
    expect(AUDIT_SURFACE_HEADER).toBe('x-agentkubeapp-audit-surface');
    for (const s of ['console', 'cli', 'sdk', ' cli ']) expect(relayedAuditSurface(s), s).toBe(s.trim());
    for (const s of [undefined, null, '', 'alm', 'system', 'cli/0.3.0', 'CLI', 'widget']) expect(relayedAuditSurface(s), String(s)).toBeUndefined();
  });
  it('the subject\'s words: who, as the roles given', () => {
    expect(words('audit.subject', 'console', { who: 'pat@example.com', roles: 'viewer' })).toBe('pat@example.com as viewer');
    expect(words('audit.subject', 'cli', { who: 'pat@example.com', roles: 'viewer' })).toBe(words('audit.subject', 'console', { who: 'pat@example.com', roles: 'viewer' }));
  });
});

describe('isProtectedEnvironment', () => {
  it('falls back to the production rule by name and tag', () => {
    expect(isProtectedEnvironment({ name: 'prod' })).toBe(true);
    expect(isProtectedEnvironment({ name: 'eu-live' })).toBe(true);
    expect(isProtectedEnvironment({ name: 'dev' })).toBe(false);
    expect(isProtectedEnvironment({ name: 'blue', tags: { tier: 'production' } })).toBe(true);
    expect(isProtectedEnvironment({ name: '' })).toBe(true);
  });
  it('the explicit switch wins both ways', () => {
    expect(isProtectedEnvironment({ name: 'prod', protected: false })).toBe(false);
    expect(isProtectedEnvironment({ name: 'dev', protected: true })).toBe(true);
  });
});

describe('grantCovers', () => {
  it('empty or absent scope covers every environment', () => {
    expect(grantCovers(undefined, 'prod')).toBe(true);
    expect(grantCovers(null, 'prod')).toBe(true);
    expect(grantCovers({}, 'prod')).toBe(true);
    expect(grantCovers({ environments: [] }, 'prod')).toBe(true);
  });
  it('a scope covers only its environments', () => {
    expect(grantCovers({ environments: ['dev', 'test'] }, 'dev')).toBe(true);
    expect(grantCovers({ environments: ['dev', 'test'] }, 'prod')).toBe(false);
  });
});

describe('RELEASE_ROUTES', () => {
  it('one row per id, each with a rule and its surface names', () => {
    const ids = RELEASE_ROUTES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of RELEASE_ROUTES) expect([r.id, !!r.rule, !!r.routes, !!r.sdk, !!r.cli]).toEqual([r.id, true, true, true, true]);
    expect(RELEASE_ROUTES.find((r) => r.id === 'audit.export')?.routes).toBe('auditExportPath');
    expect(RELEASE_ROUTES.find((r) => r.id === 'alm.disconnect')?.sdk).toBe('disconnectAlm');
  });
  it('the override note names Owners and Admins', () => {
    expect(words('deploy.overrideNote', 'console')).toContain('Owners and Admins can override');
  });
});
