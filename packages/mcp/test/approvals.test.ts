// The door's approval gate (spec approval-rules.ts, channel ai-app): every rule names a command of the aka registry, and a
// tool whose command needs approval from AI apps never runs (nothing is sent); other tools are unchanged.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { APPROVAL_RULES } from '@agentkubeapp/spec';
import { command } from 'agentkubeapp/dist/commands.js';
import { approvalHold, runTool, tool, TOOLS } from '../src/index.js';

const BASE = 'http://site.test/console';
function recorder() {
  const calls: string[] = [];
  const fetch = (async (input: RequestInfo | URL) => { calls.push(String(input)); return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }); }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const deleteAgent = tool<{ name: string }>({ name: 'delete_agent', command: 'delete', scope: 'agents:write', hint: 'destructive', yes: true, project: true,
  input: { name: z.string() }, names: { name: 'agent' }, line: (i) => ({ words: ['agent', i.name, 'delete'] }) });
const setProject = tool<{ project: string; approval?: string; name?: string }>({ name: 'set_project', command: 'project set', scope: 'agents:write', hint: 'destructive',
  input: { project: z.string(), approval: z.string().optional(), name: z.string().optional() }, line: (i) => ({ words: ['project', i.project, 'set'], flags: { approval: i.approval, name: i.name } }) });

describe('approval rules and the door', () => {
  it('every rule names a command of the aka registry', () => {
    for (const r of APPROVAL_RULES) expect(command(r.command), r.command).toBeDefined();
  });

  it('an approval-required command never runs directly: nothing is sent, nothing is asked, the result says so', async () => {
    const site = recorder();
    let asked = 0;
    const run = await runTool(deleteAgent, { name: 'short-video-maker', project: 'support' }, 'tok', { base: BASE, secret: 's', fetch: site.fetch }, async () => { asked++; return 'accept'; });
    expect(site.calls).toEqual([]);
    expect(asked).toBe(0);
    expect(run.result.isError).toBe(true);
    expect(run.result.content).toEqual([{ type: 'text', text: 'Needs approval in the Inbox on AgentKube.app: not available yet (delete agent short-video-maker).' }]);
  });

  it('a when-rule holds only its lines (project set --approval off)', () => {
    expect(approvalHold(setProject, { project: 'support', approval: 'off' })).toBe('Needs approval in the Inbox on AgentKube.app: not available yet (turn approval off for the support project).');
    expect(approvalHold(setProject, { project: 'support', approval: 'on' })).toBeUndefined();
    expect(approvalHold(setProject, { project: 'support', name: 'Help desk' })).toBeUndefined();
  });

  it('every tool whose command asks y/N (its usage has --yes) and that is not run with --yes is read-only or in the rules', () => {
    const open: string[] = [];
    for (const t of TOOLS) {
      if (t.yes || t.core || t.hint === 'read') continue;
      const c = command(t.command);
      if (!c || !/\[--yes\]/.test(c.usage)) continue;
      if (!APPROVAL_RULES.some((r) => r.command === t.command && r.channels['ai-app'])) open.push(`${t.name} (${t.command})`);
    }
    expect(open).toEqual([]);
  });

  it('commands not in the rules are unchanged', () => {
    for (const t of TOOLS) {
      if (APPROVAL_RULES.some((r) => r.command === t.command)) continue;
      expect(approvalHold(t, {}), t.name).toBeUndefined();
    }
  });
});
