// A held package's approval, asked in the chat: the words of the console's card, the CLI's question and the SDK.
import { describe, expect, it } from 'vitest';
import { heldAdvisoriesText, heldApprovedText, heldNeedsText, heldPackagesText, INBOX_APPROVAL_AFTER, inboxApprovalWaitText, type HeldPackage } from '../src/index.js';

const pkg = (name: string, ...advisories: Array<[string, string]>): HeldPackage => ({ name, version: '1.0.0', advisories: advisories.map(([id, severity]) => ({ id, severity })) });

describe('held packages, asked in the chat', () => {
  it('the line over the packages names their severities; the CLI\'s is a heading', () => {
    const high = [pkg('a', ['G1', 'HIGH']), pkg('b', ['G2', 'high'])];
    expect(heldPackagesText(high, 'console')).toBe('These packages have high security advisories. Approving installs these exact versions on your gateway.');
    expect(heldPackagesText(high, 'cli')).toBe('These packages have high security advisories:');
    expect(heldPackagesText([pkg('a', ['G1', 'critical'], ['G2', 'high'])], 'cli')).toBe('This package has critical and high security advisories:');
    expect(heldAdvisoriesText(pkg('a', ['G1', 'high'], ['G1', 'high'], ['G2', 'high']))).toBe('G1, G2');
  });
  it('who approves it, and what happens after', () => {
    expect(heldNeedsText('Owner', 'console')).toBe('Owner needs to approve this before it works.');
    expect(heldNeedsText('Owner', 'cli')).toBe('Owner needs to approve this before it works. It waits in the Inbox.');
    expect(heldApprovedText(3, true, 'console')).toBe('Approved by you. Installing 3 packages, then the tool runs again.');
    expect(heldApprovedText(1, false, 'console')).toBe('Approved. Installing 1 package, then the tool runs again.');
    expect(heldApprovedText(0, true, 'console')).toBe('Approved by you. The tool runs again.');
    expect(heldApprovedText(3, true, 'cli')).toBe('Approved. Installing, then the tool runs again.');
    expect(inboxApprovalWaitText()).toBe(`Waiting for approval in the Inbox… ${INBOX_APPROVAL_AFTER}`);
  });
});
