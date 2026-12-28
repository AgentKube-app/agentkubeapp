// 2-3b: P8 (code files can be attached; anything else is refused at /attach, before sending) and P11 (a failed tool is
// never ✓; a traceback is cut to its exception).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readUpload } from '../src/chat/files.js';
import { actionError, errorLine, printer } from '../src/cli.js';
import { makeUi } from '../src/ui/index.js';

describe('P8: /attach', () => {
  it('takes code and text files (.py, .cs, .bicep, .tf, .sql, .yaml), a zip, and refuses others before anything is sent', () => {
    const d = mkdtempSync(path.join(tmpdir(), 'aka-att-'));
    try {
      for (const n of ['review.py', 'Program.cs', 'main.bicep', 'main.tf', 'q.sql', 'ci.yaml', 'pack.zip']) {
        writeFileSync(path.join(d, n), 'x');
        expect(readUpload(n, d)).toMatchObject({ name: n, size: 1 });
      }
      expect(readUpload('ci.yaml', d).type).toBe('application/yaml');
      expect(readUpload('pack.zip', d).type).toBe('application/zip');
      writeFileSync(path.join(d, 'tool.exe'), 'MZ');
      expect(() => readUpload('tool.exe', d)).toThrow(/tool\.exe can't be shared: only images/);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
});

describe('P11: a failed tool', () => {
  it('an error, or a result saying ok: false, is a failure; a traceback shows its exception', () => {
    const tb = 'Traceback (most recent call last):\n  File "/t/build.py", line 3, in <module>\n    json.loads(s)\njson.decoder.JSONDecodeError: Invalid \\escape: line 1 column 30';
    expect(errorLine(tb)).toBe('json.decoder.JSONDecodeError: Invalid \\escape: line 1 column 30');
    expect(errorLine('Installed 116 packages (checked)\nvite: not found')).toBe('vite: not found');
    expect(actionError({ error: tb })).toMatch(/^json\.decoder\.JSONDecodeError/);
    expect(actionError({ result: { ok: false, error: 'npm run build exited 1' } })).toBe('npm run build exited 1');
    expect(actionError({ result: '{"ok": false}' })).toBe('');
    expect(actionError({ result: { ok: true } })).toBeNull();
    expect(actionError({ result: 'done' })).toBeNull();
  });
  it('the chat line says failed, not ✓', () => {
    let out = '';
    const p = printer(makeUi({ tty: false, env: {} }), { out: (t: string) => { out += t; }, err: () => undefined, ask: async () => null, open: () => undefined, onInterrupt: () => () => undefined, env: {} }, { tools: true });
    p({ type: 'action', skill: 'react-app-build', result: { ok: false, error: 'vite build failed' } });
    p({ type: 'action', skill: 'snapshot', result: { ok: true } });
    p.end();
    expect(out).toContain('react-app-build ✗ failed vite build failed');
    expect(out).toContain('snapshot ✓');
  });
});
