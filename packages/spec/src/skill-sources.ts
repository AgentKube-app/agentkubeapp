// Skills import (approved, one interface): the known sources in one place, the size limits, the source
// note an import writes beside the skill, and the small text helpers every surface shows the server's answers with (the
// words themselves are in words.ts, section skills-import). The server (the gateway's skills-import capability) is the only
// place that reads GitHub, checks files and writes; the console and the CLI only show its answers.
//
// Official is only AgentKubeApp's own public repository, named by the server's setting
// AGENTKUBEAPP_OFFICIAL_SKILLS_REPO (owner/repo): it offers skills and tools. Every other source (Vendors, Third party:
//) is third party for the licence and the responsibility tick, and offers skills only.
import { wordOf, wordRef, words, type WordKey, type WordRef, type WordSurface } from './words.js';
import { PRODUCT_NAME } from './brand.js';

/** The server setting that names the official repository (owner/repo). Unset: no Official source. */
export const OFFICIAL_SKILLS_REPO_SETTING = 'AGENTKUBEAPP_OFFICIAL_SKILLS_REPO';
/** The official source's name, as the Sources list shows it. */
export const OFFICIAL_SKILLS_NAME = PRODUCT_NAME;

/** What a source offers: skills (skills/<name>/SKILL.md) and, for Official only, tools (tools/<name>/TOOL.md). */
export type SkillImportKind = 'skill' | 'tool';
/** The groups of the Sources list, in order: Official (our own repo), Vendors (vendors' own repos), then Third party
 *  (repos not official to any vendor). Every non-Official source gets the licence notice and the responsibility tick. */
export type SkillSourceGroup = 'official' | 'vendors' | 'thirdParty';
export type ThirdPartyGroup = Exclude<SkillSourceGroup, 'official'>;

/** One known source. `note`: a line under the repository (GitHub Copilot's skills location). */
export interface SkillSource { id: string; name: string; repo: string; note?: 'copilot' }

/** The non-Official sources shipped with the product, edited here only. */
export const THIRD_PARTY_SKILL_SOURCES: ReadonlyArray<{ group: ThirdPartyGroup; sources: readonly SkillSource[] }> = [
  {
    group: 'vendors',
    sources: [
      { id: 'anthropic', name: 'Anthropic', repo: 'anthropics/skills' },
      { id: 'openai', name: 'OpenAI', repo: 'openai/skills' },
      { id: 'github-copilot', name: 'GitHub Copilot', repo: 'github/awesome-copilot', note: 'copilot' },
      { id: 'vercel', name: 'Vercel', repo: 'vercel-labs/next-skills' },
      { id: 'stripe', name: 'Stripe', repo: 'stripe/ai' },
      { id: 'cloudflare', name: 'Cloudflare', repo: 'cloudflare/skills' },
      { id: 'supabase', name: 'Supabase', repo: 'supabase/agent-skills' },
      { id: 'neon', name: 'Neon', repo: 'neondatabase/agent-skills' },
      { id: 'redis', name: 'Redis', repo: 'redis/agent-skills' },
      { id: 'hashicorp', name: 'HashiCorp', repo: 'hashicorp/agent-skills' },
      { id: 'huggingface', name: 'Hugging Face', repo: 'huggingface/skills' },
      { id: 'trailofbits', name: 'Trail of Bits', repo: 'trailofbits/skills' },
    ],
  },
  {
    group: 'thirdParty',
    sources: [
      { id: 'awesome-claude-skills', name: 'awesome-claude-skills', repo: 'ComposioHQ/awesome-claude-skills' },
      { id: 'awesome-agent-skills', name: 'awesome-agent-skills', repo: 'VoltAgent/awesome-agent-skills' },
    ],
  },
];

/** The only limits that block an import: at most 200 files and 5 MB per skill or tool. */
export const SKILL_IMPORT_LIMITS = { maxFiles: 200, maxBytes: 5 * 1024 * 1024 } as const;

/** The source note an import writes in the imported folder (repo, path, commit, official or third party, who, when). */
export const SKILL_SOURCE_NOTE_FILE = '.agentkubeapp-source.json';

/** The source note's content. */
export interface SkillSourceNote {
  source: 'official' | 'third-party';
  /** owner/repo on GitHub. */
  repo: string;
  /** The folder in that repository ('' for the repository's top). */
  path: string;
  /** The full commit it is pinned to. */
  commit: string;
  /** The branch or tag picked, when one was. */
  ref?: string;
  kind: SkillImportKind;
  importedBy: string;
  importedAt: string;
}

/** An owner/repo name (the official setting, a source's repo). */
export const GITHUB_REPO_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

/** The source note read back (null: missing or not one). */
export function skillSourceNoteOf(raw: string | null | undefined): SkillSourceNote | null {
  if (!raw || !raw.trim()) return null;
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return null; }
  if (!v || typeof v !== 'object') return null;
  const n = v as Record<string, unknown>;
  if ((n.source !== 'official' && n.source !== 'third-party') || typeof n.repo !== 'string' || typeof n.commit !== 'string' || !/^[0-9a-f]{7,64}$/i.test(n.commit)) return null;
  return {
    source: n.source, repo: n.repo, path: typeof n.path === 'string' ? n.path : '', commit: n.commit,
    ...(typeof n.ref === 'string' && n.ref ? { ref: n.ref } : {}),
    kind: n.kind === 'tool' ? 'tool' : 'skill',
    importedBy: typeof n.importedBy === 'string' ? n.importedBy : '',
    importedAt: typeof n.importedAt === 'string' ? n.importedAt : '',
  };
}

/** A commit as the screens show it: its first 7 characters. */
export const shortSha = (sha: string) => sha.slice(0, 7);

/** The tag on an imported row: "Imported · owner/repo @ a1b2c3d", or "Official · @ a1b2c3d". */
export function skillSourceTag(note: Pick<SkillSourceNote, 'source' | 'repo' | 'commit'>, surface: WordSurface = 'console'): string {
  return note.source === 'official'
    ? words('skillsImport.tag.official', surface, { sha: shortSha(note.commit) })
    : words('skillsImport.tag.imported', surface, { repo: note.repo, sha: shortSha(note.commit) });
}

/** A size as a WordRef: "84 KB", "18.4 MB", "5 MB". */
export function skillImportSizeWord(bytes: number): WordRef {
  if (bytes < 1024 * 1024) return wordRef('skillsImport.size.kb', { n: Math.max(1, Math.round(bytes / 1024)) });
  return wordRef('skillsImport.size.mb', { n: String(Math.round((bytes / (1024 * 1024)) * 10) / 10) });
}
/** A size as the check shows it: "84 KB", "18.4 MB", "5 MB". */
export function skillImportSize(bytes: number, surface: WordSurface = 'console'): string {
  return wordOf(skillImportSizeWord(bytes), surface);
}

/** What skillImportCount counts. */
export type SkillImportCounted = 'file' | 'script' | 'skill' | 'tool';
const COUNT_KEYS: Record<SkillImportCounted, [WordKey, WordKey]> = {
  file: ['skillsImport.n.file', 'skillsImport.n.files'], script: ['skillsImport.n.script', 'skillsImport.n.scripts'],
  skill: ['skillsImport.n.skill', 'skillsImport.n.skills'], tool: ['skillsImport.n.tool', 'skillsImport.n.tools'],
};
/** "1 file" / "9 files", "1 script" / "3 scripts", "1 skill" / "6 skills", "1 tool" / "2 tools", as a WordRef. */
export function skillImportCountWord(n: number, what: SkillImportCounted): WordRef {
  const [one, many] = COUNT_KEYS[what];
  return n === 1 ? wordRef(one) : wordRef(many, { n });
}
/** "1 file" / "9 files", "1 script" / "3 scripts", "1 skill" / "6 skills", "1 tool" / "2 tools". */
export function skillImportCount(n: number, what: SkillImportCounted, surface: WordSurface = 'console'): string {
  return wordOf(skillImportCountWord(n, what), surface);
}

/** The heading of what browse found: "Skills found (6)" (the CLI: "6 skills", "1 skill"); tools alike. */
export function skillImportFoundWord(n: number, kind: SkillImportKind): WordRef {
  const key: WordKey = kind === 'tool' ? (n === 1 ? 'skillsImport.foundToolsOne' : 'skillsImport.foundTools') : n === 1 ? 'skillsImport.foundOne' : 'skillsImport.found';
  return wordRef(key, { n });
}

/** The too-large refusal (a skill's or a tool's): its files and size against the limits. */
export function skillImportTooLargeWord(files: number, bytes: number, kind: SkillImportKind = 'skill'): WordRef {
  return wordRef(kind === 'tool' ? 'skillsImport.tooLargeTool' : 'skillsImport.tooLarge', {
    files, size: skillImportSizeWord(bytes), maxFiles: SKILL_IMPORT_LIMITS.maxFiles, maxSize: skillImportSizeWord(SKILL_IMPORT_LIMITS.maxBytes),
  });
}

/** The "no SKILL.md" rule (no TOOL.md for a tool), one message for browse's notice and import's refusal. */
export function skillImportNoMarkerWord(path: string, kind: SkillImportKind = 'skill'): WordRef {
  return wordRef(kind === 'tool' ? 'skillsImport.noToolMdIn' : 'skillsImport.noSkillMdIn', { path });
}

/** When a commit was made, as the version rows say it: "today", "5 hours ago", "3 days ago", "2 weeks ago", "2 months ago". */
export function skillImportAgo(iso: string | undefined, surface: WordSurface = 'console', now: number = Date.now()): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return '';
  const hours = Math.floor(Math.max(0, now - t) / 3_600_000);
  const days = Math.floor(hours / 24);
  const pick = (one: Parameters<typeof words>[0], many: Parameters<typeof words>[0], n: number) => (n === 1 ? words(one, surface) : words(many, surface, { n }));
  if (hours < 1) return words('skillsImport.ago.today', surface);
  if (hours < 24) return pick('skillsImport.ago.hour', 'skillsImport.ago.hours', hours);
  if (days < 14) return pick('skillsImport.ago.day', 'skillsImport.ago.days', days);
  if (days < 60) return pick('skillsImport.ago.week', 'skillsImport.ago.weeks', Math.floor(days / 7));
  if (days < 365) return pick('skillsImport.ago.month', 'skillsImport.ago.months', Math.floor(days / 30));
  return pick('skillsImport.ago.year', 'skillsImport.ago.years', Math.floor(days / 365));
}

/** A version as the screens show it: "main @ a1b2c3d (3 days ago)", or "a1b2c3d (3 days ago)" for a bare commit. */
export function skillVersionText(v: { ref?: string; sha: string; date?: string }, surface: WordSurface = 'console', now: number = Date.now()): string {
  const ago = skillImportAgo(v.date, surface, now);
  const at = v.ref ? words('skillsImport.version.at', surface, { ref: v.ref, sha: shortSha(v.sha) }) : shortSha(v.sha);
  return ago ? words('skillsImport.version.ago', surface, { version: at, ago }) : at;
}
