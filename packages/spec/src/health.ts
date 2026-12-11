// Capability 29, Health: the one connection rule (the console's sidebar line) and the Engine page's Update and Licence
// words, for the server (GET /api/health?view=1), the console and `aka status`. Moved unchanged from the console
// (apps/harness shell/data.ts `hostedConnection`, `runtimeConnection`; settings/Engine.tsx `licenceText`, `isNewer`, the
// Update row).

import { words } from './words.js';

export interface Connection { ok: boolean; label: string }
/** what each service state is called, in the console's Services panel and in `aka status`. */
export const SERVICE_STATE_LABEL: Readonly<Record<'active' | 'unavailable' | 'setup', string>> = { active: words('health.service.active', 'console'), unavailable: words('health.service.unavailable', 'console'), setup: words('health.service.setup', 'console') };
/** the services that need attention (not active), in the report's order: what `aka status` lists under Connection. */
export function servicesNeedingAttention<T extends { state: string }>(report: { services: ReadonlyArray<T> } | null | undefined): T[] {
  return (report?.services ?? []).filter((x) => x.state !== 'active');
}
/** Hosted: what GET /api/services reports (each service's state). */
export interface ServicesFacts { place: string; services: ReadonlyArray<{ state: string }> }
/** Self-hosted: what GET /api/health reports about the runtime. */
export interface RuntimeFacts { builder?: boolean; agents?: number }
export interface LicenceFacts { required?: boolean; state: string; org?: string; expires?: string }

/** Hosted: where things run and whether each service is active. undefined: not answered yet; null: unreachable. */
export function hostedConnection(report: ServicesFacts | null | undefined): Connection {
  if (report === undefined) return { ok: true, label: 'Connecting…' };
  if (report === null) return { ok: false, label: 'Hosted · services unavailable' };
  const down = report.services.filter((x) => x.state === 'unavailable').length;
  const todo = report.services.filter((x) => x.state === 'setup').length;
  if (down) return { ok: false, label: `${report.place} · ${down} service${down === 1 ? '' : 's'} unavailable` };
  if (todo) return { ok: false, label: `${report.place} · ${todo} to set up` };
  return { ok: true, label: `${report.place} · all services active` };
}

/** Self-hosted: the runtime and its agents. undefined: not answered yet; null: unreachable. */
export function runtimeConnection(health: RuntimeFacts | null | undefined): Connection {
  if (health === undefined) return { ok: true, label: 'Connecting…' };
  if (health === null) return { ok: false, label: 'Runtime unreachable' };
  if (!health.builder) return { ok: false, label: 'Local runtime · engine bundle not installed' };
  return { ok: true, label: `Local runtime · ${health.agents} agent${health.agents === 1 ? '' : 's'}` };
}

/** "2026-10-02…" → "Oct 2"; anything unreadable as it is (the console's shortDate). */
function shortDate(iso: string | undefined): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return iso;
  return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** The Licence row. `hosted`: this console runs on the hosted service. */
export function licenceText(lic: LicenceFacts | undefined, hosted: boolean): string {
  if (!lic) return '…';
  if (lic.state === 'ok') return `Active · ${lic.org ?? ''}${lic.expires ? ` · expires ${shortDate(lic.expires)}, ${lic.expires.slice(0, 4)}` : ''}`;
  if (lic.state === 'not required') return hosted ? 'Not required · hosted by AgentKubeApp' : 'Not required (development)';
  return lic.state[0].toUpperCase() + lic.state.slice(1);
}

/** True when `latest` is a newer semver than `current`. */
export function isNewer(latest: string | null | undefined, current: string | undefined): boolean {
  if (!latest || !current) return false;
  const a = latest.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const b = current.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length, 3); i++) { const d = (a[i] || 0) - (b[i] || 0); if (d !== 0) return d > 0; }
  return false;
}

/** The Update row: "up to date · 0.1.0", "0.2.0 available", or why there is no version. `version` null: the runtime did
 *  not answer one. */
export function updateText(version: string | null | undefined, latest: string | null | undefined): string {
  if (!version) return words('health.noVersion', 'console');
  return isNewer(latest, version) ? words('gateway.latestAvailable', 'console', { latest: latest! }) : words('health.upToDate', 'console', { version });
}

/** Where the console runs, as `aka status` names it. */
export const modeLabel = (hosted: boolean) => (hosted ? 'hosted' : 'self-hosted');

// what a person is told when a service behind the console is down for a moment (a restart, crash recovery, a
// network blip). One wording for the console and the CLI; nothing internal (no host names, no driver errors).

/** A database call failed because the database can't be reached right now. */
export const STORE_UNAVAILABLE = "Your data can't be reached right now. Nothing is lost; refresh in a minute.";
/** A signed-in call whose sign-in (a CLI token, a session) can't be checked because accounts is down: not signed out. */
export const SIGNIN_UNAVAILABLE = "Your sign-in can't be checked right now. You're still signed in; try again in a minute.";
/** The services report's action line while the data can't be reached. */
export const DATA_UNAVAILABLE_ACTION = 'Your data is safe. This usually clears within a minute; refresh to check.';
/** The services report's action line while accounts (sign-in, teams, roles) can't be reached. */
export const ACCOUNTS_UNAVAILABLE_ACTION = "Sign-in and team details can't be checked right now. Refresh in a minute.";

const STORE_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'ECONNRESET', 'EHOSTUNREACH', '57P01', '57P02', '57P03', '08000', '08001', '08003', '08006']);
const STORE_TEXT = /connection terminated|the database system is (starting up|in recovery mode|shutting down|not yet accepting connections)|connect ECONNREFUSED|getaddrinfo (ENOTFOUND|EAI_AGAIN)|Connection terminated unexpectedly/i;

/** The error is the database being unreachable (not a bug in the request): answer 503 with STORE_UNAVAILABLE. */
export function isStoreUnavailable(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  if (typeof code === 'string' && STORE_CODES.has(code)) return true;
  const message = (err as { message?: unknown }).message;
  return typeof message === 'string' && STORE_TEXT.test(message);
}
