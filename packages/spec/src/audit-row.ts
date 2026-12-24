// How one audit row is shown, in one place: the console's Audit log, `aka audit`, Export to Excel and the AI apps' CSV
// all read these, so a row says the same everywhere.
import type { AuditRecord } from './release-contract.js';
import { isWordKey, words, type WordSurface } from './words.js';

/** The From column: the surface's name; 'alm' the provider the record names; 'mcp' the AI app's own name, from its sign-in
 *  ("AI app" when it is unknown); none, or one this version does not know: "—". Never a raw code. */
export function auditFromOf(r: Pick<AuditRecord, 'surface' | 'provider' | 'app'>, surface: WordSurface): string {
  if (r.surface === 'mcp') return r.app || words('audit.from.aiApp', surface);
  if (r.surface === 'alm') return r.provider ? words('audit.surface.alm', surface, { provider: r.provider }) : words('audit.from.alm', surface);
  const key = `audit.surface.${r.surface}`;
  return isWordKey(key) ? words(key, surface) : words('audit.from.none', surface);
}

/** A full Git commit hash, as GitHub gives it. */
const COMMIT = /^[0-9a-f]{40}$/;
const commitUrlOk = (url: unknown, commit: string): url is string => typeof url === 'string' && /^https:\/\/[^\s"'<>]+$/.test(url) && url.endsWith(`/${commit}`) && url.length <= 500;
/** The commit an audited GitHub change was about, as its row's `detail` keeps it: `commit` (the full hash, from GitHub or the
 *  server's own write, never from a caller) and `commitUrl` (its page, when the repository is known). {} for anything that
 *  is not a full hash: a row never carries a made-up one. */
export function auditCommitDetail(commit: unknown, url?: unknown): { commit?: string; commitUrl?: string } {
  if (typeof commit !== 'string' || !COMMIT.test(commit)) return {};
  return { commit, ...(commitUrlOk(url, commit) ? { commitUrl: url } : {}) };
}
/** A row's commit as every surface shows it: the full hash, its first 7 characters, and its page when known. */
export function auditCommitOf(r: Pick<AuditRecord, 'detail'>): { commit: string; short: string; url?: string } | undefined {
  const { commit, commitUrl } = auditCommitDetail(r.detail?.commit, r.detail?.commitUrl);
  return commit ? { commit, short: commit.slice(0, 7), ...(commitUrl ? { url: commitUrl } : {}) } : undefined;
}
