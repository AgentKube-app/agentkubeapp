// One grammar (thing, which one, verb): what people type is translated in one place (src/grammar.ts), the old forms are
// refused with the new one, and every command's examples, kept with its entry in the registry, still parse with today's
// grammar and select that command. A change to a form that leaves an example or a usage line behind fails here.
import { describe, expect, it } from 'vitest';
import { FIRST_WORDS, main, type Io } from '../src/cli.js';
import { COMMANDS, type CommandInfo } from '../src/commands.js';
import { GrammarError, RESERVED_AGENT_NAMES, form, opensChatApp, translate } from '../src/grammar.js';

const t = (line: string) => translate(line.split(' '), FIRST_WORDS);

/** Splits a command line as a shell would (double and single quotes). */
function words(line: string): string[] {
  const out: string[] = [];
  for (const m of line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

/** The forms a usage line offers (`a | aka b`, `a · files save …`): each as its words, the shared lead put back. */
function forms(usage: string): string[][] {
  const parts = usage.split(/ \| (?=aka |[a-z][a-z-]* )| · /).map((p) => p.trim().split(/\s+/));
  const first = parts[0];
  return parts.map((p) => {
    if (p[0] === 'aka') return p;
    const at = first.indexOf(p[0]);
    return at > 0 ? [...first.slice(0, at), ...p] : first.slice(0, 2).concat(p);
  });
}

/** How many leading literal words of a usage form the example matches; -1 if it doesn't. A placeholder matches any word. */
function score(ex: string[], form: string[]): number {
  let n = 0;
  for (let i = 0; i < form.length; i++) {
    const u = form[i];
    if (u.startsWith('[') || u.startsWith('--') || u === '|') return n;
    const w = ex[i];
    if (w === undefined) return u.startsWith('<') || u.startsWith('"') ? n : -1;
    if (u.startsWith('<') || u.startsWith('"')) continue;
    if (u.includes('|') ? u.split('|').includes(w) : u === w) { n++; continue; }
    if (/[<[]/.test(u)) continue; // `<provider>[/<model>]`, `<from>=<to>`
    return -1;
  }
  return n;
}
const best = (ex: string[], c: CommandInfo) => Math.max(...forms(c.usage).map((f) => score(ex, f)));

describe('the grammar', () => {
  it('translates the new forms to the routes the commands take', () => {
    expect(t('agent')).toEqual(['agents']);
    expect(t('agent list')).toEqual(['agents']);
    expect(t('agent new support "x"')).toEqual(['build', 'agent', 'support', '"x"']);
    expect(t('agent support')).toEqual(['support', 'show']);
    expect(t('agent support run hi')).toEqual(['support', 'run', 'hi']);
    expect(t('agent support edit')).toEqual(['build', 'support']);
    expect(t('agent support deploy staging')).toEqual(['deploy', 'support', 'staging']);
    expect(t('agent support schedules pause 3')).toEqual(['schedule', 'support', 'pause', '3']);
    expect(t('project new support')).toEqual(['new', 'project', 'support']);
    expect(t('inbox approve 42')).toEqual(['approve', '42']);
    expect(t('deploy all production')).toEqual(['deploy', 'all', 'production']);
    expect(t('golive')).toEqual(['golive']);
    expect(t('golive publish dev')).toEqual(['golive', 'publish', 'dev']);
    expect(t('golive unpublish dev')).toEqual(['golive', 'unpublish', 'dev']);
  });

  it('refuses the old forms with the new one', () => {
    const refused = (line: string) => { try { t(line); } catch (e) { expect(e).toBeInstanceOf(GrammarError); return (e as Error).message; } return 'ran'; };
    expect(refused('build support')).toContain('aka agent new support');
    expect(refused('new project support')).toContain('aka project new support');
    expect(refused('approve 42')).toContain('aka inbox approve 42');
    expect(refused('support run hi')).toContain('aka agent support run hi');
    expect(refused('test support')).toContain('aka agent support test');
    expect(refused('deploy support staging')).toContain('aka agent support deploy staging');
    expect(refused('agent support fly')).toContain('not an agent command');
  });

  it('the hint forms are the forms it reads', () => {
    expect(t(form.agent('support', 'chat'))).toBeDefined();
    expect(form.agent('support', 'chat')).toBe('aka agent support chat');
    expect(form.newAgent('support')).toBe('aka agent new support');
    expect(form.editAgent('support')).toBe('aka agent support edit');
    expect(form.newProject('support')).toBe('aka project new support');
    for (const line of [form.agent('s', 'chat'), form.newAgent('s'), form.editAgent('s'), form.newProject('s'), form.inbox('pick', '1')]) expect(() => translate(line.split(' ').slice(1), FIRST_WORDS)).not.toThrow();
  });

  it("the header's Get started lines are commands it reads", async () => {
    const { header } = await import('../src/ui/header.js');
    const plain = { blue: (s: string) => s, grey: (s: string) => s, white: (s: string) => s, amber: (s: string) => s } as never;
    const lines = header(plain, { kind: 'welcome', version: '0.1.0', name: 'Sam', workspace: 'w', project: 'p', agents: 1, waiting: 0 } as never).join('\n');
    for (const l of ['agent new <name>', 'agent <name> chat']) { expect(lines).toContain(l); expect(() => translate(l.split(' '), FIRST_WORDS)).not.toThrow(); }
  });

  it('aka agent <name> chat opens the app screen on a terminal; other commands and old forms do not', () => {
    const app = (line: string) => opensChatApp(line.split(' '), FIRST_WORDS);
    expect(app('agent support chat')).toBe(true);
    expect(app('agent support chat --file agents/support.md')).toBe(true);
    expect(app('agent support run hi')).toBe(false);
    expect(app('agent support chat --plain')).toBe(false);
    expect(app('support chat')).toBe(false); // the old form is refused, never opens the app
  });

  it('the tagline is the shared one, in the header and the install script', async () => {
    const { PRODUCT_TAGLINE } = await import('@agentkubeapp/core');
    const { TAGLINE } = await import('../src/ui/header.js');
    const { readFileSync } = await import('node:fs');
    expect(TAGLINE).toBe(PRODUCT_TAGLINE);
    expect(readFileSync(new URL('../../../scripts/install.sh', import.meta.url), 'utf8')).toContain(PRODUCT_TAGLINE);
  });

  it('reserves the words an agent cannot be called', () => {
    for (const w of ['new', 'list', 'run', 'edit', 'deploy']) expect(RESERVED_AGENT_NAMES.has(w)).toBe(true);
  });
});

describe('every command has examples, and each still selects its command', () => {
  it('each command has at least one example', () => {
    expect(COMMANDS.filter((c) => !c.examples?.length).map((c) => c.name)).toEqual([]);
  });

  it.each(COMMANDS.flatMap((c) => c.examples.map((e) => [c.name, e] as const)))('%s: %s', (name, ex) => {
    const c = COMMANDS.find((x) => x.name === name)!;
    expect(ex.startsWith('aka ')).toBe(true);
    const w = words(ex).slice(1);
    if (w[0] !== 'gateway') expect(() => translate(w, FIRST_WORDS)).not.toThrow();
    const mine = best(['aka', ...w], c);
    expect(mine, `${ex} does not fit ${c.usage}`).toBeGreaterThan(0);
    const better = COMMANDS.filter((o) => o !== c && best(['aka', ...w], o) > mine).map((o) => o.name);
    expect(better, `${ex} reads as another command`).toEqual([]);
  });

  it('aka help <command> prints its examples', async () => {
    const o = { stdout: '', stderr: '', out: (s: string) => { o.stdout += s; }, err: (s: string) => { o.stderr += s; }, ask: async () => null, open: () => undefined, onInterrupt: () => () => undefined, env: { AGENTKUBEAPP_HOME: '/tmp/aka-grammar-test', NO_COLOR: '1' } as NodeJS.ProcessEnv };
    expect(await main(['help', 'inbox', 'approve', '--plain'], o as unknown as Io)).toBe(0);
    expect(o.stdout).toContain('aka inbox approve <id> [note]');
    expect(o.stdout).toContain('Examples:');
    expect(o.stdout).toContain('aka inbox approve 42 "Looks good"');
  });
});
