// Gallery submissions (round 2 of the security review): literal secrets and people's addresses in a template's files
// and listing. Refused, never masked: the finding names the file, the line and what it looks like, never the value.
// Pure (no Node imports): the harness says what to fix before sending, and the server decides.

/** Values that are keys or tokens whatever they are next to: well-known key formats, bearer and Basic credentials, any
 *  literal Authorization header, keys in query strings, passwords in addresses and passwords in any `name: value` form. */
const TOKEN_PATTERNS: Array<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
  [/\bsk-ant-[A-Za-z0-9_-]{10,}/, 'an Anthropic API key'],
  [/\b(?:sk|pk|rk)-(?:proj-)?[A-Za-z0-9_-]{20,}/, 'an API key'],
  [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/, 'a Stripe key'],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, 'an AWS access key'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/, 'a GitHub token'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/, 'a GitHub token'],
  [/\bglpat-[A-Za-z0-9_-]{16,}/, 'a GitLab token'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, 'a Slack token'],
  [/hooks\.slack\.com\/services\/T[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+/, 'a Slack webhook'],
  [/\bAIza[0-9A-Za-z_-]{30,}/, 'a Google API key'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/, 'a signed token (JWT)'],
  // a bearer token of any length with a digit or symbol in it, or 12 characters of anything
  [/\bBearer\s+(?!\$\{)(?:(?=[A-Za-z0-9._~+/=-]*[0-9._~+/=])[A-Za-z0-9._~+/=-]{4,}|[A-Za-z0-9._~+/=-]{12,})/, 'a bearer token'],
  [/\bBasic\s+(?!\$\{)[A-Za-z0-9+/]{6,}={0,2}/, 'a Basic credential'],
  // an Authorization header whose value is anything but a ${NAME} reference (after an optional scheme)
  [/\bAuthorization["']?\s*[:=]\s*["']?(?!\s*(?:(?:Bearer|Basic|Token|Bot|Digest)\s+)?\$\{[A-Za-z_][A-Za-z0-9_]*\}\s*["']?\s*(?:[,;}]|$))\S/i, 'a literal Authorization header'],
  [/[?&](?:appid|app_id|apikey|api_key|api-key|key|token|access_token|auth|auth_token|secret|client_secret|password|passwd|pwd|pass|sig|signature|private_token)=(?!\$\{|\{)[^&\s'"#]{3,}/i, 'a key in an address'],
  [/\b[a-z][a-z0-9+.-]*:\/\/(?!\$\{)[^\s/:@'"]+:(?!\$\{)[^\s/@'"]+@/i, 'a password in an address'],
  // a password as the whole value after password: / pwd= (a sentence after "password:" is prose, not a value)
  [/\b(?:password|passwd|pwd|passphrase|pass)\b["']?\s*[:=]\s*["']?(?!\$\{|\{)[^\s"',;}]{3,}["']?\s*(?:[,;}]|$)/i, 'a password'],
];
/** A key-like name followed by `:` or `=` and a literal value (not `${NAME}` or `{arg}`), 8 or more characters, no spaces. */
const ASSIGNED = /\b([A-Za-z0-9_-]*(?:api[_-]?key|apikey|app[_-]?id|secret|token|password|passwd|pwd|access[_-]?key|private[_-]?key|client[_-]?secret|auth[_-]?key|credentials?|signature))["']?\s*[:=]\s*["']?(?!\$\{|\{)([A-Za-z0-9_\-./+=~!@#%^*]{8,})/gi;

/** Shannon entropy in bits per character. */
export function entropy(s: string): number {
  const n = new Map<string, number>();
  for (const ch of s) n.set(ch, (n.get(ch) ?? 0) + 1);
  let e = 0;
  for (const k of n.values()) { const p = k / s.length; e -= p * Math.log2(p); }
  return e;
}

/** A run of 20+ token characters that is not a word, a slug or an identifier: hex with digits, base64 with padding, or
 *  mixed case with digits and high entropy (an unnamed key, or a base64-encoded one). */
const RUN = /[A-Za-z0-9+/=_-]{20,}/g;
export function unnamedToken(run: string): boolean {
  const t = run.replace(/^[-_/]+|[-_/]+$/g, '');
  if (t.length < 20) return false;
  // a slug or identifier made of word segments (lookup-invoice-for-patients, MAX_RETRY_COUNT_PER_DAY, a/b/c paths)
  if (/^[A-Za-z][A-Za-z0-9]*(?:[-_/][A-Za-z0-9]+)*$/.test(t) && t.split(/[-_/]/).every((seg) => seg.length <= 14 && (seg.match(/\d/g) ?? []).length <= 4)) return false;
  const digits = (t.match(/\d/g) ?? []).length;
  if (/^[0-9a-fA-F]+$/.test(t)) return digits >= 4 && /[a-fA-F]/.test(t);
  if (t.length >= 20 && /^[A-Za-z0-9+/]+={1,2}$/.test(t)) return true;
  return /[a-z]/.test(t) && /[A-Z]/.test(t) && digits >= 2 && entropy(t) >= 3.6;
}

/** The same text with encoded and obfuscated address parts made plain: %40, &#64;, @, (at), [at], " at " … " dot ". */
export function plainAddresses(text: string): string {
  let t = text.replace(/%40/gi, '@').replace(/%2e/gi, '.').replace(/&#0*64;|&#x0*40;|&commat;/gi, '@').replace(/&#0*46;|&#x0*2e;|&period;/gi, '.').replace(/\\u0040|\\x40/gi, '@');
  const AT = String.raw`(?:\s*\[\s*at\s*\]\s*|\s*\(\s*at\s*\)\s*|\s*\{\s*at\s*\}\s*|\s*<\s*at\s*>\s*|\s+at\s+)`;
  const DOT = String.raw`(?:\s*\[\s*dot\s*\]\s*|\s*\(\s*dot\s*\)\s*|\s*\{\s*dot\s*\}\s*|\s*<\s*dot\s*>\s*|\s+dot\s+)`;
  // name [at] domain [dot] com · name(at)domain.com · name at domain dot com (a spelled "dot" is needed after a plain " at ")
  t = t.replace(new RegExp(String.raw`([A-Za-z0-9._%+-]+)(${AT})([A-Za-z0-9-]+(?:(?:${DOT}|\.)[A-Za-z0-9-]+)+)`, 'gi'), (m, user: string, at: string, dom: string) => {
    if (/^\s+at\s+$/i.test(at) && !new RegExp(DOT, 'i').test(dom)) return m;
    return `${user}@${dom.replace(new RegExp(DOT, 'gi'), '.')}`;
  });
  return t;
}

/** Addresses that belong to nobody (RFC 2606 and 6761): allowed as examples. */
const EXAMPLE_DOMAIN = /(^|\.)(example\.(com|org|net|edu)|example|test|invalid|localhost)$/i;
const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;

export interface CatalogFinding { path: string; line: number; what: string }

function decodeOnce(text: string): string {
  try { return decodeURIComponent(text.replace(/%(?![0-9a-f]{2})/gi, '%25')); } catch { return text; }
}
function fromBase64(s: string): string | null {
  try {
    const padded = s.length % 4 ? s + '='.repeat(4 - (s.length % 4)) : s;
    const d = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
    return /^[\x20-\x7e]+$/.test(d) ? d : null;
  } catch { return null; }
}

/** Literal secrets in a file: values that look like keys, tokens or passwords. Never returns the value itself. */
export function literalSecrets(path: string, content: string): CatalogFinding[] {
  const out: CatalogFinding[] = [];
  String(content ?? '').split('\n').forEach((text, i) => {
    const line = i + 1;
    const add = (what: string) => { if (!out.some((f) => f.line === line && f.what === what)) out.push({ path, line, what }); };
    const scan = (t: string) => {
      for (const [re, what] of TOKEN_PATTERNS) if (re.test(t)) add(what);
      for (const m of t.matchAll(ASSIGNED)) { const v = m[2]; if (/[\d!@#%^*+/=~.]/.test(v) || entropy(v) >= 3.2) add(`a literal value for ${m[1]}`); }
    };
    const plain = text.replace(/\$\{[A-Za-z_][A-Za-z0-9_]*\}/g, '${X}');
    const decoded = decodeOnce(text);
    scan(text);
    if (decoded !== text) scan(decoded);
    for (const m of plain.replace(/\$\{X\}/g, ' ').replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s/?#]+/gi, ' ').matchAll(RUN)) if (unnamedToken(m[0])) add('an unnamed key or token');
    // base64 that decodes to a key, a credential (user:password) or a secret assignment
    for (const m of text.matchAll(/[A-Za-z0-9+/_-]{12,}={0,2}/g)) {
      const d = fromBase64(m[0]);
      if (d && (TOKEN_PATTERNS.some(([re]) => re.test(d)) || [...d.matchAll(ASSIGNED)].length > 0 || /^[^:\s]{2,}:[^:\s]{3,}$/.test(d))) add('a base64-encoded key or credential');
    }
  });
  return out;
}

/** Email addresses that are not example addresses, written plainly, encoded or obfuscated. */
export function personalEmails(path: string, content: string): CatalogFinding[] {
  const out: CatalogFinding[] = [];
  String(content ?? '').split('\n').forEach((text, i) => {
    for (const t of [text, decodeOnce(text)]) {
      const hit = [...plainAddresses(t).matchAll(EMAIL)].some((m) => !EXAMPLE_DOMAIN.test(m[1]));
      if (hit) { out.push({ path, line: i + 1, what: 'an email address' }); break; }
    }
  });
  return out;
}
