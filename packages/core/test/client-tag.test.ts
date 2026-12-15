// The client tag: every call the SDK makes (JSON, text, bytes, event streams, the organization-list retry) carries
// `x-agentkubeapp-client: sdk/<version>` unless the app names itself; the browser's fetch transport sends the tag it is
// given; the terminal sign-in's token call carries the CLI's tag. A call without the tag reads as unknown.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TELEMETRY_CLIENT_HEADER, parseTelemetryClient } from '@agentkubeapp/spec';
import { AgentKubeApp } from '../src/api.js';
import { browserSignIn } from '../src/auth.js';
import { Client } from '../src/client.js';
import { createFetchTransport, routes as R } from '../src/http/index.js';
import { CLI_SIGNIN_CLIENT, CORE_VERSION, SDK_CLIENT } from '../src/version.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

/** A fetch that keeps each call's tag and answers with `answer()` (JSON 200 unless given). */
function recorder(answer: () => Response = () => new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } })) {
  const tags: Array<string | null> = [];
  const f = vi.fn(async (_u: string | URL | Request, init?: RequestInit) => { tags.push(new Headers(init?.headers).get(TELEMETRY_CLIENT_HEADER)); return answer(); });
  return { tags, fetch: f as unknown as typeof fetch };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('client tag', () => {
  it('the header is the shared one and the version is the package\'s', () => {
    expect(TELEMETRY_CLIENT_HEADER).toBe('x-agentkubeapp-client');
    expect(CORE_VERSION).toBe(pkg.version);
    expect(SDK_CLIENT).toBe(`sdk/${pkg.version}`);
    expect(CLI_SIGNIN_CLIENT).toBe(`cli/${pkg.version}`);
    expect(parseTelemetryClient(SDK_CLIENT)).toEqual({ surface: 'sdk', version: pkg.version });
  });

  it('the SDK sends sdk/<version> on JSON, text, bytes and stream calls', async () => {
    const r = recorder();
    const c = new Client({ base: 'https://aka.test', token: 't', fetch: r.fetch });
    await c.request('GET', '/api/agents');
    await c.requestText('POST', '/api/policy/import', '# p', 'text/markdown');
    await c.requestBytes('GET', '/api/files/x');
    const s = recorder(() => new Response('data: {"type":"done"}\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    await new Client({ base: 'https://aka.test', fetch: s.fetch }).stream('POST', '/api/sessions/s1/messages', { text: 'hi' }, () => undefined);
    expect([...r.tags, ...s.tags]).toEqual([SDK_CLIENT, SDK_CLIENT, SDK_CLIENT, SDK_CLIENT]);
  });

  it('the shared routes through the SDK carry it, the organization-list retry and another project too', async () => {
    let n = 0;
    const r = recorder(() => (n++ === 0
      ? new Response(JSON.stringify({ error: 'forbidden', need: { area: 'agents' } }), { status: 403, headers: { 'content-type': 'application/json' } })
      : new Response('{"agents":[]}', { status: 200, headers: { 'content-type': 'application/json' } })));
    const c = new Client({ base: 'https://aka.test', token: 't', project: 'p1', fetch: r.fetch });
    await R.agents(c, { allProjects: true });
    await R.agents(c, { project: 'p2' });
    expect(r.tags).toEqual([SDK_CLIENT, SDK_CLIENT, SDK_CLIENT]);
    expect(c.withProject('p3').client).toBe(SDK_CLIENT);
  });

  it('an app using the SDK may name itself; AgentKubeApp passes it on', async () => {
    const r = recorder();
    const sdk = new AgentKubeApp({ base: 'https://aka.test', token: 't', fetch: r.fetch, client: 'desktop/1.4.0' });
    await sdk.client.request('GET', '/api/agents');
    await sdk.client.withProject('p').request('GET', '/api/agents');
    expect(r.tags).toEqual(['desktop/1.4.0', 'desktop/1.4.0']);
    expect(parseTelemetryClient(r.tags[0])).toEqual({ surface: 'desktop', version: '1.4.0' });
  });

  it('the browser transport sends the tag it is given, never over one the headers carry, and none when not given', async () => {
    const tags: Array<string | null> = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit = {}) => { tags.push(new Headers(init.headers).get(TELEMETRY_CLIENT_HEADER)); return new Response('{}', { status: 200 }); }));
    await R.agents(createFetchTransport({ base: () => '', headers: () => ({}), client: () => 'console/0.1.0' }));
    await R.agents(createFetchTransport({ base: () => '', headers: () => ({ [TELEMETRY_CLIENT_HEADER]: 'mobile/2.0.0' }), client: () => 'console/0.1.0' }));
    await R.agents(createFetchTransport({ base: () => '', headers: () => ({}) }));
    expect(tags).toEqual(['console/0.1.0', 'mobile/2.0.0', null]);
    // an old client (no tag) reads as unknown
    expect(parseTelemetryClient(tags[2])).toEqual({ surface: 'unknown', version: 'unknown' });
  });

  it('the terminal sign-in\'s token call carries the CLI\'s tag (or the one given)', async () => {
    for (const given of [undefined, 'cli/9.9.9']) {
      const r = recorder(() => new Response(JSON.stringify({ token: 'tok', org: 'acme', email: 'a@acme.test' }), { status: 200, headers: { 'content-type': 'application/json' } }));
      await browserSignIn({
        base: 'https://aka.test', mode: 'signin', publicKey: 'A'.repeat(43), device: 'box', fetch: r.fetch, ...(given ? { client: given } : {}),
        open: async (u) => { const q = new URL(u).searchParams; await fetch(`http://127.0.0.1:${q.get('cli')}/callback?code=c&state=${q.get('state')}`); },
      });
      expect(r.tags).toEqual([given ?? CLI_SIGNIN_CLIENT]);
    }
  });
});
