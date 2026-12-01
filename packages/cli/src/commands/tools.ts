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
// Who may write is the server's: the `?view=1` answers say it per control with the console's faded title, and a person who
// may not is refused with it before anything is sent.
import { ApiError, addMcpServer, mcpView, reconnectMcp, saveTool, skillsView, testTool, toolsView, type McpServer, type ToolForm, type ToolsAllowed } from '@agentkubeapp/core';
import { SYM, type Ui } from '../ui/index.js';
import { client, json, oneLine, plural, rows, seconds, str, when, type Ctx } from './context.js';
import { gatewayOffline, isGatewayOffline } from './messages.js';

const usedBy = (v: string[] | undefined) => (v?.length ? `used by ${v.join(', ')}` : 'not used yet');
/** The console's project label: "in <project>" for a project's item (the organization's carry none). */
const inProject = (p: unknown) => (typeof p === 'string' && p ? `in ${p}` : '');

/** A refused or failed write, as the console's note shows it (the server's text, then the 422's diagnostics); a signed-out
 *  answer goes to the usual handler. */
function failed(ctx: Ctx, e: unknown): number {
  if (!(e instanceof ApiError) || e.status === 401) throw e;
  ctx.io.err(`${ctx.ui.fail(e.message)}\n`);
  for (const d of ((e.body as { diagnostics?: Array<{ message?: string }> } | undefined)?.diagnostics ?? [])) ctx.io.err(`  ${ctx.ui.needs(str(d.message))}\n`);
  return 1;
}
/** Who may not use a control: the console's faded title, nothing sent. */
function refused(ctx: Ctx, may: ToolsAllowed | undefined): boolean {
  if (!may || may.allowed) return false;
  ctx.io.err(`${ctx.ui.fail(may.title)}\n`);
  return true;
}

export async function tools(ctx: Ctx): Promise<number> {
  if (ctx.words[1] === 'test') return await test(ctx);
  if (ctx.words[1] === 'save') return await save(ctx);
  if (ctx.words.length > 1) throw ctx.usage('Usage: aka tools [test <tool> [--args \'{"name":"value"}\'] | save <name> --description <text> …]');
  const r = await toolsView(client(ctx));
  if (json(ctx, r)) return 0;
  const { ui, io } = ctx;
  const list = r.tools ?? [];
  if (!list.length) { io.out('  No tools yet.\n'); return 0; }
  io.out(rows(ui, list.map((t): [string, string] => {
    const needs = t.tool?.needs?.length ? `needs ${t.tool.needs.join(', ')}` : '';
    return [t.name, ui.grey([str(t.tool?.kind) || 'unknown', needs, usedBy(t.usedBy), inProject(t.inProject), oneLine(t.tool?.description, 80)].filter(Boolean).join(' · '))];
  })));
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
  if (!r.ok) { io.out(`${head} ${ui.red(`${SYM.fail} failed`)} ${ui.grey(oneLine(r.error, 100))}\n`); return 1; }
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
  if (ctx.words.length > 1) throw ctx.usage('Usage: aka skills');
  const r = await skillsView(client(ctx));
  const list = r.skills ?? [];
  if (json(ctx, { skills: list.map(({ body: _body, ...s }) => s) })) return 0;
  const { ui, io } = ctx;
  if (!list.length) { io.out('  No skills yet. + New skill opens the Build chat; the builder writes the SKILL.md.\n'); return 0; }
  // the console's columns: Skill (and its project), What it is for (or the file's error), Used by, Changed
  io.out(rows(ui, list.map((s): [string, string] => {
    const bad = (s.diagnostics ?? []).find((d) => d.level === 'error');
    const what = bad ? ui.amber(str(bad.message)) : ui.grey(s.description || 'No description in SKILL.md');
    const tail = [s.usedBy?.length ? `used by ${s.usedBy.join(', ')}` : 'unused', s.changed ? `changed ${when(s.changed)}` : '', inProject(s.inProject)].filter(Boolean).join(' · ');
    return [s.name, `${what} ${ui.grey(`· ${tail}`)}`];
  })));
  return 0;
}

/** A server row in the MCP screen's words, which the server sends (`state`, `count`): "● connected · 5 tools", or
 *  "● needs attention · 0 tools · <why>". */
function serverRows(ui: Ui, list: McpServer[]): string {
  return rows(ui, list.map((s): [string, string] => {
    const ok = s.status === 'ok';
    const state = (ok ? ui.green : ui.red)(`● ${str(s.state ?? s.status)}`);
    const tail = ui.grey([s.count ? `· ${s.count}` : '', !ok && s.error ? `· ${oneLine(s.error, 60)}` : ''].filter(Boolean).join(' '));
    return [s.name, `${ui.grey(`${str(s.target)} ·`)} ${state}${tail ? ` ${tail}` : ''}`];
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
    io.out(`${r.message ? `  ${ui.ok(r.message)}\n` : ''}${serverRows(ui, list)}`);
    return 0;
  }
  if (sub === 'add') return await add(ctx);
  if (sub) throw ctx.usage('Usage: aka mcp [reconnect [server] | add <name> --url <url> [--header "<Name: value>"] | add <name> --command "<command line>" | add --demo]');
  // the view: each row with the MCP screen's words (state, "N tools")
  const r = await mcpView(client(ctx));
  if (json(ctx, r)) return 0;
  const list = r.servers ?? [];
  if (!list.length) { io.out('  No MCP servers yet.\n'); return 0; }
  io.out(serverRows(ui, list));
  const offline = list.filter((s) => isGatewayOffline(str(s.error)));
  if (offline.length) io.out(`\n${gatewayOffline(ui, `${offline.map((s) => s.name).join(', ')}'s tools`)}\n`);
  return 0;
}

const ADD_USAGE = 'Usage: aka mcp add <name> --url <url> [--header "<Name: value>"] | aka mcp add <name> --command "<command line>" | aka mcp add --demo';

/** + Add server › Add and connect, or Add the demo MCP: the server adds the entry to .mcp.json, then Reconnect. */
async function add(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const f = ctx.flags;
  const [, , name, ...extra] = ctx.words;
  const demo = !!f.demo;
  // the form: a name, and a URL (streamable-http) or a command (stdio); the demo takes neither
  if (extra.length || (demo ? name || f.url !== undefined || f.command !== undefined || f.header !== undefined : !name || (f.url === undefined) === (f.command === undefined) || (f.command !== undefined && f.header !== undefined))) throw ctx.usage(ADD_USAGE);
  const c = client(ctx);
  const view = await mcpView(c);
  if (refused(ctx, demo ? view.can?.addDemo : view.can?.addServer)) return 1;
  // the console offers Add the demo MCP only while the demo is not one of the servers
  if (demo && view.demo && !view.demo.offered) { io.err(`${ui.fail('The demo MCP is already one of your servers.')} ${ui.grey('(aka mcp)')}\n`); return 1; }
  let w;
  try { w = await addMcpServer(c, demo ? { demo: true } : f.url !== undefined ? { name: name!, kind: 'http', target: f.url, header: str(f.header) } : { name: name!, kind: 'stdio', target: str(f.command) }); } catch (e) { return failed(ctx, e); }
  // …and connect (the console's next step)
  const r = await reconnectMcp(c);
  if (json(ctx, { ...w, servers: r.servers ?? [] })) return 0;
  io.out(`  ${ui.ok(w.message)}\n${r.message ? `  ${ui.ok(r.message)}\n` : ''}${serverRows(ui, r.servers ?? [])}`);
  return 0;
}
