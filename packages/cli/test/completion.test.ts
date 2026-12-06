// `aka completion bash|zsh|fish` and the hidden `aka __complete <words…>`: made from COMMANDS, so every command's words
// and flags complete; agent and project names come live from the server (cached), quietly nothing when signed out or offline.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { updateConfig } from '@agentkubeapp/core';
import { main, type Io } from '../src/cli.js';
import { COMMANDS, type CommandInfo } from '../src/commands.js';
import { SHELLS, completeWords, completionScript } from '../src/commands/completion.js';

let home: string;
let fetched: string[];
beforeEach(() => { home = mkdtempSync(path.join(tmpdir(), 'aka-complete-')); fetched = []; });
afterEach(() => rmSync(home, { recursive: true, force: true }));

const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } });
const stubFetch = (async (url: string | URL) => {
  const p = new URL(String(url)).pathname;
  fetched.push(p);
  if (p.endsWith('/api/agents')) return json([{ name: 'faq' }, { name: 'helper' }]);
  if (p.endsWith('/api/projects')) return json({ projects: [{ slug: 'support' }] });
  return new Response('{}', { status: 404 });
}) as typeof fetch;

function io(fetchImpl: typeof fetch = stubFetch): Io & { stdout: string; stderr: string } {
  const o = {
    stdout: '', stderr: '',
    out: (t: string) => { o.stdout += t; }, err: (t: string) => { o.stderr += t; },
    ask: async () => null, open: () => undefined, onInterrupt: () => () => undefined,
    env: { AGENTKUBEAPP_HOME: home } as NodeJS.ProcessEnv,
    fetch: fetchImpl,
  };
  return o;
}
const signIn = () => updateConfig({ base: 'http://127.0.0.1:9/console', token: 'tok', org: 'acme', email: 'a@acme.test' }, home);
const complete = async (words: string[], fetchImpl?: typeof fetch) => { const t = io(fetchImpl); expect(await main(['__complete', ...words], t)).toBe(0); expect(t.stderr).toBe(''); return t.stdout.split('\n').filter(Boolean); };
const stubLookup = async (kind: 'agent' | 'project') => (kind === 'agent' ? ['faq', 'helper'] : ['support']);

describe('aka completion', () => {
  it('every first word of COMMANDS is in each shell\'s script', async () => {
    const firsts = [...new Set(COMMANDS.map((c) => c.usage.split(' ')[1]).filter((w) => w && !w.startsWith('<')))];
    expect(firsts).toContain('files');
    expect(firsts).toContain('completion');
    for (const shell of SHELLS) {
      const t = io();
      expect(await main(['completion', shell], t)).toBe(0);
      expect(t.stdout).toBe(completionScript(shell));
      expect(t.stdout).toContain('aka __complete');
      for (const w of firsts) expect(t.stdout, `${shell}: ${w}`).toMatch(new RegExp(`[' ]${w.replace(/[-]/g, '\\-')}[' ]`));
    }
  });

  it('an unknown or missing shell: exit 2 and the usage', async () => {
    for (const argv of [['completion', 'powershell'], ['completion']]) {
      const t = io();
      expect(await main(argv, t)).toBe(2);
      expect(t.stderr).toContain('Usage: aka completion bash|zsh|fish');
      expect(t.stdout).not.toContain('complete');
    }
  });

  it('aka help completion gives its usage; __complete is not in aka help', async () => {
    const t = io();
    expect(await main(['help', 'completion'], t)).toBe(0);
    expect(t.stdout).toContain('aka completion bash|zsh|fish');
    const h = io();
    await main(['help'], h);
    expect(h.stdout).not.toContain('__complete');
  });

  it('the flags of a command complete, from its usage', async () => {
    expect(await completeWords(['files', 'show', 'README.md', '--'], stubLookup)).toEqual(expect.arrayContaining(['--json', '--project', '--plain']));
    expect(await completeWords(['files', 'show', 'README.md', '--'], stubLookup)).not.toContain('--file');
    const c = await completeWords(['conversations', '--s'], stubLookup);
    expect(c.sort()).toEqual(['--search', '--source', '--status']);
    // a flag's value: --agent <name> is an agent, --window its fixed choices, --project a project
    expect(await completeWords(['conversations', '--agent', ''], stubLookup)).toEqual(['faq', 'helper']);
    expect(await completeWords(['monitor', '--window', ''], stubLookup)).toEqual(['7d', '30d', '90d', 'all']);
    expect(await completeWords(['agents', '--project', 's'], stubLookup)).toEqual(['support']);
  });

  it('__complete: an empty line gives every first word; after agent, the agents (live, then cached)', async () => {
    signIn();
    const c = await complete(['']);
    for (const w of ['help', 'files', 'agents', 'agent', 'project', 'completion', 'gateway']) expect(c).toContain(w);
    for (const w of ['__complete', 'faq', 'helper']) expect(c).not.toContain(w); // names come after `agent`, never first
    expect(fetched).toEqual([]);
    expect(await complete(['agent', ''])).toEqual(expect.arrayContaining(['new', 'faq', 'helper']));
    expect(fetched).toEqual(['/console/api/agents']);
    expect(await complete(['agent', 'f'])).toEqual(['faq']);
    expect(fetched).toEqual(['/console/api/agents']); // the cache, not a second call
    expect(await complete([])).toContain('help');
  });

  it('__complete: "files " gives its subcommands only', async () => {
    signIn();
    expect((await complete(['files', ''])).sort()).toEqual(['delete', 'history', 'save', 'show', 'view']);
    expect(await complete(['files', 'sh'])).toEqual(['show']);
    expect(await complete(['project', ''])).toEqual(expect.arrayContaining(['new', 'support']));
    expect((await complete(['agent', 'faq', ''])).sort()).toEqual(expect.arrayContaining(['chat', 'run', 'show', 'delete', 'steps', 'edit', 'deploy', 'publish', 'test']));
  });

  it('__complete: "agent " gives the agents for the agent <name> <verb> shape', async () => {
    const renamed: CommandInfo[] = [
      { name: 'agents', usage: 'aka agents [--json]', does: '', operation: 'local', examples: [] },
      { name: 'agent run', usage: 'aka agent <name> run "message" [--yes]', does: '', operation: 'local', examples: [] },
      { name: 'agent show', usage: 'aka agent <name> show [--json]', does: '', operation: 'local', examples: [] },
      { name: 'project new', usage: 'aka project new <name> [--example]', does: '', operation: 'local', examples: [] },
      { name: 'project', usage: 'aka project <name> [--json]', does: '', operation: 'local', examples: [] },
    ];
    expect(await completeWords(['agent', ''], stubLookup, renamed)).toEqual(['faq', 'helper']);
    expect((await completeWords(['agent', 'faq', ''], stubLookup, renamed)).sort()).toEqual(['run', 'show']);
    expect(await completeWords(['agent', 'faq', 'run', 'hi', '--'], stubLookup, renamed)).toContain('--yes');
    expect(await completeWords(['project', ''], stubLookup, renamed)).toEqual(['new', 'support']);
    expect(await completeWords(['project', 'new', ''], stubLookup, renamed)).toEqual([]);
    expect(await completeWords([''], stubLookup, renamed)).toEqual(['agents', 'agent', 'project']);
  });

  it('__complete is quiet signed out or offline: the words only, nothing on stderr', async () => {
    const c = await complete(['']);
    expect(c).toContain('help');
    expect(c).not.toContain('faq');
    expect(fetched).toEqual([]);
    signIn();
    const offline = (async () => { throw new Error('ECONNREFUSED'); }) as typeof fetch;
    const o = await complete([''], offline);
    expect(o).toContain('files');
    expect(o).not.toContain('faq');
    // a flag the CLI does not know does not make it fail
    expect(await complete(['files', '--nope', ''], offline)).toEqual(expect.arrayContaining(['show']));
  });
});
