// Gallery, security review round 2: secrets in every listed form, encoded and obfuscated emails, the signed scope
// and organization, "Verified" from the signed body only. A regression test for each finding.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPairSync, sign } from 'node:crypto';
import { buildSnapshot, catalogSigningPayload, catalogVerified, literalSecrets, personalEmails, snapshotRefusal, verifyCatalogTemplate, type CatalogTemplateBody } from '../src/index.js';

const AGENT = '---\nname: greeter\ndescription: Greets\ntools:\n  - lookup-order\n---\n\n# Step 1: Greet\nAsk.\n- capture: order\n- do lookup-order(order={order})\n- else -> end\n';
const TOOL = '---\nname: lookup-order\ndescription: Looks up an order\n---\nGET https://api.example.com/orders/{order}\nAuthorization: Bearer ${ORDERS_TOKEN}\n';
const read = async (p: string) => (p === 'tools/lookup-order/TOOL.md' ? TOOL : null);

const SECRETS: Array<[string, string]> = [
  ['a base64-encoded key', 'note: c2stcHJvai1hYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5eg=='],
  ['a base64-encoded credential', 'creds: YWRtaW46aHVudGVyMg'],
  ['Authorization: Basic', 'Authorization: Basic dXNlcjpwYXNz'],
  ['Basic in prose', 'send Basic YWxhZGRpbjpvcGVuc2VzYW1l with it'],
  ['a short Bearer token', 'Authorization: Bearer abc123'],
  ['a short Bearer token without the header', 'curl -H "Bearer t0k3n"'],
  ['a literal Authorization header', 'Authorization: letmein'],
  ['an unnamed hex token', 'use 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b'],
  ['an unnamed base64 token', 'use Zm9vYmFyQmF6UXV4MTIzNDU2Nzg5MEFiQ2RFZg'],
  ['an unnamed base64url token', 'id dGhpc0lzQVNlY3JldEtleTEyMzQ1Njc4OTA_-x9'],
  ['?appid= in a URL', 'url: https://api.weather.example.com/data?q={city}&appid=d41d8cd98f'],
  ['?key= in a URL', 'GET https://maps.example.com/geo?key=AbCd1234'],
  ['?token= in a URL', 'https://x.example.com/?token=zz9'],
  ['?api_key= in a URL', 'https://x.example.com/a?b=1&api_key=k3y'],
  ['a URL-encoded key name in a URL', 'https://x.example.com/a?api%5Fkey=abc123'],
  ['password:', 'password: hunter2'],
  ['pwd=', 'connect with pwd=s3cret'],
  ['"password": in JSON', '{"user": "a", "password": "letmein"}'],
  ['passwd in YAML', '  passwd: correcthorse'],
  ['user:pass@ in a URL', 'db: mysql://root:toor@db.example.com/x'],
  ['high entropy next to a key-like name', 'signing_secret: qZx8Rk2LmWp4TfYv'],
  ['high entropy app id', 'app_id: kR9wQ2xLmP7sT4vB'],
];

describe('secrets in every form are refused, never masked', () => {
  for (const [name, line] of SECRETS) it(name, () => { expect(literalSecrets('f', line), line).not.toEqual([]); });

  it('the refusal names the file and line, never the value', async () => {
    const s = await buildSnapshot('greeter', AGENT, read);
    for (const [, line] of SECRETS) {
      const msg = snapshotRefusal({ ...s, files: s.files.map((f) => (f.path.startsWith('tools/') ? { ...f, content: `${TOOL}${line}\n` } : f)) }) ?? '';
      expect(msg, line).toMatch(/tools\/lookup-order\/TOOL\.md line 7 holds/);
      for (const piece of line.split(/[\s=:"'&?,{}]+/).filter((x) => x.length >= 6 && /\d/.test(x))) expect(msg, line).not.toContain(piece);
    }
  });

  it('lets ${NAME} references, {arg} placeholders, slugs and prose through', () => {
    for (const ok of [
      'Authorization: Bearer ${ORDERS_TOKEN}', 'Authorization: Basic ${BASIC_AUTH}', 'Authorization: ${AUTH_HEADER}', 'url: https://api.example.com/w?q={city}&appid=${WEATHER_KEY}',
      'password: never ask for it', 'Never share your password: say you cannot see it.', 'tools: lookup-invoice-for-patients-today', 'MAX_RETRY_COUNT_PER_DAY', 'key={key}',
      'Use the Bearer tokens the gateway issues.',
    ]) expect(literalSecrets('x', ok), ok).toEqual([]);
  });

  it('finds nothing in the example agents, skills and tools', () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../examples/northwind');
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = path.join(d, n); return statSync(p).isDirectory() ? (/^(memory|knowledge)$/.test(n) ? [] : walk(p)) : /\.md$/.test(n) ? [p] : []; });
    const files = ['agents', 'skills', 'tools'].flatMap((d) => walk(path.join(root, d)));
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) { const t = readFileSync(f, 'utf8'); expect([...literalSecrets(f, t), ...personalEmails(f, t)], f).toEqual([]); }
  });
});

describe('obfuscated and encoded email addresses are refused', () => {
  for (const line of ['mail jo%40northwind.health', 'jo [at] northwind [dot] health', 'jo(at)northwind.health', 'jo at northwind dot health', 'jo&#64;northwind.health', 'jo{at}northwind{dot}health', 'jo\\u0040northwind.health']) {
    it(line, () => expect(personalEmails('x', line)).toHaveLength(1));
  }
  it('example domains and plain prose stay allowed', () => {
    for (const ok of ['firstname.lastname@example.edu', 'name [at] example [dot] com', 'look at the invoice', 'meet at noon, then go']) expect(personalEmails('x', ok), ok).toEqual([]);
  });
});

describe('the signed scope and organization', () => {
  const k = generateKeyPairSync('ed25519');
  const pub = (k.publicKey.export({ type: 'spki', format: 'der' }) as Buffer).subarray(12).toString('base64url');
  const body = async (extra: Partial<CatalogTemplateBody>): Promise<CatalogTemplateBody> => ({ v: 1, id: 'ct_abcdefgh12', scope: 'org', org: 'acme', title: 'Greeter', description: 'Greets', category: 'support', publisher: 'Acme', published: '2026-11-24T10:00:00.000Z', ...(await buildSnapshot('greeter', AGENT, read)), ...extra });
  const t = async (extra: Partial<CatalogTemplateBody> = {}) => { const b = await body(extra); return { body: b, signature: sign(null, Buffer.from(catalogSigningPayload(b), 'utf8'), k.privateKey).toString('base64url'), key: 'x' }; };

  it('an organization template verifies only in its own organization', async () => {
    expect(await verifyCatalogTemplate(await t(), pub, { org: 'acme' })).toEqual({ ok: true });
    expect(await verifyCatalogTemplate(await t(), pub, { org: 'other' })).toMatchObject({ ok: false, reason: 'wrong organization' });
  });
  it('the organization is inside the signature; an org template without one, or a global one with one, is refused', async () => {
    const x = await t();
    expect(await verifyCatalogTemplate({ ...x, body: { ...x.body, org: 'other' } }, pub, { org: 'other' })).toMatchObject({ ok: false, reason: 'bad signature' });
    expect(await verifyCatalogTemplate({ ...x, body: { ...x.body, scope: 'global', org: undefined } }, pub)).toMatchObject({ ok: false, reason: 'bad signature' });
    expect(await verifyCatalogTemplate(await t({ org: undefined }), pub)).toMatchObject({ ok: false, reason: 'malformed' });
    expect(await verifyCatalogTemplate(await t({ scope: 'global' }), pub)).toMatchObject({ ok: false, reason: 'malformed' });
  });
  it('"Verified" comes only from the signed body', async () => {
    expect(catalogVerified(await t({ scope: 'global', org: undefined }))).toBe(true);
    expect(catalogVerified(await t())).toBe(false);
    expect(catalogVerified({ verified: true } as never)).toBe(false);
  });
});
