// Harness v2 fixes r5a (F-A 6): save_files is built in for every agent, like read_page for an agent with web: sites.
import { describe, expect, it } from 'vitest';
import { parseAgent } from '../src/index.js';

const file = (tools: string, row: string) => `---
name: keeper
description: Makes and keeps files
${tools}
---

# Step 1: Keep
Store the final files.
- ${row}
- else -> resolve
`;

describe('built-in tools in diagnostics', () => {
  it('save_files needs no tools entry', () => {
    const d = parseAgent(file('tools: [render]', 'do save_files(names=?)')).diagnostics;
    expect(d.filter((x) => /save_files/.test(x.message))).toEqual([]);
  });
  it('an unknown tool still warns when tools are listed', () => {
    const d = parseAgent(file('tools: [render]', 'do publish(x=1)')).diagnostics;
    expect(d.some((x) => x.level === 'warning' && /"publish"/.test(x.message))).toBe(true);
  });
});
