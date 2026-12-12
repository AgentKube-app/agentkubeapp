// One object per run with everything a command needs to draw: the colours, plain mode and the terminal width.
import { backgroundOf, colorLevel, isPlain, paint, type Paint } from './color.js';
import { SYM } from './box.js';

export interface Ui extends Paint {
  /** No colour, no header, no spinner. */
  plain: boolean;
  columns: number;
  /** `✓ text`, the tick green. */
  ok: (text: string) => string;
  /** `✗ text`, the cross red. */
  fail: (text: string) => string;
  /** `┃ text` in amber: something that needs the person. */
  needs: (text: string) => string;
}

export function makeUi(o: { tty: boolean; env: NodeJS.ProcessEnv; plain?: boolean; columns?: number }): Ui {
  const p = paint(colorLevel(o), backgroundOf(o.env));
  return {
    ...p,
    plain: isPlain(o),
    columns: o.columns && o.columns > 0 ? o.columns : 80,
    ok: (t) => `${p.green(SYM.ok)} ${t}`,
    fail: (t) => `${p.red(SYM.fail)} ${t}`,
    needs: (t) => p.amber(`${SYM.needs} ${t}`),
  };
}

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
/** A spinner on the current line until `stop()` (which clears it); nothing in plain mode. `label` is read at every frame,
 *  so the line can say what is happening ("app-maker is reviewing · 4s", "app-preview-write ×3 · 2s"). */
export function spinner(ui: Ui, write: (s: string) => void, everyMs = 80, label: () => string = () => SYM.working): { stop: () => void; draw: () => void } {
  if (ui.plain) return { stop: () => undefined, draw: () => undefined };
  let i = 0; let on = true;
  const draw = () => write(`\r\x1b[K${ui.grey(`${FRAMES[i++ % FRAMES.length]} ${label()}`)}`);
  draw();
  const t = setInterval(draw, everyMs);
  t.unref?.();
  return { stop: () => { if (!on) return; on = false; clearInterval(t); write('\r\x1b[K'); }, draw: () => { if (on) draw(); } };
}
