// Step 3C: `aka policy recover`, `aka policy recovery-contacts`, `aka org`, `aka project <name> set`, `aka gateway sandbox`,
// `aka cloud-accounts add|remove` and `aka gallery submissions|review|approve|reject`, each against a mock of the API: the
// calls and bodies (the console client's), what is printed in the console's words, the refusals before anything is sent,
// the y/N and --json. Every request is checked for the bearer token and a valid CLI signature.
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkCliRequest, loadOrCreateKey, updateConfig, words } from '@agentkubeapp/core';
import { main, type Io } from '../src/cli.js';

type Reply = { status?: number; json?: unknown };
type Seen = { method: string; path: string; body: unknown; signed: boolean; bearer: string | undefined };
let server: Server; let base: string; let home: string; let publicKey: string;
let routes: Record<string, (body: unknown) => Reply>;
let seen: Seen[];

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-s3c-'));
  publicKey = loadOrCreateKey(home).publicKey;
  routes = {}; seen = [];
  server = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d)); req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const p = url.pathname.replace(/^\/console/, '');
      const nonces = new Set<string>();
      const signed = checkCliRequest({ headers: (n) => req.headers[n] as string | undefined, method: req.method ?? '', path: p + url.search, body: raw, publicKey, seen: (_k, n) => nonces.has(n) }).ok;
      let body: unknown; try { body = raw ? JSON.parse(raw) : undefined; } catch { body = undefined; }
      seen.push({ method: req.method ?? '', path: p, body, signed, bearer: req.headers.authorization });
      const h = routes[`${req.method} ${p}`];
      const r: Reply = h ? h(body) : { status: 404, json: { error: `no route ${req.method} ${p}` } };
      res.writeHead(r.status ?? 200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r.json ?? {}));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/console`;
});
afterEach(() => { server.close(); rmSync(home, { recursive: true, force: true }); });

function io(answers: Array<string | null> = []): Io & { stdout: string; stderr: string; asked: string[] } {
  const o = {
    stdout: '', stderr: '', asked: [] as string[], cwd: home,
    out: (t: string) => { o.stdout += t; }, err: (t: string) => { o.stderr += t; },
    ask: async (q: string) => { o.asked.push(q); return answers.length ? answers.shift()! : null; },
    open: () => undefined, onInterrupt: () => () => undefined,
    env: { AGENTKUBEAPP_HOME: home } as NodeJS.ProcessEnv,
  };
  return o;
}
const calls = () => seen.map((s) => `${s.method} ${s.path}`);
const bodies = () => seen.filter((s) => s.body !== undefined).map((s) => s.body);
const route = (r: Record<string, unknown>) => { for (const [k, v] of Object.entries(r)) routes[k] = () => ({ json: v }); };
const refuse = (k: string, status: number, json: unknown) => { routes[k] = () => ({ status, json }); };
async function run(argv: string[], want: string[], o: { code?: number; answers?: string[]; org?: string } = {}) {
  updateConfig({ base, token: 'tok', org: o.org ?? 'acme', email: 'a@acme.test' }, home);
  seen = [];
  const t = io(o.answers);
  const code = await main(argv, t);
  expect(code, t.stderr + t.stdout).toBe(o.code ?? 0);
  expect(calls()).toEqual(want);
  expect(seen.every((s) => s.signed && s.bearer === 'Bearer tok')).toBe(true);
  return t;
}
const w = (k: Parameters<typeof words>[0], v?: Parameters<typeof words>[2]) => words(k, 'cli', v);

const ME = 'GET /api/auth/me';
const OWNER = { user: { email: 'a@acme.test', org: 'acme' }, can: { owner: true, admin: false } };
const DEV = { user: { email: 'd@acme.test', org: 'acme' }, can: { owner: false, admin: false } };
const A = '/api/account/orgs/acme';

describe('aka policy recover / recovery-contacts', () => {
  it('asks for the token (never an argument), sends it, says until when; a refusal is the server’s words', async () => {
    route({ 'POST /api/policy/recover': { ok: true, until: '2026-12-10T12:00:00.000Z' } });
    const t = await run(['policy', 'recover'], ['POST /api/policy/recover'], { answers: ['  rt_token  '] });
    expect(t.asked[0]).toContain(w('recovery.tokenPrompt'));
    expect(bodies()).toEqual([{ token: 'rt_token' }]);
    expect(t.stdout).toContain('Recovery in force until Dec 10, 2026');
    refuse('POST /api/policy/recover', 403, { error: 'recovery refused: the token names another person' });
    writeFileSync(path.join(home, 'tok.txt'), 'rt_file\n');
    const r = await run(['policy', 'recover', '--file', 'tok.txt'], ['POST /api/policy/recover'], { code: 1 });
    expect(bodies()).toEqual([{ token: 'rt_file' }]);
    expect(r.stderr).toContain('recovery refused: the token names another person');
    const e = await run(['policy', 'recover'], [], { code: 1, answers: [''] });
    expect(e.stderr).toContain(w('recovery.tokenRequired'));
  });

  it('recover end asks first; --yes ends it', async () => {
    route({ 'POST /api/policy/recover/end': { ok: true } });
    const no = await run(['policy', 'recover', 'end'], [], { code: 1, answers: ['n'] });
    expect(no.asked[0]).toContain(w('recovery.endQuestion'));
    expect(no.stdout).toContain(w('recovery.notEnded'));
    const t = await run(['policy', 'recover', 'end', '--yes'], ['POST /api/policy/recover/end']);
    expect(t.stdout).toContain(w('recovery.ended'));
  });

  it('recovery-contacts lists, sets (asks first, up to 2) and clears them on the account route', async () => {
    route({ [ME]: OWNER, [`GET ${A}/recovery`]: { contacts: [] } });
    routes[`PUT ${A}/recovery`] = (b) => ({ json: { contacts: (b as { contacts: string[] }).contacts } });
    const t = await run(['policy', 'recovery-contacts'], [ME, `GET ${A}/recovery`]);
    expect(t.stdout).toContain(w('recovery.noContacts'));
    const s = await run(['policy', 'recovery-contacts', 'set', 'Ana@Acme.test,bo@acme.test'], [ME, `PUT ${A}/recovery`], { answers: ['y'] });
    expect(s.asked[0]).toContain(w('recovery.contactsQuestion', { contacts: 'ana@acme.test, bo@acme.test' }));
    expect(bodies()).toEqual([{ contacts: ['ana@acme.test', 'bo@acme.test'] }]);
    expect(s.stdout).toContain(w('recovery.contactsSaved'));
    const no = await run(['policy', 'recovery-contacts', 'clear'], [ME], { code: 1, answers: ['n'] });
    expect(no.stdout).toContain(w('recovery.notChanged'));
    const three = await run(['policy', 'recovery-contacts', 'set', 'a@x.test,b@x.test,c@x.test'], [], { code: 1 });
    expect(three.stderr).toContain(w('recovery.contactsMax'));
    await run(['policy', 'recovery-contacts', 'clear', '--yes'], [ME, `PUT ${A}/recovery`]);
    expect(bodies()).toEqual([{ contacts: [] }]);
    refuse(`GET ${A}/recovery`, 403, { error: 'only an Owner' });
    const r = await run(['policy', 'recovery-contacts', '--json'], [ME, `GET ${A}/recovery`], { code: 1 });
    expect(r.stderr).toContain('only an Owner');
  });

  it('recovery-contacts refuses before calling the account route when no organization is known', async () => {
    route({ [ME]: { user: { email: 'a@acme.test' }, can: { owner: false, admin: false } } });
    const t = await run(['policy', 'recovery-contacts'], [ME], { code: 1, org: '' });
    expect(t.stderr).toContain(w('recovery.noOrg'));
  });
});

describe('aka org', () => {
  const ACCESS = { org: { id: 'acme', name: 'Acme' }, allowed_origins: [], keys: [], files_keep_days: 30 };
  it('shows the name, the id (fixed) and Files keep-days; --json', async () => {
    route({ 'GET /api/access': ACCESS });
    // a server without AI apps (404): no AI apps line
    const t = await run(['org'], ['GET /api/access', 'GET /api/org/ai-apps']);
    for (const s of ['Acme', 'acme', w('org.idFixed'), w('keepDays.label'), '30 days after last activity']) expect(t.stdout).toContain(s);
    expect(t.stdout).not.toContain(w('oauthApps.allowedLabel'));
    const j = await run(['org', '--json'], ['GET /api/access']);
    expect(JSON.parse(j.stdout)).toEqual({ org: { id: 'acme', name: 'Acme' }, files_keep_days: 30 });
  });

  it('shows the AI apps allowed line after Files keep-days (design: connected-apps-cli.txt)', async () => {
    route({ 'GET /api/access': ACCESS, 'GET /api/org/ai-apps': { allowed: true, scopes_allowed: ['agents:read', 'account:read'] } });
    const on = await run(['org'], ['GET /api/access', 'GET /api/org/ai-apps']);
    const lines = on.stdout.split('\n');
    const keep = lines.findIndex((l) => l.includes(w('keepDays.label')));
    expect(lines[keep + 1]).toMatch(new RegExp(`^\\s+${w('oauthApps.allowedLabel')}\\s+${w('oauthApps.on')}$`));
    route({ 'GET /api/org/ai-apps': { allowed: false, scopes_allowed: [] } });
    const off = await run(['org'], ['GET /api/access', 'GET /api/org/ai-apps']);
    expect(off.stdout).toMatch(new RegExp(`${w('oauthApps.allowedLabel')}\\s+${w('oauthApps.off')}\\n`));
  });

  it('set renames (the id stays); another id is refused; with no organization an id is needed', async () => {
    route({ 'GET /api/access': ACCESS, 'PUT /api/org': { ...ACCESS, org: { id: 'acme', name: 'Acme Inc' } } });
    const t = await run(['org', 'set', '--name', 'Acme Inc'], ['GET /api/access', 'PUT /api/org']);
    expect(bodies()).toEqual([{ id: 'acme', name: 'Acme Inc' }]);
    expect(t.stdout).toContain(w('org.saved'));
    const fixed = await run(['org', 'set', '--name', 'X', '--id', 'other'], ['GET /api/access'], { code: 1 });
    expect(fixed.stderr).toContain(w('org.idIsFixed', { id: 'acme' }));
    await run(['org', 'set'], [], { code: 2 });
    route({ 'GET /api/access': { ...ACCESS, org: null } });
    const none = await run(['org', 'set', '--name', 'New'], ['GET /api/access'], { code: 2 });
    expect(none.stderr).toContain(w('org.idRequired'));
    refuse('PUT /api/org', 400, { error: 'org id must be 2 to 40 lowercase letters, digits or dashes' });
    const bad = await run(['org', 'set', '--name', 'New', '--id', 'x'], ['GET /api/access', 'PUT /api/org'], { code: 1 });
    expect(bad.stderr).toContain('org id must be 2 to 40 lowercase letters');
  });

  it('keep-days shows the setting and its note, saves a new one, sends nothing when it is the same', async () => {
    route({ 'GET /api/access': ACCESS, 'PUT /api/access/files': { ...ACCESS, files_keep_days: 0 } });
    const t = await run(['org', 'keep-days'], ['GET /api/access']);
    expect(t.stdout).toContain(w('keepDays.note'));
    const s = await run(['org', 'keep-days', '0'], ['GET /api/access', 'PUT /api/access/files']);
    expect(bodies()).toEqual([{ keep_days: 0 }]);
    expect(s.stdout).toContain(w('keepDays.saved'));
    expect(s.stdout).toContain(w('keepDays.untilDeleted'));
    const same = await run(['org', 'keep-days', '30'], ['GET /api/access']);
    expect(same.stdout).toContain(w('keepDays.same', { label: '30 days after last activity' }));
    expect((await run(['org', 'keep-days', 'ten'], [], { code: 2 })).stderr).toContain(w('keepDays.wholeNumber'));
  });
});

describe('aka org access-check', () => {
  const ACCESS = { org: { id: 'acme', name: 'Acme' }, allowed_origins: [], keys: [], files_keep_days: 30, access_check_minutes: 15 };
  it('shows the setting (default named) and its note; --json; aka org shows the line and carries the value in --json', async () => {
    route({ 'GET /api/access': { ...ACCESS, can: { accessCheck: { allowed: true, title: 'Re-check agent access' } } } });
    const t = await run(['org', 'access-check'], ['GET /api/access']);
    expect(t.stdout).toMatch(new RegExp(`${w('accessCheck.label')}\\s+15 minutes \\(default\\)`));
    expect(t.stdout).toContain(w('accessCheck.note'));
    expect(JSON.parse((await run(['org', 'access-check', '--json'], ['GET /api/access'])).stdout)).toEqual({ minutes: 15, default: 15, choices: [0, 5, 15, 60], can_change: true });
    const org = await run(['org'], ['GET /api/access', 'GET /api/org/ai-apps']);
    const lines = org.stdout.split('\n');
    const keep = lines.findIndex((l) => l.includes(w('keepDays.label')));
    expect(lines[keep + 1]).toMatch(new RegExp(`^\\s+${w('accessCheck.label')}\\s+15 minutes \\(default\\)$`));
    expect(JSON.parse((await run(['org', '--json'], ['GET /api/access'])).stdout)).toEqual({ org: { id: 'acme', name: 'Acme' }, files_keep_days: 30, access_check_minutes: 15 });
    route({ 'GET /api/access': { ...ACCESS, access_check_minutes: 0 } });
    expect((await run(['org', 'access-check'], ['GET /api/access'])).stdout).toMatch(new RegExp(`${w('accessCheck.label')}\\s+every call\\n`));
  });

  it('changes it (every-call and 0 both mean every call); nothing is sent when it is the same', async () => {
    route({ 'GET /api/access': ACCESS });
    routes['PUT /api/access/agent-check'] = (b) => ({ json: { ...ACCESS, access_check_minutes: (b as { minutes: number }).minutes } });
    const five = await run(['org', 'access-check', '5'], ['GET /api/access', 'PUT /api/access/agent-check']);
    expect(bodies()).toEqual([{ minutes: 5 }]);
    expect(five.stdout).toContain(`${w('accessCheck.changed')} · every 5 minutes`);
    const every = await run(['org', 'access-check', 'every-call'], ['GET /api/access', 'PUT /api/access/agent-check']);
    expect(bodies()).toEqual([{ minutes: 0 }]);
    expect(every.stdout).toContain(`${w('accessCheck.changed')} · every call`);
    await run(['org', 'access-check', '0'], ['GET /api/access', 'PUT /api/access/agent-check']);
    expect(bodies()).toEqual([{ minutes: 0 }]);
    expect(JSON.parse((await run(['org', 'access-check', '60', '--json'], ['GET /api/access', 'PUT /api/access/agent-check'])).stdout)).toEqual({ minutes: 60 });
    const same = await run(['org', 'access-check', '15'], ['GET /api/access']);
    expect(same.stdout).toContain(w('accessCheck.same', { label: 'every 15 minutes' }));
  });

  it('a bad value is a usage error before anything is sent; the server’s refusal is printed as-is; no setting: not available', async () => {
    for (const v of [['10'], ['30m'], ['always'], ['5', '15']]) expect((await run(['org', 'access-check', ...v], [], { code: 2 })).stderr).toContain(w('accessCheck.badValue'));
    route({ 'GET /api/access': ACCESS });
    refuse('PUT /api/access/agent-check', 403, { error: 'forbidden', message: 'Re-check agent access · needs an Owner or Admin (you are Member)' });
    const r = await run(['org', 'access-check', '60'], ['GET /api/access', 'PUT /api/access/agent-check'], { code: 1 });
    expect(r.stderr).toContain('Re-check agent access · needs an Owner or Admin (you are Member)');
    route({ 'GET /api/access': { org: null, allowed_origins: [], keys: [] } });
    expect((await run(['org', 'access-check'], ['GET /api/access'], { code: 1 })).stderr).toContain(w('accessCheck.notAvailable'));
  });
});

describe('aka project <name> set', () => {
  it('sends only what the flags name, then the project as saved', async () => {
    route({ 'PATCH /api/projects/support': { project: { slug: 'support', name: 'Customer support', type: 'steps', requireApproval: true, agents: ['support'], environments: ['dev'], channels: [] } } });
    const t = await run(['project', 'support', 'set', '--name', 'Customer support', '--approval', 'on', '--environments', 'dev', '--agents', 'none'], ['PATCH /api/projects/support']);
    expect(bodies()).toEqual([{ name: 'Customer support', requireApproval: true, environments: ['dev'], agents: [] }]);
    expect(t.stdout).toContain(w('projectEdit.saved', { slug: 'support' }));
    expect(t.stdout).toContain('Human approval');
    const none = await run(['project', 'support', 'set'], [], { code: 2 });
    expect(none.stderr).toContain(w('projectEdit.nothing'));
    expect((await run(['project', 'support', 'set', '--approval', 'maybe'], [], { code: 2 })).stderr).toContain(w('projectEdit.approvalOnOff'));
    refuse('PATCH /api/projects/support', 403, { error: 'forbidden', message: 'Project change · needs write on Team (you are Viewer)' });
    const r = await run(['project', 'support', 'set', '--type', 'workflow'], ['PATCH /api/projects/support'], { code: 1 });
    expect(r.stderr).toContain('needs write on Team');
  });
});

describe('aka gateway sandbox', () => {
  const VIEW = { online: true, paired: true, isolation: 'sealed', config: null, defaults: { budgetPct: 50, idleMinutes: 15, callMemoryMb: 512, callSeconds: 60 }, limits: { budgetPct: [10, 90], idleMinutes: [1, 240], callMemoryMb: [64, 4096], callSeconds: [5, 600] } };
  it('shows the isolation and the settings (the defaults when none is reported); set checks the limits first', async () => {
    route({ 'GET /api/connector/sandbox': VIEW });
    routes['PUT /api/connector/sandbox'] = (b) => ({ json: { ok: true, config: b } });
    const t = await run(['gateway', 'sandbox'], ['GET /api/connector/sandbox']);
    for (const s of [w('sandbox.title'), w('sandbox.sealed'), w('sandbox.budgetPct'), '50 % of the gateway', w('sandbox.callSeconds'), '5–600']) expect(t.stdout).toContain(s);
    const s = await run(['gateway', 'sandbox', 'set', 'budget-pct=60', 'idle-minutes=30'], ['GET /api/connector/sandbox', 'PUT /api/connector/sandbox']);
    expect(bodies()).toEqual([{ budgetPct: 60, idleMinutes: 30, callMemoryMb: 512, callSeconds: 60 }]);
    expect(s.stdout).toContain(w('sandbox.saved'));
    const bad = await run(['gateway', 'sandbox', 'set', 'call-seconds=1'], ['GET /api/connector/sandbox'], { code: 1 });
    expect(bad.stderr).toContain(w('sandbox.bad', { label: w('sandbox.callSeconds'), lo: 5, hi: 600 }));
    await run(['gateway', 'sandbox', 'set', 'cpu=2'], [], { code: 2 });
    refuse('PUT /api/connector/sandbox', 409, { error: 'the gateway refused: too old' });
    const old = await run(['gateway', 'sandbox', 'set', 'budget-pct=40'], ['GET /api/connector/sandbox', 'PUT /api/connector/sandbox'], { code: 1 });
    expect(old.stderr).toContain('the gateway refused: too old');
    route({ 'GET /api/connector/sandbox': { ...VIEW, online: false } });
    const off = await run(['gateway', 'sandbox'], ['GET /api/connector/sandbox'], { code: 1 });
    expect(off.stderr).toContain(w('sandbox.offline'));
  });
});

describe('aka cloud-accounts add / remove', () => {
  const REC = { id: 'ca_1', provider: 'azure', account: 'Contoso-Prod', region: 'westeurope', status: 'connected' };
  it('adds a record as typed; a credential is refused with the server’s words', async () => {
    route({ 'POST /api/cloud-accounts': { account: REC, accounts: [REC] } });
    const t = await run(['cloud-accounts', 'add', 'azure', 'Contoso-Prod', '--region', 'westeurope', '--secret-ref', '${AZURE_CLIENT_SECRET}'], ['POST /api/cloud-accounts']);
    expect(bodies()).toEqual([{ provider: 'azure', account: 'Contoso-Prod', region: 'westeurope', secretRef: '${AZURE_CLIENT_SECRET}' }]);
    expect(t.stdout).toContain(w('cloudAccounts.added', { provider: 'azure', account: 'Contoso-Prod' }));
    refuse('POST /api/cloud-accounts', 400, { error: 'provider must be one of azure, aws, gcp' });
    const r = await run(['cloud-accounts', 'add', 'ibm', 'x'], ['POST /api/cloud-accounts'], { code: 1 });
    expect(r.stderr).toContain('provider must be one of azure, aws, gcp');
    await run(['cloud-accounts', 'add', 'azure'], [], { code: 2 });
  });

  it('remove names the record in its question; an unknown id is refused before anything is sent', async () => {
    route({ 'GET /api/cloud-accounts': { accounts: [REC] }, 'DELETE /api/cloud-accounts/ca_1': { ok: true, accounts: [] } });
    const no = await run(['cloud-accounts', 'remove', 'ca_1'], ['GET /api/cloud-accounts'], { code: 1, answers: ['n'] });
    expect(no.asked[0]).toContain(w('cloudAccounts.removeQuestion', { provider: 'azure', account: 'Contoso-Prod' }));
    expect(no.stdout).toContain(w('cloudAccounts.notRemoved'));
    const t = await run(['cloud-accounts', 'remove', 'ca_1', '--yes'], ['GET /api/cloud-accounts', 'DELETE /api/cloud-accounts/ca_1']);
    expect(t.stdout).toContain(w('cloudAccounts.removed', { provider: 'azure', account: 'Contoso-Prod' }));
    const u = await run(['cloud-accounts', 'remove', 'ca_9'], ['GET /api/cloud-accounts'], { code: 1 });
    expect(u.stderr).toContain(w('cloudAccounts.noSuch', { id: 'ca_9' }));
  });
});

describe('aka gallery submissions / review / approve / reject', () => {
  const S1 = { id: 'sub_1', scope: 'org', scopeLabel: 'This organization', status: 'pending', agent: 'greeter', title: 'Greeter', by: 'd@acme.test', at: '2026-12-01T10:00:00Z', tools: ['lookup-order'], builtinTools: ['send_email'], teams: [], secrets: ['ORDERS_TOKEN'], description: 'Greets customers' };
  const S2 = { ...S1, id: 'sub_2', scope: 'global', scopeLabel: 'Everyone', by: 'a@acme.test', title: 'Mine' };
  const S3 = { ...S1, id: 'sub_3', status: 'rejected', by: 'a@acme.test', title: 'Old', note: 'Remove the test tool', decidedBy: 'boss@acme.test' };
  const LIST = `GET ${A}/catalog/submissions`;
  it('lists Waiting for your approval (Owner or Admin) and Your submissions in the console’s words', async () => {
    route({ [ME]: OWNER, [LIST]: { submissions: [S1, S2, S3], approver: true } });
    const t = await run(['gallery', 'submissions'], [ME, LIST]);
    for (const s of [w('gallerySubmissions.waitingTitle'), w('gallerySubmissions.mineTitle'), 'Greeter', 'Mine', w('gallerySubmissions.status.pending'), w('gallerySubmissions.status.rejected'), w('gallerySubmissions.noteFrom', { by: 'boss@acme.test', note: 'Remove the test tool' }), w('gallerySubmissions.globalReview'), 'for this organization · d@acme.test · 2026-12-01']) expect(t.stdout).toContain(s);
    route({ [ME]: DEV, [LIST]: { submissions: [], approver: false } });
    const none = await run(['gallery', 'submissions'], [ME, LIST]);
    // the console draws nothing when both lists are empty; so does the CLI
    expect(none.stdout).toBe('');
  });

  it('review shows what it holds, what it replaces and the changed files', async () => {
    route({ [ME]: OWNER, [`GET ${A}/catalog/submissions/sub_1`]: { submission: S1, replaces: { id: 't1', title: 'Greeter v1', published: '2026-11-01' }, diff: [{ path: 'agents/greeter.md', status: 'changed', diff: '-old\n+new' }, { path: 'tools/x/TOOL.md', status: 'same' }] } });
    const t = await run(['gallery', 'review', 'sub_1'], [ME, `GET ${A}/catalog/submissions/sub_1`]);
    for (const s of ['Greets customers', 'Tools: lookup-order (built in: send_email) · Teams: none · Secrets: ORDERS_TOKEN', w('gallerySubmissions.replaces', { title: 'Greeter v1' }), 'agents/greeter.md · changed', '+new', 'tools/x/TOOL.md · same']) expect(t.stdout).toContain(s);
  });

  it('approve and reject: refused first for a non-approver, one not waiting, a reject without a note; then y/N and the route', async () => {
    route({ [ME]: OWNER, [LIST]: { submissions: [S1, S2, S3], approver: true }, [`POST ${A}/catalog/submissions/sub_1/approve`]: { ok: true, submission: { ...S1, status: 'published' } }, [`POST ${A}/catalog/submissions/sub_1/reject`]: { ok: true, submission: { ...S1, status: 'rejected' } } });
    const no = await run(['gallery', 'approve', 'sub_1'], [ME, LIST], { code: 1, answers: ['n'] });
    expect(no.asked[0]).toContain(w('gallerySubmissions.approveQuestion', { title: 'Greeter' }));
    expect(no.stdout).toContain(w('gallerySubmissions.notDecided'));
    const t = await run(['gallery', 'approve', 'sub_1', '--yes'], [ME, LIST, `POST ${A}/catalog/submissions/sub_1/approve`]);
    expect(bodies()).toEqual([{ note: '' }]);
    expect(t.stdout).toContain(w('gallerySubmissions.approved', { title: 'Greeter' }));
    const nn = await run(['gallery', 'reject', 'sub_1', '--yes'], [], { code: 1 });
    expect(nn.stderr).toContain(w('gallerySubmissions.noteNeeded'));
    const r = await run(['gallery', 'reject', 'sub_1', '--note', 'Remove the test tool', '--yes'], [ME, LIST, `POST ${A}/catalog/submissions/sub_1/reject`]);
    expect(bodies()).toEqual([{ note: 'Remove the test tool' }]);
    expect(r.stdout).toContain(w('gallerySubmissions.rejected', { title: 'Greeter' }));
    const g = await run(['gallery', 'approve', 'sub_2', '--yes'], [ME, LIST], { code: 1 });
    expect(g.stderr).toContain(w('gallerySubmissions.notWaiting'));
    route({ [ME]: DEV, [LIST]: { submissions: [S1], approver: false } });
    const d = await run(['gallery', 'approve', 'sub_1', '--yes'], [ME, LIST], { code: 1 });
    expect(d.stderr).toContain(w('gallerySubmissions.notApprover'));
  });
});
