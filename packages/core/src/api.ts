// The operations the SDK calls, each one existing route of api-operations.md (Cloud mode). Thin wrappers: the API runs every
// turn, step, routing decision, builder proposal and role check; the SDK sends and collects.
import { ApiError, Client, type ClientOptions, type StreamEvent } from './client.js';
import { answerRequest, type ApprovalRequestInfo } from './api-approval.js';
import { decideInboxItem, inboxList, pickInboxItem } from './api-inbox.js';
import { agentSchedules, pauseAgentSchedule } from './api-schedules.js';
import { indexKnowledgeSource, knowledgeSources } from './api-knowledge.js';
import { createWidgetToken } from './api-account.js';
import * as R from './http/routes.js';
import type { BuildFile, BuilderCaller, NextItem } from '@agentkubeapp/spec';

export interface FileRef { name: string; [k: string]: unknown }
export interface PendingApproval { id: string; kind: string; step: number; items: Array<{ skill: string; args: Record<string, string>; packages?: string[] }>; text?: string;
  /** a tool run's own approval request: decided in the Inbox (`aka inbox approve`, `decide`), or here with `askRequests`. */
  request?: ApprovalRequestInfo }
/** What one turn streamed, collected. */
export interface TurnResult {
  session: string;
  /** The assistant's text, as streamed. */
  text: string;
  /** Files the turn produced or stored. */
  files: FileRef[];
  /** Set when the turn stopped to wait for a y/n (Manual or Plan mode). */
  approval?: PendingApproval;
  /** Error events the stream carried. */
  errors: string[];
  stopped: boolean;
}
export interface RunOptions {
  /** Every streamed event, as it arrives (text deltas, status, tool calls…). */
  onEvent?: (ev: StreamEvent) => void;
  /** Answers an approval the turn waits for; without it, run() returns with `approval` set. */
  onApproval?: (a: PendingApproval) => Promise<boolean> | boolean;
  /** `true`: `onApproval` is also called for a tool's own request (`a.request`, e.g. packages held for a security advisory)
   *  when the signed-in person may approve it. `true` approves its Inbox item and the rest of the turn streams back; `false`
   *  leaves it waiting in the Inbox. Off by default: a handler that approves every tool never approves such a request. */
  askRequests?: boolean;
  signal?: AbortSignal;
}

/** A source or diff the builder proposed (the console's cards), or a proposal of several agents. */
export type BuilderBlock =
  | { type: 'source'; path: string; content: string; diagnostics?: Array<{ level: string; message: string }> }
  | { type: 'diff'; path: string; diff: string; applies?: boolean; diagnostics?: Array<{ level: string; message: string }>; /** The builder message the change came in (its first line is the commit message). */ text?: string }
  | { type: 'proposal'; id: string; agents: Array<{ name: string; path: string; content: string }>; files: Array<{ path: string; content: string }> };

/** 2-1b (C10): a builder conversation as GET /api/builder/sessions/:id answers it (the fields the CLI reads). */
export interface BuilderSessionInfo {
  id: string;
  focus?: string;
  status?: string;
  /** Built in your chat ('ai-app'). */
  caller?: BuilderCaller;
  transcript: Array<{ role: string; text: string; ts?: string }>;
  /** The proposals not applied yet (an engine without them answers none). */
  pending?: Array<{ type: 'source'; path: string; content: string } | { type: 'diff'; path: string; diff: string; add?: number; del?: number }>;
}

/** The server's answer to applying proposals (capability 10, spec-cloud `ProposalAnswer`; the fields the CLI reads). */
interface AppliedAnswer {
  written: string[];
  results?: Array<{ path: string; kind: string; state: string }>;
  agents?: string[];
  broken: Array<{ path: string; error: string }>;
  held: Array<{ path: string; waitsFor: string[] }>;
  failed: string[];
  stopped?: { path: string; status: number; body: unknown; error: string };
  notices: Array<{ text: string; tone: 'warn' | 'ok' }>;
  followUp?: string;
  carryOn?: string;
  maxAutoRounds: number;
  /** Building in your chat: nothing applied while something is still to build (`ready` false, the list in `next`). */
  ready?: boolean; next?: NextItem[]; text?: string;
  repositories?: SavedIn[];
}
/** The repository files were saved in: a project's own (`project` its id, `name` its name) or the organization's. */
export interface SavedIn { stored: 'own' | 'organization'; project?: string; name?: string; label?: string; paths: string[] }
/** What `applyProposals` gives the CLI: the files written, the ones with errors (`skipped`, with the reason), the agents
 *  waiting for a tool or skill, what Apply all could not apply, the notices, and the builder's follow-up texts. */
export interface AppliedProposals {
  written: string[];
  /** New files written (the console's "Created"), and changes applied (the console's "Applied"), in order. */
  created: string[];
  applied: string[];
  /** Agents newly created (the console then opens one; the CLI offers "Try it"). */
  agents: string[];
  skipped: Array<{ path: string; reason: string }>;
  held: Array<{ path: string; waitsFor: string[] }>;
  failed: string[];
  notices: Array<{ text: string; tone: 'warn' | 'ok' }>;
  followUp?: string;
  carryOn?: string;
  maxAutoRounds: number;
  /** Building in your chat: Apply wrote nothing because `next` names what is still to build (`text` says it). */
  ready?: boolean; next?: NextItem[]; text?: string;
  /** Where the files were saved, when a project of the organization has its own repository (also said in `notices`). */
  repositories?: SavedIn[];
}

/** POST /api/builder/sessions: the session; built in your chat (`caller: 'ai-app'`), with the build guide and what is still
 *  to build. */
export interface BuilderSessionCreated { id: string; caller?: BuilderCaller; guide?: string; next?: NextItem[]; text?: string }

export class AgentKubeApp {
  readonly client: Client;
  constructor(o: ClientOptions | Client) { this.client = o instanceof Client ? o : new Client(o); }
  private get c() { return this.client; }

  /** `GET /api/health`: whether the runtime answers, and whether its builder agents are installed. */
  health() { return R.health<{ ok: boolean; builder?: boolean; builderSource?: { installed: boolean; error?: string } }>(this.c); }

  // ---- sign-in and identity (1) ----
  me() { return R.authMe<Record<string, unknown>>(this.c); }
  /** Revoke this CLI's token (P2 auth contract). */
  revokeToken() { return R.revokeCliToken<unknown>(this.c); }

  // ---- projects (3) ----
  projects() { return R.projects<{ projects: Array<Record<string, unknown>>; default?: string }>(this.c); }
  project(slug: string) { return R.project<{ project: Record<string, unknown> }>(this.c, slug); }
  /** S2-110: `agentFile: false` names the first agent without writing its skeleton file; the builder makes it (New agent). */
  createProject(body: { name: string; type: string; agent?: string; agentFile?: boolean; start?: 'empty' | 'example'; requireApproval?: boolean }) { return R.createProject<{ project: Record<string, unknown>; files: string[]; agent?: string }>(this.c, body); }

  // ---- agents (4) ----
  agents() { return R.agents<Array<Record<string, unknown>>>(this.c); }
  schedules(agent: string): Promise<{ schedules?: Array<{ id: string; [k: string]: unknown }> }> { return agentSchedules(this.c, agent) as unknown as Promise<{ schedules?: Array<{ id: string; [k: string]: unknown }> }>; }
  setSchedule(agent: string, id: string, action: 'pause' | 'resume'): Promise<{ ok: boolean; paused: boolean }> { return pauseAgentSchedule(this.c, agent, id, action); }
  putFile(path: string, content: string, opts: { message?: string; builderSession?: string } = {}) { return R.putFile<{ diagnostics?: unknown[] }>(this.c, path, { content, ...opts }); }
  applyFile(body: { path: string; diff: string; message?: string; builderSession?: string }) { return R.applyFile<{ diagnostics?: unknown[] }>(this.c, body); }

  // ---- runs and conversations (6) ----
  /** A new conversation, marked with the client's channel (`api` for an app using the SDK, `cli` for the CLI), so the
   *  console shows where it came from. */
  createSession(agent: string) { return R.createSession<{ id: string }>(this.c, { agent, source: 'use', channel: this.c.channel }); }
  /** `files`: attachments (name, type, base64 data) sent with the message; none sends `{ text }` alone, as before. */
  sendMessage(session: string, text: string, onEvent: (ev: StreamEvent) => void, signal?: AbortSignal, files?: Array<{ name: string; type: string; data: string } | { name: string; sent: true }>) { return this.c.stream('POST', R.sessionMessagesPath(session), files ? { text, files } : { text }, onEvent, signal); }
  /** Answer the tool approval a turn waits for; the rest of the turn streams back. */
  answerApproval(session: string, id: string, approve: boolean, onEvent: (ev: StreamEvent) => void, note?: string, signal?: AbortSignal) {
    return this.c.stream('POST', R.sessionApprovalPath(session), { id, approve, ...(note ? { note } : {}) }, onEvent, signal);
  }
  stop(session: string) { return R.stopSession<{ ok: boolean; wasRunning: boolean }>(this.c, session); }

  /** One message to an agent: a new conversation, the answer and its files (open-source-cli.md §3, `.run()`). */
  async run(agent: string, message: string, opts: RunOptions = {}): Promise<TurnResult> {
    const { id } = await this.createSession(agent);
    return this.chat(id).send(message, opts);
  }

  /** A conversation bound to one session: send messages, answer approvals, stop the turn. Capability 12: the one place a
   *  turn's stream is collected (text, files, the approval it waits for, errors, stopped); a message with attachments
   *  (`sendWithFiles`) goes through it too. */
  chat(session: string) {
    const turn = async (start: (onEvent: (ev: StreamEvent) => void) => Promise<void>, opts: RunOptions): Promise<TurnResult> => {
      const r: TurnResult = { session, text: '', files: [], errors: [], stopped: false };
      for (let next: typeof start | null = start; next;) {
        let approval: PendingApproval | undefined;
        await next((ev) => {
          if (ev.type === 'text' && typeof ev.delta === 'string') r.text += ev.delta;
          else if (ev.type === 'files' && Array.isArray(ev.files)) r.files.push(...(ev.files as FileRef[]));
          else if (ev.type === 'approval_needed') approval = ev.approval as PendingApproval;
          // the request's Inbox item follows its approval
          else if (ev.type === 'inbox_item' && typeof ev.id === 'string' && approval?.request && !approval.request.inbox) approval = { ...approval, request: { ...approval.request, inbox: ev.id } };
          else if (ev.type === 'error' && typeof ev.message === 'string') r.errors.push(ev.message);
          else if (ev.type === 'stopped') r.stopped = true;
          opts.onEvent?.(ev);
        });
        next = null;
        if (approval) {
          const a: PendingApproval = approval; const ask = opts.onApproval;
          // a run's own approval request waits in the Inbox: asked here only when the caller says so
          if (!ask || (a.request && !opts.askRequests)) { r.approval = a; break; }
          if (a.request) {
            next = async (onEvent) => { const waits = await answerRequest(this.c, session, a, ask, onEvent, opts.signal); if (waits) r.approval = waits; };
            continue;
          }
          const yes = await ask(a);
          next = (onEvent) => this.answerApproval(session, a.id, yes, onEvent, undefined, opts.signal);
        }
      }
      return r;
    };
    return {
      id: session,
      send: (text: string, opts: RunOptions & { files?: Array<{ name: string; type: string; data: string } | { name: string; sent: true }> } = {}) => turn((onEvent) => this.sendMessage(session, text, onEvent, opts.signal, opts.files), opts),
      approve: (id: string, approve: boolean, opts: RunOptions = {}) => turn((onEvent) => this.answerApproval(session, id, approve, onEvent, undefined, opts.signal), opts),
      stop: () => this.stop(session),
    };
  }

  // ---- builder (5) ----
  /** 2-1b: `surface: 'cli'` tells the builder it speaks to the CLI (aka commands, never the console's tabs and clicks). */
  createBuilderSession(agent?: string, opts: { surface?: 'cli'; caller?: BuilderCaller } = {}) { return R.createBuilderSession<BuilderSessionCreated>(this.c, { ...(agent ? { agent } : {}), ...(opts.surface ? { surface: opts.surface } : {}), ...(opts.caller ? { caller: opts.caller } : {}) }); }
  /** 2-1b (C10): a builder conversation again: its transcript, and the proposals not applied yet (`pending`). */
  builderSession(id: string) { return R.builderSession<BuilderSessionInfo>(this.c, id); }
  /** Building in your chat (a session made with `caller: 'ai-app'`): `files` are the AI app's files ({ path, content } or
   *  { path, diff }), `role` whose words `text` is (default the person's); the stream carries each file taken (block source or
   *  diff), each refused (block notice) and what is still to build (block next). */
  builderSend(id: string, text: string, onEvent: (ev: StreamEvent) => void, signal?: AbortSignal, o: { files?: BuildFile[]; role?: 'user' | 'assistant' } = {}) { return this.c.stream('POST', R.builderMessagesPath(id), { text, ...(o.role ? { role: o.role } : {}), ...(o.files ? { files: o.files } : {}) }, onEvent, signal); }
  builderStop(id: string) { return R.stopBuilderSession<{ ok: boolean; wasRunning: boolean }>(this.c, id); }
  builderReject(id: string, body: { blockType: string; path?: string; reason?: string }) { return R.rejectProposal<{ ok: boolean }>(this.c, id, body); }
  /** Capability 10: apply what the builder proposed, as the console's Apply all, through the server's Proposals interface
   *  (POST /api/builder/sessions/:id/apply), which keeps the one set of rules (non-agent files before agent files, files
   *  with errors not written and named, an agent waiting for the tools and skills it lists, changes applied after the
   *  files, a proposal's files before its agents) and answers the notices and the builder's follow-up. A write that stops
   *  the batch (no changes in it) throws as that write did before. */
  async applyProposals(builderSession: string, blocks: BuilderBlock[]): Promise<AppliedProposals> {
    const sources = blocks.filter((b): b is Extract<BuilderBlock, { type: 'source' }> => b.type === 'source');
    const diffs = blocks.filter((b): b is Extract<BuilderBlock, { type: 'diff' }> => b.type === 'diff');
    const proposals = blocks.filter((b): b is Extract<BuilderBlock, { type: 'proposal' }> => b.type === 'proposal');
    const file = (b: { path: string; content: string; diagnostics?: Array<{ level: string; message: string }> }) => ({ path: b.path, content: b.content, ...(b.diagnostics ? { diagnostics: b.diagnostics } : {}) });
    const body = {
      mode: 'all',
      ...(sources.length ? { files: sources.map(file) } : {}),
      ...(diffs.length ? { diffs: diffs.map((d) => ({ path: d.path, diff: d.diff, ...(typeof d.text === 'string' ? { text: d.text } : {}), ...(d.applies === false ? { applies: false } : {}) })) } : {}),
      ...(proposals.length ? { proposal: { files: proposals.flatMap((p) => p.files.map((f) => ({ path: f.path, content: f.content }))), agents: proposals.flatMap((p) => p.agents.map((a) => ({ name: a.name, path: a.path, content: a.content }))) } } : {}),
    };
    const r = await R.applyProposals<AppliedAnswer>(this.c, builderSession, body);
    if (r.stopped) {
      const o = r.stopped.body && typeof r.stopped.body === 'object' ? (r.stopped.body as { error?: unknown; message?: unknown }) : {};
      throw new ApiError(r.stopped.status, typeof o.message === 'string' && o.message ? o.message : r.stopped.error, r.stopped.body);
    }
    return {
      written: r.written,
      created: (r.results ?? []).filter((x) => x.kind !== 'diff' && x.state === 'created').map((x) => x.path),
      applied: (r.results ?? []).filter((x) => x.kind === 'diff' && x.state === 'applied').map((x) => x.path),
      agents: r.agents ?? [],
      skipped: r.broken.map((b) => ({ path: b.path, reason: b.error })),
      held: r.held,
      failed: r.failed,
      notices: r.notices,
      ...(r.followUp ? { followUp: r.followUp } : {}),
      ...(r.carryOn ? { carryOn: r.carryOn } : {}),
      maxAutoRounds: r.maxAutoRounds,
      ...(r.next ? { ready: r.ready ?? !r.next.length, next: r.next, ...(r.text ? { text: r.text } : {}) } : {}),
      ...(r.repositories?.length ? { repositories: r.repositories } : {}),
    };
  }

  // ---- G1: signed user identity in the widget ----
  /** `POST /api/widget/tokens`: a short-lived (5–15 minutes) signed token for the user signed in on your site. Call it from
   *  your server with an `api` key, never from the browser; the page passes the token to the widget (`data-token`, or
   *  `AgentKube.identify(token)` before it expires). Signed in as a person (not a key), for your own email only. */
  widgetToken(body: { email: string; agents?: string[]; ttl?: number }): Promise<{ token: string; email: string; agents: string[]; expires: string; ttl: number }> { return createWidgetToken(this.c, body); }

  // ---- inbox and decisions (8): `as` is the signed-in person's email ----
  // R2 (2-4): the organization-wide Inbox (every project the person sees), as the console's badge counts it
  inbox(as: string): Promise<{ items: Array<Record<string, unknown>>; counts?: { waiting: number } }> { return inboxList(this.c, as); }
  pick(id: string, as: string): Promise<{ item: Record<string, unknown> }> { return pickInboxItem(this.c, id, as); }
  decide(id: string, as: string, decision: 'approved' | 'changes', note?: string): Promise<{ item: Record<string, unknown> }> { return decideInboxItem(this.c, id, as, decision, note); }

  // ---- knowledge (10) ----
  knowledge(): Promise<{ sources?: Array<{ id: string; name?: string; [k: string]: unknown }> }> { return knowledgeSources(this.c); }
  indexSource(id: string): Promise<{ job: Record<string, unknown> }> { return indexKnowledgeSource(this.c, id); }

  // ---- environments (12) ----
  /** Capability 23: the definitions the console shows (GET /api/environments?view=1: the control plane's self-hosted, the
   *  repository's environments/*.yaml hosted, a project's own); throws the reason when they cannot be read. */
  async environments(): Promise<{ environments: Array<{ name: string; [k: string]: unknown }> }> {
    const v = await R.environments<{ defined: { environments: Array<{ name: string; [k: string]: unknown }> } | null; definedError?: string }>(this.c, { view: true });
    if (!v.defined) throw new Error(v.definedError ?? 'environments could not be read');
    return { environments: v.defined.environments };
  }
}
