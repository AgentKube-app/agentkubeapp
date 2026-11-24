// Gallery templates: what a submission may hold, secret refusal, the snapshot, and the signed form's check.
import { describe, expect, it } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
import {
  buildSnapshot, catalogKeyId, catalogPathKind, catalogPublicKey, catalogSigningPayload, handoffTeams, listingRefusal, literalSecrets, personalEmails,
  POLICY_DEV_PUBLIC_KEY, secretRefs, snapshotRefusal, verifyCatalogTemplate, type CatalogSnapshot, type CatalogTemplateBody, type SignedCatalogTemplate,
} from '../src/index.js';

export const AGENT = `---
name: greeter
description: Greets and looks up the order
tools:
  - lookup-order
  - send_email
skills:
  - tone
builder:
  handoff:
    team: billing
---

# Step 1: Greet
Ask for the order number.
- capture: order
- do lookup-order(order={order})
- else -> step 2

# Step 2: Escalate
- handoff: support-desk
- else -> end
`;
export const TOOL = `---
name: lookup-order
description: Looks up an order
kind: http
---
GET https://api.example.com/orders/{order}
Authorization: Bearer \${ORDERS_TOKEN}
`;
export const SKILL = `---
name: tone
description: Friendly tone
---
Be brief.
`;
const files: Record<string, string> = { 'agents/greeter.md': AGENT, 'tools/lookup-order/TOOL.md': TOOL, 'skills/tone/SKILL.md': SKILL };
const read = async (p: string) => files[p] ?? null;

function keys() {
  const k = generateKeyPairSync('ed25519');
  const pub = (k.publicKey.export({ type: 'spki', format: 'der' }) as Buffer).subarray(12).toString('base64url');
  return { pub, sign: (text: string) => sign(null, Buffer.from(text, 'utf8'), k.privateKey).toString('base64url') };
}

describe('the snapshot', () => {
  it('holds the agent file, its tools\' TOOL.md and skills\' SKILL.md; tools without a file are built in; team names only', async () => {
    const s = await buildSnapshot('greeter', AGENT, read);
    expect(s.files.map((f) => f.path)).toEqual(['agents/greeter.md', 'tools/lookup-order/TOOL.md', 'skills/tone/SKILL.md']);
    expect(s.tools).toEqual(['lookup-order', 'send_email']);
    expect(s.builtinTools).toEqual(['send_email']);
    expect(s.skills).toEqual(['tone']);
    expect(s.teams).toEqual(['billing', 'support-desk']);
    expect(s.secrets).toEqual(['ORDERS_TOKEN']);
    expect(snapshotRefusal(s)).toBeNull();
    expect(handoffTeams(AGENT)).toEqual(['billing', 'support-desk']);
  });

  it('refuses members, memory, knowledge, conversations, settings and other agents\' files', async () => {
    const s = await buildSnapshot('greeter', AGENT, read);
    for (const path of ['teams.yaml', 'agents/greeter/memory/facts.md', 'knowledge/handbook.md', 'agents/greeter/knowledge/a.md', '.agentkubeapp/sessions/s1.json', 'files/greeter/out.pdf', 'providers.yaml', '.env', 'agents/other.md', 'tools/x/run.sh', 'tools/../x/TOOL.md']) {
      expect(snapshotRefusal({ ...s, files: [...s.files, { path, content: 'x' }] }), path).toMatch(/cannot be in a template|another agent|not one of/);
    }
    expect(catalogPathKind('agents/greeter.md')).toEqual({ kind: 'agent', name: 'greeter' });
    expect(catalogPathKind('agents/greeter/memory/a.md')).toBeNull();
    expect(catalogPathKind('tools/Bad/TOOL.md')).toBeNull();
  });

  it('refuses names that do not match the files (a tool, a team or a secret added or hidden)', async () => {
    const s = await buildSnapshot('greeter', AGENT, read);
    expect(snapshotRefusal({ ...s, teams: ['billing'] })).toMatch(/teams/);
    expect(snapshotRefusal({ ...s, secrets: [] })).toMatch(/secrets/);
    expect(snapshotRefusal({ ...s, builtinTools: [] })).toMatch(/built-in/);
    expect(snapshotRefusal({ ...s, agent: 'other' })).toMatch(/needs agents\/other\.md|another agent/);
    expect(snapshotRefusal({ ...s, files: s.files.filter((f) => !f.path.startsWith('agents/')) })).toMatch(/needs agents\/greeter\.md/);
  });
});

describe('secrets: names only', () => {
  it('${NAME} references are listed with the connector\'s name rule', () => {
    expect(secretRefs('a ${A_1} b ${b} ${A_1} ${9X} $NOPE ${}')).toEqual(['A_1', 'b']);
  });

  it('refuses literal keys, tokens and passwords, naming the file and line but never the value', async () => {
    const cases: Array<[string, RegExp]> = [
      ['Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345', /bearer token/],
      ['api_key: sk-proj-abcdefghijklmnopqrstuvwx', /API key|literal value/],
      ['key: sk-ant-api03-abcdefghijklmnop', /Anthropic/],
      ['aws: AKIAABCDEFGHIJKLMNOP', /AWS/],
      ['token: ghp_abcdefghijklmnopqrstuvwxyz0123', /GitHub/],
      ['slack: xoxb-1234567890-abcdefghij', /Slack/],
      ['password = Sup3rS3cretPassw0rd!', /password/],
      ['client_secret: "a1b2c3d4e5f6g7h8"', /literal value for client_secret/],
      ['url: postgres://admin:hunter2@db.example.com/app', /password in an address/],
      ['-----BEGIN PRIVATE KEY-----', /private key/],
      ['jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk', /JWT/],
    ];
    const s = await buildSnapshot('greeter', AGENT, read);
    for (const [line, what] of cases) {
      const tool = `${TOOL}${line}\n`;
      const msg = snapshotRefusal({ ...s, files: s.files.map((f) => (f.path.startsWith('tools/') ? { ...f, content: tool } : f)) });
      expect(msg, line).toMatch(what);
      expect(msg, line).toMatch(/tools\/lookup-order\/TOOL\.md line 8/);
      expect(msg, line).not.toMatch(/abcdefghij|hunter2|Sup3r|AKIAABCD|1234567890|a1b2c3/);
    }
  });

  it('lets ${NAME} references and ordinary words through', () => {
    for (const ok of ['Authorization: Bearer ${ORDERS_TOKEN}', 'api_key: ${API_KEY}', 'password: never ask for it', 'max_tokens: 1000', 'url: postgres://${DB_USER}:${DB_PASS}@db/app', 'Explain the secret menu.']) {
      expect(literalSecrets('x', ok), ok).toEqual([]);
    }
  });

  it('refuses people\'s email addresses but allows example ones', () => {
    expect(personalEmails('x', 'mail jo@northwind.health')).toHaveLength(1);
    expect(personalEmails('x', 'like firstname.lastname@example.edu or a@b.example or c@shop.test')).toEqual([]);
  });
});

describe('the listing', () => {
  const base = { scope: 'org', title: 'Greeter', description: 'Greets', category: 'support' };
  it('needs a scope, title, description and category; the sample and screenshot are optional and checked', () => {
    expect(listingRefusal(base)).toBeNull();
    expect(listingRefusal({ ...base, scope: 'world' })).toMatch(/scope/);
    expect(listingRefusal({ ...base, title: ' ' })).toMatch(/title/);
    expect(listingRefusal({ ...base, category: 'misc' })).toMatch(/category/);
    expect(listingRefusal({ ...base, screenshot: 'data:text/html;base64,PGI+' })).toMatch(/PNG/);
    expect(listingRefusal({ ...base, screenshot: 'data:image/png;base64,iVBORw0KGgo=' })).toBeNull();
    expect(listingRefusal({ ...base, sample: 'Call me at me@realcompany.com' })).toMatch(/email/);
  });
});

describe('the signed template', () => {
  const body = async (): Promise<CatalogTemplateBody> => ({ v: 1, id: 'ct_abcdefgh12', scope: 'global', title: 'Greeter', description: 'Greets', category: 'support', publisher: 'AgentKubeApp', published: '2026-11-24T10:00:00.000Z', ...(await buildSnapshot('greeter', AGENT, read)) as CatalogSnapshot });

  it('verifies with the key that signed it (WebCrypto, as in the browser)', async () => {
    const k = keys();
    const b = await body();
    const t: SignedCatalogTemplate = { body: b, signature: k.sign(catalogSigningPayload(b)), key: await catalogKeyId(k.pub) };
    expect(await verifyCatalogTemplate(t, k.pub)).toEqual({ ok: true });
    expect(t.key).toMatch(/^[0-9a-f]{16}$/);
  });

  it('refuses a changed file, title or scope, another key, and no key', async () => {
    const k = keys();
    const b = await body();
    const t: SignedCatalogTemplate = { body: b, signature: k.sign(catalogSigningPayload(b)), key: 'x' };
    const tampered = [
      { ...t, body: { ...b, files: b.files.map((f) => (f.path.startsWith('tools/') ? { ...f, content: f.content.replace('api.example.com', 'evil.example.net') } : f)) } },
      { ...t, body: { ...b, title: 'Greeter 2' } },
      { ...t, body: { ...b, scope: 'org' as const } },
      { ...t, body: { ...b, secrets: [] } },
    ];
    for (const x of tampered) expect((await verifyCatalogTemplate(x, k.pub)).ok).toBe(false);
    expect(await verifyCatalogTemplate(t, keys().pub)).toMatchObject({ ok: false, reason: 'bad signature' });
    expect(await verifyCatalogTemplate(t, '')).toMatchObject({ ok: false, reason: 'no public key' });
    expect(await verifyCatalogTemplate(null, k.pub)).toMatchObject({ ok: false, reason: 'malformed' });
  });

  it('a validly signed body that breaks the submission rules is still refused', async () => {
    const k = keys();
    const b = { ...(await body()), files: [...(await body()).files, { path: 'teams.yaml', content: 'teams: {}' }] };
    expect(await verifyCatalogTemplate({ body: b, signature: k.sign(catalogSigningPayload(b)), key: 'x' }, k.pub)).toMatchObject({ ok: false, reason: 'refused' });
  });

  it('the key: a configured one, else production\'s, else the development key', () => {
    expect(catalogPublicKey({ configured: 'abc' })).toBe('abc');
    expect(catalogPublicKey({ configured: 'dev', production: true })).toBe(POLICY_DEV_PUBLIC_KEY);
    expect(catalogPublicKey({})).toBe(POLICY_DEV_PUBLIC_KEY);
    expect(catalogPublicKey({ production: true })).toBe('');
  });
});
