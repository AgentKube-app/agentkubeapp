// Parity: every tool runs a command of the one aka registry, and every registry command not yet a tool is listed.
import { describe, expect, it } from 'vitest';
import { COMMANDS } from 'agentkubeapp/dist/commands.js';
import { SCOPES, TOOLS, annotationsOf } from '../src/index.js';

describe('tools ↔ the aka registry', () => {
  it('every tool names a registry command that exists and is available', () => {
    for (const t of TOOLS) {
      const c = COMMANDS.find((x) => x.name === t.command);
      expect(c, `${t.name} → "${t.command}"`).toBeDefined();
      expect(c!.operation, `${t.name}: "${t.command}" is not available yet`).not.toBeNull();
    }
  });
  it('tool names are unique, scopes known, hints set; a command that asks y/N is destructive', () => {
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length);
    for (const t of TOOLS) {
      expect(SCOPES).toContain(t.scope);
      expect(typeof annotationsOf(t).openWorldHint, t.name).toBe('boolean');
      if (t.yes) expect(t.hint, `${t.name} runs with --yes`).toBe('destructive');
    }
  });
  it('lists the registry commands no tool covers yet', () => {
    const covered = new Set(TOOLS.map((t) => t.command));
    const open = COMMANDS.filter((c) => !covered.has(c.name));
    console.log(`MCP parity: ${covered.size} of ${COMMANDS.length} registry commands are tools; not yet covered (${open.length}):\n${open.map((c) => `  ${c.name}  (${c.usage})`).join('\n')}`);
    expect(covered.size + open.length).toBe(COMMANDS.length);
  });
});
