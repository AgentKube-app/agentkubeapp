// 2-3a: the verified package list's file shape (the shipped list and an organization's packages.yaml), names as registries
// compare them, the installer's setting, and the Installed list's words (one source for the console and the CLI).
import { describe, it, expect } from 'vitest';
import {
  VERIFIED_PACKAGES_YAML, depsInstalledLine, installedRowText, packageKey, parseVerifiedFile, shippedVerified, verifiedLookup, withDepsMode,
} from '../src/index.js';

describe('the verified package list', () => {
  it('the shipped list parses with no problems: npm, PyPI and NuGet, each with a note, sorted, no duplicates', () => {
    const f = parseVerifiedFile(VERIFIED_PACKAGES_YAML, 'shipped');
    expect(f.problems).toEqual([]);
    for (const eco of ['npm', 'pypi', 'nuget'] as const) {
      const names = f.entries.filter((e) => e.ecosystem === eco).map((e) => e.name);
      expect(names.length).toBeGreaterThan(5);
      expect(names).toEqual([...names].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())));
      expect(new Set(names.map((n) => packageKey(eco, n))).size).toBe(names.length);
    }
    expect(f.entries.every((e) => e.note && e.source === 'shipped')).toBe(true);
    expect(shippedVerified().map((e) => e.name)).toEqual(expect.arrayContaining(['vite', 'react', 'typescript', 'requests', 'pymupdf', 'xunit', 'Microsoft.NET.Test.Sdk']));
  });
  it('an organization\'s packages.yaml: additions, blocks, the installer\'s setting; bad lines are reported, not thrown', () => {
    const f = parseVerifiedFile('dependencies: approve\nverified:\n  npm: [left-pad]\n  pip: [{ name: Flask, note: web }]\nblocked:\n  npm: [event-stream]\n  maven: [x]\n', 'org');
    expect(f.dependencies).toBe('approve');
    expect(f.entries).toEqual([{ ecosystem: 'npm', name: 'left-pad', source: 'org' }, { ecosystem: 'pypi', name: 'Flask', note: 'web', source: 'org' }]);
    expect(f.blocked).toEqual([{ ecosystem: 'npm', name: 'event-stream' }]);
    expect(f.problems).toEqual(['blocked: unknown ecosystem "maven" (npm, pypi or nuget)']);
    expect(parseVerifiedFile('dependencies: sometimes', 'org').problems).toEqual(['dependencies: auto, approve or off']);
    expect(parseVerifiedFile(': :', 'org').problems[0]).toMatch(/not valid YAML|expected a mapping/);
    const look = verifiedLookup([...shippedVerified(), ...f.entries], f.blocked);
    expect([look('pypi', 'flask'), look('pypi', 'Python_Dateutil'), look('npm', 'event-stream'), look('nuget', 'XUNIT'), look('npm', 'lefft-pad')]).toEqual(['verified', 'verified', 'blocked', 'verified', 'unlisted']);
  });
  it('the setting is written into packages.yaml, the rest of the file kept', () => {
    expect(withDepsMode(null, 'off')).toMatch(/^# The organization's package rules[\s\S]*dependencies: off\n$/);
    const kept = withDepsMode('# ours\ndependencies: auto\nverified:\n  npm: [left-pad]\n', 'approve');
    expect(kept).toContain('# ours'); expect(kept).toContain('dependencies: approve'); expect(kept).toContain('left-pad');
  });
});

describe('the Installed list\'s words', () => {
  it('one row, column by column, as the console and `aka gateway packages` show it', () => {
    const t = installedRowText({
      kind: 'project', state: 'installed', total: 212,
      packages: [{ ecosystem: 'npm', name: 'vite', version: '5.4.10', verified: 'verified' }, { ecosystem: 'npm', name: 'left-pad', version: '1.3.0', verified: 'unlisted' }],
      why: [{ tool: 'build-app', agent: 'react-lc', file: 'app/package.json' }], installedAt: '2026-12-02T03:11:09.000Z', how: 'approved by e2e-owner@example.test',
      checkedAt: '2026-12-03T03:00:00.000Z', advisories: [], size: 50331648, lastUsed: '2026-12-03T04:00:00.000Z',
    });
    expect(t).toEqual({
      What: 'vite 5.4.10, left-pad 1.3.0 +210 more (npm)', Kind: 'project dependency', Why: 'tool build-app, agent react-lc, app/package.json',
      'When and how': '2026-12-02 03:11 · approved by e2e-owner@example.test', Checks: 'OSV clean · re-checked 2026-12-03', Verified: 'no (warned): left-pad', Size: '48 MB', 'Last used': '2026-12-03 04:00',
    });
    // the image's built-ins were never checked at an install
    expect(installedRowText({ kind: 'image', state: 'installed', total: 1, packages: [], why: [], installedAt: null, how: 'in the image', checkedAt: null, advisories: [], size: null, lastUsed: null }).Checks).toBe('checked daily · not checked yet');
    expect(depsInstalledLine(212)).toBe('Installed 212 packages (checked)');
    expect(depsInstalledLine(1, ['left-pad'], true)).toBe('Project dependencies ready (1 package, checked, from the cache); not on the verified list: left-pad');
  });
});

describe('the new-advisory alert, naming the gateway(s)', () => {
  const a = [{ id: 'GHSA-1', severity: 'HIGH', package: 'axios@1.6.0' }];
  const dev = { id: 'gw_3f2a9c1d', label: 'dev-gw' };
  const prod = { id: 'gw_77aa0011', label: 'prod-gw' };
  it('one gateway: its label and short id; several: how many and their labels; none named: "your gateway"', async () => {
    const { installedAlertHead, installedAlertTextFor, installedAlertText, gatewayNameText, shortGatewayId } = await import('../src/index.js');
    expect(shortGatewayId('gw_3f2a9c1d')).toBe('gw_3f2a…');
    expect(shortGatewayId('gw_1')).toBe('gw_1');
    expect(gatewayNameText(dev)).toBe('dev-gw (gw_3f2a…)');
    expect(gatewayNameText({ id: 'gw_3f2a9c1d', label: '' })).toBe('gw_3f2a…');
    expect(installedAlertHead([{ advisories: a, gateway: dev }, { advisories: [], gateway: prod }])).toBe('1 package installed on gateway dev-gw (gw_3f2a…) has a new security advisory.');
    expect(installedAlertHead([{ advisories: a, gateway: dev }, { advisories: a, gateway: prod }, { advisories: a, gateway: prod }])).toBe('3 packages installed on 2 gateways (dev-gw, prod-gw) have a new security advisory.');
    expect(installedAlertHead([{ advisories: a }])).toBe('1 package installed on your gateway has a new security advisory.');
    expect(installedAlertHead([{ advisories: [] }])).toBe('');
    expect(installedAlertTextFor([{ advisories: a, gateway: dev }])).toBe('1 package installed on gateway dev-gw (gw_3f2a…) has a new security advisory. Review them in Settings › Execution & Gateway › Installed (aka gateway packages).');
    expect(installedAlertTextFor([])).toBe('');
    // today's text is kept for what still calls it
    expect(installedAlertText(1)).toBe('1 package installed on your gateway has a new security advisory. Review them in Settings › Engine and gateway › Installed (aka gateway packages).');
  });
});
