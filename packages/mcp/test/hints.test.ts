// Every tool's annotations, stated in full and from its entry; the card resource's domain and CSP; the guidance in the
// descriptions of the tools it is about, for AI apps that never read the server instructions.
import { describe, expect, it } from 'vitest';
import { mcpServerInstructions, words } from '@agentkubeapp/spec';
import { CARD_DOMAIN, CARD_URI, DESCRIPTION_MAX, TOOLS, annotationsOf, createDoor, descriptionOf, guidanceOf, isGated } from '../src/index.js';

const BASE = 'http://site.test/console';
const ME = { user: { email: 'ana@acme.test', org: 'acme' }, can: { labels: ['Owner'] }, access: { labels: ['Owner'] } };
/** A stub of the site: GET /api/auth/me answers; nothing else is there. */
const siteFetch = async (input: RequestInfo | URL): Promise<Response> => String(input) === `${BASE}/api/auth/me`
  ? new Response(JSON.stringify(ME), { status: 200, headers: { 'content-type': 'application/json' } })
  : new Response(JSON.stringify({ error: 'not found' }), { status: 404, headers: { 'content-type': 'application/json' } });
const rpc = (method: string, params: Record<string, unknown> = {}) => new Request('https://agentkube.app/mcp', {
  method: 'POST',
  headers: { authorization: 'Bearer t', 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
});
async function call(method: string, params: Record<string, unknown> = {}) {
  const door = createDoor({ publicUrl: 'https://agentkube.app', base: BASE, secret: 's', fetch: siteFetch as typeof fetch });
  const res = await door.fetch(rpc(method, params));
  return (await res.json()) as { result: Record<string, any> };
}

/** The tools that reach systems outside AgentKube.app: an agent or its tools, a gateway, a website, a model provider,
 *  GitHub, the directory, a customer, an email, the Gallery, or approved actions run. */
const OPEN_WORLD = [
  'test_tool', 'run_agent', 'rerun_test', 'run_agent_tool', 'check_approvals',
  'add_knowledge_source', 'refresh_knowledge_source', 'refresh_all_knowledge', 'import_official_tool', 'browse_skills', 'reconnect_mcp', 'test_model',
  'reply_inbox_item', 'hand_back_inbox_item', 'approve_inbox_item', 'request_changes',
  'gateway_status', 'gateway_secrets', 'gateway_packages', 'gateway_sbom', 'remove_gateway_package', 'remove_agent_packages', 'gateway_sandbox',
  'set_gateway_sandbox', 'gateway_tags', 'set_gateway_tags', 'list_gateway_deploys', 'show_gateway_deploy',
  'sso_test', 'search_sso_groups', 'publish_agent', 'connect_project_github', 'disconnect_project', 'invite_member',
].sort();

describe('tool annotations', () => {
  it('every tool states readOnlyHint, destructiveHint and openWorldHint as booleans; a read-only tool is never destructive', () => {
    for (const t of TOOLS) {
      const a = annotationsOf(t);
      for (const k of ['readOnlyHint', 'destructiveHint', 'openWorldHint'] as const) expect(typeof a[k], `${t.name} ${k}`).toBe('boolean');
      if (a.readOnlyHint) expect(a.destructiveHint, `${t.name} is read only`).toBe(false);
    }
  });
  it('open-world: exactly the tools that reach outside AgentKube.app, from the entry', () => {
    expect(TOOLS.filter((t) => annotationsOf(t).openWorldHint).map((t) => t.name).sort()).toEqual(OPEN_WORLD);
    expect(TOOLS.filter((t) => t.world).map((t) => t.name).sort()).toEqual(OPEN_WORLD);
  });
  it('read only only where nothing changes: starting an agent chat and picking up approvals are not', () => {
    expect(annotationsOf(TOOLS.find((t) => t.name === 'start_agent_chat')!)).toEqual({ readOnlyHint: false, destructiveHint: false, openWorldHint: false });
    expect(annotationsOf(TOOLS.find((t) => t.name === 'check_approvals')!)).toEqual({ readOnlyHint: false, destructiveHint: false, openWorldHint: true });
    expect(annotationsOf(TOOLS.find((t) => t.name === 'whoami')!)).toEqual({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
  });
  it('tools/list carries each tool\'s annotations, all three stated', async () => {
    const { result } = await call('tools/list');
    expect(result.tools).toHaveLength(TOOLS.length);
    for (const listed of result.tools as Array<{ name: string; annotations: Record<string, unknown> }>) {
      const t = TOOLS.find((x) => x.name === listed.name)!;
      expect(listed.annotations, listed.name).toMatchObject(annotationsOf(t));
      for (const k of ['readOnlyHint', 'destructiveHint', 'openWorldHint']) expect(typeof listed.annotations[k], `${listed.name} ${k}`).toBe('boolean');
    }
  });
});

describe('the card resource', () => {
  it('names its domain and a CSP that allows nothing to be loaded (the card loads nothing), on the listing and the read', async () => {
    const want = { prefersBorder: false, domain: 'https://agentkube.app', csp: { connectDomains: [], resourceDomains: [] } };
    expect(CARD_DOMAIN).toBe('https://agentkube.app');
    const listed = (await call('resources/list')).result.resources.find((r: { uri: string }) => r.uri === CARD_URI);
    expect(listed._meta.ui).toEqual(want);
    const read = (await call('resources/read', { uri: CARD_URI })).result.contents[0];
    expect(read._meta.ui).toEqual(want);
    expect(read._meta.ui.csp.frameDomains).toBeUndefined();
    // what the CSP allows is all the card needs: no address is loaded from its HTML
    expect(read.text).not.toMatch(/<(img|link|iframe)[^>]+(src|href)="https?:/i);
    expect(read.text).not.toMatch(/fetch\(|XMLHttpRequest|<script[^>]+src=/);
  });
});

describe('guidance in the descriptions', () => {
  const desc = (name: string) => descriptionOf(TOOLS.find((t) => t.name === name)!);
  it('the builder tools say to build in this chat and what comes next; no other builder to choose, in the text or the inputs', () => {
    for (const n of ['new_agent', 'edit_agent', 'builder_message']) {
      expect(desc(n)).toContain(words('account.aiAppTip.builder', 'sdk'));
      expect(desc(n)).toMatch(/Build in this chat: the answer gives the build guide.*builder_message.*next says Ready.*show_build_proposal.*apply_build_proposal/);
      expect(desc(n)).not.toMatch(/agentkube"|by default|on request/);
      expect(Object.keys(TOOLS.find((t) => t.name === n)!.input)).not.toContain('builder');
    }
  });
  it('the save tools are for small edits; an agent is created or changed by building it in this chat', () => {
    for (const n of ['save_agent_file', 'save_skill', 'save_tool']) expect(desc(n)).toContain('For small edits to existing files only. To create an agent or change what it does, build it in this chat: new_agent or edit_agent.');
  });
  it('chat with, run, ask or use: start_agent_chat (play the agent, save each turn); what spends the organization\'s credits says so and is only for when asked', () => {
    expect(desc('start_agent_chat')).toMatch(/^Chat with, run, ask or use an agent: the real conversation, saved on AgentKube\.app\./);
    for (const n of ['run_agent', 'rerun_test', 'test_model']) expect(desc(n), n).toMatch(/model credits\. Only when the person asks/);
    for (const n of ['run_agent', 'rerun_test']) expect(desc(n), n).toContain('start_agent_chat');
    // no other tool brings up credits
    expect(TOOLS.filter((t) => /credits/.test(descriptionOf(t))).map((t) => t.name).sort()).toEqual(['rerun_test', 'run_agent', 'test_model']);
    expect(desc('start_agent_chat')).toContain('Play the agent in this chat with its setup, do its work only with run_agent_tool (never on the person\'s computer), and call save_chat_turn after each message and each answer.');
  });
  it('every gated tool says risky actions wait in the Inbox and check_approvals picks them up; others do not', () => {
    const gated = TOOLS.filter(isGated).map((t) => t.name).sort();
    expect(gated).toEqual(['add_group_member', 'add_project_member', 'connect_project_github', 'create_group', 'delete_agent', 'delete_conversation',
      'delete_group', 'delete_unsaved_conversation_files', 'disconnect_project', 'invite_member', 'publish_agent', 'remove_group_member', 'remove_member',
      'remove_project_member', 'reset_conversation', 'set_group_roles', 'set_member_roles', 'set_project']);
    const tip = words('account.aiAppTip.approval', 'sdk');
    for (const t of TOOLS) expect(descriptionOf(t).includes(tip), t.name).toBe(gated.includes(t.name));
  });
  it('every description fits 1024 characters and keeps its guidance whole', () => {
    for (const t of TOOLS) {
      const d = descriptionOf(t);
      expect(d.length, t.name).toBeLessThanOrEqual(DESCRIPTION_MAX);
      for (const g of guidanceOf(t)) expect(d, t.name).toContain(g);
    }
  });
});

describe('the server instructions', () => {
  it('the first 512 characters stand alone: every key point, in whole lines', () => {
    const s = mcpServerInstructions();
    const head = s.slice(0, 512);
    const whole = head.slice(0, head.lastIndexOf('\n'));
    for (const k of ['AgentKube.app', 'builder', 'new_agent', 'edit_agent', 'builder_message', 'show_build_proposal', 'apply_build_proposal', "Never build on the person's computer",
      'Chat with, run, ask or use an agent: start_agent_chat', 'asks to try or demo', 'save_agent_file, save_skill and save_tool: small edits', 'approval in the Inbox', 'check_approvals']) expect(whole, k).toContain(k);
  });
});
