// Gallery templates: what a submission may hold, the secret rules, and the signed form of a published template.
// Public and pure (no Node imports), so the harness checks a template in the browser and any runtime checks it in Node
// with the same code. Storing, approving and signing are AgentKubeApp's catalog service (agentkubeapp-cloud, control).
//
// A submission is a snapshot of one agent: its file `agents/<name>.md`, the `tools/<t>/TOOL.md` of each tool it lists,
// the `skills/<s>/SKILL.md` of each skill it lists, and the names of the teams it hands off to. Nothing else: no
// members, emails, conversations, memory or knowledge content. Secrets travel only as `${NAME}` references; a value
// that looks like a key, token or password is refused.
//
// Signing: Ed25519 by AgentKubeApp's policy key (the key that signs roles.md) over `catalogSigningPayload(body)`:
// a fixed domain line, then the body as JSON with sorted keys. Verifying needs only the public key.

import { parseAgent } from './parse.js';

// ---- secret names and references (the connector's rules, packages/gateway/connector: wire.ts SECRET_NAME) --------------

/** A secret's name, as Keys and secrets and the connector's inventory accept it. */
export const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const SECRET_REF = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
/** The `${NAME}` references in a text, in order of first use, each once. */
export function secretRefs(text: string): string[] {
  const out: string[] = [];
  for (const m of String(text ?? '').matchAll(SECRET_REF)) if (SECRET_NAME.test(m[1]) && !out.includes(m[1])) out.push(m[1]);
  return out;
}

// ---- what a template is ------------------------------------------------------------------------------------------------

export const CATALOG_CATEGORIES = ['support', 'hr', 'sales', 'content', 'operations'] as const;
export type CatalogCategory = (typeof CATALOG_CATEGORIES)[number];
export const CATALOG_CATEGORY_LABELS: Record<CatalogCategory, string> = { support: 'Support', hr: 'HR', sales: 'Sales', content: 'Content', operations: 'Operations' };
/** Who sees a published template: the submitting organization only, or everyone (approved by AgentKubeApp staff). */
export type CatalogScope = 'org' | 'global';
export const CATALOG_SCOPES: readonly CatalogScope[] = ['org', 'global'];
export const CATALOG_SCOPE_LABELS: Record<CatalogScope, string> = { org: 'This organization', global: 'Everyone' };

export const CATALOG_LIMITS = {
  maxFiles: 41, maxFileBytes: 128 * 1024, maxTotalBytes: 512 * 1024,
  title: 80, description: 400, sample: 4000, note: 1000,
  /** A screenshot or sample image: a data: URL (PNG, JPEG or WebP). */
  screenshotBytes: 400 * 1024,
} as const;

export interface CatalogFile { path: string; content: string }
/** What a submission carries besides its title and description. */
export interface CatalogSnapshot {
  /** The agent's name (its file is agents/<agent>.md). */
  agent: string;
  /** agents/<agent>.md, tools/<t>/TOOL.md and skills/<s>/SKILL.md, nothing else. */
  files: CatalogFile[];
  /** Every tool the agent lists; `builtinTools` are those without a tools/<t>/TOOL.md (they come with the runtime). */
  tools: string[];
  builtinTools: string[];
  skills: string[];
  /** Teams it hands off to: names only, never members. */
  teams: string[];
  /** `${NAME}` references across the files: names only, never values. */
  secrets: string[];
}

/** The body of a published template: exactly what is signed. */
export interface CatalogTemplateBody extends CatalogSnapshot {
  v: 1;
  id: string;
  scope: CatalogScope;
  /** Round 2: the organization an organization template belongs to (signed); absent for everyone's templates. */
  org?: string;
  title: string;
  description: string;
  category: CatalogCategory;
  /** A sample of the agent's output, optional. */
  sample?: string;
  /** A screenshot: a data: URL, optional. */
  screenshot?: string;
  /** Who published it: the organization's name (org scope), or AgentKubeApp (everyone). */
  publisher: string;
  /** ISO time it was approved and signed. */
  published: string;
}
export interface SignedCatalogTemplate { body: CatalogTemplateBody; signature: string; /** Short id of the key (catalogKeyId). */ key: string }

export const CATALOG_SIGNING_DOMAIN = 'agentkubeapp-catalog-template-v1';

/** JSON with object keys sorted and undefined left out, so the same template always gives the same bytes. */
export function stableJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : stableJson(x))).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(',')}}`;
}
/** The exact text that is signed. */
export function catalogSigningPayload(body: CatalogTemplateBody): string {
  return `${CATALOG_SIGNING_DOMAIN}\n${stableJson(body)}`;
}

// ---- paths -------------------------------------------------------------------------------------------------------------

const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const agentFilePath = (agent: string) => `agents/${agent}.md`;
export const toolFilePath = (tool: string) => `tools/${tool}/TOOL.md`;
export const skillFilePath = (skill: string) => `skills/${skill}/SKILL.md`;
/** What a path in a submission is; null: not allowed in one (memory, knowledge, settings, anything else). */
export function catalogPathKind(p: string): { kind: 'agent' | 'tool' | 'skill'; name: string } | null {
  if (typeof p !== 'string' || p.includes('..') || p.includes('//') || p.includes('\\')) return null;
  let m = /^agents\/([^/]+)\.md$/.exec(p);
  if (m && NAME.test(m[1])) return { kind: 'agent', name: m[1] };
  m = /^tools\/([^/]+)\/TOOL\.md$/.exec(p);
  if (m && NAME.test(m[1])) return { kind: 'tool', name: m[1] };
  m = /^skills\/([^/]+)\/SKILL\.md$/.exec(p);
  if (m && NAME.test(m[1])) return { kind: 'skill', name: m[1] };
  return null;
}

/** The team names an agent hands off to: `builder.handoff.team` and each step's `- handoff: <team>`. */
export function handoffTeams(agentFile: string): string[] {
  const { agent } = parseAgent(agentFile);
  const out: string[] = [];
  const add = (t: unknown) => { if (typeof t === 'string' && t.trim() && !out.includes(t.trim())) out.push(t.trim()); };
  add(agent?.frontmatter.builder?.handoff?.team);
  for (const s of agent?.steps ?? []) add(s.handoff);
  return out;
}

/**
 * Builds a snapshot from an agent's file and a reader for the others (null: the file is not there). Tools without a
 * TOOL.md are recorded as built-in; a listed skill without a SKILL.md is left out. Throws when the agent does not parse.
 */
export async function buildSnapshot(agent: string, agentFile: string, read: (path: string) => Promise<string | null>): Promise<CatalogSnapshot> {
  const parsed = parseAgent(agentFile).agent;
  if (!parsed) throw new Error(`agents/${agent}.md does not parse`);
  const tools = (parsed.frontmatter.tools ?? []).filter((t): t is string => typeof t === 'string');
  const skills = (parsed.frontmatter.skills ?? []).filter((t): t is string => typeof t === 'string');
  const files: CatalogFile[] = [{ path: agentFilePath(agent), content: agentFile }];
  const builtinTools: string[] = [];
  for (const t of tools) {
    const c = NAME.test(t) ? await read(toolFilePath(t)) : null;
    if (c === null) builtinTools.push(t); else files.push({ path: toolFilePath(t), content: c });
  }
  const withSkills: string[] = [];
  for (const s of skills) {
    const c = NAME.test(s) ? await read(skillFilePath(s)) : null;
    if (c !== null) { files.push({ path: skillFilePath(s), content: c }); withSkills.push(s); }
  }
  return { agent, files, tools, builtinTools, skills: withSkills, teams: handoffTeams(agentFile), secrets: [...new Set(files.flatMap((f) => secretRefs(f.content)))].sort() };
}

// ---- secrets and personal data -------------------------------------------------------------------------------------------

// The scanners live in scan.ts (round 2: encoded, short and unnamed secrets, passwords in any form, obfuscated addresses).
import { literalSecrets, personalEmails, type CatalogFinding } from './scan.js';
export { literalSecrets, personalEmails, type CatalogFinding };

const textOk = (v: unknown, max: number) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const SCREENSHOT = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;

/**
 * Why a submission is refused, or null. Checks the snapshot's shape (only the agent's own file, its listed tools' and
 * skills' files), sizes, the names it reports (tools, skills, teams, secrets must match the files), literal secrets and
 * people's email addresses. The message names the file and line, never the value.
 */
export function snapshotRefusal(s: unknown): string | null {
  if (!s || typeof s !== 'object') return 'the snapshot is missing';
  const x = s as Partial<CatalogSnapshot>;
  if (typeof x.agent !== 'string' || !NAME.test(x.agent)) return 'the agent name is not valid';
  if (!Array.isArray(x.files) || !x.files.length) return 'the snapshot has no files';
  if (x.files.length > CATALOG_LIMITS.maxFiles) return `a template holds at most ${CATALOG_LIMITS.maxFiles} files`;
  for (const k of ['tools', 'builtinTools', 'skills', 'teams', 'secrets'] as const) if (!Array.isArray(x[k]) || !(x[k] as unknown[]).every((v) => typeof v === 'string')) return `${k} must be a list of names`;
  let total = 0;
  const seen = new Set<string>();
  const agentPath = agentFilePath(x.agent);
  let agentFile: string | null = null;
  const tools = new Set<string>(); const skills = new Set<string>();
  for (const f of x.files as unknown[]) {
    const ff = f as Partial<CatalogFile>;
    if (!ff || typeof ff.path !== 'string' || typeof ff.content !== 'string') return 'each file needs a path and content';
    const kind = catalogPathKind(ff.path);
    if (!kind) return `${ff.path.slice(0, 120)} cannot be in a template: only the agent's file, its tools' TOOL.md and its skills' SKILL.md`;
    if (seen.has(ff.path)) return `${ff.path} is listed twice`;
    seen.add(ff.path);
    const n = new TextEncoder().encode(ff.content).length;
    if (n > CATALOG_LIMITS.maxFileBytes) return `${ff.path} is larger than ${CATALOG_LIMITS.maxFileBytes / 1024} KB`;
    total += n;
    if (kind.kind === 'agent') { if (ff.path !== agentPath) return `${ff.path} is another agent's file: a template holds one agent`; agentFile = ff.content; }
    if (kind.kind === 'tool') tools.add(kind.name);
    if (kind.kind === 'skill') skills.add(kind.name);
  }
  if (total > CATALOG_LIMITS.maxTotalBytes) return `the template is larger than ${CATALOG_LIMITS.maxTotalBytes / 1024} KB`;
  if (agentFile === null) return `the snapshot needs ${agentPath}`;
  const parsed = parseAgent(agentFile);
  if (!parsed.agent) return `${agentPath} does not parse`;
  if (parsed.agent.frontmatter.name !== x.agent) return `${agentPath} names a different agent (${String(parsed.agent.frontmatter.name).slice(0, 64)})`;
  const listedTools = (parsed.agent.frontmatter.tools ?? []).map(String);
  const listedSkills = (parsed.agent.frontmatter.skills ?? []).map(String);
  for (const t of tools) if (!listedTools.includes(t)) return `tools/${t} is not one of the agent's tools`;
  for (const t of skills) if (!listedSkills.includes(t)) return `skills/${t} is not one of the agent's skills`;
  const same = (a: string[], b: string[]) => a.length === b.length && [...a].sort().every((v, i) => v === [...b].sort()[i]);
  if (!same(x.tools!, listedTools)) return 'the tools listed do not match the agent file';
  if (!same(x.builtinTools!, listedTools.filter((t) => !tools.has(t)))) return 'the built-in tools listed do not match the files';
  if (!same(x.skills!, [...skills])) return 'the skills listed do not match the files';
  if (!same(x.teams!, handoffTeams(agentFile))) return 'the teams listed do not match the agent file';
  const files = x.files as CatalogFile[];
  if (!same(x.secrets!, [...new Set(files.flatMap((f) => secretRefs(f.content)))])) return 'the secrets listed do not match the ${NAME} references in the files';
  for (const f of files) {
    const bad = literalSecrets(f.path, f.content)[0];
    if (bad) return `${bad.path} line ${bad.line} holds ${bad.what}. Keep secrets in Keys and secrets and write \${NAME} instead`;
    const mail = personalEmails(f.path, f.content)[0];
    if (mail) return `${mail.path} line ${mail.line} holds ${mail.what}. Templates never carry people's addresses: use a team or a \${NAME}`;
  }
  return null;
}

/** Why the listing details are refused, or null: title, description, category, optional sample and screenshot. */
export function listingRefusal(l: { title?: unknown; description?: unknown; category?: unknown; sample?: unknown; screenshot?: unknown; scope?: unknown }): string | null {
  if (!CATALOG_SCOPES.includes(l.scope as CatalogScope)) return 'scope must be org (this organization) or global (everyone)';
  if (!textOk(l.title, CATALOG_LIMITS.title)) return `a title is needed (at most ${CATALOG_LIMITS.title} characters)`;
  if (!textOk(l.description, CATALOG_LIMITS.description)) return `a description is needed (at most ${CATALOG_LIMITS.description} characters)`;
  if (!CATALOG_CATEGORIES.includes(l.category as CatalogCategory)) return `category must be one of ${CATALOG_CATEGORIES.join(', ')}`;
  if (l.sample !== undefined && l.sample !== null && l.sample !== '' && (typeof l.sample !== 'string' || l.sample.length > CATALOG_LIMITS.sample)) return `the sample output is at most ${CATALOG_LIMITS.sample} characters`;
  if (l.screenshot !== undefined && l.screenshot !== null && l.screenshot !== '') {
    if (typeof l.screenshot !== 'string' || !SCREENSHOT.test(l.screenshot)) return 'the screenshot must be a PNG, JPEG or WebP image';
    if (l.screenshot.length > Math.ceil(CATALOG_LIMITS.screenshotBytes * 4 / 3) + 40) return `the screenshot is larger than ${CATALOG_LIMITS.screenshotBytes / 1024} KB`;
  }
  for (const [k, v] of [['title', l.title], ['description', l.description], ['sample', l.sample]] as const) {
    if (typeof v !== 'string') continue;
    const bad = literalSecrets(k, v)[0] ?? personalEmails(k, v)[0];
    if (bad) return `the ${k} holds ${bad.what}`;
  }
  return null;
}

// ---- verifying ---------------------------------------------------------------------------------------------------------

type SubtleLike = {
  importKey(format: 'raw', key: Uint8Array, alg: { name: string }, extractable: boolean, uses: string[]): Promise<unknown>;
  verify(alg: { name: string }, key: unknown, signature: Uint8Array, data: Uint8Array): Promise<boolean>;
  digest(alg: string, data: Uint8Array): Promise<ArrayBuffer>;
};
const subtle = (): SubtleLike | null => (globalThis as unknown as { crypto?: { subtle?: SubtleLike } }).crypto?.subtle ?? null;
function fromB64url(s: string): Uint8Array {
  const b = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b + '='.repeat((4 - (b.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** A key's short id: the first 16 hex characters of SHA-256 over the raw public key. */
export async function catalogKeyId(publicKey: string): Promise<string> {
  const s = subtle(); if (!s) return '';
  const h = new Uint8Array(await s.digest('SHA-256', fromB64url(publicKey)));
  return [...h.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export type CatalogCheck = { ok: true } | { ok: false; reason: 'malformed' | 'no public key' | 'no crypto' | 'bad signature' | 'refused' | 'wrong organization'; message: string };

/**
 * Whether a published template is untampered: its body still meets the submission rules and the signature is
 * AgentKubeApp's over exactly this body. Works in browsers and Node (WebCrypto Ed25519).
 */
export async function verifyCatalogTemplate(t: SignedCatalogTemplate | null | undefined, publicKey: string, where?: { org: string }): Promise<CatalogCheck> {
  if (!t || typeof t !== 'object' || !t.body || typeof t.signature !== 'string') return { ok: false, reason: 'malformed', message: 'the template is not in the signed form' };
  if (!publicKey) return { ok: false, reason: 'no public key', message: 'no catalog public key is configured' };
  const s = subtle(); if (!s) return { ok: false, reason: 'no crypto', message: 'this browser cannot check signatures (WebCrypto Ed25519)' };
  const b = t.body;
  if (b.v !== 1 || typeof b.id !== 'string' || !CATALOG_SCOPES.includes(b.scope)) return { ok: false, reason: 'malformed', message: 'the template body is malformed' };
  let good = false;
  try {
    const key = await s.importKey('raw', fromB64url(publicKey), { name: 'Ed25519' }, false, ['verify']);
    good = await s.verify({ name: 'Ed25519' }, key, fromB64url(t.signature), new TextEncoder().encode(catalogSigningPayload(b)));
  } catch { good = false; }
  if (!good) return { ok: false, reason: 'bad signature', message: 'the signature does not match this template: it was changed after AgentKubeApp signed it' };
  const refused = snapshotRefusal(b) ?? listingRefusal(b);
  if (refused) return { ok: false, reason: 'refused', message: refused };
  // Round 2: the signed scope says where the template may be used: an organization's own only there, everyone's anywhere
  if (b.scope === 'org' ? typeof b.org !== 'string' || !b.org : b.org !== undefined) return { ok: false, reason: 'malformed', message: 'the template does not say which organization it belongs to' };
  if (where && b.scope === 'org' && b.org !== where.org) return { ok: false, reason: 'wrong organization', message: `this template belongs to another organization (${b.org})` };
  return { ok: true };
}
/** "Verified": a template for everyone, approved by AgentKubeApp, as its signed body says (never an unsigned field). */
export const catalogVerified = (t: SignedCatalogTemplate | null | undefined): boolean => t?.body?.scope === 'global';
