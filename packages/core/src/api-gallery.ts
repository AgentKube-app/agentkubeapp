// Capability 27, Gallery: the routes the console's Gallery › Templates, Create this agent and Publish to Gallery call, for
// `aka gallery` and `aka publish`. Thin wrappers: the server checks every signature (its verdict comes with each template),
// every role, every name and who approves; the CLI prints what it answers. Hosted only (the catalog is AgentKubeApp's).
import type { Client } from './client.js';
import { galleryBadgeOf as galleryBadgeOfBody, galleryHandoffCount as galleryHandoffCountOf, type GalleryBadge as GalleryBadgeKind } from '@agentkubeapp/spec';
export {
  GALLERY_SCOPE_LABELS, isGalleryScope, GALLERY_CATEGORIES, GALLERY_CATEGORY_LABELS, isGalleryCategory, type GalleryCategory, GALLERY_NO_CATALOG, GALLERY_NO_TEMPLATES, GALLERY_NO_TOOL_TEMPLATES, GALLERY_CHECK_OK, galleryCheckFailText, galleryCheckLine, galleryPublisherText,
  GALLERY_NAME_STATE_TEXT, GALLERY_CREATE_NOTE, galleryCreateTitle, galleryUseTitle, galleryBindsText, GALLERY_NOT_HERE, GALLERY_SECRET_NOT_CHECKED, GALLERY_TEAMS_NOTE,
  galleryScopeNote, galleryPublishButton, galleryPublishedText, galleryPublishQuestion, GALLERY_NEVER_SENT, GALLERY_NEEDS_HOSTED, galleryTitleOf, galleryScanMessage, galleryDescriptionOf, GALLERY_DESCRIPTION_MAX,
  galleryReplacesText, GALLERY_UNPUBLISH, galleryUnpublishQuestion, galleryUnpublishedText, GALLERY_UNPUBLISH_REFUSED, GALLERY_UNPUBLISH_GLOBAL, galleryMayUnpublish,
  GALLERY_HIDE, GALLERY_SHOW, GALLERY_HIDDEN_MARK, galleryHideQuestion, galleryShowQuestion, galleryHiddenText, galleryShownText, GALLERY_HIDE_REFUSED, GALLERY_HIDE_OWN,
  galleryReadmePath, GALLERY_README_LABEL, GALLERY_README_MAX, GALLERY_README_REQUIRED, galleryReadmeTooLong, galleryReadmeSource, GALLERY_TEAMS_NEVER_SENT, galleryHandoffsText, GALLERY_HANDOFFS_STANDARD, GALLERY_BEFORE_USE, galleryHandoffCount,
  isGalleryVerification, GALLERY_VERIFIED_BADGE, GALLERY_UNVERIFIED_BADGE, GALLERY_UNVERIFIED_WARNING, GALLERY_UNVERIFIED_ACCEPT, GALLERY_UNVERIFIED_NOT_ACCEPTED, type GalleryBadge, type GalleryVerifiedBy, GALLERY_BADGES, isGalleryBadge, GALLERY_BADGE_AGENTKUBEAPP, galleryOrgBadge, galleryBadgeText, galleryBadgeMark, galleryBadgeOf, GALLERY_PUBLISHED_BY, type GalleryVerification,
  type GalleryScope, type GalleryCheckLike, type GalleryNameState, type GalleryReplaces,
} from '@agentkubeapp/spec';

export interface GalleryFile { path: string; content: string }
/** A template's signed body (as the server sends it; checked by the server, never here). Format 2: no team names
 *  (`handoffs` counts the hand-offs that need a team; the setup notes are the file agents/<agent>/README.md). Format 1:
 *  `teams` (dropped at Create). */
export interface GalleryTemplateBody {
  v: 1 | 2; id: string; scope: 'org' | 'global'; org?: string; title: string; description: string; category: string; sample?: string; screenshot?: string;
  publisher: string; published: string; agent: string; files: GalleryFile[]; tools: string[]; builtinTools: string[]; skills: string[]; teams?: string[]; handoffs?: number; secrets: string[];
  /** A template for everyone that AgentKubeApp did not review (signed; Create needs the person's acceptance). */
  unverified?: true;
  /** The organization's own template, approved by its Owner or Admin (signed; absent on templates signed before it). */
  verifiedBy?: 'org';
}
export interface GalleryTemplate {
  id: string;
  template: { body: GalleryTemplateBody; signature: string; key: string };
  /** The server's verdict (capability 27): ok, or why not ('unchecked': it could not answer). */
  check: { ok: boolean; reason?: string; message?: string };
  /** Verified by AgentKubeApp: a template for everyone that passed the check. */
  verified: boolean;
  /** Unverified: a template for everyone that passed the check but AgentKubeApp did not review (from its signed body). */
  unverified?: boolean;
  /** The one badge (a template that passed the check): Verified by AgentKubeApp, Verified by <org>, or Unverified. */
  badge?: GalleryBadgeKind;
  /** This organization published it (Unpublish is for these; Hide from our Gallery is for the others). */
  mine?: boolean;
  /** Hidden from this organization's Gallery (only its Owner and Admin receive these). */
  hidden?: boolean;
}
/** A template's badge: the server's verdict, else its signed body (galleryBadgeOf); none when the check failed. */
export const galleryBadgeOfTemplate = (t: GalleryTemplate): GalleryBadgeKind | null => (!t.check.ok ? null : t.badge ?? galleryBadgeOfBody(t.template.body));
/** Whether a template is unverified: the server's verdict, else its signed body (a template for everyone, not reviewed). */
export const galleryIsUnverified = (t: GalleryTemplate): boolean => t.unverified === true || (t.template.body.scope === 'global' && t.template.body.unverified === true);
export interface GallerySnapshot { agent: string; files: GalleryFile[]; tools: string[]; builtinTools: string[]; skills: string[]; teams?: string[]; handoffs?: number; secrets: string[] }
export type GalleryNameStates = { agent: string; tools: Record<string, string>; skills: Record<string, string>; ok: boolean };
export interface GalleryCreateView {
  ok?: boolean; project: string; plan: { agent: string; tools: Record<string, string>; skills: Record<string, string> }; state: GalleryNameStates;
  builtinTools: Array<{ name: string; binds: boolean }>; secrets: string[]; teams?: string[]; agent?: string; written?: string[]; error?: string;
  /** Template v2: the publisher's setup notes (written beside the agent) and how many hand-offs need a team. */
  readme?: string; handoffs?: number;
  /** The template is unverified: Create needs `acceptUnverified`. */
  unverified?: boolean;
}
export interface GallerySubmission { id: string; scope: 'org' | 'global'; status: string; agent: string; title: string; [k: string]: unknown }

/** GET /api/catalog/templates: everyone's templates and this organization's own, each with the server's verdict. */
export const galleryTemplates = (c: Client) => c.request<{ templates: GalleryTemplate[] }>('GET', '/api/catalog/templates');
/** POST /api/catalog/snapshot: what Publish to Gallery would send, built by the server from the agent's real files. */
export const gallerySnapshot = (c: Client, agent: string, readme?: string) =>
  c.request<{ project: string; snapshot: GallerySnapshot; readmeFrom?: 'repository' | 'publish' }>('POST', '/api/catalog/snapshot', { agent, ...(readme !== undefined ? { readme } : {}) });
/** A template's setup notes (its README.md beside the agent), or null. */
export const galleryReadmeOf = (b: Pick<GalleryTemplateBody, 'agent' | 'files'>): string | null => b.files.find((f) => f.path === `agents/${b.agent}/README.md`)?.content ?? null;
/** How many hand-offs a template's agent needs a team for: the signed count (v2), else counted from its file (v1). */
export const galleryHandoffsOf = (b: Pick<GalleryTemplateBody, 'agent' | 'files' | 'handoffs'>): number => (typeof b.handoffs === 'number' ? b.handoffs : galleryHandoffCountOf(b.files.find((f) => f.path === `agents/${b.agent}.md`)?.content ?? ''));
/** POST /api/catalog/create: Create this agent (dryRun: the check only: name states, built-in tools that bind, secrets). */
export const galleryCreate = (c: Client, template: string, names: Partial<GalleryCreateView['plan']>, dryRun = false, acceptUnverified = false) =>
  c.request<GalleryCreateView>('POST', '/api/catalog/create', { template, names, ...(dryRun ? { dryRun: true } : {}), ...(acceptUnverified ? { acceptUnverified: true } : {}) });
/** Step 2 (S2-81): the organization's published template a publish of `agent` for `scope` would replace (the console's
 *  Publish dialog asks the same, through the account relay). */
export const galleryReplaces = (c: Client, org: string, agent: string, scope: string) =>
  c.request<{ replaces: { id: string; title: string; published: string } | null }>('GET', `/api/account/orgs/${encodeURIComponent(org)}/catalog/replaces?agent=${encodeURIComponent(agent)}&scope=${encodeURIComponent(scope)}`);
/** Step 2 (S2-82): Unpublish one of the organization's own templates (its Owner or Admin), as the console's Preview does. */
export const galleryUnpublish = (c: Client, org: string, id: string) =>
  c.request<{ ok: boolean; template: { id: string; title: string; scope: string; status: string } }>('POST', `/api/account/orgs/${encodeURIComponent(org)}/catalog/templates/${encodeURIComponent(id)}/unpublish`, {});
/** Hide from our Gallery (`hide`), or show it again: a template that is not the organization's own (its Owner or Admin), as
 *  the console's template page does. */
const galleryHideRoute = (c: Client, org: string, id: string, what: 'hide' | 'show') =>
  c.request<{ ok: boolean; template: { id: string; title: string; scope: string; hidden: boolean } }>('POST', `/api/account/orgs/${encodeURIComponent(org)}/catalog/templates/${encodeURIComponent(id)}/${what}`, {});
export const galleryHide = (c: Client, org: string, id: string) => galleryHideRoute(c, org, id, 'hide');
export const galleryShow = (c: Client, org: string, id: string) => galleryHideRoute(c, org, id, 'show');
/** Gallery package: a template the person sees, as a zip (template.json, the signed template, and its files under files/),
 *  base64 with the file name it saves as (the console's Download package, through the account relay). */
export const galleryPackage = (c: Client, org: string, id: string) =>
  c.request<{ id: string; filename: string; package: string }>('GET', `/api/account/orgs/${encodeURIComponent(org)}/catalog/templates/${encodeURIComponent(id)}/package`);
/** POST /api/catalog/import: Create this agent from a downloaded package (the zip as base64), as the console's Import
 *  package: the server refuses an unsigned or changed package, checks its signature, roles and names as Create does, and
 *  sends nothing to the Gallery. The answer adds the package's template and its publisher. */
export interface GalleryImportView extends GalleryCreateView { template?: GalleryTemplate['template']; publisher?: string; reason?: string }
export const galleryImport = (c: Client, pkg: string, names: Partial<GalleryCreateView['plan']>, dryRun = false, acceptUnverified = false) =>
  c.request<GalleryImportView>('POST', '/api/catalog/import', { package: pkg, names, ...(dryRun ? { dryRun: true } : {}), ...(acceptUnverified ? { acceptUnverified: true } : {}) });
/** POST /api/catalog/submissions: Publish to Gallery (the agent's name, the scope, for everyone verified or unverified, and
 *  the listing; never file content). */
export const gallerySubmit = (c: Client, body: { agent: string; scope: 'org' | 'global'; verification?: 'verified' | 'unverified'; title: string; description: string; category: string; sample?: string; readme?: string }) =>
  c.request<{ ok: boolean; autoApproved?: boolean; submission: GallerySubmission }>('POST', '/api/catalog/submissions', body);
