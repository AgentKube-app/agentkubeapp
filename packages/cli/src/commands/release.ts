// `aka env`, `aka env define`, `aka deploy` (capability 23) and `aka golive` (capability 24): the console's Deploy (with its
// 4 · Environments) and Go live, on the same routes. What a person sees is the server's answer (GET /api/environments?view=1,
// GET /api/golive?view=1): the rows, the Env choices, the connection rule, the snippets, the link, the widget key and
// Live / Draft are worked out there, not here. `aka deploy` does what the console's action button does: it renders the
// deploy files and saves them, and prints the command; it never starts, stops or changes anything (promote and rollback stay
// "not available yet"). Who may Define or Deploy is the server's (the view's `can`): someone who may not is refused with the
// console's faded title before anything is sent. Database URLs are never sent (they would sit in a query string).
import { table } from '../ui/layout.js';
import { jsonText } from '../ui/json.js';
import { usageOf } from '../commands.js';
import { form } from '../grammar.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  ApiError, defineEnvironment, deployLatest, deployTargets, environmentsView, goLiveView, renderDeploy,
  deployActionLabel, deployCommandLead, environmentsErrorText, goLiveFile, hostOf, slugEnv, targetCards, widgetSnippet, hostedPage, snippetAccess,
  goLiveOffText, goLiveSwitchesFor, isProdEnvironment,
  readGoLiveText, saveGoLiveText, goLivePath, readGoLiveSettings, goLivePublished, publishGoLive, unpublishGoLive, goLiveCommitMessage, GOLIVE_FILE_WORDS,
  gatewayStatus, gatewayTags, gatewayDisplayName, environmentGateway, needsApproval, type GatewaysFile,
  taggedEnvironments, GATEWAY_TAGS_WORDS, GOLIVE_COMING_SOON,
  NO_ENVIRONMENTS_YET_CLI, DEPLOY_FILES_NOTE, AWS_PLACEHOLDER_NOTE, WIDGET_CARD_NOTE, HOSTED_PAGE_NOTE, HOSTED_PAGE_ALWAYS_ON, ALLOWED_ORIGINS_NOTE,
  type EnvironmentsViewInfo, type EnvRow, type TargetCard, words,
  deleteEnvironment, definedEnvironments, orgEnvironmentNames, orgRuntimes, type RuntimeInfo,
} from '@agentkubeapp/core';
import { isProtectedEnvironment, protectEnvironment, protectedFileHint, unprotectEnvironment, type EnvironmentDefinition } from '@agentkubeapp/core'; // R7: the Protected switch
import { ago, client, confirm, failed, fields, json, noAgent, plural, rows, type Ctx } from './context.js';

const ENV_USAGE = usageOf('env', 'env define', 'env delete', 'env names', 'env runtimes');
const DEFINE_USAGE = usageOf('env define');
const DEPLOY_USAGE = usageOf('deploy');
const GOLIVE_USAGE = usageOf('golive');

/** A read the person may not make: the server's labelled refusal as it is ("Deploy · needs read on Deploy (you are …)"),
 *  as `aka models` and `aka keys` print theirs (exit 1). */
async function read<T>(f: () => Promise<T>): Promise<T> {
  try { return await f(); } catch (e) {
    if (e instanceof ApiError && e.status === 403) throw new Error(e.message);
    throw e;
  }
}
const connWord = (ctx: Ctx, r: EnvRow) => (r.conn === 'connected' ? ctx.ui.green(`● ${r.conn}`) : r.conn === 'disconnected' ? ctx.ui.amber(`● ${r.conn}`) : ctx.ui.grey(`○ ${r.conn}`));

// ---- aka env ---------------------------------------------------------------------------------------------------------

export async function env(ctx: Ctx): Promise<number> {
  const [, sub, ...rest] = ctx.words;
  if (sub === 'define') return await envDefine(ctx, rest);
  if (sub === 'delete' && rest.length) return await envDelete(ctx, rest);
  // R7: the Protected switch; `aka env protect` alone still shows an environment named protect
  if ((sub === 'protect' || sub === 'unprotect') && (rest.length || !(await named(ctx, sub)))) return await envProtect(ctx, sub === 'protect', rest);
  // step 3A: `aka env <name>` still shows an environment named delete, names or runtimes (it comes first, as before)
  if ((sub === 'delete' || sub === 'names' || sub === 'runtimes') && !rest.length && !(await named(ctx, sub))) {
    return sub === 'delete' ? await envDelete(ctx, rest) : sub === 'names' ? await envNames(ctx) : await envRuntimes(ctx);
  }
  if (rest.length) throw ctx.usage(ENV_USAGE);
  const c = client(ctx);
  const v = await read(() => environmentsView(c));
  const { ui, io } = ctx;
  if (!v.defined) {
    // the console's line under 4 · Environments when the definitions cannot be read
    if (ctx.flags.json) { io.out(jsonText({ error: v.definedError ?? '' }, io)); return 1; }
    io.err(`${ui.fail(environmentsErrorText(v.definedError ?? 'they could not be read here'))}\n`);
    return 1;
  }
  if (sub) {
    const def = v.defined.environments.find((e) => e.name === sub);
    const row = v.rows.find((r) => r.name === sub);
    if (!def && !row) throw ctx.usage(words('env.notFound', 'cli', { name: sub }));
    if (json(ctx, def ?? row)) return 0;
    const r = row!;
    io.out(`  ${ui.white(r.name)}  ${connWord(ctx, r)}\n`);
    io.out(fields(ui, [
      [words('env.field.where', 'cli'), r.where],
      [words('env.containers', 'cli'), r.components.join(', ') || '—'],
      ['Version', r.version],
      ...(def ? [['Runtimes', String(def.runtimes.length)] as [string, string]] : []),
      ...(def && Object.keys(def.tags).length ? [['Tags', Object.entries(def.tags).map(([k, x]) => `${k}=${x}`).join(', ')] as [string, string]] : []),
      ...(def && Object.keys(def.urls).length ? [['Addresses', Object.entries(def.urls).map(([k, x]) => `${k} ${x}`).join(' · ')] as [string, string]] : []),
      ...(r.implicit ? [['Defined', 'no · reported by its runtime'] as [string, string]] : []),
      // R7: the Protected switch, and where it is set when that is the environment's file (hosted)
      ...(def ? [[words('environment.protected', 'cli'), protectedLine(def)] as [string, string]] : []),
    ]));
    return 0;
  }
  // R7: each environment's Protected switch as the console's column shows it (unset: the production rule)
  if (json(ctx, { environments: v.defined.environments.map((e) => ({ ...e, protected: isProtectedEnvironment(e) })) })) return 0;
  // S2-119 (2-10): the CLI's own line ("Define one with aka env define …"), not the console's "Define one below"
  if (!v.rows.length) { io.out(`  ${ui.grey(NO_ENVIRONMENTS_YET_CLI)}\n`); return 0; }
  const isProtected = (name: string) => isProtectedEnvironment(v.defined?.environments.find((e) => e.name === name) ?? { name });
  io.out(`${table(ui, [{ head: words('env.col.env', 'cli'), style: ui.white }, { head: words('env.col.where', 'cli') }, { head: 'VERSION', style: ui.grey }, { head: words('environment.protected', 'cli').toUpperCase() }, { head: 'CONNECTION' }], v.rows.map((r) => [r.name, r.where, r.version, isProtected(r.name) ? 'yes' : 'no', connWord(ctx, r)])).join('\n')}\n`);
  return 0;
}

/** + Define environment: the name (slugged as the console does) on a target (the console's selected card; docker unless
 *  named), with the runtime component, as the console's form sends it. A production name needs the production role (the
 *  server's rule, refused by the server in the console's words). */
async function envDefine(ctx: Ctx, args: string[]): Promise<number> {
  const { ui, io } = ctx;
  const [typed, ...extra] = args;
  const name = slugEnv(typed ?? '');
  if (!name || extra.length) throw ctx.usage(DEFINE_USAGE);
  const c = client(ctx);
  const [v, targets] = await Promise.all([read(() => environmentsView(c)), read(() => deployTargets(c))]);
  const cards = targetCards(targets);
  const target = ctx.flags.target ?? 'docker';
  const card = cards.find((x) => x.id === target);
  if (!card) throw ctx.usage(`No deploy target called "${target}". Targets: ${cards.map((x) => x.id).join(', ')}.`);
  // step 2 (S2-78): a production name's refusal is the server's ("… in production …"), as the console's Define title
  const may = isProdEnvironment(name) ? v.can?.defineProd : v.can?.define;
  if (may && !may.allowed) { io.err(`${ui.fail(may.title)}\n`); return 1; }
  let r: Record<string, unknown>;
  try { r = await defineEnvironment(c, name, { target: card.id, components: ['runtime'] }); } catch (e) { return failed(ctx, e); }
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(`Defined ${name}`)} ${ui.grey(`· ${card.l} · runtime`)}\n`);
  return 0;
}

/** Step 3A: is there an environment called `name` (defined, or reported by its runtime)? Then `aka env <name>` shows it, as
 *  before the delete / names / runtimes words were added. A view that can't be read answers no (the word's own command
 *  then says what it can). */
async function named(ctx: Ctx, name: string): Promise<boolean> {
  try {
    const v = await environmentsView(client(ctx));
    return !!v.defined?.environments.some((e) => e.name === name) || v.rows.some((r) => r.name === name);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) throw e;
    return false;
  }
}

/** Step 3A: Deploy › Environments › Delete. The console offers it on a defined environment only (not on one only reported
 *  by its runtime), asks its confirm, and the server decides who may (its refusal is printed as it words it). */
async function envDelete(ctx: Ctx, args: string[]): Promise<number> {
  const { ui, io } = ctx;
  const [name, ...extra] = args;
  if (!name || extra.length) throw ctx.usage(usageOf('env delete'));
  const c = client(ctx);
  const v = await read(() => environmentsView(c));
  if (!v.defined) { io.err(`${ui.fail(environmentsErrorText(v.definedError ?? 'they could not be read here'))}\n`); return 1; }
  if (!v.defined.environments.some((e) => e.name === name)) {
    if (v.rows.some((r) => r.name === name)) { io.err(`${ui.fail(words('env.delete.implicit', 'cli', { name }))}\n`); return 1; }
    throw ctx.usage(words('env.notFound', 'cli', { name }));
  }
  if (!(await confirm(ctx, words('env.delete.question', 'cli', { name }), { no: words('delete.not', 'cli') }))) return 1;
  let r: { ok: boolean };
  try { r = await deleteEnvironment(c, name); } catch (e) { return failed(ctx, e); }
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(words('env.delete.done', 'cli', { name }))}\n`);
  return 0;
}

/** An environment's Protected switch: yes or no, and (set in its file, hosted) the words that say where to change it. */
function protectedLine(def: EnvironmentDefinition): string {
  const on = isProtectedEnvironment(def);
  const hint = protectedFileHint(def, !on);
  return `${on ? 'yes' : 'no'}${hint ? ` · ${words(hint.key, 'cli', hint.vars)}` : ''}`;
}

/** R7: `aka env protect | unprotect <name>`: the Protected switch on its one route (PUT
 *  /api/org/environments/:name/protected). Turning it off asks first (it loosens the release rules there); who may is the
 *  server's (on: Owner, Admin; off: Owner), its refusal printed as it is (exit 1). */
async function envProtect(ctx: Ctx, on: boolean, args: string[]): Promise<number> {
  const { ui, io } = ctx;
  const [name, ...extra] = args;
  if (!name || extra.length) throw ctx.usage(usageOf(on ? 'env protect' : 'env unprotect'));
  ctx.needSignIn();
  if (!on && !(await confirm(ctx, `${words('action.environment.unprotect', 'cli')} for ${name}?`, { no: 'Nothing changed.' }))) return 1;
  const r = await (on ? protectEnvironment : unprotectEnvironment)(ctx.sdk(), name);
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(words(r.protected ? 'environment.protectedOn' : 'environment.protectedOff', 'cli', { name: r.name ?? name }))}\n`);
  return 0;
}

/** Step 3A: Settings › Organization › Environments: each name, whether it is declared, and how many runtimes carry it (the
 *  console's chip count). */
async function envNames(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const c = client(ctx);
  let e: Awaited<ReturnType<typeof orgEnvironmentNames>>, r: Awaited<ReturnType<typeof orgRuntimes>>;
  try { [e, r] = await Promise.all([read(() => orgEnvironmentNames(c)), read(() => orgRuntimes(c))]); } catch (x) {
    // step 3A fix: the names can't be read (e.g. 400, no control plane): the console's line, as `aka env` prints it
    if (!(x instanceof ApiError) || x.status === 401) throw x;
    if (ctx.flags.json) { io.out(jsonText({ error: x.message }, io)); return 1; }
    io.err(`${ui.fail(environmentsErrorText(x.message))}\n`);
    return 1;
  }
  if (json(ctx, { ...e, runtimes: r.runtimes })) return 0;
  if (!e.environments.length) { io.out(`  ${ui.grey(NO_ENVIRONMENTS_YET_CLI)}\n`); return 0; }
  const count = (n: string) => r.runtimes.filter((x) => x.environment === n).length;
  io.out(`${table(ui, [{ head: words('env.col.env', 'cli'), style: ui.white }, { head: words('env.names.col.declared', 'cli') }, { head: words('env.names.col.runtimes', 'cli') }], e.environments.map((n) => [n, e.declared.includes(n) ? 'yes' : '—', String(count(n))])).join('\n')}\n`);
  return 0;
}

/** Step 3A: the runtimes as Settings › Engine lists them (loadGatewayRows): the definitions' runtimes (each one's
 *  environment) and those no definition has ("—"); where the definitions can't be read or name none, every runtime with its
 *  own tag; where neither can be read or names one, the paired gateways of GET /api/connector ("—"). A paired gateway no
 *  runtime names is listed too. A failed read is passed over, as the console does (a sign-in that ran out still says so). */
async function envRuntimes(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const c = client(ctx);
  const soft = async <T>(f: () => Promise<T>): Promise<T | undefined> => {
    try { return await f(); } catch (e) { if (e instanceof ApiError && e.status === 401) throw e; return undefined; }
  };
  type Row = { id: string; name: string; environment: string; version: string; heartbeat: string; host: string };
  const paired = (await soft(() => gatewayStatus(ctx.sdk())))?.connectors ?? [];
  const byId = new Map(paired.map((g) => [g.id, g]));
  // step 3A fix: a paired gateway's name and environment tag from gateways.yaml (aka gateway tag), as Settings › Execution &
  // Gateway shows them (loadGateways: tagName and tags); quietly none when the file can't be read
  const file: GatewaysFile = paired.length ? (await soft(() => gatewayTags(ctx.sdk()))) ?? {} : {};
  const tagged = (id: string) => (byId.has(id) ? file[id] : undefined);
  const row = (x: RuntimeInfo, env: string): Row => ({ id: x.id, name: tagged(x.id)?.name?.trim() || x.name || x.id, environment: tagged(x.id)?.tags?.environment || env || '—', version: x.version ?? byId.get(x.id)?.version.replace(/^v/, '') ?? '—', heartbeat: x.lastSeen ?? x.lastHeartbeat ?? '', host: x.host ?? '' });
  const gatewayRow = (g: (typeof paired)[number]): Row => ({ id: g.id, name: tagged(g.id)?.name?.trim() || g.label || g.id.slice(0, 12), environment: tagged(g.id)?.tags?.environment || '—', version: g.version.replace(/^v/, '') || '—', heartbeat: g.lastSeen ?? '', host: '' });
  const withPaired = (rs: Row[]) => [...rs, ...paired.filter((g) => !rs.some((r) => r.id === g.id)).map(gatewayRow)];
  let rowsOut: Row[] = [];
  const d = await soft(() => definedEnvironments(c));
  if (d) rowsOut = [...d.environments.flatMap((e) => e.runtimes.map((x) => row(x, e.name))), ...d.unassigned.map((x) => row(x, '—'))];
  if (!rowsOut.length) rowsOut = ((await soft(() => orgRuntimes(c)))?.runtimes ?? []).map((x) => row(x, x.environment));
  rowsOut = withPaired(rowsOut);
  if (json(ctx, { runtimes: rowsOut })) return 0;
  if (!rowsOut.length) { io.out(`  ${ui.grey(words('env.runtimes.none', 'cli'))}\n`); return 0; }
  const k = (key: 'name' | 'environment' | 'version' | 'heartbeat' | 'host') => words(`env.runtimes.col.${key}`, 'cli');
  io.out(`${table(ui, [{ head: k('name'), style: ui.white }, { head: k('environment') }, { head: k('version'), style: ui.grey }, { head: k('heartbeat') }, { head: k('host'), style: ui.grey }], rowsOut.map((x) => [x.name, x.environment, x.version, x.heartbeat ? ago(x.heartbeat) : '—', x.host || '—'])).join('\n')}\n`);
  return 0;
}

// ---- aka deploy ------------------------------------------------------------------------------------------------------

/** The action button: render and save the deploy files for a target and environment, print the command. Nothing deployed. */
export async function deploy(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, what, envName, ...extra] = ctx.words;
  if (!what || !envName || extra.length) throw ctx.usage(DEPLOY_USAGE);
  const c = client(ctx);
  const [v, targets, latest] = await Promise.all([read(() => environmentsView(c)), read(() => deployTargets(c)), read(() => deployLatest(c))]);
  const cards = targetCards(targets);
  const row = v.rows.find((r) => r.name === envName && !r.implicit);
  // the target: as named, else the environment's own (its definition), else Docker (the console's first card)
  const wanted = ctx.flags.target ?? (row && cards.some((x) => x.id === row.target) ? row.target : 'docker');
  const card: TargetCard | undefined = cards.find((x) => x.id === wanted);
  if (!card) throw ctx.usage(`No deploy target called "${wanted}". Targets: ${cards.map((x) => x.id).join(', ')}.`);
  const choices = card.local ? v.choices.local : v.choices.cloud;
  if (!choices.includes(envName)) throw ctx.usage(`${envName} is not an environment ${card.l} offers. Env: ${choices.join(', ')}.`);
  // What to deploy: the agents and "all agents", as the console's chips (the choice is shown, as the console's status line)
  const agents = (await ctx.sdk().agents()).map((a) => String(a.name));
  const whatLabel = what === 'all' || what === 'all agents' ? 'all agents' : what;
  if (whatLabel !== 'all agents' && !agents.includes(what)) throw noAgent(ctx, what, agents);
  const label = deployActionLabel(card.local, card.l, envName);
  const prod = !card.local && v.prod.includes(envName);
  const may = prod ? v.can?.deployProd : v.can?.deploy;
  if (may && !may.allowed) { io.err(`${ui.fail(`${label} · ${may.reason}`)}\n`); return 1; }
  const components = row?.components.length ? row.components : ['runtime'];
  let r;
  try { r = await renderDeploy(c, card.id, { port: 4000, components, environment: envName }); } catch (e) { return failed(ctx, e); }
  const version = latest.version ? `v${latest.version.replace(/^v/, '')}` : 'latest';
  // the MCP door's own option (never typed: parseArgs refuses --files-inline): the files' contents in the JSON answer,
  // nothing written on the door's machine
  if (ctx.flags['files-inline'] === true) {
    io.out(jsonText({ target: card.id, environment: envName, what: whatLabel, version, components, files: r.files.map((f) => ({ name: f.name, content: f.content })), commands: r.commands, steps: r.steps, deployed: false, saved: false }, io));
    return 0;
  }
  // save the files as the console downloads them, under one folder (never outside it)
  const outDir = path.resolve(io.cwd ?? process.cwd(), ctx.flags.out ?? path.join('out', `deploy-${card.id}-${envName}`));
  const saved: Array<{ name: string; path: string }> = [];
  for (const f of r.files) {
    const p = path.resolve(outDir, f.name);
    if (!p.startsWith(`${outDir}${path.sep}`)) { io.err(`${ui.fail(`Not saved: ${f.name} (outside ${outDir})`)}\n`); return 1; }
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, f.content, f.name.endsWith('.sh') ? { mode: 0o755 } : {});
    saved.push({ name: f.name, path: p });
  }
  if (json(ctx, { target: card.id, environment: envName, what: whatLabel, version, components, files: saved, commands: r.commands, steps: r.steps, deployed: false })) return 0;
  io.out(`  ${ui.white(`${card.l} · ${envName}`)} ${ui.grey(`· ${whatLabel} · ${version} · ${components.join(', ')}`)}\n`);
  if (card.placeholder) io.out(`  ${ui.amber(AWS_PLACEHOLDER_NOTE)}\n`);
  io.out(`\n  ${ui.grey(deployCommandLead(card.local))}\n${r.commands.map((x) => `    ${x}\n`).join('')}`);
  io.out(`\n  ${ui.grey(`Files saved in ${path.relative(io.cwd ?? process.cwd(), outDir) || '.'}/`)}\n${saved.map((f) => `    ${f.name}\n`).join('')}`);
  if (r.steps.length) io.out(`\n${r.steps.map((s, i) => `  ${ui.grey(`${i + 1}.`)} ${s}\n`).join('')}`);
  io.out(`\n  ${ui.ok(`${label} · files saved`)} ${ui.grey(DEPLOY_FILES_NOTE)}\n`);
  return 0;
}

// ---- aka golive ------------------------------------------------------------------------------------------------------

/** Go live as the console's rows draw it (console-review/go-live-after.html): one line per environment the gateways are
 *  tagged with (gateways.yaml, the project's first; an environment defined in the control plane is an extra line), with its
 *  gateway and whether it is published (its golive/<env>.yaml); the selected environment's snippet and hosted chat page
 *  (`--env`, else the first, as the console opens the first row); the Coming soon items. No gateway tagged with an
 *  environment: today's single row (the widget's state and snippet, the hosted chat page). No Schedule: schedules are on
 *  the agent's Steps. */
export async function golive(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  if (ctx.words[1] === 'publish' || ctx.words[1] === 'unpublish') return await goliveWrite(ctx, ctx.words[1], ctx.words.slice(2));
  const [, named, ...extra] = ctx.words;
  if (extra.length) throw ctx.usage(GOLIVE_USAGE);
  const c = client(ctx);
  const api = ctx.sdk();
  const agents = (await api.agents()).map((a) => String(a.name));
  const agent = named ?? agents[0] ?? '';
  if (named && !agents.includes(named)) throw noAgent(ctx, named, agents);
  const origin = (() => { try { return new URL(ctx.base).origin; } catch { return ''; } })();
  const [v, envView, st, tagFile] = await Promise.all([
    read(() => goLiveView(c, origin, agent || undefined)), read(() => environmentsView(c)).catch(() => null as EnvironmentsViewInfo | null),
    gatewayStatus(api).catch(() => null), gatewayTags(api).catch(() => ({}) as GatewaysFile),
  ]);
  const a = v.agents.find((x) => x.agent === agent) ?? v.agents[0];
  const gws = (st?.connectors ?? []).map((g) => ({ id: g.id, name: gatewayDisplayName(g, tagFile), tags: tagFile[g.id]?.tags ?? {} }));
  const tagged = taggedEnvironments(gws, v.project);
  const names = [...tagged, ...(envView?.defined?.environments ?? []).map((e) => e.name).filter((n) => !tagged.includes(n))];
  const picked = ctx.flags.env ?? ctx.flags.environment;
  const envSel = picked ?? names[0];
  if (picked && !names.includes(picked)) throw ctx.usage(names.length ? `No environment named ${picked}. Environments: ${names.join(', ')}.` : `No environment named ${picked}. ${GOLIVE_FILE_WORDS.tagGatewayHint}`);
  // each environment: its gateway, and published or not (its golive/<env>.yaml as the server reads it)
  const rows = names.map((name) => {
    const g = environmentGateway(gws, name, v.project).gateway;
    const f = v.environments.find((e) => e.name === name)?.golive ?? null;
    const sw = f ? { widget: f.widget, hostedPage: f.hostedPage, path: f.path } : v.switches?.[name]?.path ? v.switches[name]! : null;
    const published = !!sw && (sw.widget || sw.hostedPage);
    const state = published ? `${GOLIVE_FILE_WORDS.published} · widget ${sw!.widget ? 'on' : 'off'} · hosted page ${sw!.hostedPage ? 'on' : 'off'}` : `${GOLIVE_FILE_WORDS.notPublished} · ${sw ? `widget: off in golive/${name}.yaml` : GOLIVE_FILE_WORDS.noFileYet(name)}`;
    return { name, gateway: g?.name ?? null, approval: needsApproval(g?.tags), published, state, file: goLivePath(v.project, name) };
  });
  const base = envSel ? a?.environments[envSel]?.base ?? a?.base ?? '' : a?.base ?? '';
  const envSnippet = envSel ? a?.environments[envSel]?.snippet ?? (a ? widgetSnippet(a.agent, base, snippetAccess(a.snippet)) : '') : a?.snippet ?? '';
  const file = envSel ? `golive/${envSel}.yaml` : goLiveFile(v, undefined);
  // step 2 (S2-73): the selected environment's switches (else this runtime's own)
  const sw = goLiveSwitchesFor(v, envSel);
  if (json(ctx, { agent: a ?? null, file, environment: envSel ?? null, environmentSnippet: envSnippet, switches: sw, environments: rows, comingSoon: GOLIVE_COMING_SOON })) return 0;
  if (!a) { io.out(`  ${ui.grey(`No agents yet. Build one: ${form.newAgent()}`)}\n`); return 0; }
  const indent = (s: string) => s.split('\n').map((l) => `    ${l}`).join('\n');
  io.out(`  ${ui.white(`Go live · ${a.agent}`)} ${ui.grey(`· ${file}`)}\n\n`);
  const pageOff = !sw.hostedPage && !!sw.path;
  if (!rows.length) {
    // no gateway tagged with an environment: the console's single "hosted" row
    const dot = a.state === 'Live' ? ui.green('●') : a.state === 'Unreachable' ? ui.amber('●') : ui.grey('○');
    const widgetOff = !sw.widget && !!sw.path;
    io.out(`  ${ui.white(words('golive.widgetHosted', 'cli'))}  ${widgetOff ? `${ui.grey('○')} ${goLiveOffText(sw.path!)}` : `${dot} ${a.stateText}`}\n${indent(a.inline)}\n    ${ui.grey(WIDGET_CARD_NOTE)}\n\n`);
  } else {
    const w = Math.max(...rows.map((r) => r.name.length));
    const gw = Math.max(...rows.map((r) => (r.gateway ?? GATEWAY_TAGS_WORDS.noGatewayTagged(r.name)).length));
    io.out(`  ${ui.white(words('golive.widgetSection', 'cli'))}  ${ui.grey(`${rows.filter((r) => r.published).length} of ${plural(rows.length, 'environment')} published`)}\n`);
    for (const r of rows) {
      const g = (r.gateway ?? GATEWAY_TAGS_WORDS.noGatewayTagged(r.name)).padEnd(gw);
      io.out(`    ${r.name === envSel ? ui.white(`▸ ${r.name.padEnd(w)}`) : `  ${r.name.padEnd(w)}`}  ${r.gateway ? g : ui.red(g)}  ${r.published ? ui.green(r.state) : ui.grey(r.state)}${r.approval ? ui.grey('  · approval: yes (Request approval: coming soon)') : ''}\n`);
    }
    io.out(`\n  ${ui.white(`Embed snippet · ${envSel}`)}\n${indent(envSnippet)}\n    ${ui.grey(ALLOWED_ORIGINS_NOTE)}\n\n`);
  }
  const link = rows.length ? hostedPage(a.agent, base) : a.link;
  io.out(pageOff
    ? `  ${ui.white(words('golive.hostedPage', 'cli'))}  ${ui.grey('off')} ${ui.grey(`(${goLiveOffText(sw.path!)})`)}\n    ${link}\n    ${ui.grey(`${hostOf(base)} · ${goLiveOffText(sw.path!)}`)}\n\n`
    : `  ${ui.white(words('golive.hostedPage', 'cli'))}  ${ui.green('on')} ${ui.grey(`(${HOSTED_PAGE_ALWAYS_ON})`)}\n    ${link}\n    ${ui.grey(`${hostOf(base)} · ${HOSTED_PAGE_NOTE}`)}\n\n`);
  if (!rows.length) io.out(`  ${ui.grey(GOLIVE_FILE_WORDS.tagGatewayHint)} ${ui.blue('aka gateway tag <gateway> environment=<name>')}\n\n`);
  io.out(`  ${ui.white(words('golive.comingSoon', 'cli'))}  ${ui.grey(GOLIVE_COMING_SOON.join(' · '))}\n`);
  io.out(`  ${ui.grey('Also:')} ${ui.blue(`aka golive publish ${envSel ?? '<env>'} --agent ${a.agent}`)}${ui.grey(' · ')}${ui.blue(`aka golive unpublish ${envSel ?? '<env>'}`)}\n`);
  return 0;
}

// ---- aka golive publish | unpublish <env> ------------------------------------------------------------------------------

/** Go live's rows (console-review/go-live-after.html): Publish / Update and Unpublish write the project's golive/<env>.yaml
 *  through the files route (PUT /api/files/…), with spec's reader and writer, as the console's buttons do. An environment
 *  whose gateway (gateways.yaml, the gateway tagged with the environment, the project's first) carries `approval: yes` is
 *  not published: Request approval is coming soon, as the console's faded button says. */
async function goliveWrite(ctx: Ctx, action: 'publish' | 'unpublish', rest: string[]): Promise<number> {
  const { ui, io } = ctx;
  const usage = usageOf(`golive ${action}`);
  const [envName, ...extra] = rest;
  const hp = ctx.flags['hosted-page'];
  if (!envName || extra.length || (hp !== undefined && !/^(on|off)$/.test(hp)) || (action === 'unpublish' && (ctx.flags.agent || hp !== undefined))) throw ctx.usage(usage);
  const c = client(ctx);
  const api = ctx.sdk();
  const origin = (() => { try { return new URL(ctx.base).origin; } catch { return ''; } })();
  const [envView, v, st, file] = await Promise.all([
    read(() => environmentsView(c)).catch(() => null as EnvironmentsViewInfo | null), read(() => goLiveView(c, origin)),
    gatewayStatus(api).catch(() => null), gatewayTags(api).catch(() => ({}) as GatewaysFile),
  ]);
  const project = v.project;
  // the environments: the ones the gateways are tagged with (the project's first), then any defined in the control plane
  const gws = (st?.connectors ?? []).map((g) => ({ id: g.id, name: gatewayDisplayName(g, file), tags: file[g.id]?.tags ?? {} }));
  const tagged = taggedEnvironments(gws, project);
  const names = [...tagged, ...(envView?.defined?.environments.map((e) => e.name) ?? envView?.names ?? []).filter((n) => !tagged.includes(n))];
  if (!names.includes(envName)) throw ctx.usage(names.length ? `No environment named ${envName}. Environments: ${names.join(', ')}.` : `No environment named ${envName}. ${GOLIVE_FILE_WORDS.tagGatewayHint}`);
  const agent = ctx.flags.agent;
  if (agent) {
    const agents = (await api.agents()).map((a) => String(a.name));
    if (!agents.includes(agent)) throw noAgent(ctx, agent, agents);
  }
  const about = { project, env: envName };
  const path = goLivePath(project, envName);
  if (action === 'publish') {
    // the environment's gateway as Settings › Execution & Gateway tags it; none readable (hosted, no gateway): no approval
    const { gateway } = environmentGateway(gws, envName, project);
    if (gateway && needsApproval(gateway.tags)) {
      io.err(`${ui.fail(GOLIVE_FILE_WORDS.approvalSoon(envName))} ${ui.grey(`(${gateway.name})`)}\n`);
      return 1;
    }
  }
  const text = await read(() => readGoLiveText(c, path));
  const was = text !== null ? readGoLiveSettings(text) : null;
  if (text !== null && !was) { io.err(`${ui.fail(GOLIVE_FILE_WORDS.doesNotParse(envName))}\n`); return 1; }
  if (action === 'unpublish' && !goLivePublished(was)) {
    if (json(ctx, { environment: envName, path, published: false, changed: false })) return 0;
    io.out(`  ${ui.grey(`${GOLIVE_FILE_WORDS.notPublished} · ${text === null ? GOLIVE_FILE_WORDS.noFileYet(envName) : path}`)}\n`);
    return 0;
  }
  const kind = action === 'unpublish' ? 'unpublish' : goLivePublished(was) ? 'update' : 'publish';
  let next: string;
  try {
    next = action === 'unpublish' ? unpublishGoLive(text, about) : publishGoLive(text, { agents: agent ? [agent] : was?.agents ?? [], ...(hp ? { hostedPage: hp === 'on' } : {}) }, about);
  } catch (e) { io.err(`${ui.fail((e as Error).message)}\n`); return 1; }
  try { await saveGoLiveText(c, path, next, goLiveCommitMessage(kind, envName)); } catch (e) { return failed(ctx, e); }
  const now = readGoLiveSettings(next)!;
  if (json(ctx, { environment: envName, path, published: goLivePublished(now), changed: true, settings: now })) return 0;
  const done = `${kind === 'unpublish' ? words('golive.unpublished', 'cli') : kind === 'update' ? words('golive.updated', 'cli') : GOLIVE_FILE_WORDS.published} in ${envName}`;
  io.out(`  ${ui.ok(done)} ${ui.grey(`· ${path}`)}\n${next.trimEnd().split('\n').map((l) => `    ${ui.grey(l)}`).join('\n')}\n`);
  io.out(`  ${ui.grey(`The ${envName} runtime serves it as the file says. Also:`)} ${ui.blue(`aka golive --env ${envName}`)}\n`);
  return 0;
}
