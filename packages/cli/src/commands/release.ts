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
  ApiError, agentSchedules, defineEnvironment, deployLatest, deployTargets, environmentsView, goLiveView, renderDeploy,
  deployActionLabel, deployCommandLead, environmentsErrorText, goLiveFile, defaultSnippetEnvironment, hostOf, slugEnv, targetCards, scheduleLine, noSchedulesText,
  goLiveOffText, goLiveSwitchesFor, isProdEnvironment,
  NO_ENVIRONMENTS_YET_CLI, DEPLOY_FILES_NOTE, AWS_PLACEHOLDER_NOTE, WIDGET_CARD_NOTE, HOSTED_PAGE_NOTE, HOSTED_PAGE_ALWAYS_ON, ALLOWED_ORIGINS_NOTE, NO_SNIPPET_ENVIRONMENTS,
  type EnvironmentsViewInfo, type EnvRow, type TargetCard,
} from '@agentkubeapp/core';
import { client, fields, json, noAgent, rows, type Ctx } from './context.js';

const ENV_USAGE = usageOf('env', 'env define');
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
/** A refused or failed write: the server's text (exit 1). */
function failed(ctx: Ctx, e: unknown): number {
  if (!(e instanceof ApiError) || e.status === 401) throw e;
  ctx.io.err(`${ctx.ui.fail(e.message)}\n`);
  return 1;
}
const connWord = (ctx: Ctx, r: EnvRow) => (r.conn === 'connected' ? ctx.ui.green(`● ${r.conn}`) : r.conn === 'disconnected' ? ctx.ui.amber(`● ${r.conn}`) : ctx.ui.grey(`○ ${r.conn}`));

// ---- aka env ---------------------------------------------------------------------------------------------------------

export async function env(ctx: Ctx): Promise<number> {
  const [, sub, ...rest] = ctx.words;
  if (sub === 'define') return await envDefine(ctx, rest);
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
    if (!def && !row) throw ctx.usage(`No environment named ${sub}.`);
    if (json(ctx, def ?? row)) return 0;
    const r = row!;
    io.out(`  ${ui.white(r.name)}  ${connWord(ctx, r)}\n`);
    io.out(fields(ui, [
      ['Target and region', r.where],
      ['Containers', r.components.join(', ') || '—'],
      ['Version', r.version],
      ...(def ? [['Runtimes', String(def.runtimes.length)] as [string, string]] : []),
      ...(def && Object.keys(def.tags).length ? [['Tags', Object.entries(def.tags).map(([k, x]) => `${k}=${x}`).join(', ')] as [string, string]] : []),
      ...(def && Object.keys(def.urls).length ? [['Addresses', Object.entries(def.urls).map(([k, x]) => `${k} ${x}`).join(' · ')] as [string, string]] : []),
      ...(r.implicit ? [['Defined', 'no · reported by its runtime'] as [string, string]] : []),
    ]));
    return 0;
  }
  if (json(ctx, { environments: v.defined.environments })) return 0;
  // S2-119 (2-10): the CLI's own line ("Define one with aka env define …"), not the console's "Define one below"
  if (!v.rows.length) { io.out(`  ${ui.grey(NO_ENVIRONMENTS_YET_CLI)}\n`); return 0; }
  io.out(`${table(ui, [{ head: 'ENVIRONMENT', style: ui.white }, { head: 'WHERE IT RUNS' }, { head: 'VERSION', style: ui.grey }, { head: 'CONNECTION' }], v.rows.map((r) => [r.name, r.where, r.version, connWord(ctx, r)])).join('\n')}\n`);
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
  const version = latest.version ? `v${latest.version.replace(/^v/, '')}` : 'latest';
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

/** Go live: one agent's Intranet widget (its state and inline snippet), Hosted chat page, Widget snippet per environment and
 *  Schedule, as the console's cards show them (the widget key as on screen, for someone who may read Settings). */
export async function golive(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, named, ...extra] = ctx.words;
  if (extra.length) throw ctx.usage(GOLIVE_USAGE);
  const c = client(ctx);
  const agents = (await ctx.sdk().agents()).map((a) => String(a.name));
  const agent = named ?? agents[0] ?? '';
  if (named && !agents.includes(named)) throw noAgent(ctx, named, agents);
  const origin = (() => { try { return new URL(ctx.base).origin; } catch { return ''; } })();
  const [v, envView] = await Promise.all([read(() => goLiveView(c, origin, agent || undefined)), read(() => environmentsView(c)).catch(() => null as EnvironmentsViewInfo | null)]);
  const a = v.agents.find((x) => x.agent === agent) ?? v.agents[0];
  const envs = envView?.defined?.environments ?? [];
  const picked = ctx.flags.env ?? ctx.flags.environment;
  const envSel = picked ? envs.find((e) => e.name === picked) : defaultSnippetEnvironment(envs);
  if (picked && !envSel) throw ctx.usage(envs.length ? `No environment named ${picked}. Environments: ${envs.map((e) => e.name).join(', ')}.` : `No environment named ${picked}. ${NO_SNIPPET_ENVIRONMENTS}`);
  const schedules = agent ? await agentSchedules(c, agent).then((s) => s.schedules, () => null) : [];
  const file = goLiveFile(v, envSel?.name);
  const envSnippet = envSel ? a?.environments[envSel.name]?.snippet ?? '' : a?.snippet ?? '';
  // step 2 (S2-73): the selected environment's switches (else this runtime's own), as the console's cards show them
  const sw = goLiveSwitchesFor(v, envSel?.name);
  if (json(ctx, { agent: a ?? null, file, environment: envSel?.name ?? null, environmentSnippet: envSnippet, switches: sw, schedules: (schedules ?? []).map((s) => scheduleLine(s)) })) return 0;
  if (!a) { io.out(`  ${ui.grey(`No agents yet. Build one: ${form.newAgent()}`)}\n`); return 0; }
  const dot = a.state === 'Live' ? ui.green('●') : a.state === 'Unreachable' ? ui.amber('●') : ui.grey('○');
  const indent = (s: string) => s.split('\n').map((l) => `    ${l}`).join('\n');
  io.out(`  ${ui.white(`Go live · ${a.agent}`)} ${ui.grey(`· ${file}`)}\n\n`);
  const widgetOff = !sw.widget && !!sw.path;
  const pageOff = !sw.hostedPage && !!sw.path;
  io.out(`  ${ui.white('Intranet widget')}  ${widgetOff ? `${ui.grey('○')} ${goLiveOffText(sw.path!)}` : `${dot} ${a.stateText}`}\n${indent(a.inline)}\n    ${ui.grey(WIDGET_CARD_NOTE)}\n\n`);
  io.out(pageOff
    ? `  ${ui.white('Hosted chat page')}  ${ui.grey('off')} ${ui.grey(`(${goLiveOffText(sw.path!)})`)}\n    ${a.link}\n    ${ui.grey(`${hostOf(a.base)} · ${goLiveOffText(sw.path!)}`)}\n\n`
    : `  ${ui.white('Hosted chat page')}  ${ui.green('on')} ${ui.grey(`(${HOSTED_PAGE_ALWAYS_ON})`)}\n    ${a.link}\n    ${ui.grey(`${hostOf(a.base)} · ${HOSTED_PAGE_NOTE}`)}\n\n`);
  const chips = envs.map((e) => (e.name === envSel?.name ? ui.white(`[${e.name}]`) : e.name)).join(' ');
  io.out(`  ${ui.white('Widget snippet per environment')}  ${envs.length ? chips : ui.grey(NO_SNIPPET_ENVIRONMENTS)}\n${indent(envSnippet)}\n    ${ui.grey(ALLOWED_ORIGINS_NOTE)}\n\n`);
  io.out(`  ${ui.white('Schedule')}\n`);
  // the console shows the no-schedules line when they cannot be read too
  if (!schedules?.length) io.out(`    ${ui.grey(noSchedulesText(agent))}\n`);
  else io.out(schedules.map((s) => `    ${ui.grey(`${scheduleLine(s)}. Runs are tagged Scheduled with the slot.`)}\n`).join(''));
  return 0;
}
