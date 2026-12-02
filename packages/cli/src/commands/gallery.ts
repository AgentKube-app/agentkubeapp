// Capability 27, Gallery (list, preview, create from and publish): the console's Gallery › Templates, a template's
// Preview, Create this agent and Publish to Gallery, on the same routes with the same server rules.
//   aka gallery [--kind all|agents|tools] [--category <c>] [--json]   the template cards, with the server's verdict on each
//   aka gallery <template> [--json]                                    Preview: who published it, the signature line, the
//                                                                      sample, built-in tools, teams, secrets, files
//   aka gallery create <template> [--agent <n>] [--tool a=b,…] [--skill a=b,…] [--yes] [--json]
//                                                                      Create this agent: the server's dry run first (roles,
//                                                                      names, built-in tools that bind, secrets), then asks
//   aka publish <agent> [--scope org|global] [--title …] [--description …] [--category …] [--sample …] [--yes] [--json]
//                                                                      Publish to Gallery: what is sent, then a y/N that says
//                                                                      who it reaches
// A person who may not act is refused with the server's own words before anything is asked (the dry run's and the
// snapshot's refusals). The words are spec's (gallery.ts), as the console's.
import {
  ApiError, galleryCreate, gallerySnapshot, gallerySubmit, galleryTemplates, gatewaySecrets, galleryDescriptionOf, whoAmI,
  GALLERY_CATEGORIES, GALLERY_CATEGORY_LABELS, GALLERY_CREATE_NOTE, GALLERY_NAME_STATE_TEXT, GALLERY_NEEDS_HOSTED, GALLERY_NEVER_SENT, GALLERY_NO_CATALOG, GALLERY_NO_TEMPLATES,
  GALLERY_NO_TOOL_TEMPLATES, GALLERY_NOT_HERE, GALLERY_SCOPE_LABELS, GALLERY_SECRET_NOT_CHECKED, GALLERY_TEAMS_NOTE, galleryBindsText, galleryCheckFailText, galleryCheckLine,
  galleryCreateTitle, galleryPublishedText, galleryPublishQuestion, galleryPublisherText, galleryScopeNote, galleryTitleOf, isGalleryCategory, isGalleryScope,
  galleryReplaces, galleryReplacesText, galleryUnpublish, galleryUnpublishQuestion, galleryUnpublishedText, GALLERY_UNPUBLISH_GLOBAL, GALLERY_UNPUBLISH_REFUSED,
  type Client, type GalleryNameState, type GalleryTemplate, type Me,
} from '@agentkubeapp/core';
import { client, fields, json, str, type Ctx } from './context.js';

const GALLERY_USAGE = 'Usage: aka gallery [--kind all|agents|tools] [--category <category>] | aka gallery <template> | aka gallery create <template> [--agent <name>] [--tool <from>=<to>,…] [--skill <from>=<to>,…] [--yes] | aka gallery unpublish <template> [--yes]';
const CREATE_USAGE = 'Usage: aka gallery create <template> [--agent <name>] [--tool <from>=<to>,…] [--skill <from>=<to>,…] [--yes]';
const UNPUBLISH_USAGE = 'Usage: aka gallery unpublish <template> [--yes]';
const PUBLISH_USAGE ='Usage: aka publish <agent> [--scope org|global] [--title <title>] [--description <text>] [--category <category>] [--sample <text>] [--yes]';

/** The signed-in person's organization and whether they approve their organization's Gallery (Owner or Admin). */
async function whoIs(c: Client): Promise<{ org: string; approver: boolean }> {
  const me: Me = await whoAmI(c);
  const can = (me.can ?? {}) as { owner?: unknown; admin?: unknown };
  return { org: str(me.user?.org), approver: can.owner === true || can.admin === true };
}
/** The server's refusal or answer, as it is (exit 1); a sign-in problem goes to main(). */
function failed(ctx: Ctx, e: unknown): number {
  if (!(e instanceof ApiError) || e.status === 401) throw e;
  ctx.io.err(`${ctx.ui.fail(e.message)}\n`);
  return 1;
}
async function yes(ctx: Ctx, question: string): Promise<boolean> {
  const a = ((await ctx.io.ask(`  ${ctx.ui.needs(question)} ${ctx.ui.grey('[y/N]')} `)) ?? '').trim().toLowerCase();
  return a === 'y' || a === 'yes';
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
  if (!found.length) { ctx.io.err(`${ctx.ui.fail(`No template called "${name}".`)}  ${ctx.ui.grey('(aka gallery)')}\n`); return 1; }
  ctx.io.err(`${ctx.ui.fail(`${found.length} templates are called "${name}"; name one by its id:`)}\n${found.map((t) => `  ${t.id}  ${ctx.ui.grey(`${t.template.body.title} · ${t.template.body.publisher}`)}`).join('\n')}\n`);
  return 2;
}
const categoryLabel = (c: string) => (isGalleryCategory(c) ? GALLERY_CATEGORY_LABELS[c] : c);

export async function gallery(ctx: Ctx): Promise<number> {
  const [, sub, ...rest] = ctx.words;
  if (sub === 'create') return await galleryCreateCommand(ctx, rest);
  if (sub === 'unpublish') return await galleryUnpublishCommand(ctx, rest);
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
    io.out(`  ${ui.white(b.title)}  ${ok && t.verified ? `${ui.green('✓ Verified')} ${ui.grey('·')} ` : ''}${ui.grey([categoryLabel(b.category), b.publisher, t.id].join(' · '))}\n`);
    io.out(`    ${b.description}\n`);
    if (b.tools.length) io.out(`    ${ui.grey(`tools: ${b.tools.join(', ')}`)}\n`);
    if (!ok) io.out(`    ${ui.red(galleryCheckFailText(t.check))}\n`);
  }
  io.out(`\n  ${ui.grey('Preview: aka gallery <template> · Create: aka gallery create <template>')}\n`);
  return 0;
}

/** A template's Preview, as the console draws it. */
async function preview(ctx: Ctx, c: Client, t: GalleryTemplate): Promise<number> {
  if (json(ctx, t)) return 0;
  const { ui, io } = ctx;
  const b = t.template.body;
  const secrets = b.secrets.length ? await secretStates(ctx) : null;
  io.out(`  ${ui.white(b.title)}  ${ui.grey(t.id)}\n`);
  io.out(`  ${ui.grey(`${galleryPublisherText(b.scope === 'global', b.publisher)} · ${categoryLabel(b.category)} · ${b.published.slice(0, 10)}`)}\n`);
  io.out(`  ${t.check.ok ? ui.green(galleryCheckLine(t.check)) : t.check.reason === 'unchecked' ? ui.grey(galleryCheckLine(t.check)) : ui.red(galleryCheckLine(t.check))}\n`);
  io.out(`  ${b.description}\n`);
  if (b.sample) io.out(`\n${b.sample.split('\n').map((l) => `    ${ui.grey(l)}`).join('\n')}\n`);
  const rows: Array<[string, string]> = [];
  if (b.builtinTools.length) rows.push(['Built-in tools', b.builtinTools.join(', ')]);
  if (b.teams.length) rows.push(['Hands off to', `${b.teams.join(', ')} ${ui.grey(GALLERY_TEAMS_NOTE)}`]);
  io.out(`\n${rows.length ? fields(ui, rows) : ''}`);
  io.out(`  ${ui.white('Secrets it needs')}\n`);
  if (!b.secrets.length) io.out(`    ${ui.grey('None')}\n`);
  for (const n of b.secrets) {
    const st = secrets?.[n];
    io.out(`    ${n}  ${st === 'set' ? ui.green('set') : st === 'missing' ? ui.red('missing') : secrets === null ? ui.grey('not checked') : ui.red('missing')}\n`);
  }
  if (b.secrets.length) io.out(`    ${ui.grey('Open Keys and secrets: aka gateway secrets')}\n`);
  io.out(`  ${ui.white('Files')}\n${b.files.map((f) => `    ${f.path}`).join('\n')}\n`);
  io.out(`\n  ${ui.grey(t.check.ok ? `Create it: aka gallery create ${t.id} · the files: aka gallery ${t.id} --json` : `the files: aka gallery ${t.id} --json`)}\n`);
  return 0;
}

/** Create this agent: the server's dry run first, then the person's y/N, then the same all-or-nothing route. */
async function galleryCreateCommand(ctx: Ctx, args: string[]): Promise<number> {
  const [name, ...extra] = args;
  if (!name || extra.length) throw ctx.usage(CREATE_USAGE);
  const tools = renames(ctx.flags.tool); const skills = renames(ctx.flags.skill);
  if (!tools || !skills) throw ctx.usage(`--tool and --skill take <from>=<to>,…. ${CREATE_USAGE}`);
  const { ui, io } = ctx;
  const c = client(ctx);
  const list = await templatesOf(ctx, c);
  if (!list) return 1;
  const t = findTemplate(ctx, list, name);
  if (typeof t === 'number') return t;
  const b = t.template.body;
  // a template the server did not verify cannot be created (the console's Create this agent is disabled with this line)
  if (!t.check.ok) { io.err(`${ui.fail(galleryCheckFailText(t.check))}\n`); return 1; }
  const names = { ...(ctx.flags.agent ? { agent: ctx.flags.agent.trim().toLowerCase() } : {}), ...(Object.keys(tools).length ? { tools } : {}), ...(Object.keys(skills).length ? { skills } : {}) };
  // the server's check, before anything is asked: roles on this project, the names, built-in tools that bind, secrets
  let view;
  try { view = await galleryCreate(c, t.id, names, true); } catch (e) {
    if (e instanceof ApiError && e.status === 409 && e.body && typeof e.body === 'object' && 'state' in e.body) view = e.body as Awaited<ReturnType<typeof galleryCreate>>;
    else return failed(ctx, e);
  }
  const secrets = b.secrets.length ? await secretStates(ctx) : null;
  const st = view.state;
  const nameRow = (label: string, value: string, s: string | undefined): [string, string] => {
    const text = s ? GALLERY_NAME_STATE_TEXT[s as GalleryNameState] : '';
    return [label, `${value}${text ? ` ${s === 'same' ? ui.grey(`· ${text}`) : ui.red(`· ${text}`)}` : ''}`];
  };
  io.out(`  ${ui.white(galleryCreateTitle(b.title))}\n  ${ui.grey(GALLERY_CREATE_NOTE)}\n\n`);
  io.out(fields(ui, [
    nameRow('Agent name', view.plan.agent, st.agent),
    ...Object.entries(view.plan.tools).map(([from, to]) => nameRow(`Tool ${from}`, to, st.tools[from])),
    ...Object.entries(view.plan.skills).map(([from, to]) => nameRow(`Skill ${from}`, to, st.skills[from])),
  ]));
  io.out(`\n  ${ui.white('Built-in tools it expects')}\n`);
  if (!b.builtinTools.length) io.out(`    ${ui.grey('None')}\n`);
  for (const n of b.builtinTools) io.out(`    ${n}  ${view.builtinTools.find((x) => x.name === n)?.binds ? ui.red(galleryBindsText(n)) : ui.grey(GALLERY_NOT_HERE)}\n`);
  io.out(`  ${ui.white('Secrets it needs')}\n`);
  if (!b.secrets.length) io.out(`    ${ui.grey('None')}\n`);
  for (const n of b.secrets) { const s2 = secrets?.[n]; io.out(`    ${n}  ${s2 === 'set' ? ui.green('set') : s2 === 'missing' ? ui.red('missing') : ui.grey(GALLERY_SECRET_NOT_CHECKED)}\n`); }
  if (!st.ok) {
    io.err(`\n${ui.fail('A name is taken or not valid here; choose another')} ${ui.grey('(--agent <name>, --tool <from>=<to>, --skill <from>=<to>)')}\n`);
    return 1;
  }
  io.out('\n');
  if (!ctx.flags.yes && !(await yes(ctx, `Create this agent (${view.plan.agent}) in project ${view.project}?`))) { io.out(`  ${ui.grey('Not created.')}\n`); return 1; }
  let done;
  try { done = await galleryCreate(c, t.id, names); } catch (e) { return failed(ctx, e); }
  if (json(ctx, done)) return 0;
  io.out(`  ${ui.ok(`Created ${ui.white(str(done.agent))} in project ${done.project}`)}\n${(done.written ?? []).map((p) => `    ${ui.grey(p)}\n`).join('')}`);
  io.out(`\n  Next: ${ui.blue(`aka ${str(done.agent)} show`)}\n`);
  return 0;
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
  if (b.scope !== 'org') { io.err(`${ui.fail(GALLERY_UNPUBLISH_GLOBAL)}\n`); return 1; }
  if (!who.approver) { io.err(`${ui.fail(GALLERY_UNPUBLISH_REFUSED)}\n`); return 1; }
  if (!ctx.flags.yes && !(await yes(ctx, galleryUnpublishQuestion(b.title, 'org')))) { io.out(`  ${ui.grey('Not unpublished.')}\n`); return 1; }
  let r;
  try { r = await galleryUnpublish(c, who.org, t.id); } catch (e) { return failed(ctx, e); }
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(galleryUnpublishedText(b.title))} ${ui.grey(`· ${t.id}`)}\n`);
  return 0;
}

/** Publish to Gallery: the snapshot the server builds (refused first for a person without Agents write), what is sent, then a
 *  y/N that says who it reaches; the same submissions route (an Owner's or Admin's own organization-scope submission is
 *  published at once; everyone's waits for AgentKubeApp staff). */
export async function publish(ctx: Ctx): Promise<number> {
  const [, agent, ...extra] = ctx.words;
  if (!agent || extra.length) throw ctx.usage(PUBLISH_USAGE);
  const scope: string = ctx.flags.scope ?? 'org';
  if (!isGalleryScope(scope)) throw ctx.usage(`--scope is org (this organization) or global (everyone). ${PUBLISH_USAGE}`);
  const category: string = ctx.flags.category ?? 'support';
  if (!isGalleryCategory(category)) throw ctx.usage(`--category is ${GALLERY_CATEGORIES.join(', ')}. ${PUBLISH_USAGE}`);
  const { ui, io } = ctx;
  const c = client(ctx);
  const who = await whoIs(c);
  if (!who.org) { io.err(`${ui.fail(GALLERY_NEEDS_HOSTED)}\n`); return 1; }
  let snap;
  // the server's refusal or error as it is (no added full stop), as `aka gallery create`
  try { snap = await gallerySnapshot(c, agent); } catch (e) { return failed(ctx, e); }
  const s = snap.snapshot;
  const agentFile = s.files.find((f) => f.path === `agents/${s.agent}.md`)?.content ?? '';
  const listing = {
    scope, title: (ctx.flags.title ?? galleryTitleOf(agent)).trim(), description: (ctx.flags.description ?? galleryDescriptionOf(agentFile)).trim(), category,
    ...(ctx.flags.sample?.trim() ? { sample: ctx.flags.sample.trim() } : {}),
  };
  io.out(`  ${ui.white(`Publish ${agent} to Gallery`)} ${ui.grey(`· project ${snap.project}`)}\n\n`);
  io.out(fields(ui, [['Who sees it', `${GALLERY_SCOPE_LABELS[scope]} ${ui.grey(`· ${galleryScopeNote(scope, who.approver)}`)}`], ['Title', listing.title], ['Description', listing.description || ui.grey('—')], ['Category', GALLERY_CATEGORY_LABELS[category]], ...(listing.sample ? [['Sample output', listing.sample] as [string, string]] : [])]));
  io.out(`\n  ${ui.white('What is sent')}\n${s.files.map((f) => `    ${f.path}`).join('\n')}\n`);
  if (s.builtinTools.length) io.out(`    Built-in tools (names only): ${s.builtinTools.join(', ')}\n`);
  io.out(`    Teams it hands off to (names only): ${s.teams.length ? s.teams.join(', ') : 'none'}\n`);
  io.out(`    Secrets it needs (names only): ${s.secrets.length ? s.secrets.join(', ') : 'none'}\n`);
  io.out(`    ${ui.grey(GALLERY_NEVER_SENT)}\n\n`);
  // step 2 (S2-81): the published template this replaces (the same agent and scope), as the console's dialog says it
  const prev = await galleryReplaces(c, who.org, s.agent, scope).then((r) => r.replaces, () => null);
  if (prev) io.out(`  ${ui.amber(galleryReplacesText(prev))}\n\n`);
  if (!ctx.flags.yes && !(await yes(ctx, galleryPublishQuestion(agent, scope, who.approver)))) { io.out(`  ${ui.grey('Not published.')}\n`); return 1; }
  let r;
  try { r = await gallerySubmit(c, { agent, ...listing }); } catch (e) { return failed(ctx, e); }
  if (json(ctx, prev ? { ...r, replaces: prev } : r)) return 0;
  io.out(`  ${ui.ok(galleryPublishedText(r.submission?.status === 'published', scope))} ${ui.grey(`· ${str(r.submission?.id)}`)}\n`);
  return 0;
}
