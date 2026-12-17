// Capability 26, Monitor: the page's numbers, one copy for the server (which works them out in one call, GET
// /api/stats/summary), the console (which draws the server's answer) and the CLI (`aka monitor`).
// Step 2 (2-9, S2-86): ONE window for every figure on the page, 30 days by default, chosen with 7d / 30d / 90d / all
// (the console's Date selector, `aka monitor --window`). Conversations are counted by their Conversations tag (Public,
// Members, Scheduled, Try, Test suite) from the stored conversations (no newest-60 cap); a conversation that never made a
// model call (it failed or was refused before the model answered) is not counted. "Model cost" is every model call of the
// window (the daily usage totals: agents and the builder), the same figure as the caching card's "All model calls"; the
// builder's share is in "Build and try". Hand-offs are the project's hand-offs in the window.
import { testsStatus, type TestRunCounts } from './tests.js';
import { CONVERSATION_SOURCE_LABELS } from './words.js';
import { envRows, type DefinedEnvironments, type DeployTargetInfo } from './environments.js';

export const DAY_MS = 86_400_000;
/** The default window (the page's "Date · last 30 days"). */
export const MONITOR_DAYS = 30;

// ---- the one window (S2-86) -----------------------------------------------------------------------------------------
export type MonitorWindow = '7d' | '30d' | '90d' | 'all';
export const MONITOR_WINDOWS: readonly MonitorWindow[] = ['7d', '30d', '90d', 'all'];
export const DEFAULT_MONITOR_WINDOW: MonitorWindow = '30d';
/** "7d", "7", "30d", "90d", "all" (any case) → the window; anything else → null. */
export function parseMonitorWindow(x: unknown): MonitorWindow | null {
  if (typeof x !== 'string') return null;
  const v = x.trim().toLowerCase();
  if (v === 'all') return 'all';
  const m = /^(7|30|90)d?$/.exec(v);
  return m ? (`${m[1]}d` as MonitorWindow) : null;
}
/** The window's days; null for all time. */
export const monitorWindowDays = (w: MonitorWindow): number | null => (w === 'all' ? null : Number(w.slice(0, -1)));
/** "last 30 days" or "all time". */
export const monitorWindowLabel = (w: MonitorWindow): string => (w === 'all' ? 'all time' : `last ${monitorWindowDays(w)} days`);
/** The selector's option words (console and CLI help). */
export const MONITOR_WINDOW_OPTIONS: ReadonlyArray<{ key: MonitorWindow; label: string }> = MONITOR_WINDOWS.map((key) => ({ key, label: monitorWindowLabel(key) }));
/** The window's first moment (ISO); undefined for all time. */
export const monitorSince = (w: MonitorWindow, now = Date.now()): string | undefined => { const d = monitorWindowDays(w); return d === null ? undefined : new Date(now - d * DAY_MS).toISOString(); };
/** The refusal of a window that is not one of the four. */
export const MONITOR_WINDOW_ERROR = 'window must be 7d, 30d, 90d or all';
/** The conversations-per-day chart covers the window, at most this many days (all time: the newest 90). */
export const MONITOR_CHART_MAX_DAYS = 90;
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
/** The Conversations tags (the server's sessionTag): Members (`use`), Try (`test`), Scheduled, Public, Test suite. */
export type ConversationTag = 'use' | 'test' | 'schedule' | 'public' | 'suite';
/** One tag's (or agent's) counted conversations over the window, and their model calls (workers' included). */
export interface TagNumbers { conversations: number; cost: number; calls: number; unpriced: number }
/** The project's conversations over the window, counted once each by their tag (a conversation with no model call is
 *  not counted): per tag, per agent, per day (YYYY-MM-DD); `notCounted`: the conversations left out for having no call. */
export interface ConversationStats {
  byTag: Partial<Record<ConversationTag, TagNumbers>>;
  byAgent: Record<string, TagNumbers>;
  byDay: Record<string, number>;
  notCounted: number;
  /** An AI app's conversations (kind 'app': no agent, no model): counted, with no model cost (absent: none). */
  apps?: number;
}
export interface MonitorInput {
  /** The window's conversations by tag (absent: none read). */
  conversations?: ConversationStats;
  runs: MonitorRun[];
  /** The project's hand-offs over the window. */
  handoffs?: { total: number; waiting: number };
  /** The window's model calls (the daily usage totals): all of them, and the builder's. */
  usage?: { total: Pick<UsageNumbers, 'calls' | 'cost' | 'unpriced'>; builder?: Pick<UsageNumbers, 'calls' | 'cost' | 'unpriced'> };
  window?: MonitorWindow;
  now?: number;
}
export interface MonitorView {
  tiles: Array<{ l: string; v: string; d: string }>;
  bars: Array<{ h: string; bg: string; d: string }>;
  range: string;
  activity: Array<{ l: string; sub: string; cost: string; w: string }>;
  activityTotal: string;
  bySource: Array<{ l: string; s: 'public' | 'members' | 'scheduled' | 'try' | 'test' | 'ai-app'; n: string; cost: string; w: string }>;
  testCost: string;
}

/** Calls, cost and unpriced calls added up. */
type Spend = { calls: number; cost: number; unpriced: number };
const ZERO: Spend = { calls: 0, cost: 0, unpriced: 0 };
const add = (...xs: Array<Partial<Spend> | undefined>): Spend => xs.reduce<Spend>((a, x) => ({ calls: a.calls + (x?.calls ?? 0), cost: a.cost + (x?.cost ?? 0), unpriced: a.unpriced + (x?.unpriced ?? 0) }), { ...ZERO });

/** Everything the Monitor page draws, over ONE window (S2-86): the conversations by tag (each counted once, with its
 *  model calls and those of its workers), the test runs, the project's hand-offs and the window's model calls (agents and
 *  the builder). "Model cost" is all model calls (the caching card's "All model calls"); "Build and try" is the builder plus
 *  the Try conversations. A figure made only of unpriced calls says "no price". */
export function monitorView(i: MonitorInput): MonitorView {
  const now = i.now ?? Date.now();
  const w = i.window ?? DEFAULT_MONITOR_WINDOW;
  const sinceIso = monitorSince(w, now);
  const label = monitorWindowLabel(w);
  const runs = i.runs.filter((r) => !sinceIso || r.startedAt >= sinceIso);
  const tag = (t: ConversationTag): TagNumbers => i.conversations?.byTag[t] ?? { conversations: 0, ...ZERO };
  const [members, scheduled, tries, publics, suite] = (['use', 'schedule', 'test', 'public', 'suite'] as const).map(tag);
  const runsSpend: Spend = { calls: runs.reduce((a, r) => a + ((r as { calls?: number }).calls ?? 0), 0), cost: runs.reduce((a, r) => a + (r.cost ?? 0), 0), unpriced: 0 };
  const runsPriced = runs.some((r) => typeof r.cost === 'number');
  const builder = add(i.usage?.builder);
  // "no price": a figure whose calls are all unpriced (and none priced from a test run's reported cost)
  const fig = (s: Spend, value = s.cost, digits = 2, priced = false) => (!priced && s.calls > 0 && s.unpriced >= s.calls ? NO_PRICE : money(value, digits));
  const last = testsStatus(i.runs);
  const apps = i.conversations?.apps ?? 0;
  const conversations = members.conversations + scheduled.conversations + tries.conversations + publics.conversations + suite.conversations + apps;
  const useSched = add(members, scheduled);
  const useSchedN = members.conversations + scheduled.conversations;
  const cats: [string, Spend, string, boolean][] = [
    ['Test runs', runsSpend, 'test suite', runsPriced],
    ['Build and try', add(builder, tries), 'builder and Try conversations', false],
    ['Public channels', add(publics), 'widget, hosted page', false],
    ['Internal channels', useSched, 'harness Use, scheduled runs', false],
  ];
  const activityAll = add(...cats.map((c) => c[1]));
  const modelCost = i.usage ? add(i.usage.total) : activityAll;
  const tiles = [
    { l: 'Conversations', v: String(conversations), d: label },
    { l: 'Model cost', v: fig(modelCost, modelCost.cost, 2, !i.usage && runsPriced), d: i.usage ? `${label} · builder included` : label },
    { l: 'Cost per conversation', v: useSchedN ? fig(useSched, useSched.cost / useSchedN, 3) : money(0, 3), d: 'Use and scheduled' },
    { l: 'Hand-offs', v: i.handoffs ? String(i.handoffs.total) : '—', d: i.handoffs ? (i.handoffs.waiting ? `${i.handoffs.waiting} waiting on team` : 'none waiting') : 'Inbox' },
    { l: 'Failed checks', v: last ? String(last.fail) : '—', d: last ? `test suite · run ${last.run}` : 'no test runs yet' },
  ];
  const span = monitorWindowDays(w) ?? MONITOR_CHART_MAX_DAYS;
  const days = perDayCounts(i.conversations?.byDay ?? {}, now, Math.min(span, MONITOR_CHART_MAX_DAYS));
  const max = Math.max(...days.map((d) => d.n), 1);
  const bars = days.map((d, k) => ({ h: `${Math.round((d.n / max) * 100)}%`, bg: k === days.length - 1 ? 'var(--accent)' : 'var(--accent-soft)', d: `${d.day} · ${d.n}` }));
  const range = rangeLabel(days[0].day, days[days.length - 1].day);
  const catMax = Math.max(...cats.map((c) => c[1].cost), 0.01);
  const activity = cats.map(([l, s, sub, priced]) => ({ l, sub, cost: fig(s, s.cost, 2, priced), w: `${Math.round((s.cost / catMax) * 100)}%` }));
  const activityTotal = fig(activityAll, activityAll.cost, 2, runsPriced);
  const src: [string, 'public' | 'members' | 'scheduled' | 'try' | 'test' | 'ai-app', number, Spend, boolean][] = [
    ['Public', 'public', publics.conversations, add(publics), false],
    ['Members', 'members', members.conversations, add(members), false],
    ['Scheduled', 'scheduled', scheduled.conversations, add(scheduled), false],
    ['Try', 'try', tries.conversations, add(tries), false],
    ['Test suite', 'test', runs.length, runsSpend, runsPriced],
    // an AI app's work (no model): its own row, only when there is some, at no cost
    ...(apps ? [[CONVERSATION_SOURCE_LABELS['ai-app'], 'ai-app', apps, { ...ZERO }, false] as [string, 'ai-app', number, Spend, boolean]] : []),
  ];
  const srcMax = Math.max(...src.map((s) => s[3].cost), 0.01);
  const bySource = src.map(([l, s, n, sp, priced]) => ({ l, s, n: `${n} conv.`, cost: fig(sp, sp.cost, 2, priced), w: `${Math.round((sp.cost / srcMax) * 100)}%` }));
  return { tiles, bars, range, activity, activityTotal, bySource, testCost: money(runsSpend.cost, 3) };
}

/** Counted conversations per day over the last `days` days (oldest first), from a day → count map. */
export function perDayCounts(byDay: Record<string, number>, now = Date.now(), days = 14): { day: string; n: number }[] {
  const out: { day: string; n: number }[] = [];
  for (let k = days - 1; k >= 0; k--) { const day = dayKey(now - k * DAY_MS); out.push({ day, n: byDay[day] ?? 0 }); }
  return out;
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

/** Where Monitor's figures come from, for the caller and the current project (a refused or failed read throws, and counts
 *  as nothing from that source). `since`: the window's first moment (ISO), undefined for all time. */
export interface MonitorSource {
  readonly kind: string;
  tests(): Promise<{ enabled?: boolean; runs?: MonitorRun[] }>;
  environments(): Promise<{ defined: DefinedEnvironments | null; definedError?: string }>;
  targets(): Promise<DeployTargetInfo[]>;
  /** The project's conversations over the window, counted by tag (server: v3-data.ts `conversationStats`). */
  conversations(since: string | undefined): Promise<ConversationStats>;
  /** The project's hand-offs over the window (every Inbox item of its agents) and how many wait on a team. */
  handoffs(since: string | undefined): Promise<{ total: number; waiting: number }>;
  byEnvironment(since: string | undefined): Promise<Array<EnvironmentNumbers & Record<string, unknown>>>;
  /** The current project's daily totals over the window: per agent (the builder's under BUILDER_ROW_KEY), their sum, per
   *  provider and model, and per builder id. */
  usage(since: string | undefined): Promise<{ byKey: Record<string, UsageNumbers>; total: UsageNumbers; byModel?: UsageModelNumbers[]; byBuilder?: Record<string, UsageNumbers> }>;
  /** The organization's totals by project and by model; undefined when the caller may not read them (org roles only). */
  orgUsage?(since: string | undefined): Promise<OrgUsage | undefined>;
}
/** The window as the summary says it. */
export interface MonitorWindowInfo { key: MonitorWindow; label: string; days: number | null; since: string | null }
export const monitorWindowInfo = (w: MonitorWindow, now = Date.now()): MonitorWindowInfo => ({ key: w, label: monitorWindowLabel(w), days: monitorWindowDays(w), since: monitorSince(w, now) ?? null });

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
  /** The numbers behind them, over the window: per agent (counted conversations, their cost, the agent's model calls), per
   *  environment, per provider and model, per builder id (today only the platform's builder). */
  byAgent: Array<{ agent: string; conversations: number; cost: number; usage?: UsageNumbers }>;
  byEnvironment: Array<EnvironmentNumbers & Record<string, unknown>>;
  byModel: UsageModelNumbers[];
  byBuilder: Record<string, UsageNumbers>;
  /** `conversations` = the Conversations tile; `cost` = the Model cost tile (all model calls; without the usage totals the
   *  activities' sum); `calls` = all model calls; `notCounted` = conversations with no model call (left out). */
  totals: { conversations: number; cost: number; calls: number; notCounted: number; usage?: UsageNumbers };
  window: MonitorWindowInfo;
}

export async function monitorSummary(src: MonitorSource, now = Date.now(), win: MonitorWindow = DEFAULT_MONITOR_WINDOW): Promise<MonitorSummary> {
  const since = monitorSince(win, now);
  const [tests, env, targets, conversations, handoffs, envStats, usage, org] = await Promise.all([
    src.tests().catch(() => undefined),
    src.environments().then((v) => { if (!v.defined) throw new Error(v.definedError ?? 'unreadable'); return v.defined; }).catch(() => null),
    src.targets().catch(() => [] as DeployTargetInfo[]),
    src.conversations(since).catch(() => undefined),
    src.handoffs(since).catch(() => undefined),
    src.byEnvironment(since).catch(() => null),
    src.usage(since).catch(() => null),
    (src.orgUsage ? src.orgUsage(since) : Promise.resolve(undefined)).catch(() => undefined),
  ]);
  const runs = tests?.runs ?? [];
  const builder = usage?.byKey[BUILDER_ROW_KEY];
  const view = monitorView({ conversations, runs, handoffs, ...(usage ? { usage: { total: usage.total, ...(builder ? { builder } : {}) } } : {}), window: win, now });
  const rows = envRows(env ?? undefined, targets, now);
  const table = envStats ? monitorEnvRows(rows, envStats) : rows.map((r) => ({ name: r.name, where: r.where, version: r.version, conversations: '—', calls: '—', cost: '—' }));
  const perAgent = conversations?.byAgent ?? {};
  const convs: Record<string, number> = Object.fromEntries(Object.entries(perAgent).map(([a, x]) => [a, x.conversations]));
  const agentNames = [...new Set([...Object.keys(perAgent), ...Object.keys(usage?.byKey ?? {}).filter((k) => k !== BUILDER_ROW_KEY)])].sort();
  const tags = Object.values(conversations?.byTag ?? {});
  const tilesConv = tags.reduce((a, t) => a + (t?.conversations ?? 0), 0);
  const span = monitorWindowDays(win) ?? MONITOR_CHART_MAX_DAYS;
  const runsCost = runs.filter((r) => !since || r.startedAt >= since).reduce((a, r) => a + (r.cost ?? 0), 0);
  return {
    view,
    days: perDayCounts(conversations?.byDay ?? {}, now, Math.min(span, MONITOR_CHART_MAX_DAYS)),
    environments: { rows: table, note: env === null ? MONITOR_ENV_UNREADABLE : rows.length === 0 ? MONITOR_NO_ENVIRONMENTS : null },
    caching: usage ? monitorCaching(usage.total) : null,
    agents: usage ? monitorAgentRows(usage.byKey, convs) : [],
    models: monitorModelRows(usage?.byModel ?? []),
    org: org ? monitorOrgView(org) : null,
    byAgent: agentNames.map((agent) => ({ agent, conversations: perAgent[agent]?.conversations ?? 0, cost: perAgent[agent]?.cost ?? 0, ...(usage?.byKey[agent] ? { usage: usage.byKey[agent] } : {}) })),
    byEnvironment: envStats ?? [],
    byModel: usage?.byModel ?? [],
    byBuilder: usage?.byBuilder ?? {},
    totals: {
      conversations: tilesConv,
      cost: usage ? usage.total.cost ?? 0 : tags.reduce((a, t) => a + (t?.cost ?? 0), 0) + (builder?.cost ?? 0) + runsCost,
      calls: usage ? usage.total.calls : tags.reduce((a, t) => a + (t?.calls ?? 0), 0),
      notCounted: conversations?.notCounted ?? 0,
      ...(usage ? { usage: usage.total } : {}),
    },
    window: monitorWindowInfo(win, now),
  };
}
/** The table's lines when there is no row. */
export const MONITOR_ENV_UNREADABLE = 'Environments live in your AgentKubeApp account and could not be read here.';
export const MONITOR_NO_ENVIRONMENTS = 'No environments yet.';
/** The page's footer, for a window. */
export const monitorCostsNote = (w: MonitorWindow = DEFAULT_MONITOR_WINDOW) => `Costs come from your own model keys: ${monitorWindowLabel(w)}, every conversation. AgentKubeApp shows them and never stores the keys.`;
export const MONITOR_COSTS_NOTE = monitorCostsNote();
/** The page's title line after "Monitor · <project>", for a window. */
export const monitorTitle = (w: MonitorWindow = DEFAULT_MONITOR_WINDOW) => `usage and cost, ${monitorWindowLabel(w)}`;
export const MONITOR_TITLE = monitorTitle();
