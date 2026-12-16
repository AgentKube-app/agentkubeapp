// Settings › Models and providers › Connected apps in the terminal (MCP sign-in; design/console-review/mcp-oauth/connected-apps-cli.txt):
//   aka org apps [--all] [--json]                                   your AI apps; --all: everyone's (Owner or Admin)
//   aka org apps revoke <app>|<id> [--yes] [--json]                 Revoke (asks first)
//   aka org apps allowed [on|off] [--scopes <scope>,…] [--yes] [--json]   the AI apps allowed switch (Owner)
// The same routes and words as the console (core: connectedApps, revokeConnectedApp, aiAppsAllowed, setAiAppsAllowed).
// Who may and every refusal are the server's. A server without these routes (404) is told so: "not available on this
// server".
import {
  ApiError, OAUTH_SCOPES, aiAppsAllowed, connectedApps, revokeConnectedApp, setAiAppsAllowed, words,
  type AiAppsView, type ConnectedApp, type ConnectedAppsView, type WordKey,
} from '@agentkubeapp/core';
import { usageOf } from '../commands.js';
import { table } from '../ui/layout.js';
import { ago, client, confirm, failed, fields, json, plural, str, type Ctx } from './context.js';

/** The order scopes are shown in (the design's: Who you are last). */
const SHOWN_ORDER = ['agents:read', 'agents:write', 'agents:run', 'inbox:read', 'inbox:decide', 'monitor:read', 'gateways:write', 'members:write', 'org:settings:read', 'account:read'];
/** A scope's short label (W5); an unknown one as it is. */
const scopeLabel = (s: string) => ((OAUTH_SCOPES as readonly string[]).includes(s) ? words(`oauthScope.short.${s}` as WordKey, 'cli') : s);
export const scopeLabels = (scopes: readonly string[]) => [...scopes].sort((a, b) => order(a) - order(b)).map(scopeLabel).join(', ');
const order = (s: string) => { const i = SHOWN_ORDER.indexOf(s); return i < 0 ? 99 : i; };
const day = (iso: unknown) => { const d = new Date(str(iso)); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };
const people = (n: number) => plural(n, 'person', 'people');
/** The server address AI apps add: the server's own (`mcp_url`, as the console shows it); an older server that does not
 *  send it: the hosted address. */
const mcpAddress = (v: ConnectedAppsView) => (typeof v.mcp_url === 'string' && v.mcp_url ? v.mcp_url : 'https://agentkube.app/mcp');

/** A call that a server without Connected apps answers 404: said in its words, exit 1 (null). */
async function available<T>(ctx: Ctx, call: () => Promise<T>): Promise<T | null> {
  try { return await call(); } catch (e) {
    if (e instanceof ApiError && e.status === 404) { ctx.io.err(`${ctx.ui.fail(words('oauthApps.notAvailable', 'cli'))}\n`); return null; }
    throw e;
  }
}

export async function orgApps(ctx: Ctx, args: string[]): Promise<number> {
  const [sub, ...rest] = args;
  if (sub === 'revoke') return await revoke(ctx, rest);
  if (sub === 'allowed') return await allowed(ctx, rest);
  if (sub !== undefined) throw ctx.usage(usageOf('org apps', 'org apps revoke', 'org apps allowed'));
  return await list(ctx);
}

/** The switch's line: `AI apps allowed  on · set by an Owner` (or the scopes, in the Owner's and Admin's list). */
const switchLine = (ctx: Ctx, v: AiAppsView, rest: string) => fields(ctx.ui, [[words('oauthApps.allowedLabel', 'cli'), `${v.allowed ? ctx.ui.green(words('oauthApps.on', 'cli')) : words('oauthApps.off', 'cli')}${v.allowed && rest ? ` ${ctx.ui.grey(`· ${rest}`)}` : ''}`]]);

/** The list, as the console's Your connected apps (--all: All connections). */
async function list(ctx: Ctx): Promise<number> {
  const { ui, io } = ctx;
  const all = !!ctx.flags.all;
  const c = client(ctx);
  let v: ConnectedAppsView | null;
  try { v = await available(ctx, () => connectedApps(c, { all })); } catch (e) { return failed(ctx, e); }
  if (!v) return 1;
  const apps = v.apps ?? [];
  if (json(ctx, { allowed: v.allowed, scopes_allowed: v.scopes_allowed ?? [], ...(all ? { all: true } : {}), apps })) return 0;
  io.out(switchLine(ctx, v, all ? scopeLabels(v.scopes_allowed ?? []) : words('oauthApps.setByOwner', 'cli')));
  if (!v.allowed) {
    const org = v.org?.name ?? '';
    io.out(`  ${ui.needs(words('oauthApps.offFor', 'cli', { org, owners: (v.owners ?? []).join(', ') }))}\n`);
    return 0;
  }
  if (!apps.length) { io.out(`  ${words('oauthApps.none', 'cli', { address: mcpAddress(v) })}\n`); return 0; }
  const me = ctx.cfg.email ?? '';
  const cols = [
    ...(all ? [{ head: 'PERSON', style: ui.white }] : []),
    { head: 'APP', style: ui.white }, { head: 'CAN' }, { head: 'CONNECTED', style: ui.grey }, { head: 'LAST USED', style: ui.grey }, { head: 'ID', style: ui.grey },
  ];
  const who = (a: ConnectedApp) => (a.email === me ? `${str(a.email)} ${words('oauthApps.you', 'cli')}` : `${str(a.email)}${a.role_label ? ` · ${a.role_label}` : ''}`);
  const rows = apps.map((a) => [...(all ? [who(a)] : []), str(a.app), scopeLabels(a.scopes ?? []), day(a.connected), ago(a.last_used), str(a.id)]);
  io.out(`${table(ui, cols, rows).join('\n')}\n`);
  if (all) io.out(`  ${ui.grey(words('oauthApps.count', 'cli', { connections: plural(apps.length, 'connection'), people: people(new Set(apps.map((a) => a.email)).size) }))}\n`);
  return 0;
}

/** Revoke one connection: yours by its app's name or id; an Owner or Admin anyone's by its id. Asks first. */
async function revoke(ctx: Ctx, args: string[]): Promise<number> {
  const { ui, io } = ctx;
  if (args.length !== 1) throw ctx.usage(usageOf('org apps revoke'));
  const [which] = args;
  const c = client(ctx);
  let v: ConnectedAppsView | null;
  try { v = await available(ctx, () => connectedApps(c)); } catch (e) { return failed(ctx, e); }
  if (!v) return 1;
  const own = v.apps ?? [];
  let target: ConnectedApp | undefined = own.find((a) => a.id === which);
  if (!target) {
    const named = own.filter((a) => a.app.toLowerCase() === which.toLowerCase());
    if (named.length > 1) { io.err(`${ui.fail(words('oauthApps.which', 'cli', { app: named[0].app, ids: named.map((a) => a.id).join(', ') }))}\n`); return 1; }
    target = named[0];
  }
  if (!target && v.can_see_all) {
    let everyone: ConnectedAppsView;
    try { everyone = await connectedApps(c, { all: true }); } catch (e) { return failed(ctx, e); }
    target = (everyone.apps ?? []).find((a) => a.id === which);
  }
  if (!target) { io.err(`${ui.fail(words('oauthApps.notFound', 'cli', { app: which }))}\n`); return 1; }
  const mine = !target.email || target.email === (ctx.cfg.email ?? '') || own.some((a) => a.id === target!.id);
  const question = mine ? words('oauthApps.revokeOwn', 'cli', { app: target.app }) : words('oauthApps.revokeOther', 'cli', { app: target.app, email: str(target.email) });
  if (!(await confirm(ctx, question, { no: words('oauthApps.notRevoked', 'cli') }))) return 1;
  let r;
  try { r = await revokeConnectedApp(c, target.id); } catch (e) { return failed(ctx, e); }
  if (json(ctx, r)) return 0;
  io.out(`  ${ui.ok(mine ? words('oauthApps.revoked', 'cli', { app: r.revoked.app }) : words('oauthApps.revokedOther', 'cli', { app: r.revoked.app, email: r.revoked.email }))}\n`);
  return 0;
}

/** The AI apps allowed switch: shown; `on` (with --scopes) or `off`, an Owner only (the server refuses anyone else). */
async function allowed(ctx: Ctx, args: string[]): Promise<number> {
  const { ui, io } = ctx;
  const USAGE = usageOf('org apps allowed');
  if (args.length > 1 || (args[0] !== undefined && args[0] !== 'on' && args[0] !== 'off')) throw ctx.usage(USAGE);
  const [to] = args;
  const typed = ctx.flags.scopes === undefined ? undefined : str(ctx.flags.scopes).split(',').map((s) => s.trim()).filter(Boolean);
  if (typed && to !== 'on') throw ctx.usage(USAGE);
  const bad = typed?.find((s) => !(OAUTH_SCOPES as readonly string[]).includes(s));
  if (bad !== undefined) throw ctx.usage(`${words('oauthApps.badScope', 'cli', { scope: bad, scopes: OAUTH_SCOPES.join(', ') })} ${USAGE}`);
  const c = client(ctx);
  let v: AiAppsView | null;
  try { v = await available(ctx, () => aiAppsAllowed(c)); } catch (e) { return failed(ctx, e); }
  if (!v) return 1;
  const org = v.org?.name ?? '';
  const now = v.scopes_allowed ?? [];
  if (to === undefined) {
    if (json(ctx, { allowed: v.allowed, scopes_allowed: now })) return 0;
    io.out(switchLine(ctx, v, scopeLabels(now)));
    if (!v.allowed) io.out(`  ${ui.grey(words('oauthApps.offHint', 'cli', { org }))}\n`);
    return 0;
  }
  const on = to === 'on';
  const sameScopes = !typed || [...new Set([...typed, 'account:read'])].sort().join() === [...now].sort().join();
  if (v.allowed === on && (!on || sameScopes)) {
    if (json(ctx, { allowed: v.allowed, scopes_allowed: now })) return 0;
    io.out(`  ${ui.grey(on ? words('oauthApps.alreadyOn', 'cli', { scopes: scopeLabels(now) }) : words('oauthApps.alreadyOff', 'cli'))}\n`);
    return 0;
  }
  // an Owner is asked; anyone else gets the server's refusal (nothing changes)
  if (v.can_change !== false && v.allowed !== on) {
    const q = on ? words('oauthApps.turnOnQuestion', 'cli', { org }) : words('oauthApps.turnOffQuestion', 'cli', { org, connections: plural(v.connections ?? 0, 'connection'), people: people(v.people ?? 0) });
    if (!(await confirm(ctx, q, { no: words('oauthApps.notChanged', 'cli') }))) return 1;
  }
  let r;
  try { r = await setAiAppsAllowed(c, on, typed); } catch (e) { return failed(ctx, e); }
  if (json(ctx, { allowed: r.allowed, scopes_allowed: r.scopes_allowed ?? [], ...(on ? {} : { removed: r.removed ?? 0 }) })) return 0;
  io.out(`  ${ui.ok(on ? words('oauthApps.turnedOn', 'cli', { scopes: scopeLabels(r.scopes_allowed ?? []) }) : words('oauthApps.turnedOff', 'cli', { removed: plural(r.removed ?? 0, 'connection') }))}\n`);
  return 0;
}
