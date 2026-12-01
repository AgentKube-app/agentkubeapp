// The operations the SDK calls, each one existing route of api-operations.md (Cloud mode). Thin wrappers: the API runs every
// turn, step, routing decision, builder proposal and role check; the SDK sends and collects.
import { Client, type ClientOptions, type StreamEvent } from './client.js';

const enc = encodeURIComponent;
const encPath = (p: string) => p.split('/').map(enc).join('/');

export interface FileRef { name: string; [k: string]: unknown }
export interface PendingApproval { id: string; kind: string; step: number; items: Array<{ skill: string; args: Record<string, string>; packages?: string[] }>; text?: string }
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
  signal?: AbortSignal;
}

/** A source or diff the builder proposed (the console's cards), or a proposal of several agents. */
export type BuilderBlock =
  | { type: 'source'; path: string; content: string; diagnostics?: Array<{ level: string; message: string }> }
  | { type: 'diff'; path: string; diff: string; applies?: boolean; diagnostics?: Array<{ level: string; message: string }> }
  | { type: 'proposal'; id: string; agents: Array<{ name: string; path: string; content: string }>; files: Array<{ path: string; content: string }> };

export class AgentKubeApp {
  readonly client: Client;
  constructor(o: ClientOptions | Client) { this.client = o instanceof Client ? o : new Client(o); }
  private get c() { return this.client; }

  /** `GET /api/health`: whether the runtime answers, and whether its builder agents are installed. */
  health() { return this.c.request<{ ok: boolean; builder?: boolean; builderSource?: { installed: boolean; error?: string } }>('GET', '/api/health'); }

  // ---- sign-in and identity (1) ----
  me() { return this.c.request<Record<string, unknown>>('GET', '/api/auth/me'); }
  /** Revoke this CLI's token (P2 auth contract). */
  revokeToken() { return this.c.request<unknown>('DELETE', '/api/cli/token'); }

  // ---- projects (3) ----
  projects() { return this.c.request<{ projects: Array<Record<string, unknown>>; default?: string }>('GET', '/api/projects'); }
  project(slug: string) { return this.c.request<{ project: Record<string, unknown> }>('GET', `/api/projects/${enc(slug)}`); }
  createProject(body: { name: string; type: string; agent?: string; start?: 'empty' | 'example'; requireApproval?: boolean }) { return this.c.request<{ project: Record<string, unknown>; files: string[] }>('POST', '/api/projects', body); }

  // ---- agents (4) ----
  agents() { return this.c.request<Array<Record<string, unknown>>>('GET', '/api/agents'); }
  schedules(agent: string) { return this.c.request<{ schedules?: Array<{ id: string; [k: string]: unknown }> }>('GET', `/api/agents/${enc(agent)}/schedules`); }
  setSchedule(agent: string, id: string, action: 'pause' | 'resume') { return this.c.request<{ ok: boolean; paused: boolean }>('POST', `/api/agents/${enc(agent)}/schedules/${enc(id)}/${action}`, {}); }
  putFile(path: string, content: string, opts: { message?: string; builderSession?: string } = {}) { return this.c.request<{ diagnostics?: unknown[] }>('PUT', `/api/files/${encPath(path)}`, { content, ...opts }); }
  applyFile(body: { path: string; diff: string; message?: string; builderSession?: string }) { return this.c.request<{ diagnostics?: unknown[] }>('POST', '/api/files/apply', body); }

  // ---- runs and conversations (6) ----
  /** A new conversation, marked as started from the CLI (`channel: 'cli'`), so the console shows "CLI" for it. */
  createSession(agent: string) { return this.c.request<{ id: string }>('POST', '/api/sessions', { agent, source: 'use', channel: 'cli' }); }
  sendMessage(session: string, text: string, onEvent: (ev: StreamEvent) => void, signal?: AbortSignal) { return this.c.stream('POST', `/api/sessions/${enc(session)}/messages`, { text }, onEvent, signal); }
  /** Answer the tool approval a turn waits for; the rest of the turn streams back. */
  answerApproval(session: string, id: string, approve: boolean, onEvent: (ev: StreamEvent) => void, note?: string, signal?: AbortSignal) {
    return this.c.stream('POST', `/api/sessions/${enc(session)}/approval`, { id, approve, ...(note ? { note } : {}) }, onEvent, signal);
  }
  stop(session: string) { return this.c.request<{ ok: boolean; wasRunning: boolean }>('POST', `/api/sessions/${enc(session)}/stop`); }

  /** One message to an agent: a new conversation, the answer and its files (open-source-cli.md §3, `.run()`). */
  async run(agent: string, message: string, opts: RunOptions = {}): Promise<TurnResult> {
    const { id } = await this.createSession(agent);
    return this.chat(id).send(message, opts);
  }

  /** A conversation bound to one session: send messages, answer approvals, stop the turn. */
  chat(session: string) {
    const turn = async (start: (onEvent: (ev: StreamEvent) => void) => Promise<void>, opts: RunOptions): Promise<TurnResult> => {
      const r: TurnResult = { session, text: '', files: [], errors: [], stopped: false };
      for (let next: typeof start | null = start; next;) {
        let approval: PendingApproval | undefined;
        await next((ev) => {
          if (ev.type === 'text' && typeof ev.delta === 'string') r.text += ev.delta;
          else if (ev.type === 'files' && Array.isArray(ev.files)) r.files.push(...(ev.files as FileRef[]));
          else if (ev.type === 'approval_needed') approval = ev.approval as PendingApproval;
          else if (ev.type === 'error' && typeof ev.message === 'string') r.errors.push(ev.message);
          else if (ev.type === 'stopped') r.stopped = true;
          opts.onEvent?.(ev);
        });
        next = null;
        if (approval) {
          if (!opts.onApproval) { r.approval = approval; break; }
          const a = approval; const yes = await opts.onApproval(a);
          next = (onEvent) => this.answerApproval(session, a.id, yes, onEvent, undefined, opts.signal);
        }
      }
      return r;
    };
    return {
      id: session,
      send: (text: string, opts: RunOptions = {}) => turn((onEvent) => this.sendMessage(session, text, onEvent, opts.signal), opts),
      approve: (id: string, approve: boolean, opts: RunOptions = {}) => turn((onEvent) => this.answerApproval(session, id, approve, onEvent, undefined, opts.signal), opts),
      stop: () => this.stop(session),
    };
  }

  // ---- builder (5) ----
  createBuilderSession(agent?: string) { return this.c.request<{ id: string }>('POST', '/api/builder/sessions', agent ? { agent } : {}); }
  builderSend(id: string, text: string, onEvent: (ev: StreamEvent) => void, signal?: AbortSignal) { return this.c.stream('POST', `/api/builder/sessions/${enc(id)}/messages`, { text }, onEvent, signal); }
  builderStop(id: string) { return this.c.request<{ ok: boolean; wasRunning: boolean }>('POST', `/api/builder/sessions/${enc(id)}/stop`); }
  builderReject(id: string, body: { blockType: string; path?: string; reason?: string }) { return this.c.request<{ ok: boolean }>('POST', `/api/builder/sessions/${enc(id)}/reject`, body); }
  /** Apply what the builder proposed, as the console's Apply all: proposed files through PUT /api/files, diffs through
   *  POST /api/files/apply, a proposal's reference files before its agents. A block the API marked with an error is not
   *  written; it comes back in `skipped`, with the reason, for the builder to fix. The API checks each file again. */
  async applyProposals(builderSession: string, blocks: BuilderBlock[]): Promise<{ written: string[]; skipped: Array<{ path: string; reason: string }> }> {
    const written: string[] = []; const skipped: Array<{ path: string; reason: string }> = [];
    const opts = (path: string) => ({ message: `Created ${path} from the builder`, builderSession });
    const errorOf = (b: { diagnostics?: Array<{ level: string; message: string }> }) => b.diagnostics?.find((d) => d.level === 'error')?.message;
    for (const b of blocks) {
      if (b.type === 'proposal') {
        for (const f of [...b.files, ...b.agents]) { await this.putFile(f.path, f.content, opts(f.path)); written.push(f.path); }
        continue;
      }
      const err = errorOf(b);
      if (err) { skipped.push({ path: b.path, reason: err }); continue; }
      if (b.type === 'source') await this.putFile(b.path, b.content, opts(b.path));
      else await this.applyFile({ path: b.path, diff: b.diff, message: `Applied a change to ${b.path}`, builderSession });
      written.push(b.path);
    }
    return { written, skipped };
  }

  // ---- inbox and decisions (8): `as` is the signed-in person's email ----
  inbox(as: string) { return this.c.request<{ items: Array<Record<string, unknown>> }>('GET', `/api/inbox?as=${enc(as)}`); }
  pick(id: string, as: string) { return this.c.request<{ item: Record<string, unknown> }>('POST', `/api/inbox/${enc(id)}/pick`, { as }); }
  decide(id: string, as: string, decision: 'approved' | 'changes', note?: string) { return this.c.request<{ item: Record<string, unknown> }>('POST', `/api/inbox/${enc(id)}/decision`, { as, decision, ...(note ? { note } : {}) }); }

  // ---- knowledge (10) ----
  knowledge() { return this.c.request<{ sources?: Array<{ id: string; name?: string; [k: string]: unknown }> }>('GET', '/api/knowledge'); }
  indexSource(id: string) { return this.c.request<{ job: Record<string, unknown> }>('POST', `/api/knowledge/sources/${enc(id)}/index`); }

  // ---- environments (12) ----
  environments() { return this.c.request<{ environments: Array<{ name: string; [k: string]: unknown }> }>('GET', '/api/org/environments/defined'); }
}
