// 🆕 `aka monitor [<agent>] [--json]` (capability 26): the console's Monitor, from the server's one answer (GET
// /api/stats/summary): the header line (all model calls, saved by caching, cache hit), the token split, the five tiles,
// conversations per day, model cost by activity and by source, the per-agent table (the builder its own row) and the
// environments table. With an agent: that agent's row of the per-agent table. Step 2 (S2-86): every figure is over one
// window, `--window 7d|30d|90d|all` (30d by default), the console's Date filter. Costs are estimates from your own model
// keys, not a bill.
// The By model table (the project's), the organization's view for its Owner or Admin (cost by project, the org-wide
// By model ranked by calls with the most-used line): `--by-model`, `--org`, `--org --by-project` (or `--by-project`),
// `--org --by-model`.
import { ApiError, gatewayPackages, installedAlertTextFor,COST_ESTIMATE_NOTE, MONITOR_ORG_TITLE, MONITOR_WINDOW_ERROR, monitorCostsNote, monitorOrganization, monitorSummary, monitorTitle, monitorWindowLabel, parseMonitorWindow, DEFAULT_MONITOR_WINDOW, words, type MonitorModelRowInfo, type MonitorOrgInfo, type MonitorSummaryInfo } from '@agentkubeapp/core';
import { ago, client, json, nearest, type Ctx } from './context.js';
import { allUnpriced, environmentStats, money, monitorStats, NO_PRICE, type EnvironmentStatsInfo } from '@agentkubeapp/core';
import { usageOf } from '../commands.js';

type Paint = (s: string) => string;

const USAGE = 'Usage: aka monitor [<agent>] [--window 7d|30d|90d|all] [--json] | aka monitor --by-model | aka monitor --org [--by-project | --by-model] [--json]';

export async function monitor(ctx: Ctx): Promise<number> {
  if (ctx.words.length > 2) throw ctx.usage(USAGE);
  const rawWin = ctx.flags.window;
  const win = rawWin === undefined ? DEFAULT_MONITOR_WINDOW : parseMonitorWindow(rawWin);
  if (!win) throw ctx.usage(`${MONITOR_WINDOW_ERROR}. ${USAGE}`);
  const wl = monitorWindowLabel(win);
  const agent = ctx.words[1];
  const org = !!ctx.flags.org, byProject = !!ctx.flags['by-project'], byModel = !!ctx.flags['by-model'];
  // an agent's row is the project's; the organization's view and the tables are not per agent
  if (agent && (org || byProject || byModel)) throw ctx.usage(USAGE);
  // step 3A: per environment (all time, as Go live reads it) and the counted conversations per agent: their own views
  if (ctx.flags['by-environment'] || ctx.flags.stats) return await monitorMore(ctx, agent);
  const { ui, io } = ctx;
  const id: Paint = (x) => x;
  const white: Paint = (x) => ui.white(x);
  const grey: Paint = (x) => ui.grey(x);
  /** Columns padded on the plain text, then painted; `right`: the columns aligned right (numbers, money). */
  const table = (body: string[][], paint: Paint[], right: number[] = []) => {
    const w = (body[0] ?? []).map((_, i) => Math.max(...body.map((r) => [...(r[i] ?? '')].length)));
    // the last column is not padded on the right (no trailing spaces)
    return body.map((r) => `  ${r.map((x, i) => (paint[i] ?? id)(right.includes(i) ? x.padStart(w[i]) : i === r.length - 1 ? x : x.padEnd(w[i]))).join('   ').trimEnd()}\n`).join('');
  };
  const agentTable = (rows: MonitorSummaryInfo['agents']) => {
    const head = (['agent', 'conversations', 'calls', 'cache', 'cost', 'saved', 'perConversation'] as const).map((c) => words(`monitor.col.${c}`, 'cli'));
    const lines = table([head, ...rows.map((a) => [a.label, a.conversations, a.calls, a.cache, a.cost, a.saved, a.perConversation])], [], [1, 2, 3, 4, 5, 6]).split('\n');
    return `${ui.grey(lines[0])}\n${lines.slice(1).join('\n')}`;
  };
  /** Calls by provider and model (most calls first); the organization's with each model's share of calls. */
  const modelTable = (rows: MonitorModelRowInfo[], share = false) => {
    const head = ['Model', 'Calls', ...(share ? ['Share'] : []), 'New in', 'Cache read', 'Cache write', 'Out', 'Cache', 'Cost', 'Saved'];
    const body = rows.map((m) => [`${m.provider}/${m.model}`, m.calls, ...(share ? [m.share ?? '—'] : []), m.input, m.cacheRead, m.cacheWrite, m.output, m.cache, m.cost, m.saved]);
    const lines = table([head, ...body], [], head.map((_, i) => i).slice(1)).split('\n');
    return `${ui.grey(lines[0])}\n${lines.slice(1).join('\n')}`;
  };
  const projectTable = (rows: MonitorOrgInfo['projects']) => {
    const lines = table([['Project', 'Calls', 'Cache', 'Cost', 'Saved'], ...rows.map((p) => [p.project, p.calls, p.cache, p.cost, p.saved])], [], [1, 2, 3, 4]).split('\n');
    return `${ui.grey(lines[0])}\n${lines.slice(1).join('\n')}`;
  };
  const orgOut = (o: MonitorOrgInfo, parts: { projects: boolean; models: boolean }) => {
    if (parts.projects) {
      io.out(`  ${ui.white(MONITOR_ORG_TITLE)}  ${ui.grey(`whole organization · ${wl}`)}\n`);
      io.out(o.projects.length ? projectTable(o.projects) : `  ${ui.grey('No model calls yet.')}\n`);
    }
    if (parts.models) {
      io.out(`${parts.projects ? '\n' : ''}  ${ui.white(words('monitor.byModel', 'cli'))}  ${ui.grey(`whole organization · ${wl}`)}\n`);
      if (o.mostUsed) io.out(`  ${o.mostUsed}\n`);
      io.out(o.models.length ? modelTable(o.models, true) : `  ${ui.grey('No model calls yet.')}\n`);
    }
  };
  // the organization's view (the organization's Owner or Admin; the server refuses anyone else with its words)
  if (org || byProject) {
    // a refusal is printed as the server words it (the console's words), not as "Error 403"
    const o = await monitorOrganization(client(ctx), win).catch((e: unknown) => { throw e instanceof ApiError && e.status === 403 ? new Error(e.message) : e; });
    if (json(ctx, o)) return 0;
    io.out(`${ui.white('Monitor')} ${ui.grey('· organization')}\n\n`);
    orgOut(o, { projects: !(org && byModel), models: org && (byModel || !byProject) });
    io.out(`\n  ${ui.grey(COST_ESTIMATE_NOTE)}\n`);
    return 0;
  }
  const s = await monitorSummary(client(ctx), win);
  if (byModel) {
    if (json(ctx, { models: s.models, byModel: s.byModel, window: s.window })) return 0;
    io.out(`${ui.white('Monitor')} ${ui.grey(`· by model · ${wl}`)}\n\n`);
    io.out(s.models?.length ? modelTable(s.models) : `  ${ui.grey('No model calls yet.')}\n`);
    io.out(`\n  ${ui.grey(COST_ESTIMATE_NOTE)}\n`);
    return 0;
  }
  if (agent) {
    const row = s.agents.find((a) => a.agent === agent || a.label === agent);
    if (!row) {
      const near = nearest(agent, s.agents.map((a) => a.agent));
      throw new Error(`No model calls of "${agent}" on Monitor (${wl}).${near ? ` Did you mean ${ui.white(near)}?` : ''}  ${ui.grey('(aka monitor)')}`);
    }
    if (json(ctx, { agent: row, usage: s.byAgent.find((a) => a.agent === row.agent) ?? null, window: s.window })) return 0;
    io.out(`${ui.white('Monitor')} ${ui.grey(`· ${row.label} · ${wl}`)}\n\n`);
    io.out(agentTable([row]));
    io.out(`\n  ${ui.grey(COST_ESTIMATE_NOTE)}\n`);
    return 0;
  }
  if (json(ctx, s)) return 0;
  io.out(`${ui.white('Monitor')} ${ui.grey(`· ${monitorTitle(win)}`)}\n\n`);
  // 2-3a: a new advisory in something installed on the gateway, as the console's Monitor shows it
  const installed = await gatewayPackages(ctx.sdk()).catch(() => null);
  const alert = installed ? installedAlertTextFor(installed.rows) || installed.alert : undefined;
  if (alert) io.out(`  ${ui.red(alert)}\n\n`);
  if (s.caching) {
    io.out(`  ${s.caching.line}\n`);
    io.out(`  ${s.caching.tokens.map((t) => `${ui.grey(t.l)} ${t.v}`).join('  ·  ')}\n`);
    io.out(`  ${ui.grey(`Saved: ${s.caching.note}.`)}\n\n`);
  }
  io.out(table(s.view.tiles.map((t) => [t.l, t.v, t.d]), [id, white, grey], [1]));
  io.out(`\n  ${ui.white(words('monitor.conversationsPerDay', 'cli'))}  ${ui.grey(s.view.range)}\n`);
  io.out(`  ${s.days.map((d) => `${ui.grey(d.day.slice(5))} ${d.n}`).join('  ')}\n`);
  io.out(`\n  ${ui.white(words('monitor.costByActivity', 'cli'))}  ${s.view.activityTotal}\n`);
  io.out(table(s.view.activity.map((a) => [a.l, a.sub, a.cost]), [id, grey, id], [2]));
  io.out(`\n  ${ui.white(words('monitor.costBySource', 'cli'))}\n`);
  io.out(table(s.view.bySource.map((b) => [b.l, b.n, b.cost]), [id, grey, id], [1, 2]));
  io.out(`  ${ui.grey(words('monitor.testRunsAdd', 'cli', { cost: s.view.testCost }))}\n`);
  if (s.agents.length) {
    io.out(`\n  ${ui.white(words('monitor.perAgent', 'cli'))}  ${ui.grey(wl)}\n`);
    io.out(agentTable(s.agents));
  }
  // (an older server answers no models and no organization view)
  if (s.models?.length) {
    io.out(`\n  ${ui.white(words('monitor.byModel', 'cli'))}  ${ui.grey(wl)}\n`);
    io.out(modelTable(s.models));
  }
  if (s.org) { io.out('\n'); orgOut(s.org, { projects: true, models: true }); }
  io.out(`\n  ${ui.white(words('monitor.environments', 'cli'))}\n`);
  if (s.environments.rows.length) {
    const head = ['Env', 'Where', 'Version', 'Conversations', 'Calls', 'Cost'];
    const lines = table([head, ...s.environments.rows.map((e) => [e.name, e.where, e.version, e.conversations, e.calls, e.cost])], [], [3, 4, 5]).split('\n');
    io.out(`${ui.grey(lines[0])}\n${lines.slice(1).join('\n')}`);
  }
  if (s.environments.note) io.out(`  ${ui.grey(s.environments.note)}\n`);
  io.out(`\n  ${ui.grey(monitorCostsNote(win))}\n  ${ui.grey(COST_ESTIMATE_NOTE)}\n`);
  return 0;
}

/** Step 3A: `aka monitor [<agent>] --by-environment` (GET /api/stats/environments[?agent=]: conversations, model calls and
 *  estimated cost per environment, all time, as Go live reads them) and `aka monitor --stats` (GET /api/stats: the counted
 *  conversations per agent: how many, the last one, by source). Neither takes a window or the organization's view. */
async function monitorMore(ctx: Ctx, agent: string | undefined): Promise<number> {
  const env = !!ctx.flags['by-environment'], st = !!ctx.flags.stats;
  const others = ctx.flags.window !== undefined || ctx.flags.org || ctx.flags['by-project'] || ctx.flags['by-model'];
  if (env && st) throw ctx.usage(usageOf('monitor environments', 'monitor stats'));
  if (others || (st && agent)) throw ctx.usage(usageOf(env ? 'monitor environments' : 'monitor stats'));
  const { ui, io } = ctx;
  const head = (cols: string[], body: string[][], right: number[]) => {
    const all = [cols, ...body];
    const w = cols.map((_, i) => Math.max(...all.map((r) => [...(r[i] ?? '')].length)));
    const line = (r: string[]) => `  ${r.map((x, i) => (right.includes(i) ? x.padStart(w[i]) : i === r.length - 1 ? x : x.padEnd(w[i]))).join('   ').trimEnd()}`;
    return `${ui.grey(line(cols))}\n${body.map(line).join('\n')}\n`;
  };
  if (env) {
    const s = await environmentStats(client(ctx), agent ? { agent } : {});
    if (json(ctx, s)) return 0;
    io.out(`${ui.white('Monitor')} ${ui.grey(`· ${words('monitor.environments', 'cli')}${agent ? ` · ${agent}` : ''} · ${words('monitor.byEnv.current', 'cli', { name: s.current })}`)}\n\n`);
    if (!s.environments.length) { io.out(`  ${ui.grey(words('monitor.none', 'cli'))}\n`); return 0; }
    // as Monitor's environments table words a cost: "no price" when no call had one, else dollars to the cent
    const cost = (e: EnvironmentStatsInfo) => (allUnpriced({ calls: e.calls, unpriced: e.unpriced ?? 0 }) ? NO_PRICE : money(e.cost ?? 0));
    // the Env head is Deploy's own (its shared text: Monitor's heads are not the CLI's upper-case table heads)
    const cols = [words('env.col.env', 'console'), ...(['conversations', 'calls', 'cost', 'lastActivity'] as const).map((k) => words(`monitor.col.${k}`, 'cli'))];
    io.out(head(cols, s.environments.map((e) => [e.environment ?? words('monitor.byEnv.unrecorded', 'cli'), String(e.conversations), String(e.calls), cost(e), e.lastActivity ? ago(e.lastActivity) : '—']), [1, 2, 3]));
    io.out(`\n  ${ui.grey(COST_ESTIMATE_NOTE)}\n`);
    return 0;
  }
  const s = await monitorStats(client(ctx));
  if (json(ctx, s)) return 0;
  io.out(`${ui.white('Monitor')} ${ui.grey(`· ${words('monitor.stats.title', 'cli')}`)}\n\n`);
  const names = Object.keys(s.agents ?? {}).sort();
  if (!names.length) { io.out(`  ${ui.grey(words('monitor.none', 'cli'))}\n`); return 0; }
  const cols = (['agent', 'conversations', 'lastConversation', 'sources'] as const).map((k) => words(`monitor.col.${k}`, 'cli'));
  io.out(head(cols, names.map((n) => {
    const a = s.agents[n];
    const src = Object.entries(a.sources ?? {}).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(' · ');
    return [n, String(a.sessions ?? 0), a.lastSessionAt ? ago(a.lastSessionAt) : '—', src || '—'];
  }), [1]));
  return 0;
}
