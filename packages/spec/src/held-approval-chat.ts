// A tool run's own approval request, asked in the chat of whoever may decide it: what the gateway held and who may approve,
// in one set of words for the console's card, the CLI's question and an app using the SDK. The decision is the Inbox's.
import { words, type WordSurface } from './words.js';

/** One package version the gateway held, with the advisories it was held for. */
export interface HeldPackage { name: string; version: string; advisories: Array<{ id: string; severity: string }> }
/** Who may decide an approval request: whether the person asking may (`you`), and who does ("Owner"). */
export interface RequestApprover { you: boolean; who: string }

/** "high", "critical" or "critical and high": the severities the packages were held for. */
function severitiesText(packages: readonly HeldPackage[]): string {
  const have = new Set(packages.flatMap((p) => p.advisories.map((a) => a.severity.toLowerCase())));
  return ['critical', 'high'].filter((s) => have.has(s)).join(' and ') || 'high';
}
/** The line over the packages: "These packages have high security advisories. …". */
export const heldPackagesText = (packages: readonly HeldPackage[], surface: WordSurface): string =>
  words(packages.length === 1 ? 'heldApproval.chat.package' : 'heldApproval.chat.packages', surface, { severity: severitiesText(packages) });
/** One package's advisories, each once: "GHSA-5p2g-fcmc-qvqq, GHSA-w3rx-r6r6-pgpr". */
export const heldAdvisoriesText = (p: HeldPackage): string => [...new Set(p.advisories.map((a) => a.id))].join(', ');
/** Someone else decides it: "Owner needs to approve this before it works." */
export const heldNeedsText = (who: string, surface: WordSurface): string => words('heldApproval.chat.needs', surface, { who });
/** Approved, here (`you`) or elsewhere: what happens next. `count`: how many packages it installs (0: not known). */
export function heldApprovedText(count: number, you: boolean, surface: WordSurface): string {
  if (!count) return words(you ? 'heldApproval.chat.approvedByYouPlain' : 'heldApproval.chat.approvedPlain', surface);
  return words(you ? 'heldApproval.chat.approvedByYou' : 'heldApproval.chat.approved', surface, { packages: `${count} package${count === 1 ? '' : 's'}` });
}
