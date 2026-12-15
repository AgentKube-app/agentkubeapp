// Feature telemetry: the table is whole and unambiguous, every release route has its feature, and the small rules (the
// client tag, a request's feature, a feature's area, the events body, outcome and speed) read the same on every side.
import { describe, expect, it } from 'vitest';
import {
  RELEASE_ROUTES, TELEMETRY_AREAS, TELEMETRY_CLIENT_HEADER, TELEMETRY_COMMANDS, TELEMETRY_EVENT_COUNT_MAX, TELEMETRY_EVENT_FEATURE_RE, TELEMETRY_EVENTS_FEATURE, TELEMETRY_EVENTS_MAX,
  TELEMETRY_EVENTS_PATH, TELEMETRY_FEATURES, TELEMETRY_HEARTBEAT_SCHEMA, TELEMETRY_HEARTBEAT_SCHEMAS_ACCEPTED, TELEMETRY_ROUTE_FEATURE_RE, TELEMETRY_SCREENS,
  isTelemetryEventFeature, parseTelemetryClient, telemetryAreaOf, telemetryClientValue, telemetryEventsOf, telemetryFeatureOf, telemetryOn, telemetryOutcomeOf,
  telemetryPathOf, telemetrySpeedOf,
} from '../src/index.js';

describe('the feature table', () => {
  it('one id per route, ids well formed, one area per id', () => {
    const keys = TELEMETRY_FEATURES.map((x) => `${x.method} ${x.path}`);
    expect(new Set(keys).size).toBe(keys.length);
    const areaOf = new Map<string, string>();
    for (const x of TELEMETRY_FEATURES) {
      expect(x.id, x.id).toMatch(TELEMETRY_ROUTE_FEATURE_RE);
      expect(TELEMETRY_AREAS, x.id).toContain(x.area);
      expect(x.path.startsWith('/api'), x.path).toBe(true);
      if (areaOf.has(x.id)) expect(areaOf.get(x.id), x.id).toBe(x.area);
      areaOf.set(x.id, x.area);
    }
  });
  it('every route matches itself (no template hides another)', () => {
    for (const x of TELEMETRY_FEATURES) {
      const url = x.path.replace(/:[A-Za-z]+/g, 'v1').replace(/\*$/, 'a/b.md');
      expect(telemetryFeatureOf(x.method, url), `${x.method} ${x.path}`).toEqual(x);
    }
  });
  it('every release route has its feature, under the same id', () => {
    for (const r of RELEASE_ROUTES) {
      const url = r.path.replace(/:[A-Za-z]+/g, 'v1');
      expect(telemetryFeatureOf(r.method, url)?.id, r.id).toBe(r.id);
    }
  });
  it('the events route is in the table', () => {
    expect(telemetryFeatureOf('POST', TELEMETRY_EVENTS_PATH)?.id).toBe(TELEMETRY_EVENTS_FEATURE);
  });
});

describe('a request\'s feature', () => {
  it('the most literal template wins', () => {
    expect(telemetryFeatureOf('POST', '/api/connector/pairing?repair=1')?.id).toBe('gateway.pairing');
    expect(telemetryFeatureOf('DELETE', '/api/connector/gw-1')?.id).toBe('gateway.disconnect');
    expect(telemetryFeatureOf('GET', '/api/deploy/targets')?.id).toBe('deploy.targets');
    expect(telemetryFeatureOf('GET', '/api/deploy/aci?port=8080')?.id).toBe('deploy.render');
    expect(telemetryFeatureOf('POST', '/api/org/groups/sync')?.id).toBe('group.sync');
  });
  it('the hosted forms are the same route', () => {
    expect(telemetryPathOf('/console/api/account/orgs/acme/members?x=1')).toBe('/api/org/members');
    expect(telemetryFeatureOf('GET', '/api/account/orgs/acme/members')?.id).toBe('member.list');
    expect(telemetryFeatureOf('GET', '/console/api/agents')?.id).toBe('agents.list');
    expect(telemetryFeatureOf('PUT', '/api/account/orgs/acme')?.id).toBe('org.update');
  });
  it('the hosted widget and embedded builder routes are the same route', () => {
    expect(telemetryPathOf('/chat/acme/api/sessions/s1/messages?x=1')).toBe('/api/sessions/s1/messages');
    expect(telemetryFeatureOf('POST', '/chat/acme/api/sessions')?.id).toBe('chat.create');
    expect(telemetryFeatureOf('GET', '/chat/acme/api/inbox')?.id).toBe('inbox.list');
    expect(telemetryFeatureOf('POST', '/builder/acme/api/builder/sessions/b1/messages')?.id).toBe('builder.message');
    expect(telemetryFeatureOf('POST', '/builder/acme/api/builder/token')?.id).toBe('builder.token');
    // only the API under them: the chat page and the scripts are not features
    expect(telemetryFeatureOf('GET', '/chat/acme/chat/support')).toBeNull();
    expect(telemetryFeatureOf('GET', '/builder/acme/builder.js')).toBeNull();
  });
  it('a repository path is one feature, whatever its depth', () => {
    expect(telemetryFeatureOf('GET', '/api/files/agents/a/AGENT.md?view=1')?.id).toBe('repository.file');
    expect(telemetryFeatureOf('POST', '/api/files/apply')?.id).toBe('repository.apply');
  });
  it('an unknown route has none', () => {
    expect(telemetryFeatureOf('GET', '/api/nothing-here')).toBeNull();
    expect(telemetryFeatureOf('PATCH', '/api/agents')).toBeNull();
  });
});

describe('client-only features and areas', () => {
  it('only listed screen and command ids, never a free-form one', () => {
    for (const ok of ['screen:knowledge', 'screen:settings.models', 'cmd:help', 'cmd:sso.steps', 'screen:deploy.environments']) expect(isTelemetryEventFeature(ok), ok).toBe(true);
    for (const bad of ['agents.list', 'screen:', 'screen:Audit', 'screen:agent.my-secret-agent', 'cmd:init', 'screen:audit', 'screen:settings.sso', 'click:x', `screen:${'a'.repeat(80)}`]) expect(isTelemetryEventFeature(bad), bad).toBe(false);
    for (const x of [...TELEMETRY_SCREENS, ...TELEMETRY_COMMANDS]) expect(x.id, x.id).toMatch(TELEMETRY_EVENT_FEATURE_RE);
  });
  it('the area of each kind', () => {
    expect(telemetryAreaOf('gateway.deploy')).toBe('deploy');
    expect(telemetryAreaOf('screen:knowledge')).toBe('knowledge');
    expect(telemetryAreaOf('screen:deploy.environments')).toBe('environments');
    expect(telemetryAreaOf('cmd:help')).toBe('settings');
    expect(telemetryAreaOf('nope')).toBeNull();
  });
  it('the server reads an events body: listed ids only, counts bounded, no client time', () => {
    expect(telemetryEventsOf({ events: [
      { feature: 'screen:knowledge' }, { feature: 'agents.list' }, { feature: 'screen:agent.acme-bot' }, { feature: 'cmd:help', count: 3.7 },
      { feature: 'cmd:config', count: 10_000_000 }, { feature: 'cmd:version', count: 0 }, { feature: 'screen:inbox', at: '2001-01-01T00:00:00Z' },
    ] })).toEqual([{ feature: 'screen:knowledge', count: 1 }, { feature: 'cmd:help', count: 3 }, { feature: 'cmd:config', count: TELEMETRY_EVENT_COUNT_MAX }, { feature: 'screen:inbox', count: 1 }]);
    expect(telemetryEventsOf({ events: Array.from({ length: TELEMETRY_EVENTS_MAX + 10 }, () => ({ feature: 'cmd:help' })) })).toHaveLength(TELEMETRY_EVENTS_MAX);
    for (const junk of [null, 'x', 42, {}, { events: 'x' }, { events: [null, 1, 'screen:knowledge'] }]) expect(telemetryEventsOf(junk)).toEqual([]);
  });
});

describe('the client tag, outcome, speed, on/off', () => {
  it('reads the tag, and anything else as unknown', () => {
    expect(TELEMETRY_CLIENT_HEADER).toBe('x-agentkubeapp-client');
    expect(parseTelemetryClient(telemetryClientValue('cli', '0.3.0'))).toEqual({ surface: 'cli', version: '0.3.0' });
    expect(parseTelemetryClient('console/1.2.3-rc.1')).toEqual({ surface: 'console', version: '1.2.3-rc.1' });
    expect(parseTelemetryClient('robot/1.0')).toEqual({ surface: 'unknown', version: 'unknown' });
    expect(parseTelemetryClient('sdk/<script>')).toEqual({ surface: 'sdk', version: 'unknown' });
    expect(parseTelemetryClient(undefined)).toEqual({ surface: 'unknown', version: 'unknown' });
  });
  it('outcome and speed buckets', () => {
    expect([200, 204, 304, 401, 403, 429, 400, 404, 500, 0].map(telemetryOutcomeOf)).toEqual(['ok', 'ok', 'ok', 'refused', 'refused', 'refused', 'error', 'error', 'error', 'error']);
    expect([telemetrySpeedOf(120), telemetrySpeedOf(2000)]).toEqual(['fast', 'slow']);
  });
  it('on unless staff turned it off; schema 2 still accepted', () => {
    expect([telemetryOn(undefined), telemetryOn({}), telemetryOn({ featureTelemetry: true }), telemetryOn({ featureTelemetry: false })]).toEqual([true, true, true, false]);
    expect(TELEMETRY_HEARTBEAT_SCHEMA).toBe(3);
    expect(TELEMETRY_HEARTBEAT_SCHEMAS_ACCEPTED).toEqual([2, 3]);
  });
});
