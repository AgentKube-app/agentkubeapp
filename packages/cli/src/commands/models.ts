// `aka models` (§5.1, §21) and its subcommands: Settings › Models and providers. Keys are added in the browser
// (aka connect models), never in the terminal.
//   aka models [--json]                                  the screen: the three models (the builder's as the console shows
//                                                        it), each provider's live check, key and models, Also available
//   aka models test <provider>[/<model>]                 Test connection (a provider: the server picks the card's model)
//   aka models set-role default|builder|embedding <ref>|none   the three pickers (the server edits providers.yaml)
//   aka models remove <provider> [--yes]                 Remove provider (the server's rule and the console's confirm)
//   aka models registry [--json]                         the providers Add a provider offers
//   aka models add <provider>                            Add a provider, from its settings schema: what it needs; the key
//                                                        is entered in the browser
// Who may use a control is the server's: `?view=1` says it with the console's faded title, and a person who may not is
// refused with it before anything is asked or sent. The rules and words are spec's (provider-settings.ts), as the console's.
import { table } from '../ui/layout.js';
import {
  ApiError, CARD_STATE_WORDS, MODEL_ROLES, cardState, effectiveBuilder, keyEnv, liveModels, modelChips, providerRegistry, providerRemovalRefusal, providerSchemas, providersView,
  removeProvider, removeProviderQuestion, roleChoices, roleClearRefusal, setProviderRoles, settingsProblems, testProvider, testProviderOf,
  type CardState, type Client, type ModelRole, type ModelsAllowed, type ProvidersView,
} from '@agentkubeapp/core';
import { SYM, padEnd, type Ui } from '../ui/index.js';
import { client, fields, json, oneLine, rows, seconds, str, type Ctx } from './context.js';

const USAGE = 'Usage: aka models [test <provider>[/<model>] | set-role default|builder|embedding <provider>/<model>|none | remove <provider> [--yes] | registry | add <provider>]';

/** The view; a person who may not read Settings gets the server's refusal, labelled with the page's name as the console's
 *  banner ("Models and providers · needs read on Settings (you are Viewer)"). */
async function view(ctx: Ctx, c: Client): Promise<ProvidersView> {
  try { return await providersView(c); } catch (e) {
    if (e instanceof ApiError && e.status === 403) throw new Error(e.message);
    throw e;
  }
}
/** Who may not use a control: the console's faded title, nothing asked or sent. */
function refused(ctx: Ctx, may: ModelsAllowed | undefined): boolean {
  if (!may || may.allowed) return false;
  ctx.io.err(`${ctx.ui.fail(may.title)}\n`);
  return true;
}
/** A refused or failed write: the server's text. */
function failed(ctx: Ctx, e: unknown): number {
  if (!(e instanceof ApiError) || e.status === 401) throw e;
  ctx.io.err(`${ctx.ui.fail(e.message)}\n`);
  for (const d of ((e.body as { diagnostics?: Array<{ message?: string }> } | undefined)?.diagnostics ?? [])) ctx.io.err(`  ${ctx.ui.needs(str(d.message))}\n`);
  return 1;
}
/** Each keyed provider's live check (the console card's GET …/<id>/models): its state, the error, the live models. */
async function checks(c: Client, v: ProvidersView): Promise<Record<string, { state: CardState; error?: string; models: string[] }>> {
  const out: Record<string, { state: CardState; error?: string; models: string[] }> = {};
  await Promise.all((v.providers ?? []).map(async (p) => {
    if (!p.hasKey) { out[p.id] = { state: cardState(false, undefined), models: [] }; return; }
    try {
      const r = await liveModels(c, p.id);
      out[p.id] = { state: cardState(true, { loading: false, ok: true }), models: (r.models ?? []).map((m) => m.id) };
    } catch (e) {
      const err = e as ApiError;
      out[p.id] = { state: cardState(true, { loading: false, error: err.message, rejected: !!(err.body as { rejected?: boolean } | undefined)?.rejected }), error: err.message, models: [] };
    }
  }));
  return out;
}
const stateText = (ui: Ui, s: CardState) => (s === 'connected' ? ui.green : s === 'rejected' ? ui.red : s === 'checking' ? ui.grey : ui.amber)(`● ${CARD_STATE_WORDS[s]}`);

export async function models(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, sub, which] = ctx.words;
  if (sub === 'test') return await test(ctx, which);
  if (sub === 'set-role') return await setRole(ctx);
  if (sub === 'remove') return await remove(ctx);
  if (sub === 'registry') return await registry(ctx);
  if (sub === 'add') return await add(ctx);
  if (sub) throw ctx.usage(USAGE);
  const c = client(ctx);
  const p = await view(ctx, c);
  const live = await checks(c, p);
  if (json(ctx, { ...p, checks: live })) return 0;
  io.out(`${ui.white('Models and providers')} ${ui.grey(`· ${ctx.cfg.org ?? '?'}`)}\n\n`);
  // the pickers' values as the console shows them ("not set"); the Builder picker shows the builder model, else the default
  const notSet = ui.grey('not set');
  io.out(fields(ui, [['Default', str(p.default) || notSet], ['Builder', str(p.effective?.builder ?? effectiveBuilder(p)) || notSet], ['Embedding', str(p.embedding) || notSet]]));
  const list = p.providers ?? [];
  io.out('\n');
  if (!list.length) io.out(`  ${ui.grey('No providers yet.')}\n`);
  else {
    const sw = Math.max(...list.map((x) => CARD_STATE_WORDS[live[x.id]?.state ?? 'checking'].length)) + 2;
    const nw = Math.max(...list.map((x) => [...x.id].length)) + 3;
    for (const x of list) {
      // the card: its state, its model chips (the default's marked "· default"), its key line, the check's error
      const s = live[x.id]?.state ?? 'checking';
      const chips = modelChips(x, p).map((m) => (m.def ? ui.blue(m.l) : m.l)).join('  ');
      io.out(`  ${padEnd(ui.white(x.id), nw)}${stateText(ui, s)}${' '.repeat(sw - CARD_STATE_WORDS[s].length - 2 + 3)}${chips}`.trimEnd() + '\n');
      const env = p.keyVars?.[x.id] ?? keyEnv(x, undefined);
      io.out(`  ${' '.repeat(nw)}${ui.grey(`key \${ ${env} } ·`)} ${x.hasKey ? ui.green('set') : ui.amber('missing')}\n`);
      if (live[x.id]?.error) io.out(`  ${' '.repeat(nw)}${ui.amber(oneLine(live[x.id]!.error, 90))}\n`);
    }
  }
  if (p.also?.length) io.out(`\n  ${ui.grey('Also available')}  ${p.also.map((a) => a.name).join(ui.grey(' · '))}\n`);
  // "Test one" names the default's provider (the card the console marks "· default"), else the first
  const first = str(p.default).split('/')[0] && list.some((x) => x.id === str(p.default).split('/')[0]) ? str(p.default).split('/')[0] : list[0]?.id;
  io.out(`\n  ${ui.grey(`Add a key: aka connect models · Test one: aka models test ${first ?? '<provider>'}`)}\n`);
  return 0;
}

async function test(ctx: Ctx, which: string | undefined): Promise<number> {
  const { ui, io } = ctx;
  if (!which || ctx.words.length > 3) throw ctx.usage('Usage: aka models test <provider>');
  const c = client(ctx);
  const v = await view(ctx, c);
  // who may not (the console fades Test connection): its title, nothing sent
  if (refused(ctx, v.can?.test)) return 1;
  // a provider name: the server picks its model (the console card's first chip); `provider/model` tests that model
  if (!which.includes('/') && !(v.providers ?? []).some((x) => x.id === which)) throw ctx.usage(`No provider called "${which}". ${ui.grey('(aka models)')}`);
  const r = which.includes('/') ? { ...(await testProvider(c, which)), model: which } : await testProviderOf(c, which);
  const model = which.includes('/') ? which : `${which}${r.model ? `/${r.model}` : ''}`;
  if (json(ctx, { ...r, model })) return r.ok ? 0 : 1;
  if (r.ok) io.out(`  ${ui.blue(SYM.tool)} ${model} ${SYM.working} ${ui.green(`${SYM.ok} replied in ${seconds(r.latencyMs)}`)}\n`);
  else io.out(`  ${ui.blue(SYM.tool)} ${model} ${SYM.working} ${ui.red(`${SYM.fail} failed`)} ${ui.grey(str(r.error))}\n`);
  return r.ok ? 0 : 1;
}

const ROLE_USAGE = 'Usage: aka models set-role default|builder|embedding <provider>/<model>|none';
const CAN_OF: Record<ModelRole, 'setDefault' | 'setBuilder' | 'setEmbedding'> = { default: 'setDefault', builder: 'setBuilder', embedding: 'setEmbedding' };

/** The Default, Builder or Embedding model picker: the refs it offers (each keyed provider's models and live list), "not
 *  set" (none) for Embedding or while the role is unset; choosing what it shows already changes nothing. */
async function setRole(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, , role, ref, ...extra] = ctx.words;
  if (!role || !ref || extra.length) throw ctx.usage(ROLE_USAGE);
  if (!(MODEL_ROLES as readonly string[]).includes(role)) throw ctx.usage(`The role is default, builder or embedding. ${ROLE_USAGE}`);
  const k = role as ModelRole;
  const none = ref === 'none';
  if (!none && !/^[^/\s]+\/\S+$/.test(ref)) throw ctx.usage(`A model is <provider>/<model>, e.g. fake/fake-model. ${ROLE_USAGE}`);
  const c = client(ctx);
  const v = await view(ctx, c);
  if (refused(ctx, v.can?.[CAN_OF[k]])) return 1;
  const current = k === 'builder' ? (v.effective?.builder ?? effectiveBuilder(v)) : (v[k] ?? null);
  // S2-58: the server's refusal and words (spec), checked first so nothing is sent
  const noClear = none ? roleClearRefusal(k, { [k]: current }) : null;
  if (noClear) { io.err(`${ui.fail(noClear)} ${ui.grey('(aka models)')}\n`); return 1; }
  if ((none ? null : ref) === (current || null)) { io.out(`  ${ui.grey(`${role === 'default' ? 'Default' : role === 'builder' ? 'Builder' : 'Embedding'} model is already ${current ?? 'not set'}.`)}\n`); return 0; }
  if (!none) {
    const live = await checks(c, v);
    const offered = roleChoices(v.providers ?? [], Object.fromEntries(Object.entries(live).map(([id, x]) => [id, x.models])));
    if (!offered.includes(ref)) { io.err(`${ui.fail(`${ref} is not one of the models you can choose (a provider with a key, its models).`)} ${ui.grey(`(${offered.join(' · ') || 'none'})`)}\n`); return 1; }
  }
  let w;
  try { w = await setProviderRoles(c, { [k]: none ? null : ref }); } catch (e) { return failed(ctx, e); }
  if (json(ctx, w)) return 0;
  io.out(`  ${ui.ok(str(w.message))}\n${(w.warnings ?? []).map((x) => `  ${ui.needs(x)}\n`).join('')}`);
  return 0;
}

async function remove(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, , id, ...extra] = ctx.words;
  if (!id || extra.length) throw ctx.usage('Usage: aka models remove <provider> [--yes]');
  const c = client(ctx);
  const v = await view(ctx, c);
  if (refused(ctx, v.can?.remove)) return 1;
  // the server's rule, checked first as the console does (nothing asked)
  const no = providerRemovalRefusal(id, v);
  if (no) { io.err(`${ui.fail(no)}\n`); return 1; }
  if (!ctx.flags.yes) {
    // the console's confirm, as y/N
    io.out(`  ${removeProviderQuestion(id)}\n`);
    const a = ((await io.ask(`  ${ui.needs('Remove?')} ${ui.grey('[y/N]')} `)) ?? '').trim().toLowerCase();
    if (a !== 'y' && a !== 'yes') { io.out(`  ${ui.grey('Not removed.')}\n`); return 1; }
  }
  let w;
  try { w = await removeProvider(c, id); } catch (e) { return failed(ctx, e); }
  if (json(ctx, w)) return 0;
  io.out(`  ${ui.ok(str(w.message))}\n`);
  return 0;
}

async function registry(ctx: Ctx): Promise<number> {
  if (ctx.words.length > 2) throw ctx.usage('Usage: aka models registry');
  const { ui, io } = ctx;
  const c = client(ctx);
  await view(ctx, c);
  const [{ entries }, { schemas }] = await Promise.all([providerRegistry(c), providerSchemas(c)]);
  if (json(ctx, { entries: entries.map((e) => { const { yaml: _y, ...rest } = e as typeof e & { yaml?: string }; return rest; }), schemas })) return 0;
  // Add a provider's list: the name, where its key goes (or its notice), its note's first line
  io.out(`${table(ui, [{ head: 'PROVIDER', style: ui.white }, { head: 'NAME' }, { head: 'KEY GOES IN', style: ui.grey }, { head: 'NOTE' }], schemas.map((s) => {
    const key = s.fields.find((f) => f.secret && f.form);
    const where = s.addable ? (key?.env ? key.env : 'key') : 'your secrets';
    // the whole note from the registry entry (the settings schema keeps only its first line, for the console's dialog)
    return [s.id, s.name, where, ui.grey(oneLine(entries.find((e) => e.id === s.id)?.note ?? s.note ?? ''))];
  })).join('\n')}\n`);
  io.out(`\n  ${ui.grey('Add one: aka models add <provider>')}\n`);
  return 0;
}

/** Add a provider, from its settings schema: the fields the form asks; a secret is entered in the browser, never here. */
async function add(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const [, , id, ...extra] = ctx.words;
  if (!id || extra.length) throw ctx.usage('Usage: aka models add <provider>');
  const c = client(ctx);
  const v = await view(ctx, c);
  // who may not (the console fades Add with key): its title, nothing asked
  if (refused(ctx, v.can?.addWithKey)) return 1;
  const { schemas } = await providerSchemas(c);
  const s = schemas.find((x) => x.id === id);
  if (!s) throw ctx.usage(`No provider called "${id}" to add. ${ui.grey(`(${schemas.map((x) => x.id).join(' · ')})`)}`);
  io.out(`  ${ui.white(s.name)}${s.note ? ` ${ui.grey(`· ${oneLine(s.note, 90)}`)}` : ''}\n`);
  // the non-secret fields the form asks are asked here and checked as the server will check them
  const values: Record<string, string> = {};
  for (const f of s.fields.filter((x) => x.form && !x.secret)) {
    const a = ((await io.ask(`  ${f.label}${f.default ? ` ${ui.grey(`[${f.default}]`)}` : ''}: `)) ?? '').trim();
    values[f.key] = a || f.default || '';
  }
  const problem = settingsProblems(s, values, { secrets: false })[0];
  if (problem) { io.err(`${ui.fail(problem)}\n`); return 1; }
  const url = `${ctx.base}/settings/models-and-providers`;
  if (!s.addable) { io.out(`  ${ui.needs(str(s.notice))}\n  ${ui.grey(`Then: ${url}`)}\n`); return 0; }
  const secrets = s.fields.filter((x) => x.form && x.secret);
  for (const f of secrets) io.out(`  ${f.label}${f.env ? ` ${ui.grey(`goes to your secrets as ${f.env}`)}` : ''}\n`);
  io.out(`  Opening ${url}: Add a provider › ${s.name} › Add with key. Keys are entered there, never in the terminal.\n`);
  try { await io.open(url); } catch { /* printed above */ }
  return 0;
}
