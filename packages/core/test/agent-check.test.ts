// checkAgent: what an agent's steps use but does not exist, from the GET routes the console reads; nothing written.
import { describe, expect, it } from 'vitest';
import { Client, checkAgent } from '../src/index.js';

function server(routes: Record<string, unknown>) {
  const calls: string[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    calls.push(`${init.method ?? 'GET'} ${u.pathname}`);
    const r = routes[`${init.method ?? 'GET'} ${u.pathname}`];
    return new Response(JSON.stringify(r ?? { error: 'not found' }), { status: r === undefined ? 404 : 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof globalThis.fetch;
  return { calls, fetch };
}

const RAW = `---
name: support
description: Helps
skills: [explain-charge, tone]
tools: [lookup_order, read_page]
knowledge: [faq]
---

# Step 1: Ask
Ask for the order.
- knowledge: faq, returns
- if like "refund" -> do refund_order(id=?), step 2
- else -> resolve

# Step 2: Rates
Read the rates.
- do workday.get_rates
- do crm.find_contact
- else -> resolve
`;

describe('checkAgent', () => {
  it('lists the skills, tools, knowledge and MCP servers the steps use that do not exist (read only)', async () => {
    const s = server({
      'GET /api/agents/support': { raw: RAW },
      'GET /api/skills': { skills: [{ name: 'tone' }] },
      'GET /api/tools': { tools: [{ name: 'lookup_order' }] },
      'GET /api/actions': { servers: [{ name: 'workday', status: 'error', tools: [] }, { name: 'crm', status: 'ok', tools: [{ name: 'find_contact' }] }] },
      'GET /api/knowledge': { sources: [{ id: 'faq' }] },
    });
    const r = await checkAgent(new Client({ base: 'http://localhost:1', fetch: s.fetch }), 'support');
    expect(r).toEqual({ agent: 'support', ok: false, missing: { skills: ['explain-charge'], tools: ['refund_order'], knowledge: ['returns'], mcp: ['workday'] } });
    expect(s.calls.every((c) => c.startsWith('GET '))).toBe(true);
  });
  it('ok when everything exists (the engine\'s own tools need no tool file)', async () => {
    const s = server({
      'GET /api/agents/support': { raw: '---\nname: support\ndescription: Helps\ntools: [save_files]\n---\n\n# Step 1: Ask\nAsk.\n- else -> resolve\n' },
      'GET /api/skills': { skills: [] }, 'GET /api/tools': { tools: [] }, 'GET /api/actions': { servers: [] }, 'GET /api/knowledge': { sources: [] },
    });
    expect(await checkAgent(new Client({ base: 'http://localhost:1', fetch: s.fetch }), 'support')).toEqual({ agent: 'support', ok: true, missing: { skills: [], tools: [], knowledge: [], mcp: [] } });
  });
  it('actions of connected MCP servers are there: by name, as server.tool, in capitals, and with a dot in the tool\'s own name', async () => {
    const s = server({
      'GET /api/agents/support': { raw: '---\nname: support\ndescription: Helps\ntools: [SEARCH_TOOLS, composio.SEARCH_TOOLS, files.read]\n---\n\n# Step 1: Ask\nAsk.\n- do SEARCH_TOOLS(q=?)\n- else -> resolve\n' },
      'GET /api/skills': { skills: [] }, 'GET /api/tools': { tools: [] }, 'GET /api/knowledge': { sources: [] },
      'GET /api/actions': { servers: [{ name: 'composio', status: 'ok', tools: [{ name: 'SEARCH_TOOLS' }, { name: 'files.read' }] }] },
    });
    expect(await checkAgent(new Client({ base: 'http://localhost:1', fetch: s.fetch }), 'support')).toMatchObject({ ok: true });
  });
});
