// packages refused for a security advisory, held for the organization's Owner: the approval's title and facts (the Inbox
// item), the Installed list, the run's line; and Checks naming the advisories below HIGH a set installed with.
import { describe, it, expect } from 'vitest';
import {
  HELD_APPROVAL_NOTE, INSTALLED_WAITING_HOW, checksText, depsApprovalLine, depsApprovalTitle, depsHeldLine, heldApprovalFacts, heldApprovalTitle, heldChecksText,
  heldHowText, heldWhat, installedRowText, type HeldAdvisory,
} from '../src/index.js';

const vite: HeldAdvisory = { ecosystem: 'npm', name: 'vite', version: '6.3.5', id: 'GHSA-vg6x-rcgg-rjx6', severity: 'high', summary: 'Vite server.fs.deny bypass' };
const vite2: HeldAdvisory = { ...vite, id: 'GHSA-xcj6-pq6g-qj4x', summary: 'Another' };
const tiny: HeldAdvisory = { ecosystem: 'npm', name: 'tinypool', version: '1.1.1', id: 'GHSA-tiny', severity: 'critical', summary: '' };
const router: HeldAdvisory = { ecosystem: 'npm', name: '@remix-run/router', version: '1.21.0', id: 'GHSA-r', severity: 'high', summary: 'x' };

describe('held packages words', () => {
  it('the approval: title and facts (one per package), what Approve does', () => {
    expect(heldWhat([vite, vite2, tiny, router])).toBe('vite 6.3.5, tinypool 1.1.1 +1 more');
    expect(heldApprovalTitle([vite, vite2, tiny])).toBe('install vite 6.3.5, tinypool 1.1.1 despite 3 security advisories');
    expect(heldApprovalTitle([vite])).toBe('install vite 6.3.5 despite 1 security advisory');
    expect(heldApprovalFacts([vite, vite2, tiny])).toEqual({
      'vite 6.3.5': 'GHSA-vg6x-rcgg-rjx6 (high): Vite server.fs.deny bypass; GHSA-xcj6-pq6g-qj4x (high): Another',
      'tinypool 1.1.1': 'GHSA-tiny (critical)',
    });
    // the version that fixes it, where OSV says (so Request changes can say "use the fixed version")
    expect(heldApprovalFacts([{ ...vite, fixed: '6.3.6' }])).toEqual({ 'vite 6.3.5': 'GHSA-vg6x-rcgg-rjx6 (high): Vite server.fs.deny bypass (fixed in 6.3.6)' });
    expect(HELD_APPROVAL_NOTE).toBe('Approve installs these exact versions despite the advisories, then the tool runs again. Malware is never installed.');
    expect(depsApprovalTitle(1)).toBe('install 1 project dependency');
    expect(depsApprovalTitle(12)).toBe('install 12 project dependencies');
  });
  it('the run\'s lines (what the agent reads), the Installed row of a held set, and How after approval', () => {
    expect(depsHeldLine([vite, vite2, tiny])).toBe('Held vite@6.3.5 (GHSA-vg6x-rcgg-rjx6, high) and 1 more for security advisories: waiting for your organization\'s Owner to approve installing these exact versions in the Inbox. The tool runs again by itself after the approval; do not install them another way or change their versions.');
    expect(depsApprovalLine(3)).toBe('Project dependencies need approval (3 packages): waiting for approval in the Inbox. The tool runs again by itself after the approval; do not install them another way.');
    const row = { kind: 'project', state: 'pending', total: 12, packages: [{ ecosystem: 'npm', name: 'vite', version: '6.3.5' }], why: [{ tool: 'build-app' }], installedAt: null, how: INSTALLED_WAITING_HOW, checkedAt: null, advisories: [], size: null, lastUsed: null, held: 'advisory' as const, refused: [vite, tiny] };
    expect(installedRowText(row)['When and how']).toBe('waiting for approval in the Inbox');
    expect(installedRowText(row).Checks).toBe('refused: 2 security advisories (high, critical)');
    expect(heldChecksText([vite])).toBe('refused: 1 security advisory (high)');
    expect(heldHowText('owner@example.test', [vite, vite2, vite])).toBe('approved by owner@example.test (advisories GHSA-vg6x-rcgg-rjx6, GHSA-xcj6-pq6g-qj4x)');
  });
  it('Checks names the advisories below HIGH a set was installed with (no longer "OSV clean")', () => {
    expect(checksText({ checkedAt: null, atInstall: [{ id: 'GHSA-m', severity: 'moderate' }, { id: 'GHSA-l', severity: 'low' }, { id: 'GHSA-m', severity: 'moderate' }] })).toBe('2 advisories at install: GHSA-m (moderate), GHSA-l (low)');
    expect(checksText({ checkedAt: '2026-12-02T10:00:00Z', atInstall: [{ id: 'GHSA-m', severity: 'moderate' }] })).toBe('1 advisory at install: GHSA-m (moderate) · re-checked 2026-12-02');
    expect(checksText({ checkedAt: null })).toBe('OSV clean at install');
    // new ones since install still come first
    expect(checksText({ checkedAt: null, advisories: [{ id: 'GHSA-n', severity: 'high' }], atInstall: [{ id: 'GHSA-m', severity: 'moderate' }] })).toBe('1 new advisory: GHSA-n (high)');
  });
});
