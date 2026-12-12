// Skills import (approved, one interface): `aka skills sources | browse | import`, `aka tools import` and
// the Imported/Official tag in `aka skills` / `aka tools`, against a mock of the server's three routes. What is printed is
// docs/design/skills-import-cli.txt (adapted to Official / Third party: Official shows no licence notice and needs no flag;
// --yes never accepts). Every request is checked for the bearer token and a valid CLI signature, and the guard at the end
// keeps the CLI on the SDK's skillSources, skillBrowse and skillImport only.
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import ts from 'typescript';
import { checkCliRequest, loadOrCreateKey, updateConfig, wordOf, wordRef, words, WORD_SECTIONS, type WordKey, type WordRef } from '@agentkubeapp/core';
import { skillSearch } from '@agentkubeapp/core/http';
import { main, type Io } from '../src/cli.js';

type Reply = { status?: number; json?: unknown };
type Seen = { method: string; path: string; body: unknown; signed: boolean; bearer: string | undefined };
let server: Server; let base: string; let home: string; let publicKey: string;
let routes: Record<string, (body: unknown) => Reply>;
let seen: Seen[];

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'aka-skills-import-'));
  publicKey = loadOrCreateKey(home).publicKey;
  routes = {}; seen = [];
  server = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d)); req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const p = url.pathname.replace(/^\/console/, '');
      const nonces = new Set<string>();
      const signed = checkCliRequest({ headers: (n) => req.headers[n] as string | undefined, method: req.method ?? '', path: p + url.search, body: raw, publicKey, seen: (_k, n) => nonces.has(n) }).ok;
      let body: unknown; try { body = raw ? JSON.parse(raw) : undefined; } catch { body = undefined; }
      seen.push({ method: req.method ?? '', path: p + url.search, body, signed, bearer: req.headers.authorization });
      const h = routes[`${req.method} ${p}${url.search}`] ?? routes[`${req.method} ${p}`];
      const r: Reply = h ? h(body) : { status: 404, json: { error: `no route ${req.method} ${p}` } };
      res.writeHead(r.status ?? 200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r.json ?? {}));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/console`;
});
afterEach(() => { server.close(); rmSync(home, { recursive: true, force: true }); });

function io(): Io & { stdout: string; stderr: string } {
  const o = {
    stdout: '', stderr: '',
    out: (t: string) => { o.stdout += t; }, err: (t: string) => { o.stderr += t; },
    ask: async () => null, open: () => undefined, onInterrupt: () => () => undefined,
    env: { AGENTKUBEAPP_HOME: home } as NodeJS.ProcessEnv,
  };
  return o;
}
const calls = () => seen.map((s) => `${s.method} ${s.path}`);
async function run(argv: string[], want: string[], o: { code?: number } = {}) {
  updateConfig({ base, token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
  seen = [];
  const t = io();
  const code = await main(argv, t);
  expect(code, t.stderr).toBe(o.code ?? 0);
  expect(calls()).toEqual(want);
  expect(seen.every((s) => s.signed && s.bearer === 'Bearer tok')).toBe(true);
  return t;
}

const SOURCES = 'GET /api/skills/sources'; const BROWSE = 'POST /api/skills/browse'; const IMPORT = 'POST /api/skills/import';
const LIMITS = { maxFiles: 200, maxBytes: 5 * 1024 * 1024 };
const PDF = 'https://github.com/anthropics/skills/tree/main/skills/pdf';

// Every message in the answers below comes with its WordRef as the server sends it; the CLI shows that, in its own
// wording, never a key of its own picked from a kind, reason or id.
const W = (key: string, vars?: WordRef['vars']) => wordRef(key as WordKey, vars);
const SOURCES_ANSWER = {
  official: { id: 'official', name: 'AgentKubeApp', repo: 'agentkubeapp/skills', kinds: ['skill', 'tool'], noteWord: W('skillsImport.official.kinds') },
  officialWord: W('skillsImport.group.official'),
  thirdParty: [
    { group: 'vendors', word: W('skillsImport.group.vendors'), sources: [{ id: 'anthropic', name: 'Anthropic', repo: 'anthropics/skills', kinds: ['skill'] }, { id: 'openai', name: 'OpenAI', repo: 'openai/skills', kinds: ['skill'] }, { id: 'github-copilot', name: 'GitHub Copilot', repo: 'github/awesome-copilot', kinds: ['skill'], note: 'copilot', noteWord: W('skillsImport.source.copilot') }, { id: 'vercel', name: 'Vercel', repo: 'vercel-labs/next-skills', kinds: ['skill'] }, { id: 'stripe', name: 'Stripe', repo: 'stripe/ai', kinds: ['skill'] }] },
    { group: 'thirdParty', word: W('skillsImport.group.thirdParty'), sources: [{ id: 'awesome-claude-skills', name: 'awesome-claude-skills', repo: 'ComposioHQ/awesome-claude-skills', kinds: ['skill'] }] },
  ],
  count: 7, limits: LIMITS, noteFile: '.agentkubeapp-source.json', footerWord: W('skillsImport.anyOther'),
};

const v = (ref: string | undefined, short: string, ago: string, extra: Record<string, unknown> = {}) => ({ ...(ref ? { ref } : {}), sha: `${short}${'0'.repeat(33)}`, short, text: `${ref ? `${ref} @ ` : ''}${short} (${ago})`, ...extra });
const BROWSE_ANSWER = {
  repo: 'anthropics/skills', official: false, kinds: ['skill'], url: 'https://github.com/anthropics/skills',
  versions: { latest: v('main', 'a1b2c3d', '3 days ago', { defaultBranch: true }), tags: [v('v1.1.0', '9f8e7d6', '2 weeks ago', { tag: true }), v('v1.0.0', '5c4b3a2', '2 months ago', { tag: true })] },
  skills: [
    { name: 'docx', title: 'docx', path: 'skills/docx', description: 'Create and edit Word documents, tracked changes included', files: 4, bytes: 9000, size: '9 KB' },
    { name: 'pdf', title: 'pdf', path: 'skills/pdf', description: 'Read, fill and merge PDF files, and pull out text and tables', files: 9, bytes: 86000, size: '84 KB' },
  ],
  found: { skills: W('skillsImport.found', { n: 2 }) },
  limits: LIMITS,
};

const label = (id: string) => W(`skillsImport.label.${id}`);
const none = (id: string, text: string) => ({ id, look: false, n: 0, title: `${text}: none found`, word: W('skillsImport.row.none', { label: label(id) }), label: label(id), items: [] });
const look = (id: string, n: number, what: WordRef) => ({ id, look: true, n, title: wordOf(W('skillsImport.row.look', { what }), 'sdk'), word: W('skillsImport.row.look', { what }), label: label(id) });
const SCRIPTS = { ...look('scripts', 3, W('skillsImport.n.scripts', { n: 3 })), items: ['scripts/fill_form.py', 'scripts/extract_fields.py', 'scripts/to_images.py'].map((f) => ({ file: f, text: f })) };
const CLEAN = [SCRIPTS, none('network', 'Network calls'), none('secrets', 'Reads secrets'), none('hidden', 'Hidden text or instructions to override the agent')];
const LICENCE = { found: true, file: 'LICENSE.txt', path: 'skills/pdf/LICENSE.txt', where: 'folder', text: 'Licence file found: LICENSE.txt.', notice: "Check this skill's licence yourself. AgentKubeApp isn't responsible for third-party skills." };
function view(o: Record<string, unknown> = {}) {
  return {
    ok: true, dryRun: true, official: false, kind: 'skill', repo: 'anthropics/skills', path: 'skills/pdf', name: 'pdf', dir: 'skills/pdf/', title: 'Import pdf',
    version: v('main', 'a1b2c3d', '3 days ago', { latest: true }),
    files: { count: 9, bytes: 86000, text: '9 files, 84 KB', list: [] },
    licence: LICENCE,
    check: { title: 'Security check', rows: CLEAN, look: 1, lookText: '1 to look at' },
    accept: { needed: true, text: 'I reviewed the licence and the check, and I take responsibility for this skill.' },
    button: `Import ${(o.name as string | undefined) ?? 'pdf'}`, buttonWord: W('skillsImport.import', { name: (o.name as string | undefined) ?? 'pdf' }), limits: LIMITS, ...o,
  };
}
/** The too-large refusal's message as the server builds it (sizes are messages too). */
const TOO_LARGE = (kind: 'skill' | 'tool') => W(kind === 'tool' ? 'skillsImport.tooLargeTool' : 'skillsImport.tooLarge', { files: 312, size: W('skillsImport.size.mb', { n: '7.4' }), maxFiles: 200, maxSize: W('skillsImport.size.mb', { n: '5' }) });
/** A refusal as the server sends it: `error` in the SDK's words and `word`, the same message. */
const refusalOf = (word: WordRef, reason: string, extra: Record<string, unknown> = {}) => ({ error: wordOf(word, 'sdk'), word, reason, ...extra });
const source = (o: Record<string, unknown> = {}) => ({ source: 'third-party', repo: 'anthropics/skills', path: 'skills/pdf', commit: `a1b2c3d${'0'.repeat(33)}`, ref: 'main', kind: 'skill', importedBy: 'a@acme.test', importedAt: '2026-12-11T10:42:00.000Z', short: 'a1b2c3d', tag: 'Imported · anthropics/skills @ a1b2c3d', ...o });
const DONE = { ok: true, name: 'pdf', kind: 'skill', dir: 'skills/pdf/', official: false, repo: 'anthropics/skills', path: 'skills/pdf', commit: `a1b2c3d${'0'.repeat(33)}`, written: ['skills/pdf/SKILL.md'], source: source(), message: 'Imported pdf into skills/pdf/ · anthropics/skills @ a1b2c3d' };

/** The import route: the dry run's answer, then the import's. */
function importRoute(dry: unknown, done: unknown) {
  routes[IMPORT] = (b) => ({ status: (b as { dryRun?: boolean }).dryRun ? 200 : 201, json: (b as { dryRun?: boolean }).dryRun ? dry : done });
}

const CHECK_PDF = [
  '  Import pdf · anthropics/skills · skills/pdf',
  '  Checked before anything is written.',
  '',
  '  Version   main @ a1b2c3d (3 days ago) · latest',
  '  Files     9 files, 84 KB',
  '  Licence   LICENSE.txt',
  '',
  "  Licence file found: LICENSE.txt. Check this skill's licence yourself.",
  "  AgentKubeApp isn't responsible for third-party skills.",
  '',
  '  Security check',
  '    ┃ Look closely: 3 scripts',
  '        scripts/fill_form.py',
  '        scripts/extract_fields.py',
  '        scripts/to_images.py',
  '    ✓ Network calls: none found',
  '    ✓ Reads secrets: none found',
  '    ✓ Hidden text or instructions to override the agent: none found',
  '',
  '',
].join('\n');

describe('aka skills sources', () => {
  it('Official first (our repository: skills and tools), then Vendors, Third party; the directories line; what next', async () => {
    routes[SOURCES] = () => ({ json: SOURCES_ANSWER });
    const t = await run(['skills', 'sources'], [SOURCES]);
    const lines = t.stdout.split('\n');
    expect(lines[0]).toBe('  Skill sources · 7');
    for (const s of ['  OFFICIAL', '  VENDORS', '  THIRD PARTY']) expect(lines).toContain(s);
    expect(lines).not.toContain('  LISTS');
    expect(t.stdout.indexOf('OFFICIAL')).toBeLessThan(t.stdout.indexOf('VENDORS'));
    expect(t.stdout.indexOf('VENDORS')).toBeLessThan(t.stdout.indexOf('THIRD PARTY'));
    expect(t.stdout).toMatch(/ {2}AgentKubeApp +agentkubeapp\/skills · skills and tools\n/);
    expect(t.stdout).toMatch(/ {2}Anthropic +anthropics\/skills\n/);
    expect(t.stdout).toMatch(/ {2}GitHub Copilot +github\/awesome-copilot · any repo's \.github\/skills\/\n/);
    expect(t.stdout).toMatch(/ {2}awesome-claude-skills +ComposioHQ\/awesome-claude-skills\n/);
    expect(t.stdout).toContain('  Any other public GitHub link works too. Found a skill on skills.sh or another');
    expect(t.stdout).toContain('  directory? Paste its GitHub link.');
    expect(t.stdout).toContain('  Browse: aka skills browse <github link>  ·  Import: aka skills import <github link>');
    // every source's name column lines up
    const cols = lines.filter((l) => /^ {2}\S.* {3,}\S/.test(l)).map((l) => l.search(/ {3,}\S/) + l.match(/ {3,}/)![0].length);
    expect(new Set(cols).size).toBe(1);
  });

  it('no official repository set on the server: its note under OFFICIAL; --json is the answer', async () => {
    routes[SOURCES] = () => ({ json: { ...SOURCES_ANSWER, official: null, officialNote: wordOf(W('skillsImport.official.notSet'), 'sdk'), officialNoteWord: W('skillsImport.official.notSet'), count: 6 } });
    const t = await run(['skills', 'sources'], [SOURCES]);
    // words.ts's skillsImport.official.notSet, the console's text too
    expect(t.stdout).toContain(`  OFFICIAL\n  ${words('skillsImport.official.notSet', 'cli')}\n`);
    expect(t.stdout).toContain('  OFFICIAL\n  No official repository for AgentKube.app yet.\n');
    const j = await run(['skills', 'sources', '--json'], [SOURCES]);
    expect(JSON.parse(j.stdout).count).toBe(6);
  });

  it('the headings, the lines under a repository and the footer are the server\'s messages (its WordRefs), in the CLI\'s wording', async () => {
    // another key in the answer is shown as that message: nothing in the CLI picks it from the group id or the note
    routes[SOURCES] = () => ({ json: { ...SOURCES_ANSWER,
      thirdParty: SOURCES_ANSWER.thirdParty.map((g) => (g.group === 'thirdParty' ? { ...g, word: W('skillsImport.group.vendors') } : g)),
      footerWord: W('skillsImport.directories') } });
    const t = await run(['skills', 'sources'], [SOURCES]);
    expect(t.stdout).not.toContain('  THIRD PARTY\n');
    expect(t.stdout.split('\n').filter((l) => l === '  VENDORS')).toHaveLength(2);
    expect(t.stdout).toContain(words('skillsImport.directories', 'cli').slice(0, 40));
    expect(t.stdout).not.toContain('Any other public GitHub link');
  });
});

describe('aka skills browse <url>', () => {
  it('the skills found and the versions, then how to import one and pick a version', async () => {
    routes[BROWSE] = () => ({ json: BROWSE_ANSWER });
    const t = await run(['skills', 'browse', 'https://github.com/anthropics/skills'], [BROWSE]);
    expect(seen[0].body).toEqual({ url: 'https://github.com/anthropics/skills' });
    expect(t.stdout).toBe([
      '  anthropics/skills · 2 skills',
      '',
      '  SKILL   WHAT IT IS FOR',
      '  docx    Create and edit Word documents, tracked changes included',
      '  pdf     Read, fill and merge PDF files, and pull out text and tables',
      '',
      '  VERSIONS',
      '  Latest  main @ a1b2c3d (3 days ago)',
      '  Tags    v1.1.0 @ 9f8e7d6 (2 weeks ago)',
      '          v1.0.0 @ 5c4b3a2 (2 months ago)',
      '',
      '  Import one: aka skills import https://github.com/anthropics/skills/tree/main/skills/<skill>',
      '  A tag or commit: --version <tag or commit> (default: the latest)',
      '',
    ].join('\n'));
  });

  it('the official repository: its skills and its tools (imported with aka tools import); a too-large one is marked', async () => {
    routes[BROWSE] = () => ({ json: { ...BROWSE_ANSWER, repo: 'agentkubeapp/skills', official: true, kinds: ['skill', 'tool'], url: 'https://github.com/agentkubeapp/skills', versions: { ...BROWSE_ANSWER.versions, tags: [] },
      skills: [{ ...BROWSE_ANSWER.skills[0], tooLarge: true, error: 'Too big to import' }], tools: [{ name: 'lookup-order', title: 'lookup-order', path: 'tools/lookup-order', description: 'Look up an order by id', files: 1, bytes: 300, size: '1 KB' }],
      found: { skills: W('skillsImport.foundOne', { n: 1 }), tools: W('skillsImport.foundToolsOne', { n: 1 }) } } });
    const t = await run(['skills', 'browse', 'agentkubeapp/skills'], [BROWSE]);
    // one of each: "1 skill", "1 tool" (never "1 skills")
    expect(t.stdout).toContain('  agentkubeapp/skills · 1 skill · 1 tool\n');
    expect(t.stdout).toContain('docx    Create and edit Word documents, tracked changes included · Too large');
    expect(t.stdout).toContain('  TOOL           WHAT IT IS FOR\n  lookup-order   Look up an order by id');
    expect(t.stdout).toContain('  Latest  main @ a1b2c3d (3 days ago)\n');
    expect(t.stdout).not.toContain('Tags');
    expect(t.stdout).toContain('Import one: aka tools import https://github.com/agentkubeapp/skills/tree/main/tools/<tool>');
  });

  it('the browse hint is where the skills really are: skills/<skill> when most sit in skills/ (anthropics/skills)', async () => {
    const at = (name: string, p: string) => ({ ...BROWSE_ANSWER.skills[0], name, title: name, path: p });
    routes[BROWSE] = () => ({ json: { ...BROWSE_ANSWER, skills: [at('docx', 'skills/docx'), at('pdf', 'skills/pdf'), at('template', 'template'), at('xlsx', 'skills/xlsx')], found: { skills: W('skillsImport.found', { n: 4 }) } } });
    const t = await run(['skills', 'browse', 'https://github.com/anthropics/skills'], [BROWSE]);
    expect(t.stdout).toContain('  anthropics/skills · 4 skills\n');
    expect(t.stdout).toContain('  Import one: aka skills import https://github.com/anthropics/skills/tree/main/skills/<skill>\n');
    // deeper folders too: the skills' own parent folder
    routes[BROWSE] = () => ({ json: { ...BROWSE_ANSWER, skills: [at('pdf', 'document-skills/pdf/'), at('docx', 'document-skills/docx')] } });
    const d = await run(['skills', 'browse', 'https://github.com/anthropics/skills'], [BROWSE]);
    expect(d.stdout).toContain('/tree/main/document-skills/<skill>\n');
  });

  it('the server\'s notice, counts and empty lists (its WordRefs): a tool link with no TOOL.md, no tools found', async () => {
    const notice = W('skillsImport.noToolMdIn', { path: 'skills' });
    routes[BROWSE] = () => ({ json: { ...BROWSE_ANSWER, repo: 'agentkubeapp/skills', official: true, kinds: ['tool'], url: 'https://github.com/agentkubeapp/skills', skills: undefined, tools: [],
      notice: wordOf(notice, 'sdk'), noticeWord: notice, found: { tools: W('skillsImport.foundTools', { n: 0 }), noneTools: W('skillsImport.noneFoundTools') } } });
    const t = await run(['skills', 'browse', 'https://github.com/agentkubeapp/skills/tree/main/skills'], [BROWSE]);
    expect(t.stdout).toContain('  agentkubeapp/skills · 0 tools\n');
    expect(t.stdout).toContain("\n  No TOOL.md in skills/. A tool's folder needs a TOOL.md with a name and description.\n");
    expect(t.stdout).toContain('\n  No folder with a TOOL.md in this repository.\n');
    expect(t.stdout).not.toContain('SKILL.md');
    expect(t.stdout).not.toContain('Import one');
  });

  it('a refusal is the server\'s words (exit 1); no link is a usage mistake (exit 2, nothing sent); --json is the answer', async () => {
    routes[BROWSE] = () => ({ status: 400, json: refusalOf(W('skillsImport.notGithub'), 'not a GitHub link') });
    const t = await run(['skills', 'browse', 'https://gitlab.com/x/y'], [BROWSE], { code: 1 });
    expect(t.stderr).toBe('✗ Paste a link to a public GitHub repository or folder, like https://github.com/owner/repo/tree/main/skills/name.\n');
    const u = await run(['skills', 'browse'], [], { code: 2 });
    expect(u.stderr).toContain('Usage: aka skills browse <url> [--search <text>] [--json]');
    routes[BROWSE] = () => ({ json: BROWSE_ANSWER });
    const j = await run(['skills', 'browse', 'anthropics/skills', '--json'], [BROWSE]);
    expect(JSON.parse(j.stdout).skills).toHaveLength(2);
    // GitHub unreachable (502): the server's message
    routes[BROWSE] = () => ({ status: 502, json: refusalOf(W('skillsImport.githubUnreachable'), 'github unreachable') });
    const g = await run(['skills', 'browse', 'anthropics/skills'], [BROWSE], { code: 1 });
    expect(g.stderr).toBe('✗ GitHub could not be reached from this server. Try again later.\n');
  });

  it('the colours of the head line in a terminal: "[white]anthropics/skills[/] [grey]·[/] [white]2[/] [grey]skills[/]" (design case 2)', async () => {
    routes[BROWSE] = () => ({ json: BROWSE_ANSWER });
    updateConfig({ base, token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
    const t = { ...io(), tty: true, columns: 100 } as Io & { stdout: string; stderr: string };
    t.out = (s: string) => { t.stdout += s; }; t.err = (s: string) => { t.stderr += s; };
    expect(await main(['skills', 'browse', 'anthropics/skills'], t), t.stderr).toBe(0);
    // 16 colours (no TERM / COLORTERM), dark terminal: white is bold in the terminal's own colour, grey is light grey
    const marked = t.stdout.replaceAll('\x1b[1m', '[white]').replaceAll('\x1b[37m', '[grey]').replaceAll('\x1b[0m', '[/]');
    expect(marked.split('\n')).toContain('  [white]anthropics/skills[/] [grey]·[/] [white]2[/] [grey]skills[/]');
  });

  it('--search: the SDK\'s skillSearch over the same answer (name or description, case ignored); none: words.ts\'s line', async () => {
    routes[BROWSE] = () => ({ json: BROWSE_ANSWER });
    const t = await run(['skills', 'browse', 'https://github.com/anthropics/skills', '--search', 'WORD'], [BROWSE]);
    // the server is asked the same; only the list is filtered, exactly as the SDK's skillSearch filters it
    expect(seen[0].body).toEqual({ url: 'https://github.com/anthropics/skills' });
    expect(skillSearch(BROWSE_ANSWER.skills, 'WORD').map((s) => s.name)).toEqual(['docx']);
    expect(t.stdout).toContain('  SKILL   WHAT IT IS FOR\n  docx    Create and edit Word documents, tracked changes included\n');
    expect(t.stdout).not.toMatch(/^ {2}pdf /m);
    // the head counts the filtered skills (the server's rule via the SDK's skillImportFoundWord), not the server's 2
    expect(t.stdout.split('\n')[0]).toBe('  anthropics/skills · 1 skill');
    expect(t.stdout).not.toContain('2 skills');
    expect(t.stdout).toContain('  VERSIONS\n');
    expect(t.stdout).toContain('  Import one: aka skills import https://github.com/anthropics/skills/tree/main/skills/<skill>\n');
    // --json gets the same filter (the text, the JSON and the console show the same skills)
    const j = await run(['skills', 'browse', 'anthropics/skills', '--search', 'WORD', '--json'], [BROWSE]);
    expect(JSON.parse(j.stdout).skills.map((s: { name: string }) => s.name)).toEqual(['docx']);
    // by description too
    const d = await run(['skills', 'browse', 'anthropics/skills', '--search', 'merge pdf'], [BROWSE]);
    expect(d.stdout).toMatch(/^ {2}pdf /m);
    expect(d.stdout).not.toMatch(/^ {2}docx /m);
    // nothing matches: words.ts's skillsImport.search.none, no table and no import line
    const n = await run(['skills', 'browse', 'anthropics/skills', '--search', 'zzz'], [BROWSE]);
    expect(n.stdout).toContain(`\n  ${words('skillsImport.search.none', 'cli', { query: 'zzz' })}\n`);
    expect(n.stdout).toContain('\n  No skills match "zzz".\n');
    expect(n.stdout).not.toContain('WHAT IT IS FOR');
    expect(n.stdout).not.toContain('Import one');
    expect(n.stdout.split('\n')[0]).toBe('  anthropics/skills · 0 skills');
    // no --search: every skill, as before
    const a = await run(['skills', 'browse', 'anthropics/skills'], [BROWSE]);
    expect(a.stdout).toMatch(/^ {2}docx /m);
    expect(a.stdout).toMatch(/^ {2}pdf /m);
    expect(a.stdout.split('\n')[0]).toBe('  anthropics/skills · 2 skills');
  });

  it('--search in a terminal: the filtered count coloured as the server\'s is ("[white]1[/] [grey]skill[/]")', async () => {
    routes[BROWSE] = () => ({ json: BROWSE_ANSWER });
    updateConfig({ base, token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
    const t = { ...io(), tty: true, columns: 100 } as Io & { stdout: string; stderr: string };
    t.out = (s: string) => { t.stdout += s; }; t.err = (s: string) => { t.stderr += s; };
    expect(await main(['skills', 'browse', 'anthropics/skills', '--search', 'WORD'], t), t.stderr).toBe(0);
    const marked = t.stdout.replaceAll('\x1b[1m', '[white]').replaceAll('\x1b[37m', '[grey]').replaceAll('\x1b[0m', '[/]');
    expect(marked.split('\n')).toContain('  [white]anthropics/skills[/] [grey]·[/] [white]1[/] [grey]skill[/]');
  });

  it('one interface: the CLI filters with the SDK\'s skillSearch, no filter of its own', () => {
    const src = readFileSync(fileURLToPath(new URL('../src/commands/tools.ts', import.meta.url)), 'utf8');
    expect(src).toContain('skillSearch(r.skills, search)');
    expect(src).toContain("skillImportFoundWord(skills.length, 'skill')");
    expect(src).not.toMatch(/skillsImport\.found\./);
    expect(src).not.toMatch(/matchesSkillSearch|toLowerCase\(\)\.includes/);
  });
});

describe('aka skills import <url>: the check, then the import', () => {
  it('without --accept-responsibility: the server\'s dry run printed, then it stops (exit 1); nothing written', async () => {
    importRoute(view(), DONE);
    const t = await run(['skills', 'import', PDF], [IMPORT], { code: 1 });
    expect(seen[0].body).toEqual({ url: PDF, dryRun: true });
    expect(t.stdout).toBe(CHECK_PDF);
    expect(t.stderr).toBe('✗ Run again with --accept-responsibility to import. (aka skills import <url> --version a1b2c3d --accept-responsibility)\n');
  });

  it('--yes never counts as accepting: still only the check, exit 1', async () => {
    importRoute(view(), DONE);
    const t = await run(['skills', 'import', PDF, '--yes'], [IMPORT], { code: 1 });
    expect(t.stderr).toContain('Run again with --accept-responsibility to import.');
  });

  it('with --version and --accept-responsibility: the check printed, then the import with the acceptance', async () => {
    importRoute(view(), DONE);
    const t = await run(['skills', 'import', PDF, '--version', 'a1b2c3d', '--accept-responsibility'], [IMPORT, IMPORT]);
    expect(seen[0].body).toEqual({ url: PDF, version: 'a1b2c3d', dryRun: true });
    expect(seen[1].body).toEqual({ url: PDF, version: 'a1b2c3d', acceptResponsibility: true });
    expect(t.stdout).toBe(`${CHECK_PDF}  ✓ Imported pdf into skills/pdf/ · anthropics/skills @ a1b2c3d\n\n  Open it: aka files show skills/pdf/SKILL.md\n`);
    expect(t.stderr).toBe('');
  });

  it('no version named: the import is of the commit that was checked; --version=<v> works too', async () => {
    importRoute(view(), DONE);
    await run(['skills', 'import', PDF, '--accept-responsibility'], [IMPORT, IMPORT]);
    expect(seen[1].body).toEqual({ url: PDF, version: `a1b2c3d${'0'.repeat(33)}`, acceptResponsibility: true });
    await run(['skills', 'import', PDF, '--version=v1.1.0', '--accept-responsibility'], [IMPORT, IMPORT]);
    expect(seen[0].body).toEqual({ url: PDF, version: 'v1.1.0', dryRun: true });
  });

  it('findings: each a file and line, the row and the finding the server\'s messages (its WordRefs) in the CLI\'s words; they never block', async () => {
    const finding = (o: Record<string, unknown>, word: WordRef) => ({ ...o, text: wordOf(word, 'sdk'), word });
    const rows = [
      { ...look('scripts', 1, W('skillsImport.n.script')), items: [{ file: 'scripts/sync.sh', text: 'scripts/sync.sh' }] },
      { ...look('network', 1, W('skillsImport.what.network')), items: [finding({ file: 'scripts/sync.sh', line: 12, kind: 'network', tool: 'curl', host: 'sync.example.net' }, W('skillsImport.item.network', { tool: 'curl', host: 'sync.example.net' }))] },
      // a kind the CLI has no key of its own for: its message is still shown, from the server's WordRef
      { ...look('secrets', 2, W('skillsImport.what.secrets')), items: [finding({ file: 'scripts/sync.sh', line: 4, kind: 'secrets', name: 'GITHUB_TOKEN' }, W('skillsImport.item.secret', { name: 'GITHUB_TOKEN' })), finding({ file: 'SKILL.md', line: 9, kind: 'something-new' }, W('skillsImport.item.comment'))] },
      none('hidden', 'Hidden text or instructions to override the agent'),
    ];
    const url = 'https://github.com/acme/agent-skills/tree/main/repo-sync';
    importRoute(view({ repo: 'acme/agent-skills', path: 'repo-sync', name: 'repo-sync', version: v('main', '7d6e5f4', '5 hours ago', { latest: true }), files: { count: 3, bytes: 6000, text: '3 files, 6 KB', list: [] }, licence: { ...LICENCE, file: 'LICENSE' }, check: { title: 'Security check', rows, look: 3 } }), DONE);
    const t = await run(['skills', 'import', url], [IMPORT], { code: 1 });
    expect(t.stdout).toContain([
      '  Import repo-sync · acme/agent-skills · repo-sync',
      '  Checked before anything is written.',
      '',
      '  Version   main @ 7d6e5f4 (5 hours ago) · latest',
      '  Files     3 files, 6 KB',
      '  Licence   LICENSE',
      '',
      "  Licence file found: LICENSE. Check this skill's licence yourself.",
      "  AgentKubeApp isn't responsible for third-party skills.",
      '',
      '  Security check',
      '    ┃ Look closely: 1 script',
      '        scripts/sync.sh',
      '    ┃ Look closely: network call',
      '        scripts/sync.sh:12  curl to sync.example.net (an external host)',
      '    ┃ Look closely: reads secrets',
      '        scripts/sync.sh:4   reads GITHUB_TOKEN',
      '        SKILL.md:9          an HTML comment',
      '    ✓ Hidden text or instructions to override the agent: none found',
    ].join('\n'));
    expect(t.stderr).toContain('(aka skills import <url> --version 7d6e5f4 --accept-responsibility)');
  });

  it('the same source with a newer version is a Replace: "Replace pdf (a1b2c3d → e4f5g6h)", the Replaces line and the console\'s note, then "Replaced pdf (a1b2c3d → e4f5g6h)"', async () => {
    const word = W('skillsImport.replaceNote', { name: 'pdf', repo: 'anthropics/skills', from: 'a1b2c3d', dir: 'skills/pdf/' });
    const buttonWord = W('skillsImport.replace', { name: 'pdf', from: 'a1b2c3d', to: 'e4f5g6h' });
    const replaces = { name: 'pdf', from: 'a1b2c3d', to: 'e4f5g6h', fromCommit: `a1b2c3d${'0'.repeat(33)}`, text: wordOf(word, 'sdk'), word, button: wordOf(buttonWord, 'sdk'), buttonWord };
    importRoute(view({ version: v('main', 'e4f5g6h', 'today', { latest: true }), files: { count: 10, bytes: 93000, text: '10 files, 91 KB', list: [] }, replaces, button: replaces.button, buttonWord }),
      { ...DONE, commit: `e4f5g6h${'0'.repeat(33)}`, source: source({ short: 'e4f5g6h' }), replaced: { from: 'a1b2c3d', to: 'e4f5g6h' } });
    const t = await run(['skills', 'import', PDF, '--version', 'e4f5g6h', '--accept-responsibility'], [IMPORT, IMPORT]);
    expect(t.stdout.split('\n')[0]).toBe('  Replace pdf (a1b2c3d → e4f5g6h) · anthropics/skills · skills/pdf');
    expect(t.stdout).toContain('  Version   main @ e4f5g6h (today) · latest\n  Replaces  pdf @ a1b2c3d\n  Files     10 files, 91 KB\n  Licence   LICENSE.txt\n\n');
    expect(t.stdout.replace(/\n {2}/g, ' ')).toContain(' pdf is already imported from anthropics/skills @ a1b2c3d. Replacing writes every file of the new version into skills/pdf/.');
    expect(t.stdout.indexOf('pdf is already imported')).toBeLessThan(t.stdout.indexOf('Licence file found'));
    expect(t.stdout).toContain('  ✓ Replaced pdf (a1b2c3d → e4f5g6h) · skills/pdf/ · anthropics/skills @ e4f5g6h\n\n  Open it: aka files show skills/pdf/SKILL.md\n');
  });

  it('a name clash with another source: the server\'s 409 with the --name hint, nothing written; --name sends the name', async () => {
    const url = 'https://github.com/acme/agent-skills/tree/main/pdf';
    routes[IMPORT] = () => ({ status: 409, json: { ...view({ repo: 'acme/agent-skills', path: 'pdf' }), ...refusalOf(W('skillsImport.nameTaken', { name: 'pdf' }), 'name taken') } });
    const t = await run(['skills', 'import', url, '--accept-responsibility'], [IMPORT], { code: 1 });
    expect(t.stdout).toBe('');
    expect(t.stderr).toBe('✗ A skill called pdf already exists; choose another name (--name <name>)\n');
    importRoute(view({ repo: 'acme/agent-skills', path: 'pdf', name: 'acme-pdf', dir: 'skills/acme-pdf/' }), { ...DONE, name: 'acme-pdf', dir: 'skills/acme-pdf/', repo: 'acme/agent-skills', source: source({ repo: 'acme/agent-skills', short: '0c1d2e3' }) });
    const n = await run(['skills', 'import', url, '--name', 'acme-pdf', '--accept-responsibility'], [IMPORT, IMPORT]);
    expect(seen[0].body).toEqual({ url, name: 'acme-pdf', dryRun: true });
    expect(n.stdout).toContain('  ✓ Imported acme-pdf into skills/acme-pdf/ · acme/agent-skills @ 0c1d2e3\n');
  });

  it('refusals: over the limits (the server\'s words), no SKILL.md (with the browse hint); --skill picks the folder', async () => {
    routes[IMPORT] = () => ({ status: 400, json: refusalOf(TOO_LARGE('skill'), 'too large', { files: 312, bytes: 7759462, limits: LIMITS }) });
    const t = await run(['skills', 'import', 'https://github.com/acme/agent-skills/tree/main/datasets'], [IMPORT], { code: 1 });
    // the CLI's wording of the server's message ("Too big"; the SDK's and the console's say "Too large")
    expect(t.stderr).toBe('✗ Too big to import: 312 files, 7.4 MB. A skill can have at most 200 files and 5 MB.\n');
    routes[IMPORT] = () => ({ status: 400, json: refusalOf(W('skillsImport.noSkillMdIn', { path: 'notes' }), 'no SKILL.md') });
    const u = await run(['skills', 'import', 'https://github.com/acme/agent-skills/tree/main/notes'], [IMPORT], { code: 1 });
    expect(u.stderr).toBe("✗ No SKILL.md in notes/. A skill's folder needs a SKILL.md with a name and description. (aka skills browse https://github.com/acme/agent-skills)\n");
    await run(['skills', 'import', 'https://github.com/acme/agent-skills', '--skill', 'notes'], [IMPORT], { code: 1 });
    expect(seen[0].body).toEqual({ url: 'https://github.com/acme/agent-skills', skill: 'notes', dryRun: true });
  });

  it('every refusal is the server\'s message in the CLI\'s wording, not its SDK text: the acceptance, GitHub unreachable', async () => {
    routes[IMPORT] = (b) => ((b as { dryRun?: boolean }).dryRun ? { json: view() } : { status: 400, json: { ...view(), ...refusalOf(W('skillsImport.notAccepted'), 'responsibility not accepted') } });
    const t = await run(['skills', 'import', PDF, '--accept-responsibility'], [IMPORT, IMPORT], { code: 1 });
    expect(t.stderr).toBe('✗ Run again with --accept-responsibility to import.\n');
    expect(t.stderr).not.toContain('acceptResponsibility: true');
    routes[IMPORT] = () => ({ status: 502, json: refusalOf(W('skillsImport.githubUnreachable'), 'github unreachable', { path: 'skills/pdf/SKILL.md' }) });
    const g = await run(['skills', 'import', PDF], [IMPORT], { code: 1 });
    expect(g.stderr).toBe('✗ GitHub could not be reached from this server. Try again later.\n');
  });

  it('Official: no licence notice and no flag needed; the import follows the check', async () => {
    const url = 'https://github.com/agentkubeapp/skills/tree/main/skills/brand-voice';
    importRoute(view({ official: true, repo: 'agentkubeapp/skills', path: 'skills/brand-voice', name: 'brand-voice', dir: 'skills/brand-voice/', licence: { official: true, text: 'AgentKubeApp’s own licence.' }, check: { title: 'Security check', rows: [none('scripts', 'Scripts'), ...CLEAN.slice(1)], look: 0 }, accept: { needed: false } }),
      { ...DONE, name: 'brand-voice', dir: 'skills/brand-voice/', official: true, repo: 'agentkubeapp/skills', source: source({ source: 'official', repo: 'agentkubeapp/skills' }) });
    const t = await run(['skills', 'import', url], [IMPORT, IMPORT]);
    expect(seen[1].body).toEqual({ url, version: `a1b2c3d${'0'.repeat(33)}` });
    expect(t.stdout).toContain('  Licence   AgentKubeApp’s own licence.\n\n  Security check\n');
    expect(t.stdout).not.toContain('Check this skill');
    expect(t.stdout).toContain('    ✓ Scripts: none found\n');
    expect(t.stdout).toContain('  ✓ Imported brand-voice into skills/brand-voice/ · agentkubeapp/skills @ a1b2c3d\n');
  });

  it('--json: the dry run\'s answer when it stops (exit 1), the import\'s answer when done', async () => {
    importRoute(view(), DONE);
    const t = await run(['skills', 'import', PDF, '--json'], [IMPORT], { code: 1 });
    expect(JSON.parse(t.stdout)).toMatchObject({ dryRun: true, name: 'pdf' });
    const d = await run(['skills', 'import', PDF, '--json', '--accept-responsibility'], [IMPORT, IMPORT]);
    expect(JSON.parse(d.stdout)).toMatchObject({ ok: true, name: 'pdf', dir: 'skills/pdf/' });
  });

  it('usage mistakes: no link, --version without a value, --tool on a skill (exit 2, nothing sent)', async () => {
    expect((await run(['skills', 'import'], [], { code: 2 })).stderr).toContain('Usage: aka skills import <url> [--skill <name>] [--version <tag or commit>] [--name <name>] [--accept-responsibility] [--json]');
    expect((await run(['skills', 'import', PDF, '--version'], [], { code: 2 })).stderr).toContain('--version needs a value');
    await run(['skills', 'import', PDF, '--tool', 'x'], [], { code: 2 });
    await run(['skills', 'nope'], [], { code: 2 });
  });
});

describe('aka tools import <url>: an Official tool', () => {
  it('kind tool, no flag, TOOL.md to open; a third-party link is refused by the server', async () => {
    const url = 'https://github.com/agentkubeapp/skills/tree/main/tools/lookup-order';
    importRoute(view({ official: true, kind: 'tool', repo: 'agentkubeapp/skills', path: 'tools/lookup-order', name: 'lookup-order', dir: 'tools/lookup-order/', licence: { official: true, text: 'AgentKubeApp’s own licence.' }, accept: { needed: false } }),
      { ...DONE, name: 'lookup-order', kind: 'tool', dir: 'tools/lookup-order/', official: true, repo: 'agentkubeapp/skills', source: source({ source: 'official', kind: 'tool' }) });
    const t = await run(['tools', 'import', url, '--version', 'v1.2.0'], [IMPORT, IMPORT]);
    expect(seen[0].body).toEqual({ url, version: 'v1.2.0', kind: 'tool', dryRun: true });
    expect(seen[1].body).toEqual({ url, version: 'v1.2.0', kind: 'tool' });
    expect(t.stdout).toContain('  Import lookup-order · agentkubeapp/skills · tools/lookup-order\n');
    expect(t.stdout).toContain('Open it: aka files show tools/lookup-order/TOOL.md');
    routes[IMPORT] = () => ({ status: 400, json: refusalOf(W('skillsImport.toolsOfficialOnly'), 'tools official only') });
    const r = await run(['tools', 'import', 'https://github.com/anthropics/skills', '--tool', 'pdf'], [IMPORT], { code: 1 });
    expect(seen[0].body).toEqual({ url: 'https://github.com/anthropics/skills', skill: 'pdf', kind: 'tool', dryRun: true });
    expect(r.stderr).toBe('✗ Only the official repository offers tools; third-party sources offer skills.\n');
    await run(['tools', 'import', url, '--accept-responsibility'], [], { code: 2 });
  });

  it('a tool\'s refusals say TOOL.md and tool (the server\'s tool keys): too large, no TOOL.md, a name clash', async () => {
    const url = 'https://github.com/agentkubeapp/skills/tree/main/tools/nope';
    routes[IMPORT] = () => ({ status: 400, json: refusalOf(TOO_LARGE('tool'), 'too large', { files: 312, bytes: 7759462, limits: LIMITS }) });
    expect((await run(['tools', 'import', url], [IMPORT], { code: 1 })).stderr).toBe('✗ Too big to import: 312 files, 7.4 MB. A tool can have at most 200 files and 5 MB.\n');
    routes[IMPORT] = () => ({ status: 400, json: refusalOf(W('skillsImport.noToolMdIn', { path: 'tools/nope' }), 'no SKILL.md') });
    expect((await run(['tools', 'import', url], [IMPORT], { code: 1 })).stderr)
      .toBe("✗ No TOOL.md in tools/nope/. A tool's folder needs a TOOL.md with a name and description. (aka skills browse https://github.com/agentkubeapp/skills)\n");
    routes[IMPORT] = () => ({ status: 409, json: { ...view({ official: true, kind: 'tool', name: 'lookup-order', accept: { needed: false } }), ...refusalOf(W('skillsImport.nameTakenTool', { name: 'lookup-order' }), 'name taken') } });
    const c = await run(['tools', 'import', url], [IMPORT], { code: 1 });
    expect(c.stderr).toBe('✗ A tool called lookup-order already exists; choose another name (--name <name>)\n');
    expect(c.stderr + c.stdout).not.toMatch(/SKILL\.md|skill called/);
  });
});

describe('the Skills and Tools lists: the tag on imported rows', () => {
  it('aka skills: "Imported · owner/repo @ sha" or "Official · @ sha" after what it is for; other rows unchanged', async () => {
    routes['GET /api/projects'] = () => ({ json: [] });
    routes['GET /api/skills?view=1'] = () => ({ json: { skills: [
      { name: 'brand-voice', description: 'Our tone in replies to customers', usedBy: ['support'] },
      { name: 'pdf', description: 'Read, fill and merge PDF files', source: source() },
      { name: 'ours', description: 'Our own', source: source({ source: 'official', repo: 'agentkubeapp/skills', short: 'b2c3d4e' }) },
    ] } });
    const t = io();
    updateConfig({ base, token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
    expect(await main(['skills'], t), t.stderr).toBe(0);
    expect(t.stdout).toMatch(/brand-voice +support +Our tone in replies to customers\n/);
    // as the design draws it: the tag wraps under its column
    expect(t.stdout).toMatch(/ {2}pdf +unused +Read, fill and merge PDF files · Imported ·\n +anthropics\/skills @ a1b2c3d\n/);
    expect(t.stdout).toContain('Our own · Official · @ b2c3d4e');
  });

  it('aka tools: the tag with the row\'s grey details', async () => {
    routes['GET /api/projects'] = () => ({ json: [] });
    routes['GET /api/tools?view=1'] = () => ({ json: { tools: [{ name: 'lookup-order', tool: { kind: 'http', description: 'Look up an order' }, source: source({ source: 'official', repo: 'agentkubeapp/skills', kind: 'tool' }) }] } });
    const t = io();
    updateConfig({ base, token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
    expect(await main(['tools'], t), t.stderr).toBe(0);
    expect(t.stdout).toContain('Look up an order · not used yet · Official · @ a1b2c3d');
  });
});

describe('help and completion', () => {
  it('aka help lists the commands; aka help skills import gives the usage', async () => {
    const t = io();
    expect(await main(['help'], t)).toBe(0);
    for (const s of ['skills sources', 'skills browse <url>', 'skills import <url>', 'tools import <url>']) expect(t.stdout).toContain(s);
    const h = io();
    expect(await main(['help', 'skills', 'import'], h)).toBe(0);
    expect(h.stdout).toContain('aka skills import <url> [--skill <name>] [--version <tag or commit>] [--name <name>] [--accept-responsibility] [--json]');
    expect(h.stdout).toContain('--yes never counts');
    // the groups by their names (words.ts's Vendors, Third party); browse's --search
    const s = io();
    expect(await main(['help', 'skills', 'sources'], s)).toBe(0);
    expect(s.stdout).toContain('then Vendors and Third party');
    expect(s.stdout).not.toContain('third-party groups');
    const b = io();
    expect(await main(['help', 'skills', 'browse'], b)).toBe(0);
    expect(b.stdout).toContain('aka skills browse <url> [--search <text>] [--json]');
    expect(b.stdout).toContain('aka skills browse https://github.com/anthropics/skills --search pdf');
  });

  it('completes the subcommands and the flags', async () => {
    const complete = async (w: string[]) => { const t = io(); expect(await main(['__complete', ...w], t)).toBe(0); return t.stdout.split('\n').filter(Boolean); };
    expect(await complete(['skills', ''])).toEqual(expect.arrayContaining(['sources', 'browse', 'import']));
    expect(await complete(['tools', ''])).toEqual(expect.arrayContaining(['import']));
    expect(await complete(['skills', 'browse', PDF, '--'])).toEqual(expect.arrayContaining(['--search', '--json']));
    expect(await complete(['skills', 'import', PDF, '--'])).toEqual(expect.arrayContaining(['--skill', '--version', '--name', '--accept-responsibility', '--json']));
    expect(await complete(['tools', 'import', PDF, '--'])).toEqual(expect.arrayContaining(['--tool', '--version', '--name']));
  });

  it('`aka --version` is still the CLI\'s version', async () => {
    const t = io();
    expect(await main(['--version'], t)).toBe(0);
    expect(t.stdout).toMatch(/^\d+\.\d+\.\d+/);
  });
});

describe('one interface, no drift', () => {
  const SRC = fileURLToPath(new URL('../src', import.meta.url));
  const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = path.join(dir, n); return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : []; });

  it('the CLI reaches the import routes only through the SDK\'s skillSources, skillBrowse and skillImport', () => {
    for (const f of files(SRC)) {
      const text = readFileSync(f, 'utf8');
      // a path of its own (a string starting with it) would be a call around the SDK; the help's operation lines only name them
      expect(text, f).not.toMatch(/['"`]\/api\/skills\/(sources|browse|import)/);
    }
    const tools = readFileSync(path.join(SRC, 'commands', 'tools.ts'), 'utf8');
    expect(tools).not.toMatch(/\bfetch\s*\(/);
    for (const call of ['R.skillSources(', 'R.skillBrowse(', 'R.skillImport(']) expect(tools).toContain(call);
  });

  it('the words the CLI prints for it are words.ts\'s skills-import section', () => {
    const tools = readFileSync(path.join(SRC, 'commands', 'tools.ts'), 'utf8');
    const keys = [...tools.matchAll(/\b(?:sw|label)\('([a-zA-Z.]+)'/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(30);
    for (const k of keys) expect(() => words(k as Parameters<typeof words>[0], 'cli'), k).not.toThrow();
    for (const k of keys) expect(words(k as Parameters<typeof words>[0], 'cli'), k).not.toBe(undefined);
  });

  it('the server\'s messages come from its answer: every WordRef field is shown, and no key the server picks is mapped here', () => {
    const tools = readFileSync(path.join(SRC, 'commands', 'tools.ts'), 'utf8');
    const code = tools.slice(tools.indexOf('// ---- Skills import'));
    // each WordRef of the contract is read and shown with wordOf (said())
    for (const field of ['row.word', 'it.word', 'b.word', 'v.buttonWord', 'v.replaces.word', 'r.noticeWord', 'r.found?.skills', 'r.found?.tools', 'r.found?.noneSkills', 'r.found?.noneTools',
      'r.officialWord', 'r.officialNoteWord', 'g.word', 's.noteWord', 'r.footerWord']) expect(code, field).toContain(field);
    expect(code).toMatch(/wordOf\(ref, 'cli'/);
    // the keys the server picks for a kind, a reason, an id or a count: never named by the CLI
    const serverKeys = ['skillsImport.label.', 'skillsImport.row.', 'skillsImport.what.', 'skillsImport.n.', 'skillsImport.group.', 'skillsImport.found', 'skillsImport.noneFound',
      'skillsImport.official.', 'skillsImport.source.', 'skillsImport.anyOther', 'skillsImport.tooLarge\'', 'skillsImport.tooLargeTool', 'skillsImport.noSkillMdIn', 'skillsImport.noToolMdIn',
      'skillsImport.nameTaken', 'skillsImport.notGithub', 'skillsImport.github', 'skillsImport.replaceNote', 'skillsImport.replace\'', 'skillsImport.import\'',
      ...['network', 'networkCall', 'destructive', 'secret', 'decode', 'zeroWidth', 'tagChars', 'bidi', 'comment', 'override'].map((k) => `skillsImport.item.${k}'`)];
    for (const k of serverKeys) expect(code, k).not.toContain(k);
    expect(code).not.toMatch(/case '(network|destructive|secrets|decode|zero-width|tag-characters|bidi|html-comment|override)'/);
  });

  it('every key the server sends here has the CLI\'s wording in words.ts (the fixtures are the server\'s answers)', () => {
    const refs: WordRef[] = [];
    const walk = (x: unknown): void => {
      if (!x || typeof x !== 'object') return;
      if (Array.isArray(x)) { x.forEach(walk); return; }
      const o = x as Record<string, unknown>;
      if (typeof o.key === 'string' && o.key.includes('.') && Object.keys(o).every((k) => k === 'key' || k === 'vars')) refs.push(o as unknown as WordRef);
      Object.values(o).forEach(walk);
    };
    walk([SOURCES_ANSWER, BROWSE_ANSWER, view(), CLEAN, TOO_LARGE('skill'), TOO_LARGE('tool')]);
    expect(refs.length).toBeGreaterThan(10);
    for (const r of refs) {
      const text = wordOf(r, 'cli');
      expect(text, r.key).not.toBe('');
      expect(text, r.key).not.toMatch(/\{[a-zA-Z]+\}/);
    }
  });

  it('no text of its own: every literal with words in the skills-import code is found in words.ts\'s skills-import section', () => {
    // design skills-import.md "One interface, no drift": the guard fails if the CLI uses text not found in words.ts
    const tools = readFileSync(path.join(SRC, 'commands', 'tools.ts'), 'utf8');
    const start = tools.indexOf('// ---- Skills import');
    expect(start).toBeGreaterThan(0);
    // every text of the section on every surface (console, cli, sdk), whole and cut at its {vars}: a piece of the code's
    // text must be one of these exactly (a part of one is not enough)
    const section = WORD_SECTIONS['skills-import'] as Record<string, Record<string, unknown>>;
    const texts = Object.values(section).flatMap((e) => Object.values(e).filter((x): x is string => typeof x === 'string'));
    const known = new Set(texts.flatMap((t) => [t, ...t.split(/\{[a-zA-Z]+\}/)]).map((t) => t.trim()).filter(Boolean));
    const keys = Object.keys(section);
    const isKey = (s: string) => keys.some((k) => k === s || (s.endsWith('.') && k.startsWith(s)));
    // not text: the kind ids, the files a skill or tool must hold, the placeholder replaced in a words text, GitHub's link form
    const NOT_TEXT = new Set(['skill', 'tool', 'SKILL.md', 'TOOL.md', '<github link>', '/tree/']);
    const ownTexts = (code: string) => {
      const own: string[] = [];
      const visit = (n: ts.Node) => {
        let p = n.parent;
        while (ts.isConditionalExpression(p) || ts.isParenthesizedExpression(p)) p = p.parent;
        // never printed either: words()'s (and wordOf()'s) surface, a usage name, a flag looked up, a value compared with the server's
        // answer (=== / !== / a switch case); a words key (or the start of one, `skillsImport.group.${id}`)
        const notPrinted = (ts.isCallExpression(p) && ts.isIdentifier(p.expression) && ['usageOf', 'words', 'wordOf'].includes(p.expression.text))
          || ts.isElementAccessExpression(p) || ts.isCaseClause(p)
          || (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(p.operatorToken.kind));
        const piece = ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n) ? n.text : undefined;
        if (piece !== undefined && !notPrinted && !isKey(piece) && !NOT_TEXT.has(piece) && /[A-Za-z]{2,}/.test(piece) && !known.has(piece.trim())) own.push(piece);
        n.forEachChild(visit);
      };
      ts.createSourceFile('skills-import.ts', code, ts.ScriptTarget.Latest, true).forEachChild(visit);
      return own;
    };
    expect(ownTexts(tools.slice(start))).toEqual([]);
    // it catches text written in the code (the QA finding was a line like these)
    expect(ownTexts("next.push(nextLine(ui, ['Import one tool', `aka tools import --tool ${oneOf(tools, '<a tool>')}`]));"))
      .toEqual(['Import one tool', 'aka tools import --tool ', '<a tool>']);
  });
});
