// `aka tools`, `aka tools test <tool>`, `aka tools save <name>`, `aka skills`, `aka mcp`, `aka mcp reconnect`, `aka mcp add`
// (§18, capability 18: Settings › MCP and Settings › Skills).
//   aka tools [--json]                 the tool files, every project's, each labelled (as Settings lists them)
//   aka tools test <tool> [--args …]   Test this tool
//   aka tools save <name> --description … [--kind …] …   + New tool › Save tool (the server builds TOOL.md from the form)
//   aka skills [--json]                Settings › Skills: what each is for, used by, changed, the project
//   aka mcp [--json]                   the MCP servers with their actions
//   aka mcp reconnect [server]         Reconnect all (every server; a name only picks the one to report)
//   aka mcp add <name> --url … [--header …] | --command "…"  |  aka mcp add --demo     + Add server › Add and connect, or
//                                      Add the demo MCP (the server makes the .mcp.json entry and writes it), then reconnect
//   aka skills sources [--json]        Skills import: the known sources, Official first
//   aka skills browse <url> [--search <text>] [--json]   a public GitHub link's skills (Official: and tools) and versions
//   aka skills import <url> [--skill <name>] [--version <v>] [--name <name>] [--accept-responsibility] [--json]
//                                      the server's check (a dry run), then the import: a third-party skill only with
//                                      --accept-responsibility (--yes never counts), an Official one with no flag
//   aka tools import <url> [--tool <name>] [--version <v>] [--name <name>] [--json]   an Official tool, the same way
// Who may write is the server's: the `?view=1` answers say it per control with the console's faded title, and a person who
// may not is refused with it before anything is sent. Skills import is the server's one capability: these commands call
// only the SDK's skillSources, skillBrowse and skillImport, and every text is words.ts's ('cli') or the server's answer.
import { nextLine, table, wrapWords } from '../ui/layout.js';
import { form } from '../grammar.js';
import { usageOf } from '../commands.js';
import { MCP_KEY_HEADER, addMcpServer, addSkill,gatewayPlacement, gatewayStatus, mcpView, placeOf, reconnectMcp, saveTool, skillImportFoundWord, skillsView, testTool, toolsView, wordOf, words, type GatewayPlacement, type McpServer, type ToolForm, type ToolPlace, type ToolsAllowed, type WordKey, type WordRef } from '@agentkubeapp/core';
import { ApiError, routes as R, skillSearch, type SkillCheckItem, type SkillCheckRow, type SkillFound, type SkillImportDone, type SkillImportKind, type SkillImportRefusal, type SkillImportRequest, type SkillImportView, type SkillSourceInfo, type SkillSourceRow } from '@agentkubeapp/core/http';
import { SYM, padEnd, visibleWidth, type Ui } from '../ui/index.js';
import { client, failed, json, oneLine, plural, rows, seconds, str, when, type Ctx } from './context.js';
import { gatewayOffline, isGatewayOffline } from './messages.js';
import { mayAskRequests } from '../cli.js';
import { signInCommand, signInMark, signInNotes, signOutCommand } from './mcp-sign-in.js';

const usedBy = (v: string[] | undefined) => (v?.length ? `used by ${v.join(', ')}` : 'not used yet');
/** The console's project label: "in <project>" for a project's item (the organization's carry none). */
const inProject = (p: unknown) => (typeof p === 'string' && p ? `in ${p}` : '');

/** Who may not use a control: the console's faded title, nothing sent. */
function refused(ctx: Ctx, may: ToolsAllowed | undefined): boolean {
  if (!may || may.allowed) return false;
  ctx.io.err(`${ctx.ui.fail(may.title)}\n`);
  return true;
}

/** The console's two choices on a gateway tool's Runs on, and its toast's words. */
const PLACE_LABEL: Record<ToolPlace, string> = { hosted: 'AgentKubeApp', connector: 'My server' };
const PLACE_DONE: Record<ToolPlace, string> = { hosted: 'AgentKubeApp', connector: 'your gateway' };
const RUNS_ON_USAGE = 'Usage: aka tools runs-on [<tool> agentkubeapp|my-server] [--json]';
const placeWord = (w: string): ToolPlace | null => (/^(agentkubeapp|hosted)$/i.test(w) ? 'hosted' : /^(my-?server|gateway|connector)$/i.test(w) ? 'connector' : null);

/** 2-10 (the CLI twin of Settings › MCP › a gateway tool's "Runs on"): each tool your gateway serves and where it runs;
 *  with a tool and a place, the console's switch (PUT /api/connector/placement, the whole placement with that tool
 *  changed). Who may not is refused by the server with the console's faded title. */
async function runsOn(ctx: Ctx): Promise<number> {
  const [, , tool, where, ...extra] = ctx.words;
  if (extra.length || (tool && !where)) throw ctx.usage(RUNS_ON_USAGE);
  const place = where ? placeWord(where) : null;
  if (where && !place) throw ctx.usage(`The place is agentkubeapp or my-server. ${RUNS_ON_USAGE}`);
  ctx.needSignIn();
  const api = ctx.sdk();
  const st = await gatewayStatus(api);
  const placement = st.placement as GatewayPlacement | undefined;
  const { ui, io } = ctx;
  const served = [...new Set(st.connectors.flatMap((g) => g.tools.map((t) => t.name)))];
  if (!st.available || !placement || !st.connectors.length) {
    if (json(ctx, { placement: placement ?? null, tools: [] })) return 0;
    io.err(`${ui.fail('No gateway paired yet: every tool runs on AgentKubeApp.')} ${ui.grey('Install one: aka gateway install')}\n`);
    return 1;
  }
  if (!tool) {
    if (json(ctx, { placement, tools: served.map((name) => ({ name, place: placeOf(placement, name) })) })) return 0;
    if (!served.length) { io.out(`  ${ui.grey('Your gateway serves no tools yet.')}\n`); return 0; }
    io.out(`  ${ui.white('Runs on')} ${ui.grey('· the tools your gateway serves')}\n`);
    io.out(rows(ui, served.map((name): [string, string] => [name, PLACE_LABEL[placeOf(placement, name)]])));
    io.out(`\n  ${ui.grey('Change one:')} ${ui.blue('aka tools runs-on <tool> agentkubeapp|my-server')}\n`);
    return 0;
  }
  if (!served.includes(tool)) throw ctx.usage(`Your gateway serves no tool called "${tool}". ${ui.grey('(aka tools runs-on)')}`);
  if (placeOf(placement, tool) === place) { io.out(`  ${ui.grey(`${tool} already runs on ${PLACE_DONE[place!]}.`)}\n`); return 0; }
  let r;
  try { r = await gatewayPlacement(api, { default: placement.default, tools: { ...placement.tools, [tool]: place! } }); } catch (e) { return failed(ctx, e); }
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(`${tool} runs on ${PLACE_DONE[place!]}`)}\n`);
  return 0;
}

export async function tools(ctx: Ctx): Promise<number> {
  if (ctx.words[1] === 'test') return await test(ctx);
  if (ctx.words[1] === 'save') return await save(ctx);
  if (ctx.words[1] === 'runs-on') return await runsOn(ctx);
  if (ctx.words[1] === 'import') return await importCommand(ctx, 'tool');
  if (ctx.words.length > 1) throw ctx.usage('Usage: aka tools [test <tool> [--args \'{"name":"value"}\'] | save <name> --description <text> … | runs-on [<tool> agentkubeapp|my-server] | import <url> …]');
  const r = await toolsView(client(ctx));
  if (json(ctx, r)) return 0;
  const { ui, io } = ctx;
  const list = r.tools ?? [];
  if (!list.length) { io.out(`  ${words('tools.none', 'cli')}\n`); return 0; }
  io.out(`${table(ui, [{ head: 'TOOL', style: ui.white }, { head: 'KIND', style: ui.grey }, { head: 'WHAT IT DOES · USED BY' }], list.map((t) => {
    const needs = t.tool?.needs?.length ? `needs ${t.tool.needs.join(', ')}` : '';
    return [t.name, str(t.tool?.kind) || 'unknown', [oneLine(t.tool?.description), ui.grey([needs, usedBy(t.usedBy), inProject(t.inProject), sourceTag(t.source)].filter(Boolean).join(' · '))].filter((x) => x).join(' · ')];
  })).join('\n')}\n`);
  return 0;
}

async function test(ctx: Ctx): Promise<number> {
  const [, , name, ...extra] = ctx.words;
  if (!name || extra.length) throw ctx.usage('Usage: aka tools test <tool> [--args \'{"name":"value"}\']');
  let args: Record<string, unknown> = {};
  if (ctx.flags.args !== undefined) {
    try { args = JSON.parse(ctx.flags.args) as Record<string, unknown>; } catch { throw ctx.usage('--args needs a JSON object, e.g. --args \'{"date":"2026-12-01"}\''); }
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw ctx.usage('--args needs a JSON object');
  }
  const c = client(ctx);
  // who may not (the console fades Test this tool): its title, nothing run
  if (refused(ctx, (await toolsView(c)).can?.testTool)) return 1;
  const r = await testTool(c, name, args);
  if (json(ctx, r)) return r.ok ? 0 : 1;
  const { ui, io } = ctx;
  if (!r.ok && isGatewayOffline(str(r.error))) { io.err(`${gatewayOffline(ui, name)}\n`); return 1; }
  const head = `  ${ui.blue(SYM.tool)} ${name} ${SYM.working}`;
  if (!r.ok) { io.out(`${head} ${ui.red(`${SYM.fail} ${words('tools.testFailed', 'cli')}`)} ${ui.grey(oneLine(r.error, 100))}\n`); return 1; }
  const result = r.result === undefined ? '' : typeof r.result === 'string' ? r.result : JSON.stringify(r.result);
  io.out(`${head} ${ui.green(`${SYM.ok} ${seconds(r.ms)}`)}${result ? ` ${ui.grey(`${SYM.result} ${oneLine(result, 90)}`)}` : ''}\n`);
  return 0;
}

const SAVE_USAGE = 'Usage: aka tools save <name> --description <text> [--kind http|sql|command] [--method <m>] [--url <url>] [--headers "<Name: value>"] [--body <text>] [--pick <path>] [--sql <query>] [--connection <ENV>] [--command <line>] [--inputs \'[{"name":"x","type":"string","description":"…","required":true}]\'] [--notes <text>]';

/** New tool's form from the flags: the form as it opens (http, GET, DATA_DATABASE_URL), then what the flags name. */
function toolForm(ctx: Ctx, name: string): ToolForm {
  const f = ctx.flags;
  const kind = (f.kind ?? 'http') as ToolForm['kind'];
  if (kind !== 'http' && kind !== 'sql' && kind !== 'command') throw ctx.usage('--kind is http, sql or command');
  let args: ToolForm['args'] = [];
  if (f.inputs !== undefined) {
    let raw: unknown;
    try { raw = JSON.parse(f.inputs); } catch { throw ctx.usage('--inputs needs a JSON list, e.g. --inputs \'[{"name":"email","type":"string","description":"the customer\'s email","required":true}]\''); }
    if (!Array.isArray(raw)) throw ctx.usage('--inputs needs a JSON list');
    args = raw.map((a) => { const o = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>; return { name: str(o.name), type: (o.type === 'number' || o.type === 'boolean' ? o.type : 'string') as ToolForm['args'][number]['type'], description: str(o.description), required: o.required !== false }; });
  }
  // Headers: one "Name: value" per line, as the form's box reads them
  const headers = Object.fromEntries(str(f.headers).split('\n').map((l) => { const i = l.indexOf(':'); return i > 0 ? [l.slice(0, i).trim(), l.slice(i + 1).trim()] : [l.trim(), '']; }).filter(([k]) => k));
  return {
    name, description: str(f.description), kind, args,
    http: { method: (f.method ?? 'GET').toUpperCase(), url: str(f.url), headers, body: str(f.body), pick: str(f.pick) },
    sql: str(f.sql), command: str(f.command), connection: f.connection ?? 'DATA_DATABASE_URL', notes: str(f.notes),
  };
}

async function save(ctx: Ctx): Promise<number> {
  const [, , name, ...extra] = ctx.words;
  // the console's Save tool needs a name and a description (it is not offered without them)
  if (!name || extra.length || !str(ctx.flags.description).trim()) throw ctx.usage(SAVE_USAGE);
  const form = toolForm(ctx, name);
  const c = client(ctx);
  if (refused(ctx, (await toolsView(c)).can?.newTool)) return 1;
  let w;
  try { w = await saveTool(c, form); } catch (e) { return failed(ctx, e); }
  if (json(ctx, w)) return 0;
  const { ui, io } = ctx;
  io.out(`  ${ui.ok(w.message)}\n${(w.diagnostics ?? []).map((d) => `  ${ui.needs(d.message)}\n`).join('')}`);
  return 0;
}

export async function skills(ctx: Ctx): Promise<number> {
  if (ctx.words[1] === 'add') return await addSkillCommand(ctx);
  if (ctx.words[1] === 'sources') return await sourcesCommand(ctx);
  if (ctx.words[1] === 'browse') return await browseCommand(ctx);
  if (ctx.words[1] === 'import') return await importCommand(ctx, 'skill');
  if (ctx.words.length > 1) throw ctx.usage(usageOf('skills', 'skills add', 'skills sources', 'skills browse', 'skills import'));
  const r = await skillsView(client(ctx));
  const list = r.skills ?? [];
  if (json(ctx, { skills: list.map(({ body: _body, ...s }) => s) })) return 0;
  const { ui, io } = ctx;
  // S2-14 (2-10): the CLI's words for the console's "+ New skill opens the Build chat"
  if (!list.length) { io.out(`  ${words('skills.none', 'cli')} ${ui.grey(`Ask the builder for one: ${form.editAgent('<name>', '"add a skill that …"')}; it writes the SKILL.md.`)}\n`); return 0; }
  // the console's columns: Skill (and its project), What it is for (or the file's error), Used by, Changed
  io.out(`${table(ui, [{ head: 'SKILL', style: ui.white }, { head: 'USED BY', style: ui.grey }, { head: 'CHANGED', style: ui.grey }, { head: 'WHAT IT IS FOR' }], list.map((s) => {
    const bad = (s.diagnostics ?? []).find((d) => d.level === 'error');
    const what = bad ? ui.amber(str(bad.message)) : s.description || ui.grey('No description in SKILL.md');
    // Skills import: an imported row's tag after what it is for (grey), "Imported · owner/repo @ a1b2c3d" or "Official · @ a1b2c3d"
    const tag = sourceTag(s.source);
    return [s.name, s.usedBy?.length ? s.usedBy.join(', ') : 'unused', s.changed ? when(s.changed) : '', [what, inProject(s.inProject), tag ? ui.grey(tag) : ''].filter(Boolean).join(' · ')];
  })).join('\n')}\n`);
  return 0;
}

/** A server row in the MCP screen's words, which the server sends (`state`, `count`): "● connected · 5 tools", or
 *  "● needs attention · 0 tools · <why>". */
function serverRows(ui: Ui, list: McpServer[]): string {
  // S2-112 (2-10): on a terminal a row fits its width: the target (a URL or a command) is cut first, then the error
  const nameW = Math.max(0, ...list.map((s) => [...s.name].length)) + 3 + 2;
  return rows(ui, list.map((s): [string, string] => {
    const ok = s.status === 'ok';
    const stateText = `● ${str(s.state ?? s.status)}`;
    const state = (ok ? ui.green : ui.red)(stateText);
    const mark = signInMark(ui, s);
    const count = [s.count, s.keyNeeded?.label ?? s.signIn?.label].filter(Boolean).map((x) => `· ${x}`).join(' ');
    let error = !ok && s.error && !s.keyNeeded ? oneLine(s.error, 60) : '';
    let target = str(s.target);
    if (!ui.plain) {
      const fixed = nameW + 3 + stateText.length + (count ? count.length + 1 : 0) + 1;
      const room = ui.columns - fixed - (error ? error.length + 3 : 0);
      if ([...target].length > room) target = oneLine(target, Math.max(12, room));
      const left = ui.columns - fixed - [...target].length - 3;
      if (error && error.length > left) error = left >= 12 ? oneLine(error, left) : '';
    }
    const tail = mark ? [s.count ? ui.grey(`· ${s.count}`) : '', `${ui.grey('·')} ${mark}`, error ? ui.grey(`· ${error}`) : ''].filter(Boolean).join(' ') : ui.grey([count, error ? `· ${error}` : ''].filter(Boolean).join(' '));
    return [s.name, `${ui.grey(`${target} ·`)} ${state}${tail ? ` ${tail}` : ''}`];
  }));
}

export async function mcp(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const sub = ctx.words[1];
  if (sub === 'reconnect') {
    // The API reconnects every server; a name, when given, picks the one to report.
    const only = ctx.words[2];
    if (ctx.words.length > 3) throw ctx.usage('Usage: aka mcp reconnect [server]');
    const c = client(ctx);
    // who may not (the console fades Reconnect all and each server's Reconnect): its title, nothing sent
    if (refused(ctx, (await mcpView(c)).can?.reconnectAll)) return 1;
    const r = await reconnectMcp(c);
    const list = (r.servers ?? []).filter((s) => !only || s.name === only);
    if (only && !list.length) throw ctx.usage(`No MCP server called "${only}". ${ui.grey('(aka mcp)')}`);
    if (json(ctx, { servers: list })) return 0;
    // Reconnect's note, the console's words from the server ("Reconnected to every server in .mcp.json")
    io.out(`${r.message ? `  ${ui.ok(r.message)}\n` : ''}${serverRows(ui, list)}${notesOf(ui, list)}`);
    return 0;
  }
  if (sub === 'add') return await add(ctx);
  if (sub === 'sign-in') return await signInCommand(ctx);
  if (sub === 'sign-out') return await signOutCommand(ctx);
  if (sub) throw ctx.usage('Usage: aka mcp [reconnect [server] | add <name> --url <url> [--header "<Name>" | --header "<Name: value>" --not-secret] | add <name> --command "<command line>" | add --demo | sign-in <server> | sign-out <server>]');
  // the view: each row with the MCP screen's words (state, "N tools")
  const r = await mcpView(client(ctx));
  if (json(ctx, r)) return 0;
  const list = r.servers ?? [];
  if (!list.length) { io.out(`  ${words('mcp.none', 'cli')}\n`); return 0; }
  io.out(`${serverRows(ui, list)}${notesOf(ui, list)}`);
  const offline = list.filter((s) => isGatewayOffline(str(s.error)));
  if (offline.length) io.out(`\n${gatewayOffline(ui, `${offline.map((s) => s.name).join(', ')}'s tools`)}\n`);
  return 0;
}

const ADD_USAGE = 'Usage: aka mcp add <name> --url <url> [--header "<Name>" | --header "<Name: value>" --not-secret] | aka mcp add <name> --command "<command line>" | aka mcp add --demo';

/** + Add server › Add and connect, or Add the demo MCP: the server adds the entry to .mcp.json, then Reconnect. */
async function add(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const f = ctx.flags;
  const [, , name, ...extra] = ctx.words;
  const demo = !!f.demo;
  // the form: a name, and a URL (streamable-http) or a command (stdio); the demo takes neither
  if (extra.length || (demo ? name || f.url !== undefined || f.command !== undefined || f.header !== undefined : !name || (f.url === undefined) === (f.command === undefined) || (f.command !== undefined && f.header !== undefined)) || (f['not-secret'] && f.header === undefined)) throw ctx.usage(ADD_USAGE);
  const c = client(ctx);
  const view = await mcpView(c);
  if (refused(ctx, demo ? view.can?.addDemo : view.can?.addServer)) return 1;
  // the console offers Add the demo MCP only while the demo is not one of the servers
  if (demo && view.demo && !view.demo.offered) { io.err(`${ui.fail('The demo MCP is already one of your servers.')} ${ui.grey('(aka mcp)')}\n`); return 1; }
  let w;
  try { w = await addMcpServer(c, demo ? { demo: true } : f.url !== undefined ? { name: name!, kind: 'http', target: f.url, header: str(f.header), ...(f['not-secret'] ? { secret: false } : {}) } : { name: name!, kind: 'stdio', target: str(f.command) }); } catch (e) { return failed(ctx, e); }
  // …and connect (the console's next step)
  const r = await reconnectMcp(c);
  if (json(ctx, { ...w, servers: r.servers ?? [] })) return 0;
  const said = (list: McpServer[]) => io.out(`${serverRows(ui, list)}${notesOf(ui, list, f['not-secret'] ? undefined : w.name)}`);
  io.out(`  ${ui.ok(w.message)}\n${r.message ? `  ${ui.ok(r.message)}\n` : ''}`); said(r.servers ?? []);
  // it needs a key and does not say in which header: asked here, as the console does; its value comes next, on the gateway
  const k = (r.servers ?? []).find((s) => s.name === w.name)?.keyNeeded;
  if (!k || k.inFile || k.header || !k.can.allowed || !mayAskRequests(io)) return 0;
  const a = await io.ask(`\n  ${ui.needs(words('mcp.keyNeeded.header', 'cli'))} ${ui.grey(`[${MCP_KEY_HEADER}]`)} `);
  if (a === null) return 0;
  try { await addMcpServer(c, { name: w.name, kind: 'http', target: f.url!, header: a.trim() || MCP_KEY_HEADER }); said(((await reconnectMcp(c)).servers ?? []).filter((s) => s.name === w.name)); } catch (e) { return failed(ctx, e); }
  return 0;
}
/** Under the rows: what a server's key needs. One whose key is still in .mcp.json, one just added whose value comes next. */
function notesOf(ui: Ui, list: McpServer[], added?: string): string {
  return list.flatMap((s) => {
    const said = s.keyNote ?? (s.status !== 'ok' && !s.signIn && (!s.keyNeeded || (s.keyNeeded.inFile && s.name === added)) && (s.name === added || /--confirm-address/.test(str(s.error))) ? s.error : undefined);
    return said ? [`\n  ${ui.white(s.name)}  ${ui.amber(said)}\n`] : [];
  }).join('') + signInNotes(ui, list, added);
}

/** Step 3B: `aka skills add <name> --description <text>`, Settings › Skills › + New skill › Create skill. The form's two
 *  fields are needed (the console's Create skill waits for both); the server makes skills/<name>/SKILL.md with a starter
 *  body and keeps the refusals (the name's letters, an existing skill), shown in its words. */
async function addSkillCommand(ctx: Ctx): Promise<number> {
  const [, , name, ...extra] = ctx.words;
  const description = str(ctx.flags.description).trim();
  if (!name?.trim() || !description || extra.length) throw ctx.usage(`${usageOf('skills add')}\n  ${words('skills.add.hint', 'cli')}`);
  let r;
  try { r = await addSkill(client(ctx), { name, description }); } catch (e) { return failed(ctx, e); }
  if (json(ctx, r)) return 0;
  const { ui, io } = ctx;
  io.out(`  ${ui.ok(words('skills.created', 'cli', { path: r.path }))}\n\n${nextLine(ui, ['Open it', `aka files show ${r.path}`])}\n`);
  return 0;
}

// ---- Skills import ----------------------
// The server's one capability computes everything (sources, versions, files, licence, the check, the limits, import or
// Replace); these commands only call the SDK's skillSources, skillBrowse and skillImport and draw the answers. Every text is
// words.ts's skills-import section in the CLI's wording: the server's messages from the WordRef its answer carries (
// rows, findings, refusals, the Replace note, browse's counts and notices, the sources' headings and footer), never mapped
// from kinds, reasons or ids here; the CLI's own lines (labels, "what next") by key.

/** A skills-import word, in the CLI's wording. */
const sw = (key: string, vars?: Record<string, string | number>) => words(key as WordKey, 'cli', vars);
/** A message the server's answer carries (its WordRef), in the CLI's wording; `fallback` (the server's own text) when the
 *  answer has none. */
const said = (ref: WordRef | undefined, fallback = '') => wordOf(ref, 'cli', fallback);
/** A "what next" label for nextLine(), which adds the colon itself. */
const label = (key: string) => sw(key).replace(/:$/, '');

/** An imported row's tag, from the source the server lists beside it ("Imported · owner/repo @ a1b2c3d", "Official · @
 *  a1b2c3d"); '' for a row that was not imported. */
function sourceTag(source: unknown): string {
  const s = source as Partial<SkillSourceRow> | undefined;
  if (!s || typeof s !== 'object' || !s.short) return '';
  return s.source === 'official' ? sw('skillsImport.tag.official', { sha: s.short }) : sw('skillsImport.tag.imported', { repo: str(s.repo), sha: s.short });
}

/** The repository of a pasted link, for the browse hint (only shown; the server reads the link). */
const repoLink = (url: string) => url.replace(/\/(?:tree|blob)\/.*$/, '').replace(/\/+$/, '');

/** A refused browse or import, as every refused call is printed (failed()): the server's message (its `word`, in the CLI's
 *  wording), with the CLI's hint where the design gives one (a name clash: --name; no SKILL.md or no such skill: browse the
 *  repository). */
function refusal(ctx: Ctx, e: unknown, url: string): number {
  if (!(e instanceof ApiError) || e.status === 401) return failed(ctx, e);
  const b = (e.body && typeof e.body === 'object' ? e.body : {}) as Partial<SkillImportRefusal>;
  const hint = b.reason === 'name taken' ? sw('skillsImport.cmd.name')
    : b.reason === 'no SKILL.md' || b.reason === 'no skill' ? sw('skillsImport.cmd.browse').replace('<github link>', repoLink(url))
      : '';
  const text = said(b.word, e.message);
  ctx.io.err(`${ctx.ui.fail(text)}${hint ? ` ${ctx.ui.grey(`(${hint})`)}` : ''}\n`);
  return 1;
}

/** `aka skills sources`: Official (our own repository, skills and tools) first, then Vendors and Third party. With no
 *  official repository, the server's note under Official (its officialNoteWord: words.ts's "no official repository" line). */
async function sourcesCommand(ctx: Ctx): Promise<number> {
  if (ctx.words.length > 2) throw ctx.usage(usageOf('skills sources'));
  let r;
  try { r = await R.skillSources(client(ctx)); } catch (e) { return failed(ctx, e); }
  if (json(ctx, r)) return 0;
  const { ui, io } = ctx;
  const row = (s: SkillSourceInfo, rest: string): [string, string] => [s.name, rest];
  // each heading, a source's line under its repository and the footer: the server's messages
  const line = (s: SkillSourceInfo) => row(s, s.noteWord ? `${s.repo} · ${said(s.noteWord)}` : s.repo);
  const groups: Array<{ head: string; rows: Array<[string, string]>; note?: string }> = [
    r.official
      ? { head: said(r.officialWord), rows: [line(r.official)] }
      : { head: said(r.officialWord), rows: [], note: said(r.officialNoteWord, str(r.officialNote)) },
    ...r.thirdParty.map((g) => ({ head: said(g.word), rows: g.sources.map(line) })),
  ];
  const w = Math.max(0, ...groups.flatMap((g) => g.rows.map(([n]) => visibleWidth(n)))) + 3;
  let out = `  ${ui.white(sw('skillsImport.sources.title'))} ${ui.grey('·')} ${ui.white(String(r.count))}\n`;
  for (const g of groups) {
    out += `\n  ${ui.grey(g.head)}\n`;
    if (g.note) out += `  ${ui.grey(g.note)}\n`;
    for (const [n, rest] of g.rows) out += `  ${padEnd(n, w)}${ui.grey(rest)}\n`;
  }
  out += `\n${wrapWords(said(r.footerWord), ui.columns - 3).map((l) => `  ${ui.grey(l)}\n`).join('')}`;
  out += `\n${nextLine(ui, [label('skillsImport.next.browse'), sw('skillsImport.cmd.browse')], [label('skillsImport.next.import'), sw('skillsImport.cmd.import')])}\n`;
  io.out(out);
  return 0;
}

/** `aka skills browse <url>`: the skills found (Official: and its tools), each with what it is for, and the versions. */
async function browseCommand(ctx: Ctx): Promise<number> {
  const [, , url, ...extra] = ctx.words;
  if (!url || extra.length) throw ctx.usage(usageOf('skills browse'));
  let r;
  try { r = await R.skillBrowse(client(ctx), { url }); } catch (e) { return refusal(ctx, e, url); }
  // --search filters the skills found with the SDK's one search (skillSearch: name, title and description, case
  // ignored), the console's search box on the same answer; the count is the filtered one. --json gets the same filter.
  const search = typeof ctx.flags.search === 'string' ? ctx.flags.search.trim() : '';
  const skills = search ? skillSearch(r.skills, search) : r.skills ?? [];
  if (json(ctx, search ? { ...r, skills } : r)) return 0;
  const { ui, io } = ctx;
  const tools = r.tools ?? [];
  // "[white]6[/] [grey]skills[/]" ("1 skill"): the server's count, the number white, the words around it grey (the spaces
  // between left plain)
  const counted = (ref: WordRef | undefined) => {
    if (!ref) return '';
    const n = ref.vars?.n;
    if (n === undefined || typeof n === 'object') return ui.grey(said(ref));
    return said({ ...ref, vars: { ...ref.vars, n: '\u0000' } }).split('\u0000')
      .map((part) => part.replace(/^(\s*)(.*?)(\s*)$/, (_, a: string, t: string, b: string) => `${a}${ui.grey(t)}${b}`))
      .join(ui.white(String(n)));
  };
  // the count is the server's (its WordRef); with --search the filtered one, worded by the server's own rule through the SDK
  // (skillImportFoundWord: "1 skill", "6 skills"), as the console's search shows it
  const skillsCount = search ? skillImportFoundWord(skills.length, 'skill') : r.found?.skills;
  const counts = [r.skills ? counted(skillsCount) : '', r.tools ? counted(r.found?.tools) : ''].filter(Boolean);
  let out = `  ${ui.white(r.repo)} ${ui.grey('·')} ${counts.join(` ${ui.grey('·')} `)}\n`;
  const notice = said(r.noticeWord, str(r.notice));
  if (notice) out += `\n  ${ui.amber(notice)}\n`;
  const list = (items: SkillFound[], kind: SkillImportKind, more: number | undefined) => {
    if (!items.length && kind === 'skill' && search && r.skills?.length) return `\n  ${ui.grey(sw('skillsImport.search.none', { query: search }))}\n`;
    if (!items.length) { const none = said(kind === 'tool' ? r.found?.noneTools : r.found?.noneSkills); return none ? `\n  ${ui.grey(none)}\n` : ''; }
    const lines = table(ui, [{ head: sw(kind === 'tool' ? 'skillsImport.col.tool' : 'skillsImport.col.skill'), style: ui.white }, { head: sw('skillsImport.col.for') }],
      items.map((s) => [s.name, [oneLine(s.description), s.tooLarge ? ui.amber(sw('skillsImport.tooLargeBadge')) : ''].filter(Boolean).join(' · ')]));
    return `\n${lines.join('\n')}\n${more ? `  ${ui.grey(sw('skillsImport.item.more', { n: more }))}\n` : ''}`;
  };
  if (r.skills) out += list(skills, 'skill', r.moreSkills);
  if (r.tools) out += list(tools, 'tool', r.moreTools);
  // the versions: the default branch's latest commit, then the tags
  const latestLabel = sw('skillsImport.version.latest');
  const tagsLabel = sw('skillsImport.version.tags');
  const lw = Math.max(latestLabel.length, r.versions.tags.length ? tagsLabel.length : 0);
  out += `\n  ${ui.grey(sw('skillsImport.versions'))}\n  ${ui.grey(latestLabel.padEnd(lw))}  ${r.versions.latest.text}\n`;
  r.versions.tags.forEach((t, i) => { out += `  ${i ? ' '.repeat(lw) : ui.grey(tagsLabel.padEnd(lw))}  ${t.text}\n`; });
  // what next: import one (the link to a folder, at the latest), and how to pick a tag or commit. The folder is where the
  // skills found really are: their parent folder, the one most of them share when they sit in several
  // (anthropics/skills: .../tree/main/skills/<skill>).
  const at = r.versions.latest.ref ?? r.versions.latest.short;
  const oneOf = (items: SkillFound[], placeholder: string) => {
    const parents = new Map<string, number>();
    for (const s of items) { const p = s.path.replace(/\/+$/, '').split('/').slice(0, -1).join('/'); parents.set(p, (parents.get(p) ?? 0) + 1); }
    const parent = [...parents].reduce<[string, number]>((best, cur) => (cur[1] > best[1] ? cur : best), ['', 0])[0];
    return `${r.url}/tree/${at}/${parent ? `${parent}/` : ''}${placeholder}`;
  };
  const next: string[] = [];
  if (skills.length) next.push(nextLine(ui, [label('skillsImport.next.importOne'), sw('skillsImport.cmd.importOne', { url: oneOf(skills, sw('skillsImport.cmd.pickSkill')) })]));
  // an Official tool is imported with `aka tools import` (the same server call, kind tool)
  if (tools.length) next.push(nextLine(ui, [label('skillsImport.next.importOne'), sw('skillsImport.cmd.importTool', { url: oneOf(tools, sw('skillsImport.cmd.pickTool')) })]));
  if (next.length) next.push(`  ${ui.grey(sw('skillsImport.next.version'))} ${ui.blue(sw('skillsImport.cmd.version'))} ${ui.grey(sw('skillsImport.next.versionDefault'))}`);
  if (next.length) out += `\n${next.join('\n')}\n`;
  io.out(out);
  return 0;
}

/** A row of the security check: "✓ <label>: none found", or "┃ Look closely: 3 scripts" with each finding as a file (and
 *  line) under it, the findings' texts in one column across the check (`w`). The row's title and each finding's text are the
 *  server's messages (`word`), in the CLI's wording; a script is its file. */
const findingAt = (i: SkillCheckItem) => (i.line ? `${i.file}:${i.line}` : i.file);
function checkRow(ui: Ui, row: SkillCheckRow, w: number): string {
  const title = said(row.word, row.title);
  if (!row.look) return `    ${ui.ok(title)}\n`;
  return `    ${ui.needs(title)}\n${row.items.map((it) => `        ${row.id === 'scripts' ? it.file : `${findingAt(it).padEnd(w)}  ${said(it.word, it.text)}`}\n`).join('')}${row.more ? `        ${ui.grey(sw('skillsImport.item.more', { n: row.more }))}\n` : ''}`;
}

/** The check, shown before anything is written: the version (and what it replaces), the files, the licence (third party: the
 *  notice), the security check. Its head is the console's button, the server's `buttonWord` ("Import pdf", or "Replace pdf
 *  (a1b2c3d → e4f5g6h)"); a Replace also shows the console's note (`replaces.word`) under the fields. */
function checkLines(ui: Ui, v: SkillImportView): string {
  const where = [v.repo, v.path].filter(Boolean).join(' · ');
  let out = `  ${ui.white(said(v.buttonWord, v.button))} ${ui.grey(`· ${where}`)}\n  ${ui.grey(sw('skillsImport.checkedBefore'))}\n\n`;
  const labels = { version: sw('skillsImport.version'), replaces: sw('skillsImport.replaces'), files: sw('skillsImport.files'), licence: sw('skillsImport.licence') };
  const w = Math.max(...Object.values(labels).map((l) => l.length));
  const field = (l: string, value: string) => `  ${ui.grey(l.padEnd(w))}  ${value}\n`;
  out += field(labels.version, `${v.version.text}${v.version.latest ? ` ${ui.grey(`· ${sw('skillsImport.version.latestMark')}`)}` : ''}`);
  if (v.replaces) out += field(labels.replaces, ui.amber(sw('skillsImport.version.at', { ref: v.replaces.name, sha: v.replaces.from })));
  out += field(labels.files, v.files.text);
  out += field(labels.licence, v.licence.official ? sw('skillsImport.licence.official') : v.licence.found && v.licence.file ? v.licence.file : sw('skillsImport.licence.none'));
  // the same source again: the console's Replace note
  if (v.replaces) {
    const note = said(v.replaces.word, v.replaces.text);
    if (note) out += `\n${wrapWords(note, ui.columns - 3).map((l) => `  ${ui.amber(l)}\n`).join('')}`;
  }
  // Third party only: the licence is the person's to check; Official is our own licence, no notice
  if (!v.official) {
    const [first, ...rest] = sw('skillsImport.licence.notice').split(/(?<=\.) /);
    const lines = [v.licence.found && v.licence.file ? `${sw('skillsImport.licence.found', { file: v.licence.file })} ${first}` : first, rest.join(' ')].filter(Boolean);
    out += `\n${lines.map((l) => `  ${ui.amber(l)}\n`).join('')}`;
  }
  const fw = Math.max(0, ...v.check.rows.filter((r) => r.id !== 'scripts').flatMap((r) => r.items.map((i) => findingAt(i).length)));
  out += `\n  ${ui.white(sw('skillsImport.check.title'))}\n${v.check.rows.map((r) => checkRow(ui, r, fw)).join('')}\n`;
  return out;
}

/** `aka skills import <url>` / `aka tools import <url>`: the server's check (a dry run, nothing written) printed first; then
 *  the import. A third-party skill needs --accept-responsibility (--yes never counts: it is not the person's acceptance);
 *  without it the command stops after the check. An Official skill or tool needs no flag. */
async function importCommand(ctx: Ctx, kind: SkillImportKind): Promise<number> {
  const [, , url, ...extra] = ctx.words;
  const f = ctx.flags;
  const usage = usageOf(kind === 'tool' ? 'tools import' : 'skills import');
  if (!url || extra.length || f.version === true) throw ctx.usage(usage);
  if (kind === 'tool' ? f.skill !== undefined || f['accept-responsibility'] : f.tool !== undefined) throw ctx.usage(usage);
  const pick = kind === 'tool' ? f.tool : f.skill;
  const version = typeof f.version === 'string' && f.version.trim() ? f.version.trim() : undefined;
  const req: SkillImportRequest = { url, ...(pick ? { skill: pick } : {}), ...(version ? { version } : {}), ...(f.name ? { name: f.name } : {}), ...(kind === 'tool' ? { kind } : {}) };
  const c = client(ctx);
  let view: SkillImportView;
  try { view = (await R.skillImport(c, { ...req, dryRun: true })) as SkillImportView; } catch (e) { return refusal(ctx, e, url); }
  const { ui, io } = ctx;
  if (!f.json) io.out(checkLines(ui, view));
  if (view.accept.needed && f['accept-responsibility'] !== true) {
    json(ctx, view);
    io.err(`${ui.fail(sw('skillsImport.notAccepted'))} ${ui.grey(`(${sw('skillsImport.cmd.rerun', { sha: view.version.short })})`)}\n`);
    return 1;
  }
  // the import, of the commit that was checked when no version was named (the branch may move in between)
  let done: SkillImportDone;
  try { done = (await R.skillImport(c, { ...req, ...(version ? {} : { version: view.version.sha }), ...(view.accept.needed ? { acceptResponsibility: true } : {}) })) as SkillImportDone; } catch (e) { return refusal(ctx, e, url); }
  if (json(ctx, done)) return 0;
  const text = done.replaced
    ? sw('skillsImport.replaced', { name: done.name, from: done.replaced.from, to: done.replaced.to, dir: done.dir, repo: done.repo })
    : sw('skillsImport.imported', { name: done.name, dir: done.dir, repo: done.repo, sha: done.source.short });
  io.out(`  ${ui.ok(text)}\n\n${nextLine(ui, [label('skillsImport.next.open'), sw('skillsImport.cmd.open', { path: `${done.dir}${kind === 'tool' ? 'TOOL.md' : 'SKILL.md'}` })])}\n`);
  return 0;
}
