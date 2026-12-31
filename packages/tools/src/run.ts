// Execute a tool file: sql against the connection named in its frontmatter, http with substitution, or a command with JSON on stdin.
// Secrets never live in the file: ${VAR} is read from the environment at run time.

import { spawn } from 'node:child_process';
import type { ToolFile } from './toolfile.js';
import { htmlToText } from './html.js';
import { keepErrorEnd } from './error-text.js';
import { callA2a } from './a2a.js';
import { words } from '@agentkubeapp/spec';

/** Throws when a database host or URL must not be reached from here (private, link-local, metadata addresses). */
export interface OutboundCheck {
  (target: string): Promise<void>;
  /** fetch, and the socket of a database connection, that check the address they connect to. Absent: the usual ones. */
  fetch?: typeof fetch;
  socket?: () => import('node:net').Socket;
}

export interface RunContext {
  env: Record<string, string | undefined>;
  /** The agent folder (cwd for commands). */
  cwd: string;
  /** Test hooks. */
  fetchImpl?: typeof fetch;
  pools?: Map<string, import('pg').Pool>;
  /** Builtin fallback for a sql tool when its connection is not set (the demo's in-memory data). */
  fallback?: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  timeoutMs?: number;
  /** Hosted connectors set these. Absent = today's behaviour: commands run, any address. */
  allowCommand?: boolean;
  /** Where a call may go, and how it connects there. */
  checkOutbound?: OutboundCheck;
  /** The customer-run connector sets this: every {arg} put into a command line is shell-quoted, so arguments a model
   *  chose (possibly from a website visitor's message) can never add shell syntax. Absent = today's behaviour. The arguments
   *  also reach the command as JSON on stdin, either way. */
  quoteCommandArgs?: boolean;
  /** Hosted and the customer-run connector set this: an http response that is a web page (text/html) comes back
   *  as { url, title, text, links } instead of raw markup, unless the tool says `format: html`. Absent = today's behaviour (the
   *  Enterprise and self-hosted runtimes never set it). */
  htmlAsText?: boolean;
  /** Ends the run (Stop, C5). A command tool is spawned in its own process group, and the whole group is killed on abort; an
   *  http request is aborted. Absent = today's behaviour. */
  signal?: AbortSignal;
  /** Extra environment for a command tool (the connector's AGENTKUBEAPP_SESSION_DIR and AGENTKUBEAPP_OUT_DIR); also read by ${VAR} in
   *  its command line. Absent = today's behaviour. */
  extraEnv?: Record<string, string>;
  /** G8: one of the conversation's own files, for an http tool's `body_file`, at most `maxBytes`. Set only where the run
   *  has a conversation and holds its files (the gateway: the customer-run connector); it refuses any other file (not the
   *  conversation's, outside its folder, too large). Absent = a body_file tool is refused. */
  conversationFile?: (name: string, maxBytes: number) => Promise<ConversationFile>;
}

/** A conversation file as `RunContext.conversationFile` answers it. */
export interface ConversationFile { name: string; type: string; data: Uint8Array }

/** G8: the largest file an http tool sends (the conversation's own file cap, 10 MB). */
export const BODY_FILE_MAX_BYTES = 10 * 1024 * 1024;
export const BODY_FILE_NEEDS_CONVERSATION = 'body_file sends a file of the conversation, so this tool runs only in a conversation, on the gateway that holds its files';

/** What a run ended by `RunContext.signal` answers. */
export const STOPPED = 'stopped';

/** One POSIX shell word: single quotes, with each ' written as '\''. */
export const shellQuote = (v: string) => `'${v.replace(/'/g, `'\\''`)}'`;

export type RunResult = { ok: true; result: unknown } | { ok: false; error: string };

const sub = (text: string, args: Record<string, unknown>, env: Record<string, string | undefined>) =>
  text.replace(/\$\{([A-Z0-9_]+)\}/gi, (_, k: string) => env[k] ?? '').replace(/\{([a-zA-Z0-9_-]+)\}/g, (_, k: string) => (args[k] === undefined || args[k] === null ? '' : String(args[k])));

/** `:name` placeholders → $1..$n with the values in order; a name used twice binds once. Each parameter carries its declared type
 *  (`$1::text`), so Postgres never has to infer one (`:x is null` and `lower(:x)` fail without it). */
export function bindSql(sql: string, args: Record<string, unknown>, types: Record<string, 'string' | 'number' | 'boolean'> = {}): { text: string; values: unknown[] } {
  const values: unknown[] = []; const index = new Map<string, number>();
  const cast = (name: string) => (types[name] === 'number' ? '::numeric' : types[name] === 'boolean' ? '::boolean' : '::text');
  const text = sql.replace(/(?<![:\w]):([a-zA-Z_][a-zA-Z0-9_]*)/g, (_, name: string) => {
    if (!index.has(name)) { index.set(name, values.push(args[name] ?? null)); }
    return `$${index.get(name)}${cast(name)}`;
  });
  return { text, values };
}

/** `a.b[0].c` into a parsed body. */
export function pick(obj: unknown, path: string | undefined): unknown {
  if (!path) return obj;
  let cur: unknown = obj;
  for (const part of path.split('.').filter(Boolean)) {
    const m = /^([^[]+)?((?:\[\d+\])*)$/.exec(part);
    if (!m) return undefined;
    if (m[1]) cur = cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[m[1]] : undefined;
    for (const idx of m[2].match(/\d+/g) ?? []) cur = Array.isArray(cur) ? cur[Number(idx)] : undefined;
  }
  return cur;
}

export async function runTool(t: ToolFile, rawArgs: Record<string, unknown>, ctx: RunContext): Promise<RunResult> {
  const args: Record<string, unknown> = {};
  for (const a of t.args) {
    const v = rawArgs[a.name];
    if (v === undefined || v === null || v === '') { if (a.required) return { ok: false, error: `missing argument "${a.name}"` }; continue; }
    // Models write amounts as "$100" or "1,200": keep the digits, sign and point.
    const cleaned = typeof v === 'string' ? v.replace(/[^0-9.-]/g, '') : v;
    args[a.name] = a.type === 'number' ? (cleaned === '' ? NaN : Number(cleaned)) : a.type === 'boolean' ? (v === true || v === 'true') : String(v);
    if (a.type === 'number' && Number.isNaN(args[a.name])) return { ok: false, error: `argument "${a.name}" must be a number` };
  }
  if (ctx.signal?.aborted) return { ok: false, error: STOPPED };
  const fetchImpl = ctx.fetchImpl ?? ctx.checkOutbound?.fetch;
  try {
    if (t.kind === 'sql') {
      const conn = ctx.env[t.connection ?? 'DATA_DATABASE_URL'];
      if (!conn) {
        if (ctx.fallback) return { ok: true, result: await ctx.fallback(t.name, args) };
        return { ok: false, error: `${t.connection ?? 'DATA_DATABASE_URL'} is not set; the sql tool has no database` };
      }
      if (ctx.checkOutbound) await ctx.checkOutbound(conn);
      const pools = ctx.pools ?? (ctx.pools = new Map());
      let pool = pools.get(conn);
      if (!pool) { const pg = await import('pg'); pool = new pg.default.Pool({ connectionString: conn, ...(ctx.checkOutbound?.socket ? { stream: ctx.checkOutbound.socket } : {}) }); pool.on('error', () => undefined); pools.set(conn, pool); } // a dropped idle connection is replaced on the next query instead of ending the process
      const { text, values } = bindSql(t.sql ?? '', args, Object.fromEntries(t.args.map((a) => [a.name, a.type])));
      const r = await pool.query(text, values);
      return { ok: true, result: r.rows };
    }
    if (t.kind === 'http' && t.http) {
      const f = fetchImpl ?? fetch;
      const url = sub(t.http.url, args, ctx.env);
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(t.http.headers ?? {})) headers[k] = sub(v, args, ctx.env);
      const hasType = () => Object.keys(headers).some((h) => h.toLowerCase() === 'content-type');
      let body: string | Uint8Array<ArrayBuffer> | FormData | undefined = t.http.body !== undefined && t.http.method !== 'GET' ? sub(t.http.body, args, ctx.env) : undefined;
      if (body !== undefined && !hasType()) headers['content-type'] = 'application/json';
      if (t.http.bodyFile) {
        // G8: the body is one of the conversation's files, read through the run's own conversation (never any other)
        const bf = t.http.bodyFile;
        if (!ctx.conversationFile) return { ok: false, error: BODY_FILE_NEEDS_CONVERSATION };
        const name = sub(bf.file, args, {}).trim();
        if (!name) return { ok: false, error: 'body_file: no file name (pass the conversation file\'s name)' };
        const file = await ctx.conversationFile(name, BODY_FILE_MAX_BYTES);
        if (file.data.byteLength > BODY_FILE_MAX_BYTES) return { ok: false, error: `${file.name} is larger than ${BODY_FILE_MAX_BYTES / 1024 / 1024} MB` };
        const bytes = new Uint8Array(file.data);
        const type = file.type || 'application/octet-stream';
        if (bf.as === 'multipart') {
          // the boundary is fetch's: a content-type the tool set would break it
          for (const k of Object.keys(headers)) if (k.toLowerCase() === 'content-type') delete headers[k];
          const form = new FormData();
          for (const [k, v] of Object.entries(bf.fields ?? {})) form.append(k, sub(v, args, ctx.env));
          form.append(bf.field ?? 'file', new Blob([bytes], { type }), file.name.split('/').pop() || file.name);
          body = form;
        } else {
          if (!hasType()) headers['content-type'] = type;
          body = bytes;
        }
      }
      const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), ctx.timeoutMs ?? 30_000);
      const stop = () => ac.abort();
      ctx.signal?.addEventListener('abort', stop, { once: true });
      try {
        let res: Response;
        if (!ctx.checkOutbound) res = await f(url, { method: t.http.method, headers, body, signal: ac.signal });
        else {
          // Checked mode: every hop is checked, so a redirect cannot lead to a refused address.
          let target = url; let hops = 0;
          for (;;) {
            await ctx.checkOutbound(target);
            res = await f(target, { method: t.http.method, headers, body, signal: ac.signal, redirect: 'manual' });
            const loc = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
            if (!loc) break;
            await res.body?.cancel();
            if (++hops > 5) return { ok: false, error: 'too many redirects' };
            target = new URL(loc, target).toString();
          }
        }
        const text = await res.text();
        if (res.ok && ctx.htmlAsText && t.http.format !== 'html' && /text\/html|application\/xhtml/i.test(res.headers.get('content-type') ?? '')) {
          const page = htmlToText(text, res.url || url);
          return { ok: true, result: { url: res.url || url, ...(page.title ? { title: page.title } : {}), text: page.text, links: page.links.slice(0, 100) } };
        }
        let parsed: unknown = text; try { parsed = JSON.parse(text); } catch { /* keep text */ }
        if (!res.ok) return { ok: false, error: `HTTP ${res.status}: ${typeof parsed === 'string' ? parsed.slice(0, 300) : JSON.stringify(parsed).slice(0, 300)}` };
        return { ok: true, result: pick(parsed, t.http.pick) };
      } catch (e) {
        if (ctx.signal?.aborted) return { ok: false, error: STOPPED };
        throw e;
      } finally { clearTimeout(timer); ctx.signal?.removeEventListener('abort', stop); }
    }
    if (t.kind === 'a2a' && t.a2a) {
      // another organization's A2A agent: the key from the secrets (${NAME}), never from the file
      const key = t.a2a.key ? sub(t.a2a.key, {}, ctx.env).trim() : '';
      if (t.a2a.key && !key) return { ok: false, error: words('a2a.keyNotSet', 'sdk', { name: t.a2a.key.replace(/^\$\{|\}$/g, '') }) };
      return await callA2a({
        card: t.a2a.card, ...(key ? { key } : {}), message: String(args.message ?? ''),
        ...(typeof args.task === 'string' && args.task ? { task: args.task } : {}),
        ...(typeof args.context === 'string' && args.context ? { context: args.context } : {}),
        timeoutMs: t.a2a.timeout !== undefined ? t.a2a.timeout * 1000 : (ctx.timeoutMs ?? 60_000),
        ...(fetchImpl ? { fetchImpl } : {}), ...(ctx.checkOutbound ? { checkOutbound: ctx.checkOutbound } : {}), ...(ctx.signal ? { signal: ctx.signal } : {}),
      });
    }
    if (t.kind === 'command' && t.command) {
      if (ctx.allowCommand === false) return { ok: false, error: `command tools do not run in hosted mode; run "${t.name}" with a connector on your own machine, or make it an http or sql tool` };
      const env = ctx.extraEnv ? { ...ctx.env, ...ctx.extraEnv } : ctx.env;
      const cmd = ctx.quoteCommandArgs
        ? sub(t.command, Object.fromEntries(Object.entries(args).map(([k, v]) => [k, shellQuote(v === undefined || v === null ? '' : String(v))])), env)
        : sub(t.command, args, env);
      const signal = ctx.signal;
      return await new Promise<RunResult>((resolve) => {
        // With a signal, the command gets its own process group, so Stop ends everything it started (a build, a render).
        const child = spawn(cmd, { shell: true, cwd: ctx.cwd, env: { ...process.env, ...env } as NodeJS.ProcessEnv, ...(signal ? { detached: true } : {}) });
        let out = ''; let err = ''; let settled = false;
        const killAll = () => {
          if (signal && child.pid) { try { process.kill(-child.pid, 'SIGKILL'); return; } catch { /* gone already */ } }
          child.kill();
        };
        const finish = (r: RunResult) => { if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener('abort', onAbort); resolve(r); };
        const onAbort = () => { killAll(); finish({ ok: false, error: STOPPED }); };
        child.stdout.on('data', (d: Buffer) => { out += d.toString(); });
        child.stderr.on('data', (d: Buffer) => { err += d.toString(); });
        const timer = setTimeout(() => { killAll(); finish({ ok: false, error: 'command timed out' }); }, ctx.timeoutMs ?? 30_000);
        signal?.addEventListener('abort', onAbort, { once: true });
        child.on('error', (e) => finish({ ok: false, error: e.message }));
        child.on('close', (code) => {
          // The end of the output is kept: a traceback ends with the exception (harness v2 fixes r5a, F-A 7).
          if (code !== 0) return finish({ ok: false, error: keepErrorEnd((err || out || `exit ${code}`).trim()) });
          let parsed: unknown = out.trim(); try { parsed = JSON.parse(out); } catch { /* text */ }
          finish({ ok: true, result: parsed });
        });
        child.stdin.on('error', () => undefined);
        child.stdin.end(JSON.stringify(args));
      });
    }
    return { ok: false, error: `tool "${t.name}" has no implementation` };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
