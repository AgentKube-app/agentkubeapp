// Skills import (approved, one interface): the words of the approved screens (sk-03..sk-11) and the CLI
// text (docs/design/skills-import-cli.txt), one entry each, the CLI's own only where the medium differs; the sources list
// in one place; the helpers that show the server's answers; and the Skills page footer (+ New skill opens the import panel).
import { describe, expect, it } from 'vitest';
import {
  OFFICIAL_SKILLS_REPO_SETTING, SKILL_IMPORT_LIMITS, SKILL_SOURCE_NOTE_FILE, THIRD_PARTY_SKILL_SOURCES, WORD_SECTIONS, isWordKey, shortSha, skillImportAgo, skillImportCount,
  skillImportCountWord, skillImportFoundWord, skillImportNoMarkerWord, skillImportSize, skillImportSizeWord, skillImportTooLargeWord,
  skillSourceNoteOf, skillSourceTag, skillVersionText, wordOf, wordRef, words,
} from '../src/index.js';

const both = (key: Parameters<typeof words>[0], vars?: Record<string, string | number>) => [words(key, 'console', vars), words(key, 'cli', vars)];

describe('words: section skills-import', () => {
  it('is its own section', () => {
    expect(Object.keys(WORD_SECTIONS)).toContain('skills-import');
    expect(Object.keys(WORD_SECTIONS['skills-import']).length).toBeGreaterThan(100);
  });

  it('the panel and the sources (sk-03), the CLI headings in capitals', () => {
    expect(words('skillsImport.title', 'console')).toBe('Import a skill');
    expect(words('skillsImport.sub', 'console')).toBe('From a public GitHub folder that holds a SKILL.md');
    expect(words('skillsImport.paste', 'console')).toBe('Paste a GitHub link');
    expect(words('skillsImport.find', 'console')).toBe('Find skills');
    expect(words('skillsImport.directories', 'console')).toBe('For skills.sh, skillsmp.com, smithery.ai and other directories: find a skill there, then paste its GitHub link here.');
    // the sources footer and the Copilot note keep each surface's approved wording until the founder picks one
    expect(both('skillsImport.anyOther')).toEqual(['Any other public GitHub folder with a SKILL.md works: paste its link.', 'Any other public GitHub link works too. Found a skill on skills.sh or another directory? Paste its GitHub link.']);
    expect(both('skillsImport.group.official')).toEqual(['Official', 'OFFICIAL']);
    // Official, Vendors, Third party; Lists is gone
    expect(both('skillsImport.group.vendors')).toEqual(['Vendors', 'VENDORS']);
    expect(both('skillsImport.group.thirdParty')).toEqual(['Third party', 'THIRD PARTY']);
    expect(Object.keys(WORD_SECTIONS['skills-import']).filter((k) => k.startsWith('skillsImport.group.'))).toEqual(['skillsImport.group.official', 'skillsImport.group.vendors', 'skillsImport.group.thirdParty']);
    expect(isWordKey('skillsImport.group.lists')).toBe(false);
    expect(both('skillsImport.source.copilot')).toEqual(["skills, plus any repo's .github/skills/", "any repo's .github/skills/"]);
  });

  it('browse (sk-04, CLI 2): versions and the skills found', () => {
    expect(both('skillsImport.found', { n: 6 })).toEqual(['Skills found (6)', '6 skills']);
    expect(words('skillsImport.found.sub', 'console')).toBe('Each folder with a SKILL.md, with its name and description');
    expect(words('skillsImport.pinned', 'console')).toBe('The skill is pinned to the commit you pick. To update it later, import it again.');
    expect(both('skillsImport.version.latest')).toEqual(['Latest:', 'Latest']);
    expect(both('skillsImport.col.for')).toEqual(['What it is for', 'WHAT IT IS FOR']);
    expect(words('skillsImport.tooLargeBadge', 'console')).toBe('Too large');
    // what next: import one skill, or (Official) one tool, the folder's placeholder at the end of the link
    expect(words('skillsImport.cmd.importTool', 'cli', { url: 'https://github.com/o/r/tree/main/tools/<tool>' })).toBe('aka tools import https://github.com/o/r/tree/main/tools/<tool>');
    expect([words('skillsImport.cmd.pickSkill', 'cli'), words('skillsImport.cmd.pickTool', 'cli')]).toEqual(['<skill>', '<tool>']);
  });

  it('Go back, the search over the skills found, the Official empty note (console and CLI alike)', () => {
    expect(both('skillsImport.change')).toEqual(['Go back', 'Go back']);
    expect(both('skillsImport.search')).toEqual(['Search skills', 'Search skills']);
    expect(both('skillsImport.search.none', { query: 'zzz' })).toEqual(['No skills match "zzz".', 'No skills match "zzz".']);
    expect(both('skillsImport.official.notSet')).toEqual(['No official repository for AgentKube.app yet.', 'No official repository for AgentKube.app yet.']);
    expect(isWordKey('skillsImport.check')).toBe(false);
  });

  it('the check (sk-05..sk-07, CLI 3-5): files, licence, notice, the rows, the tick box', () => {
    expect(words('skillsImport.licence.found', 'console', { file: 'LICENSE.txt' })).toBe('Licence file found: LICENSE.txt.');
    expect(words('skillsImport.licence.none', 'console')).toBe('No licence file found in this repository.');
    expect(words('skillsImport.licence.notice', 'cli')).toBe("Check this skill's licence yourself. AgentKubeApp isn't responsible for third-party skills.");
    expect(words('skillsImport.check.sub', 'console')).toBe('Every file is read on the server before anything is written. No model call.');
    expect(words('skillsImport.check.toLookAt', 'console', { n: 3 })).toBe('3 to look at');
    expect(words('skillsImport.row.look', 'console', { what: skillImportCount(3, 'script') })).toBe('Look closely: 3 scripts');
    expect(words('skillsImport.row.look', 'console', { what: words('skillsImport.what.network', 'console') })).toBe('Look closely: network call');
    expect(words('skillsImport.row.found', 'cli', { label: words('skillsImport.label.network', 'cli'), n: 1 })).toBe('Network calls: 1 found');
    expect(words('skillsImport.row.none', 'cli', { label: words('skillsImport.label.hidden', 'cli') })).toBe('Hidden text or instructions to override the agent: none found');
    expect(both('skillsImport.item.network', { tool: 'curl', host: 'api.example.net' })).toEqual(['curl to an external host (api.example.net)', 'curl to api.example.net (an external host)']);
    expect(words('skillsImport.item.secret', 'console', { name: 'GITHUB_TOKEN' })).toBe('reads GITHUB_TOKEN');
    expect(words('skillsImport.accept', 'console')).toBe('I reviewed the licence and the check, and I take responsibility for this skill.');
    expect(words('skillsImport.checkedBefore', 'cli')).toBe('Checked before anything is written.');
  });

  it('import, replace, clash and refusals (sk-06, sk-09..sk-11, CLI 4-8)', () => {
    expect(words('skillsImport.import', 'console', { name: 'pdf' })).toBe('Import pdf');
    expect(words('skillsImport.replace', 'console', { name: 'pdf', from: 'a1b2c3d', to: 'e4f5g6h' })).toBe('Replace pdf (a1b2c3d → e4f5g6h)');
    expect(words('skillsImport.replaceNote', 'console', { name: 'pdf', repo: 'anthropics/skills', from: 'a1b2c3d', dir: 'skills/pdf/' })).toBe('pdf is already imported from anthropics/skills @ a1b2c3d. Replacing writes every file of the new version into skills/pdf/.');
    expect(both('skillsImport.nameTaken', { name: 'pdf' })).toEqual(['A skill called pdf already exists; choose another name.', 'A skill called pdf already exists; choose another name']);
    expect(words('skillsImport.name.hint', 'console')).toBe('Imported as skills/<name>/. Lowercase letters, numbers and dashes.');
    const big = { files: 412, size: skillImportSize(18.4 * 1024 * 1024), maxFiles: SKILL_IMPORT_LIMITS.maxFiles, maxSize: skillImportSize(SKILL_IMPORT_LIMITS.maxBytes) };
    expect(both('skillsImport.tooLarge', big)).toEqual(['Too large to import: 412 files, 18.4 MB. A skill can have at most 200 files and 5 MB.', 'Too big to import: 412 files, 18.4 MB. A skill can have at most 200 files and 5 MB.']);
    expect(words('skillsImport.noSkillMdIn', 'cli', { path: 'notes' })).toBe("No SKILL.md in notes/. A skill's folder needs a SKILL.md with a name and description.");
    expect(words('skillsImport.notAccepted', 'cli')).toBe('Run again with --accept-responsibility to import.');
    expect(words('skillsImport.notAccepted', 'sdk')).toMatch(/^Import needs acceptResponsibility: true/);
    expect(words('skillsImport.imported', 'cli', { name: 'pdf', dir: 'skills/pdf/', repo: 'anthropics/skills', sha: 'a1b2c3d' })).toBe('Imported pdf into skills/pdf/ · anthropics/skills @ a1b2c3d');
    expect(words('skillsImport.replaced', 'cli', { name: 'pdf', from: 'a1b2c3d', to: 'e4f5g6h', dir: 'skills/pdf/', repo: 'anthropics/skills' })).toBe('Replaced pdf (a1b2c3d → e4f5g6h) · skills/pdf/ · anthropics/skills @ e4f5g6h');
  });

  it('the Skills page footer and empty hint: + New skill creates or imports, not the Build chat', () => {
    expect(words('skills.footer', 'console')).toBe('A skill is a folder with a SKILL.md. Editing opens the Repository editor. New skill creates one or imports one.');
    expect(words('skills.noneHint', 'console')).toBe('+ New skill creates one, or imports one from a public GitHub folder that holds a SKILL.md.');
    expect(words('skills.noneHint', 'cli')).toBe(words('skills.noneHint', 'console'));
    expect(words('skills.footer', 'console')).not.toMatch(/Build chat/);
    expect(words('skills.noneHint', 'console')).not.toMatch(/Build chat/);
  });
});

describe('one interface (WordRef) and the words fixed', () => {
  it('wordOf shows a WordRef in each surface\'s wording, a value that is itself a WordRef too; a missing or unknown key is the fallback', () => {
    const ref = wordRef('skillsImport.item.network', { tool: 'curl', host: 'api.example.net' });
    expect(ref).toEqual({ key: 'skillsImport.item.network', vars: { tool: 'curl', host: 'api.example.net' } });
    expect([wordOf(ref, 'console'), wordOf(ref, 'cli')]).toEqual(['curl to an external host (api.example.net)', 'curl to api.example.net (an external host)']);
    const row = wordRef('skillsImport.row.look', { what: skillImportCountWord(3, 'script') });
    expect(wordOf(row, 'console')).toBe('Look closely: 3 scripts');
    expect(wordRef('skillsImport.cancel')).toEqual({ key: 'skillsImport.cancel' });
    expect([wordOf(undefined, 'cli', 'x'), wordOf({ key: 'no.such.key' }, 'cli', 'y'), wordOf(null, 'console')]).toEqual(['x', 'y', '']);
    expect([isWordKey('skillsImport.cancel'), isWordKey('nope'), isWordKey(3)]).toEqual([true, false, false]);
    // a WordRef survives JSON (it is what the server sends)
    expect(wordOf(JSON.parse(JSON.stringify(row)), 'cli')).toBe('Look closely: 3 scripts');
  });

  it('plurals: "1 skill" / "6 skills" in the words; the found heading per count and kind', () => {
    expect([skillImportCount(1, 'skill'), skillImportCount(6, 'skill'), skillImportCount(1, 'tool'), skillImportCount(2, 'tool')]).toEqual(['1 skill', '6 skills', '1 tool', '2 tools']);
    const found = (n: number, kind: 'skill' | 'tool') => [wordOf(skillImportFoundWord(n, kind), 'console'), wordOf(skillImportFoundWord(n, kind), 'cli')];
    expect(found(1, 'skill')).toEqual(['Skills found (1)', '1 skill']);
    expect(found(6, 'skill')).toEqual(['Skills found (6)', '6 skills']);
    expect(found(1, 'tool')).toEqual(['Tools found (1)', '1 tool']);
    expect(found(0, 'tool')).toEqual(['Tools found (0)', '0 tools']);
  });

  it('one "no SKILL.md" rule; tool words say TOOL.md and tool; too large per kind; the MCP line', () => {
    expect(Object.keys(WORD_SECTIONS['skills-import'])).not.toContain('skillsImport.noSkillMd');
    expect(wordOf(skillImportNoMarkerWord('notes'), 'console')).toBe("No SKILL.md in notes/. A skill's folder needs a SKILL.md with a name and description.");
    expect(wordOf(skillImportNoMarkerWord('tools/x', 'tool'), 'console')).toBe("No TOOL.md in tools/x/. A tool's folder needs a TOOL.md with a name and description.");
    expect(words('skillsImport.noneFoundTools', 'console')).toBe('No folder with a TOOL.md in this repository.');
    expect(words('skillsImport.pinnedTool', 'console')).toBe('The tool is pinned to the commit you pick. To update it later, import it again.');
    const big = skillImportTooLargeWord(412, 18.4 * 1024 * 1024, 'tool');
    expect([wordOf(big, 'console'), wordOf(big, 'cli')]).toEqual(['Too large to import: 412 files, 18.4 MB. A tool can have at most 200 files and 5 MB.', 'Too big to import: 412 files, 18.4 MB. A tool can have at most 200 files and 5 MB.']);
    expect(wordOf(skillImportTooLargeWord(206, 2048), 'console')).toBe('Too large to import: 206 files, 2 KB. A skill can have at most 200 files and 5 MB.');
    expect(wordOf(skillImportSizeWord(84 * 1024), 'cli')).toBe('84 KB');
    expect(words('mcp.noneImportHint', 'console')).toBe('Add one above; your own MCP serves the tools you import with + New tool.');
  });
});

describe('the sources list and helpers', () => {
  it('Official is the server setting only; Vendors (Anthropic, OpenAI, Copilot, then the rest) before Third party', () => {
    expect(OFFICIAL_SKILLS_REPO_SETTING).toBe('AGENTKUBEAPP_OFFICIAL_SKILLS_REPO');
    expect(THIRD_PARTY_SKILL_SOURCES.map((g) => [g.group, g.sources.length])).toEqual([['vendors', 12], ['thirdParty', 2]]);
    expect(THIRD_PARTY_SKILL_SOURCES[0].sources.map((s) => s.name)).toEqual(['Anthropic', 'OpenAI', 'GitHub Copilot', 'Vercel', 'Stripe', 'Cloudflare', 'Supabase', 'Neon', 'Redis', 'HashiCorp', 'Hugging Face', 'Trail of Bits']);
    expect(THIRD_PARTY_SKILL_SOURCES[1].sources.map((s) => s.repo)).toEqual(['ComposioHQ/awesome-claude-skills', 'VoltAgent/awesome-agent-skills']);
    expect(THIRD_PARTY_SKILL_SOURCES[0].sources.find((s) => s.id === 'github-copilot')?.note).toBe('copilot');
    expect(THIRD_PARTY_SKILL_SOURCES.flatMap((g) => g.sources).every((s) => /^[\w.-]+\/[\w.-]+$/.test(s.repo))).toBe(true);
    expect(SKILL_IMPORT_LIMITS).toEqual({ maxFiles: 200, maxBytes: 5 * 1024 * 1024 });
  });

  it('sizes, counts, how long ago, a version', () => {
    expect([skillImportSize(84 * 1024), skillImportSize(100), skillImportSize(5 * 1024 * 1024), skillImportSize(7.4 * 1024 * 1024)]).toEqual(['84 KB', '1 KB', '5 MB', '7.4 MB']);
    expect([skillImportCount(1, 'file'), skillImportCount(9, 'file'), skillImportCount(1, 'script')]).toEqual(['1 file', '9 files', '1 script']);
    const now = Date.parse('2026-12-11T12:00:00Z');
    const ago = (iso: string) => skillImportAgo(iso, 'console', now);
    expect([ago('2026-12-11T11:30:00Z'), ago('2026-12-11T07:00:00Z'), ago('2026-12-10T12:00:00Z'), ago('2026-12-08T12:00:00Z'), ago('2026-11-27T12:00:00Z'), ago('2026-10-11T12:00:00Z'), ago('bad')])
      .toEqual(['today', '5 hours ago', '1 day ago', '3 days ago', '2 weeks ago', '2 months ago', '']);
    expect(skillVersionText({ ref: 'main', sha: 'a1b2c3d4e5', date: '2026-12-08T12:00:00Z' }, 'console', now)).toBe('main @ a1b2c3d (3 days ago)');
    expect(skillVersionText({ sha: 'a1b2c3d4e5' }, 'console', now)).toBe('a1b2c3d');
    expect(shortSha('e4f5a6b7c8')).toBe('e4f5a6b');
  });

  it('the source note and the row tag', () => {
    expect(SKILL_SOURCE_NOTE_FILE).toBe('.agentkubeapp-source.json');
    const note = skillSourceNoteOf(JSON.stringify({ source: 'third-party', repo: 'anthropics/skills', path: 'skills/pdf', commit: 'a1b2c3d4e5f6', kind: 'skill', importedBy: 'ana@example.com', importedAt: '2026-12-11T00:00:00Z' }));
    expect(note).toMatchObject({ source: 'third-party', repo: 'anthropics/skills', kind: 'skill' });
    expect(skillSourceTag(note!)).toBe('Imported · anthropics/skills @ a1b2c3d');
    expect(skillSourceTag({ source: 'official', repo: 'agentkubeapp/skills', commit: 'a1b2c3d4e5' })).toBe('Official · @ a1b2c3d');
    for (const bad of ['', 'not json', '{}', JSON.stringify({ source: 'x', repo: 'a/b', commit: 'a1b2c3d' }), JSON.stringify({ source: 'official', repo: 'a/b', commit: 'zz' })]) expect(skillSourceNoteOf(bad)).toBeNull();
  });
});
