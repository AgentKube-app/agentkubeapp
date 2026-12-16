// The MCP door's path into the CLI: --files-inline is never accepted from a typed line, and `aka project <name> set|team|
// repo|connect|disconnect` run in runAreaCommand (so the door runs them in-process, as main() does).
import { describe, expect, it } from 'vitest';
import { parseArgs } from '../src/cli.js';
import { runAreaCommand } from '../src/commands/index.js';
import { UsageError, type Ctx } from '../src/commands/context.js';
import { makeUi } from '../src/ui/index.js';

const ctxOf = (words: string[]): Ctx => ({
  words, flags: {}, ui: makeUi({ tty: false, env: {}, plain: true, columns: 120 }),
  io: { out: () => undefined, err: () => undefined, ask: async () => null, open: () => undefined, onInterrupt: () => () => undefined, env: {} },
  cfg: {}, base: 'http://site.test/console', dir: '/nonexistent', sdk: () => { throw new Error('no call expected'); },
  needSignIn: () => undefined, usage: (m) => new UsageError(m),
});

describe('door-only options', () => {
  it('--files-inline typed by a person is refused (unknown option)', () => {
    expect(() => parseArgs(['agent', 'support', 'deploy', 'local', '--files-inline'])).toThrow('unknown option --files-inline');
    expect(() => parseArgs(['deploy', 'all', 'local', '--files-inline=true'])).toThrow('unknown option --files-inline');
  });
});

describe('project sub-commands run in runAreaCommand', () => {
  it('project <name> set with nothing named: its own usage, before any call', async () => {
    await expect(runAreaCommand(ctxOf(['project', 'support', 'set']))).rejects.toThrow(/project <name> set/);
  });
  it('project <name> team reaches the team command (it signs in first); disconnect with an extra word: its usage', async () => {
    await expect(runAreaCommand(ctxOf(['project', 'support', 'team', 'add', 'ana@acme.test']))).rejects.toThrow('no call expected');
    await expect(runAreaCommand(ctxOf(['project', 'support', 'disconnect', 'gitlab']))).rejects.toThrow(/disconnect/);
  });
  it('project <name> alone and its requirements stay with main()', async () => {
    expect(await runAreaCommand(ctxOf(['project', 'support']))).toBeUndefined();
    expect(await runAreaCommand(ctxOf(['project', 'support', 'requirements']))).toBeUndefined();
  });
});
