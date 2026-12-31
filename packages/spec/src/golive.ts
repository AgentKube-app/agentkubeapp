// Capability 24, Go live: the rules and words every harness shares (the console, the CLI) and the server applies. Moved
// unchanged from the console (apps/harness pages/work2/lib.ts), where the browser worked them out: the widget snippets,
// the hosted chat page's link, where the widget loads from (the base URL, per environment), which widget key goes in, and
// the Live / Draft / Not reachable state. Nothing here changes server state: snippets are copied, links opened.
import type { EnvironmentDefinition } from './environments.js';
import { cutEnd, lastLineAt } from './linear.js';

export const DEFAULT_WELCOME = 'Hi! How can I help?';
const q = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** Today's Floating widget snippet (default options): w.js from `base`, the agent, and the organization id and a
 *  widget-scope key when the person may read them. Inline (an intranet page): the widget fills an element on the page. */
export function widgetSnippet(agent: string, base: string, access?: { org?: string; key?: string }, kind: 'floating' | 'inline' = 'floating'): string {
  const attrs = (access?.org ? ` data-org="${q(access.org)}"` : '') + (access?.key ? ` data-key="${q(access.key)}"` : '');
  if (kind === 'inline') return `<div id="agentkube-chat" style="height:520px"></div>\n<script src="${base}/w.js" data-agent="${q(agent)}" data-inline="#agentkube-chat"${attrs}></script>`;
  return `<script src="${base}/w.js" data-agent="${q(agent)}"${attrs}></script>`;
}

/** The organization id and widget key a snippet carries (the server puts them in only for someone who may read them), so
 *  the same snippet can be written for another environment or as Inline. */
export function snippetAccess(snippet: string | null | undefined): { org?: string; key?: string } {
  const un = (s: string) => s.replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const org = /\bdata-org="([^"]*)"/.exec(snippet ?? '')?.[1];
  const key = /\bdata-key="([^"]*)"/.exec(snippet ?? '')?.[1];
  return { ...(org ? { org: un(org) } : {}), ...(key ? { key: un(key) } : {}) };
}

/** Today's hosted chat page for an agent (the Link snippet). */
export function hostedPage(agent: string, base: string): string {
  return `${base}/chat/${encodeURIComponent(agent)}`;
}

/** Whether the runtime can be reached (GET /api/reachability). */
export interface ReachabilityInfo { mode: 'cloud' | 'local'; publicUrl?: string; reachable: boolean; checkedAt?: string; error?: string }

/** Where the widget loads from. Hosted: today's URL (the public address, else this page's origin). Self-hosted, per
 *  environment: the gateway's own address as its runtime reports it, else the public address. */
export function widgetBase(opts: { hosted: boolean; reach: ReachabilityInfo | null | undefined; origin: string; env?: Pick<EnvironmentDefinition, 'runtimes' | 'urls'> }): string {
  const today = cutEnd(opts.reach?.publicUrl || opts.origin, '/');
  if (opts.hosted || !opts.env) return today;
  const urls = { ...(opts.env.runtimes.find((r) => r.urls)?.urls ?? {}), ...opts.env.urls };
  const u = urls.widget || urls.gateway || urls.console || urls.public;
  return cutEnd(u || today, '/');
}

export type GoLiveState = 'Live' | 'Draft' | 'Unreachable';
/** Live when a real (widget, chat or Use) conversation exists and the runtime is reachable or in the cloud. */
export function agentStatus(stats: { agents?: Record<string, { sessions?: number }> } | undefined, reach: ReachabilityInfo | null | undefined, name: string): GoLiveState {
  const sessions = stats?.agents?.[name]?.sessions ?? 0;
  if (sessions === 0 || reach === undefined) return 'Draft';
  if (reach && (reach.reachable || reach.mode === 'cloud')) return 'Live';
  return 'Unreachable';
}
/** The Intranet widget card's state line. */
export const goLiveStateText = (state: GoLiveState, sessions: number) => (state === 'Live' ? `Live · ${sessions} conversation${sessions === 1 ? '' : 's'}` : state === 'Unreachable' ? 'Not reachable from the internet' : 'Draft · no conversations yet');

/** The key Go live puts in the snippet: the first widget-scope key that allows the agent (no agents listed = every agent). */
export function widgetKeyFor<K extends { scopes: readonly string[]; agents: readonly string[] }>(keys: readonly K[] | undefined, agent: string): K | undefined {
  return (keys ?? []).find((k) => k.scopes.includes('widget') && (!k.agents.length || k.agents.includes(agent)));
}

/** The host of an address, as the hosted page's little mock shows it. */
export const hostOf = (u: string) => {
  const s = u.replace(/^[a-z]+:\/\//i, '');
  const path = s.indexOf('/', lastLineAt(s));
  return path < 0 ? s : s.slice(0, path);
};

/** One agent's Go live, as the console's cards draw it and `aka golive` prints it. */
export interface GoLiveAgentView {
  agent: string;
  state: GoLiveState;
  sessions: number;
  stateText: string;
  /** Where the widget loads from (today's base: the public address, else the caller's). */
  base: string;
  /** The Intranet widget card's snippet (inline). */
  inline: string;
  /** The hosted chat page's link. */
  link: string;
  /** Widget snippet per environment: the floating snippet with today's base (no environment). */
  snippet: string;
  /** Widget snippet per environment, for each environment: its base and snippet. */
  environments: Record<string, { base: string; snippet: string }>;
  /** The label of the widget key in the snippets (null: none). */
  keyLabel: string | null;
}
/** One agent's Go live from the data the server reads (today's GoLive.tsx, moved unchanged). */
export function goLiveAgentView(o: {
  agent: string; hosted: boolean; origin: string; reach: ReachabilityInfo | null | undefined;
  stats: { agents?: Record<string, { sessions?: number }> } | undefined;
  access: { org?: string; key?: { key: string; label?: string } } | undefined;
  environments: Array<Pick<EnvironmentDefinition, 'name' | 'runtimes' | 'urls'>>;
}): GoLiveAgentView {
  const base = widgetBase({ hosted: o.hosted, reach: o.reach, origin: o.origin });
  const acc = { org: o.access?.org, key: o.access?.key?.key };
  const state = agentStatus(o.stats, o.reach, o.agent);
  const sessions = o.stats?.agents?.[o.agent]?.sessions ?? 0;
  const environments: GoLiveAgentView['environments'] = {};
  for (const e of o.environments) {
    const b = widgetBase({ hosted: o.hosted, reach: o.reach, origin: o.origin, env: e });
    environments[e.name] = { base: b, snippet: widgetSnippet(o.agent, b, acc) };
  }
  return {
    agent: o.agent, state, sessions, stateText: goLiveStateText(state, sessions), base,
    inline: widgetSnippet(o.agent, base, acc, 'inline'), link: hostedPage(o.agent, base), snippet: widgetSnippet(o.agent, base, acc),
    environments, keyLabel: o.access?.key ? o.access.key.label ?? '' : null,
  };
}
/** The environment a "Widget snippet per environment" shows first: prod, else the last one. */
export function defaultSnippetEnvironment<E extends { name: string }>(envs: readonly E[]): E | undefined {
  return envs.find((e) => e.name === 'prod') ?? envs[envs.length - 1];
}

export const WIDGET_CARD_NOTE = 'Visitors here show in the project’s Conversations as Public.';
export const HOSTED_PAGE_NOTE = 'On. Visitors here are tagged Public. Preview chats you start are tagged Try.';
export const HOSTED_PAGE_ALWAYS_ON = 'Always on today';
export const ALLOWED_ORIGINS_NOTE = 'Allowed origins are set in Settings › Domain restrictions.';
export const NO_SNIPPET_ENVIRONMENTS = 'No environments defined yet.';
/** Step 2 (S2-73): one environment's Go live switches, from its golive/<env>.yaml (`path` null: no file, both on). */
export interface GoLiveSwitchesInfo { widget: boolean; hostedPage: boolean; path: string | null }
/** What a visitor gets when the widget or the hosted page is turned off where they reach it (/w.js, /chat/…, the session). */
export const GOLIVE_OFF_ANSWER = 'This chat is turned off.';
/** The card's words for a switch that is off: "Off · golive/<env>.yaml" (the project's own file, as the header names it). */
export const goLiveOffText = (path: string) => `Off · ${path.replace(/^projects\/[^/]+\//, '')}`;
/** The switches the cards show: the selected environment's, else this runtime's own; both on when none is known. */
export function goLiveSwitchesFor(g: { switches?: Record<string, GoLiveSwitchesInfo>; currentEnvironment?: string } | null | undefined, env: string | undefined): GoLiveSwitchesInfo {
  return g?.switches?.[env ?? g?.currentEnvironment ?? ''] ?? { widget: true, hostedPage: true, path: null };
}
/** The Schedule card's line of a schedule: "Every day at 07:00 · remind …" (its when and what). */
export function scheduleLine(s: { every?: string; cron?: string; tz?: string; say: string; paused: boolean }): string {
  const when = s.every ? `Every ${s.every}` : s.cron ? `cron ${s.cron}` : 'On a schedule';
  return `${when}${s.tz ? ` (${s.tz})` : ''} · ${s.say}${s.paused ? ' · paused' : ''}`;
}
/** The Schedule card's line for an agent without schedules. */
export const noSchedulesText = (agent: string) => `${agent || 'This agent'} has no schedules. Add one in Steps; runs are tagged Scheduled with the slot.`;
/** golive/<env>.yaml as the document header names it (the project's own file for the selected environment), else golive/. */
export function goLiveFile(g: { environments?: Array<{ name: string; golive: { path: string } | null }> } | null | undefined, env: string | undefined): string {
  const p = env ? g?.environments?.find((e) => e.name === env)?.golive?.path : undefined;
  return p ? p.replace(/^projects\/[^/]+\//, '') : 'golive/';
}
