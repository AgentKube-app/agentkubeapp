// Capability 26, Monitor: the page's numbers, one copy for the server (which works them out in one call, GET
// /api/stats/summary), the console (which draws the server's answer) and the CLI (`aka monitor`). Moved unchanged from the
// console (apps/harness work2/lib.ts `monitorView`, `perDay`, `rangeLabel`, `money`); the windows are today's (all-time
// counts, 30-day costs, the newest 60 conversations costed): making them one window is step 2.
import { testsStatus, type TestRunCounts } from './tests.js';
import { envRows, type DefinedEnvironments, type DeployTargetInfo } from './environments.js';

/** Monitor costs at most this many conversations (one usage report each), newest first, within 30 days. */
export const COST_LIMIT = 60;
export const DAY_MS = 86_400_000;
/** Monitor's window for costs and the per-environment table (the page's "Date · last 30 days"). */
export const MONITOR_DAYS = 30;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Conversations per day over the last `days` days (oldest first), from the conversations' start times. */
export function perDay(created: string[], now = Date.now(), days = 14): { day: string; n: number }[] {
  const out: { day: string; n: number }[] = [];
  for (let i = days - 1; i >= 0; i--) out.push({ day: dayKey(now - i * DAY_MS), n: 0 });
  const idx = new Map(out.map((d, i) => [d.day, i]));
  for (const c of created) {
    const t = new Date(c).getTime();
    if (Number.isNaN(t)) continue;
    const i = idx.get(dayKey(t));
    if (i !== undefined) out[i].n += 1;
  }
  return out;
}

/** "Nov 1 to 14" or "Oct 28 to Nov 10". */
export function rangeLabel(fromIso: string, toIso: string): string {
  const [, fm, fd] = fromIso.split('-').map(Number);
  const [, tm, td] = toIso.split('-').map(Number);
  return fm === tm ? `${MONTHS[fm - 1]} ${fd} to ${td}` : `${MONTHS[fm - 1]} ${fd} to ${MONTHS[tm - 1]} ${td}`;
}

export const money = (n: number, digits = 2) => `$${n.toFixed(digits)}`;

/** GET /api/stats as Monitor reads it: the counted conversations per agent and source. */
export interface MonitorStats { agents?: Record<string, { sessions?: number; sources?: Record<string, number | undefined> }> }
/** A Use or scheduled conversation, with its cost when its usage was read. */
export interface MonitorSession {
  id?: string; agent?: string; created: string; source?: string; test?: boolean; cost?: number;
  /** Its model calls and how many had no price (from its usage), when read. */
  calls?: number; unpriced?: number;
}
/** A test run summary as Monitor reads it. */
export type MonitorRun = TestRunCounts & { run: number; startedAt: string; cost?: number };
export interface MonitorInput {
  stats?: MonitorStats;
  sessions: MonitorSession[];
  runs: MonitorRun[];
  inbox?: { total: number; waiting: number };
  now?: number;
}
export interface MonitorView {
  tiles: Array<{ l: string; v: string; d: string }>;
  bars: Array<{ h: string; bg: string; d: string }>;
  range: string;
  activity: Array<{ l: string; sub: string; cost: string; w: string }>;
  activityTotal: string;
  bySource: Array<{ l: string; s: 'public' | 'members' | 'scheduled' | 'try' | 'test'; n: string; cost: string; w: string }>;
  testCost: string;
}

/** Everything the Monitor page draws, from:
 *  - /api/stats: the counted conversations per agent and source (widget, chat, use), no cost;
 *  - the Use and scheduled conversations and each one's usage: cost per conversation;
 *  - /api/tests: test runs and their cost; /api/inbox: hand-offs.
 *  Public conversations (widget, hosted page) report no cost today, so their cost shows as —. */
export function monitorView(i: MonitorInput): MonitorView {
  const now = i.now ?? Date.now();
  const since = now - MONITOR_DAYS * DAY_MS;
  const recent = i.sessions.filter((s) => new Date(s.created).getTime() >= since);
  const runs = i.runs.filter((r) => new Date(r.startedAt).getTime() >= since);
  const sum = (xs: { cost?: number }[]) => xs.reduce((a, x) => a + (x.cost ?? 0), 0);
  const members = recent.filter((s) => s.source !== 'schedule' && !s.test);
  const scheduled = recent.filter((s) => s.source === 'schedule');
  const tries = recent.filter((s) => s.source !== 'schedule' && s.test);
  const publicN = Object.values(i.stats?.agents ?? {}).reduce((a, x) => a + (x.sources?.widget ?? 0) + (x.sources?.chat ?? 0), 0);
  const totalConv = Object.values(i.stats?.agents ?? {}).reduce((a, x) => a + (x.sessions ?? 0), 0);
  const testCost = sum(runs);
  const convCost = sum(recent);
  const costed = recent.filter((s) => s.cost !== undefined);
  const last = testsStatus(i.runs);
  // "no price" (approved for these figures too): a figure made only of unpriced model calls says so instead of $0.00.
  // A conversation's usage says how many of its calls were priced; a test run that reports a cost is priced; anything that
  // reports neither leaves the figure as before.
  const sessionPriced = (s: MonitorSession) => s.calls !== undefined && s.calls - (s.unpriced ?? 0) > 0;
  const sessionUnpricedOnly = (s: MonitorSession) => s.calls !== undefined && s.calls > 0 && (s.unpriced ?? 0) >= s.calls;
  const fig = (ss: MonitorSession[], rs: MonitorRun[], value: number, digits = 2) =>
    (ss.some(sessionUnpricedOnly) && !ss.some(sessionPriced) && !rs.some((r) => typeof r.cost === 'number') ? NO_PRICE : money(value, digits));
  const tiles = [
    { l: 'Conversations', v: String(totalConv), d: 'all time' },
    { l: 'Model cost', v: fig(recent, runs, convCost + testCost), d: `30 days · newest ${COST_LIMIT}` },
    { l: 'Cost per conversation', v: fig(costed, [], costed.length ? sum(costed) / costed.length : 0, 3), d: 'Use and scheduled' },
    { l: 'Hand-offs', v: i.inbox ? String(i.inbox.total) : '—', d: i.inbox ? (i.inbox.waiting ? `${i.inbox.waiting} waiting on team` : 'none waiting') : 'Inbox' },
    { l: 'Failed checks', v: last ? String(last.fail) : '—', d: last ? `test suite · run ${last.run}` : 'no test runs yet' },
  ];
  const days = perDay(recent.map((s) => s.created), now, 14);
  const max = Math.max(...days.map((d) => d.n), 1);
  const bars = days.map((d, k) => ({ h: `${Math.round((d.n / max) * 100)}%`, bg: k === days.length - 1 ? 'var(--accent)' : 'var(--accent-soft)', d: `${d.day} · ${d.n}` }));
  const range = rangeLabel(days[0].day, days[days.length - 1].day);
  const cats: [string, number | null, string, MonitorSession[], MonitorRun[]][] = [
    ['Test runs', testCost, 'test suite', [], runs],
    ['Build and try', sum(tries), 'Try conversations', tries, []],
    ['Public channels', null, 'widget, hosted page · no cost', [], []],
    ['Internal channels', sum(members) + sum(scheduled), 'harness Use, scheduled runs', [...members, ...scheduled], []],
  ];
  const catMax = Math.max(...cats.map((c) => c[1] ?? 0), 0.01);
  const activity = cats.map(([l, c, sub, ss, rs]) => ({ l, sub, cost: c === null ? '—' : fig(ss, rs, c), w: `${Math.round(((c ?? 0) / catMax) * 100)}%` }));
  const activityTotal = fig(recent, runs, cats.reduce((a, c) => a + (c[1] ?? 0), 0));
  const src: [string, 'public' | 'members' | 'scheduled' | 'try' | 'test', number, number | null, MonitorSession[], MonitorRun[]][] = [
    ['Public', 'public', publicN, null, [], []],
    ['Members', 'members', members.length, sum(members), members, []],
    ['Scheduled', 'scheduled', scheduled.length, sum(scheduled), scheduled, []],
    ['Try', 'try', tries.length, sum(tries), tries, []],
    ['Test suite', 'test', runs.length, testCost, [], runs],
  ];
  const srcMax = Math.max(...src.map((s) => s[3] ?? 0), 0.01);
  const bySource = src.map(([l, s, n, c, ss, rs]) => ({ l, s, n: `${n} conv.`, cost: c === null ? '—' : fig(ss, rs, c), w: `${Math.round(((c ?? 0) / srcMax) * 100)}%` }));
  return { tiles, bars, range, activity, activityTotal, bySource, testCost: money(testCost, 3) };
}

/** One environment's numbers (GET /api/stats/environments' row). */
export interface EnvironmentNumbers { environment: string | null; conversations: number; calls: number; cost: number; unpriced?: number }
/** A row of Monitor's environments table: the environment's place and version (Deploy's rows), and its numbers over the
 *  window: conversations started there, model calls, estimated cost. An environment with no
 *  recorded conversation shows 0. */
export interface MonitorEnvRow { name: string; where: string; version: string; conversations: string; calls: string; cost: string }
export function monitorEnvRows(rows: ReadonlyArray<{ name: string; where: string; version: string }>, stats: readonly EnvironmentNumbers[]): MonitorEnvRow[] {
  return rows.map((r) => {
    const s = stats.find((x) => x.environment === r.name);
    return { name: r.name, where: r.where, version: r.version, conversations: String(s?.conversations ?? 0), calls: String(s?.calls ?? 0), cost: s && s.calls > 0 && (s.unpriced ?? 0) >= s.calls ? NO_PRICE : money(s?.cost ?? 0) };
  });
}

// ---- cost and caching ---------------------------------------------------------------------------------------------
// The numbers come from the server (its usage definitions: new = prompt − read − write; hit = read ÷ (new + read + write);
// saved = no-cache cost − cost, on the priced calls). Here: only how they are worded, the same on the console and the CLI.
// Exact: token counts. Estimated: every $ (the price table), saved $ (against full-price input), cache writes at the
// 5-minute rate.

/** A model with no price in the table: its calls are never shown as $0.00. */
export const NO_PRICE = 'no price';
/** What "saved" means. */
export const SAVED_LABEL = 'saved vs no caching, on total cost';
export const COST_ESTIMATE_NOTE = 'Token counts are exact. Every $ is an estimate from the price table; saved $ is against full-price input; cache writes at the 5-minute rate.';

/** Totals of model calls with the server's derived numbers. */
export interface UsageNumbers {
  calls: number; input: number; cacheRead: number; cacheWrite: number; output: number;
  cost?: number; noCache?: number; unpriced?: number;
  /** read ÷ (new + read + write), 0..1. */
  hitRate: number;
  /** noCache − cost on the priced calls, and its share of noCache. */
  saved: number; savedRate: number;
}
const n0 = (x: number | undefined) => x ?? 0;
/** Whether no call of these is priced (and there was at least one). */
export const allUnpriced = (u: Pick<UsageNumbers, 'calls' | 'unpriced'>) => u.calls > 0 && n0(u.unpriced) >= u.calls;
/** "$0.025", "no price", or "—" when there was no call. */
export const costText = (u: Pick<UsageNumbers, 'calls' | 'unpriced' | 'cost'>, digits = 3) => (!u.calls ? '—' : allUnpriced(u) ? NO_PRICE : money(n0(u.cost), digits));
export const hitText = (u: Pick<UsageNumbers, 'calls' | 'hitRate'>) => (!u.calls ? '—' : `${Math.round(u.hitRate * 100)}%`);
/** "$0.012 (31%)", "no price", or "—". */
export const savedText = (u: Pick<UsageNumbers, 'calls' | 'unpriced' | 'saved' | 'savedRate'>, digits = 3) => (!u.calls ? '—' : allUnpriced(u) ? NO_PRICE : `${money(u.saved, digits)} (${Math.round(u.savedRate * 100)}%)`);
const num = (x: number) => x.toLocaleString('en-US');

/** The chat's Context popover: "$0.025 · 5 calls" and "1,956 in · 6,903 cached · 2,040 written · 1,577 out · cache 63% ·
 *  saved $0.006 (19%)" (cache write and saved added; "no price" instead of $0.000). */
export function popoverCostLines(u: { totals: Omit<UsageNumbers, 'hitRate' | 'saved' | 'savedRate'>; cacheHitRate: number; saved?: number; savedRate?: number }): { cost: string; tokens: string } {
  const t = u.totals;
  const x: UsageNumbers = { ...t, hitRate: u.cacheHitRate || 0, saved: u.saved ?? Math.max(0, n0(t.noCache) - n0(t.cost)), savedRate: u.savedRate ?? (n0(t.noCache) > 0 ? Math.max(0, n0(t.noCache) - n0(t.cost)) / n0(t.noCache) : 0) };
  return {
    cost: `${allUnpriced(t) ? NO_PRICE : money(n0(t.cost), 3)} · ${t.calls} call${t.calls === 1 ? '' : 's'}`,
    tokens: `${num(t.input)} in · ${num(t.cacheRead)} cached · ${num(t.cacheWrite)} written · ${num(t.output)} out · cache ${Math.round(x.hitRate * 100)}%${allUnpriced(t) ? '' : ` · saved ${savedText(x)}`}`,
  };
}

/** The caching card (Monitor, org): one line and the token split, over the window. */
export interface MonitorCaching { cost: string; hit: string; saved: string; line: string; tokens: Array<{ l: string; v: string }>; note: string }
export function monitorCaching(u: UsageNumbers): MonitorCaching {
  const cost = costText(u); const hit = hitText(u); const saved = savedText(u);
  return {
    cost, hit, saved,
    line: `All model calls ${cost} · cache hit ${hit} · saved by caching ${saved}`,
    tokens: [['New in', u.input], ['Cache read', u.cacheRead], ['Cache write', u.cacheWrite], ['Out', u.output]].map(([l, v]) => ({ l: String(l), v: num(Number(v)) })),
    note: SAVED_LABEL,
  };
}

/** The per-agent table's row: conversations, calls, cache %, cost, saved, $ per conversation; the builder its own row. */
export interface MonitorAgentRow { agent: string; label: string; conversations: string; calls: string; cache: string; cost: string; saved: string; perConversation: string }
/** The key the server keeps the builder's calls under, and the row's words. */
export const BUILDER_ROW_KEY = '(builder)';
export const BUILDER_ROW_LABEL = 'builder (building)';
export function monitorAgentRows(byKey: Record<string, UsageNumbers>, conversations: Record<string, number>): MonitorAgentRow[] {
  const keys = [...new Set([...Object.keys(byKey), ...Object.keys(conversations)])].filter((k) => k !== BUILDER_ROW_KEY).sort();
  const empty: UsageNumbers = { calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, hitRate: 0, saved: 0, savedRate: 0 };
  const row = (k: string, conv: number | null): MonitorAgentRow => {
    const u = byKey[k] ?? empty;
    return {
      agent: k, label: k === BUILDER_ROW_KEY ? BUILDER_ROW_LABEL : k, conversations: conv === null ? '—' : String(conv), calls: String(u.calls),
      cache: hitText(u), cost: costText(u), saved: savedText(u),
      perConversation: conv === null || !conv || !u.calls ? '—' : allUnpriced(u) ? NO_PRICE : money(n0(u.cost) / conv, 3),
    };
  };
  return [...keys.map((k) => row(k, conversations[k] ?? 0)), ...(byKey[BUILDER_ROW_KEY] ? [row(BUILDER_ROW_KEY, null)] : [])];
}

/** A provider and model's totals (the server's daily usage totals grouped by model). */
export type UsageModelNumbers = UsageNumbers & { provider: string; model: string };
/** The "By model" table's row: provider, model, calls, tokens (new, read, write, out), cache %, cost, saved; on the
 *  organization's table also the share of calls. Most calls first. */
export interface MonitorModelRow { provider: string; model: string; calls: string; share?: string; input: string; cacheRead: string; cacheWrite: string; output: string; cache: string; cost: string; saved: string }
const byCalls = <T extends { calls: number; provider: string; model: string }>(xs: readonly T[]) => [...xs].sort((a, b) => b.calls - a.calls || `${a.provider}/${a.model}`.localeCompare(`${b.provider}/${b.model}`));
export function monitorModelRows(models: readonly UsageModelNumbers[], withShare = false): MonitorModelRow[] {
  const all = models.reduce((a, m) => a + m.calls, 0);
  return byCalls(models).map((m) => ({
    provider: m.provider, model: m.model, calls: num(m.calls), ...(withShare ? { share: all ? `${Math.round((m.calls / all) * 100)}%` : '—' } : {}),
    input: num(m.input), cacheRead: num(m.cacheRead), cacheWrite: num(m.cacheWrite), output: num(m.output), cache: hitText(m), cost: costText(m), saved: savedText(m),
  }));
}
/** "Most used: fake/fake-model · 100% of calls", or null with no call. */
export function mostUsedText(models: readonly UsageModelNumbers[]): string | null {
  const all = models.reduce((a, m) => a + m.calls, 0);
  const top = byCalls(models)[0];
  return top && all ? `Most used: ${top.provider}/${top.model} · ${Math.round((top.calls / all) * 100)}% of calls` : null;
}
/** The organization's view (org roles only): cost by project (calls, cache %, cost, saved) and the org-wide By model table. */
export interface MonitorOrgView {
  projects: Array<{ project: string; calls: string; cache: string; cost: string; saved: string }>;
  models: MonitorModelRow[];
  mostUsed: string | null;
}
export interface OrgUsage { byProject: Array<UsageNumbers & { project: string }>; byModel: UsageModelNumbers[]; total: UsageNumbers }
export function monitorOrgView(o: OrgUsage): MonitorOrgView {
  return {
    projects: [...o.byProject].sort((a, b) => a.project.localeCompare(b.project)).map((p) => ({ project: p.project, calls: num(p.calls), cache: hitText(p), cost: costText(p), saved: savedText(p) })),
    models: monitorModelRows(o.byModel, true),
    mostUsed: mostUsedText(o.byModel),
  };
}
/** The organization's view's title, and its refusal's action. */
export const MONITOR_ORG_TITLE = 'Cost by project';

// ---- the summary, worked out once (the server answers it; the harness tests use it on fixtures) -------------------

/** Where Monitor's figures come from: the routes the page read, for the caller (a refused or failed read throws, and counts
 *  as the page counted it: nothing from that source), and the server's daily usage totals. */
export interface MonitorSource {
  readonly kind: string;
  stats(): Promise<MonitorStats>;
  tests(): Promise<{ enabled?: boolean; runs?: MonitorRun[] }>;
  environments(): Promise<{ defined: DefinedEnvironments | null; definedError?: string }>;
  targets(): Promise<DeployTargetInfo[]>;
  me(): Promise<string | null>;
  inbox(email: string): Promise<{ items: Array<{ status?: string }>; teams: unknown[]; counts?: { waiting?: number } }>;
  sessions(source: 'use' | 'schedule'): Promise<MonitorSession[]>;
  /** A conversation's cost (its usage report's total), or that with its calls and unpriced calls; undefined: no usage. */
  cost(id: string): Promise<number | { cost?: number; calls?: number; unpriced?: number } | undefined>;
  byEnvironment(since: string): Promise<Array<EnvironmentNumbers & Record<string, unknown>>>;
  /** The current project's daily totals over the window: per agent (the builder's under BUILDER_ROW_KEY), their sum, per
   *  provider and model, and per builder id. */
  usage(since: string): Promise<{ byKey: Record<string, UsageNumbers>; total: UsageNumbers; byModel?: UsageModelNumbers[]; byBuilder?: Record<string, UsageNumbers> }>;
  /** The organization's totals by project and by model; undefined when the caller may not read them (org roles only). */
  orgUsage?(since: string): Promise<OrgUsage | undefined>;
}

export interface MonitorSummary {
  view: MonitorView;
  days: Array<{ day: string; n: number }>;
  environments: { rows: MonitorEnvRow[]; note: string | null };
  /** The caching card and the per-agent table (with the builder's row). */
  caching: MonitorCaching | null;
  agents: MonitorAgentRow[];
  /** The project's "By model" table (most calls first). */
  models: MonitorModelRow[];
  /** The organization's view (cost by project, the org-wide By model with each model's share): org roles only, else null. */
  org: MonitorOrgView | null;
  /** The numbers behind them: per agent (counted conversations all time, the window's model calls), per environment, per
   *  provider and model, per builder id (today only the platform's builder). */
  byAgent: Array<{ agent: string; conversations: number; cost: number; usage?: UsageNumbers }>;
  byEnvironment: Array<EnvironmentNumbers & Record<string, unknown>>;
  byModel: UsageModelNumbers[];
  byBuilder: Record<string, UsageNumbers>;
  totals: { conversations: number; cost: number; calls: number; usage?: UsageNumbers };
  window: { days: number; since: string; costLimit: number };
}

export async function monitorSummary(src: MonitorSource, now = Date.now()): Promise<MonitorSummary> {
  const sinceMs = now - MONITOR_DAYS * DAY_MS;
  const since = new Date(sinceMs).toISOString();
  const [stats, tests, env, targets, inbox, sessions, envStats, usage, org] = await Promise.all([
    src.stats().catch(() => undefined),
    src.tests().catch(() => undefined),
    src.environments().then((v) => { if (!v.defined) throw new Error(v.definedError ?? 'unreadable'); return v.defined; }).catch(() => null),
    src.targets().catch(() => [] as DeployTargetInfo[]),
    (async () => {
      const email = await src.me();
      if (!email) return null;
      const v = await src.inbox(email);
      // capability 14: the server's waiting count; worked out only for an older server (as the page did)
      return { total: v.items.length, waiting: v.counts?.waiting ?? (v.teams.length ? v.items.filter((i) => i.status === 'waiting').length : 0) };
    })().catch(() => null),
    (async () => {
      const lists = await Promise.all([src.sessions('use').catch(() => []), src.sessions('schedule').catch(() => [])]);
      // one entry per conversation (an engine may list a conversation under both sources)
      const all = [...new Map(lists.flat().map((s) => [s.id, s])).values()].filter((s) => new Date(s.created).getTime() >= sinceMs).sort((a, b) => (a.created < b.created ? 1 : -1));
      const costed = await Promise.all(all.slice(0, COST_LIMIT).map((s) => src.cost(String(s.id)).then((r) => (r !== undefined && typeof r === 'object' ? { ...s, cost: r.cost, ...(r.calls !== undefined ? { calls: r.calls, unpriced: r.unpriced ?? 0 } : {}) } : { ...s, cost: r })).catch(() => s)));
      return [...costed, ...all.slice(COST_LIMIT)];
    })().catch(() => [] as MonitorSession[]),
    src.byEnvironment(since).catch(() => null),
    src.usage(since).catch(() => null),
    (src.orgUsage ? src.orgUsage(since) : Promise.resolve(undefined)).catch(() => undefined),
  ]);
  const runs = tests?.runs ?? [];
  const view = monitorView({ stats, sessions, runs, inbox: inbox ?? undefined, now });
  const recent = sessions.filter((s) => new Date(s.created).getTime() >= sinceMs);
  const rows = envRows(env ?? undefined, targets, now);
  const table = envStats ? monitorEnvRows(rows, envStats) : rows.map((r) => ({ name: r.name, where: r.where, version: r.version, conversations: '—', calls: '—', cost: '—' }));
  const agents = Object.entries(stats?.agents ?? {});
  const costOf = (agent: string) => recent.filter((s) => s.agent === agent).reduce((a, s) => a + (s.cost ?? 0), 0);
  // the per-agent table counts the window's Use and scheduled conversations of each agent
  const convs: Record<string, number> = {};
  for (const s of recent) if (s.agent) convs[s.agent] = (convs[s.agent] ?? 0) + 1;
  return {
    view,
    days: perDay(recent.map((s) => s.created), now, 14),
    environments: { rows: table, note: env === null ? MONITOR_ENV_UNREADABLE : rows.length === 0 ? MONITOR_NO_ENVIRONMENTS : null },
    caching: usage ? monitorCaching(usage.total) : null,
    agents: usage ? monitorAgentRows(usage.byKey, convs) : [],
    models: monitorModelRows(usage?.byModel ?? []),
    org: org ? monitorOrgView(org) : null,
    byAgent: agents.map(([agent, x]) => ({ agent, conversations: x.sessions ?? 0, cost: costOf(agent), ...(usage?.byKey[agent] ? { usage: usage.byKey[agent] } : {}) })).sort((a, b) => a.agent.localeCompare(b.agent)),
    byEnvironment: envStats ?? [],
    byModel: usage?.byModel ?? [],
    byBuilder: usage?.byBuilder ?? {},
    totals: {
      conversations: agents.reduce((a, [, x]) => a + (x.sessions ?? 0), 0),
      cost: recent.reduce((a, s) => a + (s.cost ?? 0), 0) + runs.filter((r) => new Date(r.startedAt).getTime() >= sinceMs).reduce((a, r) => a + (r.cost ?? 0), 0),
      calls: (envStats ?? []).reduce((a, e) => a + (e.calls ?? 0), 0),
      ...(usage ? { usage: usage.total } : {}),
    },
    window: { days: MONITOR_DAYS, since, costLimit: COST_LIMIT },
  };
}
/** The table's lines when there is no row. */
export const MONITOR_ENV_UNREADABLE = 'Environments live in your AgentKubeApp account and could not be read here.';
export const MONITOR_NO_ENVIRONMENTS = 'No environments yet.';
/** The page's footer. */
export const MONITOR_COSTS_NOTE = `Costs come from your own model keys: the last 30 days, newest ${COST_LIMIT} conversations. AgentKubeApp shows them and never stores the keys.`;
/** The page's title line after "Monitor · <project>". */
export const MONITOR_TITLE = 'usage and cost, last 30 days';
