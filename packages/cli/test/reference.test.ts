// docs/reference/cli.md is generated from the command list; it must match it, so the docs never drift from the CLI.
// After changing a command: AKA_WRITE_REFERENCE=1 npx vitest run test/reference.test.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { COMMANDS } from '../src/commands.js';
import { cliReference } from '../src/reference.js';

const FILE = fileURLToPath(new URL('../../../docs/reference/cli.md', import.meta.url));

describe('docs/reference/cli.md', () => {
  it('is the command list, as generated', () => {
    const want = cliReference();
    if (process.env.AKA_WRITE_REFERENCE) writeFileSync(FILE, want);
    expect(readFileSync(FILE, 'utf8')).toBe(want);
  });

  it('documents every command with its usage and examples', () => {
    const doc = cliReference();
    for (const c of COMMANDS.filter((x) => x.name !== 'help')) {
      expect(doc, c.name).toContain(c.usage.split(' | ')[0]);
      for (const e of c.examples) expect(doc, `${c.name}: ${e}`).toContain(e);
    }
  });
});
