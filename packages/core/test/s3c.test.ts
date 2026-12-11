// Step 3C: the SDK's owner recovery, organization settings, file keep days, project edit, sandbox settings, cloud accounts
// add and remove and Gallery submissions review: each goes on the wire as the console's client sends it (one route each,
// from the shared layer).
import { describe, expect, it } from 'vitest';
import {
  AgentKubeApp, Client, addCloudAccount, decideGallerySubmission, endRecovery, gallerySubmission, gallerySubmissions, recoverOwner, recoveryContacts,
  removeCloudAccount, saveOrg, setFilesKeepDays, setGatewaySandbox, setRecoveryContacts, updateProject,
} from '../src/index.js';
import * as R from '../src/http/routes.js';

type Call = { method: string; path: string; body?: unknown };
function server(routes: Record<string, unknown>) {
  const calls: Call[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const method = init.method ?? 'GET';
    calls.push({ method, path: u.pathname, ...(init.body ? { body: JSON.parse(String(init.body)) } : {}) });
    const r = routes[`${method} ${u.pathname}`];
    return r === undefined
      ? new Response(JSON.stringify({ error: 'not found' }), { status: 404, headers: { 'content-type': 'application/json' } })
      : new Response(JSON.stringify(r), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof globalThis.fetch;
  return { calls, fetch };
}

const A = '/api/account/orgs/acme';
const SUB = { id: 'sub_1', scope: 'org', status: 'pending', agent: 'greeter', title: 'Greeter' };
const CFG = { budgetPct: 60, idleMinutes: 30, callMemoryMb: 512, callSeconds: 60 };

describe('step 3C routes through the SDK', () => {
  it('sends each request as the console does', async () => {
    const { calls, fetch } = server({
      'POST /api/policy/recover': { ok: true, until: '2026-12-10T00:00:00.000Z' },
      'POST /api/policy/recover/end': { ok: true },
      [`GET ${A}/recovery`]: { contacts: ['ana@acme.test'] },
      [`PUT ${A}/recovery`]: { contacts: ['ana@acme.test', 'bo@acme.test'] },
      'PUT /api/org': { org: { id: 'acme', name: 'Acme' } },
      'PUT /api/access/files': { files_keep_days: 30 },
      'PATCH /api/projects/support': { project: { slug: 'support', requireApproval: true } },
      'PUT /api/connector/sandbox': { ok: true, config: CFG },
      'POST /api/cloud-accounts': { account: { id: 'ca_1', provider: 'azure', account: 'Contoso', status: 'connected' }, accounts: [] },
      'DELETE /api/cloud-accounts/ca%201': { ok: true, accounts: [] },
      [`GET ${A}/catalog/submissions`]: { submissions: [SUB], approver: true },
      [`GET ${A}/catalog/submissions/sub_1`]: { submission: SUB, replaces: null, diff: [] },
      [`POST ${A}/catalog/submissions/sub_1/approve`]: { ok: true, submission: { ...SUB, status: 'published' } },
      [`POST ${A}/catalog/submissions/sub_1/reject`]: { ok: true, submission: { ...SUB, status: 'rejected' } },
    });
    const c = new Client({ base: 'http://localhost:1', fetch });
    const api = new AgentKubeApp({ base: 'http://localhost:1', fetch });
    expect((await recoverOwner(c, 'tok')).until).toBe('2026-12-10T00:00:00.000Z');
    expect((await endRecovery(c)).ok).toBe(true);
    expect((await recoveryContacts(c, 'acme')).contacts).toEqual(['ana@acme.test']);
    expect((await setRecoveryContacts(c, 'acme', ['ana@acme.test', 'bo@acme.test'])).contacts).toHaveLength(2);
    expect((await saveOrg(c, { id: 'acme', name: 'Acme' })).org?.name).toBe('Acme');
    expect((await setFilesKeepDays(c, 30)).files_keep_days).toBe(30);
    expect((await updateProject(c, 'support', { requireApproval: true })).project.requireApproval).toBe(true);
    expect((await setGatewaySandbox(api, CFG)).config).toEqual(CFG);
    expect((await addCloudAccount(c, { provider: 'azure', account: 'Contoso', region: 'westeurope' })).account.id).toBe('ca_1');
    expect((await removeCloudAccount(c, 'ca 1')).ok).toBe(true);
    expect((await gallerySubmissions(c, 'acme')).approver).toBe(true);
    expect((await gallerySubmission(c, 'acme', 'sub_1')).replaces).toBeNull();
    expect((await decideGallerySubmission(c, 'acme', 'sub_1', 'approve', '')).submission.status).toBe('published');
    expect((await decideGallerySubmission(c, 'acme', 'sub_1', 'reject', 'not yet')).submission.status).toBe('rejected');
    expect(calls).toEqual([
      { method: 'POST', path: '/api/policy/recover', body: { token: 'tok' } },
      { method: 'POST', path: '/api/policy/recover/end' },
      { method: 'GET', path: `${A}/recovery` },
      { method: 'PUT', path: `${A}/recovery`, body: { contacts: ['ana@acme.test', 'bo@acme.test'] } },
      { method: 'PUT', path: '/api/org', body: { id: 'acme', name: 'Acme' } },
      { method: 'PUT', path: '/api/access/files', body: { keep_days: 30 } },
      { method: 'PATCH', path: '/api/projects/support', body: { requireApproval: true } },
      { method: 'PUT', path: '/api/connector/sandbox', body: CFG },
      { method: 'POST', path: '/api/cloud-accounts', body: { provider: 'azure', account: 'Contoso', region: 'westeurope' } },
      { method: 'DELETE', path: '/api/cloud-accounts/ca%201' },
      { method: 'GET', path: `${A}/catalog/submissions` },
      { method: 'GET', path: `${A}/catalog/submissions/sub_1` },
      { method: 'POST', path: `${A}/catalog/submissions/sub_1/approve`, body: { note: '' } },
      { method: 'POST', path: `${A}/catalog/submissions/sub_1/reject`, body: { note: 'not yet' } },
    ]);
  });

  it('the routes are in the shared layer, once', () => {
    for (const n of ['recoverOwner', 'endRecovery', 'recoveryContacts', 'setRecoveryContacts', 'putOrg', 'putFilesKeepDays', 'gallerySubmissions', 'gallerySubmission', 'decideGallerySubmission', 'updateProject', 'setGatewaySandbox', 'addCloudAccount', 'removeCloudAccount']) {
      expect(typeof (R as Record<string, unknown>)[n], n).toBe('function');
    }
  });
});
