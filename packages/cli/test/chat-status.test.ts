// while the agent works the chat shows one moving line ("app-maker is reviewing · 0s"), and repeated runs of one
// tool are one line that counts up ("◆ app-preview-write ✓ ×3") instead of a line per run.
import { describe, expect, it } from 'vitest';
import { printer, type Io } from '../src/cli.js';
import { makeUi, stripAnsi } from '../src/ui/index.js';

/** The screen as a terminal shows it: on each line only what follows the last carriage return, cleared lines dropped. */
function screen(raw: string): string[] {
  return stripAnsi(raw).split('\n').map((l) => l.slice(l.lastIndexOf('\r') + 1)).filter((l) => l.trim() !== '');
}

function setup() {
  let out = '';
  const io = { out: (t: string) => { out += t; }, err: (t: string) => { out += t; }, env: {}, tty: true, columns: 100 } as unknown as Io;
  const p = printer(makeUi({ tty: true, env: {} }), io, { prefix: 'app-maker', tools: true });
  return { p, raw: () => out };
}

describe('the chat while the agent works', () => {
  it('says the agent is reviewing until the reply starts, then the reply alone', () => {
    const { p, raw } = setup();
    expect(stripAnsi(raw())).toContain('app-maker is reviewing · 0s');
    p({ type: 'text', delta: 'Here is your calendar.' });
    p({ type: 'done' });
    expect(screen(raw())).toEqual(['app-maker › Here is your calendar.']);
  });

  it('the same tool again counts on its one line; a different tool gets its own; text in between stays', () => {
    const { p, raw } = setup();
    for (let i = 0; i < 3; i++) { p({ type: 'action_start', skill: 'app-preview-write', args: {} }); p({ type: 'action', skill: 'app-preview-write', result: { ok: true } }); }
    expect(stripAnsi(raw())).toContain('◆ app-preview-write ✓ ×3 · app-maker is reviewing');
    p({ type: 'action_start', skill: 'app-preview-run', args: {} });
    expect(stripAnsi(raw())).toContain('◆ app-preview-run · ');
    p({ type: 'action', skill: 'app-preview-run', result: { ok: true } });
    p({ type: 'text', delta: 'Done: http://localhost:5173' });
    p({ type: 'done' });
    expect(screen(raw())).toEqual(['  ◆ app-preview-write ✓ ×3', '  ◆ app-preview-run ✓', 'app-maker › Done: http://localhost:5173']);
  });

  it('a failed run shows on the same line with its error', () => {
    const { p, raw } = setup();
    p({ type: 'action', skill: 'app-preview-write', result: { ok: true } });
    p({ type: 'action', skill: 'app-preview-write', error: 'disk full' });
    p.end();
    expect(screen(raw())).toEqual(['  ◆ app-preview-write ✓ ×1 ✗ ×1 disk full']);
  });
});
