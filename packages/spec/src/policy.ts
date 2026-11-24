// The signed roles policy: `.agentkubeapp/policy/roles.md` in the organization's repository.
// Everyone can read it; only AgentKubeApp signs it (Ed25519, node.ts `verifyRolesMd`), so a hand edit never takes effect.
//
//   ---
//   org: "*"                   the organization id it is bound to, or * for the AgentKubeApp default
//   version: 1                 a positive integer; a runtime never goes to a lower one
//   issued: 2026-11-23         the day it was signed
//   signature: <base64url>     Ed25519 over `policySigningPayload` (below)
//   ---
//   # Roles and permissions
//   ## Matrix                  one markdown table: | Role | <the 14 areas> |, then one row per role (13), cells rwd / rw- / …
//   ## Roles                   - **<Role>**: <description>     (13 lines)
//   ## Grant rules             - <rule>
//   ## Production              - <rule>
//
// The parser is strict: every section once and only these, the table's columns exactly the design's areas in order, every
// role once in the design's order, no extra rows, cells three letters. Pure (no crypto): the harness can render a policy.

import { AREAS, CELL_RE, PM_SECTIONS, ROLES, ROLE_LABELS, type AreaPermissions, type Cell, type Matrix, type Role } from './roles-base.js';
import { isLocalStatePath } from './rename.js';

export const POLICY_DIR = '.agentkubeapp/policy';
export const ROLES_FILE = `${POLICY_DIR}/roles.md`;
export const GRANTS_FILE = `${POLICY_DIR}/grants.yaml`;
/** What the signature covers is prefixed with this, so a signature can never be replayed as a licence or a session. */
export const POLICY_SIGNING_DOMAIN = 'agentkubeapp-roles-policy/1';
/** The policy sections, in order. */
export const POLICY_SECTIONS = ['Matrix', 'Roles', 'Grant rules', 'Production'] as const;
const FRONT_KEYS = ['org', 'version', 'issued', 'signature'] as const;
/** The largest roles.md or grants.yaml read at all (step 4S round 2): bigger files are refused before any parsing or
 *  signature check, so a huge file cannot cost CPU. */
export const MAX_POLICY_BYTES = 256 * 1024;
/** Whether a text is over MAX_POLICY_BYTES (UTF-8). */
export function tooLarge(text: string): boolean {
  if (text.length > MAX_POLICY_BYTES) return true;
  if (text.length * 3 <= MAX_POLICY_BYTES) return false;
  return new TextEncoder().encode(text).length > MAX_POLICY_BYTES;
}
const B64U = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** A base64url signature with its unused trailing bits cleared: two spellings of the same bytes compare equal, so a flipped
 *  padding bit (which every decoder ignores) is not a different signature. */
export function canonicalSignature(sig: string): string {
  const s = String(sig ?? '').trim();
  const spare = s.length % 4 === 2 ? 4 : s.length % 4 === 3 ? 2 : 0;
  if (!spare || !s) return s;
  const i = B64U.indexOf(s[s.length - 1]);
  if (i < 0) return s;
  return s.slice(0, -1) + B64U[i & ~((1 << spare) - 1)];
}
/** What a signed policy is, independent of how it is spelled on disk (line endings, a byte-order mark, signature padding
 *  bits, quoting in the front matter): org, version, issue date, canonical signature and body. null when it does not parse. */
export function policyIdentity(text: string | null | undefined): string | null {
  if (text === null || text === undefined) return null;
  const p = parseRolesMd(text);
  return p.ok ? `${p.policy.org}\n${p.policy.version}\n${p.policy.issued}\n${canonicalSignature(p.policy.signature)}\n${p.policy.body}` : null;
}
const ORG_RE = /^(\*|[a-z0-9][a-z0-9-]{0,62})$/;
const ISSUED_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface PolicyFront { org: string; version: number; issued: string; signature: string }
export interface PolicyRole { id: Role; label: string; description: string; cells: Cell[] }
export interface RolesPolicy extends PolicyFront {
  /** The column labels, the design's areas in order. */
  sections: string[];
  roles: PolicyRole[];
  /** Grant rules then production rules, as written. */
  rules: string[];
  grantRules: string[];
  prodRules: string[];
  matrix: Matrix;
  /** The body (everything after the front matter), line endings normalised: what is signed with org, version and issued. */
  body: string;
}
export type ParseResult = { ok: true; policy: RolesPolicy } | { ok: false; error: string };

/** Line endings normalised (CRLF and lone CR become LF) and a leading byte-order mark dropped. A lone CR inside a line can
 *  therefore never hide text from the signature: it becomes a line break, which changes what is signed. */
export const normaliseText = (text: string): string => String(text ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');

/** Split the front matter (strict: the first line is `---`, keys org, version, issued, signature once each) from the body. */
export function splitPolicy(text: string): { ok: true; front: Record<string, string>; body: string } | { ok: false; error: string } {
  if (tooLarge(String(text ?? ''))) return { ok: false, error: `is larger than ${MAX_POLICY_BYTES / 1024} KB` };
  const t = normaliseText(text);
  if (!t.startsWith('---\n')) return { ok: false, error: 'no front matter (the file must start with ---)' };
  const end = t.indexOf('\n---\n', 3);
  if (end < 0) return { ok: false, error: 'the front matter is not closed with ---' };
  const front: Record<string, string> = {};
  for (const line of t.slice(4, end).split('\n')) {
    if (!line.trim()) continue;
    const m = /^([a-z]+):[ \t]*(.*?)[ \t]*$/.exec(line);
    if (!m) return { ok: false, error: `front matter line not understood: "${line.slice(0, 60)}"` };
    if (!(FRONT_KEYS as readonly string[]).includes(m[1])) return { ok: false, error: `unknown front matter key "${m[1]}"` };
    if (m[1] in front) return { ok: false, error: `front matter key "${m[1]}" appears twice` };
    front[m[1]] = m[2].replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');
  }
  return { ok: true, front, body: t.slice(end + 5) };
}

/** The bytes AgentKubeApp signs: a fixed domain, the organization, the version, the issue date, then the body. */
export function policySigningPayload(front: { org: string; version: number; issued: string }, body: string): string {
  return `${POLICY_SIGNING_DOMAIN}\norg=${front.org}\nversion=${front.version}\nissued=${front.issued}\n\n${normaliseText(body)}`;
}

const cellsOf = (line: string): string[] => {
  const s = line.trim();
  if (!s.startsWith('|') || !s.endsWith('|') || s.length < 2) return [];
  return s.slice(1, -1).split('|').map((x) => x.trim());
};

/** Parse a roles policy without checking its signature (node.ts `verifyRolesMd` does both). */
export function parseRolesMd(text: string): ParseResult {
  const split = splitPolicy(text);
  if (!split.ok) return split;
  const { front, body } = split;
  for (const k of FRONT_KEYS) if (!(k in front)) return { ok: false, error: k === 'signature' ? 'unsigned: no signature in the front matter' : `front matter needs ${k}` };
  if (!ORG_RE.test(front.org)) return { ok: false, error: `org "${front.org}" is not an organization id or *` };
  if (!/^[1-9]\d{0,8}$/.test(front.version)) return { ok: false, error: 'version must be a positive whole number' };
  if (!ISSUED_RE.test(front.issued) || Number.isNaN(Date.parse(front.issued))) return { ok: false, error: 'issued must be a date (YYYY-MM-DD)' };
  if (!/^[A-Za-z0-9_-]{40,200}$/.test(front.signature)) return { ok: false, error: front.signature ? 'the signature is not base64url' : 'unsigned: the signature is empty' };

  // Sections: `## <name>`, each of POLICY_SECTIONS exactly once, in order, nothing else at that level.
  const lines = body.split('\n');
  const at: Record<string, number> = {};
  const order: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const h = /^##(?!#)\s*(.*?)\s*$/.exec(lines[i]);
    if (!h) continue;
    if (!(POLICY_SECTIONS as readonly string[]).includes(h[1])) return { ok: false, error: `unknown section "## ${h[1]}"` };
    if (h[1] in at) return { ok: false, error: `section "## ${h[1]}" appears twice` };
    at[h[1]] = i; order.push(h[1]);
  }
  for (const s of POLICY_SECTIONS) if (!(s in at)) return { ok: false, error: `missing section "## ${s}"` };
  if (order.join('|') !== POLICY_SECTIONS.join('|')) return { ok: false, error: `sections must be in this order: ${POLICY_SECTIONS.join(', ')}` };
  const section = (name: string): string[] => {
    const i = order.indexOf(name);
    return lines.slice(at[name] + 1, i + 1 < order.length ? at[order[i + 1]] : lines.length);
  };
  // Text before the first section may not hold a table or a role line: everything that counts is in its section.
  if (lines.slice(0, at.Matrix).some((l) => l.trim().startsWith('|'))) return { ok: false, error: 'a table outside "## Matrix"' };
  for (const s of ['Roles', 'Grant rules', 'Production']) if (section(s).some((l) => l.trim().startsWith('|'))) return { ok: false, error: `a table inside "## ${s}"` };

  // The matrix: one contiguous table.
  const mx = section('Matrix');
  const tableIdx = mx.map((l, i) => (l.trim().startsWith('|') ? i : -1)).filter((i) => i >= 0);
  if (!tableIdx.length) return { ok: false, error: 'no table in "## Matrix"' };
  if (tableIdx[tableIdx.length - 1] - tableIdx[0] !== tableIdx.length - 1) return { ok: false, error: 'the matrix must be one table (a second table or a broken row was found)' };
  const rows = tableIdx.map((i) => mx[i]);
  const head = cellsOf(rows[0]);
  if (head[0] !== 'Role' || head.length !== PM_SECTIONS.length + 1 || PM_SECTIONS.some((s, i) => head[i + 1] !== s)) return { ok: false, error: `the table header must be | Role | ${PM_SECTIONS.join(' | ')} |` };
  const sep = cellsOf(rows[1] ?? '');
  if (sep.length !== head.length || sep.some((c) => !/^:?-{3,}:?$/.test(c))) return { ok: false, error: 'the table needs a |---| separator row under its header' };
  const body2 = rows.slice(2);
  if (body2.length !== ROLES.length) return { ok: false, error: `the matrix must have exactly ${ROLES.length} role rows (found ${body2.length})` };
  const matrix = {} as Matrix;
  const cellsByRole = {} as Record<Role, Cell[]>;
  for (let i = 0; i < body2.length; i++) {
    const cells = cellsOf(body2[i]);
    const want = ROLES[i];
    if (cells[0] !== ROLE_LABELS[want]) return { ok: false, error: `row ${i + 1} must be ${ROLE_LABELS[want]} (found "${cells[0] ?? ''}")` };
    if (cells.length !== head.length) return { ok: false, error: `${ROLE_LABELS[want]}: expected ${PM_SECTIONS.length} cells, found ${cells.length - 1}` };
    const bad = cells.slice(1).find((c) => !CELL_RE.test(c));
    if (bad !== undefined) return { ok: false, error: `${ROLE_LABELS[want]}: cell "${bad}" is not like rwd, rw- or r--` };
    cellsByRole[want] = cells.slice(1);
    matrix[want] = Object.fromEntries(AREAS.map((a, j) => [a, cells[j + 1]])) as AreaPermissions;
  }

  // Role descriptions: "- **Label**: description", each role once, in order, nothing else as a list item.
  const items = (name: string) => section(name).filter((l) => /^\s*[-*]\s/.test(l)).map((l) => l.replace(/^\s*[-*]\s+/, '').trim());
  const descLines = items('Roles');
  if (descLines.length !== ROLES.length) return { ok: false, error: `"## Roles" must describe exactly ${ROLES.length} roles (found ${descLines.length})` };
  const roles: PolicyRole[] = [];
  for (let i = 0; i < ROLES.length; i++) {
    const m = /^\*\*(.+?)\*\*:\s*(.+)$/.exec(descLines[i]);
    const want = ROLES[i];
    if (!m || m[1] !== ROLE_LABELS[want]) return { ok: false, error: `"## Roles" line ${i + 1} must be "- **${ROLE_LABELS[want]}**: <description>"` };
    roles.push({ id: want, label: ROLE_LABELS[want], description: m[2].trim(), cells: cellsByRole[want] });
  }
  const grantRules = items('Grant rules');
  const prodRules = items('Production');
  if (!grantRules.length) return { ok: false, error: '"## Grant rules" is empty' };
  if (!prodRules.length) return { ok: false, error: '"## Production" is empty' };
  return {
    ok: true,
    policy: {
      org: front.org, version: Number(front.version), issued: front.issued, signature: front.signature,
      sections: [...PM_SECTIONS], roles, grantRules, prodRules, rules: [...grantRules, ...prodRules], matrix, body,
    },
  };
}

/** Replace (or add) the front matter, keeping the body byte for byte: what the signing tool writes. */
export function withFront(front: PolicyFront, body: string): string {
  return `---\norg: "${front.org}"\nversion: ${front.version}\nissued: ${front.issued}\nsignature: ${front.signature}\n---\n${normaliseText(body)}`;
}

/** The view every screen reads (GET /api/policy's `matrix`): sections and the roles with their cells. */
export function policyMatrixView(p: Pick<RolesPolicy, 'sections' | 'roles'>): { sections: string[]; roles: Array<{ id: Role; label: string; description: string; cells: string[] }> } {
  return { sections: [...p.sections], roles: p.roles.map((r) => ({ id: r.id, label: r.label, description: r.description, cells: [...r.cells] })) };
}

/** A matrix as one header value: 13 rows of 42 letters in role order, dot-separated. */
export const encodeMatrix = (m: Matrix): string => ROLES.map((r) => AREAS.map((a) => m[r][a]).join('')).join('.');
/** Back from `encodeMatrix`; null when it is not exactly 13 well-formed rows. */
export function decodeMatrix(s: string | null | undefined): Matrix | null {
  const rows = String(s ?? '').split('.');
  if (rows.length !== ROLES.length) return null;
  const out = {} as Matrix;
  for (let i = 0; i < ROLES.length; i++) {
    if (!new RegExp(`^([r-][w-][d-]){${AREAS.length}}$`).test(rows[i])) return null;
    out[ROLES[i]] = Object.fromEntries(AREAS.map((a, j) => [a, rows[i].slice(j * 3, j * 3 + 3)])) as AreaPermissions;
  }
  return out;
}

// ---- the guarded paths ------------------------------------------------------------------------------------------------

/**
 * Whether a workspace path is (or contains, or sits inside) the guarded policy folder, however it is written: `./`, `//`,
 * `.` and `..` segments, backslashes, any letter case, and trailing dots or spaces on a segment (which Windows drops).
 *   'roles'  .agentkubeapp/policy/roles.md
 *   'grants' .agentkubeapp/policy/grants.yaml
 *   'other'  the rest of the committed .agentkubeapp/ entries (runtime.json, the licence, its ignore file, the rest of
 *            policy/), or the folders themselves: readable, never written through the files API
 *   'state'  the runtime's local state (everything else in .agentkubeapp/, all of the old .agentkube/ and .agentfile/) and
 *            every .env* file, at any depth, which no file call may touch
 *   null     not guarded
 * A path that climbs out of the workspace is not guarded here (the store refuses it anyway).
 */
export function policyPathKind(path: string | null | undefined): 'roles' | 'grants' | 'other' | 'state' | null {
  const parts: string[] = [];
  // round 3 (projects): percent-encoding decoded first, as projects.ts normalizePath does
  for (const raw of (() => { let p = String(path ?? ''); for (let i = 0; i < 3 && /%[0-9a-f]{2}/i.test(p); i++) { try { p = decodeURIComponent(p); } catch { break; } } return p; })().replace(/\\/g, '/').split('/')) {
    const seg = raw.replace(/[. ]+$/, (m) => (raw === '.' || raw === '..' ? m : '')).trim();
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (!parts.length) return null; parts.pop(); continue; }
    parts.push(seg.toLowerCase());
  }
  if (!parts.length) return null;
  // Round 3: the runtime's local state (session secret, logs, indexes; .agentkube/ before.agentfile/ before that):
  // all of the old folders, and everything in .agentkubeapp/ but the committed entries (rename.ts isLocalStatePath).
  if (isLocalStatePath(parts.join('/'))) return 'state';
  // Round 5: a.env file anywhere (.env, .env.local, .envrc…) holds keys and never names a trust setting through the
  // files API: never read, written or deleted here.
  if (parts.some((p) => p.startsWith('.env'))) return 'state';
  // A project's own policy folder (projects.ts): projects/<slug>/.agentkubeapp/policy/grants.yaml is that project's roles,
  // the rest of projects/<slug>/.agentkubeapp/ is guarded like the organization's.
  if (parts[0] === 'projects' && parts.length >= 3 && parts[2] === '.agentkubeapp') {
    if (parts.length === 5 && parts[3] === 'policy' && parts[4] === 'grants.yaml') return 'grants';
    return 'other';
  }
  if (parts[0] !== '.agentkubeapp') return null;
  if (parts.length === 1) return 'other';
  // Round 5: the whole folder is the runtime's (runtime.json, the licence, the policy): never written through the files API.
  if (parts[1] !== 'policy') return 'other';
  if (parts.length === 3 && parts[2] === 'roles.md') return 'roles';
  if (parts.length === 3 && parts[2] === 'grants.yaml') return 'grants';
  return 'other';
}
export const isPolicyPath = (path: string | null | undefined): boolean => policyPathKind(path) !== null;
