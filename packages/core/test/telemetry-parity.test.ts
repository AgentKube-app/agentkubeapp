// Feature telemetry parity: every route the SDK, the CLI and the console can call is a feature with an area, so it is
// counted the day it exists. Each routes.ts function is called through a recording transport and its request matched to
// the feature table (spec telemetry.ts); a route added to routes.ts without a feature fails here.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { RELEASE_ROUTES, TELEMETRY_AREAS, TELEMETRY_COMMANDS, TELEMETRY_EVENT_FEATURE_MAX, TELEMETRY_EVENT_FEATURE_RE, TELEMETRY_FEATURES, TELEMETRY_SCREENS, telemetryAreaOf, telemetryEventsOf, telemetryFeatureOf } from '@agentkubeapp/spec';
import * as R from '../src/http/routes.js';
import type { Transport } from '../src/http/transport.js';

type Sent = { method: string; path: string };
const recorder = (): Transport & { sent: Sent[] } => {
  const sent: Sent[] = [];
  return { sent, call: async (method, path) => { sent.push({ method, path }); return null as never; } };
};

/** The arguments a function needs to make a real-looking request (the rest get plain words). */
const ARGS: Record<string, unknown[][]> = {
  setAgentSchedule: [['agent', 's1', 'pause'], ['agent', 's1', 'resume']],
  galleryTemplateAction: [['acme', 't1', 'unpublish'], ['acme', 't1', 'hide'], ['acme', 't1', 'show']],
  decideGallerySubmission: [['acme', 's1', 'approve', 'ok'], ['acme', 's1', 'reject', 'no']],
  memoryProposal: [['agent', 'p1', 'accept']],
};
/** The organization functions take the route prefix first: both the one route shape and the hosted account routes. */
const PREFIXED = ['orgMembers', 'inviteOrgMember', 'updateOrgMember', 'removeOrgMember', 'orgGroups', 'orgGroup', 'createOrgGroup', 'updateOrgGroup', 'deleteOrgGroup', 'projectRoles', 'setProjectRole', 'removeProjectRole', 'syncOrgGroups'];
for (const fn of PREFIXED) ARGS[fn] = [[R.ORG_PATH, 'v1', 'v2', 'v3', 'v4'], [R.accountPath('acme', ''), 'v1', 'v2', 'v3', 'v4']];
/** The functions that build a path (streams, downloads) instead of calling: the method each path is used with. */
const PATHS: Record<string, string> = {
  accountPath: '', filePath: 'GET', previewFilePath: 'GET', sessionPath: 'GET', sessionMessagesPath: 'POST', sessionApprovalPath: 'POST', sessionEventsPath: 'GET',
  sessionFilePath: 'GET', sessionFilesZipPath: 'GET', sessionFileViewPath: 'GET', builderSessionPath: 'GET', builderMessagesPath: 'POST', auditExportPath: 'GET',
};

/** Every request each routes.ts function makes. */
async function requestsOf(name: string, fn: (...a: unknown[]) => unknown): Promise<Sent[]> {
  if (name in PATHS) {
    if (!PATHS[name]) return [];
    return [{ method: PATHS[name], path: String(fn('v1', 'v2', 'v3')) }];
  }
  const out: Sent[] = [];
  for (const args of ARGS[name] ?? [['v1', 'v2', 'v3', 'v4', 'v5']]) {
    const t = recorder();
    await fn(t, ...args);
    out.push(...t.sent);
  }
  return out;
}

const FUNCTIONS = Object.entries(R).filter((e): e is [string, (...a: unknown[]) => unknown] => typeof e[1] === 'function');

describe('telemetry parity: routes.ts → feature → area', () => {
  it('finds the route functions', () => {
    expect(FUNCTIONS.length).toBeGreaterThan(200);
  });
  for (const [name, fn] of FUNCTIONS) {
    it(name, async () => {
      const sent = await requestsOf(name, fn);
      if (!(name in PATHS)) expect(sent.length, `${name} made no request`).toBeGreaterThan(0);
      for (const s of sent) {
        const feature = telemetryFeatureOf(s.method, s.path);
        expect(feature, `${name}: ${s.method} ${s.path} has no feature id (add it to TELEMETRY_FEATURES)`).not.toBeNull();
        expect(TELEMETRY_AREAS, `${feature?.id} has no area`).toContain(telemetryAreaOf(feature!.id));
      }
    });
  }
  it('every release route is a feature', () => {
    for (const r of RELEASE_ROUTES) expect(telemetryFeatureOf(r.method, r.path.replace(/:[A-Za-z]+/g, 'v1'))?.id, r.id).toBe(r.id);
  });
  it('the events route is POST /api/telemetry', async () => {
    const t = recorder();
    await R.telemetryEvents(t, { events: [{ feature: 'cmd:help' }] });
    expect(t.sent).toEqual([{ method: 'POST', path: '/api/telemetry' }]);
  });
  it('the screen and command ids are listed once, well formed, each with an area', () => {
    const ids = [...TELEMETRY_SCREENS, ...TELEMETRY_COMMANDS].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const x of TELEMETRY_SCREENS) expect(x.id, x.id).toMatch(/^screen:/);
    for (const x of TELEMETRY_COMMANDS) expect(x.id, x.id).toMatch(/^cmd:/);
    for (const id of ids) {
      expect(id, id).toMatch(TELEMETRY_EVENT_FEATURE_RE);
      expect(id.length, id).toBeLessThanOrEqual(TELEMETRY_EVENT_FEATURE_MAX);
      expect(TELEMETRY_AREAS, id).toContain(telemetryAreaOf(id));
    }
  });
  it('a screen or command id is never a route id, and the events route keeps only screens and commands', () => {
    const routeIds = new Set(TELEMETRY_FEATURES.map((f) => f.id));
    for (const x of [...TELEMETRY_SCREENS, ...TELEMETRY_COMMANDS]) expect(routeIds.has(x.id), x.id).toBe(false);
    const screen = TELEMETRY_SCREENS[0].id;
    const command = TELEMETRY_COMMANDS[0].id;
    expect(telemetryEventsOf({ events: [{ feature: screen }, { feature: command, count: 2 }, { feature: TELEMETRY_FEATURES[0].id }, { feature: 'screen:agent.someone-s-agent' }] }))
      .toEqual([{ feature: screen, count: 1 }, { feature: command, count: 2 }]);
  });
});

// ---- one sender: the events route is called only by the one tracker ---------------------------------------------------------
const SRC = fileURLToPath(new URL('../src/', import.meta.url));
function sources(dir = SRC): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return sources(p);
    return /\.ts$/.test(f) ? [p] : [];
  });
}
describe('telemetry parity: one sender', () => {
  it('no SDK file calls the events route except the tracker (and routes.ts, which defines it)', () => {
    const files = sources();
    expect(files.length).toBeGreaterThan(20);
    const callers = files.filter((f) => /\btelemetryEvents\(|'\/api\/telemetry'/.test(readFileSync(f, 'utf8'))).map((f) => f.slice(SRC.length).split(sep).join('/'));
    expect(callers.filter((f) => f !== 'http/routes.ts' && f !== 'http/telemetry.ts')).toEqual([]);
  });
});
