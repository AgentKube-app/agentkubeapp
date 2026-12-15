// The SDK's ALM, deploy, change, audit, Protected and scoped-grant functions on the shared routes, and
// the typed refusal (DeployRefusedError, an ApiError with the refusal code), against a stand-in fetch.
import { describe, expect, it } from 'vitest';
import {
  AgentKubeApp, ApiError, DeployRefusedError, addGateway, almConnect, almConnectUrl, almProviders, audit, auditExport, connectProjectRepo, connectProjectRepository, deployFinished, deployGateway, deployRefusalOf,
  disconnectAlm, gatewayDeploy, gatewayDeploys, protectEnvironment, rollbackGateway, setMemberRoles, unprotectEnvironment, updateGateway, updateGroup,
} from '../src/index.js';
import { gatewayIdOf } from '../src/api-deploys.js'; // internal: how every deploy call finds the gateway

const GW = { id: 'gw-1234567890abcdef', label: 'acme-prod', version: '0.2.1', state: 'online', lastSeen: null, created: '', tools: [] };

/** A stand-in API: answers by "METHOD /path" (status, body); records every call. */
function server(answers: Record<string, [number, unknown]>) {
  const calls: Array<{ method: string; path: string; query: string; body?: unknown }> = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const method = init.method ?? 'GET';
    calls.push({ method, path: u.pathname, query: u.search, ...(init.body ? { body: JSON.parse(String(init.body)) } : {}) });
    const [status, body] = answers[`${method} ${u.pathname}`] ?? [404, { error: 'no route' }];
    if (body instanceof Uint8Array) return new Response(body, { status });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof globalThis.fetch;
  return { calls, aka: new AgentKubeApp({ base: 'http://localhost:1', fetch }) };
}
const withGateway = (more: Record<string, [number, unknown]>) => ({ 'GET /api/connector': [200, { available: true, max: 3, connectors: [GW] }] as [number, unknown], ...more });

describe('ALM providers', () => {
  it('almProviders, almConnectUrl, disconnectAlm', async () => {
    const { calls, aka } = server({
      'GET /api/alm/providers': [200, { providers: [{ id: 'github', name: 'GitHub', connected: false }] }],
      'POST /api/alm/github/connect': [200, { url: 'https://github.com/apps/x/installations/new' }],
      'DELETE /api/alm/github': [200, { ok: true }],
    });
    expect((await almProviders(aka)).providers.map((p) => p.id)).toEqual(['github']);
    expect(await almConnectUrl(aka, 'github')).toBe('https://github.com/apps/x/installations/new');
    expect(await disconnectAlm(aka, 'github')).toEqual({ ok: true });
    await almConnectUrl(aka, 'github', { returnTo: 'https://agentkube.app/settings/deployment' });
    expect(calls.at(-1)).toMatchObject({ method: 'POST', path: '/api/alm/github/connect', body: { returnTo: 'https://agentkube.app/settings/deployment' } });
    expect(calls[1].body).toBeUndefined();
    calls.pop();
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /api/alm/providers', 'POST /api/alm/github/connect', 'DELETE /api/alm/github']);
  });
  it('almConnect: the whole connect answer, the server\'s why included', async () => {
    const { aka } = server({ 'POST /api/alm/github/connect': [200, { url: 'https://github.com/apps/x/installations/new', why: 'the server\'s words' }] });
    expect(await almConnect(aka, 'github')).toEqual({ url: 'https://github.com/apps/x/installations/new', why: 'the server\'s words' });
  });
});

describe('deployGateway and the refusal', () => {
  it('resolves the gateway by label, id or id prefix, and sends the contract body', async () => {
    const { calls, aka } = server(withGateway({ [`POST /api/connector/${GW.id}/deploy`]: [200, { deploy: { id: 'd1', status: 'waiting_for_approval' } }] }));
    const d = await deployGateway(aka, 'acme-prod', { env: 'prod', override: { reason: 'Hotfix OPS-311' } });
    expect(d.status).toBe('waiting_for_approval');
    expect(calls.at(-1)).toMatchObject({ method: 'POST', path: `/api/connector/${GW.id}/deploy`, body: { environment: 'prod', override: { reason: 'Hotfix OPS-311' } } });
    expect(await gatewayIdOf(aka, GW.id)).toBe(GW.id);
    expect(await gatewayIdOf(aka, GW.id.slice(0, 12))).toBe(GW.id);
    await expect(gatewayIdOf(aka, 'nope')).rejects.toThrow('No paired gateway nope.');
  });

  it('a 403 with a refusal throws DeployRefusedError: an ApiError with status, the words and the code', async () => {
    const body = { error: 'Start deploy · you opened or wrote this change; another Release manager or an Admin starts prod', refusal: 'builder_cannot_deploy' };
    const { aka } = server(withGateway({ [`POST /api/connector/${GW.id}/deploy`]: [403, body] }));
    const e = await deployGateway(aka, 'acme-prod', { env: 'prod' }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(DeployRefusedError);
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({ status: 403, refusal: 'builder_cannot_deploy', message: body.error, body });
    expect(deployRefusalOf(e)).toBe('builder_cannot_deploy');
    expect(deployRefusalOf(new ApiError(403, 'x', { refusal: 'made_up' }))).toBeUndefined();
  });
});

describe('the server\'s commands and why are handed back (not dropped)', () => {
  const why = 'AgentKube can\'t add its check to a protected environment itself: an Owner or Admin runs this line once.';
  it('deployGateway: the deploy with the answer\'s commands and why', async () => {
    const { aka } = server(withGateway({ [`POST /api/connector/${GW.id}/deploy`]: [200, { deploy: { id: 'd1', environment: 'prod', status: 'waiting_for_approval' }, commands: ['gh api -X POST repos/acme/infra/environments/prod/deployment_protection_rules -f integration_id=1'], why }] }));
    const d = await deployGateway(aka, 'acme-prod', { env: 'prod' });
    expect(d).toMatchObject({ id: 'd1', status: 'waiting_for_approval', commands: ['gh api -X POST repos/acme/infra/environments/prod/deployment_protection_rules -f integration_id=1'], why });
  });
  it('addGateway with via: the same body as the console, the whole answer back (a cloud target too)', async () => {
    const answer = { code: 'c1', expiresAt: 1, files: [{ path: '.github/workflows/agentkubeapp-gateway.yml', content: 'x' }], setupCommands: ['az ad app create'], commands: ['gh secret set X'], why, change: { id: '7', url: 'https://github.com/acme/infra/pull/7' } };
    const { calls, aka } = server({ 'POST /api/connector/pairing': [200, answer] });
    const body = { image: 'standard' as const, target: 'aci' as const, via: 'github', name: 'acme-prod', alm: { repo: 'acme/infra', branch: 'main', environments: ['dev', 'prod'], openChange: true } };
    expect(await addGateway(aka, body)).toEqual(answer);
    expect(calls.at(-1)).toMatchObject({ method: 'POST', path: '/api/connector/pairing', body });
  });
});

describe('deploys and the change', () => {
  it('gatewayDeploys, updateGateway / rollbackGateway on the change route', async () => {
    const { calls, aka } = server(withGateway({
      [`GET /api/connector/${GW.id}/deploys`]: [200, { deploys: [{ id: 'd1' }] }],
      [`POST /api/connector/${GW.id}/change`]: [200, { change: { id: '43', url: 'https://x/pull/43' } }],
    }));
    expect((await gatewayDeploys(aka, 'acme-prod')).map((d) => d.id)).toEqual(['d1']);
    expect((await updateGateway(aka, 'acme-prod', { via: 'github', to: '0.2.2' })).change?.id).toBe('43');
    await updateGateway(aka, 'acme-prod', { via: 'github' });
    await rollbackGateway(aka, 'acme-prod');
    expect(calls.filter((c) => c.path.endsWith('/change')).map((c) => c.body)).toEqual([{ action: 'update', via: 'github', to: '0.2.2' }, { action: 'update', via: 'github' }, { action: 'rollback' }]);
  });
});

describe('one deploy, scoped grants, the project repository', () => {
  it('gatewayDeploy reads one deploy; deployFinished says when it stops moving', async () => {
    const { calls, aka } = server(withGateway({ [`GET /api/connector/${GW.id}/deploys/d1`]: [200, { deploy: { id: 'd1', status: 'online' } }] }));
    const d = await gatewayDeploy(aka, 'acme-prod', 'd1');
    expect(d.status).toBe('online');
    expect(calls.at(-1)?.path).toBe(`/api/connector/${GW.id}/deploys/d1`);
    expect([deployFinished(d), deployFinished({ status: 'waiting_for_approval' }), deployFinished({ status: 'refused' })]).toEqual([true, false, true]);
  });

  it('setMemberRoles(email, roles, { environments }) and updateGroup(id, { environments }); an org string still works', async () => {
    const { calls, aka } = server({ 'PATCH /api/org/members/priya%40acme.test': [200, { ok: true }], 'PATCH /api/org/groups/g1': [200, { ok: true, group: { id: 'g1' } }] });
    await setMemberRoles(aka.client, 'priya@acme.test', ['release-manager'], { environments: ['prod'] });
    await setMemberRoles(aka.client, 'priya@acme.test', ['builder']);
    await updateGroup(aka.client, 'g1', { roles: ['builder'], environments: [] });
    expect(calls.map((c) => c.body)).toEqual([{ roles: ['release-manager'], environments: ['prod'] }, { roles: ['builder'] }, { roles: ['builder'], environments: [] }]);
  });

  it('connectProjectRepository is connectProjectRepo', () => {
    expect(connectProjectRepository).toBe(connectProjectRepo);
  });
});

describe('audit and Protected', () => {
  it('audit with the query; auditExport returns the file\'s bytes', async () => {
    const { calls, aka } = server({ 'GET /api/audit': [200, { records: [{ id: 'a1' }] }], 'GET /api/audit/export': [200, new Uint8Array([1, 2, 3])] });
    expect((await audit(aka, { actor: 'a@x.test', limit: 5 })).records).toHaveLength(1);
    expect([...(await auditExport(aka, { action: 'gateway.updated' }))]).toEqual([1, 2, 3]);
    expect(calls.map((c) => `${c.path}${c.query}`)).toEqual(['/api/audit?actor=a%40x.test&limit=5', '/api/audit/export?format=xlsx&action=gateway.updated']);
  });

  it('protectEnvironment, unprotectEnvironment on one route', async () => {
    const { calls, aka } = server({ 'PUT /api/org/environments/prod/protected': [200, { name: 'prod', protected: true }] });
    expect(await protectEnvironment(aka, 'prod')).toEqual({ name: 'prod', protected: true });
    await unprotectEnvironment(aka, 'prod');
    expect(calls.map((c) => c.body)).toEqual([{ protected: true }, { protected: false }]);
  });
});
