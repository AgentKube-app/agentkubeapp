// Capability 27, Gallery (list, preview, create from and publish): the console's Gallery › Templates, a template's
// Preview, Create this agent and Publish to Gallery, on the same routes with the same server rules.
//   aka gallery [--kind all|agents|tools] [--category <c>] [--json]   the template cards, with the server's verdict on each
//   aka gallery <template> [--json]                                    Preview: who published it, the signature line, the
//                                                                      sample, built-in tools, the hand-offs to set up and
//                                                                      the setup notes (README.md), secrets, files
//   aka gallery create <template> [--agent <n>] [--tool a=b,…] [--skill a=b,…] [--accept-unverified] [--yes] [--json]
//                                                                      Create this agent: the server's dry run first (roles,
//                                                                      names, built-in tools that bind, secrets), then asks;
//                                                                      an unverified template shows its warning and asks
//                                                                      for acceptance first (--yes never accepts it; only
//                                                                      --accept-unverified does); after creating, the setup
//                                                                      notes and the hand-offs to set up
//   aka gallery download <template> [--out <file.zip>] [--json]
//                                                                      Download package: the template as a zip (template.json,
//                                                                      the signed template, and its files under files/), as the
//                                                                      template page's Download package
//   aka gallery import <file.zip> [--agent <n>] [--tool a=b,…] [--skill a=b,…] [--accept-unverified] [--yes] [--json]
//                                                                      Import package: Create this agent from a downloaded
//                                                                      package (the server refuses an unsigned or changed one,
//                                                                      then the same dry run, names and y/N as create, with who
//                                                                      published it); nothing is sent to the Gallery
//   aka gallery hide <template> [--yes] [--json] / aka gallery show <template> [--yes] [--json]
//                                                                      Hide from our Gallery (or show it again): a template
//                                                                      that is not the organization's own, by its Owner or
//                                                                      Admin, as the template page's button; the list marks
//                                                                      hidden ones (only the Owner and Admin receive them)
//   aka publish <agent> [--scope org|global] [--unverified] [--title …] [--description …] [--category …] [--sample …]
//                       [--readme-file <path> | --readme "<text>"] [--yes] [--json]
//                                                                      Publish to Gallery: what is sent, then a y/N that says
//                                                                      who it reaches (--unverified: for everyone after
//                                                                      AgentKubeApp staff approve it, marked Unverified); no hand-off
//                                                                      team is sent: the setup notes say what to set up
// A person who may not act is refused with the server's own words before anything is asked (the dry run's and the
// snapshot's refusals). The words are spec's (gallery.ts), as the console's.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { usageOf } from '../commands.js';
import { form } from '../grammar.js';
import {
  ApiError, galleryCreate, galleryImport, galleryPackage, gallerySnapshot, gallerySubmit, galleryTemplates, gatewaySecrets, galleryDescriptionOf, whoAmI,
  GALLERY_CATEGORIES, GALLERY_CATEGORY_LABELS, GALLERY_CREATE_NOTE, GALLERY_NAME_STATE_TEXT, GALLERY_NEEDS_HOSTED, GALLERY_NEVER_SENT, GALLERY_NO_CATALOG, GALLERY_NO_TEMPLATES,
  GALLERY_NO_TOOL_TEMPLATES, GALLERY_NOT_HERE, GALLERY_SCOPE_LABELS, GALLERY_SECRET_NOT_CHECKED, galleryBindsText, galleryCheckFailText, galleryCheckLine,
  galleryCreateTitle, galleryPublishedText, galleryPublishQuestion, galleryScopeNote, galleryTitleOf, isGalleryCategory, isGalleryScope,
  galleryReplaces, galleryReplacesText, galleryUnpublish, galleryUnpublishQuestion, galleryUnpublishedText, GALLERY_UNPUBLISH_GLOBAL, GALLERY_UNPUBLISH_REFUSED,
  galleryIsUnverified, galleryMayUnpublish, galleryReadmeOf, galleryHandoffsOf, galleryHandoffsText, galleryReadmeSource, GALLERY_BEFORE_USE, GALLERY_HANDOFFS_STANDARD, GALLERY_README_LABEL, GALLERY_TEAMS_NEVER_SENT, GALLERY_UNVERIFIED_ACCEPT, GALLERY_UNVERIFIED_BADGE, GALLERY_UNVERIFIED_WARNING, GALLERY_PUBLISHED_BY, galleryBadgeMark, galleryBadgeOfTemplate, galleryBadgeText, type GalleryVerification,
  galleryHide, galleryShow, galleryHideQuestion, galleryShowQuestion, galleryHiddenText, galleryShownText, GALLERY_HIDDEN_MARK, GALLERY_HIDE_REFUSED, GALLERY_HIDE_OWN,
  type Client, type GalleryCreateView, type GalleryNameState, type GalleryTemplate, type GalleryTemplateBody, type Me, words,
} from '@agentkubeapp/core';
import { decideGallerySubmission, gallerySubmission, gallerySubmissions, type GallerySubmissionView } from '@agentkubeapp/core';
import { client, confirm, failed, fields, json, readLocal, str, type Ctx } from './context.js';

const GALLERY_USAGE = usageOf('gallery', 'gallery preview', 'gallery create', 'gallery download', 'gallery import', 'gallery unpublish', 'gallery hide', 'gallery show', 'gallery submissions', 'gallery review', 'gallery approve', 'gallery reject');
const CREATE_USAGE = usageOf('gallery create');
const DOWNLOAD_USAGE = usageOf('gallery download');
const IMPORT_USAGE = usageOf('gallery import');
const UNPUBLISH_USAGE = usageOf('gallery unpublish');
const HIDE_USAGE = usageOf('gallery hide');
const SHOW_USAGE = usageOf('gallery show');
const PUBLISH_USAGE = usageOf('publish');

/** The signed-in person's organization and whether they approve their organization's Gallery (Owner or Admin). */
async function whoIs(c: Client): Promise<{ org: string; approver: boolean; email: string }> {
  const me: Me = await whoAmI(c);
  const can = (me.can ?? {}) as { owner?: unknown; admin?: unknown };
  return { org: str(me.user?.org), approver: can.owner === true || can.admin === true, email: str(me.user?.email).toLowerCase() };
}
/** `a=b,c=d` → { a: 'b', c: 'd' }; null when a pair is not `from=to`. */
function renames(v: string | undefined): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const pair of (v ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
    const m = /^([^=\s]+)=([^=\s]+)$/.exec(pair);
    if (!m) return null;
    out[m[1]] = m[2].toLowerCase();
  }
  return out;
}
/** Set or missing for each secret, from Keys and secrets' scan (the paired gateway); null when it cannot say (as the console). */
async function secretStates(ctx: Ctx): Promise<Record<string, 'set' | 'missing'> | null> {
  try {
    const s = await gatewaySecrets(ctx.sdk()) as { keys?: Array<{ name: string; status: 'set' | 'missing' }> };
    return Array.isArray(s.keys) ? Object.fromEntries(s.keys.map((k) => [k.name, k.status])) : null;
  } catch { return null; }
}

/** The templates (everyone's and this organization's), each with the server's verdict; the console's empty text when the
 *  catalog cannot be reached. */
async function templatesOf(ctx: Ctx, c: Client): Promise<GalleryTemplate[] | null> {
  const who = await whoIs(c);
  if (!who.org) { ctx.io.err(`${ctx.ui.fail(GALLERY_NO_CATALOG)}\n`); return null; }
  try { return (await galleryTemplates(c)).templates ?? []; } catch (e) {
    // a server without the catalog (as the console's 404) says the console's words
    if (e instanceof ApiError && e.status === 404) { ctx.io.err(`${ctx.ui.fail(GALLERY_NO_CATALOG)}\n`); return null; }
    throw e;
  }
}
/** A template by its id, its agent's name or its title (as typed, any case). */
function findTemplate(ctx: Ctx, list: GalleryTemplate[], name: string): GalleryTemplate | number {
  const q = name.trim().toLowerCase();
  const byId = list.find((t) => t.id === name.trim());
  if (byId) return byId;
  const found = list.filter((t) => t.template.body.agent.toLowerCase() === q || t.template.body.title.toLowerCase() === q);
  if (found.length === 1) return found[0];
  if (!found.length) { ctx.io.err(`${ctx.ui.fail(words('gallery.noTemplateCalled', 'cli', { name }))}  ${ctx.ui.grey('(aka gallery)')}\n`); return 1; }
  ctx.io.err(`${ctx.ui.fail(`${found.length} templates are called "${name}"; name one by its id:`)}\n${found.map((t) => `  ${t.id}  ${ctx.ui.grey(`${t.template.body.title} · ${t.template.body.publisher}`)}`).join('\n')}\n`);
  return 2;
}
const categoryLabel = (c: string) => (isGalleryCategory(c) ? GALLERY_CATEGORY_LABELS[c] : c);
/** The setup notes, indented under their label. */
const readmeLines = (ctx: Ctx, label: string, text: string) => `  ${ctx.ui.white(label)}\n${text.replace(/\s+$/, '').split('\n').map((l) => `    ${l}`).join('\n')}\n`;

export async function gallery(ctx: Ctx): Promise<number> {
  const [, sub, ...rest] = ctx.words;
  if (sub === 'create') return await galleryCreateCommand(ctx, rest);
  if (sub === 'unpublish') return await galleryUnpublishCommand(ctx, rest);
  if (sub === 'hide' || sub === 'show') return await galleryHideCommand(ctx, rest, sub === 'hide');
  if (sub === 'download') return await galleryDownloadCommand(ctx, rest);
  if (sub === 'import') return await galleryImportCommand(ctx, rest);
  // step 3C: the console's Waiting for your approval, Your submissions and Review
  if (sub === 'submissions') return await gallerySubmissionsCommand(ctx, rest);
  if (sub === 'review') return await galleryReviewCommand(ctx, rest);
  if (sub === 'approve' || sub === 'reject') return await galleryDecideCommand(ctx, rest, sub);
  if (sub && rest.length) throw ctx.usage(GALLERY_USAGE);
  const kind = ctx.flags.kind ?? 'all';
  if (!['all', 'agents', 'tools'].includes(kind)) throw ctx.usage(`--kind is all, agents or tools. ${GALLERY_USAGE}`);
  const cat = ctx.flags.category;
  if (cat !== undefined && !isGalleryCategory(cat)) throw ctx.usage(`--category is ${GALLERY_CATEGORIES.join(', ')}. ${GALLERY_USAGE}`);
  const c = client(ctx);
  const list = await templatesOf(ctx, c);
  if (!list) return 1;
  if (sub) {
    const t = findTemplate(ctx, list, sub);
    if (typeof t === 'number') return t;
    return await preview(ctx, c, t);
  }
  // the console's filters: the kind tab (tool templates: none yet, published agents bring their tools) and the category chip
  const shown = list.filter((t) => kind !== 'tools' && (cat === undefined || t.template.body.category === cat));
  if (json(ctx, { templates: shown })) return 0;
  const { ui, io } = ctx;
  if (!shown.length) { io.out(`  ${ui.grey(kind === 'tools' ? GALLERY_NO_TOOL_TEMPLATES : GALLERY_NO_TEMPLATES)}\n`); return 0; }
  for (const t of shown) {
    const b = t.template.body;
    const ok = t.check.ok;
    const b2 = badgeText(ctx, t);
    const badge = b2 ? `${b2} ${ui.grey('·')} ` : '';
    io.out(`  ${ui.white(b.title)}  ${badge}${t.hidden === true ? `${ui.amber(GALLERY_HIDDEN_MARK)} ${ui.grey('·')} ` : ''}${ui.grey([categoryLabel(b.category), b.publisher, t.id].join(' · '))}\n`);
    io.out(`    ${b.description}\n`);
    if (b.tools.length) io.out(`    ${ui.grey(`tools: ${b.tools.join(', ')}`)}\n`);
    if (!ok) io.out(`    ${ui.red(galleryCheckFailText(t.check))}\n`);
  }
  io.out(`\n  ${ui.grey('Preview: aka gallery <template> · Create: aka gallery create <template>')}\n`);
  return 0;
}

/** A template's one badge, as the console's template page draws it (console item #16): ✓ Verified by AgentKubeApp,
 *  ✓ Verified by <org>, or ! Unverified; none when the check failed. */
function badgeText(ctx: Ctx, t: GalleryTemplate): string {
  const kind = galleryBadgeOfTemplate(t);
  if (!kind) return '';
  const text = `${galleryBadgeMark(kind)} ${galleryBadgeText(kind, t.template.body.publisher)}`;
  return kind === 'unverified' ? ctx.ui.amber(text) : ctx.ui.green(text);
}

/** A template's Preview, as the console draws it. */
async function preview(ctx: Ctx, c: Client, t: GalleryTemplate): Promise<number> {
  if (json(ctx, t)) return 0;
  const { ui, io } = ctx;
  const b = t.template.body;
  const secrets = b.secrets.length ? await secretStates(ctx) : null;
  const badge = badgeText(ctx, t);
  io.out(`  ${ui.white(b.title)}  ${badge ? `${badge}  ` : ''}${ui.grey(t.id)}\n`);
  io.out(`  ${ui.grey(`${GALLERY_PUBLISHED_BY} ${b.publisher} · ${categoryLabel(b.category)} · ${b.published.slice(0, 10)}`)}\n`);
  io.out(`  ${t.check.ok ? ui.green(galleryCheckLine(t.check)) : t.check.reason === 'unchecked' ? ui.grey(galleryCheckLine(t.check)) : ui.red(galleryCheckLine(t.check))}\n`);
  if (galleryIsUnverified(t)) io.out(`  ${ui.amber(GALLERY_UNVERIFIED_WARNING)}\n`);
  io.out(`  ${b.description}\n`);
  if (b.sample) io.out(`\n${b.sample.split('\n').map((l) => `    ${ui.grey(l)}`).join('\n')}\n`);
  const rows: Array<[string, string]> = [];
  if (b.builtinTools.length) rows.push(['Built-in tools', b.builtinTools.join(', ')]);
  const handoffs = galleryHandoffsOf(b);
  if (handoffs) rows.push(['Hand-offs', `${galleryHandoffsText(handoffs)} ${ui.grey(`· ${GALLERY_HANDOFFS_STANDARD}`)}`]);
  io.out(`\n${rows.length ? fields(ui, rows) : ''}`);
  const readme = galleryReadmeOf(b);
  if (readme !== null) io.out(readmeLines(ctx, GALLERY_README_LABEL, readme));
  io.out(`  ${ui.white(words('gallery.secretsItNeeds', 'cli'))}\n`);
  if (!b.secrets.length) io.out(`    ${ui.grey(words('gallery.noneListed', 'cli'))}\n`);
  for (const n of b.secrets) {
    const st = secrets?.[n];
    io.out(`    ${n}  ${st === 'set' ? ui.green('set') : st === 'missing' ? ui.red('missing') : secrets === null ? ui.grey(words('gallery.secretNotChecked', 'cli')) : ui.red('missing')}\n`);
  }
  if (b.secrets.length) io.out(`    ${ui.grey('Open Secrets & Credentials: aka gateway secrets')}\n`);
  io.out(`  ${ui.white('Files')}\n${b.files.map((f) => `    ${f.path}`).join('\n')}\n`);
  io.out(`\n  ${ui.grey(t.check.ok ? `Create it: aka gallery create ${t.id} · the files: aka gallery ${t.id} --json` : `the files: aka gallery ${t.id} --json`)}\n`);
  return 0;
}

/** --agent, --tool and --skill as the names Create sends; null when --tool or --skill is not `<from>=<to>,…`. */
function namesOf(ctx: Ctx): Partial<GalleryCreateView['plan']> | null {
  const tools = renames(ctx.flags.tool); const skills = renames(ctx.flags.skill);
  if (!tools || !skills) return null;
  return { ...(ctx.flags.agent ? { agent: ctx.flags.agent.trim().toLowerCase() } : {}), ...(Object.keys(tools).length ? { tools } : {}), ...(Object.keys(skills).length ? { skills } : {}) };
}
/** Create's route for one template (by id) or one package: the dry run, or Create with the acceptance. */
type CreateRun = (dryRun: boolean, acceptUnverified: boolean) => Promise<GalleryCreateView>;
/** The dry run's view: a name clash (409) answers with the same view. */
async function dryRunOf(run: CreateRun): Promise<GalleryCreateView> {
  try { return await run(true, false); } catch (e) {
    if (e instanceof ApiError && e.status === 409 && e.body && typeof e.body === 'object' && 'state' in e.body) return e.body as GalleryCreateView;
    throw e;
  }
}

/** Create this agent: the server's dry run first, then the person's y/N, then the same all-or-nothing route. */
async function galleryCreateCommand(ctx: Ctx, args: string[]): Promise<number> {
  const [name, ...extra] = args;
  if (!name || extra.length) throw ctx.usage(CREATE_USAGE);
  const names = namesOf(ctx);
  if (!names) throw ctx.usage(`--tool and --skill take <from>=<to>,…. ${CREATE_USAGE}`);
  const c = client(ctx);
  const list = await templatesOf(ctx, c);
  if (!list) return 1;
  const t = findTemplate(ctx, list, name);
  if (typeof t === 'number') return t;
  // a template the server did not verify cannot be created (the console's Create this agent is disabled with this line)
  if (!t.check.ok) { ctx.io.err(`${ctx.ui.fail(galleryCheckFailText(t.check))}\n`); return 1; }
  return await createFlow(ctx, t.template.body, (dryRun, accept) => galleryCreate(c, t.id, names, dryRun, accept), galleryIsUnverified(t));
}

/** Create's steps after the template is known (create and import): the server's check, before anything is asked (roles on
 *  this project, the names, built-in tools that bind, secrets), the unverified acceptance, the y/N, then Create. */
async function createFlow(ctx: Ctx, b: GalleryTemplateBody, run: CreateRun, knownUnverified: boolean, o: { first?: GalleryCreateView; publisher?: string } = {}): Promise<number> {
  const { ui, io } = ctx;
  let view;
  try { view = o.first ?? await dryRunOf(run); } catch (e) { return failed(ctx, e); }
  const secrets = b.secrets.length ? await secretStates(ctx) : null;
  const st = view.state;
  const nameRow = (label: string, value: string, s: string | undefined): [string, string] => {
    const text = s ? GALLERY_NAME_STATE_TEXT[s as GalleryNameState] : '';
    return [label, `${value}${text ? ` ${s === 'same' ? ui.grey(`· ${text}`) : ui.red(`· ${text}`)}` : ''}`];
  };
  io.out(`  ${ui.white(galleryCreateTitle(b.title))}\n${o.publisher !== undefined ? `  ${ui.grey(`${GALLERY_PUBLISHED_BY} ${o.publisher}`)}\n` : ''}  ${ui.grey(GALLERY_CREATE_NOTE)}\n\n`);
  io.out(fields(ui, [
    nameRow(words('gallery.agentName', 'cli'), view.plan.agent, st.agent),
    ...Object.entries(view.plan.tools).map(([from, to]) => nameRow(`Tool ${from}`, to, st.tools[from])),
    ...Object.entries(view.plan.skills).map(([from, to]) => nameRow(`Skill ${from}`, to, st.skills[from])),
  ]));
  io.out(`\n  ${ui.white(words('gallery.builtinExpects', 'cli'))}\n`);
  if (!b.builtinTools.length) io.out(`    ${ui.grey(words('gallery.noneListed', 'cli'))}\n`);
  for (const n of b.builtinTools) io.out(`    ${n}  ${view.builtinTools.find((x) => x.name === n)?.binds ? ui.red(galleryBindsText(n)) : ui.grey(GALLERY_NOT_HERE)}\n`);
  io.out(`  ${ui.white(words('gallery.secretsItNeeds', 'cli'))}\n`);
  if (!b.secrets.length) io.out(`    ${ui.grey(words('gallery.noneListed', 'cli'))}\n`);
  for (const n of b.secrets) { const s2 = secrets?.[n]; io.out(`    ${n}  ${s2 === 'set' ? ui.green('set') : s2 === 'missing' ? ui.red('missing') : ui.grey(GALLERY_SECRET_NOT_CHECKED)}\n`); }
  if (!st.ok) {
    io.err(`\n${ui.fail('A name is taken or not valid here; choose another')} ${ui.grey('(--agent <name>, --tool <from>=<to>, --skill <from>=<to>)')}\n`);
    return 1;
  }
  io.out('\n');
  // an unverified template: its warning, then its own acceptance (--accept-unverified, or y/N); --yes alone never accepts it
  const unverified = view.unverified === true || knownUnverified;
  if (unverified) {
    io.out(`  ${ui.amber(GALLERY_UNVERIFIED_WARNING)}\n\n`);
    if (!ctx.flags['accept-unverified']) {
      if (ctx.flags.yes) { io.err(`${ui.fail('This template is unverified: --yes does not accept that. Add --accept-unverified to accept the risk.')}\n`); return 1; }
      if (!(await confirm(ctx, `${GALLERY_UNVERIFIED_ACCEPT}?`, { no: 'Not created.' }))) return 1;
    }
  }
  if (!(await confirm(ctx, `Create this agent (${view.plan.agent}) in project ${view.project}?`, { no: 'Not created.' }))) return 1;
  let done;
  try { done = await run(false, unverified); } catch (e) { return failed(ctx, e); }
  if (json(ctx, done)) return 0;
  io.out(`  ${ui.ok(`Created ${ui.white(str(done.agent))} in project ${done.project}`)}\n${(done.written ?? []).map((p) => `    ${ui.grey(p)}\n`).join('')}`);
  // template v2: the publisher's setup notes and the hand-offs the customer sets a team for (the server's, else the template's)
  const readme = typeof done.readme === 'string' ? done.readme : galleryReadmeOf(b);
  const handoffs = typeof done.handoffs === 'number' ? done.handoffs : galleryHandoffsOf(b);
  if (readme !== null) io.out(`\n${readmeLines(ctx, GALLERY_BEFORE_USE, readme)}`);
  if (handoffs) io.out(`\n  ${ui.amber(galleryHandoffsText(handoffs))}\n  ${ui.grey(GALLERY_HANDOFFS_STANDARD)}\n`);
  io.out(`\n  Next: ${ui.blue(form.agent(str(done.agent), 'show'))}\n`);
  return 0;
}

/** Download package: the template as a zip (template.json, the signed template, and its files under files/), saved under
 *  the server's file name (or --out); an existing file is never replaced. */
async function galleryDownloadCommand(ctx: Ctx, args: string[]): Promise<number> {
  const [name, ...extra] = args;
  if (!name || extra.length) throw ctx.usage(DOWNLOAD_USAGE);
  const { ui, io } = ctx;
  const c = client(ctx);
  const list = await templatesOf(ctx, c);
  if (!list) return 1;
  const t = findTemplate(ctx, list, name);
  if (typeof t === 'number') return t;
  const who = await whoIs(c);
  let p;
  try { p = await galleryPackage(c, who.org, t.id); } catch (e) { return failed(ctx, e); }
  const file = path.resolve(ctx.io.cwd ?? process.cwd(), ctx.flags.out ?? p.filename);
  const bytes = Buffer.from(p.package, 'base64');
  try { writeFileSync(file, bytes, { flag: 'wx' }); } catch (e) {
    io.err(`${ui.fail((e as NodeJS.ErrnoException).code === 'EEXIST' ? `${file} already exists; choose another name with --out` : `Cannot write ${file}`)}\n`);
    return 1;
  }
  if (json(ctx, { id: t.id, file, bytes: bytes.length })) return 0;
  io.out(`  ${ui.ok(`Saved ${ui.white(t.template.body.title)} as ${file}`)} ${ui.grey(`· ${bytes.length} bytes`)}\n  ${ui.grey('Import it in another workspace: aka gallery import <file.zip>')}\n`);
  return 0;
}

/** Import package: Create this agent from a downloaded package; the server's refusal (unsigned or changed) as it is. */
async function galleryImportCommand(ctx: Ctx, args: string[]): Promise<number> {
  const [file, ...extra] = args;
  if (!file || extra.length) throw ctx.usage(IMPORT_USAGE);
  const names = namesOf(ctx);
  if (!names) throw ctx.usage(`--tool and --skill take <from>=<to>,…. ${IMPORT_USAGE}`);
  let pkg: string;
  pkg = readLocal(ctx, file, { cwd: true, base64: true });
  const c = client(ctx);
  const run: CreateRun = (dryRun, accept) => galleryImport(c, pkg, names, dryRun, accept);
  let first;
  try { first = await dryRunOf(run); } catch (e) { return failed(ctx, e); }
  const t = (first as Awaited<ReturnType<typeof galleryImport>>).template;
  if (!t) { ctx.io.err(`${ctx.ui.fail(words('gallery.notPackage', 'cli'))}\n`); return 1; }
  return await createFlow(ctx, t.body, run, t.body.scope === 'global' && t.body.unverified === true, { first, publisher: (first as Awaited<ReturnType<typeof galleryImport>>).publisher ?? t.body.publisher });
}

/** Step 2 (S2-82): Unpublish one of the organization's own templates, as the console's Preview: refused first for anyone
 *  but its Owner or Admin (and for a template for everyone, which AgentKubeApp staff unpublish), then the console's
 *  confirm as y/N, then the same route. */
async function galleryUnpublishCommand(ctx: Ctx, args: string[]): Promise<number> {
  const [name, ...extra] = args;
  if (!name || extra.length) throw ctx.usage(UNPUBLISH_USAGE);
  const { ui, io } = ctx;
  const c = client(ctx);
  const list = await templatesOf(ctx, c);
  if (!list) return 1;
  const t = findTemplate(ctx, list, name);
  if (typeof t === 'number') return t;
  const b = t.template.body;
  const who = await whoIs(c);
  // the organization's own: its templates, and its unverified templates for everyone (a verified one is staff's)
  if (!galleryMayUnpublish(b.scope, galleryIsUnverified(t))) { io.err(`${ui.fail(GALLERY_UNPUBLISH_GLOBAL)}\n`); return 1; }
  if (!who.approver) { io.err(`${ui.fail(GALLERY_UNPUBLISH_REFUSED)}\n`); return 1; }
  if (!(await confirm(ctx, galleryUnpublishQuestion(b.title, b.scope), { no: 'Not unpublished.' }))) return 1;
  let r;
  try { r = await galleryUnpublish(c, who.org, t.id); } catch (e) { return failed(ctx, e); }
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(galleryUnpublishedText(b.title))} ${ui.grey(`· ${t.id}`)}\n`);
  return 0;
}

/** Hide from our Gallery (or show it again), as the console's template page: refused first for anyone but the Owner or
 *  Admin and for the organization's own template (Unpublish is for those), then the console's confirm as y/N, then the
 *  same route. */
async function galleryHideCommand(ctx: Ctx, args: string[], hide: boolean): Promise<number> {
  const [name, ...extra] = args;
  if (!name || extra.length) throw ctx.usage(hide ? HIDE_USAGE : SHOW_USAGE);
  const { ui, io } = ctx;
  const c = client(ctx);
  const list = await templatesOf(ctx, c);
  if (!list) return 1;
  const t = findTemplate(ctx, list, name);
  if (typeof t === 'number') return t;
  const b = t.template.body;
  const who = await whoIs(c);
  if (!who.approver) { io.err(`${ui.fail(GALLERY_HIDE_REFUSED)}\n`); return 1; }
  if (t.mine === true || b.scope === 'org') { io.err(`${ui.fail(GALLERY_HIDE_OWN)}\n`); return 1; }
  if (!(await confirm(ctx, hide ? galleryHideQuestion(b.title) : galleryShowQuestion(b.title), { no: hide ? 'Not hidden.' : 'Not shown.' }))) return 1;
  let r;
  try { r = await (hide ? galleryHide(c, who.org, t.id) : galleryShow(c, who.org, t.id)); } catch (e) { return failed(ctx, e); }
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(hide ? galleryHiddenText(b.title) : galleryShownText(b.title))} ${ui.grey(`· ${t.id}`)}\n`);
  return 0;
}

/** Publish to Gallery: the snapshot the server builds (refused first for a person without Agents write), what is sent, then a
 *  y/N that says who it reaches; the same submissions route (an Owner's or Admin's own organization-scope submission is
 *  published at once; everyone's waits for AgentKubeApp staff). */
export async function publish(ctx: Ctx): Promise<number> {
  const [, agent, ...extra] = ctx.words;
  if (!agent || extra.length) throw ctx.usage(PUBLISH_USAGE);
  // --unverified: for everyone without AgentKubeApp's review (it implies --scope global; with --scope org it is refused)
  const verification: GalleryVerification = ctx.flags.unverified ? 'unverified' : 'verified';
  const scope: string = ctx.flags.scope ?? (ctx.flags.unverified ? 'global' : 'org');
  if (!isGalleryScope(scope)) throw ctx.usage(`--scope is org (this organization) or global (everyone). ${PUBLISH_USAGE}`);
  if (ctx.flags.unverified && scope !== 'global') throw ctx.usage(`--unverified is for everyone only (--scope global). ${PUBLISH_USAGE}`);
  const category: string = ctx.flags.category ?? 'support';
  if (!isGalleryCategory(category)) throw ctx.usage(`--category is ${GALLERY_CATEGORIES.join(', ')}. ${PUBLISH_USAGE}`);
  // the setup notes given at publish: typed, or a local file's text (the repository's agents/<name>/README.md comes first)
  if (ctx.flags.readme !== undefined && ctx.flags['readme-file'] !== undefined) throw ctx.usage(`--readme and --readme-file: give one. ${PUBLISH_USAGE}`);
  let readme = ctx.flags.readme;
  const readmeFile = ctx.flags['readme-file'];
  if (readmeFile !== undefined) {
    readme = readLocal(ctx, readmeFile, { cwd: true });
  }
  const { ui, io } = ctx;
  const c = client(ctx);
  const who = await whoIs(c);
  if (!who.org) { io.err(`${ui.fail(GALLERY_NEEDS_HOSTED)}\n`); return 1; }
  let snap;
  // the server's refusal or error as it is (no added full stop), as `aka gallery create`
  try { snap = await gallerySnapshot(c, agent, readme); } catch (e) { return failed(ctx, e); }
  const s = snap.snapshot;
  const agentFile = s.files.find((f) => f.path === `agents/${s.agent}.md`)?.content ?? '';
  const listing = {
    scope, title: (ctx.flags.title ?? galleryTitleOf(agent)).trim(), description: (ctx.flags.description ?? galleryDescriptionOf(agentFile)).trim(), category,
    ...(ctx.flags.sample?.trim() ? { sample: ctx.flags.sample.trim() } : {}),
  };
  io.out(`  ${ui.white(`Publish ${agent} to Gallery`)} ${ui.grey(`· project ${snap.project}`)}\n\n`);
  io.out(fields(ui, [['Who sees it', `${GALLERY_SCOPE_LABELS[scope]}${verification === 'unverified' ? `, ${GALLERY_UNVERIFIED_BADGE.toLowerCase()}` : ''} ${ui.grey(`· ${galleryScopeNote(scope, who.approver, verification)}`)}`], ['Title', listing.title], ['Description', listing.description || ui.grey('—')], ['Category', GALLERY_CATEGORY_LABELS[category]], ...(listing.sample ? [['Sample output', listing.sample] as [string, string]] : [])]));
  io.out(`\n  ${ui.white(words('gallery.whatIsSent', 'cli'))}\n${s.files.map((f) => `    ${f.path}`).join('\n')}\n`);
  if (s.builtinTools.length) io.out(`    ${words('gallery.builtinNamesOnly', 'cli')} ${s.builtinTools.join(', ')}\n`);
  io.out(`    ${GALLERY_README_LABEL}: ${galleryReadmeSource(snap.readmeFrom ?? null, s.agent)}\n`);
  if (s.handoffs) io.out(`    ${galleryHandoffsText(s.handoffs)}\n`);
  io.out(`    ${ui.grey(GALLERY_TEAMS_NEVER_SENT)}\n`);
  io.out(`    ${words('gallery.secretsNamesOnly', 'cli')} ${s.secrets.length ? s.secrets.join(', ') : words('gallery.noneSent', 'cli')}\n`);
  io.out(`    ${ui.grey(GALLERY_NEVER_SENT)}\n\n`);
  // step 2 (S2-81): the published template this replaces (the same agent and scope), as the console's dialog says it
  const prev = await galleryReplaces(c, who.org, s.agent, scope).then((r) => r.replaces, () => null);
  if (prev) io.out(`  ${ui.amber(galleryReplacesText(prev))}\n\n`);
  if (!(await confirm(ctx, galleryPublishQuestion(agent, scope, who.approver, verification), { no: 'Not published.' }))) return 1;
  let r;
  try { r = await gallerySubmit(c, { agent, ...listing, ...(verification === 'unverified' ? { verification } : {}), ...(readme !== undefined && snap.readmeFrom === 'publish' ? { readme } : {}) }); } catch (e) { return failed(ctx, e); }
  if (json(ctx, prev ? { ...r, replaces: prev } : r)) return 0;
  io.out(`  ${ui.ok(galleryPublishedText(r.submission?.status === 'published', scope, verification))} ${ui.grey(`· ${str(r.submission?.id)}`)}\n`);
  return 0;
}

// ---- step 3C: Gallery submissions (the console's Waiting for your approval, Your submissions and Review) ---------------
/** The submissions and who the person is; the console's empty text when the catalog cannot be reached (null). */
async function submissionsOf(ctx: Ctx, c: Client): Promise<{ who: { org: string; approver: boolean; email: string }; list: GallerySubmissionView[]; approver: boolean } | null> {
  const who = await whoIs(c);
  if (!who.org) { ctx.io.err(`${ctx.ui.fail(GALLERY_NO_CATALOG)}\n`); return null; }
  try {
    const r = await gallerySubmissions(c, who.org);
    return { who, list: r.submissions ?? [], approver: r.approver === true };
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) { ctx.io.err(`${ctx.ui.fail(GALLERY_NO_CATALOG)}\n`); return null; }
    throw e;
  }
}
/** The console's status pill, in its colour. */
function statusPill(ctx: Ctx, s: string): string {
  const { ui } = ctx;
  if (s === 'pending') return ui.amber(words('gallerySubmissions.status.pending', 'cli'));
  if (s === 'published') return ui.green(words('gallerySubmissions.status.published', 'cli'));
  if (s === 'rejected') return ui.red(words('gallerySubmissions.status.rejected', 'cli'));
  if (s === 'superseded') return ui.grey(words('gallerySubmissions.status.superseded', 'cli'));
  return ui.grey(s);
}
/** Waiting for the organization's Owner or Admin: its own organization-scope ones, pending. */
const isWaiting = (x: GallerySubmissionView) => x.status === 'pending' && x.scope === 'org';

/** `aka gallery submissions`: the two lists, as the console draws them under Gallery › Templates. */
async function gallerySubmissionsCommand(ctx: Ctx, args: string[]): Promise<number> {
  if (args.length) throw ctx.usage(usageOf('gallery submissions'));
  const s = await submissionsOf(ctx, client(ctx));
  if (!s) return 1;
  const waiting = s.approver ? s.list.filter(isWaiting) : [];
  const mine = s.list.filter((x) => str(x.by) === s.who.email);
  if (json(ctx, { submissions: s.list, approver: s.approver })) return 0;
  const { ui, io } = ctx;
  const section = (title: string, text: string, list: GallerySubmissionView[], decide: boolean) => {
    if (!list.length) return;
    io.out(`  ${ui.white(title)}\n  ${ui.grey(text)}\n`);
    for (const x of list) {
      io.out(`\n  ${ui.white(x.title)}  ${x.agent}  ${statusPill(ctx, x.status)}\n`);
      io.out(`    ${ui.grey([words('gallerySubmissions.for', 'cli', { scope: str(x.scopeLabel ?? x.scope).toLowerCase(), by: str(x.by), date: str(x.at).slice(0, 10) }), x.id].join(' · '))}\n`);
      if (x.note) io.out(`    ${words('gallerySubmissions.noteFrom', 'cli', { by: str(x.decidedBy), note: x.note })}\n`);
      if (x.status === 'pending' && x.scope === 'global' && !decide) io.out(`    ${ui.grey(words('gallerySubmissions.globalReview', 'cli'))}\n`);
    }
    io.out('\n');
  };
  section(words('gallerySubmissions.waitingTitle', 'cli'), words('gallerySubmissions.waitingText', 'cli'), waiting, true);
  section(words('gallerySubmissions.mineTitle', 'cli'), words('gallerySubmissions.mineText', 'cli'), mine, false);
  if (waiting.length) io.out(`  ${ui.grey('Review: aka gallery review <submission> · aka gallery approve <submission> · aka gallery reject <submission> --note "…"')}\n`);
  return 0;
}

/** `aka gallery review <submission>`: the console's Review panel: what it holds, what it replaces, each file's change. */
async function galleryReviewCommand(ctx: Ctx, args: string[]): Promise<number> {
  const [id, ...extra] = args;
  if (!id || extra.length) throw ctx.usage(usageOf('gallery review'));
  const c = client(ctx);
  const who = await whoIs(c);
  if (!who.org) { ctx.io.err(`${ctx.ui.fail(GALLERY_NO_CATALOG)}\n`); return 1; }
  let d;
  try { d = await gallerySubmission(c, who.org, id); } catch (e) { return failed(ctx, e); }
  if (json(ctx, d)) return 0;
  const { ui, io } = ctx;
  const x = d.submission;
  const none = words('gallery.noneSent', 'cli');
  const list = (v: string[] | undefined) => (v ?? []).join(', ') || none;
  io.out(`  ${ui.white(x.title)}  ${x.agent}  ${statusPill(ctx, x.status)} ${ui.grey(`· ${x.id}`)}\n`);
  if (x.description) io.out(`  ${x.description}\n`);
  const builtIn = x.builtinTools?.length ? words('gallerySubmissions.builtIn', 'cli', { tools: x.builtinTools.join(', ') }) : '';
  io.out(`  ${words('gallerySubmissions.contents', 'cli', { tools: list(x.tools), builtIn, teams: list(x.teams), secrets: list(x.secrets) })}\n`);
  io.out(`  ${ui.grey(d.replaces ? words('gallerySubmissions.replaces', 'cli', { title: d.replaces.title }) : words('gallerySubmissions.allNew', 'cli'))}\n`);
  for (const f of d.diff ?? []) {
    io.out(`\n  ${ui.white(f.path)} ${ui.grey(`· ${f.status}`)}\n`);
    // the console opens the changed files; the others stay folded (their text is in --json)
    if (f.status === 'changed' && f.diff) io.out(`${f.diff.replace(/\s+$/, '').split('\n').map((l) => `    ${l.startsWith('+') ? ui.green(l) : l.startsWith('-') ? ui.red(l) : l}`).join('\n')}\n`);
  }
  if (isWaiting(x)) io.out(`\n  ${ui.grey(`aka gallery approve ${x.id} · aka gallery reject ${x.id} --note "…"`)}\n`);
  return 0;
}

/** `aka gallery approve|reject <submission> [--note]`: the console's Approve and publish / Reject (a note needed to reject),
 *  refused first for anyone but the organization's Owner or Admin and for one not waiting for its approval. */
async function galleryDecideCommand(ctx: Ctx, args: string[], what: 'approve' | 'reject'): Promise<number> {
  const [id, ...extra] = args;
  if (!id || extra.length) throw ctx.usage(usageOf(what === 'approve' ? 'gallery approve' : 'gallery reject'));
  const { ui, io } = ctx;
  const note = str(ctx.flags.note);
  if (what === 'reject' && !note.trim()) { io.err(`${ui.fail(words('gallerySubmissions.noteNeeded', 'cli'))}\n`); return 1; }
  const c = client(ctx);
  const s = await submissionsOf(ctx, c);
  if (!s) return 1;
  if (!s.approver) { io.err(`${ui.fail(words('gallerySubmissions.notApprover', 'cli'))}\n`); return 1; }
  const x = s.list.find((y) => y.id === id);
  if (!x || !isWaiting(x)) { io.err(`${ui.fail(words('gallerySubmissions.notWaiting', 'cli'))}  ${ui.grey('(aka gallery submissions)')}\n`); return 1; }
  const q = words(what === 'approve' ? 'gallerySubmissions.approveQuestion' : 'gallerySubmissions.rejectQuestion', 'cli', { title: x.title });
  if (!(await confirm(ctx, q, { no: words('gallerySubmissions.notDecided', 'cli') }))) return 1;
  let r;
  try { r = await decideGallerySubmission(c, s.who.org, id, what, note); } catch (e) { return failed(ctx, e); }
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(words(what === 'approve' ? 'gallerySubmissions.approved' : 'gallerySubmissions.rejected', 'cli', { title: x.title }))} ${ui.grey(`· ${id}`)}\n`);
  return 0;
}
