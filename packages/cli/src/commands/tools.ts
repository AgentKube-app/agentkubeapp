// `aka tools`, `aka tools test <tool>`, `aka skills`, `aka mcp`, `aka mcp reconnect` (§15).
import { mcpServers, reconnectMcp, skillList, testTool, toolList, type McpServer } from '@agentkubeapp/core';
import { SYM, type Ui } from '../ui/index.js';
import { client, json, oneLine, plural, rows, seconds, str, type Ctx } from './context.js';
import { gatewayOffline, isGatewayOffline } from './messages.js';

const usedBy = (v: string[] | undefined) => (v?.length ? `used by ${v.join(', ')}` : 'not used yet');

export async function tools(ctx: Ctx): Promise<number> {
  if (ctx.words[1] === 'test') return await test(ctx);
  if (ctx.words.length > 1) throw ctx.usage('Usage: aka tools [test <tool> [--args \'{"name":"value"}\']]');
  const r = await toolList(client(ctx));
  if (json(ctx, r)) return 0;
  const { ui, io } = ctx;
  const list = r.tools ?? [];
  if (!list.length) { io.out('  No tools yet.\n'); return 0; }
  io.out(rows(ui, list.map((t): [string, string] => {
    const needs = t.tool?.needs?.length ? `needs ${t.tool.needs.join(', ')}` : '';
    return [t.name, ui.grey([str(t.tool?.kind) || 'unknown', needs, usedBy(t.usedBy)].filter(Boolean).join(' · '))];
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
  const r = await testTool(client(ctx), name, args);
  if (json(ctx, r)) return r.ok ? 0 : 1;
  const { ui, io } = ctx;
  if (!r.ok && isGatewayOffline(str(r.error))) { io.err(`${gatewayOffline(ui, name)}\n`); return 1; }
  const head = `  ${ui.blue(SYM.tool)} ${name} ${SYM.working}`;
  if (!r.ok) { io.out(`${head} ${ui.red(`${SYM.fail} failed`)} ${ui.grey(oneLine(r.error, 100))}\n`); return 1; }
  const result = r.result === undefined ? '' : typeof r.result === 'string' ? r.result : JSON.stringify(r.result);
  io.out(`${head} ${ui.green(`${SYM.ok} ${seconds(r.ms)}`)}${result ? ` ${ui.grey(`${SYM.result} ${oneLine(result, 90)}`)}` : ''}\n`);
  return 0;
}

export async function skills(ctx: Ctx): Promise<number> {
  if (ctx.words.length > 1) throw ctx.usage('Usage: aka skills');
  const r = await skillList(client(ctx));
  const list = r.skills ?? [];
  if (json(ctx, { skills: list.map(({ body: _body, ...s }) => s) })) return 0;
  const { ui, io } = ctx;
  if (!list.length) { io.out('  No skills yet.\n'); return 0; }
  io.out(rows(ui, list.map((s): [string, string] => [s.name, ui.grey(s.usedBy?.length ? `used by ${plural(s.usedBy.length, 'agent')}` : 'not used yet')])));
  return 0;
}

function serverRows(ui: Ui, list: McpServer[]): string {
  return rows(ui, list.map((s): [string, string] => {
    const n = s.tools?.length ?? 0;
    const state = s.status === 'ok' ? ui.green('● connected') : isGatewayOffline(str(s.error)) ? ui.red('● offline') : ui.red('● error');
    const tail = s.status === 'ok' ? ui.grey(`· ${plural(n, 'action')}`) : ui.grey(`· ${oneLine(s.error, 60)}`);
    return [s.name, `${ui.grey(`${str(s.target)} ·`)} ${state} ${tail}`];
  }));
}

export async function mcp(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const sub = ctx.words[1];
  if (sub === 'reconnect') {
    // The API reconnects every server; a name, when given, picks the one to report.
    const only = ctx.words[2];
    if (ctx.words.length > 3) throw ctx.usage('Usage: aka mcp reconnect [server]');
    const r = await reconnectMcp(client(ctx));
    const list = (r.servers ?? []).filter((s) => !only || s.name === only);
    if (only && !list.length) throw ctx.usage(`No MCP server called "${only}". ${ui.grey('(aka mcp)')}`);
    if (json(ctx, { servers: list })) return 0;
    io.out(`  ${ui.ok(`Reconnected ${only ? only : plural((r.servers ?? []).length, 'server')}`)}\n${serverRows(ui, list)}`);
    return 0;
  }
  if (sub) throw ctx.usage('Usage: aka mcp [reconnect [server]]');
  const r = await mcpServers(client(ctx));
  if (json(ctx, r)) return 0;
  const list = r.servers ?? [];
  if (!list.length) { io.out('  No MCP servers yet.\n'); return 0; }
  io.out(serverRows(ui, list));
  const offline = list.filter((s) => isGatewayOffline(str(s.error)));
  if (offline.length) io.out(`\n${gatewayOffline(ui, `${offline.map((s) => s.name).join(', ')}'s tools`)}\n`);
  return 0;
}
