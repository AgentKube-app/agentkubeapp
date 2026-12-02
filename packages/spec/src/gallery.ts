// Capability 27, Gallery: the words the console's Gallery › Templates, Create this agent and Publish to Gallery show, in
// one place, so the console and the `aka gallery` / `aka publish` commands say the same things. The rules (signatures,
// roles, names, who approves) stay the server's; nothing here decides anything.
import { parseAgent } from './parse.js';

/** Who sees a published template (spec-cloud's CATALOG_SCOPE_LABELS reads these). */
export type GalleryScope = 'org' | 'global';
export const GALLERY_SCOPE_LABELS: Record<GalleryScope, string> = { org: 'This organization', global: 'Everyone' };
export const isGalleryScope = (v: unknown): v is GalleryScope => v === 'org' || v === 'global';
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
export const GALLERY_SECRET_NOT_CHECKED = 'not checked (no gateway connected)';
export const GALLERY_TEAMS_NOTE = '(add these teams in Inbox › Teams)';

// ---- Publish to Gallery --------------------------------------------------------------------------------------------------
/** What each scope's choice says (`approver`: the organization's Owner or Admin, whose own org-scope submission is published
 *  at once). */
export function galleryScopeNote(scope: GalleryScope, approver: boolean): string {
  if (scope === 'global') return 'AgentKubeApp reviews it; every organization sees it, Verified.';
  return approver ? 'Published at once, as you are its Owner or Admin; only your organization sees it.' : 'Your Owner or Admin approves it; only your organization sees it.';
}
/** The dialog's button: Publish (published at once) or Submit for approval. */
export const galleryPublishButton = (atOnce: boolean) => (atOnce ? 'Publish' : 'Submit for approval');
/** After sending: published at once, or waiting for whom. */
export function galleryPublishedText(published: boolean, scope: GalleryScope): string {
  return published ? 'Published. Your organization sees it in Gallery › Templates.' : `Sent. It waits for ${scope === 'org' ? 'your organization’s Owner or Admin' : 'AgentKubeApp'} to approve it; you will see the result in Gallery › Templates under Your submissions.`;
}
/** The CLI's y/N question, naming who the publish reaches. */
export function galleryPublishQuestion(agent: string, scope: GalleryScope, approver: boolean): string {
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
