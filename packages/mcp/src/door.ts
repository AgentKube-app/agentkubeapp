// The MCP door: streamable HTTP at /mcp (stateless, JSON answers) and the OAuth protected-resource metadata (RFC 9728).
// Sign-in is the site's: the door only checks that a Bearer token is sent and that the site accepts it (the route
// `aka whoami` calls), then runs each tool as that caller (adapter.ts). Without a live token: 401 with
// WWW-Authenticate naming the metadata, so the AI app starts its OAuth sign-in. A scope the connection lacks: 403 when
// signing in again can give it; a scope the organization keeps off for AI apps: the tool's error, saying who turns it on.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ZodRawShapeCompat } from '@modelcontextprotocol/sdk/server/zod-compat.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { ErrorCode, GetPromptRequestSchema, ListPromptsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod/v3';
import { ApiError, whoAmI, words } from '@agentkubeapp/core';
import { SIGNIN_UNAVAILABLE, aiAppScopeRefusal, mcpServerInstructions, wayOpen } from '@agentkubeapp/spec';
import { DOOR_VERSION, agentNameProblems, callerSdk, descriptionOf, runTool, titleOf, type DoorCalls, type Refusal, type ToolRun } from './adapter.js';
import { CARD_HTML, CARD_MIME, CARD_URI, cardDataOf, cardResourceMeta, toolCardMeta, withCard } from './card.js';
import { CARD_APPROVE_APPS, heldCardOf } from './held.js';
import { teamCardOf } from './team.js';
import { SCOPES, annotationsOf, type ToolEntry } from './tool.js';
import { TOOLS } from './tools/index.js';

export interface DoorOptions extends DoorCalls {
  /** The public address the AI app uses, without /mcp: https://agentkube.app (the akv5 stack: http://localhost:15620). */
  publicUrl: string;
  tools?: ToolEntry[];
  /** How long the site may take to check a token (ms) before the request is answered 503. */
  checkTimeoutMs?: number;
  /** When a tool that may take long (`slow`) is answered "still running", counted from the request (ms): before an AI app
   *  stops waiting (60 s in Claude Code and Codex). */
  answerWithinMs?: number;
  /** The apps whose card may approve a held package (held.ts CARD_APPROVE_APPS). */
  cardApproveApps?: readonly string[];
}

/** The paths the metadata is served at: the contract's, RFC 9728's for the /mcp resource, and the bare one. */
/** The product's website, as the server's websiteUrl. */
export const WEBSITE_URL = 'https://agentkube.app';
/** Where the site serves the AgentKube.app logo (an SVG) for AI apps: the server's icon is `<publicUrl>/mcp/logo.svg`. */
export const LOGO_PATH = '/mcp/logo.svg';

export const METADATA_PATHS =['/mcp/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource'];

/** The prompts: one per agent the person can see, so the person picks the agent to chat with (start_agent_chat). */
export const CHAT_PROMPT_PREFIX = 'chat-';
/** The agents the caller can see (GET /api/agents, read now: the door keeps nothing); none when the site refuses. */
async function chatAgents(o: DoorCalls, token: string): Promise<Array<{ name: string; title: string }>> {
  try {
    const list = await callerSdk(o, token).agents();
    return (Array.isArray(list) ? list : []).flatMap((a) => {
      const name = typeof a?.name === 'string' ? a.name.trim() : '';
      if (!name || agentNameProblems(name).length) return [];
      const title = typeof a.title === 'string' && a.title.trim() ? a.title.trim() : name;
      return [{ name, title }];
    });
  } catch {
    return [];
  }
}
export const chatPromptOf = (a: { name: string; title: string }) => ({
  name: `${CHAT_PROMPT_PREFIX}${a.name}`,
  title: `Chat with ${a.title}`,
  description: `Chat with the ${a.name} agent here. AgentKube.app gives its setup, written by your organization, runs its tools and keeps the conversation.`,
});
/** What picking the prompt puts in the chat, as the person's own message. */
export const chatPromptText = (name: string) => `Chat with the AgentKube.app agent "${name}": call start_agent_chat with name "${name}", then play the agent using the setup it returns. If a chat with it is already open, continue that one. Stay in it for what comes next.`;

const NO_STORE = { 'cache-control': 'no-store' };
const jsonAnswer = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...NO_STORE, ...headers } });

/** A call's result, or, when it is not there after `ms`, that it is still running. The call itself goes on: its request to
 *  the site stays open, so the site finishes it and keeps its result. */
async function inTime(call: Promise<ToolRun>, running: string, ms: number): Promise<ToolRun> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<ToolRun>((r) => { timer = setTimeout(() => r({ result: { content: [{ type: 'text', text: running }], structuredContent: { running: true } } }), Math.max(0, ms)); });
  call.catch(() => undefined);
  try { return await Promise.race([call, late]); } finally { clearTimeout(timer); }
}

/** The path without the slashes at its end: `path.replace(/\/+$/, '')`, read from its end only (as spec's own cutEnd). Anyone
 *  can send a long path of slashes, before any sign-in. */
function withoutEndSlashes(path: string): string {
  let n = path.length;
  while (n > 0 && path[n - 1] === '/') n--;
  return path.slice(0, n);
}

export function createDoor(o: DoorOptions): { fetch: (req: Request) => Promise<Response> } {
  const base = o.publicUrl.replace(/\/+$/, '');
  const tools = o.tools ?? TOOLS;
  const checkTimeoutMs = o.checkTimeoutMs ?? 20_000;
  const metadataUrl = `${base}${METADATA_PATHS[0]}`;
  // the logo AI apps show next to the server: the site's mark (the favicon), served by the site next to /mcp/install
  const icons = [{ src: `${base}${LOGO_PATH}`, mimeType: 'image/svg+xml', sizes: ['any'] }];
  const metadata = { resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: [...SCOPES], bearer_methods_supported: ['header'], resource_name: 'AgentKube.app' };

  const challenge = (error?: string) => `Bearer resource_metadata="${metadataUrl}", scope="${SCOPES.join(' ')}"${error ? `, error="${error}"` : ''}`;
  const unauthorized = (sent: boolean) => jsonAnswer(401, { error: sent ? 'invalid_token' : 'unauthorized', error_description: words('account.aiAppSignIn', 'sdk') }, { 'www-authenticate': challenge(sent ? 'invalid_token' : undefined) });
  const scopeHeader = (scope: string) => `Bearer error="insufficient_scope", scope="${scope}", resource_metadata="${metadataUrl}"`;
  const forbidden = (scope: string, text: string) => jsonAnswer(403, { error: 'insufficient_scope', error_description: text }, { 'www-authenticate': scopeHeader(scope) });

  // the site is asked on every request and its answer is never kept or shared, so a revoked connection (or AI apps turned
  // off) stops on the very next request, whichever service or instance it was revoked on
  const checkCalls: DoorCalls = { ...o, fetch: (input, init) => (o.fetch ?? fetch)(input, { ...init, signal: AbortSignal.timeout(checkTimeoutMs) }) };
  async function check(token: string): Promise<{ ok: boolean; scopes?: string[]; orgScopes?: string[]; app?: string; connection?: string; consoleOpen?: boolean } | 'down'> {
    try {
      const me = (await whoAmI(callerSdk(checkCalls, token).client)) as { oauth?: { scopes?: unknown; orgScopes?: unknown; app?: unknown; connection?: unknown; access?: unknown } };
      const scopes = Array.isArray(me.oauth?.scopes) ? me.oauth.scopes.map(String) : undefined;
      // what the organization lets AI apps ask for, when the site says: tells "off in your organization" from "not given"
      const orgScopes = Array.isArray(me.oauth?.orgScopes) ? me.oauth.orgScopes.map(String) : undefined;
      // the connection's app, as the Audit log's From names it (the tool card says so)
      const app = typeof me.oauth?.app === 'string' && me.oauth.app.trim() ? me.oauth.app.trim() : undefined;
      // the connection's id, when the site says: the AI-app actions parked through it are picked up by it
      const connection = typeof me.oauth?.connection === 'string' && me.oauth.connection.trim() ? me.oauth.connection.trim() : undefined;
      // the ways in staff opened (AI apps sign-up only): without the console, no message sends the person there
      const consoleOpen = wayOpen(Array.isArray(me.oauth?.access) ? me.oauth.access.map(String) : undefined, 'console');
      return { ok: true, consoleOpen, ...(scopes ? { scopes } : {}), ...(orgScopes ? { orgScopes } : {}), ...(app ? { app } : {}), ...(connection ? { connection } : {}) };
    } catch (e) {
      // 401, or 403 (an organization that now requires its single sign-on): the app signs in again
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) return { ok: false };
      return 'down'; // the site can't say: refused for now, never let in and never "signed out"
    }
  }

  function server(token: string, refusal: { value?: Refusal }, app?: string, connection?: string, consoleOpen?: boolean, scopeOff?: (t: ToolEntry) => string | undefined, since = Date.now()): McpServer {
    // how to work with AgentKube.app (the initialize result's instructions): spec's words, one source
    const s = new McpServer({ name: 'agentkubeapp', title: 'AgentKube.app', version: DOOR_VERSION, websiteUrl: WEBSITE_URL, icons }, { instructions: mcpServerInstructions() });
    // the one tool card AI apps that show MCP Apps draw after a tool runs (card.ts); others never read it
    const cardMeta = cardResourceMeta();
    s.registerResource('card', CARD_URI, { title: 'AgentKube.app tool card', mimeType: CARD_MIME, _meta: cardMeta },
      async () => ({ contents: [{ uri: CARD_URI, mimeType: CARD_MIME, text: CARD_HTML, _meta: cardMeta }] }));
    // one prompt per agent the person can see, listed from the site at request time (stateless)
    s.server.registerCapabilities({ prompts: { listChanged: false } });
    s.server.setRequestHandler(ListPromptsRequestSchema, async () => ({ prompts: (await chatAgents(o, token)).map(chatPromptOf) }));
    s.server.setRequestHandler(GetPromptRequestSchema, async (req) => {
      const name = req.params.name.startsWith(CHAT_PROMPT_PREFIX) ? req.params.name.slice(CHAT_PROMPT_PREFIX.length) : '';
      const agent = name ? (await chatAgents(o, token)).find((a) => a.name === name) : undefined;
      if (!agent) throw new McpError(ErrorCode.InvalidParams, `No prompt ${req.params.name}: no agent you can see by that name.`);
      const p = chatPromptOf(agent);
      return { description: p.description, messages: [{ role: 'user' as const, content: { type: 'text' as const, text: chatPromptText(agent.name) } }] };
    });
    for (const t of tools) {
      const title = titleOf(t);
      s.registerTool(t.name, {
        title,
        description: descriptionOf(t),
        inputSchema: { ...t.input, ...(t.project ? { project: z.string().optional() } : {}) } as ZodRawShapeCompat,
        annotations: { title, ...annotationsOf(t) },
        _meta: toolCardMeta(),
      }, async (args: Record<string, unknown>) => {
        // a scope the organization keeps off for AI apps: nothing runs; the tool's error says who turns it on and where
        const off = scopeOff?.(t);
        if (off) { const r = { content: [{ type: 'text' as const, text: off }], isError: true }; return withCard(r, cardDataOf(t, args, r, app)); }
        // every call on the connection first picks up what was approved in the Inbox (adapter.ts pickUpApprovals)
        const call = runTool(t, args, token, o, undefined, { ...(app ? { app } : {}), ...(connection ? { id: connection } : {}), ...(consoleOpen === false ? { consoleOpen } : {}), ...(app && (o.cardApproveApps ?? CARD_APPROVE_APPS).includes(app) ? { cards: true } : {}) });
        const run = t.slow ? await inTime(call, t.slow(args), (o.answerWithinMs ?? 50_000) - (Date.now() - since)) : await call;
        if (run.refusal) refusal.value = run.refusal;
        const hold = heldCardOf((run.result.structuredContent as { waiting?: Record<string, unknown> } | undefined)?.waiting, run.press, String(args.tool ?? ''));
        const team = t.team && !run.result.isError ? teamCardOf(run.result.structuredContent) : undefined;
        return withCard(run.result, { ...cardDataOf(t, args, run.result, app), ...(hold ? { hold } : {}), ...(team ? { team } : {}) });
      });
    }
    return s;
  }

  async function mcp(req: Request, url: URL): Promise<Response> {
    const since = Date.now();
    // a token in the address is refused, never read (it would end up in logs)
    if (url.searchParams.has('access_token') || url.searchParams.has('token')) return jsonAnswer(400, { error: 'invalid_request', error_description: words('account.aiAppNoToken', 'sdk') });
    const m = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.get('authorization') ?? '');
    if (!m) return unauthorized(false);
    const token = m[1];
    const who = await check(token);
    if (who === 'down') return jsonAnswer(503, { error: 'temporarily_unavailable', error_description: SIGNIN_UNAVAILABLE }, { 'retry-after': '5' });
    if (!who.ok) return unauthorized(true);
    // stateless: no stream to open (GET) and no session to end (DELETE)
    if (req.method !== 'POST') return jsonAnswer(405, { jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null }, { allow: 'POST' });
    let body: unknown;
    try { body = await req.json(); } catch { return jsonAnswer(400, { jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null }); }
    // a tool whose scope the connection was not given: refused before anything is called. Not given at sign-in: 403, so
    // the app signs in again; off for AI apps in the organization: the tool's error (signing in again cannot give it)
    const scopeOff = (t: ToolEntry): string | undefined => {
      if (!who.scopes || who.scopes.includes(t.scope)) return undefined;
      const why = aiAppScopeRefusal(t.scope, who.orgScopes, 'sdk', who.consoleOpen);
      return why.reason === 'org' ? why.text : undefined;
    };
    if (who.scopes) {
      for (const msg of Array.isArray(body) ? body : [body]) {
        const call = msg as { method?: unknown; params?: { name?: unknown } };
        if (call?.method !== 'tools/call') continue;
        const t = tools.find((x) => x.name === call.params?.name);
        if (t && !who.scopes.includes(t.scope) && !scopeOff(t)) return forbidden(t.scope, aiAppScopeRefusal(t.scope, who.orgScopes).text);
      }
    }
    const refusal: { value?: Refusal } = {};
    const s = server(token, refusal, who.app, who.connection, who.consoleOpen, scopeOff, since);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    try {
      await s.connect(transport);
      const res = await transport.handleRequest(req, { parsedBody: body });
      const text = await res.text();
      const headers = new Headers(res.headers);
      headers.set('cache-control', 'no-store');
      // the site refused the token or a scope during the call: the same answer as before the call
      if (refusal.value?.status === 401) { headers.set('www-authenticate', challenge('invalid_token')); return new Response(text, { status: 401, headers }); }
      if (refusal.value?.status === 403) { headers.set('www-authenticate', scopeHeader(String(refusal.value.scope))); return new Response(text, { status: 403, headers }); }
      return new Response(text || null, { status: res.status, headers });
    } finally {
      await s.close().catch(() => undefined);
    }
  }

  return {
    async fetch(req: Request): Promise<Response> {
      const url = new URL(req.url);
      const p = withoutEndSlashes(url.pathname) || '/';
      if (METADATA_PATHS.includes(p)) return req.method === 'GET' || req.method === 'HEAD' ? jsonAnswer(200, metadata) : jsonAnswer(405, { error: 'method_not_allowed' }, { allow: 'GET' });
      if (p === '/mcp') return mcp(req, url);
      return jsonAnswer(404, { error: 'not_found' });
    },
  };
}
