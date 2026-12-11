// Capability 27, Gallery: the words the console's Gallery › Templates, Create this agent and Publish to Gallery show, in
// one place, so the console and the `aka gallery` / `aka publish` commands say the same things. The rules (signatures,
// roles, names, who approves) stay the server's; nothing here decides anything.
import { parseAgent } from './parse.js';
import { words } from './words.js';

/** Who sees a published template (spec-cloud's CATALOG_SCOPE_LABELS reads these). */
export type GalleryScope = 'org' | 'global';
export const GALLERY_SCOPE_LABELS: Record<GalleryScope, string> = { org: 'This organization', global: 'Everyone' };
export const isGalleryScope = (v: unknown): v is GalleryScope => v === 'org' || v === 'global';
/** A template for everyone: verified (AgentKubeApp reviewed it) or unverified (approved by AgentKubeApp staff but published as
 *  its organization's, without that verification). Both are signed: the signature proves who published it and that it is unchanged, not that it was reviewed. */
export type GalleryVerification = 'verified' | 'unverified';
export const isGalleryVerification = (v: unknown): v is GalleryVerification => v === 'verified' || v === 'unverified';
export const GALLERY_VERIFIED_BADGE = 'Verified';
export const GALLERY_UNVERIFIED_BADGE = 'Unverified';

// ---- a template's badge (console item #16) ------------------------------------------------------------------------------
/** A template's one badge: Verified by AgentKubeApp (for everyone, reviewed by AgentKubeApp staff); Verified by <org> (the
 *  organization's own, approved by its Owner or Admin, whose own submission is approved at once; that organization only);
 *  Unverified (for everyone, not reviewed). The server's verdict sends it (`badge`); the console and `aka gallery` print it. */
export type GalleryBadge = 'agentkubeapp' | 'org' | 'unverified';
export const GALLERY_BADGES: readonly GalleryBadge[] = ['agentkubeapp', 'org', 'unverified'];
export const isGalleryBadge = (v: unknown): v is GalleryBadge => (GALLERY_BADGES as readonly unknown[]).includes(v);
/** Who verified an organization's own template, as its signed body says (`verifiedBy`): its Owner or Admin. */
export type GalleryVerifiedBy = 'org';
export const GALLERY_BADGE_AGENTKUBEAPP = 'Verified by AgentKubeApp';
export const galleryOrgBadge = (org: string) => `Verified by ${org}`;
/** The badge's words: `publisher` is the organization's name an organization's own template is signed with. */
export const galleryBadgeText = (badge: GalleryBadge, publisher: string): string => (badge === 'agentkubeapp' ? GALLERY_BADGE_AGENTKUBEAPP : badge === 'org' ? galleryOrgBadge(publisher) : GALLERY_UNVERIFIED_BADGE);
/** The mark before the words: ✓ for verified, ! for unverified. */
export const galleryBadgeMark = (badge: GalleryBadge): string => (badge === 'unverified' ? '!' : '✓');
/**
 * The badge a signed body earns. For everyone: Unverified when signed `unverified`, else Verified by AgentKubeApp. The
 * organization's own: Verified by <org>; a template signed before `verifiedBy` existed has none, and counts the same, as
 * an organization-scope template has only ever been published by its Owner or Admin (their own at once, a member's on
 * their approval).
 */
export function galleryBadgeOf(b: { scope: GalleryScope; unverified?: boolean; verifiedBy?: GalleryVerifiedBy }): GalleryBadge {
  if (b.scope === 'org') return 'org';
  return b.unverified === true ? 'unverified' : 'agentkubeapp';
}
/** The template page's About: "Published by <publisher>". */
export const GALLERY_PUBLISHED_BY = 'Published by';

/** The warning an unverified template shows (Preview, Create this agent) before the person accepts it. */
export const GALLERY_UNVERIFIED_WARNING = 'Unverified, use at your own risk: AgentKubeApp has not reviewed this template. Its signature proves who published it and that it has not changed since, not that it is safe. Read its files before you create it.';
/** What the person accepts (the console's checkbox, the CLI's y/N). */
export const GALLERY_UNVERIFIED_ACCEPT = 'I accept the risk of creating this agent from an unverified template';
/** The server's refusal of Create from an unverified template without that acceptance. */
export const GALLERY_UNVERIFIED_NOT_ACCEPTED = 'This template is unverified (not reviewed by AgentKubeApp): creating it needs your explicit acceptance of the risk.';
/** A template's category (spec-cloud's CATALOG_CATEGORIES and their labels read these). */
export const GALLERY_CATEGORIES = ['support', 'hr', 'sales', 'content', 'operations'] as const;
export type GalleryCategory = (typeof GALLERY_CATEGORIES)[number];
export const GALLERY_CATEGORY_LABELS: Record<GalleryCategory, string> = { support: 'Support', hr: 'HR', sales: 'Sales', content: 'Content', operations: 'Operations' };
export const isGalleryCategory = (v: unknown): v is GalleryCategory => (GALLERY_CATEGORIES as readonly unknown[]).includes(v);

/** Where there is no organization account (self-hosted, signed out): the catalog cannot be reached. */
export const GALLERY_NO_CATALOG = 'Templates come from the AgentKubeApp catalog, which this console cannot reach (it needs the hosted console).';
export const GALLERY_NO_TEMPLATES = 'No templates here yet. Publish one of your agents from its ⋯ menu: Publish to Gallery.';
export const GALLERY_NO_TOOL_TEMPLATES = 'No tool templates yet. Published agents bring their tools with them.';

// ---- the signature check's line (Preview) -------------------------------------------------------------------------------
export interface GalleryCheckLike { ok: boolean; reason?: string; message?: string }
export const GALLERY_CHECK_OK = 'Signature checked: unchanged since it was approved';
/** A failed check: the signature failed only when a check ran and said so; a server that could not answer is not a failure. */
export function galleryCheckFailText(check: GalleryCheckLike): string {
  if (check.ok) return '';
  if (check.reason === 'unchecked') return `Not checked yet: ${check.message ?? ''}`;
  return `Signature check failed: ${check.message ?? ''}`;
}
export const galleryCheckLine = (check: GalleryCheckLike): string => (check.ok ? GALLERY_CHECK_OK : galleryCheckFailText(check));
/** Preview's first line: who published it. */
export const galleryPublisherText = (verified: boolean, publisher: string) => (verified ? 'Verified by AgentKubeApp' : `Published by ${publisher}`);

// ---- Create this agent ---------------------------------------------------------------------------------------------------
export type GalleryNameState = 'free' | 'same' | 'taken' | 'invalid';
export const GALLERY_NAME_STATE_TEXT: Record<GalleryNameState, string> = { free: '', same: 'already here, the same file: reused', taken: 'taken in this workspace: choose another name', invalid: 'lowercase letters, digits, - and _' };
export const GALLERY_CREATE_NOTE = 'Copies the agent and its tools as new files into this project. Nothing in this workspace is overwritten: if a name is taken, choose another.';
export const galleryCreateTitle = (title: string) => `Create “${title}” in this project`;
export const galleryUseTitle = (agent: string) => `Create this agent · copies ${agent} and its tools into this project`;
export const galleryBindsText = (tool: string) => `binds to this workspace’s own tool ${tool}: check it does what the template expects`;
export const GALLERY_NOT_HERE = 'not in this workspace';
export const GALLERY_SECRET_NOT_CHECKED = words('gallery.secretNotChecked', 'console');
export const GALLERY_TEAMS_NOTE = '(add these teams in Inbox › Teams)';

// ---- hand-offs and setup notes (template format v2) ----------------------------------------------------------------------
// No hand-off target travels: the copy in a template names no team of the publisher's, and the created agent hands off to
// the customer's standard queue (the Inbox's unassigned queue) until the customer sets their own team. The publisher's
// setup notes travel instead, as a README.md beside the agent.
/** Where the setup notes are, in the publisher's repository, in the template and in the customer's repository. */
export const galleryReadmePath = (agent: string) => `agents/${agent}/README.md`;
/** What the setup notes are called (Publish, Preview, Create). */
export const GALLERY_README_LABEL = 'Setup notes (README.md)';
/** Setup notes typed at publish (not a README.md in the repository): at most this many characters. */
export const GALLERY_README_MAX = 2000;
/** The refusal when an agent that hands off has no setup notes. */
export const GALLERY_README_REQUIRED = 'This agent hands off to a team. Add a README (setup notes) that says what each hand-off is for and what the customer should set up; customers set up their own teams.';
/** Setup notes typed at publish that are too long. */
export const galleryReadmeTooLong = (agent: string) => `The setup notes are at most ${GALLERY_README_MAX.toLocaleString('en-US')} characters; for longer notes, add ${galleryReadmePath(agent)} to the repository.`;
/** Publish: where the setup notes come from. */
export const galleryReadmeSource = (from: 'repository' | 'publish' | null, agent: string) => (from === 'repository' ? `from ${galleryReadmePath(agent)}` : from === 'publish' ? 'given at publish' : 'none');
/** Publish: what is never sent about hand-offs. */
export const GALLERY_TEAMS_NEVER_SENT = 'Hand-off teams are never sent: customers set up their own.';
/** Preview and Create: how many hand-offs the customer sets a team for. */
export const galleryHandoffsText = (n: number) => `Hand-offs to set up: ${n}`;
/** Create: until the customer chooses a team, the hand-offs go to the standard queue. */
export const GALLERY_HANDOFFS_STANDARD = 'They go to the Inbox\'s unassigned queue until you set your own team (in the agent\'s Steps, or by asking the builder).';
/** Create: the line before the setup notes. */
export const GALLERY_BEFORE_USE = 'Before you use this agent:';

/**
 * How many hand-offs of an agent need a team: its default hand-off (`builder.handoff.team`, or a rule's `-> handoff` in a
 * step without its own team) counts once, and each step's own `- handoff:` once. 0 when the file does not parse.
 */
export function galleryHandoffCount(agentFile: string): number {
  const a = parseAgent(agentFile).agent;
  if (!a) return 0;
  const routes = (s: (typeof a.steps)[number]) => [...s.branches.map((b) => b.then), ...(s.else ? [s.else] : []), ...(s.decisions?.approved ? [s.decisions.approved] : []), ...(s.decisions?.changes ? [s.decisions.changes] : [])].some((q) => q.target.kind === 'handoff');
  const team = a.frontmatter.builder?.handoff?.team;
  const byDefault = (typeof team === 'string' && team.trim() !== '') || a.steps.some((s) => !s.handoff && routes(s));
  return (byDefault ? 1 : 0) + a.steps.filter((s) => s.handoff).length;
}

// ---- Publish to Gallery --------------------------------------------------------------------------------------------------
/** What each scope's choice says (`approver`: the organization's Owner or Admin, whose own org-scope submission is
 *  published at once; a submission for everyone, verified or unverified, waits for AgentKubeApp staff). */
export function galleryScopeNote(scope: GalleryScope, approver: boolean, verification: GalleryVerification = 'verified'): string {
  if (scope === 'global' && verification === 'unverified') return 'AgentKubeApp staff approve it; every organization then sees it, marked Unverified (published as your organization’s, not verified by AgentKubeApp).';
  if (scope === 'global') return 'AgentKubeApp reviews it; every organization sees it, Verified.';
  return approver ? 'Published at once, as you are its Owner or Admin; only your organization sees it.' : 'Your Owner or Admin approves it; only your organization sees it.';
}
/** The dialog's button: Publish (published at once) or Submit for approval. */
export const galleryPublishButton = (atOnce: boolean) => (atOnce ? 'Publish' : 'Submit for approval');
/** After sending: published at once, or waiting for whom. */
export function galleryPublishedText(published: boolean, scope: GalleryScope, verification: GalleryVerification = 'verified'): string {
  const unverified = scope === 'global' && verification === 'unverified';
  if (published) return unverified ? 'Published for everyone, marked Unverified. Every organization sees it in Gallery › Templates.' : 'Published. Your organization sees it in Gallery › Templates.';
  return `Sent. It waits for ${scope === 'org' ? 'your organization’s Owner or Admin' : 'AgentKubeApp'} to approve it${unverified ? ' (it is then marked Unverified)' : ''}; you will see the result in Gallery › Templates under Your submissions.`;
}
/** The CLI's y/N question, naming who the publish reaches. */
export function galleryPublishQuestion(agent: string, scope: GalleryScope, approver: boolean, verification: GalleryVerification = 'verified'): string {
  if (scope === 'global' && verification === 'unverified') return `Submit ${agent} for everyone, unverified (every organization, after AgentKubeApp staff approve it, marked Unverified)?`;
  if (scope === 'global') return `Submit ${agent} for everyone (every organization, after AgentKubeApp approves it)?`;
  return approver ? `Publish ${agent} to your organization now (everyone in it sees it at once)?` : `Submit ${agent} for your organization (its Owner or Admin approves it)?`;
}
/** Step 2 (S2-81): the template a publish would replace (the same agent, organization and scope), shown before sending. */
export interface GalleryReplaces { id: string; title: string; published: string }
export const galleryReplacesText = (r: GalleryReplaces): string => `This replaces your published template "${r.title}" (published ${(r.published ?? '').slice(0, 10)}).`;
/** Step 2 (S2-82): Unpublish takes a template out of the Gallery (agents already made from it keep their files). */
export const GALLERY_UNPUBLISH = 'Unpublish';
export const galleryUnpublishQuestion = (title: string, scope: GalleryScope): string => `Unpublish "${title}"? It leaves Gallery › Templates for ${scope === 'org' ? 'your organization' : 'every organization'}; agents already made from it keep their files.`;
export const galleryUnpublishedText = (title: string): string => `Unpublished "${title}".`;
export const GALLERY_UNPUBLISH_REFUSED = 'Unpublish · the organization’s Owner or Admin unpublishes its Gallery templates';
export const GALLERY_UNPUBLISH_GLOBAL = 'Unpublish · a template for everyone is unpublished by AgentKubeApp staff';
/** An unverified template for everyone is its organization's own: its Owner or Admin may unpublish it (as staff may). */
export const galleryMayUnpublish = (scope: GalleryScope, unverified: boolean): boolean => scope === 'org' || unverified;
/** Hide from our Gallery: an organization's Owner or Admin hides a template that is not its own (another organization's
 *  unverified template for everyone, or one verified by AgentKubeApp) from its own Gallery, and shows it again. Members
 *  other than the Owner or Admin no longer see it; the Owner and Admin see it marked Hidden. */
export const GALLERY_HIDE = 'Hide from our Gallery';
export const GALLERY_SHOW = 'Show in our Gallery';
export const GALLERY_HIDDEN_MARK = 'Hidden';
export const galleryHideQuestion = (title: string): string => `Hide "${title}" from your organization’s Gallery? Its members no longer see it; the Owner and Admin still see it, marked Hidden, and can show it again. Agents already made from it keep their files.`;
export const galleryShowQuestion = (title: string): string => `Show "${title}" in your organization’s Gallery again? Every member sees it again.`;
export const galleryHiddenText = (title: string): string => `Hidden "${title}" from your organization’s Gallery.`;
export const galleryShownText = (title: string): string => `"${title}" shows in your organization’s Gallery again.`;
export const GALLERY_HIDE_REFUSED = 'Hide from our Gallery · the organization’s Owner or Admin hides or shows Gallery templates';
export const GALLERY_HIDE_OWN = 'Hide from our Gallery · this is your organization’s own template: Unpublish it instead';
export const GALLERY_NEVER_SENT ='Never sent: members, emails, conversations, memory or knowledge.';
export const GALLERY_NEEDS_HOSTED = 'Publishing to the Gallery needs the hosted console (your organization’s account).';
/** The default description: the agent file's own `description`, cut to the listing's 400 characters (the dialog's). */
export function galleryDescriptionOf(agentFile: string): string {
  const d = parseAgent(agentFile).agent?.frontmatter.description;
  return typeof d === 'string' ? d.slice(0, GALLERY_DESCRIPTION_MAX) : '';
}
export const GALLERY_DESCRIPTION_MAX = 400;
/** The default title: the agent's name, humanised (the dialog's). */
export const galleryTitleOf = (agent: string) => agent.replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase());
/** The publish scan's message in full: the scan's sentence about people's addresses stops at "a ${NAME}",
 *  which reads as cut off; it is finished here, and every message ends as a sentence. */
export function galleryScanMessage(m: string): string {
  let t = (m || '').trim();
  if (/\$\{NAME\}$/.test(t)) t += ' placeholder (a secret set in Keys and secrets) instead';
  return t && !/[.!?)]$/.test(t) ? `${t}.` : t;
}
