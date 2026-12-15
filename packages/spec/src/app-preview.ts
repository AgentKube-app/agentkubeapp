// App preview: an app an agent built, running on the gateway and shown at one local address,
// http://localhost:8800/<org>/<agent>/<id>/. The words, the gateway's start-command addition and how a conversation's tool
// results carry the address, shared by the gateway, the console and the CLI.

import { words } from './words.js';

/** The gateway's one port for app previews inside the container, and the machine's port when none is chosen. */
export const APP_PREVIEW_PORT = 8800;
/** The variable that turns the gateway's preview router on; its value is the address a browser uses. */
export const APP_PREVIEW_ENV = 'AGENTKUBEAPP_PREVIEW_LOCAL';
/** The address a browser on the gateway's own machine uses (the default port). */
export const APP_PREVIEW_LOCAL_URL = `http://localhost:${APP_PREVIEW_PORT}`;
/** The address a browser on the gateway's own machine uses, for the port chosen on that machine. */
export const appPreviewLocalUrl = (port: number = APP_PREVIEW_PORT) => `http://localhost:${port}`;

/** The ports a person may choose for the gateway on their machine: no privileged port (below 1024). */
export const GATEWAY_PORT_RANGE = { min: 1024, max: 65535 } as const;
/** The chosen port as a number, or the one message every surface shows when it isn't one (a whole number in the range).
 *  Takes a number, or the text typed after --port or sent in a request. */
export function gatewayPortOf(v: unknown): number | string {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < GATEWAY_PORT_RANGE.min || n > GATEWAY_PORT_RANGE.max) return words('gateway.portBad', 'cli', { min: GATEWAY_PORT_RANGE.min, max: GATEWAY_PORT_RANGE.max });
  return n;
}
/** What the gateway sets in a tool run's environment: the path the app must serve under, /<org>/<agent>/<id>/. */
export const APP_PREVIEW_BASE_ENV = 'AGENTKUBEAPP_PREVIEW_BASE';
/** How long a server app is kept running after its tool call, by default and at most (minutes). */
export const APP_PREVIEW_MINUTES = { default: 30, max: 120 } as const;

/** The gateway start command's addition: the machine's port (8800 unless one is chosen), bound to this machine only, to the
 *  gateway's 8800 inside the container, and the variable with the address a browser uses. Not on a shared network
 *  namespace (`--network container:…`), where Docker refuses a published port. A port outside the range throws. */
export function appPreviewRunArgs(sharedNet: boolean, port: number = APP_PREVIEW_PORT): string[] {
  if (sharedNet) return [];
  const p = gatewayPortOf(port);
  if (typeof p === 'string') throw new Error(p);
  return ['-p', `127.0.0.1:${p}:${APP_PREVIEW_PORT}`, '-e', `${APP_PREVIEW_ENV}=${appPreviewLocalUrl(p)}`];
}

/** The console's and the CLI's words. */
export const APP_PREVIEW_WORDS = {
  title: 'App preview',
  back: 'Back',
  reload: 'Reload',
  newTab: 'Open in new tab',
  none: 'No app preview in this conversation yet. An agent with the App preview skill shows its app here after it builds it.',
  local: 'Local',
  note: 'Opens on the machine that runs the gateway.',
} as const;

export interface AppPreview { localUrl: string; expires?: string; minutes?: number; tool?: string }

/** A preview address as the gateway answers it: http(s), the path /<org>/<agent>/<id>/. */
const PREVIEW_URL = /^https?:\/\/[^/\s]+\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/[A-Za-z0-9_-]{16,64}\/$/;
export const isAppPreviewUrl = (u: unknown): u is string => typeof u === 'string' && PREVIEW_URL.test(u);

function previewOf(o: { localUrl?: unknown; expires?: unknown; minutes?: unknown }, tool?: unknown): AppPreview | undefined {
  if (!isAppPreviewUrl(o.localUrl)) return undefined;
  return {
    localUrl: o.localUrl,
    ...(typeof o.expires === 'string' ? { expires: o.expires } : {}),
    ...(typeof o.minutes === 'number' && Number.isFinite(o.minutes) ? { minutes: o.minutes } : {}),
    ...(typeof tool === 'string' ? { tool } : {}),
  };
}

/** The newest app preview among a conversation's tool results (oldest first), or undefined. A result carries one as
 *  `localUrl` (the App preview skill's tool answers it). */
export function latestAppPreview(results: unknown): AppPreview | undefined {
  if (!Array.isArray(results)) return undefined;
  for (let i = results.length - 1; i >= 0; i--) {
    const r = results[i] as { skill?: unknown; result?: unknown; error?: unknown } | null;
    if (!r || typeof r !== 'object' || r.error) continue;
    let v = r.result;
    if (typeof v === 'string') {
      const text = v;
      if (!/^\s*\{/.test(text)) continue;
      try { v = JSON.parse(text); } catch {
        // a shortened result: the address itself is still there
        const m = /"localUrl"\s*:\s*"([^"]+)"/.exec(text);
        const p = m ? previewOf({ localUrl: m[1] }, r.skill) : undefined;
        if (p) return p;
        continue;
      }
    }
    if (!v || typeof v !== 'object') continue;
    const p = previewOf(v as Record<string, unknown>, r.skill);
    if (p) return p;
  }
  return undefined;
}

/** A conversation's newest app preview, as GET /api/sessions/:id answers it (`appPreview`), else from its tool results
 *  (`actionResults`, when the answer has them). The console and the CLI both read it here. */
export function conversationAppPreview(s: unknown): AppPreview | undefined {
  if (!s || typeof s !== 'object') return undefined;
  const o = s as { appPreview?: unknown; actionResults?: unknown };
  if (o.appPreview && typeof o.appPreview === 'object') {
    const a = o.appPreview as Record<string, unknown>;
    const p = previewOf(a, a.tool);
    if (p) return p;
  }
  return latestAppPreview(o.actionResults);
}

/** A link a person may open from a message: http or https only (never javascript:, data: or anything else). */
export function safeLinkHref(href: unknown): string | undefined {
  if (typeof href !== 'string') return undefined;
  const h = href.trim();
  if (!/^https?:\/\//i.test(h)) return undefined;
  try { const u = new URL(h); return u.protocol === 'http:' || u.protocol === 'https:' ? h : undefined; } catch { return undefined; }
}

/** The app preview a clicked link shows, when the link is this conversation's app preview: the same origin and path
 *  prefix as its `localUrl`, or an /<org>/<agent>/<id>/ address on the same preview base (a newer preview). */
export function appPreviewForLink(href: unknown, preview: AppPreview | undefined): AppPreview | undefined {
  const h = safeLinkHref(href);
  if (!h || !preview) return undefined;
  let link: URL; let base: URL;
  try { link = new URL(h); base = new URL(preview.localUrl); } catch { return undefined; }
  if (link.origin !== base.origin) return undefined;
  if (link.pathname.startsWith(base.pathname)) return link.href === base.href ? preview : { ...preview, localUrl: link.href };
  const m = /^\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/[A-Za-z0-9_-]{16,64}\//.exec(link.pathname);
  if (!m) return undefined;
  return { localUrl: link.href, ...(preview.tool ? { tool: preview.tool } : {}) };
}
