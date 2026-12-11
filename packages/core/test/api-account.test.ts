// Members and groups on the console's account routes (`/api/account/orgs/<org>/…`), falling back to `/api/org/…` when the
// runtime has no account API (a self-hosted gateway answers 404) or no organization is known.
import { describe, expect, it } from 'vitest';
import { Client, createGroup, deleteGroup, inviteMember, inviteMembers, orgGroup, orgGroups, orgMembers, removeMember, setMemberRoles, updateGroup } from '../src/index.js';

type Call = { method: string; path: string; body?: unknown };
/** A server that answers `routes` (method + path) and 404s anything else, recording every call. */
function server(routes: Record<string, { status?: number; json: unknown }>) {
  const calls: Call[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const method = init.method ?? 'GET';
    calls.push({ method, path, ...(init.body ? { body: JSON.parse(String(init.body)) } : {}) });
    const r = routes[`${method} ${path}`] ?? { status: 404, json: { error: 'not found' } };
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof globalThis.fetch;
  return { calls, fetch };
}
const said = (calls: Call[]) => calls.map((c) => `${c.method} ${c.path}`);
const MEMBER = { email: 'vi@acme.test', role: 'viewer', roles: ['viewer'], labels: ['Viewer'], name: 'Vi', licence: 'full', groups: ['qa-team'], added: '2026-11-20' };
const GROUP = { id: 'qa-team', name: 'QA team', source: 'local', externalId: null, members: ['vi@acme.test'], roles: ['qa'], labels: ['QA'], created: '2026-11-20', updated: '2026-11-21', by: 'boss@acme.test' };
const A = '/api/account/orgs/acme';

describe('members and groups: the account API', () => {
  it('with the client\'s org, every call goes to /api/account/orgs/<org>/… with the same bodies; the richer answer comes through', async () => {
    const { calls, fetch } = server({
      [`GET ${A}/members`]: { json: { members: [MEMBER], invites: [] } },
      [`POST ${A}/members`]: { json: { ok: true, emailed: true, email: 'pat@acme.test', role: 'qa', roles: ['qa'] } },
      [`PATCH ${A}/members/vi%40acme.test`]: { json: { ok: true, member: MEMBER } },
      [`DELETE ${A}/members/vi%40acme.test`]: { json: { ok: true, removed: 'member' } },
      [`GET ${A}/groups`]: { json: { groups: [GROUP] } },
      [`GET ${A}/groups/qa-team`]: { json: { group: GROUP } },
      [`POST ${A}/groups`]: { json: { ok: true, group: GROUP } },
      [`PATCH ${A}/groups/qa-team`]: { json: { ok: true, group: GROUP } },
      [`DELETE ${A}/groups/qa-team`]: { json: { ok: true } },
    });
    const c = new Client({ base: 'http://localhost:1', fetch, org: 'acme' });
    const m = await orgMembers(c);
    expect(m.members?.[0].licence).toBe('full');
    expect(m.members?.[0].groups).toEqual(['qa-team']);
    expect((await inviteMember(c, 'pat@acme.test', 'qa')).emailed).toBe(true);
    await setMemberRoles(c, 'vi@acme.test', ['viewer']);
    await removeMember(c, 'vi@acme.test');
    expect((await orgGroups(c)).groups?.[0].by).toBe('boss@acme.test');
    expect((await orgGroup(c, 'qa-team')).group.created).toBe('2026-11-20');
    await createGroup(c, { name: 'QA team', members: ['vi@acme.test'], roles: ['qa'] });
    await updateGroup(c, 'qa-team', { members: [] });
    await deleteGroup(c, 'qa-team');
    expect(said(calls)).toEqual([
      `GET ${A}/members`, `POST ${A}/members`, `PATCH ${A}/members/vi%40acme.test`, `DELETE ${A}/members/vi%40acme.test`,
      `GET ${A}/groups`, `GET ${A}/groups/qa-team`, `POST ${A}/groups`, `PATCH ${A}/groups/qa-team`, `DELETE ${A}/groups/qa-team`,
    ]);
    expect(calls.map((x) => x.body).filter(Boolean)).toEqual([
      { email: 'pat@acme.test', role: 'qa' }, { roles: ['viewer'] },
      { name: 'QA team', source: 'local', members: ['vi@acme.test'], roles: ['qa'] }, { members: [] },
    ]);
  });

  it('an org passed to the call wins over the client\'s; withProject keeps the client\'s org', async () => {
    const { calls, fetch } = server({ 'GET /api/account/orgs/other/members': { json: { members: [] } }, [`GET ${A}/groups`]: { json: { groups: [] } } });
    const c = new Client({ base: 'http://localhost:1', fetch, org: 'acme' });
    await orgMembers(c, 'other');
    await orgGroups(c.withProject('p1'));
    expect(said(calls)).toEqual(['GET /api/account/orgs/other/members', `GET ${A}/groups`]);
  });

  it('inviteMembers invites each row on the account route', async () => {
    const { calls, fetch } = server({ [`POST ${A}/members`]: { json: { ok: true } } });
    const done = await inviteMembers(new Client({ base: 'http://localhost:1', fetch }), [{ email: 'a@acme.test', role: 'qa' }], 'acme');
    expect(done).toEqual([{ email: 'a@acme.test', role: 'qa', ok: true }]);
    expect(said(calls)).toEqual([`POST ${A}/members`]);
  });

  it('a refusal from the account route is the answer (no fallback)', async () => {
    const { calls, fetch } = server({ [`PATCH ${A}/members/boss%40acme.test`]: { status: 403, json: { error: 'forbidden', message: 'nobody changes their own roles' } } });
    const c = new Client({ base: 'http://localhost:1', fetch, org: 'acme' });
    await expect(setMemberRoles(c, 'boss@acme.test', ['viewer'])).rejects.toMatchObject({ status: 403, message: 'nobody changes their own roles' });
    expect(said(calls)).toEqual([`PATCH ${A}/members/boss%40acme.test`]);
  });
});

describe('members and groups: the fallback to /api/org/…', () => {
  it('no account API (404 on the account route): the same call on /api/org/…', async () => {
    const { calls, fetch } = server({
      'GET /api/org/members': { json: { members: [MEMBER] } },
      'POST /api/org/members': { json: { ok: true } },
      'DELETE /api/org/members/vi%40acme.test': { json: { ok: true, removed: 'member' } },
      'GET /api/org/groups/qa-team': { json: { group: GROUP } },
      'POST /api/org/groups': { json: { ok: true, group: GROUP } },
    });
    const c = new Client({ base: 'http://localhost:1', fetch, org: 'acme' });
    expect((await orgMembers(c)).members).toEqual([MEMBER]);
    await inviteMember(c, 'pat@acme.test', 'qa');
    await removeMember(c, 'vi@acme.test');
    await orgGroup(c, 'qa-team');
    await createGroup(c, { name: 'QA team', members: [], roles: ['qa'] });
    expect(said(calls)).toEqual([
      `GET ${A}/members`, 'GET /api/org/members',
      `POST ${A}/members`, 'POST /api/org/members',
      `DELETE ${A}/members/vi%40acme.test`, 'DELETE /api/org/members/vi%40acme.test',
      `GET ${A}/groups/qa-team`, 'GET /api/org/groups/qa-team',
      `POST ${A}/groups`, 'POST /api/org/groups',
    ]);
    expect(calls[3].body).toEqual({ email: 'pat@acme.test', role: 'qa' });
  });

  it('405 and 501 also mean no account API', async () => {
    for (const status of [405, 501]) {
      const { calls, fetch } = server({ [`GET ${A}/groups`]: { status, json: {} }, 'GET /api/org/groups': { json: { groups: [] } } });
      await orgGroups(new Client({ base: 'http://localhost:1', fetch, org: 'acme' }));
      expect(said(calls)).toEqual([`GET ${A}/groups`, 'GET /api/org/groups']);
    }
  });

  it('no organization known: /api/org/… only, as before', async () => {
    const { calls, fetch } = server({ 'GET /api/org/members': { json: { members: [] } }, 'PATCH /api/org/groups/qa-team': { json: { ok: true, group: GROUP } } });
    const c = new Client({ base: 'http://localhost:1', fetch });
    await orgMembers(c);
    await updateGroup(c, 'qa-team', { members: [] });
    expect(said(calls)).toEqual(['GET /api/org/members', 'PATCH /api/org/groups/qa-team']);
  });
});
