// Capability 27, Gallery: the routes the console's Gallery › Templates, Create this agent and Publish to Gallery call, for
// `aka gallery` and `aka publish`. Thin wrappers: the server checks every signature (its verdict comes with each template),
// every role, every name and who approves; the CLI prints what it answers. Hosted only (the catalog is AgentKubeApp's).
import type { Client } from './client.js';
export {
  GALLERY_SCOPE_LABELS, isGalleryScope, GALLERY_CATEGORIES, GALLERY_CATEGORY_LABELS, isGalleryCategory, type GalleryCategory, GALLERY_NO_CATALOG, GALLERY_NO_TEMPLATES, GALLERY_NO_TOOL_TEMPLATES, GALLERY_CHECK_OK, galleryCheckFailText, galleryCheckLine, galleryPublisherText,
  GALLERY_NAME_STATE_TEXT, GALLERY_CREATE_NOTE, galleryCreateTitle, galleryUseTitle, galleryBindsText, GALLERY_NOT_HERE, GALLERY_SECRET_NOT_CHECKED, GALLERY_TEAMS_NOTE,
  galleryScopeNote, galleryPublishButton, galleryPublishedText, galleryPublishQuestion, GALLERY_NEVER_SENT, GALLERY_NEEDS_HOSTED, galleryTitleOf, galleryScanMessage, galleryDescriptionOf, GALLERY_DESCRIPTION_MAX,
  galleryReplacesText, GALLERY_UNPUBLISH, galleryUnpublishQuestion, galleryUnpublishedText, GALLERY_UNPUBLISH_REFUSED, GALLERY_UNPUBLISH_GLOBAL,
  type GalleryScope, type GalleryCheckLike, type GalleryNameState, type GalleryReplaces,
} from '@agentkubeapp/spec';

export interface GalleryFile { path: string; content: string }
/** A template's signed body (as the server sends it; checked by the server, never here). */
export interface GalleryTemplateBody {
  v: 1; id: string; scope: 'org' | 'global'; org?: string; title: string; description: string; category: string; sample?: string; screenshot?: string;
  publisher: string; published: string; agent: string; files: GalleryFile[]; tools: string[]; builtinTools: string[]; skills: string[]; teams: string[]; secrets: string[];
}
export interface GalleryTemplate {
  id: string;
  template: { body: GalleryTemplateBody; signature: string; key: string };
  /** The server's verdict (capability 27): ok, or why not ('unchecked': it could not answer). */
  check: { ok: boolean; reason?: string; message?: string };
  /** Verified by AgentKubeApp: a template for everyone that passed the check. */
  verified: boolean;
}
export interface GallerySnapshot { agent: string; files: GalleryFile[]; tools: string[]; builtinTools: string[]; skills: string[]; teams: string[]; secrets: string[] }
export type GalleryNameStates = { agent: string; tools: Record<string, string>; skills: Record<string, string>; ok: boolean };
export interface GalleryCreateView {
  ok?: boolean; project: string; plan: { agent: string; tools: Record<string, string>; skills: Record<string, string> }; state: GalleryNameStates;
  builtinTools: Array<{ name: string; binds: boolean }>; secrets: string[]; teams: string[]; agent?: string; written?: string[]; error?: string;
}
export interface GallerySubmission { id: string; scope: 'org' | 'global'; status: string; agent: string; title: string; [k: string]: unknown }

/** GET /api/catalog/templates: everyone's templates and this organization's own, each with the server's verdict. */
export const galleryTemplates = (c: Client) => c.request<{ templates: GalleryTemplate[] }>('GET', '/api/catalog/templates');
/** POST /api/catalog/snapshot: what Publish to Gallery would send, built by the server from the agent's real files. */
export const gallerySnapshot = (c: Client, agent: string) => c.request<{ project: string; snapshot: GallerySnapshot }>('POST', '/api/catalog/snapshot', { agent });
/** POST /api/catalog/create: Create this agent (dryRun: the check only: name states, built-in tools that bind, secrets). */
export const galleryCreate = (c: Client, template: string, names: Partial<GalleryCreateView['plan']>, dryRun = false) =>
  c.request<GalleryCreateView>('POST', '/api/catalog/create', { template, names, ...(dryRun ? { dryRun: true } : {}) });
/** Step 2 (S2-81): the organization's published template a publish of `agent` for `scope` would replace (the console's
 *  Publish dialog asks the same, through the account relay). */
export const galleryReplaces = (c: Client, org: string, agent: string, scope: string) =>
  c.request<{ replaces: { id: string; title: string; published: string } | null }>('GET', `/api/account/orgs/${encodeURIComponent(org)}/catalog/replaces?agent=${encodeURIComponent(agent)}&scope=${encodeURIComponent(scope)}`);
/** Step 2 (S2-82): Unpublish one of the organization's own templates (its Owner or Admin), as the console's Preview does. */
export const galleryUnpublish = (c: Client, org: string, id: string) =>
  c.request<{ ok: boolean; template: { id: string; title: string; scope: string; status: string } }>('POST', `/api/account/orgs/${encodeURIComponent(org)}/catalog/templates/${encodeURIComponent(id)}/unpublish`, {});
/** POST /api/catalog/submissions: Publish to Gallery (the agent's name, the scope and the listing; never file content). */
export const gallerySubmit = (c: Client, body: { agent: string; scope: 'org' | 'global'; title: string; description: string; category: string; sample?: string }) =>
  c.request<{ ok: boolean; autoApproved?: boolean; submission: GallerySubmission }>('POST', '/api/catalog/submissions', body);
